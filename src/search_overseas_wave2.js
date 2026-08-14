// Wave 2 — fresh search angles for the same PDF spec (Singapore/Malaysia all §4 segments,
// Indonesia §2.3-eligible segments only). Deliberately different phrasing from wave 1
// (city-level + industry-association/directory queries) so Serper returns new URLs,
// with extra depth on segments that came back thin in the first pass.
import axios from 'axios';
import { config } from './config.js';
import { SEGMENTS, INDONESIA_ELIGIBLE_SEGMENTS, GEO } from './segments_overseas.js';

const COUNTRY_CODE = { Singapore: 'sg', Malaysia: 'my', Indonesia: 'id' };

// Fresh keyword phrasing per segment (kept distinct from wave 1's SEGMENT_KEYWORDS).
const SEGMENT_KEYWORDS = {
  'Biopharma, Vaccines & Advanced Therapeutics': ['clinical stage biopharma firm', 'gene therapy manufacturer'],
  'Rare Diseases & Orphan Drug Developers': ['orphan drug developer', 'rare disease therapeutics company', 'rare disease research foundation'],
  'Pharma Distribution & Logistics': ['pharmaceutical logistics provider', 'cold chain pharma distributor'],
  'Diagnostics & Genomics': ['molecular diagnostics company', 'genome sequencing lab'],
  'Medical Devices & MedTech Solutions': ['medtech device manufacturer', 'medical device innovation company', 'surgical device startup'],
  'Regenerative Medicine & 3D Bioprinting Startups': ['stem cell therapy company', '3D bioprinting company'],
  'AI, Data Science & Predictive Analytics in Healthcare': ['healthtech AI diagnostics startup', 'clinical decision support software company'],
  'Telemedicine & Remote Care Ecosystem': ['virtual care platform company', 'remote patient monitoring startup'],
  'Patient Communities & Support Platforms': ['chronic disease patient app', 'patient engagement platform startup'],
  'Enabling Platforms, CROs & B2B Services (incl. CDMOs, suppliers)': ['clinical research organisation company', 'biologics contract manufacturer', 'lab reagent supplier company'],
  'Environmental & Sustainability Biotech': ['biodegradable materials biotech company', 'green chemistry biotech startup'],
  'Agricultural, Industrial & Environmental Biotech': ['precision agriculture biotech company', 'industrial enzyme biotech company', 'sustainable aquaculture biotech startup'],
  'Health Infrastructure & Facility Management': ['hospital facility management company', 'healthcare infrastructure operator'],
  'Tier 2 & Tier 3 City Healthcare Providers & Hospitals': ['regional healthcare network operator', 'community hospital group'],
  'Medical Tourism Facilitators': ['medical travel facilitator company', 'health tourism agency'],
  'Workplace Health & Occupational Safety Solutions': ['occupational health services provider', 'corporate wellness health company'],
  'Traditional & Integrative Medicine Startups': ['herbal medicine research company', 'integrative health clinic startup'],
  'Nutrition, Wellness & Lifestyle': ['functional nutrition startup', 'personalised nutrition company'],
  'Academic & Research Orgs': ['life sciences research centre', 'university biotech research lab'],
  'Healthcare NGOs & Foundations': ['health foundation nonprofit organisation', 'patient advocacy nonprofit'],
  'Healthcare Policy, Advocacy & Think Tanks': ['health policy research institute', 'healthcare think tank organisation'],
  'Healthcare Education & Training Providers': ['clinical training provider company', 'medical education startup'],
  'Specialized Healthcare Finance & Micro-Insurance Providers': ['health microinsurance provider', 'healthcare fintech company'],
};

// Local industry-association / accelerator / directory anchors — a compliant way to surface
// SME-scale companies (member/portfolio lists) rather than just incumbents.
const ASSOCIATION_QUERIES = [
  { query: 'BioSingapore member company biotech', country: 'Singapore', segment_hint: 'Enabling Platforms, CROs & B2B Services (incl. CDMOs, suppliers)' },
  { query: 'A*STAR spin-off startup biotech company', country: 'Singapore', segment_hint: 'Academic & Research Orgs' },
  { query: 'Enterprise Singapore health tech grant company', country: 'Singapore', segment_hint: 'AI, Data Science & Predictive Analytics in Healthcare' },
  { query: 'Singapore medtech startup accelerator portfolio', country: 'Singapore', segment_hint: 'Medical Devices & MedTech Solutions' },
  { query: 'MedTech Malaysia member company', country: 'Malaysia', segment_hint: 'Medical Devices & MedTech Solutions' },
  { query: 'Bioeconomy Corporation Malaysia BioNexus status company', country: 'Malaysia', segment_hint: 'Enabling Platforms, CROs & B2B Services (incl. CDMOs, suppliers)' },
  { query: 'Cradle Fund Malaysia biotech startup portfolio', country: 'Malaysia', segment_hint: 'Biopharma, Vaccines & Advanced Therapeutics' },
  { query: 'MaGIC Malaysia health startup accelerator', country: 'Malaysia', segment_hint: 'AI, Data Science & Predictive Analytics in Healthcare' },
  { query: 'MDEC Malaysia digital health startup company', country: 'Malaysia', segment_hint: 'Telemedicine & Remote Care Ecosystem' },
  { query: 'Indonesia digital health startup funding company', country: 'Indonesia', segment_hint: 'AI, Data Science & Predictive Analytics in Healthcare' },
  { query: 'Indonesia agritech biotech startup company', country: 'Indonesia', segment_hint: 'Agricultural, Industrial & Environmental Biotech' },
  { query: 'Indonesia telemedicine startup company', country: 'Indonesia', segment_hint: 'Telemedicine & Remote Care Ecosystem' },
];

