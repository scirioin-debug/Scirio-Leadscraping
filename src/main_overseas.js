// SciRio Overseas Scraping Agent — runs the spec in Overseasscarpingfilter.pdf exactly.
// Geography: Singapore + Malaysia (all §4 segments), Indonesia (§2.3 eligible segments only). Japan on hold.
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';
import pLimit from 'p-limit';
import { config } from './config.js';
const search_module_path = process.argv[2]
  ? pathToFileURL(resolve(process.argv[2])).href
  : './search_overseas.js';
const { run_all_searches, is_junk_result } = await import(search_module_path);
import { scrape_with_team } from './scrape.js';
import { analyze } from './analyze_overseas.js';
import { enrich_contact } from './enrich.js';
import { load_suppression_list } from './suppress.js';
import { map_persona } from './segments_overseas.js';

mkdirSync('results', { recursive: true });

function save_json(filename, data) {
  writeFileSync(join('results', filename), JSON.stringify(data, null, 2));
}

const CSV_HEADERS = [
  'company_name', 'company_linkedin_url', 'website', 'industry_segment', 'sub_industry',
  'employee_count', 'country', 'contact_name', 'contact_title', 'persona',
  'contact_linkedin_url', 'email', 'email_status', 'relevance', 'relevance_note',
  'source', 'date_collected',
];

function csv_field(val) {
  const s = String(val ?? '');
  return (s.includes(',') || s.includes('"') || s.includes('\n'))
    ? `"${s.replace(/"/g, '""')}"`
    : s;
}

function lead_to_row(l) {
  return [
    l.company_name, l.company_linkedin_url, l.website, l.industry_segment, l.sub_industry,
    l.employee_count, l.country, l.contact_name, l.contact_title, l.persona,
    l.contact_linkedin_url, l.email, l.email_status, l.relevance, l.relevance_note,
    l.source, l.date_collected,
  ].map(csv_field);
}

function save_csv(leads) {
  const rows = [CSV_HEADERS.join(','), ...leads.map(l => lead_to_row(l).join(','))];
  writeFileSync('scirio-leads-overseas.csv', rows.join('\r\n'), 'utf8');
  console.log(`CSV saved -> scirio-leads-overseas.csv (${leads.length} rows)`);
}

function extract_domain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
}

// §2.9 — dedup within AND across runs; normalise domain before comparing.
function load_master_leads() {
  const master_file = join('results', 'overseas_leads_final.json');
  if (existsSync(master_file)) {
    try {
      const prior = JSON.parse(readFileSync(master_file, 'utf8'));
      const domains = new Set(prior.map(l => extract_domain(l.website) || (l.website || '').toLowerCase()).filter(Boolean));
      console.log(`[Dedup] Loaded ${prior.length} companies from prior overseas master list.\n`);
      return { leads: prior, domains };
    } catch { /* start fresh if unreadable */ }
  }
  return { leads: [], domains: new Set() };
}

// §10 competitor / suppression — company or contact matching suppression.csv, or matching
// science-comm/med-comms/marketing-agency signals, must be dropped.
const COMPETITOR_SIGNALS = [
  'med-comm', 'medcomm', 'medical communications agency',
  'science communication agency', 'healthcare communications agency',
  'pharma marketing agency', 'biotech marketing agency',
  'content marketing agency', 'scicomm agency',
];
const PERSONAL_EMAIL_DOMAINS = new Set([
  'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com',
  'live.com', 'msn.com', 'aol.com', 'mail.com', 'protonmail.com',
]);

function apply_compliance(lead, suppression) {
  const domain = extract_domain(lead.website);
  const nameAndSite = `${lead.company_name || ''} ${lead.website || ''}`.toLowerCase();

  if (domain && suppression.domains.has(domain)) return null;
  if (lead.email && suppression.emails.has(lead.email.toLowerCase())) return null;
  if (COMPETITOR_SIGNALS.some(kw => nameAndSite.includes(kw))) return null;

  if (lead.email) {
    const emailDomain = (lead.email.split('@')[1] || '').toLowerCase();
    if (PERSONAL_EMAIL_DOMAINS.has(emailDomain)) {
      lead = { ...lead, email: null, email_status: 'none' };
    }
  }
  return lead;
}

