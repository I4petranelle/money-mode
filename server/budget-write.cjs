const { readSpreadsheet, validateRecord, matchesRecord, budgetFingerprint, SHEET_COLUMNS } = require('./google-sheets.cjs');

class BudgetInputError extends Error {}
class BudgetConflictError extends Error {}

function prepareBudget(input, currency) {
  const allowed = ['requestId', 'category', 'limitMinor'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) throw new BudgetInputError('Invalid budget');
  if (typeof input.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(input.requestId)) throw new BudgetInputError('Invalid budget ID');
  if (typeof input.category !== 'string' || input.category !== input.category.trim()) throw new BudgetInputError('Invalid category');
  const now = new Date().toISOString();
  const record = { id: input.requestId, category: input.category, limitMinor: input.limitMinor, currency, createdAt: now, updatedAt: now };
  try { validateRecord(record, 'Budgets'); } catch { throw new BudgetInputError('Invalid budget'); }
  return record;
}

function createBudgetWriter({ store, cipher, makeSheets }) {
  return async function writeBudget(subject, input) {
    prepareBudget(input, 'TTD');
    const connection = await store.claimWrite(subject);
    if (!connection) throw new BudgetConflictError('Spreadsheet is busy or unavailable');
    let writing = false;
    try {
      const sheets = makeSheets(cipher.decrypt(connection.encrypted_refresh_token, subject));
      const existing = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (existing.Profile.length !== 1) throw new BudgetConflictError('Profile setup is required');
      const record = prepareBudget(input, existing.Profile[0].currency);
      if (existing.BudgetEvents.some(event => event.id.split(':')[1] === record.id)) throw new BudgetConflictError('Budget ID already used');
      const previous = existing.Budgets.find(budget => budget.id === record.id);
      if (!previous && existing.BudgetEvents.some(event => event.id.split(':')[2] === record.id)) throw new BudgetConflictError('Budget ID already used');
      if (previous) {
        if (previous.category !== record.category || previous.limitMinor !== record.limitMinor || previous.currency !== record.currency) throw new BudgetConflictError('Budget ID already used');
        await store.finishWrite(subject);
        return previous;
      }
      if (existing.Budgets.some(budget => budget.category.trim().toLowerCase() === record.category.toLowerCase())) throw new BudgetConflictError('Category already has a budget');
      writing = true;
      await sheets.spreadsheets.values.append({
        spreadsheetId: connection.spreadsheet_id,
        range: 'Budgets!A1',
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [SHEET_COLUMNS.Budgets.map(key => record[key] ?? '')] }
      }, { retry: false });
      const confirmed = await readSpreadsheet(sheets, connection.spreadsheet_id);
      const saved = confirmed.Budgets.find(budget => budget.id === record.id);
      if (!matchesRecord('Budgets', record, saved) || confirmed.Budgets.filter(budget => budget.category.trim().toLowerCase() === record.category.toLowerCase()).length !== 1) throw new Error('Budget could not be confirmed');
      await store.finishWrite(subject);
      return record;
    } catch (error) {
      if (writing) await store.markWriteUncertain(subject).catch(() => {});
      else await store.finishWrite(subject).catch(() => {});
      throw error;
    }
  };
}

function prepareBudgetMutation(input) {
  const allowed = ['requestId', 'operation', 'expected', 'replacement'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key)) || !['edit', 'delete'].includes(input.operation)) throw new BudgetInputError('Invalid budget change');
  const expected = input.expected;
  if (!expected || typeof expected !== 'object' || Array.isArray(expected) || Object.keys(expected).some(key => !SHEET_COLUMNS.Budgets.includes(key))) throw new BudgetInputError('Invalid budget change');
  if (typeof expected.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(expected.id)) throw new BudgetInputError('Invalid budget ID');
  try { validateRecord(expected, 'Budgets'); } catch { throw new BudgetInputError('Invalid budget change'); }
  if (input.operation === 'delete' && input.replacement != null) throw new BudgetInputError('Invalid budget change');
  const values = input.operation === 'edit' ? input.replacement : { category: expected.category, limitMinor: expected.limitMinor };
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new BudgetInputError('Invalid budget change');
  const record = prepareBudget({ ...values, requestId: input.requestId }, expected.currency);
  if (record.id === expected.id) throw new BudgetInputError('Invalid budget ID');
  record.id = `budget-${input.operation}:${input.requestId}:${expected.id}:${budgetFingerprint(expected)}`;
  return record;
}

function createBudgetMutator({ store, cipher, makeSheets }) {
  return async function mutateBudget(subject, input) {
    prepareBudgetMutation(input);
    const connection = await store.claimWrite(subject);
    if (!connection) throw new BudgetConflictError('Spreadsheet is busy or unavailable');
    let writing = false;
    try {
      const sheets = makeSheets(cipher.decrypt(connection.encrypted_refresh_token, subject));
      const existing = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (existing.Profile.length !== 1 || input.expected.currency !== existing.Profile[0].currency) throw new BudgetConflictError('Profile setup is required');
      const event = prepareBudgetMutation(input);
      const priorEvent = existing.BudgetEvents.find(item => item.id.split(':')[1] === input.requestId);
      if (priorEvent) {
        if (priorEvent.id !== event.id || priorEvent.category !== event.category || priorEvent.limitMinor !== event.limitMinor || priorEvent.currency !== event.currency) throw new BudgetConflictError('Budget ID already used');
        await store.finishWrite(subject);
        return { id: input.requestId };
      }
      if (existing.Budgets.some(item => item.id === input.requestId) || existing.BudgetEvents.some(item => item.id.split(':')[2] === input.requestId)) throw new BudgetConflictError('Budget ID already used');
      const current = existing.Budgets.find(item => item.id === input.expected.id);
      if (!matchesRecord('Budgets', input.expected, current)) throw new BudgetConflictError('Budget has changed');
      if (input.operation === 'edit' && existing.Budgets.some(item => item.id !== current.id && item.category.trim().toLowerCase() === event.category.toLowerCase())) throw new BudgetConflictError('Category already has a budget');
      const timestamp = new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1)).toISOString();
      event.createdAt = timestamp;
      event.updatedAt = timestamp;
      writing = true;
      await sheets.spreadsheets.values.append({
        spreadsheetId: connection.spreadsheet_id, range: 'Budgets!A1', valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [SHEET_COLUMNS.Budgets.map(key => event[key] ?? '')] }
      }, { retry: false });
      const confirmed = await readSpreadsheet(sheets, connection.spreadsheet_id);
      const saved = confirmed.BudgetEvents.find(item => item.id === event.id);
      if (!matchesRecord('Budgets', event, saved)) throw new Error('Budget change could not be confirmed');
      const result = confirmed.Budgets.find(item => item.id === current.id);
      if (input.operation === 'delete' ? Boolean(result) : !result || result.updatedAt !== timestamp) throw new Error('Budget change could not be confirmed');
      await store.finishWrite(subject);
      return { id: input.requestId };
    } catch (error) {
      if (writing) await store.markWriteUncertain(subject).catch(() => {});
      else await store.finishWrite(subject).catch(() => {});
      throw error;
    }
  };
}

module.exports = { createBudgetWriter, createBudgetMutator, prepareBudget, prepareBudgetMutation, BudgetInputError, BudgetConflictError };