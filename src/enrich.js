import axios from 'axios';
import { APOLLO_TITLES, persona_score, map_persona, is_personal_email } from './persona.js';
import { verify_email } from './verify_email.js';
import { generate_candidates, infer_pattern } from './guess_email.js';
import { linkedin_snippet_search } from './linkedin_snippet_search.js';

const APOLLO_PEOPLE_URL  = 'https://api.apollo.io/v1/mixed_people/search';
const HUNTER_DOMAIN_URL  = 'https://api.hunter.io/v2/domain-search';
const HUNTER_FINDER_URL  = 'https://api.hunter.io/v2/email-finder';
const HUNTER_VERIFY_URL  = 'https://api.hunter.io/v2/email-verifier';
const SNOV_TOKEN_URL     = 'https://api.snov.io/v1/oauth/access_token';
const SNOV_DOMAIN_URL    = 'https://api.snov.io/v2/domain-emails-with-info';
const PROSPEO_SEARCH_URL = 'https://api.prospeo.io/search-person';
const PDL_COMPANY_URL    = 'https://api.peopledatalabs.com/v5/company/enrich';

function employees_to_band(n) {
  if (!n)    return null;
  if (n <= 10)  return '1-10';
  if (n <= 50)  return '11-50';
  if (n <= 200) return '51-200';
  if (n <= 500) return '201-500';
  return '500+';
}

// ── Apollo: find best-matching decision-maker + extract org-level data ─────────
async function apollo_search(domain, apiKey) {
  const res = await axios.post(
    APOLLO_PEOPLE_URL,
    { page: 1, per_page: 5, organization_domains: [domain], person_titles: APOLLO_TITLES },
    { headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey }, timeout: 15_000 },
  );
  const people = res.data?.people;
  if (!people?.length) return null;

  // Rank by persona priority, then by having a verified email
  const best = [...people].sort((a, b) => {
    const email_score = p => p.email_status === 'verified' ? 10 : p.email ? 5 : 0;
    return (persona_score(b.title) + email_score(b)) - (persona_score(a.title) + email_score(a));
  })[0];

  // Extract company-level data from the person's organization object (free — same API call)
  const org = best.organization || {};
  best._org = {
    city:          org.city                       || null,
    companySize:   employees_to_band(org.estimated_num_employees),
    companyLinkedin: org.linkedin_url             || null,
    phone:         org.primary_phone?.number      || null,
  };

  return best;
}

// ── Hunter: find email for a named person at a domain ─────────────────────────
async function hunter_find_email(firstName, lastName, domain, apiKey) {
  const res = await axios.get(HUNTER_FINDER_URL, {
    params: { first_name: firstName, last_name: lastName, domain, api_key: apiKey },
    timeout: 10_000,
  });
  const data = res.data?.data;
  if (!data?.email) return null;
  return {
    email: data.email,
    emailStatus: data.score >= 80 ? 'verified' : 'unverified',
  };
}

// ── Hunter: verify a known email ──────────────────────────────────────────────
async function hunter_verify_email(email, apiKey) {
  const res = await axios.get(HUNTER_VERIFY_URL, {
    params: { email, api_key: apiKey },
    timeout: 10_000,
  });
  const status = res.data?.data?.status;
  if (status === 'valid')       return 'verified';
  if (status === 'accept_all')  return 'unverified'; // server accepts all — likely valid but unconfirmed
  return 'none';
}

// ── Hunter: domain search — fallback when Apollo finds nothing ────────────────
async function hunter_domain_search(domain, apiKey) {
  const res = await axios.get(HUNTER_DOMAIN_URL, {
    params: { domain, api_key: apiKey, limit: 10, type: 'personal' },
    timeout: 10_000,
  });
  const emails = (res.data?.data?.emails || []).filter(e => e.first_name && !is_personal_email(e.value));
  if (!emails.length) return null;

  const best = [...emails].sort(
    (a, b) => persona_score(b.position) - persona_score(a.position),
  )[0];

  return {
    contactName:  `${best.first_name} ${best.last_name}`.trim(),
    contactTitle: best.position   || null,
    email:        best.value      || null,
    emailStatus:  best.verification?.status === 'valid' ? 'verified' : 'unverified',
    linkedinUrl:  best.linkedin   || null,
    persona:      map_persona(best.position),
    _source:      'hunter_domain',
  };
}

// ── Snov.io: domain search ─────────────────────────────────────────────────────
async function snov_get_token(clientId, clientSecret) {
  const res = await axios.post(SNOV_TOKEN_URL, {
    grant_type: 'client_credentials',
    client_id: clientId,
    client_secret: clientSecret,
  }, { timeout: 10_000 });
  return res.data?.access_token || null;
}

