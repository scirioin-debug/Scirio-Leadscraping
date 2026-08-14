// Quick-scan mode — high-volume, low-cost lead discovery with a minimal
// schema (company name, industry, website, LinkedIn only — no contact
// enrichment, no research/comms-gap signals). Run: node src/quickscan.js [budgetUsd]
//
// Why this is cheaper than main.js: main.js spends one claude-sonnet-4-6 call
// per URL (~$0.015 each) doing deep extraction off full scraped page content.
// This mode batches ~15 search-result snippets into a single claude-haiku-4-5
// call and asks only for the 4 minimal fields — no page scraping, no deep
// research fields. That drops cost/URL by roughly 30-50x, which is what
// makes ">30 leads for $1" achievable at all.
import { writeFileSync } from 'fs';
import axios from 'axios';
import Anthropic from '@anthropic-ai/sdk';
import pLimit from 'p-limit';
import { config } from './config.js';
import { run_all_searches, is_junk_result } from './search.js';
import { load_suppression_list, build_compliance_filter } from './suppress.js';
import { load_master_list, normalize_domain } from './master_list.js';
import { linkedin_snippet_search } from './linkedin_snippet_search.js';

const client = new Anthropic({ apiKey: config.anthropicApiKey });

const NON_COMPANY_DOMAINS = new Set([
  'linkedin.com', 'crunchbase.com', 'tracxn.com', 'f6s.com', 'growthlist.co',
  'ycombinator.com', 'twitter.com', 'x.com', 'facebook.com', 'wikipedia.org',
  'techcrunch.com', 'inc42.com', 'yourstory.com', 'entrackr.com',
]);

// Cheap fallback for leads Haiku didn't confidently attach a domain to —
// one Serper search for the company's own site, first non-aggregator result.
async function find_website(companyName, serperApiKey) {
  try {
    const res = await axios.post('https://google.serper.dev/search',
      { q: `${companyName} official website`, num: 5 },
      { headers: { 'X-API-KEY': serperApiKey, 'Content-Type': 'application/json' }, timeout: 8_000 });
    const organic = res.data?.organic || [];
    for (const r of organic) {
      try {
        const host = new URL(r.link).hostname.replace(/^www\./, '');
        // Match the domain itself or any subdomain of it (e.g. in.linkedin.com
        // must be caught by the linkedin.com entry, not just an exact match).
        const isNonCompany = [...NON_COMPANY_DOMAINS].some(d => host === d || host.endsWith(`.${d}`));
        if (!isNonCompany) return host;
      } catch { /* skip malformed */ }
    }
  } catch { /* skip */ }
  return null;
}

const BATCH_SIZE = 15;
// Conservative estimate for one batched Haiku call (~15 short snippets in,
// ~15 short JSON objects out, system prompt cached after the first call).
const EST_COST_PER_BATCH_USD = 0.006;

const SYSTEM_PROMPT = `You are a fast company-identification filter for SciRio, an India-focused science-communication company targeting bioscience/biotech/pharma/healthtech organisations (biopharma, diagnostics, medtech, CROs/CDMOs, health-tech, agri/industrial biotech, academic/research orgs).

For each numbered search result, decide if it identifies ONE real, specific bioscience-related company or organisation based in India — not a listicle ("top 10 startups"), directory, government funding scheme, market-research report, or multi-company aggregator page.

Return ONLY a JSON array, one object per input item, same order, no markdown:
[{"i": 1, "isRelevant": true, "companyName": "...", "industryArea": "...", "website": "company's own domain or null", "country": "..."}]

Be fast and decisive — this is a lightweight filter, not deep research. If snippet is too thin to be sure, mark isRelevant false rather than guessing.`;

function build_batch_prompt(items) {
  return items.map((r, i) => `${i + 1}. [${r.title}] ${r.snippet} (url: ${r.url})`).join('\n');
}

function extract_domain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
}

async function analyze_batch(items) {
  try {
    const res = await client.messages.create({
      model: 'claude-haiku-4-5',
      max_tokens: 2000,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: build_batch_prompt(items) }],
    });
    const raw = res.content[0]?.text || '';
    const match = raw.match(/\[[\s\S]*\]/);
    if (!match) return [];
    return JSON.parse(match[0]);
  } catch (err) {
    console.error('  [quickscan] batch error:', err.message);
    return [];
  }
}

