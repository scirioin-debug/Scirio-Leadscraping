// One-off: score the CPHI India 2026 exhibitor list for SciRio fit.
// No paid enrichment API needed — classifies each company by name recognition
// (same approach as src/classify_scale.js) on two axes: business scale (SME vs
// Enterprise) and company-type segment within pharma/life-sciences. Combined
// with country (India = primary market) into a 0-100 fit score per the ICP in
// SciRio_LeadGen_Agent_SystemPrompt.md.
//
// Input:  results/cphi_india_2026_exhibitors_raw.txt (3 lines per company: name, booth, country)
// Output: results/cphi_india_2026_scirio_fit.csv (sorted best-fit first)
import fs from 'fs';
import pLimit from 'p-limit';
import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';

const RAW_FILE = 'results/cphi_india_2026_exhibitors_raw.txt';
const OUT_JSON = 'results/cphi_india_2026_scored.json';
const OUT_CSV  = 'results/cphi_india_2026_scirio_fit.csv';

const client = new Anthropic({ apiKey: config.anthropicApiKey });

const COMPANY_TYPES = [
  'CDMO/CRO',            // contract dev/mfg, contract research, service provider
  'Ingredient/Supplier',  // API/excipient/raw-material/intermediate/flavour trading & supply
  'Pharma/API Mfr',       // own-brand pharma or bulk API/formulation manufacturer
  'Biotech/R&D',          // novel biologics, enzymes, fermentation/synthetic-bio R&D-led
  'Nutraceutical/Herbal', // nutrition, herbal extracts, wellness
  'Equipment/Tech',       // lab/process equipment, software, instruments, packaging tech
  'Trading/Distribution', // pure import-export/trading house, no manufacturing
  'Other',
];

const SYSTEM_PROMPT = `You classify exhibitor companies from CPHI India (a pharma ingredients/API/CDMO trade show) for a B2B science-communication agency's target list.

Classify on two axes:

1. SCALE: "SME" or "Enterprise"
   SME = independent, founder-led, boutique, or regional-scale operation — most Indian chemical/pharma companies with generic-sounding names, small suffixes like "Pvt Ltd"/"LLP" with no strong brand recognition. Default to SME if unrecognized.
   Enterprise = large, well-established, often multinational or publicly-listed corporation with broad market presence — e.g. BASF, DuPont, Merck, Dr. Reddy's, Divis Labs, Evonik, Clariant, Croda, Thermo Fisher, Cadila, Alembic — companies you recognize as major industry players.

2. TYPE — pick exactly one of: ${COMPANY_TYPES.join(' | ')}
   - CDMO/CRO: contract manufacturing/development/research, "custom synthesis", "contract" in description
   - Ingredient/Supplier: sells raw materials, APIs-as-ingredients, excipients, intermediates, flavours/fragrances to other manufacturers
   - Pharma/API Mfr: makes and sells its own branded formulations or bulk APIs at scale
   - Biotech/R&D: enzymes, fermentation, biologics, synthetic biology, novel drug discovery — research-intensive
   - Nutraceutical/Herbal: nutrition, herbal/botanical extracts, wellness products
   - Equipment/Tech: machinery, lab instruments, packaging, software — not a chemical/biological product itself
   - Trading/Distribution: pure import/export or distribution house with no manufacturing signal
   - Other: doesn't fit any of the above from the name alone

Reply with ONLY: SCALE|TYPE  (e.g. "SME|CDMO/CRO"). No other text.`;

function build_prompt(company_name, country) {
  return `Company: ${company_name}\nCountry: ${country || 'unknown'}`;
}

async function classify_one(company_name, country) {
  try {
    const res = await client.messages.create({
      model: 'claude-haiku-4-5',
      max_tokens: 15,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: build_prompt(company_name, country) }],
    });
    const text = (res.content[0]?.text || '').trim();
    const [scaleRaw, typeRaw] = text.split('|').map(s => (s || '').trim());
    const scale = /enterprise/i.test(scaleRaw) ? 'Enterprise' : 'SME';
    const type = COMPANY_TYPES.find(t => t.toLowerCase() === (typeRaw || '').toLowerCase()) || 'Other';
    return { scale, type };
  } catch {
    return { scale: 'SME', type: 'Other' }; // fail open toward the priority segment
  }
}

