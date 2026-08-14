// QA pass: replace "website" values that are actually third-party news/directory/
// reference pages with the company's real official domain (found via a live search),
// drop trade-publication false positives, and merge duplicate company names.
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import axios from 'axios';
import pLimit from 'p-limit';
import { config } from './config.js';

// Substrings that flag a domain as never-a-company's-own-site — news portals, trade
// pubs, market-research-report vendors, directories, registries, doc-hosting, wiki,
// IPO-review sites, and generic gov/incubator portals that only ever mention companies.
const NON_COMPANY_PATTERNS = [
  // Trade pubs / industry news
  'biospectrum', 'expresspharma', 'pharmaceutical-technology', 'pharmabiz',
  'outsourcedpharma', 'pharmasource', 'fiercebiotech', 'fiercepharma',
  'biopharminternational', 'labiotech.eu', 'endpoints.com', 'statnews.com',
  'medcitynews', 'genengnews', 'biospace.com', 'biopharmadive', 'cdmoworld',
  // General news
  'newindianexpress', 'economictimes', 'business-standard', 'livemint',
  'moneycontrol', 'forbesindia', 'timesofindia', 'thehindu', 'ndtv.com',
  'businesswire', 'prnewswire', 'orfonline.org',
  // Market-research-report vendors
  'marketsandmarkets', 'researchandmarkets', 'grandviewresearch', 'alliedmarketresearch',
  'mordorintelligence', 'gminsights', 'transparencymarketresearch', 'futuremarketinsights',
  'verifiedmarketresearch', 'custommarketinsights', 'coherentmarketinsights', 'factmr.com',
  'dataintelo', 'skyquestt', 'persistencemarketresearch', 'rootsanalysis', 'towardshealthcare',
  'sphericalinsights',
  // Directories / registries / listicles
  'instafinancials', 'zoominfo', 'tofler.in', 'dnb.com', 'indiamart', 'justdial',
  'tracxn', 'crunchbase', 'glassdoor', 'f6s.com', 'ynos.in', 'biopharmguy',
  'builtin', 'thebiostartups', 'startupmanipur', 'wellfound.com', 'angel.co',
  // Doc hosting / wiki / reference / IPO
  'anyflip.com', 'scribd.com', 'slideshare', 'wikipedia.org', 'chittorgarh.com',
  'link.springer.com', 'wipo.int', 'bseindia.com', 'nseindia.com',
  // Site-specific one-offs already found
  'frontiertech.niti.gov.in', 'htic.iitm.ac.in', 'cellandgene.com', 'credevo.com',
  'frontlinegenomics.com',
];

function is_non_company_domain(domain) {
  if (!domain) return false;
  if (NON_COMPANY_PATTERNS.some(p => domain.includes(p))) return true;
  // Generic government portals are almost always third-party mentions, not a
  // company's own site — but .res.in / .ac.in / .edu.in are usually a real
  // institution's own domain (used heavily by the T7 academic/research track).
  if (domain.endsWith('.gov.in') || domain.endsWith('.nic.in')) return true;
  return false;
}

// Companies that are actually media brands / industry publications, not target leads.
const NOT_A_COMPANY = new Set(['cell and gene', 'credevo']);

function extract_domain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
}

function normalize_name(name) {
  return (name || '').toLowerCase()
    .replace(/pvt\.?\s*ltd\.?|private\s+limited|limited|llp|inc\.?/gi, '')
    .replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

async function find_official_site(companyName) {
  try {
    const res = await axios.post(
      'https://google.serper.dev/search',
      { q: `"${companyName}" official website`, num: 5, gl: 'in', hl: 'en' },
      { headers: { 'X-API-KEY': config.serperApiKey, 'Content-Type': 'application/json' } },
    );
    const organic = res.data.organic || [];
    for (const r of organic) {
      const domain = extract_domain(r.link);
      if (domain && !is_non_company_domain(domain) && !domain.includes('linkedin.com')) {
        return r.link;
      }
    }
  } catch { /* fall through */ }
  return null;
}

async function main() {
  const inFile = process.argv[2] || join('results', 'leads_lean_scaled.json');
  let leads = JSON.parse(readFileSync(inFile, 'utf8'));

  // 1. Drop non-company false positives
  leads = leads.filter(l => !NOT_A_COMPANY.has(normalize_name(l.companyName)));

  // 2. Merge exact-duplicate company names (keep the one with the "better" domain)
  const byName = new Map();
  for (const lead of leads) {
    const key = normalize_name(lead.companyName);
    const existing = byName.get(key);
    if (!existing) { byName.set(key, lead); continue; }
    const existing_bad = is_non_company_domain(extract_domain(existing.website));
    const current_bad = is_non_company_domain(extract_domain(lead.website));
    if (existing_bad && !current_bad) byName.set(key, lead); // prefer the non-bad one
  }
  leads = [...byName.values()];

  // 3. Re-resolve real domain for anything still pointing at a non-company host
  const limit = pLimit(3);
  let fixed = 0, dropped = 0;
  await Promise.all(leads.map(lead => limit(async () => {
    const domain = extract_domain(lead.website);
    if (domain && is_non_company_domain(domain)) {
      const real = await find_official_site(lead.companyName);
      if (real) { lead.website = real; fixed++; }
      else { lead._unresolved_website = true; }
    }
  })));

  const before = leads.length;
  leads = leads.filter(l => !l._unresolved_website);
  dropped = before - leads.length;

  writeFileSync(join('results', 'leads_lean_final.json'), JSON.stringify(leads, null, 2));

  const CSV_HEADERS = ['company_name', 'website', 'linkedin', 'industry_area', 'segment', 'business_scale', 'company_type'];
  function csv_field(v) {
    const s = String(v ?? '');
    return (s.includes(',') || s.includes('"') || s.includes('\n')) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  const sorted = [...leads].sort((a, b) => {
    const p = (a.businessScale === 'SME' ? 0 : 1) - (b.businessScale === 'SME' ? 0 : 1);
    return p !== 0 ? p : (a.companyName || '').localeCompare(b.companyName || '');
  });
  const rows = [
    CSV_HEADERS.join(','),
    ...sorted.map(l => [
      l.companyName, l.website, l.companyLinkedin || '', l.industryArea, l.campaignTrack, l.businessScale, l.companyType,
    ].map(csv_field).join(',')),
  ];
  writeFileSync('scirio-leads-new-lean.csv', rows.join('\r\n'), 'utf8');

  console.log(`Fixed ${fixed} website(s) via live search, dropped ${dropped} with no resolvable official site, removed non-company false positives.`);
  const sme = leads.filter(l => l.businessScale === 'SME').length;
  const ent = leads.filter(l => l.businessScale === 'Enterprise').length;
  console.log(`Final: ${leads.length} companies (SME: ${sme} | Enterprise: ${ent})`);
}

main().catch(err => { console.error('Fatal error:', err); process.exit(1); });
