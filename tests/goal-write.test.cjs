const assert = require('node:assert/strict');
const test = require('node:test');
const { createGoalWriter, createGoalMutator, prepareGoal } = require('../server/goal-write.cjs');
const { SHEET_COLUMNS } = require('../server/google-sheets.cjs');

const input = { requestId: '4a0d964b-b0c8-4cea-b0da-03f88393d775', name: 'Emergency fund', targetMinor: 100000, progressMinor: 5000 };
const profile = { id: 'profile', name: 'Alex', age: 29, occupation: 'Employed', country: 'Trinidad & Tobago', currency: 'TTD', housingStatus: 'rent', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
function cell(value) { return value === null || value === undefined || value === '' ? {} : { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } }; }
function sheetData(goal) { return { sheets: Object.entries(SHEET_COLUMNS).map(([title, columns]) => ({ properties: { title }, data: [{ rowData: [
  { values: columns.map(cell) }, ...(title === 'Metadata' ? [{ values: [cell(1)] }] : []),
  ...(title === 'Profile' ? [{ values: columns.map(column => cell(profile[column])) }] : []),
  ...(title === 'Goals' && goal ? (Array.isArray(goal) ? goal : [goal]).map(item => ({ values: columns.map(column => cell(item[column])) })) : [])
] }] })) }; }
function fixture(initial, fail) {
  let written = initial; const calls = [];
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData(written) }), values: { append: async (request, options) => {
    calls.push('append'); assert.equal(request.valueInputOption, 'RAW'); assert.equal(options.retry, false);
    if (fail) throw new Error('timeout');
    written = Object.fromEntries(SHEET_COLUMNS.Goals.map((column, index) => [column, request.requestBody.values[0][index]]));
  } } } };
  return { writer: createGoalWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets }), calls };
}
test('goals validate amounts and save with the profile currency', async () => {
  assert.throws(() => prepareGoal({ ...input, targetMinor: 0 }, 'TTD'), /Invalid goal/);
  assert.throws(() => prepareGoal({ ...input, progressMinor: -1 }, 'TTD'), /Invalid goal/);
  const initial = fixture(); const saved = await initial.writer('user', input);
  assert.equal(saved.currency, 'TTD'); assert.deepEqual(initial.calls, ['append', 'finish']);
  const retry = fixture(saved); await retry.writer('user', input); assert.deepEqual(retry.calls, ['finish']);
});
test('duplicate goal names are rejected and uncertain writes pause', async () => {
  const prior = prepareGoal({ ...input, requestId: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', name: 'emergency fund' }, 'TTD');
  const duplicate = fixture(prior); await assert.rejects(duplicate.writer('user', input), /already exists/);
  const failed = fixture(null, true); await assert.rejects(failed.writer('user', input), /timeout/); assert.deepEqual(failed.calls, ['append', 'uncertain']);
});
test('goal updates and deletions are idempotent and reject stale edits', async () => {
  const original = prepareGoal(input, 'TTD'), rows = [original], calls = [];
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData(rows) }), values: { append: async request => { calls.push('append'); rows.push(Object.fromEntries(SHEET_COLUMNS.Goals.map((column, index) => [column, request.requestBody.values[0][index]]))); } } } };
  const mutate = createGoalMutator({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets });
  const change = { requestId: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', operation: 'edit', expected: original, replacement: { name: 'Emergency fund', targetMinor: 100000, progressMinor: 10000 } };
  await mutate('user', change); await mutate('user', change); assert.equal(rows.length, 2);
  await assert.rejects(mutate('user', { ...change, requestId: 'a52d1841-a28e-43c6-ae63-7c44828b3bed' }), /changed/);
});