// Standalone enrichment runner — enriches existing leads_final.json in-place
// Run: node src/enrich_run.js
import { readFileSync, writeFileSync } from 'fs';
import pLimit from 'p-limit';
import { config } from './config.js';
import { enrich_contact } from './enrich.js';

function extract_domain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
}

function csv_field(val) {
  const s = String(val ?? '');
  return (s.includes(',') || s.includes('"') || s.includes('\n'))
    ? `"${s.replace(/"/g, '""')}"` : s;
}

const CSV_HEADERS = [
  'lead_id','date_added','company_name','website','country','city',
  'company_size','industry_area','company_type','campaign_track',
  'company_description','company_linkedin',
  'contact_name','contact_title','persona','email','email_status',
  'linkedin_url','phone',
  'research_signals','comms_gap_signals','timing_signals','data_freshness',
  'personalization_hook','source','status',
];

function lead_to_row(l) {
  return [
    l.lead_id,l.dateAdded,l.companyName,l.website,
    l.country,l.city,l.companySize,l.industryArea,
    l.companyType,l.campaignTrack,
    l.companyDescription,l.companyLinkedin,
    l.contactName,l.contactTitle,l.persona,
    l.email,l.emailStatus,l.linkedinUrl,l.phone,
    l.researchSignals,l.commsGapSignals,l.timingSignals,l.dataFreshness,
    l.personalizationHook,l.source,l.status,
  ].map(csv_field);
}

async function main() {
  // No fit scoring in this pipeline — every lead gets enriched, no tier gate.
  const leads = JSON.parse(readFileSync('results/leads_final.json', 'utf8'));
  const enrich_keys = {
    apolloApiKey:    config.apolloApiKey,
    prospeoApiKey:   config.prospeoApiKey,
    pdlApiKey:       config.pdlApiKey,
    hunterApiKey:    config.hunterApiKey,
    snovClientId:    config.snovClientId,
    snovClientSecret:config.snovClientSecret,
    serperApiKey:    config.serperApiKey,
  };

  console.log(`Enriching ${leads.length} leads...\n`);
  const limit = pLimit(1);
  let done = 0, enriched = 0;

  await Promise.all(leads.map(lead => limit(async () => {
    const domain = extract_domain(lead.website);
    if (!domain) { done++; return; }

    try {
      const contact = await enrich_contact(domain, enrich_keys, lead.companyName);
      if (contact) {
        enriched++;
        if (contact.contactName)  lead.contactName  = contact.contactName;
        if (contact.contactTitle) lead.contactTitle = contact.contactTitle;
        if (contact.email)        { lead.email = contact.email; lead.emailStatus = contact.emailStatus; }
        if (contact.linkedinUrl)  lead.linkedinUrl  = contact.linkedinUrl;
        if (contact.persona)      lead.persona      = contact.persona;
        if (contact.phone)        lead.phone        = contact.phone;
        if (contact._apolloCity              && !lead.city)                     lead.city            = contact._apolloCity;
        if (contact._apolloCompanySize       && lead.companySize==='unknown')   lead.companySize     = contact._apolloCompanySize;
        if (contact._apolloCompanyLinkedin   && !lead.companyLinkedin)          lead.companyLinkedin = contact._apolloCompanyLinkedin;
        if (contact._pdlCity                 && !lead.city)                     lead.city            = contact._pdlCity;
        if (contact._pdlCompanySize          && lead.companySize==='unknown')   lead.companySize     = contact._pdlCompanySize;
        if (contact._pdlCompanyLinkedin      && !lead.companyLinkedin)          lead.companyLinkedin = contact._pdlCompanyLinkedin;
        if (contact._pdlDescription          && !lead.companyDescription)       lead.companyDescription = contact._pdlDescription;
        const email_tag = lead.emailStatus === 'verified' ? '✓' : lead.email ? '~' : '—';
        console.log(`  [${++done}/${leads.length}] ${lead.companyName} → ${lead.contactName||'?'} (${lead.contactTitle||'?'}) ${email_tag} [${contact._source}]`);
      } else {
        console.log(`  [${++done}/${leads.length}] ${lead.companyName} → no match`);
      }
    } catch(err) {
      console.log(`  [${++done}/${leads.length}] ${lead.companyName} → ERROR: ${err.message?.substring(0,60)}`);
    }
  })));

  writeFileSync('results/leads_final.json', JSON.stringify(leads, null, 2));

  // Regenerate CSV
  const rows = [CSV_HEADERS.join(','), ...leads.map(l => lead_to_row(l).join(','))];
  writeFileSync('scirio-leads.csv', rows.join('\r\n'), 'utf8');

  const withName  = leads.filter(l => l.contactName).length;
  const withEmail = leads.filter(l => l.email).length;
  const withLinkedIn = leads.filter(l => l.linkedinUrl).length;

  console.log(`\n${'='.repeat(50)}`);
  console.log(`ENRICHMENT COMPLETE`);
  console.log(`Enriched            : ${enriched} / ${leads.length}`);
  console.log(`Contact names filled : ${withName} / ${leads.length} total leads`);
  console.log(`Emails filled        : ${withEmail} / ${leads.length}`);
  console.log(`LinkedIn URLs        : ${withLinkedIn} / ${leads.length}`);
  console.log(`CSV saved → scirio-leads.csv`);
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
