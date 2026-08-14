// Name/title discovery fallback for when Apollo/Prospeo/Hunter find no person
// at all. This reads Google's already-public search index of LinkedIn profile
// pages via Serper (the search API you already have a key for) — it never
// fetches, opens, or scrapes linkedin.com itself, so it doesn't touch the
// "no LinkedIn page scraping" line: it's the same web-search step the rest of
// the pipeline already uses, just aimed at a `site:linkedin.com/in` query.
// Only name + title + profile URL come back (whatever Google indexed in the
// snippet) — never an email; that's left to the pattern-guess + SMTP step.

import axios from 'axios';
import { APOLLO_TITLES, persona_score, map_persona } from './persona.js';

const SERPER_URL = 'https://google.serper.dev/search';

// Typical indexed title: "Jane Doe - Marketing Director - Acme Corp | LinkedIn"
function parse_result(result) {
  const title = result.title || '';
  const parts = title.split(' - ').map(s => s.trim()).filter(Boolean);
  if (parts.length < 2) return null;

  const name = parts[0];
  if (!name || /^\d/.test(name) || name.length > 60) return null;

  const roleSegment = parts.slice(1, -1).join(' - ') || parts[1];
  const role = roleSegment.replace(/\|.*$/, '').trim();

  return { name, title: role || null, url: result.link };
}

export async function linkedin_snippet_search(companyName, serperApiKey) {
  if (!serperApiKey || !companyName) return null;

  const titleFilter = APOLLO_TITLES.slice(0, 8).map(t => `"${t}"`).join(' OR ');
  const query = `site:linkedin.com/in "${companyName}" (${titleFilter})`;

  try {
    const res = await axios.post(SERPER_URL,
      { q: query, num: 10 },
      { headers: { 'X-API-KEY': serperApiKey, 'Content-Type': 'application/json' }, timeout: 10_000 },
    );
    const organic = res.data?.organic || [];
    const parsed = organic.map(parse_result).filter(Boolean);
    if (!parsed.length) return null;

    const best = [...parsed].sort((a, b) => persona_score(b.title) - persona_score(a.title))[0];
    const [firstName, ...rest] = best.name.split(' ');

    return {
      contactName:      best.name,
      contactTitle:     best.title,
      linkedinUrl:      best.url,
      persona:          map_persona(best.title),
      _personFirstName: firstName || null,
      _personLastName:  rest.join(' ') || null,
      _source:          'linkedin_search',
    };
  } catch {
    return null;
  }
}
