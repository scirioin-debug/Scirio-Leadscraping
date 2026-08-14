// Re-runs Prospeo contact search for Tier A/B leads missing a contact name
// Run: node src/enrich_contacts_only.js
import { readFileSync, writeFileSync } from 'fs';
import pLimit from 'p-limit';
import { config } from './config.js';
import axios from 'axios';

const PROSPEO_SEARCH_URL = 'https://api.prospeo.io/search-person';

function extract_domain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
}

const PERSONA_TITLES = ['founder','co-founder','ceo','chief executive','cso','chief scientific','cmo',
  'chief marketing','marketing director','head of marketing','vp marketing','brand manager',
  'business development','head of bd','managing director','director','principal investigator',
  'head of r&d','vp','vice president'];

function persona_score(title) {
  if (!title) return 0;
  const t = title.toLowerCase();
  for (let i = 0; i < PERSONA_TITLES.length; i++) {
    if (t.includes(PERSONA_TITLES[i])) return PERSONA_TITLES.length - i;
  }
  return 0;
}

async function prospeo_search(domain, apiKey) {
  const res = await axios.post(PROSPEO_SEARCH_URL, {
    page: 1,
    filters: { company: { websites: { include: [domain] } } },
  }, {
    headers: { 'X-KEY': apiKey, 'Content-Type': 'application/json' },
    timeout: 15_000,
  });
  const people = (res.data?.results || []).map(r => r.person).filter(p => p?.first_name);
  if (!people.length) return null;
  const best = [...people].sort((a, b) => persona_score(b.current_job_title) - persona_score(a.current_job_title))[0];
  const emailObj = best.email || {};
  const fullEmail = emailObj.revealed === true ? (emailObj.email || null) : null;
  return {
    contactName:  best.full_name || [best.first_name, best.last_name].filter(Boolean).join(' '),
    contactTitle: best.current_job_title || null,
    email:        fullEmail,
    emailStatus:  fullEmail && emailObj.status === 'VERIFIED' ? 'verified' : 'unverified',
    linkedinUrl:  best.linkedin_url || null,
  };
}

async function main() {
  if (!config.prospeoApiKey) { console.log('No PROSPEO_API_KEY set'); return; }

  const leads = JSON.parse(readFileSync('results/leads_final.json', 'utf8'));
  const targets = leads.filter(l => (l.tier === 'A' || l.tier === 'B') && !l.contactName && l.website);
  console.log(`Running Prospeo contact search for ${targets.length} leads missing contact names...\n`);

  const limit = pLimit(1);
  let found = 0;

  await Promise.all(targets.map(lead => limit(async () => {
    const domain = extract_domain(lead.website);
    if (!domain) return;
    try {
      const c = await prospeo_search(domain, config.prospeoApiKey);
      if (c && c.contactName) {
        found++;
        lead.contactName  = c.contactName;
        lead.contactTitle = c.contactTitle || lead.contactTitle;
        if (c.email) { lead.email = c.email; lead.emailStatus = c.emailStatus; }
        if (c.linkedinUrl && !lead.linkedinUrl) lead.linkedinUrl = c.linkedinUrl;
        console.log(`  ✓ ${lead.companyName} → ${c.contactName} (${c.contactTitle || '?'})`);
      } else {
        console.log(`  — ${lead.companyName} → no match`);
      }
    } catch(err) {
      const s = err.response?.status;
      const msg = err.response?.data?.error_toast || err.message?.substring(0, 60);
      console.log(`  ! ${lead.companyName} → ${s || 'ERR'}: ${msg}`);
    }
  })));

  writeFileSync('results/leads_final.json', JSON.stringify(leads, null, 2));

  const ab = leads.filter(l => l.tier === 'A' || l.tier === 'B');
  const withName = ab.filter(l => l.contactName).length;
  console.log(`\nContacts found this pass : ${found}`);
  console.log(`Total Tier A/B with name : ${withName} / ${ab.length}`);
  console.log('Saved → results/leads_final.json');
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
