import axios from 'axios';
import { config } from './config.js';
import { SEGMENTS, INDONESIA_ELIGIBLE_SEGMENTS, GEO } from './segments_overseas.js';

// Serper country/language codes — English-first per §2.3 (primary markets SG/MY).
const COUNTRY_CODE = { Singapore: 'sg', Malaysia: 'my', Indonesia: 'id' };

// Short search phrases per segment (§4). Kept close to segment wording so intent stays clear.
const SEGMENT_KEYWORDS = {
  'Biopharma, Vaccines & Advanced Therapeutics': ['biopharma vaccine company', 'cell and gene therapy company'],
  'Rare Diseases & Orphan Drug Developers': ['rare disease orphan drug company'],
  'Pharma Distribution & Logistics': ['pharma distribution logistics company'],
  'Diagnostics & Genomics': ['diagnostics genomics company', 'genomic sequencing startup'],
  'Medical Devices & MedTech Solutions': ['medical device medtech company'],
  'Regenerative Medicine & 3D Bioprinting Startups': ['regenerative medicine bioprinting startup'],
  'AI, Data Science & Predictive Analytics in Healthcare': ['AI healthcare data analytics startup', 'predictive analytics healthcare startup'],
  'Telemedicine & Remote Care Ecosystem': ['telemedicine remote care company', 'digital health remote care startup'],
  'Patient Communities & Support Platforms': ['patient community support platform'],
  'Enabling Platforms, CROs & B2B Services (incl. CDMOs, suppliers)': ['CRO contract research company', 'CDMO contract manufacturing biopharma', 'biotech service provider B2B'],
  'Environmental & Sustainability Biotech': ['environmental sustainability biotech company'],
  'Agricultural, Industrial & Environmental Biotech': ['agricultural industrial biotech company', 'agritech biotech startup'],
  'Health Infrastructure & Facility Management': ['health infrastructure facility management company'],
  'Tier 2 & Tier 3 City Healthcare Providers & Hospitals': ['regional hospital healthcare provider'],
  'Medical Tourism Facilitators': ['medical tourism facilitator company'],
  'Workplace Health & Occupational Safety Solutions': ['workplace health occupational safety company'],
  'Traditional & Integrative Medicine Startups': ['traditional integrative medicine startup'],
  'Nutrition, Wellness & Lifestyle': ['nutrition wellness lifestyle startup'],
  'Academic & Research Orgs': ['biosciences research institute'],
  'Healthcare NGOs & Foundations': ['healthcare NGO foundation'],
  'Healthcare Policy, Advocacy & Think Tanks': ['healthcare policy think tank'],
  'Healthcare Education & Training Providers': ['healthcare education training provider'],
  'Specialized Healthcare Finance & Micro-Insurance Providers': ['healthcare micro-insurance finance company'],
};

const SKIP_DOMAINS = new Set([
  'twitter.com', 'x.com', 'facebook.com', 'instagram.com',
  'youtube.com', 'reddit.com', 'quora.com', 'slideshare.net',
  'researchgate.net', 'academia.edu',
  // LinkedIn — §3 / §10: obtain LinkedIn data only via compliant provider APIs, never scrape pages directly.
  'linkedin.com',
  'crunchbase.com', 'tracxn.com',
  'jobstreet.com', 'glassdoor.com', 'indeed.com',
  'wikipedia.org',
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

// Build the query list: SG + MY get all §4 segments; ID gets only the §2.3 eligible segments.
function build_queries() {
  const queries = [];
  const countries = [...GEO.primary, ...GEO.secondary];

  for (const country of countries) {
    const segments = GEO.primary.includes(country) ? SEGMENTS : INDONESIA_ELIGIBLE_SEGMENTS;
    for (const segment of segments) {
      const phrases = SEGMENT_KEYWORDS[segment] || [segment.toLowerCase()];
      for (const phrase of phrases) {
        queries.push({ query: `${phrase} ${country}`, country, segment });
        queries.push({ query: `${phrase} startup ${country}`, country, segment });
      }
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
  console.log(`Running ${QUERIES.length} search queries across ${GEO.primary.concat(GEO.secondary).join(', ')}...\n`);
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
