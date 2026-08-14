import axios from 'axios';
import { config } from './config.js';

// Dubai/UAE query bank — §7 of the Dubai system prompt: free-zone/cluster
// directories and event exhibitor lists are the highest-yield sources here
// (almost every relevant company is registered inside a free zone), so
// those are queried first, ahead of general web search.
// Each entry: { query, tracks: which campaign tracks this could route to,
//               emirate: best-guess emirate hint, or null if ambiguous }

const QUERIES = [

  // ── Free zones & clusters (§7) — highest-yield source ──────────────────────
  { query: 'Dubai Science Park tenant company biotech pharma', tracks: ['T1','T2','T4'], emirate: 'Dubai' },
  { query: 'Dubai Science Park partner directory life sciences', tracks: ['T1','T2','T4'], emirate: 'Dubai' },
  { query: 'DuBiotech company Dubai Science Park biotech', tracks: ['T1','T2','T4'], emirate: 'Dubai' },
  { query: 'Dubai Healthcare City licensed company directory clinical', tracks: ['T1','T6'], emirate: 'Dubai' },
  { query: 'DHCC Dubai Healthcare City facility diagnostics medical', tracks: ['T2','T6'], emirate: 'Dubai' },
  { query: 'Dubai Silicon Oasis health tech startup Dtec', tracks: ['T3'], emirate: 'Dubai' },
  { query: 'Dtec Dubai health tech startup accelerator', tracks: ['T3','T8'], emirate: 'Dubai' },
  { query: 'in5 Dubai health tech startup incubator', tracks: ['T3','T8'], emirate: 'Dubai' },
  { query: 'in5 Health startup company Dubai', tracks: ['T3'], emirate: 'Dubai' },
  { query: 'JAFZA pharma manufacturer medical distribution company', tracks: ['T1','T4'], emirate: 'Dubai' },
  { query: 'Dubai Industrial City pharma manufacturing company', tracks: ['T1','T4'], emirate: 'Dubai' },
  { query: 'DMCC company biotech pharma diagnostics supplier', tracks: ['T2','T4'], emirate: 'Dubai' },
  { query: 'Sharjah Research Technology and Innovation Park SRTIP company', tracks: ['T1','T2','T4','T5'], emirate: 'Sharjah' },
  { query: 'SRTIP Sharjah biotech life sciences startup', tracks: ['T1','T2','T5'], emirate: 'Sharjah' },
  { query: 'Hub71 Abu Dhabi health tech biotech startup', tracks: ['T2','T3'], emirate: 'Abu Dhabi' },
  { query: 'Masdar City biotech sustainability agritech company', tracks: ['T5'], emirate: 'Abu Dhabi' },
  { query: 'KEZAD Abu Dhabi pharma manufacturing life sciences company', tracks: ['T1','T4'], emirate: 'Abu Dhabi' },
  { query: 'Dubai Future Foundation Area 2071 health biotech cohort', tracks: ['T3','T8'], emirate: 'Dubai' },
  { query: 'M42 Abu Dhabi health company genomics diagnostics', tracks: ['T2'], emirate: 'Abu Dhabi' },
  { query: 'Khalifa University spinoff biotech company Abu Dhabi', tracks: ['T7'], emirate: 'Abu Dhabi' },

  // ── Registries & chambers ────────────────────────────────────────────────
  { query: 'Dubai Chamber of Commerce member biotech pharma healthcare company', tracks: ['T1','T2','T6'], emirate: 'Dubai' },
  { query: 'MOHAP licensed pharmaceutical manufacturer UAE', tracks: ['T1','T4'], emirate: null },
  { query: 'DHA licensed healthcare facility company Dubai', tracks: ['T2','T6'], emirate: 'Dubai' },
  { query: 'MOHAP licensed medical device company UAE', tracks: ['T2'], emirate: null },

  // ── Event exhibitor/speaker lists — unusually high value (§7) ──────────────
  { query: 'Arab Health exhibitor list biotech pharma company 2025', tracks: ['T1','T2','T4'], emirate: null },
  { query: 'Arab Health exhibitor diagnostics medical device company', tracks: ['T2','T4'], emirate: null },
  { query: 'Medlab Middle East exhibitor diagnostics laboratory company', tracks: ['T2','T4'], emirate: null },
  { query: 'DUPHAT exhibitor pharmaceutical company UAE 2025', tracks: ['T1','T4'], emirate: null },
  { query: 'GITEX health biotech track exhibitor company Dubai', tracks: ['T3'], emirate: 'Dubai' },
  { query: 'World Governments Summit health biotech participant company UAE', tracks: ['T3','T7'], emirate: null },
  { query: 'AIM Congress exhibitor healthcare biotech company UAE', tracks: ['T1','T2'], emirate: null },

  // ── Ecosystem sources — MAGNiTT strongest for MENA (§7) ─────────────────────
  { query: 'MAGNiTT UAE biotech healthtech startup funded', tracks: ['T1','T2','T3'], emirate: null },
  { query: 'MAGNiTT Dubai health tech startup funding round', tracks: ['T3'], emirate: 'Dubai' },
  { query: 'MENA biotech startup UAE Crunchbase funded', tracks: ['T1','T2'], emirate: null },
  { query: 'UAE life sciences startup funded 2025', tracks: ['T1','T2','T3'], emirate: null },
  { query: 'Dubai biotech startup funded seed series A', tracks: ['T1','T2'], emirate: 'Dubai' },

  // ── T1 · Therapeutics & Pharma ────────────────────────────────────────────
  { query: 'pharmaceutical manufacturer UAE Dubai regional headquarters', tracks: ['T1'], emirate: null },
  { query: 'biopharma company Dubai UAE research', tracks: ['T1'], emirate: 'Dubai' },
  { query: 'pharma company MEA regional headquarters Dubai marketing', tracks: ['T1'], emirate: 'Dubai' },
  { query: 'vaccine manufacturer distributor UAE Dubai', tracks: ['T1'], emirate: null },
  { query: 'generics manufacturer UAE pharma company', tracks: ['T1'], emirate: null },
  { query: 'rare disease orphan drug company UAE Dubai', tracks: ['T1'], emirate: null },

  // ── T2 · Diagnostics, Devices & Deep MedTech ─────────────────────────────
  { query: 'diagnostics company UAE Dubai genomics laboratory', tracks: ['T2'], emirate: null },
  { query: 'genomics testing laboratory Dubai UAE company', tracks: ['T2'], emirate: 'Dubai' },
  { query: 'medical device company UAE Dubai distributor manufacturer', tracks: ['T2'], emirate: null },
  { query: 'medtech startup UAE Dubai funded', tracks: ['T2'], emirate: null },
  { query: 'point of care diagnostics company UAE', tracks: ['T2'], emirate: null },

  // ── T3 · Health-Tech & Digital Health ────────────────────────────────────
  { query: 'digital health startup Dubai UAE funded', tracks: ['T3'], emirate: 'Dubai' },
  { query: 'telemedicine company UAE Dubai', tracks: ['T3'], emirate: null },
  { query: 'AI healthcare startup Dubai UAE', tracks: ['T3'], emirate: 'Dubai' },
  { query: 'patient platform health data startup UAE', tracks: ['T3'], emirate: null },

  // ── T4 · CRO / CDMO / Service Providers ──────────────────────────────────
  { query: 'CRO clinical research organisation UAE Dubai', tracks: ['T4'], emirate: null },
  { query: 'CDMO contract manufacturing pharma UAE Dubai', tracks: ['T4'], emirate: null },
  { query: 'contract research organisation Dubai company', tracks: ['T4'], emirate: 'Dubai' },
  { query: 'clinical trial management company UAE', tracks: ['T4'], emirate: null },
  { query: 'regulatory affairs consultancy pharma UAE Dubai', tracks: ['T4'], emirate: null },
  { query: 'pharmacovigilance services company UAE', tracks: ['T4'], emirate: null },
  { query: 'medical affairs consultancy UAE Dubai pharma', tracks: ['T4'], emirate: null },
  { query: 'lab equipment reagent supplier UAE Dubai', tracks: ['T4'], emirate: null },
  { query: 'biotech reagent supplier Middle East UAE', tracks: ['T4'], emirate: null },

  // ── T5 · Industrial, Agri & Environmental Biotech (bigger seam in UAE) ────
  { query: 'food security agritech startup UAE Dubai funded', tracks: ['T5'], emirate: null },
  { query: 'water technology desalination company UAE Dubai', tracks: ['T5'], emirate: null },
  { query: 'sustainability biotech company UAE Dubai', tracks: ['T5'], emirate: null },
  { query: 'vertical farming agritech company UAE Dubai', tracks: ['T5'], emirate: null },
  { query: 'industrial biotech company UAE fermentation', tracks: ['T5'], emirate: null },

  // ── T6 · Providers & Consumer Health ─────────────────────────────────────
  { query: 'hospital group Dubai UAE clinical research department', tracks: ['T6'], emirate: 'Dubai' },
  { query: 'medical tourism company Dubai UAE hospital', tracks: ['T6'], emirate: 'Dubai' },
  { query: 'longevity wellness clinic Dubai UAE company', tracks: ['T6'], emirate: 'Dubai' },
  { query: 'nutrition wellness startup UAE Dubai', tracks: ['T6'], emirate: null },
  { query: 'clinic group UAE Dubai research evidence based', tracks: ['T6'], emirate: null },

  // ── T7 · Academic, NGO & Ecosystem ───────────────────────────────────────
  { query: 'university research institute UAE Dubai biosciences', tracks: ['T7'], emirate: null },
  { query: 'health foundation NGO UAE Dubai research', tracks: ['T7'], emirate: null },
  { query: 'technology transfer office UAE university life sciences', tracks: ['T7'], emirate: null },
  { query: 'health policy think tank UAE Dubai', tracks: ['T7'], emirate: null },

  // ── T8 · Referral (VCs, science parks, incubators) ───────────────────────
  { query: 'venture capital fund UAE Dubai healthtech biotech portfolio', tracks: ['T8'], emirate: null },
  { query: 'accelerator incubator UAE Dubai health biotech programme', tracks: ['T8'], emirate: null },

  // ── Regional HQ angle — MEA headquarters, not UAE-founded (§3) ────────────
  { query: 'global pharma company MEA regional headquarters Dubai office', tracks: ['T1'], emirate: 'Dubai' },
  { query: 'medtech diagnostics company MEA regional headquarters Dubai', tracks: ['T2'], emirate: 'Dubai' },
  { query: 'multinational healthcare company Dubai regional office medical affairs', tracks: ['T1','T2'], emirate: 'Dubai' },

  // ── Marketing/medical-comms agencies (Tier 3 partner candidates, §6) ──────
  { query: 'medical communications agency Dubai UAE pharma client', tracks: ['T4'], emirate: 'Dubai' },
  { query: 'healthcare marketing agency UAE Dubai', tracks: ['T4'], emirate: 'Dubai' },
];

