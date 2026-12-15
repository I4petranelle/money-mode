const assert = require('node:assert/strict');
const test = require('node:test');
const { createBudgetWriter, createBudgetMutator, prepareBudget } = require('../server/budget-write.cjs');
const { SHEET_COLUMNS } = require('../server/google-sheets.cjs');

const input = { requestId: '4a0d964b-b0c8-4cea-b0da-03f88393d775', category: 'Food', limitMinor: 12500 };
const profile = { id: 'profile', name: 'Alex', age: 29, occupation: 'Employed', country: 'Trinidad & Tobago', currency: 'TTD', housingStatus: 'rent', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
function cell(value) { return value === null || value === undefined || value === '' ? {} : { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } }; }
function sheetData(budget) {
  return { sheets: Object.entries(SHEET_COLUMNS).map(([title, columns]) => ({ properties: { title }, data: [{ rowData: [
    { values: columns.map(cell) }, ...(title === 'Metadata' ? [{ values: [cell(1)] }] : []),
    ...(title === 'Profile' ? [{ values: columns.map(column => cell(profile[column])) }] : []),
    ...(title === 'Budgets' && budget ? (Array.isArray(budget) ? budget : [budget]).map(item => ({ values: columns.map(column => cell(item[column])) })) : [])
  ] }] })) };
}

function fixture(initial, fail) {
  let written = initial;
  const calls = [];
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData(written) }), values: { append: async (request, options) => {
    calls.push('append');
    assert.equal(request.valueInputOption, 'RAW');
    assert.equal(options.retry, false);
    if (fail) throw new Error('timeout');
    written = Object.fromEntries(SHEET_COLUMNS.Budgets.map((column, index) => [column, request.requestBody.values[0][index]]));
  } } } };
  return { writer: createBudgetWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets }), calls };
}

test('budget validation rejects invalid amounts and identifiers', () => {
  assert.throws(() => prepareBudget({ ...input, limitMinor: 0 }, 'TTD'), /Invalid budget/);
  assert.throws(() => prepareBudget({ ...input, requestId: 'bad' }, 'TTD'), /budget ID/);
  assert.throws(() => prepareBudget({ ...input, category: ' Food ' }, 'TTD'), /category/);
});

test('budget creation uses profile currency, raw values, and is idempotent', async () => {
  const initial = fixture();
  const saved = await initial.writer('user', input);
  assert.equal(saved.currency, 'TTD');
  assert.deepEqual(initial.calls, ['append', 'finish']);
  const retry = fixture(saved);
  assert.equal((await retry.writer('user', input)).id, input.requestId);
  assert.deepEqual(retry.calls, ['finish']);
});

test('duplicate categories are rejected and uncertain writes pause', async () => {
  const prior = prepareBudget({ ...input, requestId: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', category: 'food' }, 'TTD');
  const duplicate = fixture(prior);
  await assert.rejects(duplicate.writer('user', input), /already has a budget/);
  assert.deepEqual(duplicate.calls, ['finish']);
  const uncertain = fixture(null, true);
  await assert.rejects(uncertain.writer('user', input), /timeout/);
  assert.deepEqual(uncertain.calls, ['append', 'uncertain']);
});

function mutationFixture(original, fail) {
  const rows = [original], calls = [];
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData(rows) }), values: { append: async (request, options) => {
    calls.push('append'); assert.equal(request.valueInputOption, 'RAW'); assert.equal(options.retry, false);
    if (fail) throw new Error('timeout');
    rows.push(Object.fromEntries(SHEET_COLUMNS.Budgets.map((column, index) => [column, request.requestBody.values[0][index]])));
  } } } };
  return { mutate: createBudgetMutator({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets }), rows, calls };
}

test('budget editing is idempotent and rejects stale versions', async () => {
  const original = prepareBudget(input, 'TTD'), fixture = mutationFixture(original);
  const change = { requestId: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', operation: 'edit', expected: original, replacement: { category: 'Food', limitMinor: 20000 } };
  await fixture.mutate('user', change);
  assert.match(fixture.rows[1].id, /^budget-edit:/);
  assert.equal(fixture.rows[1].limitMinor, 20000);
  await fixture.mutate('user', change);
  assert.equal(fixture.rows.length, 2);
  await assert.rejects(fixture.mutate('user', { ...change, requestId: 'a52d1841-a28e-43c6-ae63-7c44828b3bed' }), /changed/);
});

test('budget deletion is idempotent and uncertain writes stop for review', async () => {
  const original = prepareBudget(input, 'TTD'), fixture = mutationFixture(original);
  const change = { requestId: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', operation: 'delete', expected: original };
  await fixture.mutate('user', change);
  assert.match(fixture.rows[1].id, /^budget-delete:/);
  await fixture.mutate('user', change);
  assert.equal(fixture.rows.length, 2);
  const failed = mutationFixture(original, true);
  await assert.rejects(failed.mutate('user', change), /timeout/);
  assert.deepEqual(failed.calls, ['append', 'uncertain']);
});