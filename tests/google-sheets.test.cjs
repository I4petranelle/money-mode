const assert = require('node:assert/strict');
const test = require('node:test');
const { createSpreadsheet, readSpreadsheet, parseSpreadsheet, transactionFingerprint, budgetFingerprint, goalFingerprint, balanceFingerprint, SHEET_COLUMNS } = require('../server/google-sheets.cjs');

function cell(value) {
  if (value === null || value === undefined) return {};
  return { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } };
}

function spreadsheet() {
  return { sheets: Object.entries(SHEET_COLUMNS).map(([title, columns]) => ({
    properties: { title },
    data: [{ rowData: [{ values: columns.map(cell) }, ...(title === 'Metadata' ? [{ values: [cell(1)] }] : [])] }]
  })) };
}

function addRecord(data, title, values) {
  const sheet = data.sheets.find(item => item.properties.title === title);
  sheet.data[0].rowData.push({ values: SHEET_COLUMNS[title].map(column => cell(values[column])) });
}

function sampleProfile() {
  return { id: 'profile-id', name: 'Alex', age: 29, occupation: 'Employed', country: 'Trinidad & Tobago', currency: 'TTD', housingStatus: 'rent', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
}

test('creates the user spreadsheet with the expected versioned record headings', async () => {
  let request;
  const sheets = { spreadsheets: { create: async (input, options) => {
    request = input;
    assert.equal(options.retry, false);
    return { data: { spreadsheetId: 'sheet-id', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-id/edit' } };
  } } };
  const result = await createSpreadsheet(sheets);
  assert.equal(result.spreadsheetId, 'sheet-id');
  assert.equal(request.requestBody.properties.title, 'InBalance \u2013 My Finances');
  assert.deepEqual(request.requestBody.sheets.map(sheet => sheet.properties.title), Object.keys(SHEET_COLUMNS));
  for (const sheet of request.requestBody.sheets) {
    assert.deepEqual(sheet.data[0].rowData[0].values.map(value => value.userEnteredValue.stringValue), SHEET_COLUMNS[sheet.properties.title]);
  }
  const metadata = request.requestBody.sheets.find(sheet => sheet.properties.title === 'Metadata');
  assert.equal(metadata.data[0].rowData[1].values[0].userEnteredValue.numberValue, 1);
});

test('does not silently retry or accept a missing spreadsheet ID', async () => {
  let calls = 0;
  const sheets = { spreadsheets: { create: async () => { calls += 1; return { data: {} }; } } };
  await assert.rejects(createSpreadsheet(sheets), /valid spreadsheet/);
  assert.equal(calls, 1);
});

test('reads an empty versioned spreadsheet without fabricating records', async () => {
  let request;
  const sheets = { spreadsheets: { get: async input => { request = input; return { data: spreadsheet() }; } } };
  const records = await readSpreadsheet(sheets, 'sheet-id');
  assert.equal(request.spreadsheetId, 'sheet-id');
  assert.equal(request.includeGridData, true);
  assert.deepEqual(records.Transactions, []);
  assert.deepEqual(records.Profile, []);
});

test('rejects missing tabs, changed headings and unsupported schema versions', () => {
  const missing = spreadsheet();
  missing.sheets.pop();
  assert.throws(() => parseSpreadsheet(missing), /missing/);
  const changed = spreadsheet();
  changed.sheets[1].data[0].rowData[0].values[0] = cell('renamed');
  assert.throws(() => parseSpreadsheet(changed), /headings/);
  const version = spreadsheet();
  version.sheets[0].data[0].rowData[1].values[0] = cell(2);
  assert.throws(() => parseSpreadsheet(version), /version/);
});

test('rejects formulas and duplicate record IDs rather than silently accepting manual edits', () => {
  const formula = spreadsheet();
  formula.sheets[2].data[0].rowData.push({ values: [cell('id'), { userEnteredValue: { formulaValue: '=1+1' } }] });
  assert.throws(() => parseSpreadsheet(formula), /cell/);
  const duplicate = spreadsheet();
  const record = { id: 'id', type: 'expense', category: 'Food', amountMinor: 125, currency: 'TTD', date: '2026-12-09', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  addRecord(duplicate, 'Profile', sampleProfile());
  addRecord(duplicate, 'Transactions', record);
  addRecord(duplicate, 'Transactions', record);
  assert.throws(() => parseSpreadsheet(duplicate), /duplicate/);
});

test('rejects invalid monetary values, dates and mixed currencies', () => {
  const data = spreadsheet();
  addRecord(data, 'Profile', sampleProfile());
  const transaction = { id: 'id', type: 'expense', category: 'Food', amountMinor: 125, currency: 'TTD', date: '2026-12-09', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  addRecord(data, 'Transactions', transaction);
  assert.equal(parseSpreadsheet(data).Transactions[0].amountMinor, 125);
  const row = data.sheets.find(sheet => sheet.properties.title === 'Transactions').data[0].rowData[1];
  row.values[SHEET_COLUMNS.Transactions.indexOf('amountMinor')] = cell(1.5);
  assert.throws(() => parseSpreadsheet(data), /monetary/);
  row.values[SHEET_COLUMNS.Transactions.indexOf('amountMinor')] = cell(125);
  row.values[SHEET_COLUMNS.Transactions.indexOf('date')] = cell('2026-02-30');
  assert.throws(() => parseSpreadsheet(data), /date/);
  row.values[SHEET_COLUMNS.Transactions.indexOf('date')] = cell('2026-12-09');
  row.values[SHEET_COLUMNS.Transactions.indexOf('currency')] = cell('USD');
  assert.throws(() => parseSpreadsheet(data), /mismatched currencies/);
  row.values[SHEET_COLUMNS.Transactions.indexOf('currency')] = cell('TTD');
  row.values[SHEET_COLUMNS.Transactions.indexOf('type')] = cell('unknown');
  assert.throws(() => parseSpreadsheet(data), /record type/);
});

test('transaction edits and deletions project by stable ID without duplicate spending', () => {
  const data = spreadsheet();
  addRecord(data, 'Profile', sampleProfile());
  const base = { id: 'original', type: 'expense', category: 'Food', amountMinor: 125, currency: 'TTD', date: '2026-12-09', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  addRecord(data, 'Transactions', base);
  addRecord(data, 'Transactions', { ...base, id: 'edit-event', type: 'edit-expense', amountMinor: 200, relatedId: 'original:' + transactionFingerprint(base), createdAt: '2026-12-09T12:00:01.000Z', updatedAt: '2026-12-09T12:00:01.000Z' });
  let records = parseSpreadsheet(data);
  assert.equal(records.Transactions.length, 1);
  assert.equal(records.Transactions[0].id, 'original');
  assert.equal(records.Transactions[0].amountMinor, 200);
  assert.equal(records.TransactionEvents.length, 1);
  addRecord(data, 'Transactions', { ...base, id: 'delete-event', type: 'delete-expense', amountMinor: 200, relatedId: 'original:' + transactionFingerprint(records.Transactions[0]), createdAt: '2026-12-09T12:00:02.000Z', updatedAt: '2026-12-09T12:00:02.000Z' });
  records = parseSpreadsheet(data);
  assert.equal(records.Transactions.length, 0);
  assert.equal(records.TransactionEvents.length, 2);
});

test('invalid transaction history is rejected', () => {
  const data = spreadsheet();
  addRecord(data, 'Profile', sampleProfile());
  addRecord(data, 'Transactions', { id: 'event', type: 'delete-expense', category: 'Food', amountMinor: 125, currency: 'TTD', date: '2026-12-09', relatedId: 'missing:' + 'a'.repeat(64), createdAt: '2026-12-09T12:00:01.000Z', updatedAt: '2026-12-09T12:00:01.000Z' });
  assert.throws(() => parseSpreadsheet(data), /transaction history/);
});

test('manual changes to an earlier transaction invalidate its edit history', () => {
  const data = spreadsheet();
  addRecord(data, 'Profile', sampleProfile());
  const base = { id: 'original', type: 'expense', category: 'Food', amountMinor: 125, currency: 'TTD', date: '2026-12-09', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  addRecord(data, 'Transactions', base);
  addRecord(data, 'Transactions', { ...base, id: 'event', type: 'edit-expense', amountMinor: 200, relatedId: 'original:' + transactionFingerprint(base), createdAt: '2026-12-09T12:00:01.000Z', updatedAt: '2026-12-09T12:00:01.000Z' });
  const row = data.sheets.find(sheet => sheet.properties.title === 'Transactions').data[0].rowData[1];
  row.values[SHEET_COLUMNS.Transactions.indexOf('amountMinor')] = cell(999);
  assert.throws(() => parseSpreadsheet(data), /transaction history/);
});

test('budget changes retain a stable ID and deleted budgets disappear', () => {
  const data = spreadsheet();
  addRecord(data, 'Profile', sampleProfile());
  const id = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  const request = 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae';
  const base = { id, category: 'Food', limitMinor: 12500, currency: 'TTD', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  addRecord(data, 'Transactions', { id: 'transaction', type: 'expense', category: 'Food', amountMinor: 100, currency: 'TTD', date: '2026-12-09', createdAt: base.createdAt, updatedAt: base.updatedAt });
  addRecord(data, 'Budgets', base);
  addRecord(data, 'Budgets', { ...base, id: `budget-edit:${request}:${id}:${budgetFingerprint(base)}`, limitMinor: 20000, createdAt: '2026-12-09T12:00:01.000Z', updatedAt: '2026-12-09T12:00:01.000Z' });
  let records = parseSpreadsheet(data);
  assert.equal(records.Budgets[0].id, id);
  assert.equal(records.Budgets[0].limitMinor, 20000);
  addRecord(data, 'Budgets', { ...records.Budgets[0], id: `budget-delete:a52d1841-a28e-43c6-ae63-7c44828b3bed:${id}:${budgetFingerprint(records.Budgets[0])}`, createdAt: '2026-12-09T12:00:02.000Z', updatedAt: '2026-12-09T12:00:02.000Z' });
  records = parseSpreadsheet(data);
  assert.equal(records.Budgets.length, 0);
  assert.equal(records.BudgetEvents.length, 2);
  assert.equal(records.Transactions.length, 1);
});

test('manual changes to budget history are detected', () => {
  const data = spreadsheet();
  addRecord(data, 'Profile', sampleProfile());
  const id = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  const base = { id, category: 'Food', limitMinor: 12500, currency: 'TTD', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  addRecord(data, 'Budgets', base);
  addRecord(data, 'Budgets', { ...base, id: `budget-edit:dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae:${id}:${budgetFingerprint(base)}`, limitMinor: 20000, createdAt: '2026-12-09T12:00:01.000Z', updatedAt: '2026-12-09T12:00:01.000Z' });
  const row = data.sheets.find(sheet => sheet.properties.title === 'Budgets').data[0].rowData[1];
  row.values[SHEET_COLUMNS.Budgets.indexOf('limitMinor')] = cell(999);
  assert.throws(() => parseSpreadsheet(data), /budget history/);
});

test('goal progress changes and deletion project without adding an asset', () => {
  const data = spreadsheet(); addRecord(data, 'Profile', sampleProfile());
  const id = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  const base = { id, name: 'Emergency fund', targetMinor: 10000, progressMinor: 1000, currency: 'TTD', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  addRecord(data, 'Goals', base);
  addRecord(data, 'Goals', { ...base, id: `goal-edit:dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae:${id}:${goalFingerprint(base)}`, progressMinor: 2000, createdAt: '2026-12-09T12:00:01.000Z', updatedAt: '2026-12-09T12:00:01.000Z' });
  let records = parseSpreadsheet(data); assert.equal(records.Goals[0].progressMinor, 2000); assert.equal(records.Assets.length, 0);
  addRecord(data, 'Goals', { ...records.Goals[0], id: `goal-delete:a52d1841-a28e-43c6-ae63-7c44828b3bed:${id}:${goalFingerprint(records.Goals[0])}`, createdAt: '2026-12-09T12:00:02.000Z', updatedAt: '2026-12-09T12:00:02.000Z' });
  records = parseSpreadsheet(data); assert.equal(records.Goals.length, 0); assert.equal(records.GoalEvents.length, 2);
});

test('balance edits update the original asset without adding income', () => {
  const data = spreadsheet(); addRecord(data, 'Profile', sampleProfile());
  const id = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  const base = { id, name: 'Savings', kind: 'savings', balanceMinor: 10000, currency: 'TTD', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  addRecord(data, 'Assets', base);
  addRecord(data, 'Assets', { ...base, id: `balance-edit:dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae:${id}:${balanceFingerprint('Assets', base)}`, balanceMinor: 20000, createdAt: '2026-12-09T12:00:01.000Z', updatedAt: '2026-12-09T12:00:01.000Z' });
  const records = parseSpreadsheet(data); assert.equal(records.Assets[0].balanceMinor, 20000); assert.equal(records.Transactions.length, 0); assert.equal(records.BalanceEvents.length, 1);
});