const SKIP_DOMAINS = new Set([
  'twitter.com', 'x.com', 'facebook.com', 'instagram.com', 'youtube.com',
  'reddit.com', 'quora.com', 'slideshare.net', 'researchgate.net', 'academia.edu',
  'scribd.com', 'wikipedia.org',
  // LinkedIn — ToS prohibits scraping; company LinkedIn URLs sourced via
  // compliant snippet search only (linkedin_company_search.js)
  'linkedin.com',
  // Directories — list many companies, never a single lead. MAGNiTT is
  // deliberately NOT here — its individual startup profile pages are a
  // named high-value source in §7.
  'crunchbase.com', 'tracxn.com', 'f6s.com', 'indiamart.com',
  // Job boards
  'naukri.com', 'glassdoor.com', 'indeed.com', 'bayt.com', 'gulftalent.com',
]);

const JUNK_TITLE_RE = [
  /\b(top|best|leading)\s+\d+\s+(biotech|pharma|startup|compan)/i,
  /\blist of\s+(top|best|leading|uae|dubai)/i,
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
    for (const domain of SKIP_DOMAINS) {
      if (host === domain || host.endsWith(`.${domain}`)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

async function search_one(query, tracks, emirate) {
  try {
    const res = await axios.post(
      'https://google.serper.dev/search',
      { q: query, num: 30, gl: 'ae', hl: 'en' },
      { headers: { 'X-API-KEY': config.serperApiKey, 'Content-Type': 'application/json' } },
    );
    const organic = res.data.organic || [];
    return organic
      .filter(r => r.link && !is_skippable(r.link))
      .map(r => ({ url: r.link, title: r.title || '', snippet: r.snippet || '', tracks, emirateHint: emirate, query }));
  } catch (err) {
    console.error(`  [search] Failed "${query}": ${err.message}`);
    return [];
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

export async function run_all_searches_dubai(allowed_tracks) {
  const queries = (allowed_tracks && allowed_tracks.length < 8)
    ? QUERIES.filter(q => q.tracks.some(t => allowed_tracks.includes(t)))
    : QUERIES;

  console.log(`Running ${queries.length} Dubai/UAE search queries...\n`);
  const all = [];

  for (let i = 0; i < queries.length; i++) {
    const { query, tracks, emirate } = queries[i];
    process.stdout.write(`  [${i + 1}/${queries.length}] ${query} ... `);
    const results = await search_one(query, tracks, emirate);
    console.log(`${results.length} results`);
    all.push(...results);
    if (i < queries.length - 1) await sleep(config.serperDelayMs);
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
