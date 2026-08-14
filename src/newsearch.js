import axios from 'axios';
import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';

const client = new Anthropic({ apiKey: config.anthropicApiKey });

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function serper_news(query) {
  try {
    const res = await axios.post(
      'https://google.serper.dev/search',
      { q: query, num: 5, gl: 'in', hl: 'en', tbs: 'qdr:y' }, // past year only
      { headers: { 'X-API-KEY': config.serperApiKey, 'Content-Type': 'application/json' } },
    );
    const organic = res.data.organic || [];
    return organic.map(r => `${r.title} — ${r.snippet}`).filter(Boolean).join('\n');
  } catch {
    return null;
  }
}

// Find recent timing signals for a company via targeted news search.
// Used when the homepage scrape returned no timing signals.
export async function find_timing_signals(companyName) {
  const query = `"${companyName}" funding OR raised OR launched OR partnership OR expanded 2024 OR 2025`;
  const snippets = await serper_news(query);
  if (!snippets) return null;

  await sleep(300); // avoid Anthropic rate limit when called in batch

  try {
    const res = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 150,
      messages: [{
        role: 'user',
        content: `Company: "${companyName}"
Search results:
${snippets}

Extract any recent timing signals useful for B2B outreach: funding rounds (amount + date), product/platform launches, new partnerships, geographic expansion, or marketing/comms job postings. One concise sentence. Reply "null" if nothing concrete found.`,
      }],
    });

    const text = (res.content[0]?.text || '').trim();
    return (text && text.toLowerCase() !== 'null') ? text : null;
  } catch {
    return null;
  }
}
