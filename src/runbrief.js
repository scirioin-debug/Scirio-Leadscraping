import { existsSync, readFileSync } from 'fs';

const ALL_TRACKS = ['T1','T2','T3','T4','T5','T6','T7','T8'];

// Rough cost per analyze() call (claude-sonnet-4-6, ~1.1k input + ~600 output
// tokens, system prompt cached after the first call): ~$0.015. This is the
// dominant per-run dollar cost — Serper search cost is negligible, and
// Apollo/Hunter/Snov/Prospeo/PDL run against their own separate monthly
// quotas, not this budget.
const EST_COST_PER_ANALYZE_USD = 0.015;

const DEFAULTS = {
  tracks: ALL_TRACKS,
  geo: 'India',
  quota: 100,
  persona_priority: ['Founder/Co-founder','Marketing Director','BD Director','CEO','CSO'],
  notes: '',
  budgetUsd: null,        // e.g. 5 — caps total URLs sent to Claude for analysis
  companyStageFocus: null,// 'Startup' — restricts search queries to startup-type entries
  employeeMax: null,      // e.g. 200 — drops leads in the 201-500 / 500+ bands from output
};

export function load_run_brief() {
  const file = 'run_brief.json';
  if (!existsSync(file)) {
    console.warn('[Run Brief] run_brief.json not found — running all tracks. Create it to target specific tracks.\n');
    return DEFAULTS;
  }
  try {
    const brief = { ...DEFAULTS, ...JSON.parse(readFileSync(file, 'utf8')) };
    console.log(`[Run Brief] Tracks: ${brief.tracks.join(', ')} | Geo: ${brief.geo} | Quota: ${brief.quota}`);
    if (brief.companyStageFocus) console.log(`            Stage focus: ${brief.companyStageFocus}`);
    if (brief.employeeMax)       console.log(`            Employee-count cap: <= ${brief.employeeMax}`);
    if (brief.budgetUsd) {
      brief.maxAnalyzeCalls = Math.max(1, Math.floor(brief.budgetUsd / EST_COST_PER_ANALYZE_USD));
      console.log(`            Budget: $${brief.budgetUsd} (~${brief.maxAnalyzeCalls} URLs analyzed, at ~$${EST_COST_PER_ANALYZE_USD}/URL)`);
    }
    if (brief.notes) console.log(`            Notes: ${brief.notes}`);
    console.log();
    return brief;
  } catch {
    console.warn('[Run Brief] Could not parse run_brief.json — using defaults\n');
    return DEFAULTS;
  }
}
