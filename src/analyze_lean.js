import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';

const client = new Anthropic({ apiKey: config.anthropicApiKey });

// Trimmed system prompt — company-identification only, no scoring/evidence/contact work.
// Kept short on purpose: cheaper per call, and it's cached so repeat cost is near-zero anyway.
const SYSTEM_PROMPT = `You identify B2B bioscience companies in India for SciRio, a science-communication company.

TARGET: Research-driven organisations in biosciences — biopharma, vaccines, cell & gene therapy, rare disease, diagnostics, genomics, medical devices, regen med, AI/health-tech, CDMOs, CROs, industrial/agri/environmental biotech, healthcare providers, academic/NGO/ecosystem orgs. Priority types: CDMOs, CROs, genomic/clinical research orgs, research-driven startups, service providers, product suppliers.

CAMPAIGN TRACKS — assign exactly one:
T1 Therapeutics & Pharma (biopharma, vaccines, cell & gene, rare disease, pharma)
T2 Diagnostics, Devices & Deep MedTech (diagnostics, genomics, medical devices, regen med, bioprinting)
T3 Health-Tech & Digital Health (AI/data in health, telemedicine, patient platforms)
T4 CRO / CDMO / Service Providers (CROs, CDMOs, enabling platforms, product suppliers)
T5 Industrial, Agri & Environmental Biotech
T6 Providers & Consumer Health (hospitals, medical tourism, wellness, nutrition)
T7 Academic, NGO & Ecosystem (research institutes, NGOs, education, policy)
T8 Referral (VCs, science parks, incubators — not a sell)

isRelevant = false if not a bioscience/life-sciences org, a generic news aggregator/job board with no single identifiable company, a government funding body (BIRAC, ICMR, CSIR, DBT, DST, etc.), or a pure distributor/trader/reseller with no visible R&D, proprietary tech, or scientific capability of its own — SciRio's ICP requires an actual research/innovation core, not just an industry label. When in doubt about a company's core identity, mark it not relevant rather than guess.`;

const CONTENT_LIMIT = 1500;

function build_prompt(url, title, snippet, queryType, content) {
  return `Identify this company. Return ONLY valid JSON, no markdown.

URL: ${url}
Search Title: ${title}
Search Snippet: ${snippet}
Category hint: ${queryType}

PAGE CONTENT (first ${CONTENT_LIMIT} chars):
---
${content.substring(0, CONTENT_LIMIT)}
---

Return exactly this JSON shape:
{
  "isRelevant": true or false,
  "companyName": "Full official name",
  "companyType": "Startup | CDMO | CRO | Established Company | Research Institute | Academic | Healthcare | Service Provider | Product Supplier | NGO | VC Firm | Science Park | Other",
  "industryArea": "e.g. Biopharma, Diagnostics & Genomics, Medical Devices, CDMO, CRO, AI in Healthcare, etc.",
  "campaignTrack": "T1 | T2 | T3 | T4 | T5 | T6 | T7 | T8",
  "country": "India (or actual country if not India)",
  "companySize": "1-10 | 11-50 | 51-200 | 201-500 | 500+ | unknown",
  "companyLinkedin": "LinkedIn company page URL if visible in content, else null",
  "hasResearchSignal": true or false
}

Only guess companySize from real evidence in the content (team page, headcount mention, "founded in", office size, etc.) — use "unknown" rather than a fabricated guess.
hasResearchSignal = true only if the page shows real evidence of R&D or proprietary science: patents, publications, a named pipeline/platform, "proprietary/novel/first-in-class" tech claims, PhD/scientist team, grants, or a clear scientific methodology. false if the page reads as pure sales/distribution/marketing with no science backing it up.`;
}

function extract_json(text) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch { return null; }
}

export async function analyze_lean(url, content, searchResult) {
  const { title, snippet, queryType } = searchResult;
  const prompt = build_prompt(url, title, snippet, queryType, content);

  try {
    const res = await client.messages.create({
      model: 'claude-haiku-4-5',
      max_tokens: 300,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: prompt }],
    });

    const raw = res.content[0]?.text || '';
    const lead = extract_json(raw);
    if (!lead || !lead.isRelevant) return null;

    lead.website = url;
    lead.dateAdded = new Date().toISOString().split('T')[0];
    return lead;
  } catch (err) {
    console.error(`    [analyze_lean] Error for ${url}: ${err.message}`);
    return null;
  }
}