// City-level queries — surfaces smaller regional companies that national-level searches miss.
const CITIES = {
  Malaysia: ['Kuala Lumpur', 'Penang', 'Selangor', 'Johor Bahru'],
  Indonesia: ['Jakarta', 'Bandung', 'Surabaya', 'Yogyakarta'],
};

const SKIP_DOMAINS = new Set([
  'twitter.com', 'x.com', 'facebook.com', 'instagram.com',
  'youtube.com', 'reddit.com', 'quora.com', 'slideshare.net',
  'researchgate.net', 'academia.edu', 'linkedin.com',
  'crunchbase.com', 'tracxn.com', 'jobstreet.com', 'glassdoor.com',
  'indeed.com', 'wikipedia.org',
]);

const JUNK_TITLE_RE = [
  /\b(top|best|leading)\s+\d+\s+(biotech|pharma|startup|compan)/i,
  /\blist of\s+(top|best|leading)/i,
  /\b(jobs?|careers?|hiring|vacancies)\s+(at|in|for)\b/i,
  /wikipedia/i,
];

export function is_junk_result({ title = '', snippet = '' }) {
  const text = `${title} ${snippet}`;
  return JUNK_TITLE_RE.some(re => re.test(text));
}

function is_skippable(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return SKIP_DOMAINS.has(host);
  } catch {
    return true;
  }
}

function build_queries() {
  const queries = [];

  // 1. Segment queries, one phrase per segment per eligible country.
  for (const country of [...GEO.primary, ...GEO.secondary]) {
    const segments = GEO.primary.includes(country) ? SEGMENTS : INDONESIA_ELIGIBLE_SEGMENTS;
    for (const segment of segments) {
      const phrases = SEGMENT_KEYWORDS[segment] || [segment.toLowerCase()];
      for (const phrase of phrases) {
        queries.push({ query: `${phrase} ${country}`, country, segment });
      }
    }
  }

  // 2. Association / accelerator / directory queries.
  for (const q of ASSOCIATION_QUERIES) {
    queries.push({ query: q.query, country: q.country, segment: q.segment_hint });
  }

  // 3. City-level queries for Malaysia (all segments) and Indonesia (eligible segments only).
  for (const [country, cities] of Object.entries(CITIES)) {
    const segments = GEO.primary.includes(country) ? SEGMENTS : INDONESIA_ELIGIBLE_SEGMENTS;
    for (const city of cities) {
      // One broad + one CRO/CDMO-priority query per city keeps this bounded.
      queries.push({ query: `biotech healthtech startup company ${city}`, country, segment: segments[0] });
      queries.push({ query: `CRO CDMO contract research company ${city}`, country, segment: 'Enabling Platforms, CROs & B2B Services (incl. CDMOs, suppliers)' });
    }
  }

  return queries;
}

const QUERIES = build_queries();

async function search_one(query, country) {
  try {
    const res = await axios.post(
      'https://google.serper.dev/search',
      { q: query, num: 20, gl: COUNTRY_CODE[country] || 'sg', hl: 'en' },
      { headers: { 'X-API-KEY': config.serperApiKey, 'Content-Type': 'application/json' } },
    );
    const organic = res.data.organic || [];
    return organic
      .filter(r => r.link && !is_skippable(r.link))
      .map(r => ({ url: r.link, title: r.title || '', snippet: r.snippet || '', country, query }));
  } catch (err) {
    console.error(`  [search] Failed "${query}": ${err.message}`);
    return [];
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

export async function run_all_searches() {
  console.log(`[Wave 2] Running ${QUERIES.length} search queries (segment + association + city-level)...\n`);
  const all = [];

  for (let i = 0; i < QUERIES.length; i++) {
    const { query, country } = QUERIES[i];
    process.stdout.write(`  [${i + 1}/${QUERIES.length}] (${country}) ${query} ... `);
    const results = await search_one(query, country);
    console.log(`${results.length} results`);
    all.push(...results);
    if (i < QUERIES.length - 1) await sleep(config.serperDelayMs);
  }

  const seen = new Set();
  const deduped = all.filter(r => {
    if (seen.has(r.url)) return false;
    seen.add(r.url);
    return true;
  });

  console.log(`\nTotal unique URLs: ${deduped.length} (from ${all.length} raw results)\n`);
  return deduped;
}
