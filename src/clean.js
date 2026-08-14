// Post-run cleanup: removes govt bodies, re-deduplicates, re-exports CSV
import { readFileSync, writeFileSync } from 'fs';

const raw = JSON.parse(readFileSync('results/leads_final.json', 'utf8'));

// ── 1. Remove government / funding bodies ─────────────────────────────────────
const GOVT_KEYWORDS = [
  'birac', 'icmr', 'csir', 'dbt ', 'department of biotechnology',
  'department of science', 'dst ', 'ministry', 'government of india',
  'pib.gov', 'nic.in', 'gov.in', 'sbiri', 'nmitli', 'sisfs',
  'bcil', 'invest india', 'startup india', 'vikaspedia', 'ibef',
  'india science and technology', 'kiit-tbi', 'kiit technology',
  'atal incubation', 'aic-ccmb', 'biotechnology industry research assistance',
  'small business innovation research', 'national startup',
  'seed fund', 'council of scientific', 'indian council of medical',
];

const KEEP_TYPES = new Set([
  'Startup', 'CDMO', 'CRO', 'Established Company',
  'Healthcare', 'Service Provider', 'Product Supplier', 'Other',
]);

const BORDERLINE_TYPES = new Set(['Academic', 'Science Park', 'Research Institute', 'NGO', 'VC Firm']);

function is_govt(lead) {
  const text = ((lead.companyName || '') + ' ' + (lead.website || '') + ' ' + (lead.companyType || '')).toLowerCase();
  return GOVT_KEYWORDS.some(kw => text.includes(kw));
}

function should_keep(lead) {
  if (is_govt(lead)) return false;
  if (KEEP_TYPES.has(lead.companyType)) return true;
  if (BORDERLINE_TYPES.has(lead.companyType)) return lead.fitScore >= 50;
  return lead.fitScore >= 50;
}

const filtered = raw.filter(should_keep);

// ── 2. Better deduplication ───────────────────────────────────────────────────
function normalize_name(name) {
  return (name || '')
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/pvt\.?\s*(ltd\.?)?/gi, '')
    .replace(/limited/gi, '')
    .replace(/private/gi, '')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const seen = new Map();
for (const lead of filtered) {
  const key = normalize_name(lead.companyName);
  const existing = seen.get(key);
  if (!existing || lead.fitScore > existing.fitScore) {
    seen.set(key, lead);
  }
}

const deduped = [...seen.values()].sort((a, b) => b.fitScore - a.fitScore);

// Re-assign lead IDs after cleanup
const year = new Date().getFullYear();
const leads = deduped.map((lead, i) => ({
  ...lead,
  lead_id: `SR-${year}-${String(i + 1).padStart(4, '0')}`,
}));

// ── 3. Re-export CSV ──────────────────────────────────────────────────────────
const CSV_HEADERS = [
  'lead_id', 'date_added', 'company_name', 'website', 'country', 'city',
  'company_size', 'industry_area', 'company_type', 'campaign_track',
  'contact_name', 'contact_title', 'persona', 'email', 'email_status',
  'linkedin_url', 'research_signals', 'comms_gap_signals', 'timing_signals',
  'fit_score', 'tier', 'personalization_hook', 'source', 'status',
];

function csv_field(val) {
  const s = String(val ?? '');
  return (s.includes(',') || s.includes('"') || s.includes('\n'))
    ? `"${s.replace(/"/g, '""')}"` : s;
}

function lead_to_row(l) {
  return [
    l.lead_id, l.dateAdded, l.companyName, l.website,
    l.country, l.city, l.companySize, l.industryArea,
    l.companyType, l.campaignTrack,
    l.contactName, l.contactTitle, l.persona,
    l.email, l.emailStatus, l.linkedinUrl,
    l.researchSignals, l.commsGapSignals, l.timingSignals,
    l.fitScore, l.tier, l.personalizationHook,
    l.source, l.status,
  ].map(csv_field);
}

const rows = [
  CSV_HEADERS.join(','),
  ...leads.map(l => lead_to_row(l).join(',')),
];

writeFileSync('scirio-leads.csv', rows.join('\r\n'), 'utf8');
writeFileSync('results/leads_cleaned.json', JSON.stringify(leads, null, 2));

// ── 4. Summary ────────────────────────────────────────────────────────────────
const tiers = { A: 0, B: 0, C: 0 };
const tracks = {};
for (const l of leads) {
  tiers[l.tier] = (tiers[l.tier] || 0) + 1;
  tracks[l.campaignTrack] = (tracks[l.campaignTrack] || 0) + 1;
}

console.log(`\nBefore cleanup : ${raw.length} leads`);
console.log(`After filter   : ${filtered.length} (removed govt/funding bodies)`);
console.log(`After dedup    : ${leads.length} unique companies`);
console.log(`\nTier A (75-100): ${tiers.A}`);
console.log(`Tier B (50-74) : ${tiers.B}`);
console.log(`Tier C (<50)   : ${tiers.C}`);
console.log(`\nBy campaign track:`);
Object.entries(tracks).sort((a, b) => b[1] - a[1])
  .forEach(([t, c]) => console.log(`  ${t}: ${c}`));
console.log(`\nCSV saved → scirio-leads.csv`);
