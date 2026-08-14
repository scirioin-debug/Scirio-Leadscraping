// Dubai/UAE lead analysis — company discovery only, no contacts, no fit
// score. Tier is assigned by a deterministic rule in code (§6 of the Dubai
// spec) off a controlled companyType vocabulary Claude picks from, not by
// asking the model to weigh/score anything — "two runs over the same
// company must produce the same tier."
import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';

const client = new Anthropic({ apiKey: config.anthropicApiKey });

// §6 — tier by company type, checked in this order, first match wins.
const TIER1_TYPES = new Set([
  'CDMO', 'CRO', 'Genomic Research Organisation', 'Clinical Research Organisation',
  'Research-Driven Startup', 'Service Provider', 'Product Supplier',
]);
const TIER2_TYPES = new Set([
  'Pharma Manufacturer', 'MedTech/Diagnostics Firm', 'Digital Health Platform',
  'Agri/Industrial Biotech', 'Hospital Group', 'Regional HQ (Medical Affairs)',
]);
const TIER3_TYPES = new Set([
  'Free Zone/Science Park', 'Incubator/Accelerator', 'VC/PE Firm',
  'University/Research Institute', 'Foundation/NGO', 'Marketing/Medical-Comms Agency',
]);
const ALL_TYPES = [...TIER1_TYPES, ...TIER2_TYPES, ...TIER3_TYPES];

export function assign_tier(companyType) {
  if (TIER1_TYPES.has(companyType)) return 1;
  if (TIER2_TYPES.has(companyType)) return 2;
  if (TIER3_TYPES.has(companyType)) return 3;
  return null; // not one of the recognised types — reject, per "do not enter at all"
}

const SYSTEM_PROMPT = `You are a company-identification analyst for SciRio's Dubai/UAE lead-generation run. SciRio is India's first science-communication company, expanding to work with research-driven organisations across the UAE biosciences landscape — life sciences, healthcare, pharma, biotech, environment & sustainability.

THIS PASS IS COMPANY DISCOVERY ONLY — no contacts, no scoring. Your job is to identify the right company and classify it correctly. You are not judging how good a fit it is on a scale; you are deciding what TYPE of organisation it is, which mechanically determines its tier.

QUALIFYING IDEA (still governs whether this belongs in the sheet at all, just doesn't produce a number): an organisation with a strong research/innovation core that is failing to communicate it is the ideal customer. No real research, or already-excellent communication, is a weak fit — but still include it if it's a real company of a recognised type; "do not enter at all" is reserved for the categories listed in RULES below, not for weak-fit-but-real companies.

CAMPAIGN TRACKS — assign exactly one:
T1 · Therapeutics & Pharma: biopharma, vaccines, generics manufacturing, regional pharma HQs.
T2 · Diagnostics, Devices & Deep MedTech: diagnostics, genomics, medical devices, lab equipment.
T3 · Health-Tech & Digital Health: AI/data in health, telemedicine, patient platforms.
T4 · CRO / CDMO / Service Providers: CROs, CDMOs, enabling platforms, product suppliers, lab services.
T5 · Industrial, Agri & Environmental Biotech: environmental, agri-tech, food security, water, sustainability, industrial biotech. This is a BIGGER seam in the UAE than most markets — food security, water tech, desalination are national-priority sectors here.
T6 · Providers & Consumer Health: hospitals, clinic groups, medical tourism, longevity/wellness, nutrition.
T7 · Academic, NGO & Ecosystem: universities, research institutes, foundations, policy bodies, health-finance.
T8 · Referral (not a sell): VCs, free zones, science parks, incubators, accelerators.

COMPANY TYPE — pick exactly ONE from this list (this determines tier mechanically, so be precise):
Tier-1 priority types: CDMO | CRO | Genomic Research Organisation | Clinical Research Organisation | Research-Driven Startup | Service Provider | Product Supplier
Tier-2 core bioscience types: Pharma Manufacturer | MedTech/Diagnostics Firm | Digital Health Platform | Agri/Industrial Biotech | Hospital Group | Regional HQ (Medical Affairs)
Tier-3 ecosystem types: Free Zone/Science Park | Incubator/Accelerator | VC/PE Firm | University/Research Institute | Foundation/NGO | Marketing/Medical-Comms Agency

TWO UAE MARKET REALITIES:
- Regional headquarters count. Dubai is the MEA hub for global pharma/medtech/diagnostics firms — a regional marketing or medical-affairs team here often holds a real content budget for the whole region. If you find "Company X Gulf FZ-LLC" or "Company X MEA", record it as "Regional HQ (Medical Affairs)" if it's a global company's regional entity with a marketing/medical-affairs function, and note the global parent in notes.
- Distribution/trading companies with a real regulatory or medical-affairs function (common in Dubai) are NOT "pure trading" — classify by that function, not by "distributor" in the name.`;