async function snov_domain_search(domain, clientId, clientSecret) {
  const token = await snov_get_token(clientId, clientSecret);
  if (!token) return null;

  const res = await axios.post(SNOV_DOMAIN_URL,
    { domain, type: 'personal', limit: 10 },
    { headers: { Authorization: `Bearer ${token}` }, timeout: 15_000 },
  );

  const contacts = (res.data?.data || []).filter(c => c.firstName && !is_personal_email(c.email));
  if (!contacts.length) return null;

  const best = [...contacts].sort(
    (a, b) => persona_score(b.position) - persona_score(a.position),
  )[0];

  return {
    contactName:  [best.firstName, best.lastName].filter(Boolean).join(' ') || null,
    contactTitle: best.position  || null,
    email:        best.email     || null,
    emailStatus:  best.emailStatus === 'valid' ? 'verified' : 'unverified',
    linkedinUrl:  best.linkedinUrl || null,
    persona:      map_persona(best.position),
    _source:      'snov',
  };
}

// ── Prospeo: search-person by company domain (new API — results[].person) ──────
async function prospeo_domain_search(domain, apiKey) {
  const res = await axios.post(PROSPEO_SEARCH_URL, {
    page: 1,
    filters: { company: { websites: { include: [domain] } } },
  }, {
    headers: { 'X-KEY': apiKey, 'Content-Type': 'application/json' },
    timeout: 15_000,
  });

  // Response: { results: [{ person: {...}, company: {...} }] }
  const people = (res.data?.results || [])
    .map(r => r.person)
    .filter(p => p?.first_name);
  if (!people.length) return null;

  // Pick best decision-maker by persona score
  const best = [...people].sort(
    (a, b) => persona_score(b.current_job_title) - persona_score(a.current_job_title),
  )[0];

  // Email is partially masked (revealed: false) — capture domain-confirmed status
  const emailObj = best.email || {};
  const rawEmail = emailObj.email || '';
  // Only use if email is not masked (revealed:true) or if format is inferrable
  const fullEmail = emailObj.revealed === true ? rawEmail : null;

  return {
    contactName:  best.full_name || [best.first_name, best.last_name].filter(Boolean).join(' ') || null,
    contactTitle: best.current_job_title || null,
    email:        !is_personal_email(fullEmail) ? fullEmail : null,
    emailStatus:  fullEmail && emailObj.status === 'VERIFIED' ? 'verified' : 'unverified',
    linkedinUrl:  best.linkedin_url || null,
    persona:      map_persona(best.current_job_title),
    _source:      'prospeo',
  };
}

// ── People Data Labs: company enrichment ───────────────────────────────────────
async function pdl_company_enrich(domain, apiKey) {
  const res = await axios.get(PDL_COMPANY_URL, {
    params: { website: domain },
    headers: { 'X-Api-Key': apiKey },
    timeout: 10_000,
  });
  const d = res.data;
  if (!d || res.status !== 200) return null;
  return {
    _pdlCity:            d.location?.locality || d.location_locality || null,
    _pdlCompanySize:     employees_to_band(d.employee_count),
    _pdlCompanyLinkedin: d.linkedin_url || null,
    _pdlPhone:           Array.isArray(d.phone_numbers) ? d.phone_numbers[0]
                       : (d.phone_numbers || null),
    _pdlDescription:     d.summary || null,
  };
}

