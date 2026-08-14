import axios from 'axios';
import { config } from './config.js';

const YEARS = ['2025', '2024', '2023'];

function yearly(template, type, tracks) {
  return YEARS.map(y => ({ query: template.replace('{y}', y), type, tracks }));
}

// Every query is tagged with the campaign track(s) it serves.
// run_all_searches() filters by run_brief.tracks so partial runs are possible.
const QUERIES = [

  // ── T1 · Therapeutics & Pharma ────────────────────────────────────────────
  ...yearly('biopharma startup India funded {y}',           'Startup',            ['T1']),
  ...yearly('biopharma startup India {y}',                  'Startup',            ['T1']),
  ...yearly('pharma company India research {y}',            'Established Company',['T1']),
  { query: 'vaccine manufacturer India research',           type: 'Established Company', tracks: ['T1'] },
  { query: 'biosimilar company India R&D',                  type: 'Established Company', tracks: ['T1'] },
  { query: 'rare disease orphan drug company India',        type: 'Startup',             tracks: ['T1'] },
  { query: 'cell gene therapy company India',               type: 'Startup',             tracks: ['T1'] },
  { query: 'Indian pharmaceutical R&D company',             type: 'Established Company', tracks: ['T1'] },

  // ── T2 · Diagnostics, Devices & Deep MedTech ─────────────────────────────
  { query: 'diagnostics company India genomics sequencing', type: 'Established Company', tracks: ['T2'] },
  { query: 'genomics startup India next generation sequencing', type: 'Startup',         tracks: ['T2'] },
  { query: 'medical devices company India research',        type: 'Established Company', tracks: ['T2'] },
  { query: 'medtech startup India venture capital',         type: 'Startup',             tracks: ['T2'] },
  { query: 'CRISPR gene editing startup India',             type: 'Startup',             tracks: ['T1','T2'] },
  { query: 'regenerative medicine bioprinting India',       type: 'Startup',             tracks: ['T2'] },
  { query: 'point of care diagnostics India startup',       type: 'Startup',             tracks: ['T2'] },

  // ── T3 · Health-Tech & Digital Health ────────────────────────────────────
  { query: 'digital health startup India AI diagnostics',   type: 'Healthcare',          tracks: ['T3'] },
  { query: 'AI healthcare startup India funded',            type: 'Startup',             tracks: ['T3'] },
  { query: 'telemedicine company India research',           type: 'Healthcare',          tracks: ['T3'] },
  { query: 'patient platform India health data startup',    type: 'Startup',             tracks: ['T3'] },
  { query: 'predictive analytics healthcare India startup', type: 'Startup',             tracks: ['T3'] },
  ...yearly('health tech startup India raised {y}',         'Startup',                   ['T3']),

  // ── T4 · CRO / CDMO / Service Providers ──────────────────────────────────
  { query: 'CDMO contract development manufacturing India biopharmaceutical', type: 'CDMO', tracks: ['T4'] },
  { query: 'pharma CDMO India biologics API manufacturing', type: 'CDMO',                 tracks: ['T4'] },
  { query: 'biologics CDMO India contract manufacturing',   type: 'CDMO',                 tracks: ['T4'] },
  { query: 'contract manufacturing organization India lifesciences', type: 'CDMO',        tracks: ['T4'] },
  { query: 'clinical research organisation India CRO',      type: 'CRO',                  tracks: ['T4'] },
  { query: 'CRO India genomics next generation sequencing', type: 'CRO',                  tracks: ['T4'] },
  { query: 'bioanalytical CRO India pharma',                type: 'CRO',                  tracks: ['T4'] },
  { query: 'preclinical CRO India drug discovery',          type: 'CRO',                  tracks: ['T4'] },
  { query: 'clinical trial management organisation India',  type: 'CRO',                  tracks: ['T4'] },
  { query: 'bioinformatics service provider India',         type: 'Service Provider',     tracks: ['T4'] },
  { query: 'biotech reagent supplier India lab products',   type: 'Product Supplier',     tracks: ['T4'] },
  { query: 'laboratory equipment supplier India life sciences', type: 'Product Supplier', tracks: ['T4'] },
  { query: 'regulatory affairs company India pharma',       type: 'Service Provider',     tracks: ['T4'] },
  { query: 'pharmacovigilance services India',              type: 'Service Provider',     tracks: ['T4'] },
  { query: 'scientific consulting firm India pharma biotech', type: 'Service Provider',   tracks: ['T4'] },

  // ── T5 · Industrial, Agri & Environmental Biotech ─────────────────────────
  { query: 'agricultural biotech startup India funded',     type: 'Startup',             tracks: ['T5'] },
  { query: 'industrial biotech India fermentation enzyme',  type: 'Established Company', tracks: ['T5'] },
  { query: 'synthetic biology startup India',               type: 'Startup',             tracks: ['T5'] },
  { query: 'environmental biotech company India sustainability', type: 'Established Company', tracks: ['T5'] },
  { query: 'agritech biotech India research company',       type: 'Startup',             tracks: ['T5'] },
  ...yearly('biotech company India expansion {y}',          'Established Company',        ['T1','T2','T5']),

  // ── T6 · Providers & Consumer Health ─────────────────────────────────────
  ...yearly('healthcare company India research {y}',        'Healthcare',                ['T6']),
  { query: 'hospital group India clinical research department', type: 'Healthcare',       tracks: ['T6'] },
  { query: 'integrative medicine company India research',   type: 'Healthcare',          tracks: ['T6'] },
  { query: 'nutrition wellness startup India research',     type: 'Startup',             tracks: ['T6'] },
  { query: 'medical tourism India hospital research',       type: 'Healthcare',          tracks: ['T6'] },
  { query: 'occupational health company India research',    type: 'Healthcare',          tracks: ['T6'] },

  // ── T7 · Academic, NGO & Ecosystem ───────────────────────────────────────
  { query: 'research institute India biosciences',          type: 'Research Organisation', tracks: ['T7'] },
  { query: 'CSIR funded research organisation India',       type: 'Research Organisation', tracks: ['T7'] },
  { query: 'ICMR funded research organisation India',       type: 'Research Organisation', tracks: ['T7'] },
  { query: 'DBT funded biotech India',                      type: 'Research Organisation', tracks: ['T7'] },
  { query: 'DST funded science institute India biology',    type: 'Research Organisation', tracks: ['T7'] },
  ...['2024','2023'].map(y => ({ query: `BIRAC funded companies ${y}`, type: 'Research Organisation', tracks: ['T7'] })),
  { query: 'IIT IISc research commercialisation biotech',   type: 'Academic',            tracks: ['T7'] },
  { query: 'university biotech lab India spinoff',          type: 'Academic',            tracks: ['T7'] },
  { query: 'India science technology park biosciences',     type: 'Academic',            tracks: ['T7'] },
  { query: 'technology transfer office India life sciences',type: 'Academic',            tracks: ['T7'] },
  { query: 'bioincubator India startup programme',          type: 'Academic',            tracks: ['T7'] },
  { query: 'science foundation India biosciences grant',    type: 'NGO',                 tracks: ['T7'] },
  { query: 'public health NGO India research',              type: 'NGO',                 tracks: ['T7'] },
  { query: 'environmental research organisation India biosciences', type: 'NGO',         tracks: ['T5','T7'] },

  // ── T8 · Referral ─────────────────────────────────────────────────────────
  { query: 'venture capital fund India biotech life sciences portfolio', type: 'VC Firm',  tracks: ['T8'] },
  { query: 'science park India biosciences hub',            type: 'Science Park',         tracks: ['T8'] },
  { query: 'biotech cluster India Hyderabad Bangalore Pune',type: 'Science Park',         tracks: ['T8'] },

  // ── Multi-track startup catch-all ─────────────────────────────────────────
  ...yearly('life sciences startup India raised funding {y}','Startup',                  ['T1','T2','T3','T4','T5']),
  ...yearly('biotech startup India funded {y}',              'Startup',                  ['T1','T2','T4','T5']),
  { query: 'bioinformatics startup India seed funding',     type: 'Startup',             tracks: ['T2','T4'] },

  // ── Free India-specific sources ───────────────────────────────────────────
  // BioSpectrum India — leading India biotech/pharma trade publication
  { query: 'site:biospectrumindia.com company profile biotech pharma India',   type: 'Established Company', tracks: ['T1','T2'] },
  { query: 'BioSpectrum India top pharma company 2024 research innovation',    type: 'Established Company', tracks: ['T1'] },
  { query: 'BioSpectrum top biotech company India 2024 R&D',                   type: 'Established Company', tracks: ['T2','T5'] },
  { query: 'BioSpectrum 20 under 20 India biotech startup 2024',               type: 'Startup',             tracks: ['T1','T2','T3'] },
  { query: 'BioSpectrum CRO CDMO India company profile 2024',                  type: 'CRO',                 tracks: ['T4'] },

  // ABLE — Association of Biotechnology Led Enterprises (India's biotech industry body)
  { query: 'ABLE Association of Biotechnology Led Enterprises member company India research', type: 'Established Company', tracks: ['T1','T2','T4','T5'] },
  { query: 'ABLE India biotech member company pharma diagnostics',              type: 'Established Company', tracks: ['T1','T2'] },

  // OPPI / IPA — Pharma industry associations India
  { query: 'OPPI member company India pharma research innovation',              type: 'Established Company', tracks: ['T1'] },
  { query: 'IPA Indian Pharmaceutical Alliance member company R&D',          type: 'Established Company', tracks: ['T1'] },
  { query: 'IDMA Indian Drug Manufacturers member company India',            type: 'Established Company', tracks: ['T1'] },

  // Geography: Genome Valley Hyderabad — India's largest pharma/biotech cluster
  { query: 'Genome Valley Hyderabad biotech pharma company research',        type: 'Established Company', tracks: ['T1','T2','T4'] },
  { query: 'Hyderabad pharma biotech company India R&D research innovation',   type: 'Established Company', tracks: ['T1','T2','T4'] },
  { query: 'HYSEA member company Hyderabad life sciences research',            type: 'Established Company', tracks: ['T1','T2','T4'] },

  // Geography: Bangalore — India's biotech hub
  { query: 'Bangalore Bengaluru biotech pharma company India research funded', type: 'Established Company', tracks: ['T1','T2','T3','T4'] },
  { query: 'BIAL Bangalore biotech company India R&D',                         type: 'Established Company', tracks: ['T1','T2'] },

  // Geography: Pune — pharma manufacturing hub
  { query: 'Pune pharma biotech company India R&D research innovation',        type: 'Established Company', tracks: ['T1','T4'] },

  // Geography: Mumbai — large pharma companies
  { query: 'Mumbai Maharashtra pharma biotech company India research',         type: 'Established Company', tracks: ['T1','T2'] },

  // Geography: Kerala / Chennai / other clusters
  { query: 'Kerala Biotechnology Commission company India research',           type: 'Established Company', tracks: ['T2','T5'] },
  { query: 'Chennai biotech pharma company India research innovation',         type: 'Established Company', tracks: ['T1','T2','T4'] },

  // IndiaBioscience — curated India bioscience org directory
  { query: 'indiabiosicence.org featured organisation research India',         type: 'Research Organisation', tracks: ['T7'] },
  { query: 'India Bioscience award winner organisation research 2024',       type: 'Research Organisation', tracks: ['T7'] },

  // BioAsia / India Pharma conference — companies that exhibit/present
  { query: 'BioAsia Hyderabad company India biotech pharma 2024',           type: 'Established Company', tracks: ['T1','T2','T4'] },
  { query: 'India Pharma conference exhibitor company India 2024',          type: 'Established Company', tracks: ['T1','T4'] },

  // FICCI / CII health committees
  { query: 'FICCI health pharma biotech India member company research 2024',   type: 'Established Company', tracks: ['T1','T2'] },
  { query: 'CII pharma biotech India member company R&D innovation',          type: 'Established Company', tracks: ['T1','T2'] },

  // BSE/NSE listed — public companies with disclosed R&D
  { query: 'BSE listed pharma biotech company India annual report R&D',       type: 'Established Company', tracks: ['T1','T2'] },
  { query: 'NSE SME listed life sciences company India research',             type: 'Startup',             tracks: ['T1','T2'] },

  // BIRAC specific programmes (finer-grained than the existing queries)
  { query: 'BIRAC BIG grant winner startup India biotech 2024',               type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'BIRAC SBIRI funded company India pharma research',                type: 'Established Company', tracks: ['T1','T2'] },
  { query: 'BIRAC LEAP accelerator India startup biotech 2024',               type: 'Startup',             tracks: ['T1','T2','T3'] },

  // ── Extra CRO/CDMO surface (finer niches not covered above) ─────────────────
  { query: 'fill finish CDMO India sterile injectable manufacturing',         type: 'CDMO',                tracks: ['T4'] },
  { query: 'biologics fill finish CDMO India small batch',                    type: 'CDMO',                tracks: ['T4'] },
  { query: 'oncology CRO India clinical trials small',                        type: 'CRO',                 tracks: ['T4'] },
  { query: 'GLP toxicology CRO India preclinical safety',                     type: 'CRO',                 tracks: ['T4'] },
  { query: 'bioequivalence bioavailability CRO India',                        type: 'CRO',                 tracks: ['T4'] },
  { query: 'cell therapy CDMO India manufacturing scale up',                  type: 'CDMO',                tracks: ['T4','T1'] },
  { query: 'peptide API CDMO India custom synthesis',                        type: 'CDMO',                tracks: ['T4'] },
  { query: 'analytical testing laboratory CRO India pharma',                  type: 'CRO',                 tracks: ['T4'] },
  { query: 'formulation development CDMO India small company',               type: 'CDMO',                tracks: ['T4'] },
  { query: 'boutique CRO India startup founded',                             type: 'CRO',                 tracks: ['T4'] },
  { query: 'niche CDMO India specialty pharmaceuticals startup',             type: 'CDMO',                tracks: ['T4'] },
  { query: 'medical writing CRO India regulatory services company',          type: 'Service Provider',    tracks: ['T4'] },

  // ── Extra biotech-startup surface (fresh angles not covered above) ──────────
  { query: 'synthetic biology startup India seed funding 2025',              type: 'Startup',             tracks: ['T5','T2'] },
  { query: 'mRNA biotech startup India research',                            type: 'Startup',             tracks: ['T1'] },
  { query: 'microbiome biotech startup India research',                      type: 'Startup',             tracks: ['T1','T5'] },
  { query: 'precision medicine startup India genomics diagnostics',          type: 'Startup',             tracks: ['T2'] },
  { query: 'protein engineering startup India biotech',                      type: 'Startup',             tracks: ['T1','T5'] },
  { query: 'biotech startup India incubated accelerator 2025',               type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'life sciences startup India seed funding 2025',                  type: 'Startup',             tracks: ['T1','T2','T3','T4','T5'] },
  { query: 'deep tech biotech startup India founded 2024 2025',              type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'biotech startup Ahmedabad Gujarat India research',               type: 'Startup',             tracks: ['T1','T2','T4','T5'] },
  { query: 'biotech startup Noida Gurgaon Delhi NCR India research',         type: 'Startup',             tracks: ['T1','T2','T4','T5'] },

  // ── Second wave — fresh angles not covered in the first two passes ─────────
  { query: 'antibody discovery company India biotech',                       type: 'Startup',             tracks: ['T1','T2'] },
  { query: 'vaccine biotech startup India research funded',                  type: 'Startup',             tracks: ['T1'] },
  { query: 'orphan drug rare disease biotech India small company',           type: 'Startup',             tracks: ['T1'] },
  { query: 'drug discovery platform startup India AI',                       type: 'Startup',             tracks: ['T1','T3'] },
  { query: 'CDMO India small batch API manufacturer',                        type: 'CDMO',                tracks: ['T4'] },
  { query: 'phase 1 CRO India clinical pharmacology unit',                   type: 'CRO',                 tracks: ['T4'] },
  { query: 'stability testing lab India pharma contract services',          type: 'Service Provider',    tracks: ['T4'] },
  { query: 'India CRO founded by scientists small team',                    type: 'CRO',                 tracks: ['T4'] },
  { query: 'contract research India rare niche therapeutic area',          type: 'CRO',                 tracks: ['T4'] },
  { query: 'agri biotech startup India seed funding sustainability',        type: 'Startup',             tracks: ['T5'] },
  { query: 'biofertilizer biopesticide startup India research company',    type: 'Startup',             tracks: ['T5'] },
  { query: 'waste to value biotech startup India research',                type: 'Startup',             tracks: ['T5'] },
  { query: 'diagnostic kit manufacturer India startup research',            type: 'Startup',             tracks: ['T2'] },
  { query: 'point of care testing company India small startup',            type: 'Startup',             tracks: ['T2'] },
  { query: 'medical device startup India research prototype',              type: 'Startup',             tracks: ['T2'] },
  { query: 'wearable health tech startup India research India',            type: 'Startup',             tracks: ['T3'] },
  { query: 'telehealth startup India clinical research backed',            type: 'Startup',             tracks: ['T3'] },
  { query: 'nutraceutical research company India small startup',           type: 'Startup',             tracks: ['T6'] },
  { query: 'ayurveda research company India science backed startup',       type: 'Startup',             tracks: ['T6'] },
  { query: 'hospital research department India clinical trials small',     type: 'Healthcare',          tracks: ['T6'] },
  { query: 'health NGO India research evidence based small organisation',  type: 'NGO',                 tracks: ['T7'] },
  { query: 'university spinoff biotech company India research',            type: 'Academic',            tracks: ['T7'] },
  { query: 'bioincubator portfolio company India biotech startup list',     type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'CCAMP incubated startup India biotech',                        type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'Venture Center Pune incubated biotech startup India',          type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'T-Hub biotech startup India incubated',                        type: 'Startup',             tracks: ['T1','T2'] },
  { query: 'biotech startup Hyderabad Genome Valley small company research', type: 'Startup',           tracks: ['T1','T2'] },
  { query: 'biotech startup Bangalore Bengaluru small company founded',    type: 'Startup',             tracks: ['T1','T2'] },
  { query: 'clinical trial site management organisation India small',      type: 'CRO',                 tracks: ['T4'] },
  { query: 'proteomics metabolomics company India research services',      type: 'Service Provider',    tracks: ['T4','T2'] },

  // ── Third wave — deliberately SME-biased phrasing (avoid market-report/incumbent hits) ──
  { query: 'founder led biotech startup India small team research',        type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'bootstrapped biotech startup India research small company',    type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'seed stage biotech startup India 2025 2026 small team',        type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'two person biotech startup India founder scientist',           type: 'Startup',             tracks: ['T1','T2'] },
  { query: 'independent CRO India small team owner operated',              type: 'CRO',                 tracks: ['T4'] },
  { query: 'family owned pharma manufacturer India small scale CDMO',      type: 'CDMO',                tracks: ['T4'] },
  { query: 'single site CDMO India small manufacturer research',          type: 'CDMO',                tracks: ['T4'] },
  { query: 'startup India hiring first marketing hire biotech',           type: 'Startup',             tracks: ['T1','T2','T3'] },
  { query: 'early stage diagnostics startup India small team research',   type: 'Startup',             tracks: ['T2'] },
  { query: 'college dropout founder biotech startup India',               type: 'Startup',             tracks: ['T1','T2'] },
  { query: 'PhD founder startup India biotech research small company',    type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'NIDHI PRAYAS grant startup India biotech small company',      type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'BIRAC funded small startup India 2025 research',              type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'university incubated startup India biotech small team 2025',  type: 'Startup',             tracks: ['T1','T2','T5','T7'] },
  { query: 'agritech biotech small startup India research founder',       type: 'Startup',             tracks: ['T5'] },
  { query: 'small contract manufacturing pharma India startup owner',      type: 'CDMO',                tracks: ['T4'] },
  { query: 'small analytical testing lab India owner founder pharma',      type: 'Service Provider',    tracks: ['T4'] },
  { query: 'independent bioinformatics consultancy India small team',      type: 'Service Provider',    tracks: ['T4','T2'] },
  { query: 'small diagnostics kit company India founder research 2025',    type: 'Startup',             tracks: ['T2'] },
  { query: 'health tech small startup India founder team clinical backed', type: 'Startup',             tracks: ['T3'] },
  { query: 'small CRO India newly founded 2024 2025 clinical research',    type: 'CRO',                 tracks: ['T4'] },
  { query: 'boutique pharmacovigilance firm India small team founder',    type: 'Service Provider',    tracks: ['T4'] },
  { query: 'small regulatory affairs consultancy India pharma founder',   type: 'Service Provider',    tracks: ['T4'] },
  { query: 'small peptide synthesis company India founder research',      type: 'CDMO',                tracks: ['T4'] },
  { query: 'small biotech research services company India owner',        type: 'Service Provider',    tracks: ['T4'] },
  { query: 'women founder biotech startup India research small',          type: 'Startup',             tracks: ['T1','T2','T5'] },
  { query: 'IIT alumni biotech startup India small team founder',         type: 'Startup',             tracks: ['T1','T2'] },
  { query: 'small vaccine biotech research company India founder',        type: 'Startup',             tracks: ['T1'] },
  { query: 'small medical device startup India founder prototype 2025',    type: 'Startup',             tracks: ['T2'] },
  { query: 'nutraceutical small startup India founder research backed',   type: 'Startup',             tracks: ['T6'] },
];

