import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { join } from 'path';
import pLimit from 'p-limit';
import { config } from './config.js';
import { run_all_searches, is_junk_result } from './search.js';
import { scrape_with_team } from './scrape.js';
import { analyze } from './analyze.js';
import { enrich_contact } from './enrich.js';
import { load_suppression_list, build_compliance_filter } from './suppress.js';
import { find_timing_signals } from './newsearch.js';
import { load_run_brief } from './runbrief.js';
import { load_master_list, is_already_scraped, normalize_domain, load_existing_leads_csv } from './master_list.js';

mkdirSync('results', { recursive: true });

function save_json(filename, data) {
  writeFileSync(join('results', filename), JSON.stringify(data, null, 2));
}

const CSV_HEADERS = [
  'lead_id', 'date_added', 'company_name', 'website', 'country', 'city',
  'company_size', 'industry_area', 'company_type', 'campaign_track',
  'company_description', 'company_linkedin',
  'contact_name', 'contact_title', 'persona', 'email', 'email_status',
  'linkedin_url', 'phone',
  'research_signals', 'comms_gap_signals', 'timing_signals', 'data_freshness',
  'personalization_hook', 'source', 'status',
];

function csv_field(val) {
  const s = String(val ?? '');
  return (s.includes(',') || s.includes('"') || s.includes('\n'))
    ? `"${s.replace(/"/g, '""')}"`
    : s;
}

function lead_to_row(lead) {
  return [
    lead.lead_id, lead.dateAdded, lead.companyName, lead.website,
    lead.country, lead.city, lead.companySize, lead.industryArea,
    lead.companyType, lead.campaignTrack,
    lead.companyDescription, lead.companyLinkedin,
    lead.contactName, lead.contactTitle, lead.persona,
    lead.email, lead.emailStatus, lead.linkedinUrl, lead.phone,
    lead.researchSignals, lead.commsGapSignals, lead.timingSignals, lead.dataFreshness,
    lead.personalizationHook,
    lead.source, lead.status,
  ].map(csv_field);
}

function save_csv(leads) {
  const rows = [
    CSV_HEADERS.join(','),
    ...leads.map(l => lead_to_row(l).join(',')),
  ];
  writeFileSync('scirio-leads.csv', rows.join('\r\n'), 'utf8');
  console.log(`CSV saved → scirio-leads.csv (${leads.length} leads)`);
}

// No fit-score ranking — when two records collide on the same company, the
// tie-break is just "which one has more useful information," not a priority
// judgement. Verified email counts most since that's the hardest thing to get.
function lead_completeness(lead) {
  let n = 0;
  if (lead.emailStatus === 'verified') n += 3;
  else if (lead.email) n += 1;
  if (lead.contactName) n++;
  if (lead.researchSignals) n++;
  if (lead.commsGapSignals) n++;
  if (lead.timingSignals) n++;
  if (lead.companyDescription) n++;
  return n;
}

function dedup_leads(leads) {
  // §9 dedup key: normalised domain (primary) + contact email (secondary)
  const map = new Map();
  for (const lead of leads) {
    const key = dedup_key(lead);
    if (!key) continue;
    const existing = map.get(key);
    if (!existing || lead_completeness(lead) > lead_completeness(existing)) {
      map.set(key, lead);
    }
  }
  return [...map.values()];
}

function dedup_key(lead) {
  const domain = extract_domain(lead.website) || '';
  const name = (lead.companyName || '').toLowerCase()
    .replace(/pvt\.?\s*ltd\.?|private\s+limited|limited|llp/gi, '')
    .replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  return domain || name;
}