function csv_field(v) {
  const s = String(v ?? '');
  return (s.includes(',') || s.includes('"') || s.includes('\n')) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function main() {
  const budgetUsd = parseFloat(process.argv[2] || '1');
  const maxBatches = Math.max(1, Math.floor(budgetUsd / EST_COST_PER_BATCH_USD));
  console.log(`=== Quick-scan (budget $${budgetUsd}, ~${maxBatches} batches, ~${maxBatches * BATCH_SIZE} URLs) ===\n`);

  const master = load_master_list('.');
  console.log(`[Master list] ${master.domains.size} known domains loaded — new leads checked against this.\n`);

  const search_results = await run_all_searches(['T1','T2','T3','T4','T5','T6','T7','T8'], null);

  const not_seen = search_results.filter(r => {
    const d = normalize_domain(r.url);
    return !(d && master.domains.has(d));
  });
  const filtered = not_seen.filter(r => !is_junk_result(r));
  console.log(`${search_results.length} found -> ${not_seen.length} not-already-known -> ${filtered.length} after junk filter\n`);

  const batches = [];
  for (let i = 0; i < filtered.length && batches.length < maxBatches; i += BATCH_SIZE) {
    batches.push(filtered.slice(i, i + BATCH_SIZE));
  }
  console.log(`Scanning ${Math.min(filtered.length, batches.length * BATCH_SIZE)} URLs in ${batches.length} batches...\n`);

  const limit = pLimit(3);
  const found = [];
  let batchesDone = 0;
  await Promise.all(batches.map(batch => limit(async () => {
    const results = await analyze_batch(batch);
    for (const r of results) {
      if (!r || !r.isRelevant) continue;
      const src = batch[r.i - 1];
      if (!src) continue;
      // Only trust the URL's own domain as "website" when the source URL is
      // plausibly the company's own site (its title mentions the company name),
      // not a third-party article about the company — never fabricate a domain.
      const urlDomain = extract_domain(src.url);
      const looksLikeOwnSite = r.companyName && urlDomain &&
        src.title.toLowerCase().includes(r.companyName.toLowerCase().split(' ')[0]);
      found.push({
        companyName: r.companyName || src.title,
        industryArea: r.industryArea || null,
        website: r.website || (looksLikeOwnSite ? urlDomain : null),
        country: r.country || null,
      });
    }
    batchesDone++;
    process.stdout.write(`  [${batchesDone}/${batches.length}] batches done\r`);
  })));
  console.log(`\n\nRaw hits: ${found.length}`);

  // India only
  const indiaOnly = found.filter(l => !l.country || l.country.toLowerCase().includes('india'));

  // Dedup by domain (fallback: normalised company name) — within this run
  const dedupMap = new Map();
  for (const l of indiaOnly) {
    const key = (l.website || '').toLowerCase().replace(/^www\./, '')
      || (l.companyName || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
    if (!key) continue;
    if (!dedupMap.has(key)) dedupMap.set(key, l);
  }
  const deduped = [...dedupMap.values()];

  // Compliance — suppression list / competitors (no email field here, so the
  // personal-email-stripping part of the filter is a no-op, which is fine)
  const suppression = load_suppression_list();
  const is_compliant = build_compliance_filter(suppression);
  const compliant = deduped.map(is_compliant).filter(Boolean);
  console.log(`India + deduped + compliant: ${compliant.length}\n`);

  // Fill missing websites + LinkedIn per surviving lead (Serper-based, not
  // part of the $ budget above — Serper cost is separate and small).
  console.log('Filling missing websites + LinkedIn profiles...\n');
  const fill_limit = pLimit(3);
  await Promise.all(compliant.map(l => fill_limit(async () => {
    if (!l.website) {
      try { l.website = await find_website(l.companyName, config.serperApiKey); } catch { /* leave null */ }
    }
    try {
      const li = await linkedin_snippet_search(l.companyName, config.serperApiKey);
      l.linkedinUrl = li?.linkedinUrl || null;
    } catch { l.linkedinUrl = null; }
  })));

  const HEADERS = ['company_name', 'industry_area', 'website', 'linkedin_url'];
  const rows = [HEADERS.join(','), ...compliant.map(l =>
    [l.companyName, l.industryArea, l.website, l.linkedinUrl].map(csv_field).join(','))];
  const dateStr = new Date().toISOString().split('T')[0];
  const filename = `scirio-leads-quickscan-${dateStr}.csv`;
  writeFileSync(filename, rows.join('\r\n'), 'utf8');

  console.log(`${'='.repeat(50)}`);
  console.log(`QUICK-SCAN COMPLETE`);
  console.log(`${'='.repeat(50)}`);
  console.log(`Leads: ${compliant.length}`);
  console.log(`With LinkedIn: ${compliant.filter(l => l.linkedinUrl).length}`);
  console.log(`Saved -> ${filename}`);
  console.log(`Note: this run's leads are NOT merged into scirio-leads.csv (separate minimal-field file).`);
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
