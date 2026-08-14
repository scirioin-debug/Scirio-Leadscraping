// SciRio Dubai/UAE lead-generation — company discovery only, per the Dubai
// system prompt: no contacts, no fit score (tier is rule-based), 9-column
// output. Run: node src/main_dubai.js
import { writeFileSync, existsSync, readFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import axios from 'axios';
import pLimit from 'p-limit';
import { config } from './config.js';
import { run_all_searches_dubai, is_junk_result } from './search_dubai.js';
import { scrape_with_team } from './scrape.js';
import { analyze_dubai } from './analyze_dubai.js';
import { find_company_linkedin } from './linkedin_company_search.js';
import { load_master_list, is_already_scraped, normalize_domain, parse_csv } from './master_list.js';

const RUN_BRIEF_FILE = 'run_brief_dubai.json';
const MASTER_FILE = 'scirio-leads-dubai.csv';
const SUPPRESSION_FILE = 'suppression-dubai.csv';

const EST_COST_PER_ANALYZE_USD = 0.012; // lighter prompt/output than the India pass (max_tokens 800 vs 1200)

const CSV_HEADERS = ['company_name', 'industry', 'tier', 'linkedin_url', 'website', 'emirate', 'campaign_track', 'source', 'date_added'];

function csv_field(v) {
  const s = String(v ?? '');
  return (s.includes(',') || s.includes('"') || s.includes('\n')) ? `"${s.replace(/"/g, '""')}"` : s;
}

function lead_to_row(l) {
  return [l.companyName, l.industry, l.tier, l.linkedinUrl, l.website, l.emirate, l.campaignTrack, l.source, l.dateAdded].map(csv_field);
}

function load_run_brief() {
  const DEFAULTS = { tracks: ['T1','T2','T3','T4','T5','T6','T7','T8'], budgetUsd: 3 };
  if (!existsSync(RUN_BRIEF_FILE)) {
    console.warn(`[Run Brief] ${RUN_BRIEF_FILE} not found — using defaults.\n`);
    return DEFAULTS;
  }
  try {
    const brief = { ...DEFAULTS, ...JSON.parse(readFileSync(RUN_BRIEF_FILE, 'utf8')) };
    brief.maxAnalyzeCalls = Math.max(1, Math.floor(brief.budgetUsd / EST_COST_PER_ANALYZE_USD));
    console.log(`[Run Brief] Tracks: ${brief.tracks.join(', ')} | Budget: $${brief.budgetUsd} (~${brief.maxAnalyzeCalls} URLs analyzed)\n`);
    return brief;
  } catch {
    console.warn(`[Run Brief] Could not parse ${RUN_BRIEF_FILE} — using defaults.\n`);
    return DEFAULTS;
  }
}

// Hard-suppression only (opt-outs / existing clients) — per the Dubai spec,
// agencies are NOT suppressed here; they're routed to Tier 3 as partner
// candidates instead (handled in analyze_dubai.js's tier rule).
function load_suppression_dubai() {
  const domains = new Set();
  if (!existsSync(SUPPRESSION_FILE)) {
    writeFileSync(SUPPRESSION_FILE, [
      '# SciRio Dubai Suppression List — opt-outs and existing clients only.',
      '# Agencies are NOT suppressed here (see Dubai spec §6 Tier 3) — do not add them.',
      '# Format: domain.com (one per line). Lines starting with # are ignored.',
      '',
    ].join('\n'), 'utf8');
    console.log(`[Compliance] Created ${SUPPRESSION_FILE} — add opted-out/client domains here.\n`);
    return domains;
  }
  for (const line of readFileSync(SUPPRESSION_FILE, 'utf8').split('\n')) {
    const entry = line.trim().toLowerCase();
    if (entry && !entry.startsWith('#')) domains.add(entry.replace(/^www\./, ''));
  }
  return domains;
}

// §2.1 non-negotiable: "if you cannot confirm a URL loads and belongs to
// that company, leave the cell blank." A live reachability check, not just
// trusting whatever domain the model wrote down.
async function url_is_alive(url) {
  if (!url) return false;
  const target = url.startsWith('http') ? url : `https://${url}`;
  try {
    const res = await axios.head(target, { timeout: 6_000, maxRedirects: 3, validateStatus: s => s < 500 });
    if (res.status < 400) return true;
  } catch { /* try GET below — some servers reject HEAD */ }
  try {
    const res = await axios.get(target, { timeout: 6_000, maxRedirects: 3, validateStatus: s => s < 500 });
    return res.status < 400;
  } catch {
    return false;
  }
}

function dedup_key(lead) {
  const domain = normalize_domain(lead.website) || '';
  const name = (lead.companyName || '').toLowerCase()
    .replace(/\b(llc|fz-llc|fze|dmcc|ltd)\b/gi, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  return domain || `${name}|${(lead.emirate || '').toLowerCase()}`;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function load_existing_dubai_csv() {
  if (!existsSync(MASTER_FILE)) return [];
  const rows = parse_csv(readFileSync(MASTER_FILE, 'utf8'));
  if (rows.length < 2) return [];
  const header = rows[0];
  const idx = (h) => header.indexOf(h);
  return rows.slice(1).filter(r => r.length > 1).map(r => ({
    companyName: r[idx('company_name')] || null,
    industry: r[idx('industry')] || null,
    tier: parseInt(r[idx('tier')], 10) || null,
    linkedinUrl: r[idx('linkedin_url')] || null,
    website: r[idx('website')] || null,
    emirate: r[idx('emirate')] || null,
    campaignTrack: r[idx('campaign_track')] || null,
    source: r[idx('source')] || null,
    dateAdded: r[idx('date_added')] || null,
  }));
}

async function process_url(result, index, total) {
  const label = `[${index}/${total}]`;
  process.stdout.write(`  ${label} Scraping ${result.url.substring(0, 60)} ... `);
  const content = await scrape_with_team(result.url);
  if (!content) { console.log('SKIP (no content)'); return null; }
  console.log(`OK (${content.length} chars)`);

  process.stdout.write(`  ${label} Analysing ... `);
  const lead = await analyze_dubai(result.url, content, result);
  if (!lead) { console.log('SKIP (not relevant / not a recognised type)'); return null; }
  console.log(`LEAD: ${lead.companyName} [${lead.campaignTrack}] Tier ${lead.tier} (${lead.companyType})`);
  return lead;
}

async function main() {
  console.log('=== SciRio Dubai/UAE Lead Generation ===\n');
  mkdirSync('results', { recursive: true });

  const brief = load_run_brief();
  const master = load_master_list('.');
  console.log(`[Master list] ${master.domains.size} known company domains loaded (all prior scirio-leads*.csv, incl. Dubai).\n`);

  const search_results = await run_all_searches_dubai(brief.tracks);

  const not_seen = search_results.filter(r => {
    const d = normalize_domain(r.url);
    return !(d && master.domains.has(d));
  });
  const already_known = search_results.length - not_seen.length;
  if (already_known > 0) console.log(`[Master list] Skipped ${already_known} URLs already in a prior run's output\n`);

  let filtered = not_seen.filter(r => !is_junk_result(r));
  console.log(`Pre-filter: ${not_seen.length} -> ${filtered.length} URLs (dropped ${not_seen.length - filtered.length} junk)\n`);

  if (brief.maxAnalyzeCalls && filtered.length > brief.maxAnalyzeCalls) {
    const dropped = filtered.length - brief.maxAnalyzeCalls;
    filtered = shuffle(filtered).slice(0, brief.maxAnalyzeCalls);
    console.log(`Budget cap: analyzing ${brief.maxAnalyzeCalls} URLs (dropped ${dropped} to stay within $${brief.budgetUsd})\n`);
  }

  console.log(`Scraping and analysing ${filtered.length} URLs (concurrency: ${config.concurrency})...\n`);
  const limit = pLimit(config.concurrency);
  const raw_leads = [];
  let rejected_not_relevant = 0;

  // Checkpoint every 10 leads — if the process gets interrupted mid-run, the
  // Claude spend that already happened isn't silently lost with no output.
  await Promise.all(filtered.map((r, i) => limit(async () => {
    const lead = await process_url(r, i + 1, filtered.length);
    if (lead) {
      raw_leads.push(lead);
      if (raw_leads.length % 10 === 0) {
        writeFileSync(join('results', 'dubai_leads_progress.json'), JSON.stringify(raw_leads, null, 2));
      }
    } else {
      rejected_not_relevant++;
    }
  })));

  console.log(`\nFound ${raw_leads.length} companies (rejected ${rejected_not_relevant} as not relevant / not a recognised type).\n`);

  // Hard suppression (opt-outs / clients only — agencies are kept, per §6)
  const suppressDomains = load_suppression_dubai();
  const compliant = raw_leads.filter(l => {
    const d = normalize_domain(l.website);
    return !(d && suppressDomains.has(d));
  });
  const suppressed = raw_leads.length - compliant.length;
  if (suppressed > 0) console.log(`[Compliance] Suppressed ${suppressed} leads (opt-outs / clients)\n`);

  // Belt-and-suspenders master-list re-check (name/domain slipped through pre-scrape)
  const newOnly = compliant.filter(l => !is_already_scraped(l, master));
  const already_had = compliant.length - newOnly.length;
  if (already_had > 0) console.log(`[Master list] Dropped ${already_had} more matching a company already on file\n`);

  // §9 dedup — domain primary, company name + emirate fallback
  const dedupMap = new Map();
  for (const l of newOnly) {
    const key = dedup_key(l);
    if (!dedupMap.has(key)) dedupMap.set(key, l);
  }
  const deduped = [...dedupMap.values()];
  console.log(`After dedup: ${deduped.length}\n`);

  // Confirm website (live check) + find company LinkedIn page
  console.log('Confirming websites + looking up company LinkedIn pages...\n');
  const confirm_limit = pLimit(3);
  await Promise.all(deduped.map(l => confirm_limit(async () => {
    if (l.website && !(await url_is_alive(l.website))) {
      l.notes = `${l.notes ? l.notes + '; ' : ''}website did not resolve — blanked`;
      l.website = null;
    }
    l.linkedinUrl = await find_company_linkedin(l.companyName, config.serperApiKey);
  })));

  // Merge into master Dubai CSV — never overwrite prior runs
  const existing = load_existing_dubai_csv();
  const mergedMap = new Map();
  for (const l of existing) mergedMap.set(dedup_key(l), l);
  for (const l of deduped) mergedMap.set(dedup_key(l), l); // this run wins on collision — freshest data
  const finalLeads = [...mergedMap.values()]
    .sort((a, b) => (a.tier - b.tier) || (a.campaignTrack || '').localeCompare(b.campaignTrack || '') || (a.companyName || '').localeCompare(b.companyName || ''));

  const rows = [CSV_HEADERS.join(','), ...finalLeads.map(l => lead_to_row(l).join(','))];
  writeFileSync(MASTER_FILE, rows.join('\r\n'), 'utf8');

  // This run's own leads, saved separately too
  const dateStr = new Date().toISOString().split('T')[0];
  let batchFile = `scirio-leads-dubai-batch-${dateStr}.csv`;
  for (let n = 2; existsSync(batchFile); n++) batchFile = `scirio-leads-dubai-batch-${dateStr}-${n}.csv`;
  const batchRows = [CSV_HEADERS.join(','), ...deduped.map(l => lead_to_row(l).join(','))];
  writeFileSync(batchFile, batchRows.join('\r\n'), 'utf8');

  // Run summary — §11.7 / §12
  console.log(`${'='.repeat(50)}`);
  console.log(`RUN SUMMARY`);
  console.log(`${'='.repeat(50)}`);
  console.log(`New leads this run  : ${deduped.length}`);
  console.log(`Master sheet total  : ${finalLeads.length} (was ${existing.length})`);

  const tiers = { 1: 0, 2: 0, 3: 0 };
  const tracks = {}, emirates = {};
  let blankLinkedin = 0;
  for (const l of deduped) {
    tiers[l.tier] = (tiers[l.tier] || 0) + 1;
    tracks[l.campaignTrack] = (tracks[l.campaignTrack] || 0) + 1;
    emirates[l.emirate] = (emirates[l.emirate] || 0) + 1;
    if (!l.linkedinUrl) blankLinkedin++;
  }
  console.log(`\nTier 1 (priority)   : ${tiers[1]}`);
  console.log(`Tier 2 (bioscience) : ${tiers[2]}`);
  console.log(`Tier 3 (ecosystem)  : ${tiers[3]}`);
  console.log(`\nBy track:`);
  Object.entries(tracks).sort((a, b) => b[1] - a[1]).forEach(([t, c]) => console.log(`  ${t}: ${c}`));
  console.log(`\nBy emirate:`);
  Object.entries(emirates).sort((a, b) => b[1] - a[1]).forEach(([e, c]) => console.log(`  ${e || '(unknown)'}: ${c}`));

  const blankRate = deduped.length > 0 ? Math.round((blankLinkedin / deduped.length) * 100) : 0;
  console.log(`\nBlank LinkedIn      : ${blankLinkedin} / ${deduped.length} (${blankRate}%)`);
  if (blankRate > 30) {
    console.log(`\n*** STOP AND ASK: >30% blank LinkedIn — per spec this usually means the search approach is off, not that the pages don't exist. Review before running again. ***`);
  }

  console.log(`\nMaster CSV saved   -> ${MASTER_FILE}`);
  console.log(`This run's batch   -> ${batchFile}`);
  console.log('\nDone.\n');
}

main().catch(err => { console.error('Fatal error:', err); process.exit(1); });