const SKIP_DOMAINS = new Set([
  'twitter.com', 'x.com', 'facebook.com', 'instagram.com',
  'youtube.com', 'reddit.com', 'quora.com', 'slideshare.net',
  'researchgate.net', 'academia.edu', 'scribd.com',
  // LinkedIn — ToS prohibits scraping; contacts sourced via compliant APIs only
  'linkedin.com',
  // Directories — list many companies, never a single lead
  'crunchbase.com', 'tracxn.com', 'indiamart.com', 'justdial.com', 'f6s.com',
  // Job boards
  'naukri.com', 'glassdoor.com', 'ambitionbox.com',
  // Govt portals — cleaned out in clean.js anyway, skip at source
  'startupindia.gov.in', 'birac.nic.in', 'indiascienceandtechnology.gov.in', 'nidhi.dst.gov.in',
  // Listicle/aggregator blogs — "top N startups" articles, never a single identifiable lead
  'growthlist.co', 'builtin.com', 'startus-insights.com', 'fundtq.com',
  // YC's own browse pages (companies/industry/..., companies/location/...) — a directory, not a lead
  'ycombinator.com',
  // Stock screeners / market-research report sellers — never a private-company lead
  'nseindia.com', 'tickertape.in', 'researchandmarkets.com',
]);

