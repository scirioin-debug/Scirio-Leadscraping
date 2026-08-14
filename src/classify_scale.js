// Cheap second pass: classify each already-found company as SME or Enterprise.
// No re-scraping — uses only company name/type/industry already on file, so this
// is a handful of tiny Haiku calls, not a new scrape run.
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import pLimit from 'p-limit';
import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';

const client = new Anthropic({ apiKey: config.anthropicApiKey });

const SYSTEM_PROMPT = `You classify Indian bioscience/biotech companies as SME or Enterprise for a B2B sales team.

SME = independent, founder-led, boutique, or regional-scale operation — typically a startup, a small specialist CRO/CDMO/service provider, or a single-site company. Most Indian biotech startups and small CROs/CDMOs are SME.
Enterprise = a large, well-established, often multinational or publicly listed corporation with broad market presence — e.g. a major pharma company, a big-name multinational CDMO/CRO/testing group, or a company you recognize as a large industry player.

If you don't recognize the company and there's no strong signal either way, default to SME — most companies in this space are small.`;

function build_prompt(lead) {
  return `Company: ${lead.companyName}
Type on file: ${lead.companyType}
Industry: ${lead.industryArea}
Employee-count band (if known): ${lead.companySize || 'unknown'}

Classify as SME or Enterprise. Reply with ONLY the single word "SME" or "Enterprise".`;
}

async function classify_one(lead) {
  try {
    const res = await client.messages.create({
      model: 'claude-haiku-4-5',
      max_tokens: 10,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: build_prompt(lead) }],
    });
    const text = (res.content[0]?.text || '').trim().toLowerCase();
    return text.includes('enterprise') ? 'Enterprise' : 'SME';
  } catch {
    return 'SME'; // fail open toward the priority segment rather than dropping the lead
  }
}

async function main() {
  const inFile = process.argv[2] || join('results', 'leads_lean_all.json');
  const leads = JSON.parse(readFileSync(inFile, 'utf8'));

  console.log(`Classifying ${leads.length} companies as SME / Enterprise...\n`);
  const limit = pLimit(config.concurrency);
  let done = 0;

  await Promise.all(leads.map(lead =>
    limit(async () => {
      lead.businessScale = await classify_one(lead);
      done++;
      if (done % 10 === 0) process.stdout.write(`  ${done}/${leads.length}\n`);
    }),
  ));

  writeFileSync(join('results', 'leads_lean_scaled.json'), JSON.stringify(leads, null, 2));

  const sme = leads.filter(l => l.businessScale === 'SME').length;
  const ent = leads.filter(l => l.businessScale === 'Enterprise').length;
  console.log(`\nSME: ${sme} | Enterprise: ${ent} | Total: ${leads.length}`);

  const CSV_HEADERS = ['company_name', 'website', 'linkedin', 'industry_area', 'segment', 'business_scale', 'company_type'];
  function csv_field(v) {
    const s = String(v ?? '');
    return (s.includes(',') || s.includes('"') || s.includes('\n')) ? `"${s.replace(/"/g, '""')}"` : s;
  }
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
  console.log(`CSV saved -> scirio-leads-new-lean.csv (${sorted.length} companies, SME sorted first)`);
}

main().catch(err => { console.error('Fatal error:', err); process.exit(1); });