// ── Main waterfall ─────────────────────────────────────────────────────────────
// Step 1: Apollo  — title-aware person finder (best persona match) + org data
// Step 2: Hunter finder  — fill email if Apollo has person but no email
// Step 3: Snov.io — domain search if no email yet (good India coverage)
// Step 4: Prospeo — LinkedIn-based domain search (second fallback)
// Step 5: Hunter domain — last-resort email discovery
// Step 6: Hunter verifier — verify the best email found
// Step 7: PDL — company enrichment (city, size, description)
export async function enrich_contact(domain, keys, companyName) {
  const { apolloApiKey, hunterApiKey, snovClientId, snovClientSecret, prospeoApiKey, pdlApiKey, serperApiKey } = keys;
  let result = null;

  // ── Step 1: Apollo ────────────────────────────────────────────────────────
  if (apolloApiKey) {
    try {
      const person = await apollo_search(domain, apolloApiKey);
      if (person) {
        result = {
          contactName:     person.name              || null,
          contactTitle:    person.title             || null,
          email:           (!is_personal_email(person.email) ? person.email : null) || null,
          emailStatus:     person.email_status === 'verified' ? 'verified'
                         : person.email            ? 'unverified'
                         : 'none',
          linkedinUrl:     person.linkedin_url      || null,
          persona:         map_persona(person.title),
          _apolloCity:         person._org?.city            || null,
          _apolloCompanySize:  person._org?.companySize     || null,
          _apolloCompanyLinkedin: person._org?.companyLinkedin || null,
          _apolloPhone:        person._org?.phone           || null,
          _personFound:    true,
          _personFirstName: person.name?.split(' ')[0] || null,
          _personLastName:  person.name?.split(' ').slice(1).join(' ') || null,
          _source:         'apollo',
        };
      }
    } catch (err) {
      const s = err.response?.status;
      if (s === 429) console.warn(`  [apollo] Rate limit — ${domain}`);
      else if (s === 401) console.warn(`  [apollo] Invalid API key`);
    }
  }

  // ── Step 2: Hunter finder — person known but no email ─────────────────────
  if (hunterApiKey && result?._personFound && !result.email) {
    try {
      const found = await hunter_find_email(result._personFirstName, result._personLastName, domain, hunterApiKey);
      if (found) { result.email = found.email; result.emailStatus = found.emailStatus; }
    } catch { /* skip */ }
  }

  // ── Step 3: Snov.io — no email yet ────────────────────────────────────────
  if (snovClientId && snovClientSecret && !result?.email) {
    try {
      const snov = await snov_domain_search(domain, snovClientId, snovClientSecret);
      if (snov) result = result ? { ...result, ...snov } : snov;
    } catch { /* skip */ }
  }

  // ── Step 4: Prospeo — still no email ──────────────────────────────────────
  if (prospeoApiKey && !result?.email) {
    try {
      const prospeo = await prospeo_domain_search(domain, prospeoApiKey);
      if (prospeo) result = result ? { ...result, ...prospeo } : prospeo;
    } catch { /* skip */ }
  }

  // ── Step 5: Hunter domain search — last-resort email discovery ────────────
  if (hunterApiKey && !result?.email) {
    try {
      const hd = await hunter_domain_search(domain, hunterApiKey);
      if (hd) result = result ? { ...result, ...hd } : hd;
    } catch (err) {
      if (err.response?.status === 429) console.warn(`  [hunter] Rate limit — ${domain}`);
      else if (err.response?.status === 401) console.warn(`  [hunter] Invalid API key`);
    }
  }

  // ── Step 6: Verify best email (Hunter) ────────────────────────────────────
  if (hunterApiKey && result?.email && result.emailStatus !== 'verified') {
    try {
      result.emailStatus = await hunter_verify_email(result.email, hunterApiKey) || result.emailStatus;
    } catch { /* keep existing status */ }
  }

  // ── Step 6b: Free SMTP verification — no key required, covers whatever
  // Hunter didn't (missing key, or came back inconclusive) ───────────────────
  if (result?.email && result.emailStatus !== 'verified') {
    try {
      const verdict = await verify_email(result.email);
      if (verdict.status === 'verified')      result.emailStatus = 'verified';
      else if (verdict.status === 'invalid')  { result.email = null; result.emailStatus = 'none'; }
      // 'unverified' (catch-all / inconclusive) — leave as-is, stay honest
    } catch { /* keep existing status */ }
  }

  // ── Step 7: PDL company enrichment ────────────────────────────────────────
  if (pdlApiKey) {
    try {
      const org = await pdl_company_enrich(domain, pdlApiKey);
      if (org) result = { ...(result || {}), ...org };
    } catch { /* skip */ }
  }

  // ── Step 8: LinkedIn-via-Google-index search — last-resort name discovery.
  // Only runs when nothing above found a person at all. Reads Google's public
  // snippet index through Serper, never fetches linkedin.com itself. ────────
  if (serperApiKey && !result?.contactName) {
    try {
      const found = await linkedin_snippet_search(companyName, serperApiKey);
      if (found) result = result ? { ...result, ...found } : found;
    } catch { /* skip */ }
  }

  // ── Step 9: Pattern-guess + free SMTP verification — last resort for email.
  // Runs whenever we have a name but no confirmed-verified email yet. Tries
  // the company's already-known pattern first (if any email was found above),
  // then the handful of most common patterns, confirming each via SMTP before
  // accepting it — never writes a guess without at least attempting to verify it. ─
  if (result?.contactName && result.emailStatus !== 'verified') {
    const [fn, ...rest] = result.contactName.split(' ');
    const firstName = result._personFirstName || fn;
    const lastName  = result._personLastName  || rest.join(' ');

    if (firstName && lastName) {
      const knownPattern = result.email ? infer_pattern(result.email, firstName, lastName) : null;
      const candidates = generate_candidates(firstName, lastName, domain, knownPattern);
      const tryList = result.email && !candidates.includes(result.email)
        ? [result.email, ...candidates] : candidates;

      for (const candidate of tryList.slice(0, 4)) { // bounded — polite probing, not a brute force
        try {
          const verdict = await verify_email(candidate);
          if (verdict.status === 'verified') {
            result.email = candidate; result.emailStatus = 'verified';
            if (!result._source) result._source = 'pattern+smtp';
            break;
          }
          if (verdict.status === 'unverified' && !result.email) {
            result.email = candidate; result.emailStatus = 'unverified'; // best guess, not confirmed — never claimed verified
            if (!result._source) result._source = 'pattern+smtp';
          }
        } catch { /* try next candidate */ }
      }
    }
  }

  return result;
}