const JUNK_TITLE_RE = [
  /\b(top|best|leading)\s+\d+\s+(biotech|pharma|startup|compan)/i,
  /\blist of\s+(top|best|leading|india)/i,
  /\b(birac|icmr|csir|department of biotechnology|ministry of)\b/i,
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
    // Match the domain itself or any subdomain of it (e.g. seedfund.startupindia.gov.in
    // should be caught by the startupindia.gov.in entry, not just an exact match).
    for (const domain of SKIP_DOMAINS) {
      if (host === domain || host.endsWith(`.${domain}`)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

async function search_one(query, type) {
  try {
    const res = await axios.post(
      'https://google.serper.dev/search',
      { q: query, num: 30, gl: 'in', hl: 'en' },
      { headers: { 'X-API-KEY': config.serperApiKey, 'Content-Type': 'application/json' } },
    );
    const organic = res.data.organic || [];
    return organic
      .filter(r => r.link && !is_skippable(r.link))
      .map(r => ({ url: r.link, title: r.title || '', snippet: r.snippet || '', queryType: type, query }));
  } catch (err) {
    console.error(`  [search] Failed "${query}": ${err.message}`);
    return [];
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

export async function run_all_searches(allowed_tracks, stageFocus) {
  // Filter queries to only those relevant to the run brief tracks
  let queries = (allowed_tracks && allowed_tracks.length < 8)
    ? QUERIES.filter(q => q.tracks && q.tracks.some(t => allowed_tracks.includes(t)))
    : QUERIES;

  // Optional stage focus (e.g. run_brief.companyStageFocus = 'Startup') — most
  // query entries are already tagged 'Startup', so this narrows to those,
  // which also naturally biases toward smaller, funded, research-stage orgs.
  if (stageFocus) {
    queries = queries.filter(q => q.type === stageFocus);
  }

  console.log(`Running ${queries.length} search queries...\n`);
  const all = [];

  for (let i = 0; i < queries.length; i++) {
    const { query, type } = queries[i];
    process.stdout.write(`  [${i + 1}/${queries.length}] ${query} ... `);
    const results = await search_one(query, type);
    console.log(`${results.length} results`);
    all.push(...results);
    if (i < queries.length - 1) await sleep(config.serperDelayMs);
  }

  // Deduplicate by URL
  const seen = new Set();
  const deduped = all.filter(r => {
    if (seen.has(r.url)) return false;
    seen.add(r.url);
    return true;
  });

  console.log(`\nTotal unique URLs: ${deduped.length} (from ${all.length} raw results)\n`);
  return deduped;
}
