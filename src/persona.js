// Shared persona-matching helpers — used by enrich.js and linkedin_snippet_search.js.
// Pulled out on its own so those two modules can both import it without a circular dependency.

export const PERSONAL_DOMAINS = ['gmail.', 'yahoo.', 'hotmail.', 'outlook.', 'rediffmail.', 'live.', 'aol.', 'icloud.', 'protonmail.'];

export function is_personal_email(email) {
  if (!email) return false;
  const lower = email.toLowerCase();
  return PERSONAL_DOMAINS.some(d => lower.includes(d));
}

// Ordered by SciRio persona priority
export const APOLLO_TITLES = [
  'Founder', 'Co-Founder', 'Founding',
  'CEO', 'Chief Executive Officer',
  'CSO', 'Chief Scientific Officer',
  'CMO', 'Chief Marketing Officer',
  'Marketing Director', 'Head of Marketing', 'VP Marketing', 'VP of Marketing',
  'Brand Manager', 'Brand Lead',
  'Business Development Director', 'Head of Business Development', 'VP Business Development',
  'Managing Director', 'Director',
  'Principal Investigator', 'Head of R&D', 'Senior Scientist',
];

export function persona_score(title) {
  const t = (title || '').toLowerCase();
  if (/\bfounder\b|co-founder|founding/.test(t)) return 100;
  if (/\bceo\b|chief executive/.test(t))         return 95;
  if (/\bcso\b|chief scientific/.test(t))        return 90;
  if (/marketing director|head of marketing/.test(t)) return 85;
  if (/\bcmo\b|chief marketing/.test(t))         return 80;
  if (/business development|head of bd/.test(t)) return 75;
  if (/brand manager|brand lead/.test(t))        return 70;
  if (/\bdirector\b/.test(t))                    return 55;
  return 10;
}

export function map_persona(title) {
  if (!title) return null;
  const t = title.toLowerCase();
  if (/\bfounder\b|co-founder|founding/.test(t))   return 'Founder/Co-founder';
  if (/\bceo\b|chief executive/.test(t))            return 'CEO';
  if (/\bcso\b|chief scientific/.test(t))           return 'CSO';
  if (/chief marketing|marketing officer/.test(t))  return 'CMO(Marketing)';
  if (/marketing director|head of marketing|vp.{0,5}marketing/.test(t)) return 'Marketing Director';
  if (/brand manager|brand lead/.test(t))           return 'Brand Manager';
  if (/business development|head of bd|vp.{0,5}bd/.test(t)) return 'BD Director';
  if (/principal investigator|head of r&d|senior scientist/.test(t)) return 'Scientist/PI';
  if (/director|dean|vice.chancellor/.test(t))      return 'Institution Head';
  return null;
}
