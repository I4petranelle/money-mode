const assert = require('node:assert/strict');
const test = require('node:test');
const { createTransactionWriter, createImportTransactionWriter, createImportRecovery, createTransactionMutator, prepareTransaction, IMPORT_RECOVERY_WAIT_MS } = require('../server/transaction-write.cjs');
const { SHEET_COLUMNS, transactionFingerprint } = require('../server/google-sheets.cjs');
const { createStatementImportService } = require('../server/statement-import/import-review.cjs');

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

test('statement import chunks 500 transactions into one atomic Sheets request', async () => {
  const rows = [], calls = [];
  const store = {
    getPreparedImportWrite: async (subject, id, ids) => { assert.equal(ids.length, 500); return { spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }; },
    startImportWrite: async () => true,
    finishImportWrite: async () => true,
    markImportWriteUncertain: async () => { throw new Error('unexpected uncertainty'); }
  };
  const sheets = { spreadsheets: {
    get: async request => {
      calls.push(request.fields);
      return request.fields === 'sheets(properties(sheetId,title))'
        ? { data: { sheets: [{ properties: { title: 'Transactions', sheetId: 7 } }] } }
        : { data: sheetData(rows) };
    },
    batchUpdate: async (request, options) => {
      assert.equal(options.retry, false);
      assert.deepEqual(request.requestBody.requests.map(item => item.appendCells.rows.length), [100, 100, 100, 100, 100]);
      for (const chunk of request.requestBody.requests) for (const row of chunk.appendCells.rows) {
        rows.push(Object.fromEntries(SHEET_COLUMNS.Transactions.map((column, index) => {
          const value = row.values[index].userEnteredValue || {};
          return [column, value.numberValue ?? value.stringValue ?? ''];
        })));
      }
    }
  } };
  const inputs = Array.from({ length: 500 }, (_, index) => ({ ...input, requestId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}` }));
  const writer = createImportTransactionWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets });
  assert.equal((await writer('user', 'import', inputs, 'TTD')).length, 500);
  assert.equal(calls.length, 3);
  assert.equal(rows.length, 500);
});

test('uncertain imports reconcile only after all rows are confirmed or the wait expires', async () => {
  let time = Date.parse('2026-12-01T00:00:00Z'), records = [], cleared = 0;
  const pending = { import_write_id: 'import', import_write_ids: ['first', 'second'], import_write_phase: 'sending', import_write_started_at: new Date(time).toISOString() };
  const store = { getImportWrite: async () => pending, finishImportWrite: async () => { cleared += 1; return true; } };
  const recover = createImportRecovery({ store, readRecords: async () => ({ Transactions: records }), now: () => time });
  assert.equal((await recover('user')).status, 'pending');
  records = [{ id: 'first' }];
  assert.equal((await recover('user')).status, 'needs_review');
  assert.equal(cleared, 0);
  records.push({ id: 'second' });
  assert.equal((await recover('user')).status, 'saved');
  records = [];
  time += IMPORT_RECOVERY_WAIT_MS;
  assert.equal((await recover('user')).status, 'not_saved');
  assert.equal(cleared, 2);
});

test('legacy write locks without import metadata remain blocked for review', async () => {
  const store = { getImportWrite: async () => ({ write_status: 'needs_review', import_write_id: null }) };
  const recover = createImportRecovery({ store, readRecords: async () => { throw new Error('unexpected'); } });
  assert.equal((await recover('user')).status, 'needs_review');
  store.getImportWrite = async () => ({ write_status: 'in_progress', import_write_id: null });
  assert.equal((await recover('user')).status, 'pending');
  store.getImportWrite = async () => ({ write_status: 'ready', import_write_id: null });
  assert.equal((await recover('user')).status, 'none');
});

test('a cancelled preparation never sends a batch to Sheets', async () => {
  let batchCalls = 0, finishedPhase;
  const store = {
    getPreparedImportWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }),
    startImportWrite: async () => false,
    finishImportWrite: async (subject, id, phase) => { finishedPhase = phase; return false; },
    markImportWriteUncertain: async () => { throw new Error('unexpected'); }
  };
  const sheets = { spreadsheets: {
    get: async request => request.fields === 'sheets(properties(sheetId,title))'
      ? { data: { sheets: [{ properties: { title: 'Transactions', sheetId: 7 } }] } }
      : { data: sheetData() },
    batchUpdate: async () => { batchCalls += 1; }
  } };
  const writer = createImportTransactionWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets });
  await assert.rejects(writer('user', 'import', [input], 'TTD'), /cancelled/);
  assert.equal(batchCalls, 0);
  assert.equal(finishedPhase, 'preparing');
});

test('a batch timeout keeps the import pending for safe recovery', async () => {
  let uncertain = false;
  const store = {
    getPreparedImportWrite: async () => ({ spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }),
    startImportWrite: async () => true,
    finishImportWrite: async () => { throw new Error('must not release'); },
    markImportWriteUncertain: async () => { uncertain = true; return true; }
  };
  const sheets = { spreadsheets: {
    get: async request => request.fields === 'sheets(properties(sheetId,title))'
      ? { data: { sheets: [{ properties: { title: 'Transactions', sheetId: 7 } }] } }
      : { data: sheetData() },
    batchUpdate: async () => { throw new Error('timeout'); }
  } };
  const writer = createImportTransactionWriter({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => sheets });
  await assert.rejects(writer('user', 'import', [input], 'TTD'), /timeout/);
  assert.equal(uncertain, true);
});

test('a committed batch whose response is lost recovers without repeating writes', async () => {
  const secondId = 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae';
  const source = [input.requestId, secondId].map((id, index) => ({
    id, date: input.date, description: `Synthetic ${index}`, direction: 'credit', amountMinor: 100,
    runningBalanceMinor: (index + 1) * 100, currency: 'TTD', profileCurrency: 'TTD'
  }));
  const payload = {
    version: 1, subject: 'user', importId: 'original', expiresAt: '2099-01-01',
    statement: { statementDate: input.date, statementPeriod: { startDate: input.date, endDate: input.date }, currency: 'TTD', openingBalanceMinor: 0, totalCreditsMinor: 200, totalDebitsMinor: 0, closingBalanceMinor: 200 },
    transactions: source
  };
  let pending = null, batchCalls = 0;
  const rows = [];
  const store = {
    claimImportWrite: async (subject, id, ids) => { pending = { import_write_id: id, import_write_ids: ids, import_write_phase: 'preparing', import_write_started_at: new Date().toISOString() }; return { spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' }; },
    getPreparedImportWrite: async (subject, id) => pending && pending.import_write_id === id && pending.import_write_phase === 'preparing' ? { spreadsheet_id: 'sheet', encrypted_refresh_token: 'encrypted' } : null,
    startImportWrite: async (subject, id) => { if (!pending || pending.import_write_id !== id || pending.import_write_phase !== 'preparing') return false; pending.import_write_phase = 'sending'; return true; },
    finishImportWrite: async (subject, id, phase) => { if (!pending || pending.import_write_id !== id || (phase && pending.import_write_phase !== phase)) return false; pending = null; return true; },
    markImportWriteUncertain: async () => true,
    getImportWrite: async () => pending
  };
  const sheets = { spreadsheets: {
    get: async request => request.fields === 'sheets(properties(sheetId,title))'
      ? { data: { sheets: [{ properties: { title: 'Transactions', sheetId: 7 } }] } }
      : { data: sheetData(rows) },
    batchUpdate: async request => {
      batchCalls += 1;
      for (const chunk of request.requestBody.requests) for (const row of chunk.appendCells.rows) {
        rows.push(Object.fromEntries(SHEET_COLUMNS.Transactions.map((column, index) => {
          const value = row.values[index].userEnteredValue || {};
          return [column, value.numberValue ?? value.stringValue ?? ''];
        })));
      }
      throw new Error('response lost');
    }
  } };
  const cipher = { decrypt: () => 'token', decryptImport: () => JSON.stringify(payload) };
  const writer = createImportTransactionWriter({ store, cipher, makeSheets: () => sheets });
  const service = createStatementImportService({ cipher, reserveImport: (subject, id, ids) => store.claimImportWrite(subject, id, ids), writeImportTransactions: writer });
  const edits = source.map(row => ({ id: row.id, selected: true, date: row.date, description: row.description, type: 'income', category: 'Other income', amountMinor: 100, reviewed: true, duplicateOverride: false }));
  const approval = { token: { ciphertext: 'encrypted' }, subject: 'user', edits, confirmation: true, existingTransactions: [], profileCurrency: 'TTD' };
  const prepared = await service.prepare(approval);
  await assert.rejects(service.approve({ ...approval, reservationId: prepared.reservationId }), /response lost/);
  const recover = createImportRecovery({ store, readRecords: async () => ({ Transactions: rows }) });
  assert.equal((await recover('user')).status, 'saved');
  assert.equal(pending, null);
  assert.equal(rows.length, 2);
  assert.equal(batchCalls, 1);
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