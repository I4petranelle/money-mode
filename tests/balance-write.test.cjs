const assert = require('node:assert/strict');
const test = require('node:test');
const { createBalanceWriter, prepareBalance } = require('../server/balance-write.cjs');
const { SHEET_COLUMNS } = require('../server/google-sheets.cjs');

const input = { requestId: '4a0d964b-b0c8-4cea-b0da-03f88393d775', name: 'Savings', kind: 'savings', balanceMinor: 12500 };
const profile = { id: 'profile', name: 'Alex', age: 29, occupation: 'Employed', country: 'Trinidad & Tobago', currency: 'TTD', housingStatus: 'rent', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
function cell(value) { return value === null || value === undefined || value === '' ? {} : { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } }; }
function sheetData(balance, table) {
  return { sheets: Object.entries(SHEET_COLUMNS).map(([title, columns]) => ({ properties: { title }, data: [{ rowData: [
    { values: columns.map(cell) }, ...(title === 'Metadata' ? [{ values: [cell(1)] }] : []),
    ...(title === 'Profile' ? [{ values: columns.map(column => cell(profile[column])) }] : []),
    ...(title === table && balance ? [{ values: columns.map(column => cell(balance[column])) }] : [])
  ] }] })) };
}
function fixture(initial, initialTable, fail) {
  let written = initial, table = initialTable;
  const calls = [];
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData(written, table) }), values: { append: async (request, options) => {
    calls.push('append');
    assert.equal(request.valueInputOption, 'RAW');
    assert.equal(options.retry, false);
    if (fail) throw new Error('timeout');
    table = request.range.split('!')[0];
    written = Object.fromEntries(SHEET_COLUMNS[table].map((column, index) => [column, request.requestBody.values[0][index]]));
  } } } };
  return { writer: createBalanceWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets }), calls };
}

test('balance validation accepts savings and debt but rejects invalid input', () => {
  assert.equal(prepareBalance(input, 'TTD').table, 'Assets');
  assert.equal(prepareBalance({ ...input, kind: 'loan' }, 'TTD').table, 'Liabilities');
  assert.throws(() => prepareBalance({ ...input, balanceMinor: -1 }, 'TTD'), /Invalid balance/);
  assert.throws(() => prepareBalance({ ...input, kind: 'unknown' }, 'TTD'), /Invalid balance/);
});

test('balances use profile currency and retries do not duplicate records', async () => {
  const first = fixture();
  const saved = await first.writer('user', input);
  assert.equal(saved.currency, 'TTD');
  assert.deepEqual(first.calls, ['append', 'finish']);
  const retry = fixture(saved, 'Assets');
  await retry.writer('user', input);
  assert.deepEqual(retry.calls, ['finish']);
  await assert.rejects(retry.writer('user', { ...input, kind: 'loan' }), /already used/);
});

test('uncertain balance saves stop subsequent writes for review', async () => {
  const failed = fixture(null, null, true);
  await assert.rejects(failed.writer('user', input), /timeout/);
  assert.deepEqual(failed.calls, ['append', 'uncertain']);
});

test('duplicate balance names are rejected to avoid double counting', async () => {
  const prior = prepareBalance({ ...input, requestId: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', name: 'savings' }, 'TTD').record;
  const existing = fixture(prior, 'Assets');
  await assert.rejects(existing.writer('user', input), /already exists/);
  assert.deepEqual(existing.calls, ['finish']);
});