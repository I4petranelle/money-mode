const assert = require('node:assert/strict');
const test = require('node:test');
const { createTransactionWriter, createTransactionMutator, prepareTransaction } = require('../server/transaction-write.cjs');
const { SHEET_COLUMNS, transactionFingerprint } = require('../server/google-sheets.cjs');

const input = { requestId: '4a0d964b-b0c8-4cea-b0da-03f88393d775', type: 'expense', category: 'Food', amountMinor: 125, description: 'Lunch', date: '2026-12-09' };
const profile = { id: 'profile', name: 'Alex', age: 29, occupation: 'Employed', country: 'Trinidad & Tobago', currency: 'TTD', housingStatus: 'rent', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };

function cell(value) { return value === null || value === undefined || value === '' ? {} : { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } }; }
function sheetData(transaction) {
  return { sheets: Object.entries(SHEET_COLUMNS).map(([title, columns]) => ({ properties: { title }, data: [{ rowData: [
    { values: columns.map(cell) },
    ...(title === 'Metadata' ? [{ values: [cell(1)] }] : []),
    ...(title === 'Profile' ? [{ values: columns.map(column => cell(profile[column])) }] : []),
    ...(title === 'Transactions' && transaction ? (Array.isArray(transaction) ? transaction : [transaction]).map(item => ({ values: columns.map(column => cell(item[column])) })) : [])
  ] }] })) };
}

test('validates transactions and prevents unlinked repayments', () => {
  assert.throws(() => prepareTransaction({ ...input, amountMinor: 1.5 }, 'TTD'), /Invalid transaction/);
  assert.throws(() => prepareTransaction({ ...input, type: 'income', category: 'Money owed received' }, 'TTD'), /linked repayment/);
  assert.throws(() => prepareTransaction({ ...input, category: 'Loans & debt' }, 'TTD'), /linked repayment/);
  assert.throws(() => prepareTransaction({ ...input, category: 'Loan repayment' }, 'TTD'), /linked repayment/);
  assert.throws(() => prepareTransaction({ ...input, currency: 'USD' }, 'TTD'), /Invalid transaction/);
  assert.throws(() => prepareTransaction({ ...input, requestId: 'invalid' }, 'TTD'), /transaction ID/);
});

test('writes one raw transaction using the profile currency and confirms it', async () => {
  let written;
  const calls = [];
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData(written) }), values: { append: async (request, options) => {
    assert.equal(request.valueInputOption, 'RAW');
    assert.equal(options.retry, false);
    written = Object.fromEntries(SHEET_COLUMNS.Transactions.map((column, index) => [column, request.requestBody.values[0][index]]));
  } } } };
  const writer = createTransactionWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets });
  const result = await writer('user', input);
  assert.equal(result.currency, 'TTD');
  assert.equal(result.amountMinor, 125);
  assert.deepEqual(calls, ['finish']);
});

test('an uncertain transaction write pauses future writes', async () => {
  const calls = [];
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData() }), values: { append: async () => { throw new Error('timeout'); } } } };
  const writer = createTransactionWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets });
  await assert.rejects(writer('user', input), /timeout/);
  assert.deepEqual(calls, ['uncertain']);
});

test('a concurrent change to the saved transaction requires review', async () => {
  let written;
  const calls = [];
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData(written) }), values: { append: async request => {
    written = Object.fromEntries(SHEET_COLUMNS.Transactions.map((column, index) => [column, request.requestBody.values[0][index]]));
    written.amountMinor = 999;
  } } } };
  const writer = createTransactionWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets });
  await assert.rejects(writer('user', input), /could not be confirmed/);
  assert.deepEqual(calls, ['uncertain']);
});

test('a repeated request returns the existing transaction without appending again', async () => {
  const prior = prepareTransaction(input, 'TTD');
  let appendCalls = 0;
  const calls = [];
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData(prior) }), values: { append: async () => { appendCalls += 1; } } } };
  const writer = createTransactionWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets });
  assert.equal((await writer('user', input)).id, input.requestId);
  assert.equal(appendCalls, 0);
  assert.deepEqual(calls, ['finish']);
  await assert.rejects(writer('user', { ...input, amountMinor: 126 }), /already used/);
  assert.equal(appendCalls, 0);
});

function mutationFixture(original, fail) {
  const rows = [original];
  const calls = [];
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => calls.push('finish'), markWriteUncertain: async () => calls.push('uncertain') };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData(rows) }), values: { append: async (request, options) => {
    calls.push('append');
    assert.equal(request.valueInputOption, 'RAW');
    assert.equal(options.retry, false);
    if (fail) throw new Error('timeout');
    rows.push(Object.fromEntries(SHEET_COLUMNS.Transactions.map((column, index) => [column, request.requestBody.values[0][index]])));
  } } } };
  return { mutate: createTransactionMutator({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets }), rows, calls };
}

test('editing appends a revision and rejects a stale original', async () => {
  const original = prepareTransaction(input, 'TTD');
  const fixture = mutationFixture(original);
  const change = { requestId: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', operation: 'edit', expected: original, replacement: { type: 'expense', category: 'Food', amountMinor: 250, description: 'Dinner', date: input.date } };
  await fixture.mutate('user', change);
  assert.equal(fixture.rows[1].type, 'edit-expense');
  assert.match(fixture.rows[1].relatedId, new RegExp('^' + original.id + ':[0-9a-f]{64}$'));
  assert.equal(fixture.rows[1].amountMinor, 250);
  await fixture.mutate('user', change);
  assert.equal(fixture.rows.length, 2);
  await assert.rejects(fixture.mutate('user', { ...change, requestId: 'a52d1841-a28e-43c6-ae63-7c44828b3bed' }), /changed/);
});

test('deleting appends a tombstone without affecting another transaction', async () => {
  const original = prepareTransaction(input, 'TTD');
  const fixture = mutationFixture(original);
  const change = { requestId: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', operation: 'delete', expected: original };
  await fixture.mutate('user', change);
  assert.equal(fixture.rows[1].type, 'delete-expense');
  assert.match(fixture.rows[1].relatedId, new RegExp('^' + original.id + ':[0-9a-f]{64}$'));
  await fixture.mutate('user', change);
  assert.equal(fixture.rows.length, 2);
});

test('uncertain changes pause writes and linked repayments cannot be edited', async () => {
  const original = prepareTransaction(input, 'TTD');
  const fixture = mutationFixture(original, true);
  const change = { requestId: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', operation: 'delete', expected: original };
  await assert.rejects(fixture.mutate('user', change), /timeout/);
  assert.deepEqual(fixture.calls, ['append', 'uncertain']);
  await assert.rejects(fixture.mutate('user', { ...change, expected: { ...original, type: 'repayment', category: 'Money owed received' } }), /Linked transactions/);
});

test('a deleted transaction ID cannot be reused for a new transaction', async () => {
  const original = prepareTransaction(input, 'TTD');
  const time = new Date(Date.parse(original.updatedAt) + 1000).toISOString();
  const deleted = { ...original, id: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', type: 'delete-expense', relatedId: original.id + ':' + transactionFingerprint(original), createdAt: time, updatedAt: time };
  let appendCalls = 0;
  const store = { claimWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }), finishWrite: async () => {}, markWriteUncertain: async () => {} };
  const sheets = { spreadsheets: { get: async () => ({ data: sheetData([original, deleted]) }), values: { append: async () => { appendCalls += 1; } } } };
  const writer = createTransactionWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets });
  await assert.rejects(writer('user', input), /already used/);
  assert.equal(appendCalls, 0);
});