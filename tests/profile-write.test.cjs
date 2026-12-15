const assert = require('node:assert/strict');
const test = require('node:test');
const { createProfileWriter, prepareProfile } = require('../server/profile-write.cjs');
const { SHEET_COLUMNS } = require('../server/google-sheets.cjs');

const input = { name: 'Alex', age: 29, occupation: 'Employed', country: 'Trinidad & Tobago', currency: 'TTD', housingStatus: 'rent', monthlyNetIncomeMinor: null };

function cell(value) { return value === null || value === '' ? {} : { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } }; }
function sheetData(profile) {
  return { sheets: Object.entries(SHEET_COLUMNS).map(([title, columns]) => ({ properties: { title }, data: [{ rowData: [
    { values: columns.map(cell) },
    ...(title === 'Metadata' ? [{ values: [cell(1)] }] : []),
    ...(title === 'Profile' && profile ? [{ values: columns.map(column => cell(profile[column])) }] : [])
  ] }] })) };
}

test('validates profile fields before attempting a write', () => {
  assert.throws(() => prepareProfile({ ...input, currency: 'EUR' }), /Invalid profile/);
  assert.throws(() => prepareProfile({ ...input, extra: 'unexpected' }), /Invalid profile/);
  assert.throws(() => prepareProfile({ ...input, monthlyNetIncomeMinor: -1 }), /Invalid profile/);
  assert.equal(prepareProfile(input).currency, 'TTD');
});

test('writes a profile as raw cells, confirms it, and releases the write claim', async () => {
  let written;
  const calls = [];
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: {
    get: async () => ({ data: sheetData(written) }),
    values: { append: async (request, options) => {
      assert.equal(request.valueInputOption, 'RAW');
      assert.equal(options.retry, false);
      written = Object.fromEntries(SHEET_COLUMNS.Profile.map((column, index) => [column, request.requestBody.values[0][index]]));
    } }
  } };
  const writer = createProfileWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets });
  const result = await writer('user', input);
  assert.equal(result.name, 'Alex');
  assert.deepEqual(calls, ['finish']);
});

test('an uncertain append stops future writes for review', async () => {
  const calls = [];
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData() }), values: { append: async () => { throw new Error('timeout'); } } } };
  const writer = createProfileWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets });
  await assert.rejects(writer('user', input), /timeout/);
  assert.deepEqual(calls, ['uncertain']);
});

test('existing profiles cannot be overwritten by onboarding', async () => {
  const calls = [];
  const existing = prepareProfile(input);
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData(existing) }), values: { append: async () => calls.push('append') } } };
  const writer = createProfileWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets });
  await assert.rejects(writer('user', input), /already contains/);
  assert.deepEqual(calls, ['finish']);
});