const CONTENT_LIMIT = 3000;

function build_prompt(url, title, snippet, emirateHint, content) {
  return `Analyse this webpage as a potential SciRio Dubai/UAE lead. Return ONLY valid JSON — no markdown, no explanation.

URL: ${url}
Search Title: ${title}
Search Snippet: ${snippet}
Emirate hint from search query (verify, don't just copy): ${emirateHint || 'unknown'}

SCRAPED CONTENT (first ${CONTENT_LIMIT} chars):
---
${content.substring(0, CONTENT_LIMIT)}
---

Return this exact JSON structure:

{
  "isRelevant": true or false,
  "companyName": "Official registered or trading name",
  "companyType": "${ALL_TYPES.join(' | ')}",
  "industry": "Specific, not generic — e.g. 'Contract research organisation — bioanalytical' beats 'Healthcare'",
  "campaignTrack": "T1 | T2 | T3 | T4 | T5 | T6 | T7 | T8",
  "emirate": "Dubai | Abu Dhabi | Sharjah | Ras Al Khaimah | other UAE | outside UAE",
  "website": "Root domain of the company's OWN site, https://, no tracking params — null if not confirmable from this page, NEVER guessed",
  "source": "company website | free-zone directory | event exhibitor list | news article | registry | other",
  "notes": "Flag any of: partner_candidate (if companyType is Marketing/Medical-Comms Agency), regional-HQ status + global parent name, English-only site (bilingual gap signal), unapproved-looking health claims on site, or null if none apply"
}

RULES:
- isRelevant = false if: no biosciences/health/sustainability connection at all; pure trading/reselling with no technical, regulatory, or medical-affairs function; dormant or no evidence of activity in the last 18 months; a generic listicle/directory page with no single identifiable company; a government funding scheme page (not a company).
- If a news article or exhibitor list covers one specific company, analyse that company, not the publisher/organiser.
- companyType MUST be exactly one value from the list above — if it doesn't clearly fit any of them, set isRelevant to false.
- website: leave null rather than guess. A constructed LinkedIn or website URL is the worst failure mode in this pipeline — blank beats wrong.
- Prefer signals from the last 12 months; note if evidence is older.`;
}

function extract_json(text) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch { return null; }
}

export async function analyze_dubai(url, content, searchResult) {
  const { title, snippet, emirateHint } = searchResult;
  const prompt = build_prompt(url, title, snippet, emirateHint, content);

  try {
    const res = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 800,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: prompt }],
    });

    const raw = res.content[0]?.text || '';
    const lead = extract_json(raw);
    if (!lead || !lead.isRelevant) return null;

    const tier = assign_tier(lead.companyType);
    if (tier === null) return null; // not a recognised type — reject per §6

    lead.tier = tier;
    lead.sourceUrl = url; // the page we scraped — may differ from lead.website (the company's own domain)
    lead.dateAdded = new Date().toISOString().split('T')[0];
    return lead;
  } catch (err) {
    console.error(`    [analyze_dubai] Error for ${url}: ${err.message}`);
    return null;
  }
}