function dedup(leads) {
  const map = new Map();
  for (const lead of leads) {
    const domain = extract_domain(lead.website) || '';
    const name = (lead.company_name || '').toLowerCase()
      .replace(/pte\.?\s*ltd\.?|sdn\.?\s*bhd\.?|pt\.?\s|private\s+limited|limited|llp/gi, '')
      .replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
    const key = domain || name;
    if (!key) continue;
    const existing = map.get(key);
    const relevance_rank = { strong: 3, medium: 2, weak: 1 };
    const better = !existing
      || (relevance_rank[lead.relevance] || 0) > (relevance_rank[existing.relevance] || 0)
      || (lead.email_status === 'verified' && existing.email_status !== 'verified');
    if (better) map.set(key, lead);
  }
  return [...map.values()];
}

async function process_url(url_result, index, total) {
  const { url, title, snippet, country } = url_result;
  const label = `[${index}/${total}]`;

  process.stdout.write(`  ${label} (${country}) Scraping ${url.substring(0, 60)} ... `);
  const content = await scrape_with_team(url);
  if (!content) {
    console.log('SKIP (no content)');
    return null;
  }
  console.log(`OK (${content.length} chars)`);

  process.stdout.write(`  ${label} Analysing ... `);
  const lead = await analyze(url, content, { title, snippet, country });
  if (!lead || lead.isRelevant === false) {
    console.log(`SKIP (${lead?._dropped_reason || 'not relevant'})`);
    return lead && lead.isRelevant === false ? { _dropped: true, reason: lead._dropped_reason } : null;
  }
  console.log(`LEAD: ${lead.company_name} [${lead.industry_segment}] relevance=${lead.relevance}`);
  return lead;
}

