import axios from 'axios';

const JINA_BASE = 'https://r.jina.ai/';
const TIMEOUT_MS = 30_000;
const MIN_CONTENT_LEN = 200;

const USER_AGENT = 'SciRio-LeadResearch/1.0 (non-commercial research; contact: suchithachampak@gmail.com)';

// Paths most likely to contain team/leadership names
const TEAM_PATHS = ['/about', '/about-us', '/team', '/leadership', '/our-team'];

async function fetch_jina(url) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await axios.get(`${JINA_BASE}${url}`, {
        timeout: TIMEOUT_MS,
        headers: { Accept: 'text/plain', 'X-No-Cache': 'true', 'X-User-Agent': USER_AGENT },
      });
      const text = (res.data || '').toString().trim();
      return text.length >= MIN_CONTENT_LEN ? text : null;
    } catch {
      if (attempt < 2) await new Promise(r => setTimeout(r, 3000));
    }
  }
  return null;
}

export async function scrape(url) {
  return fetch_jina(url);
}

// Scrape homepage + first reachable team/about subpage and combine them.
// This gives Claude contact names that only appear on team pages, not homepages.
export async function scrape_with_team(url) {
  const homepage = await fetch_jina(url);
  if (!homepage) return null;

  let origin;
  try { origin = new URL(url).origin; } catch { return homepage; }

  for (const path of TEAM_PATHS) {
    const subUrl = `${origin}${path}`;
    if (subUrl === url) continue;
    const sub = await fetch_jina(subUrl);
    if (sub && sub.length > 400) {
      return homepage.substring(0, 2000)
        + '\n\n[ABOUT/TEAM PAGE]\n\n'
        + sub.substring(0, 1500);
    }
  }

  return homepage;
}
