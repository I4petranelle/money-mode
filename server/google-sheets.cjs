const { createHash } = require('node:crypto');

const SHEET_COLUMNS = Object.freeze({
  Metadata: ['schemaVersion'],
  Profile: ['id', 'name', 'age', 'occupation', 'country', 'currency', 'housingStatus', 'monthlyNetIncomeMinor', 'createdAt', 'updatedAt'],
  Transactions: ['id', 'type', 'category', 'amountMinor', 'currency', 'description', 'date', 'relatedId', 'createdAt', 'updatedAt'],
  Budgets: ['id', 'category', 'limitMinor', 'currency', 'createdAt', 'updatedAt'],
  Assets: ['id', 'name', 'kind', 'balanceMinor', 'currency', 'createdAt', 'updatedAt'],
  Liabilities: ['id', 'name', 'kind', 'balanceMinor', 'currency', 'createdAt', 'updatedAt'],
  Goals: ['id', 'name', 'targetMinor', 'progressMinor', 'currency', 'createdAt', 'updatedAt'],
  Receivables: ['id', 'person', 'originalMinor', 'currency', 'dateRecorded', 'dueDate', 'createdAt', 'updatedAt'],
  Repayments: ['id', 'relatedId', 'type', 'principalMinor', 'interestMinor', 'currency', 'date', 'createdAt', 'updatedAt'],
  CheckIns: ['id', 'date', 'type', 'createdAt', 'updatedAt'],
  Rewards: ['id', 'type', 'value', 'date', 'createdAt', 'updatedAt']
});

async function createSpreadsheet(sheets) {
  const response = await sheets.spreadsheets.create({
    requestBody: {
      properties: { title: 'InBalance \u2013 My Finances' },
      sheets: Object.entries(SHEET_COLUMNS).map(([title, columns]) => ({
        properties: { title, gridProperties: { frozenRowCount: 1 } },
        data: [{ rowData: [
          { values: columns.map(column => ({ userEnteredValue: { stringValue: column } })) },
          ...(title === 'Metadata' ? [{ values: [{ userEnteredValue: { numberValue: 1 } }] }] : [])
        ] }]
      }))
    },
    fields: 'spreadsheetId,spreadsheetUrl'
  }, { retry: false });
  const { spreadsheetId, spreadsheetUrl } = response.data || {};
  if (typeof spreadsheetId !== 'string' || !spreadsheetId || typeof spreadsheetUrl !== 'string' || !spreadsheetUrl) {
    throw new Error('Google did not return a valid spreadsheet');
  }
  return { spreadsheetId, spreadsheetUrl };
}

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateRecord(record, title) {
  for (const [field, value] of Object.entries(record)) {
    if (value == null || value === '') continue;
    if (field.endsWith('Minor')) {
      if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid monetary amount');
    } else if (field === 'date' || field === 'dueDate' || field === 'dateRecorded') {
      if (!isCalendarDate(value)) throw new Error('Invalid calendar date');
    } else if (field === 'createdAt' || field === 'updatedAt') {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) throw new Error('Invalid timestamp');
    } else if (field === 'age') {
      if (!Number.isInteger(value) || value < 0 || value > 120) throw new Error('Invalid age');
    } else if (typeof value !== 'string' || value.length > 500) {
      throw new Error('Invalid spreadsheet value');
    }
  }
  if (!record.createdAt || !record.updatedAt) throw new Error('Record timestamps are required');
  if (Object.hasOwn(record, 'currency') && record.currency !== 'USD' && record.currency !== 'TTD') throw new Error('Invalid currency');
  const required = {
    Profile: ['name', 'age', 'occupation', 'country', 'currency', 'housingStatus'],
    Transactions: ['type', 'category', 'amountMinor', 'currency', 'date'],
    Budgets: ['category', 'limitMinor', 'currency'],
    Assets: ['name', 'kind', 'balanceMinor', 'currency'],
    Liabilities: ['name', 'kind', 'balanceMinor', 'currency'],
    Goals: ['name', 'targetMinor', 'progressMinor', 'currency'],
    Receivables: ['person', 'originalMinor', 'currency', 'dateRecorded'],
    Repayments: ['relatedId', 'type', 'principalMinor', 'interestMinor', 'currency', 'date'],
    CheckIns: ['date', 'type'],
    Rewards: ['type', 'value', 'date']
  };
  if (required[title].some(field => record[field] == null || record[field] === '' || (typeof record[field] === 'string' && !record[field].trim()))) throw new Error('Required record value is missing');
  for (const field of ['amountMinor', 'limitMinor', 'targetMinor', 'originalMinor', 'principalMinor']) {
    if (Object.hasOwn(record, field) && record[field] <= 0) throw new Error('Invalid monetary amount');
  }
  const allowedTypes = { Transactions: ['income', 'expense', 'repayment', 'edit-income', 'edit-expense', 'delete-income', 'delete-expense'], Repayments: ['debt', 'receivable'], CheckIns: ['activity', 'no_transactions'] };
  if (allowedTypes[title] && !allowedTypes[title].includes(record.type)) throw new Error('Invalid record type');
  if (title === 'Profile' && (!record.name || record.age == null || !record.occupation || !['United States', 'Trinidad & Tobago'].includes(record.country) || !['own', 'rent'].includes(record.housingStatus))) throw new Error('Invalid profile');
}