async function main() {
  console.log('=== SciRio Overseas Scraping Agent (SG / MY / ID) ===\n');

  const master = load_master_leads();

  // §3 — search, then scrape + analyse
  const search_results = await run_all_searches();
  save_json('overseas_search_results.json', search_results);

  const filtered_results = search_results.filter(r => !is_junk_result(r));
  console.log(`Pre-filter: ${search_results.length} -> ${filtered_results.length} URLs (dropped ${search_results.length - filtered_results.length} junk)\n`);

  console.log(`Scraping and analysing ${filtered_results.length} URLs (concurrency: ${config.concurrency})...\n`);
  const limit = pLimit(config.concurrency);
  const total = filtered_results.length;
  const raw_leads = [];
  const drop_reasons = {};

  const tasks = filtered_results.map((result, i) =>
    limit(async () => {
      const lead = await process_url(result, i + 1, total);
      if (lead && lead._dropped) {
        drop_reasons[lead.reason] = (drop_reasons[lead.reason] || 0) + 1;
      } else if (lead) {
        raw_leads.push(lead);
        if (raw_leads.length % 10 === 0) save_json('overseas_leads_progress.json', raw_leads);
      }
    }),
  );
  await Promise.all(tasks);
  save_json('overseas_leads_raw.json', raw_leads);

  // Compliance -> cross-run/master dedup -> within-run dedup
  const suppression = load_suppression_list();
  const compliant = raw_leads.map(l => apply_compliance(l, suppression)).filter(Boolean);
  const suppressed_count = raw_leads.length - compliant.length;

  const not_seen_before = compliant.filter(l => {
    const d = extract_domain(l.website);
    return !(d && master.domains.has(d));
  });
  const cross_run_dupes = compliant.length - not_seen_before.length;

  const leads = dedup(not_seen_before);

  // Contact enrichment (Apollo -> Hunter -> Snov -> Prospeo -> PDL waterfall) for companies
  // that came out of analysis with no verified contact yet, to fill persona / LinkedIn / verified email.
  const enrich_keys = {
    apolloApiKey: config.apolloApiKey, hunterApiKey: config.hunterApiKey,
    snovClientId: config.snovClientId, snovClientSecret: config.snovClientSecret,
    prospeoApiKey: config.prospeoApiKey, pdlApiKey: config.pdlApiKey,
  };
  const has_enrichment = Object.values(enrich_keys).some(Boolean);

  if (has_enrichment) {
    const needs_enrich = leads.filter(l => l.email_status !== 'verified' || !l.contact_name);
    console.log(`\nEnriching ${needs_enrich.length} companies for verified contacts / LinkedIn URLs...\n`);
    const enrich_limit = pLimit(1);
    await Promise.all(needs_enrich.map(lead =>
      enrich_limit(async () => {
        const domain = extract_domain(lead.website);
        if (!domain) return;
        const contact = await enrich_contact(domain, enrich_keys);
        if (!contact) return;
        // §6 persona keywords are recomputed from the enriched title — never trust the India-persona
        // label enrich.js assigns internally.
        lead.contact_name = contact.contactName || lead.contact_name;
        lead.contact_title = contact.contactTitle || lead.contact_title;
        lead.persona = map_persona(lead.contact_title) || lead.persona;
        if (contact.email && !PERSONAL_EMAIL_DOMAINS.has((contact.email.split('@')[1] || '').toLowerCase())) {
          lead.email = contact.email;
          lead.email_status = contact.emailStatus === 'verified' ? 'verified' : 'unverified';
        }
        lead.contact_linkedin_url = contact.linkedinUrl || lead.contact_linkedin_url || null;
        lead.company_linkedin_url = contact._apolloCompanyLinkedin || contact._pdlCompanyLinkedin || lead.company_linkedin_url || null;
        if (contact._apolloCompanySize && lead.employee_count === 'unknown') lead.employee_count = contact._apolloCompanySize;
        if (contact._pdlCompanySize && lead.employee_count === 'unknown') lead.employee_count = contact._pdlCompanySize;
        const src = contact._source ? `[${contact._source}]` : '';
        console.log(`  ${lead.company_name} -> ${lead.contact_name || '(no contact)'} ${src}`);
      }),
    ));
  } else {
    console.log('\n[Enrich] No provider API keys set — skipping contact enrichment.\n');
  }

  // Merge into the master list — prior leads are untouched, new leads are appended.
  const all_leads = dedup([...master.leads, ...leads]);
  save_json('overseas_leads_final.json', all_leads);

  // ── Run summary (§8.7 / §9 Definition of Done) ──────────────────────────
  console.log(`\n${'='.repeat(50)}`);
  console.log('RUN SUMMARY');
  console.log('='.repeat(50));
  console.log(`URLs found            : ${search_results.length}`);
  console.log(`After pre-filter      : ${total}`);
  console.log(`Candidates analysed   : ${raw_leads.length}`);
  console.log(`Suppressed (opt-out/competitor/personal-email) : ${suppressed_count}`);
  console.log(`Already in master list (cross-run dedup) : ${cross_run_dupes}`);
  console.log(`New leads this run    : ${leads.length}`);
  console.log(`Master total after merge : ${all_leads.length}\n`);

  console.log('Dropped during analysis, by reason:');
  Object.entries(drop_reasons).sort((a, b) => b[1] - a[1]).forEach(([r, c]) => console.log(`  ${r}: ${c}`));

  const relevance_counts = { strong: 0, medium: 0, weak: 0 };
  const segment_counts = {};
  const country_counts = {};
  let unknown_headcount = 0, with_contact = 0, verified = 0;

  for (const l of all_leads) {
    relevance_counts[l.relevance] = (relevance_counts[l.relevance] || 0) + 1;
    segment_counts[l.industry_segment] = (segment_counts[l.industry_segment] || 0) + 1;
    country_counts[l.country] = (country_counts[l.country] || 0) + 1;
    if (l.employee_count === 'unknown') unknown_headcount++;
    if (l.contact_name) with_contact++;
    if (l.email_status === 'verified') verified++;
  }

  console.log(`\n[Master totals after merge]`);
  console.log(`Relevance — strong: ${relevance_counts.strong} | medium: ${relevance_counts.medium} | weak: ${relevance_counts.weak}`);
  console.log(`Unknown headcount (held for review): ${unknown_headcount}`);
  console.log(`Contacts found: ${with_contact} / ${all_leads.length}`);
  console.log(`Verified-email rate: ${with_contact > 0 ? Math.round((verified / with_contact) * 100) : 0}% (${verified}/${with_contact})`);

  console.log('\nBy country:');
  Object.entries(country_counts).forEach(([c, n]) => console.log(`  ${c}: ${n}`));

  console.log('\nBy segment:');
  Object.entries(segment_counts).sort((a, b) => b[1] - a[1]).forEach(([s, n]) => console.log(`  ${s}: ${n}`));

  if (all_leads.length === 0) {
    console.log('\nNo leads to export. Done.');
    return;
  }

  save_csv(all_leads);
  console.log('\nDone. Open scirio-leads-overseas.csv in Google Sheets or Excel.\n');
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
