import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';

const client = new Anthropic({ apiKey: config.anthropicApiKey });

const SYSTEM_PROMPT = `You are an expert B2B analyst for SciRio — India's first science-communication company. SciRio turns research-driven organisations' innovation into content that communicates their brand and USP: science storytelling, thought leadership, research communication, brand building, social media, grant writing, science journalism.

IDEAL CUSTOMER: An organisation with a strong research/innovation core that is FAILING to communicate it. Deep R&D + weak/absent science storytelling = strong fit. No real research, or already-excellent communication = weak fit. Judge fit on that GAP, not just on industry.

PRIORITY COMPANY TYPES: CDMOs · CROs · genomic-research orgs · clinical-research orgs · research-driven startups · service providers · product suppliers.

CAMPAIGN TRACKS — assign exactly one:
T1 · Therapeutics & Pharma: biopharma, vaccines, cell & gene therapy, rare disease, pharma. Angle: regulatory-aware medical-grade storytelling. Preferred persona: CMO(Medical)/Marketing Dir/Brand.
T2 · Diagnostics, Devices & Deep MedTech: diagnostics, genomics, medical devices, regen med, bioprinting. Angle: translate complex tech into buyer-understandable value + evidence. Preferred persona: Founder/CSO/BD Director.
T3 · Health-Tech & Digital Health: AI/data in health, telemedicine, patient platforms. Angle: cut through hype, build science-backed authority. Preferred persona: Founder/CEO/Marketing Dir.
T4 · CRO / CDMO / Service Providers: CROs, CDMOs, enabling platforms, product suppliers. Angle: B2B thought leadership to win contracts & partners. Preferred persona: BD Director/Founder.
T5 · Industrial, Agri & Environmental Biotech: environmental, agri, industrial biotech, sustainability. Angle: make hard science legible to investors, partners, policy. Preferred persona: Founder/CSO/BD.
T6 · Providers & Consumer Health: hospitals (incl. Tier 2/3), medical tourism, workplace health, integrative medicine, nutrition & wellness. Angle: patient/consumer trust through evidence-based marketing. Preferred persona: Marketing Dir/Brand/Founder.
T7 · Academic, NGO & Ecosystem: academic & research institutes, NGOs/foundations, education, policy/think tanks, health-finance. Angle: grant, credibility & impact communication. Preferred persona: Institution Head/Scientist.
T8 · Referral (not a sell): VCs, science-park chairs, incubators. Angle: relationship nurture — they refer, they don't buy.

TARGET PERSONAS (pick the best match for this org):
Founder/Co-founder · CEO · CSO · CMO(Marketing) · CMO(Medical) · Marketing Director · Brand Manager · BD Director · Scientist/PI · Institution Head · VC · Science-Park Chairperson
SUPPRESS if: Marketing Agency contact (Content Manager, Account Director at an agency).`;

const CONTENT_LIMIT = 3000;

function build_prompt(url, title, snippet, queryType, content) {
  return `Analyse this webpage as a potential SciRio lead. Return ONLY valid JSON — no markdown, no explanation.

URL: ${url}
Search Title: ${title}
Search Snippet: ${snippet}
Category hint: ${queryType}

SCRAPED CONTENT (first ${CONTENT_LIMIT} chars):
---
${content.substring(0, CONTENT_LIMIT)}
---

Return this exact JSON structure:

{
  "isRelevant": true or false,
  "companyName": "Full official name",
  "companyType": "Startup | CDMO | CRO | Established Company | Research Institute | Government Lab | Academic | Healthcare | Service Provider | Product Supplier | NGO | VC Firm | Science Park | Other",
  "industryArea": "e.g. Biopharma, Diagnostics & Genomics, Medical Devices, AI in Healthcare, etc.",
  "campaignTrack": "T1 | T2 | T3 | T4 | T5 | T6 | T7 | T8",
  "country": "India (or actual country if not India)",
  "city": "City name or null",
  "companySize": "1-10 | 11-50 | 51-200 | 201-500 | 500+ | unknown",
  "whatTheyDo": "Clear 1-2 sentence description of core business/research",
  "researchSignals": "Specific evidence: patents, publications, pipeline names, proprietary tech, PhD team, grants — or null if none found",
  "commsGapSignals": "Specific evidence of weak/absent science storytelling: no blog, stale content, jargon-only site, no thought leadership — or null if comms look strong",
  "timingSignals": "Specific evidence: funding round + amount + date, product launch, rebrand, comms/marketing job postings — or null",
  "contactName": null,
  "contactTitle": null,
  "persona": "Founder | CEO | CSO | CMO(Marketing) | CMO(Medical) | Marketing Director | Brand Manager | BD Director | Scientist/PI | Institution Head | VC | Science-Park Chairperson | null",
  "email": "work/business email only if explicitly on page — NEVER personal emails (gmail/yahoo/hotmail/rediffmail etc.) — generic company emails (info@, contact@) are acceptable — else null",
  "emailStatus": "verified | unverified | none",
  "linkedinUrl": "LinkedIn company page URL if found, else null",
  "personalizationHook": "One specific, true, concrete detail from this page to open an outreach email — e.g. 'just published Phase II data on X' or 'recently raised Series A for Y platform'. Never generic.",
  "source": "company website | news article | funding announcement | registry | other",
  "dataFreshness": "fresh (2024-2025 signals) | dated (2022-2023) | stale (pre-2022 or unknown)"
}

RULES:
- isRelevant = false if NOT a bioscience/life-sciences org, or if page is a generic news aggregator/job board with no single identifiable company, or if it is a government funding body/scheme (BIRAC, ICMR, CSIR, DBT, DST, etc.)
- If a news article covers one specific company, analyse that company
- emailStatus: "verified" only if it clearly appears on the official page; "unverified" if inferred; "none" if no email
- personalizationHook must be specific and true to this page; if nothing specific exists write null`;
}

function extract_json(text) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch { return null; }
}

export async function analyze(url, content, searchResult) {
  const { title, snippet, queryType } = searchResult;
  const prompt = build_prompt(url, title, snippet, queryType, content);

  try {
    const res = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 1200,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: prompt }],
    });

    const raw = res.content[0]?.text || '';
    const lead = extract_json(raw);
    if (!lead || !lead.isRelevant) return null;

    lead.website             = url;
    lead.dateAdded           = new Date().toISOString().split('T')[0];
    lead.status             = 'New';
    lead.companyDescription = lead.whatTheyDo   || null;
    lead.dataFreshness      = lead.dataFreshness || 'unknown';
    return lead;
  } catch (err) {
    console.error(`    [analyze] Error for ${url}: ${err.message}`);
    return null;
  }
}
