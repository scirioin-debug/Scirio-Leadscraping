import { existsSync, readFileSync, writeFileSync } from 'fs';

// Consumer email domains — never valid B2B contacts; strip if found
const PERSONAL_DOMAINS = new Set([
  'gmail.com', 'yahoo.com', 'yahoo.in', 'hotmail.com', 'outlook.com',
  'rediffmail.com', 'ymail.com', 'icloud.com', 'protonmail.com',
  'live.com', 'msn.com', 'aol.com', 'mail.com',
]);

// Agency/competitor signals — drop leads whose name or domain matches
const COMPETITOR_SIGNALS = [
  'med-comm', 'medcomm', 'medical communications agency',
  'science communication agency', 'healthcare communications agency',
  'pharma marketing agency', 'biotech marketing agency',
  'content marketing agency', 'scicomm agency',
];

const SUPPRESSION_FILE = 'suppression.csv';

export function load_suppression_list() {
  const domains = new Set();
  const emails  = new Set();

  if (!existsSync(SUPPRESSION_FILE)) {
    // Create an empty suppression file on first run for auditability
    writeFileSync(SUPPRESSION_FILE, [
      '# SciRio Suppression List — opt-outs and existing clients',
      '# Format: domain.com  OR  contact@company.com  (one per line)',
      '# Lines starting with # are ignored.',
      '# Update this file whenever a company opts out or becomes a client.',
      '#',
      '# ── Existing clients (add domain when onboarded) ─────────────────────',
      '#',
      '# ── Opted-out contacts ────────────────────────────────────────────────',
      '#',
      '# ── Direct competitors ────────────────────────────────────────────────',
      '',
    ].join('\n'), 'utf8');
    console.log('[Compliance] Created suppression.csv — add client domains and opt-outs here.\n');
    return { domains, emails };
  }

  for (const line of readFileSync(SUPPRESSION_FILE, 'utf8').split('\n')) {
    const entry = line.trim().toLowerCase();
    if (!entry || entry.startsWith('#')) continue;
    if (entry.includes('@')) emails.add(entry);
    else domains.add(entry.replace(/^www\./, ''));
  }

  return { domains, emails };
}

function get_domain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
}

export function build_compliance_filter({ domains, emails }) {
  return function apply(lead) {
    const domain      = get_domain(lead.website);
    const nameAndSite = `${lead.companyName || ''} ${lead.website || ''}`.toLowerCase();

    // 1. Suppression list — opted-out companies and existing clients
    if (domain && domains.has(domain)) return null;
    if (lead.email && emails.has((lead.email || '').toLowerCase())) return null;

    // 2. Personal/consumer emails — strip but keep the lead (company is still valid)
    if (lead.email) {
      const emailDomain = (lead.email.split('@')[1] || '').toLowerCase();
      if (PERSONAL_DOMAINS.has(emailDomain)) {
        lead = { ...lead, email: null, emailStatus: 'none' };
      }
    }

    // 3. Competitors and agencies — drop entirely
    if (COMPETITOR_SIGNALS.some(kw => nameAndSite.includes(kw))) return null;

    return lead;
  };
}