// Merges this run's leads into the existing master CSV's leads. Unlike
// dedup_leads (within-run only), this preserves the *identity* of a company
// that already existed: if the new-run record wins, it still inherits the
// old lead_id rather than getting renumbered.
function merge_with_master(newLeads, existingLeads) {
  const map = new Map();
  for (const lead of existingLeads) {
    const key = dedup_key(lead);
    if (key) map.set(key, lead);
  }
  for (const lead of newLeads) {
    const key = dedup_key(lead);
    if (!key) continue;
    const existing = map.get(key);
    if (!existing) { map.set(key, lead); continue; }

    if (lead_completeness(lead) > lead_completeness(existing)) {
      map.set(key, { ...lead, lead_id: existing.lead_id || lead.lead_id });
    }
  }
  return [...map.values()];
}

// Only assigns IDs to leads that don't already have one (i.e. new this run —
// leads merged in from a prior run's CSV keep their original lead_id so the
// same company doesn't get re-numbered every run).
function assign_lead_ids(leads) {
  const year = new Date().getFullYear();
  let maxExisting = 0;
  for (const l of leads) {
    const m = /^SR-\d{4}-(\d+)$/.exec(l.lead_id || '');
    if (m) maxExisting = Math.max(maxExisting, parseInt(m[1], 10));
  }
  let next = maxExisting + 1;
  return leads.map(lead =>
    lead.lead_id ? lead : { ...lead, lead_id: `SR-${year}-${String(next++).padStart(4, '0')}` },
  );
}

async function process_url(url_result, index, total) {
  const { url, title, snippet, queryType } = url_result;
  const label = `[${index}/${total}]`;

  process.stdout.write(`  ${label} Scraping ${url.substring(0, 65)} ... `);
  const content = await scrape_with_team(url);
  if (!content) {
    console.log('SKIP (no content)');
    return null;
  }
  console.log(`OK (${content.length} chars)`);

  process.stdout.write(`  ${label} Analysing ... `);
  const lead = await analyze(url, content, { title, snippet, queryType });
  if (!lead) {
    console.log('SKIP (not relevant)');
    return null;
  }
  console.log(`LEAD: ${lead.companyName} [${lead.campaignTrack}]`);
  return lead;
}

function extract_domain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
}

// Fisher-Yates — used so a budget cap doesn't just keep the first N results
// (which would skew toward whichever track's queries happen to run first).
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Upper bound of an employee-count band, for filtering against employeeMax.
const BAND_UPPER = { '1-10': 10, '11-50': 50, '51-200': 200, '201-500': 500, '500+': Infinity };

