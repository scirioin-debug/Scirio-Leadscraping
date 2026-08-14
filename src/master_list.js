// Master-list dedup — makes sure a new run never re-surfaces a company that a
// previous run already found, by reading every scirio-leads*.csv already on
// disk (the main run, the overseas run, lean/wave backups) into one set of
// normalised domains/names/emails.
import { existsSync, readdirSync, readFileSync } from 'fs';

export function parse_csv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; }
      else field += c;
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (c === '\r') { /* skip */ }
      else field += c;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export function normalize_domain(url) {
  if (!url) return null;
  try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); }
  catch {
    const stripped = url.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    return stripped || null;
  }
}

export function normalize_company_name(name) {
  return (name || '').toLowerCase()
    .replace(/pvt\.?\s*ltd\.?|private\s+limited|limited|llp/gi, '')
    .replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

// Reads every scirio-leads*.csv in rootDir (current output + wave/backup
// files from earlier campaigns) into one combined dedup set.
export function load_master_list(rootDir = '.') {
  const domains = new Set();
  const names = new Set();
  const emails = new Set();
  let filesRead = 0, rowsRead = 0;

  const files = readdirSync(rootDir).filter(f => /^scirio-leads.*\.csv$/i.test(f));
  for (const file of files) {
    const rows = parse_csv(readFileSync(`${rootDir}/${file}`, 'utf8'));
    if (rows.length < 2) continue;
    const header = rows[0].map(h => h.trim());
    const websiteIdx = header.indexOf('website');
    const nameIdx = header.indexOf('company_name');
    const emailIdx = header.indexOf('email');
    if (websiteIdx === -1 && nameIdx === -1) continue;
    filesRead++;

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length < 2) continue;
      rowsRead++;
      const domain = websiteIdx !== -1 ? normalize_domain(r[websiteIdx]) : null;
      if (domain) domains.add(domain);
      const name = nameIdx !== -1 ? normalize_company_name(r[nameIdx]) : null;
      if (name) names.add(name);
      const email = emailIdx !== -1 ? (r[emailIdx] || '').toLowerCase().trim() : null;
      if (email) emails.add(email);
    }
  }

  return { domains, names, emails, filesRead, rowsRead };
}

export function is_already_scraped(lead, master) {
  const domain = normalize_domain(lead.website);
  if (domain && master.domains.has(domain)) return true;
  const name = normalize_company_name(lead.companyName);
  if (name && master.names.has(name)) return true;
  if (lead.email && master.emails.has(lead.email.toLowerCase().trim())) return true;
  return false;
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

const HEADER_TO_FIELD = {
  lead_id: 'lead_id', date_added: 'dateAdded', company_name: 'companyName', website: 'website',
  country: 'country', city: 'city', company_size: 'companySize', industry_area: 'industryArea',
  company_type: 'companyType', campaign_track: 'campaignTrack',
  company_description: 'companyDescription', company_linkedin: 'companyLinkedin',
  contact_name: 'contactName', contact_title: 'contactTitle', persona: 'persona',
  email: 'email', email_status: 'emailStatus', linkedin_url: 'linkedinUrl', phone: 'phone',
  research_signals: 'researchSignals', comms_gap_signals: 'commsGapSignals', timing_signals: 'timingSignals',
  data_freshness: 'dataFreshness',
  personalization_hook: 'personalizationHook', source: 'source', status: 'status',
};

// Reads an existing output CSV (written by main.js's own CSV_HEADERS schema)
// back into lead objects, so a new run can merge into it instead of
// overwriting it. Any column not in HEADER_TO_FIELD (e.g. a now-removed
// fit_score/tier from an older file) is simply ignored, not an error.
export function load_existing_leads_csv(path) {
  if (!existsSync(path)) return [];
  const rows = parse_csv(readFileSync(path, 'utf8'));
  if (rows.length < 2) return [];
  const header = rows[0].map(h => h.trim());

  return rows.slice(1).filter(r => r.length > 1).map(r => {
    const lead = {};
    header.forEach((h, i) => {
      const field = HEADER_TO_FIELD[h];
      if (!field) return;
      lead[field] = r[i] || null;
    });
    return lead;
  });
}

export { CSV_HEADERS };
