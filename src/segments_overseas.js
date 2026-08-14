// §4 — Target Industry Segments (Overseas Scraping Agent spec).
// Map each scraped company to exactly one of these.
export const SEGMENTS = [
  'Biopharma, Vaccines & Advanced Therapeutics',
  'Rare Diseases & Orphan Drug Developers',
  'Pharma Distribution & Logistics',
  'Diagnostics & Genomics',
  'Medical Devices & MedTech Solutions',
  'Regenerative Medicine & 3D Bioprinting Startups',
  'AI, Data Science & Predictive Analytics in Healthcare',
  'Telemedicine & Remote Care Ecosystem',
  'Patient Communities & Support Platforms',
  'Enabling Platforms, CROs & B2B Services (incl. CDMOs, suppliers)',
  'Environmental & Sustainability Biotech',
  'Agricultural, Industrial & Environmental Biotech',
  'Health Infrastructure & Facility Management',
  'Tier 2 & Tier 3 City Healthcare Providers & Hospitals',
  'Medical Tourism Facilitators',
  'Workplace Health & Occupational Safety Solutions',
  'Traditional & Integrative Medicine Startups',
  'Nutrition, Wellness & Lifestyle',
  'Academic & Research Orgs',
  'Healthcare NGOs & Foundations',
  'Healthcare Policy, Advocacy & Think Tanks',
  'Healthcare Education & Training Providers',
  'Specialized Healthcare Finance & Micro-Insurance Providers',
];

// §2.4 — never scrape as targets; competitors.
export const EXCLUDED_SEGMENT = 'Healthcare Communication & Marketing Platforms';

// §2.3 — Indonesia is scraped ONLY for these segments.
export const INDONESIA_ELIGIBLE_SEGMENTS = [
  'AI, Data Science & Predictive Analytics in Healthcare',
  'Telemedicine & Remote Care Ecosystem',
  'Patient Communities & Support Platforms',
  'Environmental & Sustainability Biotech',
  'Agricultural, Industrial & Environmental Biotech',
];

// §2.3 — geography tiers for this run. Japan is on hold (excluded entirely).
export const GEO = {
  primary: ['Singapore', 'Malaysia'],   // all segments
  secondary: ['Indonesia'],             // INDONESIA_ELIGIBLE_SEGMENTS only
  hold: ['Japan'],
};

export function is_segment_allowed_for_country(segment, country) {
  if (GEO.primary.includes(country)) return SEGMENTS.includes(segment);
  if (GEO.secondary.includes(country)) return INDONESIA_ELIGIBLE_SEGMENTS.includes(segment);
  return false; // Japan or anything else — hold
}

// §6 — Target Personas (contacts to scrape).
// VC (6) and Science-Park Chairperson (7) are ecosystem/referral contacts scraped
// by firm type, not by company — out of scope for this company-scrape run.
// Marketing-Agency contact (10) sits inside the excluded competitor segment —
// only scraped if a run brief explicitly asks; this run's brief does not.
export const PERSONAS = [
  { name: 'Founder / Co-founder', keywords: /\bfounder\b|co-founder|founding|promoter/i },
  { name: 'C-suite',              keywords: /\bceo\b|chief executive|\bcso\b|chief scientific officer|\bcmo\b|chief medical officer|chief marketing officer/i },
  { name: 'Marketing Director',   keywords: /marketing director|head of marketing|vp marketing|vp of marketing/i },
  { name: 'Brand Manager',        keywords: /brand manager|group brand manager|brand lead/i },
  { name: 'BD Director',          keywords: /business development director|head of business development|head of bd|vp business development|\bpartnerships\b/i },
  { name: 'Scientist',            keywords: /\bscientist\b|principal investigator|senior scientist|head of r&d/i },
  { name: 'Institution Head',     keywords: /\bdean\b|vice.chancellor|head of institute|\bdirector\b|\bprincipal\b/i },
];

export function map_persona(title) {
  if (!title) return null;
  // Order matters: check the more specific personas before the catch-all "Director" pattern.
  const ordered = ['Founder / Co-founder', 'C-suite', 'Marketing Director', 'Brand Manager', 'BD Director', 'Scientist', 'Institution Head'];
  for (const name of ordered) {
    const persona = PERSONAS.find(p => p.name === name);
    if (persona.keywords.test(title)) return name;
  }
  return null;
}
