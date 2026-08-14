// Splits results/overseas_leads_final.json into one CSV per §4 industry_segment.
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { SEGMENTS } from './segments_overseas.js';

const OUT_DIR = 'segments-overseas';
mkdirSync(OUT_DIR, { recursive: true });

const CSV_HEADERS = [
  'company_name', 'company_linkedin_url', 'website', 'industry_segment', 'sub_industry',
  'employee_count', 'country', 'contact_name', 'contact_title', 'persona',
  'contact_linkedin_url', 'email', 'email_status', 'relevance', 'relevance_note',
  'source', 'date_collected',
];

function csv_field(val) {
  const s = String(val ?? '');
  return (s.includes(',') || s.includes('"') || s.includes('\n'))
    ? `"${s.replace(/"/g, '""')}"`
    : s;
}

function lead_to_row(l) {
  return [
    l.company_name, l.company_linkedin_url, l.website, l.industry_segment, l.sub_industry,
    l.employee_count, l.country, l.contact_name, l.contact_title, l.persona,
    l.contact_linkedin_url, l.email, l.email_status, l.relevance, l.relevance_note,
    l.source, l.date_collected,
  ].map(csv_field);
}

function slugify(segment) {
  return segment
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_{2,}/g, '_');
}

function write_csv(filename, leads) {
  const rows = [CSV_HEADERS.join(','), ...leads.map(l => lead_to_row(l).join(','))];
  writeFileSync(join(OUT_DIR, filename), rows.join('\r\n'), 'utf8');
}

const relevance_rank = { strong: 3, medium: 2, weak: 1 };

function main() {
  const leads = JSON.parse(readFileSync(join('results', 'overseas_leads_final.json'), 'utf8'));

  const by_segment = new Map();
  for (const lead of leads) {
    const key = lead.industry_segment || 'Unmapped';
    if (!by_segment.has(key)) by_segment.set(key, []);
    by_segment.get(key).push(lead);
  }

  console.log(`Splitting ${leads.length} leads into per-segment CSVs -> ${OUT_DIR}/\n`);

  const summary = [];
  // Iterate in the §4 canonical order so output is predictable, then any leftover/unmapped segments.
  const ordered_segments = [...SEGMENTS, ...[...by_segment.keys()].filter(s => !SEGMENTS.includes(s))];

  let n = 1;
  for (const segment of ordered_segments) {
    const group = by_segment.get(segment);
    if (!group || group.length === 0) continue;

    const sorted = [...group].sort((a, b) =>
      (relevance_rank[b.relevance] || 0) - (relevance_rank[a.relevance] || 0)
      || (a.company_name || '').localeCompare(b.company_name || ''),
    );

    const filename = `${String(n).padStart(2, '0')}_${slugify(segment)}.csv`;
    write_csv(filename, sorted);

    const strong = sorted.filter(l => l.relevance === 'strong').length;
    const medium = sorted.filter(l => l.relevance === 'medium').length;
    const weak = sorted.filter(l => l.relevance === 'weak').length;
    const with_contact = sorted.filter(l => l.contact_name).length;

    console.log(`  ${filename}  (${sorted.length} leads — strong ${strong} / medium ${medium} / weak ${weak}; ${with_contact} with contact)`);
    summary.push({ segment, filename, count: sorted.length, strong, medium, weak, with_contact });
    n++;
  }

  // Master index CSV
  const idx_rows = [
    'segment,filename,total,strong,medium,weak,with_contact',
    ...summary.map(s => [s.segment, s.filename, s.count, s.strong, s.medium, s.weak, s.with_contact].map(csv_field).join(',')),
  ];
  writeFileSync(join(OUT_DIR, '00_INDEX.csv'), idx_rows.join('\r\n'), 'utf8');

  console.log(`\nZero-lead segments (no companies found this run):`);
  for (const segment of SEGMENTS) {
    if (!by_segment.has(segment)) console.log(`  - ${segment}`);
  }

  console.log(`\nDone. ${summary.length} segment files + 00_INDEX.csv written to ${OUT_DIR}/`);
}

main();
