// Company LinkedIn page lookup — reads Google's public index of LinkedIn
// company pages via Serper (site:linkedin.com/company), never fetches
// linkedin.com directly. Per the Dubai spec: company page only
// (linkedin.com/company/...), never a personal profile, blank if not
// confirmed — never construct a linkedin.com/company/[name] guess.
import axios from 'axios';

const SERPER_URL = 'https://google.serper.dev/search';

export async function find_company_linkedin(companyName, serperApiKey) {
  if (!serperApiKey || !companyName) return null;

  const query = `site:linkedin.com/company "${companyName}"`;

  try {
    const res = await axios.post(SERPER_URL,
      { q: query, num: 5 },
      { headers: { 'X-API-KEY': serperApiKey, 'Content-Type': 'application/json' }, timeout: 10_000 },
    );
    const organic = res.data?.organic || [];
    const hit = organic.find(r => /linkedin\.com\/company\//.test(r.link || ''));
    return hit ? hit.link : null;
  } catch {
    return null;
  }
}
