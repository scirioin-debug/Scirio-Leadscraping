import 'dotenv/config';

function require_env(name) {
  const val = process.env[name];
  if (!val) {
    console.error(`Missing required environment variable: ${name}`);
    process.exit(1);
  }
  return val;
}

export const config = {
  serperApiKey:      require_env('SERPER_API_KEY'),
  anthropicApiKey:   require_env('ANTHROPIC_API_KEY'),
  // Contact enrichment waterfall — all optional, add as you sign up
  apolloApiKey:      process.env.APOLLO_API_KEY       || null,  // apollo.io — person search by title
  hunterApiKey:      process.env.HUNTER_API_KEY       || null,  // hunter.io — email finder + verifier
  snovClientId:      process.env.SNOV_CLIENT_ID       || null,  // snov.io — domain search (India coverage)
  snovClientSecret:  process.env.SNOV_CLIENT_SECRET   || null,
  prospeoApiKey:     process.env.PROSPEO_API_KEY      || null,  // prospeo.io — LinkedIn-based domain search
  pdlApiKey:         process.env.PDL_API_KEY          || null,  // peopledatalabs.com — company enrichment
  concurrency:       parseInt(process.env.CONCURRENCY     || '3',   10),
  serperDelayMs:     parseInt(process.env.SERPER_DELAY_MS || '600', 10),
};