// ── Scoring — 0-100, weighted per SciRio's documented ICP ──────────────────
// Company type (max 50): priority company types (CDMO/CRO, ingredient/product
// suppliers, research-led biotech) score highest; pure trading/distribution
// is explicitly called out as low-fit in the ICP.
const TYPE_POINTS = {
  'CDMO/CRO':             50,
  'Biotech/R&D':          45,
  'Ingredient/Supplier':  45,
  'Pharma/API Mfr':       40,
  'Equipment/Tech':       30,
  'Nutraceutical/Herbal': 25,
  'Other':                15,
  'Trading/Distribution': 10,
};
// Scale (max 30): SME/founder-led is the documented sweet spot; large
// enterprises usually already have in-house comms.
const SCALE_POINTS = { SME: 30, Enterprise: 10 };
// Geography (max 20): India is SciRio's primary market.
function geo_points(country) {
  return /india/i.test(country || '') ? 20 : 8;
}

function score_to_tier(score) {
  if (score >= 70) return 'A - High fit';
  if (score >= 45) return 'B - Medium fit';
  return 'C - Low fit';
}

function parse_records(raw) {
  const lines = raw.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  const records = [];
  for (let i = 0; i < lines.length; i += 3) {
    records.push({
      company_name: lines[i],
      booth:        lines[i + 1] || '',
      country:      lines[i + 2] || '',
    });
  }
  return records;
}

async function main() {
  const raw = fs.readFileSync(RAW_FILE, 'utf8');
  const records = parse_records(raw);
  console.log(`Parsed ${records.length} companies from ${RAW_FILE}\n`);

  const limit = pLimit(config.concurrency || 5);
  let done = 0;
  const results = [];

  await Promise.all(records.map(rec => limit(async () => {
    const { scale, type } = await classify_one(rec.company_name, rec.country);
    const score = TYPE_POINTS[type] + SCALE_POINTS[scale] + geo_points(rec.country);
    results.push({
      ...rec,
      business_scale: scale,
      company_type:   type,
      fit_score:      score,
      fit_tier:       score_to_tier(score),
    });
    done++;
    if (done % 25 === 0) {
      console.log(`  ${done}/${records.length}`);
      fs.writeFileSync(OUT_JSON, JSON.stringify(results, null, 2));
    }
  })));

  fs.writeFileSync(OUT_JSON, JSON.stringify(results, null, 2));

  results.sort((a, b) => b.fit_score - a.fit_score || a.company_name.localeCompare(b.company_name));

  const HEADERS = ['company_name', 'country', 'booth', 'business_scale', 'company_type', 'fit_score', 'fit_tier'];
  function csv_field(v) {
    const s = String(v ?? '');
    return (s.includes(',') || s.includes('"') || s.includes('\n')) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  const rows = [HEADERS.join(','), ...results.map(r => HEADERS.map(h => csv_field(r[h])).join(','))];
  fs.writeFileSync(OUT_CSV, rows.join('\r\n'), 'utf8');
  console.log(`\nSaved -> ${OUT_CSV} (${results.length} companies)`);

  const tierCounts = {};
  const typeCounts = {};
  for (const r of results) {
    tierCounts[r.fit_tier] = (tierCounts[r.fit_tier] || 0) + 1;
    typeCounts[r.company_type] = (typeCounts[r.company_type] || 0) + 1;
  }
  console.log('\nFit tier breakdown:');
  for (const [tier, n] of Object.entries(tierCounts)) console.log(`  ${tier}: ${n}`);
  console.log('\nCompany-type breakdown:');
  for (const [type, n] of Object.entries(typeCounts)) console.log(`  ${type}: ${n}`);
}

main().catch(err => { console.error('Fatal error:', err); process.exit(1); });
