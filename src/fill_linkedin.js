// Fill missing companyLinkedin via a live search — finds the public LinkedIn company
// page URL from search results (compliant: we never fetch/scrape linkedin.com itself).
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import axios from 'axios';
import pLimit from 'p-limit';
import { config } from './config.js';

async function find_linkedin(companyName) {
  try {
    const res = await axios.post(
      'https://google.serper.dev/search',
      { q: `"${companyName}" site:linkedin.com/company`, num: 5, gl: 'in', hl: 'en' },
      { headers: { 'X-API-KEY': config.serperApiKey, 'Content-Type': 'application/json' } },
    );
    const organic = res.data.organic || [];
    const hit = organic.find(r => /linkedin\.com\/company\//.test(r.link));
    return hit ? hit.link.split('?')[0] : null;
  } catch { return null; }
}

const CSV_HEADERS = ['company_name', 'website', 'linkedin', 'industry_area', 'segment', 'business_scale', 'company_type'];
function csv_field(v) {
  const s = String(v ?? '');
  return (s.includes(',') || s.includes('"') || s.includes('\n')) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function main() {
  const inFile = process.argv[2] || join('results', 'leads_lean_final.json');
  const leads = JSON.parse(readFileSync(inFile, 'utf8'));

  const limit = pLimit(3);
  let filled = 0;
  await Promise.all(leads.map(lead => limit(async () => {
    if (lead.companyLinkedin && lead.companyLinkedin.trim()) return;
    const found = await find_linkedin(lead.companyName);
    if (found) { lead.companyLinkedin = found; filled++; }
  })));

  writeFileSync(join('results', 'leads_lean_final.json'), JSON.stringify(leads, null, 2));

  const sorted = [...leads].sort((a, b) => {
    const p = (a.businessScale === 'SME' ? 0 : 1) - (b.businessScale === 'SME' ? 0 : 1);
    return p !== 0 ? p : (a.companyName || '').localeCompare(b.companyName || '');
  });
  const rows = [
    CSV_HEADERS.join(','),
    ...sorted.map(l => [
      l.companyName, l.website, l.companyLinkedin || '', l.industryArea, l.campaignTrack, l.businessScale, l.companyType,
    ].map(csv_field).join(',')),
  ];
  writeFileSync('scirio-leads-new-lean.csv', rows.join('\r\n'), 'utf8');

  const with_li = leads.filter(l => l.companyLinkedin && l.companyLinkedin.trim()).length;
  console.log(`Filled ${filled} missing LinkedIn URLs via search.`);
  console.log(`Now ${with_li}/${leads.length} companies have a LinkedIn URL.`);
}

main().catch(err => { console.error('Fatal error:', err); process.exit(1); });
