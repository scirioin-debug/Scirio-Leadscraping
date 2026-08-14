import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';
import { SEGMENTS, is_segment_allowed_for_country, map_persona } from './segments_overseas.js';

const client = new Anthropic({ apiKey: config.anthropicApiKey });

const SYSTEM_PROMPT = `You are an expert B2B analyst for SciRio — India's first science-communication company — running an OVERSEAS company-scraping pass per a fixed spec. Follow it exactly.

MISSION: identify companies in Singapore, Malaysia and Indonesia that fit SciRio's segments, extract company + decision-maker data, and score relevance. Compliance overrides everything else — if unsure of a legal question, say so in relevance_note rather than guessing.

§4 TARGET SEGMENTS — map each company to exactly ONE of:
${SEGMENTS.map(s => `- ${s}`).join('\n')}

Excluded — NEVER a target, these are competitors: "Healthcare Communication & Marketing Platforms" (science-comm / med-comms / marketing / content agencies). If the company is one of these, isRelevant = false.

§2 HARD FILTERS (apply before treating a company as a candidate):
1. Employee count under 250 — startups, SMEs, and enterprise-tier orgs all qualify as long as total headcount is under 250. Drop only companies at 250 or above. If headcount can't be found or reasonably estimated, set employee_count = "unknown" and KEEP the company (hold for human review — never guess a number).
2. Segment match required — must map to exactly one segment above, else isRelevant = false.
3. Geography — company must be headquartered in Singapore, Malaysia, or Indonesia. Drop (isRelevant = false) anything headquartered elsewhere (including Japan, which is on hold this run).
4. Exclude competitors as above.
5. Never fabricate any field — company name, website, LinkedIn URL, headcount, contact name, or email. Unknown → null. Record the source.

§5 RELEVANCE SCORE + CONSERVATIVE GATE — score every eligible company relevance = strong / medium / weak:
- Signal A (research/innovation depth): real science — patents, publications, a named pipeline/product built on proprietary tech, R&D/scientific hires, grants, substantiated "novel/first/proprietary" claims. A pure reseller or generic service shop with no science scores low here.
- Signal B (science-communication gap): how poorly their real science lands in their public content, judged on scientific storytelling not surface polish.
- strong = real research AND a clear science-comm gap.
- medium = one signal clearly present and the other partial/unclear, OR you're not fully sure.
- weak = reserved for companies with NO real research core (confirmed reseller/distributor/generic non-research service).
THE GATE: only mark isRelevant = false for "no research core" if you are CONFIDENT there is no real research/innovation core AND that company is a confirmed pure reseller/distributor/generic non-research service. Any genuine research core, or any uncertainty at all, must be KEPT (isRelevant = true) — never drop on a shaky or low-confidence read. Polish is not a reason to drop. Missing data is not disqualifying — score it medium and keep it.
Always write a one-line relevance_note: the evidence behind the score (and the reason if you did drop it).

CONTACT: extract the best-matching decision-maker if visible on the page (name, exact title). Do not fabricate a name or email. If an email appears verbatim on the page it is "verified"; if only inferred/guessed it must be null (never pattern-guess).`;

const CONTENT_LIMIT = 3000;

function build_prompt(url, title, snippet, country, content) {
  return `Analyse this webpage as a potential overseas SciRio target company.

URL: ${url}
Likely country (from search targeting): ${country}
Search Title: ${title}
Search Snippet: ${snippet}

SCRAPED CONTENT (first ${CONTENT_LIMIT} chars):
---
${content.substring(0, CONTENT_LIMIT)}
---

Return ONLY this exact JSON structure — no markdown, no explanation:

{
  "isRelevant": true or false,
  "company_name": "Legal / brand name",
  "website": "Primary domain (the URL's domain, normalised)",
  "industry_segment": "One segment from the §4 list, exact string match, or null",
  "sub_industry": "Optional finer label, e.g. 'NGS diagnostics', or null",
  "employee_count": "A number, a range like '11-50', or the literal string 'unknown'",
  "country": "Singapore | Malaysia | Indonesia | other (actual HQ country)",
  "contact_name": "Decision-maker name if found on page, else null",
  "contact_title": "Exact title if found, else null",
  "email": "Business email ONLY if it appears verbatim on the page — never invented/pattern-guessed — else null",
  "email_status": "verified | unverified | none",
  "relevance": "strong | medium | weak",
  "relevance_note": "One line: evidence for the score, and the reason if isRelevant is false",
  "source": "company website | news article | registry | other"
}

RULES:
- isRelevant = false if: not headquartered in Singapore/Malaysia/Indonesia, OR headquartered in Japan, OR is a "Healthcare Communication & Marketing Platforms" competitor (science-comm/med-comms/marketing agency), OR employee_count is clearly >= 250, OR no segment from the §4 list fits, OR (relevance would be "weak" AND you are confident there's no real research core).
- If genuinely uncertain about any of the above, do NOT set isRelevant = false — keep it and reflect the uncertainty in relevance ("medium") and relevance_note.
- email_status: "verified" only if the email appears explicitly on the page; if the page indicates a catch-all/accept-all inbox, use "unverified"; "none" if no email visible.`;
}

function extract_json(text) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch { return null; }
}

export async function analyze(url, content, searchResult) {
  const { title, snippet, country } = searchResult;
  const prompt = build_prompt(url, title, snippet, country, content);

  try {
    const res = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 1000,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: prompt }],
    });

    const raw = res.content[0]?.text || '';
    const lead = extract_json(raw);
    if (!lead) return null;

    // ── JS-side authoritative re-check of the §2 hard filters ──────────────
    // (the model is instructed to apply these, but we don't trust scoring alone for hard gates)
    if (!lead.isRelevant) return { ...lead, _dropped_reason: 'model_flagged_not_relevant' };

    if (!SEGMENTS.includes(lead.industry_segment)) {
      return { ...lead, isRelevant: false, _dropped_reason: 'no_segment_match' };
    }

    if (!['Singapore', 'Malaysia', 'Indonesia'].includes(lead.country)) {
      return { ...lead, isRelevant: false, _dropped_reason: `geo_excluded:${lead.country}` };
    }

    if (!is_segment_allowed_for_country(lead.industry_segment, lead.country)) {
      return { ...lead, isRelevant: false, _dropped_reason: 'segment_not_eligible_for_indonesia' };
    }

    const headcount = typeof lead.employee_count === 'number'
      ? lead.employee_count
      : parseInt(String(lead.employee_count).replace(/[^\d]/g, ''), 10);
    if (Number.isFinite(headcount) && headcount >= 250) {
      return { ...lead, isRelevant: false, _dropped_reason: 'employee_count>=250' };
    }
    if (!Number.isFinite(headcount)) lead.employee_count = 'unknown';

    // Persona derived deterministically from §6 keyword table, not the model's free text.
    lead.persona = map_persona(lead.contact_title);
    lead.website = lead.website || (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } })();
    lead.date_collected = new Date().toISOString().split('T')[0];

    return lead;
  } catch (err) {
    console.error(`    [analyze] Error for ${url}: ${err.message}`);
    return null;
  }
}