async function main() {
  console.log('=== SciRio Lead Generation Tool ===\n');

  // Step 0: Load run brief (§7.1) + master list of every company already
  // scraped in a previous run (all scirio-leads*.csv on disk)
  const brief = load_run_brief();
  const master = load_master_list('.');
  console.log(`[Master list] Loaded ${master.domains.size} known company domains from ${master.filesRead} prior-run CSV(s) (${master.rowsRead} rows) — new leads will be checked against this.\n`);

  // Step 1: Search — filtered to brief tracks (+ optional stage focus)
  const search_results = await run_all_searches(brief.tracks, brief.companyStageFocus);
  save_json('search_results.json', search_results);

  // Step 1b: Drop URLs whose domain we've already scraped in a prior run —
  // before spending any analysis budget on a company we already have.
  const not_seen_before = search_results.filter(r => {
    const domain = normalize_domain(r.url);
    return !(domain && master.domains.has(domain));
  });
  const already_known = search_results.length - not_seen_before.length;
  if (already_known > 0) console.log(`[Master list] Skipped ${already_known} URLs from companies already in a prior run's output\n`);

  // Step 2: Rule-based pre-filter (free — no API call)
  let filtered_results = not_seen_before.filter(r => !is_junk_result(r));
  console.log(`Pre-filter: ${not_seen_before.length} → ${filtered_results.length} URLs (dropped ${not_seen_before.length - filtered_results.length} junk results)\n`);

  // Step 2b: Budget cap — analyze() is the dominant per-run dollar cost, so a
  // budget caps how many URLs get sent to Claude. Shuffled first so the cap
  // doesn't just keep whichever track's queries happened to run first.
  if (brief.maxAnalyzeCalls && filtered_results.length > brief.maxAnalyzeCalls) {
    const dropped = filtered_results.length - brief.maxAnalyzeCalls;
    filtered_results = shuffle(filtered_results).slice(0, brief.maxAnalyzeCalls);
    console.log(`Budget cap: analyzing ${brief.maxAnalyzeCalls} of the filtered URLs (dropped ${dropped} to stay within $${brief.budgetUsd})\n`);
  }

  // Step 3 + 4: Scrape & Analyse concurrently
  console.log(`Scraping and analysing ${filtered_results.length} URLs (concurrency: ${config.concurrency})...\n`);

  const limit = pLimit(config.concurrency);
  const total = filtered_results.length;
  const raw_leads = [];

  const tasks = filtered_results.map((result, i) =>
    limit(async () => {
      const lead = await process_url(result, i + 1, total);
      if (lead) {
        raw_leads.push(lead);
        if (raw_leads.length % 10 === 0) save_json('leads_progress.json', raw_leads);
      }
    }),
  );

  await Promise.all(tasks);
  save_json('leads_raw.json', raw_leads);

  // Step 4: Compliance filter → master-list filter → employee-size filter → dedup → sort
  const suppression   = load_suppression_list();
  const is_compliant  = build_compliance_filter(suppression);
  const compliant     = raw_leads.map(is_compliant).filter(Boolean);
  const suppressed    = raw_leads.length - compliant.length;
  if (suppressed > 0) console.log(`\n[Compliance] Suppressed ${suppressed} leads (opt-outs / clients / competitors / personal emails)`);

  // Belt-and-suspenders master-list check — catches the rare case where the
  // scraped page's URL domain differs from the company's actual "website"
  // field Claude extracted (e.g. a news article about a company we already have).
  const newOnly = compliant.filter(l => !is_already_scraped(l, master));
  const already_had = compliant.length - newOnly.length;
  if (already_had > 0) console.log(`[Master list] Dropped ${already_had} more leads matching a company already on file (name/email match)`);

  // Geo filter — brief.geo is a hard filter, not just a display label. Claude's
  // analysis prompt allows any country to come back (it reports whatever the
  // company actually is, even off India-worded search queries), so this is
  // needed to actually enforce "India only" rather than just search-query wording.
  let geoMatched = newOnly;
  if (brief.geo) {
    const before = geoMatched.length;
    geoMatched = geoMatched.filter(l => (l.country || '').trim().toLowerCase() === brief.geo.trim().toLowerCase());
    if (before - geoMatched.length > 0) console.log(`[Geo filter] Dropped ${before - geoMatched.length} leads outside ${brief.geo}`);
  }

  // Drops only companies with a confirmed size above the cap — 'unknown' is
  // kept rather than dropped, since we can't confirm it's actually oversized.
  let sized = geoMatched;
  if (brief.employeeMax) {
    const before = sized.length;
    sized = sized.filter(l => {
      const upper = BAND_UPPER[l.companySize];
      return upper === undefined || upper <= brief.employeeMax;
    });
    if (before - sized.length > 0) console.log(`[Employee filter] Dropped ${before - sized.length} leads above ${brief.employeeMax} employees`);
  }

  // No lead_id assigned yet — that happens once, at the final merge with the
  // master CSV (Step 8), so IDs stay stable across runs instead of colliding
  // with whatever a prior run already numbered.
  const leads = dedup_leads(sized).sort((a, b) => (a.campaignTrack || '').localeCompare(b.campaignTrack || '') || (a.companyName || '').localeCompare(b.companyName || ''));
  save_json('leads_final.json', leads);

  // Step 5: Contact enrichment — every lead gets it, no tier gating (no fit
  // scoring in this pipeline anymore, so there's no ranking to gate on).
  // Waterfall: Apollo → Hunter → Snov.io → Prospeo → PDL (whichever keys are
  // set) → LinkedIn-index search (Serper, always available) → pattern-guess +
  // free SMTP verification (always available, no key needed).
  const enrich_keys = {
    apolloApiKey:    config.apolloApiKey,
    hunterApiKey:    config.hunterApiKey,
    snovClientId:    config.snovClientId,
    snovClientSecret:config.snovClientSecret,
    prospeoApiKey:   config.prospeoApiKey,
    pdlApiKey:       config.pdlApiKey,
    serperApiKey:    config.serperApiKey,
  };

  const active_sources = [
    config.apolloApiKey    && 'Apollo',
    config.hunterApiKey    && 'Hunter',
    config.snovClientId    && 'Snov.io',
    config.prospeoApiKey   && 'Prospeo',
    config.pdlApiKey       && 'PDL',
    'LinkedIn-index+SMTP (free)',
  ].filter(Boolean).join(' + ');
  console.log(`\nEnriching all ${leads.length} leads via ${active_sources}...\n`);

  const enrich_limit = pLimit(1); // all APIs rate-limit at ~1 req/sec

  await Promise.all(leads.map(lead =>
    enrich_limit(async () => {
      const domain = extract_domain(lead.website);
      if (!domain) return;
      const contact = await enrich_contact(domain, enrich_keys, lead.companyName);
      if (contact) {
        // Contact fields — enriched data wins over Claude's scraped guess
        lead.contactName  = contact.contactName  || lead.contactName;
        lead.contactTitle = contact.contactTitle || lead.contactTitle;
        lead.email        = contact.email        || lead.email;
        lead.emailStatus  = contact.email ? contact.emailStatus : lead.emailStatus;
        lead.linkedinUrl  = contact.linkedinUrl  || lead.linkedinUrl;
        lead.persona      = contact.persona      || lead.persona;
        lead.phone        = contact.phone        || null;
        // Apollo org fields — only fill blanks
        if (contact._apolloCity              && !lead.city)                     lead.city            = contact._apolloCity;
        if (contact._apolloCompanySize       && lead.companySize === 'unknown') lead.companySize     = contact._apolloCompanySize;
        if (contact._apolloCompanyLinkedin   && !lead.companyLinkedin)          lead.companyLinkedin = contact._apolloCompanyLinkedin;
        if (contact._apolloPhone             && !lead.phone)                    lead.phone           = contact._apolloPhone;
        // PDL company fields — fill any remaining blanks
        if (contact._pdlCity                 && !lead.city)                     lead.city            = contact._pdlCity;
        if (contact._pdlCompanySize          && lead.companySize === 'unknown') lead.companySize     = contact._pdlCompanySize;
        if (contact._pdlCompanyLinkedin      && !lead.companyLinkedin)          lead.companyLinkedin = contact._pdlCompanyLinkedin;
        if (contact._pdlPhone                && !lead.phone)                    lead.phone           = contact._pdlPhone;
        if (contact._pdlDescription          && !lead.companyDescription)       lead.companyDescription = contact._pdlDescription;

        const source_tag = contact._source ? `[${contact._source}]` : '';
        const email_tag  = lead.emailStatus === 'verified' ? '✓ verified' : lead.email ? 'unverified' : 'no email';
        console.log(`  ${lead.companyName} → ${lead.contactName || '(name unknown)'} [${email_tag}] ${source_tag}`);
      }
    }),
  ));
  save_json('leads_final.json', leads);

  // Step 6: Timing signal news search for any lead with no signals yet
  const needs_timing = leads.filter(l => !l.timingSignals);
  if (needs_timing.length > 0) {
    console.log(`\nSearching for timing signals on ${needs_timing.length} leads with no news data...\n`);
    const news_limit = pLimit(2);
    await Promise.all(needs_timing.map(lead =>
      news_limit(async () => {
        const signal = await find_timing_signals(lead.companyName);
        if (signal) {
          lead.timingSignals = signal;
          console.log(`  ${lead.companyName} → ${signal}`);
        }
      }),
    ));
    save_json('leads_final.json', leads);
  }

  // Step 7: Summary (§7.10 / §11)
  console.log(`\n${'='.repeat(50)}`);
  console.log(`RUN SUMMARY`);
  console.log(`${'='.repeat(50)}`);
  console.log(`URLs found          : ${search_results.length}`);
  console.log(`After pre-filter    : ${total}`);
  console.log(`Relevant leads      : ${raw_leads.length}`);
  console.log(`After compliance    : ${compliant.length} (${raw_leads.length - compliant.length} suppressed)`);
  console.log(`After deduplication : ${leads.length}`);

  if (leads.length === 0) {
    console.log('\nNo leads to export. Done.');
    return;
  }

  const track_counts = {};
  let verified_count = 0, with_contact = 0, stale_count = 0;

  for (const l of leads) {
    track_counts[l.campaignTrack] = (track_counts[l.campaignTrack] || 0) + 1;
    if (l.contactName) with_contact++;
    if (l.emailStatus === 'verified') verified_count++;
    if (l.dataFreshness === 'stale') stale_count++;
  }

  const email_rate = with_contact > 0 ? Math.round((verified_count / with_contact) * 100) : 0;
  console.log(`\nContacts found      : ${with_contact} / ${leads.length} leads`);
  console.log(`Verified email rate : ${email_rate}% (${verified_count} verified / ${with_contact} with contact)`);
  if (stale_count > 0) console.log(`Stale data flagged  : ${stale_count} leads (signals pre-2022 — review before outreach)`);

  console.log(`\nBy campaign track:`);
  Object.entries(track_counts).sort((a, b) => b[1] - a[1])
    .forEach(([t, c]) => console.log(`  ${t}: ${c}`));

  // Flag dry tracks (tracks in brief with zero results at all)
  const found_tracks = new Set(leads.map(l => l.campaignTrack));
  const dry_tracks = brief.tracks.filter(t => !found_tracks.has(t));
  if (dry_tracks.length > 0) {
    console.log(`\nDry tracks (0 leads) : ${dry_tracks.join(', ')}`);
    console.log('  → Consider broadening search queries for these tracks.');
  }

  // Step 8: Merge into the master CSV — never overwrite prior runs' leads.
  // A company re-found this run keeps its original lead_id (so any external
  // outreach-status tracking keyed by ID stays stable) but takes whichever
  // record scores higher between the old and new version.
  const existingMasterLeads = load_existing_leads_csv('scirio-leads.csv');
  const merged = merge_with_master(leads, existingMasterLeads).sort((a, b) => (a.campaignTrack || '').localeCompare(b.campaignTrack || '') || (a.companyName || '').localeCompare(b.companyName || ''));
  const finalLeads = assign_lead_ids(merged);
  save_csv(finalLeads);
  console.log(`New leads this run  : ${leads.length}`);
  console.log(`Master sheet total  : ${finalLeads.length} (was ${existingMasterLeads.length} before this run)`);

  // Also save just this run's new leads to their own dated file, so a batch
  // is always reviewable on its own without having to diff the master sheet.
  const thisRunKeys = new Set(leads.map(dedup_key));
  const thisRunBatch = finalLeads.filter(l => thisRunKeys.has(dedup_key(l)));
  const dateStr = new Date().toISOString().split('T')[0];
  let batchFile = `scirio-leads-batch-${dateStr}.csv`;
  for (let n = 2; existsSync(batchFile); n++) batchFile = `scirio-leads-batch-${dateStr}-${n}.csv`;
  writeFileSync(batchFile, [CSV_HEADERS.join(','), ...thisRunBatch.map(l => lead_to_row(l).join(','))].join('\r\n'), 'utf8');
  console.log(`This run's leads also saved separately -> ${batchFile} (${thisRunBatch.length} leads)`);

  console.log('\nDone. Open scirio-leads.csv in Google Sheets or Excel.\n');
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