function parseSpreadsheet(spreadsheet) {
  if (!spreadsheet || !Array.isArray(spreadsheet.sheets)) throw new Error('Invalid spreadsheet structure');
  const found = new Map();
  for (const sheet of spreadsheet.sheets) {
    const title = sheet && sheet.properties && sheet.properties.title;
    if (!Object.hasOwn(SHEET_COLUMNS, title)) continue;
    if (found.has(title) || !Array.isArray(sheet.data) || sheet.data.length > 1) throw new Error('Invalid spreadsheet structure');
    const grid = sheet.data[0] || {};
    if ((grid.startRow || 0) !== 0 || (grid.startColumn || 0) !== 0 || (grid.rowData && !Array.isArray(grid.rowData))) throw new Error('Invalid spreadsheet structure');
    const rows = (grid.rowData || []).map(row => {
      if (!row || (row.values && !Array.isArray(row.values))) throw new Error('Invalid spreadsheet structure');
      return (row.values || []).map(cell => {
        const value = cell && cell.userEnteredValue;
        if (!value) return null;
        if (typeof value !== 'object' || Object.keys(value).length !== 1) throw new Error('Invalid spreadsheet cell');
        if (typeof value.stringValue === 'string') return value.stringValue;
        if (typeof value.numberValue === 'number' && Number.isFinite(value.numberValue)) return value.numberValue;
        if (typeof value.boolValue === 'boolean') return value.boolValue;
        throw new Error('Invalid spreadsheet cell');
      });
    });
    const columns = SHEET_COLUMNS[title];
    const header = rows.shift() || [];
    if (columns.some((column, index) => header[index] !== column) || header.slice(columns.length).some(value => value != null && value !== '')) {
      throw new Error('Spreadsheet headings have changed');
    }
    found.set(title, rows);
  }
  for (const title of Object.keys(SHEET_COLUMNS)) {
    if (!found.has(title)) throw new Error('Spreadsheet tab is missing');
  }
  const metadata = found.get('Metadata').filter(row => row.some(value => value != null && value !== ''));
  if (metadata.length !== 1 || metadata[0][0] !== 1 || metadata[0].slice(1).some(value => value != null && value !== '')) throw new Error('Unsupported spreadsheet version');
  const records = {};
  for (const [title, columns] of Object.entries(SHEET_COLUMNS)) {
    if (title === 'Metadata') continue;
    const ids = new Set();
    records[title] = found.get(title).filter(row => row.some(value => value != null && value !== '')).map(row => {
      if (row.slice(columns.length).some(value => value != null && value !== '')) throw new Error('Unexpected spreadsheet data');
      const record = Object.fromEntries(columns.map((column, index) => [column, row[index] ?? null]));
      if (typeof record.id !== 'string' || !record.id.trim() || ids.has(record.id)) throw new Error('Invalid or duplicate record ID');
      ids.add(record.id);
      validateRecord(record, title);
      return record;
    });
  }
  if (records.Profile.length > 1) throw new Error('Multiple profiles found');
  const currency = records.Profile[0] && records.Profile[0].currency;
  for (const rows of Object.values(records)) {
    for (const record of rows) {
      if (Object.hasOwn(record, 'currency') && record.currency !== currency) throw new Error('Financial records have mismatched currencies');
    }
  }
  const projected = projectTransactions(records.Transactions);
  records.Transactions = projected.transactions;
  records.TransactionEvents = projected.events;
  const budgets = projectBudgets(records.Budgets);
  records.Budgets = budgets.budgets;
  records.BudgetEvents = budgets.events;
  const goals = projectGoals(records.Goals);
  records.Goals = goals.goals;
  records.GoalEvents = goals.events;
  const assets = projectBalances('Assets', records.Assets), liabilities = projectBalances('Liabilities', records.Liabilities);
  records.Assets = assets.balances;
  records.Liabilities = liabilities.balances;
  records.BalanceEvents = assets.events.concat(liabilities.events);
  return records;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const BUDGET_EVENT = new RegExp('^budget-(edit|delete):(' + UUID + '):(' + UUID + '):([0-9a-f]{64})$');
const GOAL_EVENT = new RegExp('^goal-(edit|delete):(' + UUID + '):(' + UUID + '):([0-9a-f]{64})$');
const BALANCE_EVENT = new RegExp('^balance-(edit|delete):(' + UUID + '):(' + UUID + '):([0-9a-f]{64})$');

function budgetFingerprint(record) {
  const values = SHEET_COLUMNS.Budgets.map(column => record[column] == null || record[column] === '' ? null : record[column]);
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

function goalFingerprint(record) {
  const values = SHEET_COLUMNS.Goals.map(column => record[column] == null || record[column] === '' ? null : record[column]);
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

function balanceFingerprint(table, record) {
  const values = SHEET_COLUMNS[table].map(column => record[column] == null || record[column] === '' ? null : record[column]);
  return createHash('sha256').update(JSON.stringify([table, values])).digest('hex');
}

function projectBalances(table, rows) {
  const events = [], originals = [], requests = new Set();
  for (const row of rows) {
    const marker = BALANCE_EVENT.exec(row.id);
    if (!marker) {
      if (row.id.startsWith('balance-edit:') || row.id.startsWith('balance-delete:')) throw new Error('Invalid balance history');
      originals.push(row); continue;
    }
    if (requests.has(marker[2])) throw new Error('Invalid balance history');
    requests.add(marker[2]); events.push({ row, operation: marker[1], targetId: marker[3], fingerprint: marker[4] });
  }
  const current = new Map(originals.map(row => [row.id, row])), deleted = new Set();
  events.sort((first, second) => first.row.createdAt.localeCompare(second.row.createdAt) || first.row.id.localeCompare(second.row.id));
  for (const event of events) {
    const previous = current.get(event.targetId), row = event.row;
    if (!previous || deleted.has(event.targetId) || balanceFingerprint(table, previous) !== event.fingerprint || row.currency !== previous.currency || row.kind !== previous.kind || row.createdAt !== row.updatedAt || row.createdAt <= previous.updatedAt) throw new Error('Invalid balance history');
    if (event.operation === 'delete') {
      if (row.name !== previous.name || row.balanceMinor !== previous.balanceMinor) throw new Error('Invalid balance history');
      deleted.add(event.targetId);
    } else current.set(event.targetId, { ...row, id: previous.id, createdAt: previous.createdAt });
  }
  const balances = originals.filter(row => !deleted.has(row.id)).map(row => current.get(row.id)), names = new Set();
  for (const balance of balances) { const name = balance.name.trim().toLowerCase(); if (names.has(name)) throw new Error('Duplicate balance name'); names.add(name); }
  return { balances, events: events.map(event => event.row) };
}

function projectGoals(rows) {
  const events = [], originals = [], requests = new Set();
  for (const row of rows) {
    const marker = GOAL_EVENT.exec(row.id);
    if (!marker) {
      if (row.id.startsWith('goal-edit:') || row.id.startsWith('goal-delete:')) throw new Error('Invalid goal history');
      originals.push(row); continue;
    }
    if (requests.has(marker[2])) throw new Error('Invalid goal history');
    requests.add(marker[2]); events.push({ row, operation: marker[1], targetId: marker[3], fingerprint: marker[4] });
  }
  const current = new Map(originals.map(row => [row.id, row])), deleted = new Set();
  events.sort((first, second) => first.row.createdAt.localeCompare(second.row.createdAt) || first.row.id.localeCompare(second.row.id));
  for (const event of events) {
    const previous = current.get(event.targetId), row = event.row;
    if (!previous || deleted.has(event.targetId) || goalFingerprint(previous) !== event.fingerprint || row.currency !== previous.currency || row.createdAt !== row.updatedAt || row.createdAt <= previous.updatedAt) throw new Error('Invalid goal history');
    if (event.operation === 'delete') {
      if (row.name !== previous.name || row.targetMinor !== previous.targetMinor || row.progressMinor !== previous.progressMinor) throw new Error('Invalid goal history');
      deleted.add(event.targetId);
    } else current.set(event.targetId, { ...row, id: previous.id, createdAt: previous.createdAt });
  }
  const goals = originals.filter(row => !deleted.has(row.id)).map(row => current.get(row.id)), names = new Set();
  for (const goal of goals) { const name = goal.name.trim().toLowerCase(); if (names.has(name)) throw new Error('Duplicate goal name'); names.add(name); }
  return { goals, events: events.map(event => event.row) };
}

function projectBudgets(rows) {
  const events = [], originals = [], requests = new Set();
  for (const row of rows) {
    const marker = BUDGET_EVENT.exec(row.id);
    if (!marker) {
      if (row.id.startsWith('budget-edit:') || row.id.startsWith('budget-delete:')) throw new Error('Invalid budget history');
      originals.push(row);
      continue;
    }
    if (requests.has(marker[2])) throw new Error('Invalid budget history');
    requests.add(marker[2]);
    events.push({ row, operation: marker[1], targetId: marker[3], fingerprint: marker[4] });
  }
  const current = new Map(originals.map(row => [row.id, row])), deleted = new Set();
  events.sort((first, second) => first.row.createdAt.localeCompare(second.row.createdAt) || first.row.id.localeCompare(second.row.id));
  for (const event of events) {
    const previous = current.get(event.targetId), row = event.row;
    if (!previous || deleted.has(event.targetId) || budgetFingerprint(previous) !== event.fingerprint || row.currency !== previous.currency || row.createdAt !== row.updatedAt || row.createdAt <= previous.updatedAt) throw new Error('Invalid budget history');
    if (event.operation === 'delete') {
      if (row.category !== previous.category || row.limitMinor !== previous.limitMinor) throw new Error('Invalid budget history');
      deleted.add(event.targetId);
    } else current.set(event.targetId, { ...row, id: previous.id, createdAt: previous.createdAt });
  }
  const budgets = originals.filter(row => !deleted.has(row.id)).map(row => current.get(row.id));
  const categories = new Set();
  for (const budget of budgets) {
    const category = budget.category.trim().toLowerCase();
    if (categories.has(category)) throw new Error('Duplicate budget category');
    categories.add(category);
  }
  return { budgets, events: events.map(event => event.row) };
}

function projectTransactions(rows) {
  const events = rows.filter(row => /^(edit|delete)-(income|expense)$/.test(row.type));
  const originals = rows.filter(row => !/^(edit|delete)-(income|expense)$/.test(row.type));
  const current = new Map(originals.map(row => [row.id, row]));
  const deleted = new Set();
  events.sort((first, second) => first.createdAt.localeCompare(second.createdAt) || first.id.localeCompare(second.id));
  for (const event of events) {
    const separator = typeof event.relatedId === 'string' ? event.relatedId.lastIndexOf(':') : -1;
    const targetId = separator > 0 ? event.relatedId.slice(0, separator) : '';
    const fingerprint = separator > 0 ? event.relatedId.slice(separator + 1) : '';
    const previous = current.get(targetId);
    if (!previous || deleted.has(targetId) || !/^[0-9a-f]{64}$/.test(fingerprint) || transactionFingerprint(previous) !== fingerprint || !['income', 'expense'].includes(previous.type) || previous.relatedId || ['Money owed received', 'Loans & debt', 'Loan repayment'].includes(previous.category) || event.createdAt !== event.updatedAt || event.createdAt <= previous.updatedAt) throw new Error('Invalid transaction history');
    const [operation, type] = event.type.split('-');
    if (['Money owed received', 'Loans & debt', 'Loan repayment'].includes(event.category)) throw new Error('Invalid transaction history');
    if (operation === 'delete') {
      const fields = ['category', 'amountMinor', 'currency', 'description', 'date'];
      if (type !== previous.type || !fields.every(field => (event[field] ?? null) === (previous[field] ?? null))) throw new Error('Invalid transaction history');
      deleted.add(targetId);
    } else {
      current.set(targetId, { ...event, id: previous.id, type, relatedId: null, createdAt: previous.createdAt });
    }
  }
  return { transactions: originals.filter(row => !deleted.has(row.id)).map(row => current.get(row.id)), events };
}

function transactionFingerprint(record) {
  const values = SHEET_COLUMNS.Transactions.map(column => record[column] == null || record[column] === '' ? null : record[column]);
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

async function readSpreadsheet(sheets, spreadsheetId) {
  if (typeof spreadsheetId !== 'string' || !spreadsheetId) throw new Error('Spreadsheet ID is required');
  const response = await sheets.spreadsheets.get({
    spreadsheetId,
    includeGridData: true,
    fields: 'sheets(properties(title),data(startRow,startColumn,rowData(values(userEnteredValue))))'
  });
  try {
    return parseSpreadsheet(response.data);
  } catch {
    throw new SpreadsheetDataError('Spreadsheet contents need review');
  }
}

class SpreadsheetDataError extends Error {}

function matchesRecord(title, expected, actual) {
  return Boolean(actual) && SHEET_COLUMNS[title].every(column => {
    const normalize = value => value == null || value === '' ? null : value;
    return normalize(expected[column]) === normalize(actual[column]);
  });
}

module.exports = { createSpreadsheet, readSpreadsheet, parseSpreadsheet, validateRecord, matchesRecord, transactionFingerprint, budgetFingerprint, goalFingerprint, balanceFingerprint, SpreadsheetDataError, SHEET_COLUMNS };