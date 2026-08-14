import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

function extract_domain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
}
function normalize_name(name) {
  return (name || '').toLowerCase()
    .replace(/pvt\.?\s*ltd\.?|private\s+limited|limited|llp|inc\.?/gi, '')
    .replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

const wave1 = JSON.parse(readFileSync(join('results', 'wave1_leads_lean_final_backup.json'), 'utf8'));
const wave2 = JSON.parse(readFileSync(join('results', 'leads_lean_final.json'), 'utf8'));

const byKey = new Map();
for (const lead of [...wave1, ...wave2]) {
  const key = extract_domain(lead.website) || normalize_name(lead.companyName);
  const nameKey = normalize_name(lead.companyName);
  const existingByDomain = byKey.get(key);
  const existingByName = [...byKey.values()].find(l => normalize_name(l.companyName) === nameKey);
  if (!existingByDomain && !existingByName) byKey.set(key, lead);
}

const combined = [...byKey.values()];
writeFileSync(join('results', 'leads_lean_combined_raw.json'), JSON.stringify(combined, null, 2));
console.log(`Merged: wave1=${wave1.length} + wave2=${wave2.length} -> ${combined.length} unique companies (before final website QA)`);
