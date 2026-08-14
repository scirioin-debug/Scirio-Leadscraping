// Generates likely business-email candidates for a named person at a known
// domain, to be confirmed by verify_email.js — never written to output
// without an SMTP confirmation. Companies are consistent about their email
// format, so if we already know one real address at a domain (from Apollo,
// Prospeo, etc.), that exact pattern is tried first for every other person
// found at the same company.

function clean(s) {
  return (s || '').toLowerCase().replace(/[^a-z]/g, '');
}

const PATTERNS = {
  'first.last': (f, l) => `${f}.${l}`,
  'firstlast':  (f, l) => `${f}${l}`,
  'first_last': (f, l) => `${f}_${l}`,
  'flast':      (f, l) => `${f[0]}${l}`,
  'firstl':     (f, l) => `${f}${l[0]}`,
  'f.last':     (f, l) => `${f[0]}.${l}`,
  'first':      (f) => `${f}`,
};

// Most-common patterns first, kept short so probing stays bounded per contact.
const DEFAULT_ORDER = ['first.last', 'firstlast', 'flast', 'first'];

// Given a real email known to work at this domain, figure out which pattern
// it uses so we can apply the same one to a new person at the same company.
export function infer_pattern(sampleEmail, sampleFirstName, sampleLastName) {
  const local = (sampleEmail.split('@')[0] || '').toLowerCase();
  const f = clean(sampleFirstName);
  const l = clean(sampleLastName);
  if (!f || !l) return null;
  for (const [pattern, build] of Object.entries(PATTERNS)) {
    if (build(f, l) === local) return pattern;
  }
  return null;
}

export function generate_candidates(firstName, lastName, domain, knownPattern) {
  const f = clean(firstName);
  const l = clean(lastName);
  if (!f || !l || !domain) return [];

  const order = knownPattern && PATTERNS[knownPattern]
    ? [knownPattern, ...DEFAULT_ORDER.filter(p => p !== knownPattern)]
    : DEFAULT_ORDER;

  const seen = new Set();
  const candidates = [];
  for (const pattern of order) {
    const email = `${PATTERNS[pattern](f, l)}@${domain}`;
    if (!seen.has(email)) { seen.add(email); candidates.push(email); }
  }
  return candidates;
}
