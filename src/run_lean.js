// Budget-capped, company-only lead run: no contact enrichment, no timing search.
// Uses Haiku + a trimmed schema so $5 buys ~1500-2000 classification calls instead of ~300.
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'fs';
import { join } from 'path';
import pLimit from 'p-limit';
import { config } from './config.js';
import { run_all_searches, is_junk_result } from './search.js';
import { scrape } from './scrape.js';
import { analyze_lean } from './analyze_lean.js';
import { load_suppression_list, build_compliance_filter } from './suppress.js';
import { load_run_brief } from './runbrief.js';

mkdirSync('results', { recursive: true });

const MAX_ANALYZE_CALLS = parseInt(process.env.MAX_ANALYZE_CALLS || '1800', 10);
const SIZE_OK = new Set(['1-10', '11-50', '51-200']);

function save_json(filename, data) {
  writeFileSync(join('results', filename), JSON.stringify(data, null, 2));
}

function extract_domain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
}

function parse_csv_row(line) {
  const result = [];
  let cur = '', inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQuotes = false;
      } else cur += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { result.push(cur); cur = ''; }
    else cur += c;
  }
  result.push(cur);
  return result;
}

// Everything already in the master sheet or suppression list — skip before spending a token on it.
function load_known_domains() {
  const known = new Set();
  if (existsSync('scirio-leads.csv')) {
    const raw = readFileSync('scirio-leads.csv', 'utf8').split(/\r?\n/).filter(Boolean);
    if (raw.length > 1) {
      const header = parse_csv_row(raw[0]);
      const idx = header.indexOf('website');
      if (idx !== -1) {
        for (const line of raw.slice(1)) {
          const domain = extract_domain(parse_csv_row(line)[idx]);
          if (domain) known.add(domain);
        }
      }
    }
  }
  const { domains } = load_suppression_list();
  for (const d of domains) known.add(d);

  // Also exclude everything already scraped/found in prior lean-run waves,
  // so a wider second pass doesn't re-spend on the same candidates.
  for (const f of ['leads_raw_lean.json', 'leads_lean_all.json', 'leads_lean_final.json']) {
    const path = join('results', f);
    if (!existsSync(path)) continue;
    try {
      const prior = JSON.parse(readFileSync(path, 'utf8'));
      for (const lead of prior) {
        const d = extract_domain(lead.website);
        if (d) known.add(d);
      }
    } catch { /* skip unreadable file */ }
  }

  return known;
}

function normalize_name(name) {
  return (name || '').toLowerCase()
    .replace(/pvt\.?\s*ltd\.?|private\s+limited|limited|llp/gi, '')
    .replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

function dedup(leads) {
  const map = new Map();
  for (const lead of leads) {
    const key = extract_domain(lead.website) || normalize_name(lead.companyName);
    if (!key) continue;
    if (!map.has(key)) map.set(key, lead);
  }
  return [...map.values()];
}

const CSV_HEADERS = ['company_name', 'website', 'linkedin', 'industry_area', 'segment', 'company_size', 'company_type'];

function csv_field(val) {
  const s = String(val ?? '');
  return (s.includes(',') || s.includes('"') || s.includes('\n')) ? `"${s.replace(/"/g, '""')}"` : s;
}

function type_priority(t) {
  if (t === 'CDMO' || t === 'CRO') return 0;
  if (t === 'Startup') return 1;
  return 2;
}

function save_csv(leads) {
  const sorted = [...leads].sort((a, b) => {
    const p = type_priority(a.companyType) - type_priority(b.companyType);
    return p !== 0 ? p : (a.companyName || '').localeCompare(b.companyName || '');
  });
  const rows = [
    CSV_HEADERS.join(','),
    ...sorted.map(l => [
      l.companyName, l.website, l.companyLinkedin || '', l.industryArea, l.campaignTrack, l.companySize, l.companyType,
    ].map(csv_field).join(',')),
  ];
  writeFileSync('scirio-leads-new-lean.csv', rows.join('\r\n'), 'utf8');
  console.log(`\nCSV saved -> scirio-leads-new-lean.csv (${sorted.length} companies)`);
}

async function process_url(url_result, index, total) {
  const { url, title, snippet, queryType } = url_result;
  const label = `[${index}/${total}]`;
  process.stdout.write(`  ${label} ${url.substring(0, 65)} ... `);

  const content = await scrape(url);
  if (!content) { console.log('SKIP (no content)'); return null; }

  const lead = await analyze_lean(url, content, { title, snippet, queryType });
  if (!lead) { console.log('not relevant'); return null; }

  console.log(`LEAD: ${lead.companyName} [${lead.campaignTrack}/${lead.companyType}] size=${lead.companySize} research=${lead.hasResearchSignal}`);
  return lead;
}

async function main() {
  console.log('=== SciRio Lean Company Run (budget-capped, no contact enrichment) ===\n');

  const brief = load_run_brief();
  const known_domains = load_known_domains();
  console.log(`[Dedup] ${known_domains.size} known domains loaded from master sheet + suppression list.\n`);

  const search_results = await run_all_searches(brief.tracks);
  save_json('search_results_lean.json', search_results);

  const after_junk = search_results.filter(r => !is_junk_result(r));
  const after_known = after_junk.filter(r => {
    const d = extract_domain(r.url);
    return !(d && known_domains.has(d));
  });
  console.log(`Search: ${search_results.length} URLs -> ${after_junk.length} after junk filter -> ${after_known.length} after known-domain filter\n`);

  const candidates = after_known.slice(0, MAX_ANALYZE_CALLS);
  if (after_known.length > MAX_ANALYZE_CALLS) {
    console.log(`[Budget] Capping at ${MAX_ANALYZE_CALLS} calls (${after_known.length - MAX_ANALYZE_CALLS} candidates left unprocessed — safe to re-run later).\n`);
  }

  const limit = pLimit(config.concurrency);
  const raw_leads = [];
  let calls_made = 0;

  await Promise.all(candidates.map((result, i) =>
    limit(async () => {
      calls_made++;
      const lead = await process_url(result, i + 1, candidates.length);
      if (lead) {
        raw_leads.push(lead);
        if (raw_leads.length % 25 === 0) save_json('leads_raw_lean.json', raw_leads);
      }
    }),
  ));
  save_json('leads_raw_lean.json', raw_leads);

  const suppression = load_suppression_list();
  const is_compliant = build_compliance_filter(suppression);
  const compliant = raw_leads.map(is_compliant).filter(Boolean);

  const deduped = dedup(compliant);
  save_json('leads_lean_all.json', deduped);

  const qualified = deduped.filter(l => SIZE_OK.has(l.companySize) && l.hasResearchSignal !== false);

  console.log(`\n${'='.repeat(50)}`);
  console.log('RUN SUMMARY');
  console.log(`${'='.repeat(50)}`);
  console.log(`Claude calls made        : ${calls_made} (est. cost $${(calls_made * 0.002).toFixed(2)})`);
  console.log(`Relevant companies found : ${raw_leads.length}`);
  console.log(`After compliance filter  : ${compliant.length}`);
  console.log(`After dedup              : ${deduped.length}`);
  console.log(`Under 200 employees + research-backed : ${qualified.length}`);

  const size_unknown = deduped.filter(l => l.companySize === 'unknown').length;
  if (size_unknown) console.log(`(${size_unknown} deduped companies had unknown size — excluded from the qualified count, not fabricated)`);

  save_csv(qualified);
  save_json('leads_lean_qualified.json', qualified);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
