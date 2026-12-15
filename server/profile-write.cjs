const { randomUUID } = require('node:crypto');
const { readSpreadsheet, validateRecord, matchesRecord, SHEET_COLUMNS } = require('./google-sheets.cjs');

class ProfileInputError extends Error {}
class ProfileConflictError extends Error {}

function prepareProfile(input) {
  const allowed = ['name', 'age', 'occupation', 'country', 'currency', 'housingStatus', 'monthlyNetIncomeMinor'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) throw new ProfileInputError('Invalid profile');
  const now = new Date().toISOString();
  const record = Object.fromEntries(SHEET_COLUMNS.Profile.map(key => [key, input[key] ?? null]));
  record.id = randomUUID();
  record.createdAt = now;
  record.updatedAt = now;
  try { validateRecord(record, 'Profile'); } catch { throw new ProfileInputError('Invalid profile'); }
  return record;
}

function createProfileWriter({ store, cipher, makeSheets }) {
  return async function writeProfile(subject, input) {
    const record = prepareProfile(input);
    const connection = await store.claimWrite(subject);
    if (!connection) throw new ProfileConflictError('Spreadsheet is busy or unavailable');
    let writing = false;
    try {
      const token = cipher.decrypt(connection.encrypted_refresh_token, subject);
      const sheets = makeSheets(token);
      const existing = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (existing.Profile.length || Object.values(existing).some(rows => rows.length)) throw new ProfileConflictError('Spreadsheet already contains records');
      writing = true;
      await sheets.spreadsheets.values.append({
        spreadsheetId: connection.spreadsheet_id,
        range: 'Profile!A1',
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [SHEET_COLUMNS.Profile.map(key => record[key] ?? '')] }
      }, { retry: false });
      const confirmed = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (confirmed.Profile.length !== 1 || !matchesRecord('Profile', record, confirmed.Profile[0])) throw new Error('Profile could not be confirmed');
      await store.finishWrite(subject);
      return record;
    } catch (error) {
      if (writing) await store.markWriteUncertain(subject).catch(() => {});
      else await store.finishWrite(subject).catch(() => {});
      throw error;
    }
  };
}

module.exports = { createProfileWriter, prepareProfile, ProfileInputError, ProfileConflictError };