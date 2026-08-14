// Free email verification — no third-party API/key.
//
// Confirms deliverability by asking the domain's own mail server whether it
// would accept a given address, using the mail protocol as designed (this is
// the same technique paid verifiers like Hunter/ZeroBounce run under the hood):
//   1. DNS MX lookup — find the mail server for the domain.
//   2. Connect + RCPT TO probe — ask "would you take mail for this address?",
//      then disconnect. No message is ever sent.
//   3. Catch-all detection — probe an address that can't possibly exist first;
//      if the server accepts that too, it accepts everything, so a "yes" on
//      the real address proves nothing. Those domains are reported honestly
//      as unverified rather than a false "verified".
//
// Known limitation: some ISPs/cloud providers block outbound port 25 entirely
// (a common anti-spam measure). If that's the case here, every probe times
// out and results fall through to 'unverified' — never a false positive, but
// worth confirming with a live run.

import net from 'net';
import { promises as dns } from 'dns';

const SMTP_PORT = 25;
const CONNECT_TIMEOUT_MS = 8_000;
const RESPONSE_TIMEOUT_MS = 8_000;
const HELO_DOMAIN = 'verify.scirioleadgen.com';
const MAIL_FROM = process.env.VERIFY_FROM_EMAIL || 'verify@scirioleadgen.com';

const mxCache = new Map();       // domain -> mx host string | null
const catchAllCache = new Map(); // domain -> boolean
let smtpReachable = null;        // null = untested, else cached true/false for this process

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// Some ISPs/cloud hosts block outbound port 25 entirely (common anti-spam
// measure). Test connectivity once against a reliable host — if it's blocked,
// every future probe would time out anyway, so skip them all immediately
// instead of paying the full timeout cost per lead.
async function check_smtp_reachable() {
  if (smtpReachable !== null) return smtpReachable;
  try {
    const [record] = await dns.resolveMx('gmail.com');
    const reachable = await new Promise((resolve) => {
      const socket = net.createConnection({ host: record.exchange, port: SMTP_PORT, timeout: 5_000 });
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('timeout', () => { socket.destroy(); resolve(false); });
      socket.once('error',   () => resolve(false));
    });
    smtpReachable = reachable;
  } catch {
    smtpReachable = false;
  }
  if (!smtpReachable) {
    console.warn('  [verify_email] Outbound port 25 appears blocked on this network — skipping SMTP verification for this run.');
  }
  return smtpReachable;
}

async function resolve_mx_host(domain) {
  if (mxCache.has(domain)) return mxCache.get(domain);
  let host = null;
  try {
    const records = await dns.resolveMx(domain);
    if (records?.length) {
      host = [...records].sort((a, b) => a.priority - b.priority)[0].exchange;
    }
  } catch { /* no MX record — domain can't receive mail */ }
  mxCache.set(domain, host);
  return host;
}

function read_smtp_response(socket, timeoutMs) {
  return new Promise((resolve) => {
    let buffer = '';
    const cleanup = () => {
      clearTimeout(timer);
      socket.removeListener('data', onData);
      socket.removeListener('error', onErr);
    };
    const onData = (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\r\n').filter(Boolean);
      const last = lines[lines.length - 1];
      // Multi-line SMTP responses continue with "250-"; the final line has a space: "250 ".
      if (last && /^\d{3} /.test(last)) {
        cleanup();
        resolve({ code: parseInt(last.slice(0, 3), 10) });
      }
    };
    const onErr = () => { cleanup(); resolve({ code: 0 }); };
    const timer = setTimeout(() => { cleanup(); resolve({ code: 0 }); }, timeoutMs);
    socket.on('data', onData);
    socket.on('error', onErr);
  });
}

// Opens one connection, runs HELO / MAIL FROM / RCPT TO, returns the RCPT
// response code. code 0 means connect/timeout/protocol failure (inconclusive).
function smtp_probe(host, mailbox) {
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.createConnection({ host, port: SMTP_PORT, timeout: CONNECT_TIMEOUT_MS });
    const done = (result) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch { /* already closed */ }
      resolve(result);
    };

    socket.once('timeout', () => done({ code: 0 }));
    socket.once('error', () => done({ code: 0 }));

    socket.once('connect', async () => {
      try {
        const banner = await read_smtp_response(socket, RESPONSE_TIMEOUT_MS);
        if (banner.code !== 220) return done({ code: banner.code });

        socket.write(`HELO ${HELO_DOMAIN}\r\n`);
        const helo = await read_smtp_response(socket, RESPONSE_TIMEOUT_MS);
        if (helo.code < 200 || helo.code >= 300) return done({ code: helo.code });

        socket.write(`MAIL FROM:<${MAIL_FROM}>\r\n`);
        const mail = await read_smtp_response(socket, RESPONSE_TIMEOUT_MS);
        if (mail.code < 200 || mail.code >= 300) return done({ code: mail.code });

        socket.write(`RCPT TO:<${mailbox}>\r\n`);
        const rcpt = await read_smtp_response(socket, RESPONSE_TIMEOUT_MS);
        socket.write('QUIT\r\n');
        done({ code: rcpt.code });
      } catch {
        done({ code: 0 });
      }
    });
  });
}

async function is_catch_all(host, domain) {
  if (catchAllCache.has(domain)) return catchAllCache.get(domain);
  const probeAddress = `no-such-mailbox-verify-${Date.now()}@${domain}`;
  const { code } = await smtp_probe(host, probeAddress);
  const result = code >= 200 && code < 300; // accepted an address that can't exist -> accepts everything
  catchAllCache.set(domain, result);
  return result;
}

// Returns { status: 'verified' | 'invalid' | 'unverified', catchAll }
//   verified   — mail server confirmed this exact address, domain isn't catch-all
//   invalid    — no MX, or server explicitly rejected the address (5xx)
//   unverified — inconclusive (catch-all domain, greylisting, blocked probe, timeout)
export async function verify_email(email) {
  const domain = (email || '').split('@')[1];
  if (!domain) return { status: 'invalid', catchAll: false };

  if (!(await check_smtp_reachable())) return { status: 'unverified', catchAll: false };

  const host = await resolve_mx_host(domain);
  if (!host) return { status: 'invalid', catchAll: false };

  const catchAll = await is_catch_all(host, domain);
  await sleep(300); // brief pause between the catch-all probe and the real one — polite, not a hammering scan

  const { code } = await smtp_probe(host, email);

  if (code >= 200 && code < 300) return { status: catchAll ? 'unverified' : 'verified', catchAll };
  if (code >= 500 && code < 600) return { status: 'invalid', catchAll };
  return { status: 'unverified', catchAll }; // temp-fail / greylisted / no response
}
