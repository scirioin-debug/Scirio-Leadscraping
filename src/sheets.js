import { google } from 'googleapis';
import { config } from './config.js';

const SHEET_NAME = 'Leads';

const HEADERS = [
  'Company', 'Type', 'Location', 'What They Do', 'Research Focus',
  'Content Presence', 'Fit Score', 'Why Reach Out', 'Key Personas',
  'Contact Email', 'LinkedIn', 'Website', 'Date Found',
];

function lead_to_row(lead) {
  return [
    lead.companyName    || '',
    lead.type           || '',
    lead.location       || '',
    lead.whatTheyDo     || '',
    lead.researchFocus  || '',
    lead.contentPresence|| '',
    String(lead.fitScore ?? 0),
    lead.whyReachOut    || '',
    lead.keyPersonas    || '',
    lead.contactEmail   || '',
    lead.linkedIn       || '',
    lead.website        || '',
    lead.dateFound      || '',
  ];
}

export async function push_to_sheets(leads) {
  const auth = new google.auth.GoogleAuth({
    credentials: config.googleCredentials,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  const sheets = google.sheets({ version: 'v4', auth });
  const id = config.sheetsId;

  // Ensure sheet named "Leads" exists; create if not
  const meta = await sheets.spreadsheets.get({ spreadsheetId: id });
  const existing = meta.data.sheets.map(s => s.properties.title);
  if (!existing.includes(SHEET_NAME)) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: id,
      requestBody: {
        requests: [{ addSheet: { properties: { title: SHEET_NAME } } }],
      },
    });
  }

  const range = `${SHEET_NAME}!A1`;

  // Write headers + all rows in one call
  const rows = [HEADERS, ...leads.map(lead_to_row)];
  await sheets.spreadsheets.values.update({
    spreadsheetId: id,
    range,
    valueInputOption: 'RAW',
    requestBody: { values: rows },
  });

  // Bold + freeze the header row
  const sheetId = meta.data.sheets.find(s => s.properties.title === SHEET_NAME)?.properties.sheetId
                ?? meta.data.sheets[meta.data.sheets.length - 1].properties.sheetId;

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: id,
    requestBody: {
      requests: [
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
            cell: { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.2, green: 0.4, blue: 0.8 } } },
            fields: 'userEnteredFormat(textFormat,backgroundColor)',
          },
        },
        {
          updateSheetProperties: {
            properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
            fields: 'gridProperties.frozenRowCount',
          },
        },
        {
          autoResizeDimensions: {
            dimensions: { sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: HEADERS.length },
          },
        },
      ],
    },
  });

  console.log(`\nPushed ${leads.length} leads to Google Sheets (tab: "${SHEET_NAME}")`);
}
