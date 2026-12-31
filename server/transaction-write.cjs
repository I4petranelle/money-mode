const { readSpreadsheet, validateRecord, matchesRecord, transactionFingerprint, SHEET_COLUMNS } = require('./google-sheets.cjs');

class TransactionInputError extends Error {}
class TransactionConflictError extends Error {}

function prepareTransaction(input, currency) {
  const allowed = ['requestId', 'type', 'category', 'amountMinor', 'description', 'date'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) throw new TransactionInputError('Invalid transaction');
  if (typeof input.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(input.requestId)) throw new TransactionInputError('Invalid transaction ID');
  if (!['income', 'expense'].includes(input.type) || input.category === 'Money owed received' || input.category === 'Loans & debt' || input.category === 'Loan repayment') throw new TransactionInputError('Use the linked repayment flow');
  const now = new Date().toISOString();
  const record = Object.fromEntries(SHEET_COLUMNS.Transactions.map(key => [key, input[key] ?? null]));
  record.id = input.requestId;
  record.currency = currency;
  record.createdAt = now;
  record.updatedAt = now;
  try { validateRecord(record, 'Transactions'); } catch { throw new TransactionInputError('Invalid transaction'); }
  return record;
}

function createTransactionWriter({ store, cipher, makeSheets }) {
  return async function writeTransaction(subject, input) {
    prepareTransaction(input, 'TTD');
    const connection = await store.claimWrite(subject);
    if (!connection) throw new TransactionConflictError('Spreadsheet is busy or unavailable');
    let writing = false;
    try {
      const token = cipher.decrypt(connection.encrypted_refresh_token, subject);
      const sheets = makeSheets(token);
      const existing = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (existing.Profile.length !== 1) throw new TransactionConflictError('Profile setup is required');
      const record = prepareTransaction(input, existing.Profile[0].currency);
      if (existing.TransactionEvents.some(event => event.id === record.id)) throw new TransactionConflictError('Transaction ID already used');
      const previous = existing.Transactions.find(transaction => transaction.id === record.id);
      if (!previous && existing.TransactionEvents.some(event => event.relatedId.slice(0, event.relatedId.lastIndexOf(':')) === record.id)) throw new TransactionConflictError('Transaction ID already used');
      if (previous) {
        const fields = ['type', 'category', 'amountMinor', 'currency', 'description', 'date', 'relatedId'];
        if (!fields.every(field => (previous[field] || null) === (record[field] || null))) throw new TransactionConflictError('Transaction ID already used');
        await store.finishWrite(subject);
        return previous;
      }
      writing = true;
      await sheets.spreadsheets.values.append({
        spreadsheetId: connection.spreadsheet_id,
        range: 'Transactions!A1',
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [SHEET_COLUMNS.Transactions.map(key => record[key] ?? '')] }
      }, { retry: false });
      const confirmed = await readSpreadsheet(sheets, connection.spreadsheet_id);
      const saved = confirmed.Transactions.find(transaction => transaction.id === record.id);
      if (!matchesRecord('Transactions', record, saved)) throw new Error('Transaction could not be confirmed');
      await store.finishWrite(subject);
      return record;
    } catch (error) {
      if (writing) await store.markWriteUncertain(subject).catch(() => {});
      else await store.finishWrite(subject).catch(() => {});
      throw error;
    }
  };
}

const IMPORT_CHUNK_SIZE = 100;
const MAX_IMPORT_REQUEST_BYTES = 1800000;

function createImportTransactionWriter({ store, cipher, makeSheets }) {
  return async function writeImportTransactions(subject, importId, inputs, profileCurrency) {
    if (!Array.isArray(inputs) || !inputs.length || inputs.length > 500 || new Set(inputs.map(input => input.requestId)).size !== inputs.length) throw new TransactionInputError('Invalid import transactions');
    inputs.forEach(input => prepareTransaction(input, profileCurrency));
    const connection = await store.getPreparedImportWrite(subject, importId, inputs.map(input => input.requestId));
    if (!connection) throw new TransactionConflictError('Spreadsheet is busy or unavailable');
    let writing = false;
    try {
      const sheets = makeSheets(cipher.decrypt(connection.encrypted_refresh_token, subject));
      const existing = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (existing.Profile.length !== 1 || existing.Profile[0].currency !== profileCurrency) throw new TransactionConflictError('Profile currency changed');
      const records = inputs.map(input => prepareTransaction(input, profileCurrency));
      const fields = ['type', 'category', 'amountMinor', 'currency', 'description', 'date', 'relatedId'];
      const remaining = records.filter(record => {
        if (existing.TransactionEvents.some(event => event.id === record.id || event.relatedId.slice(0, event.relatedId.lastIndexOf(':')) === record.id)) throw new TransactionConflictError('Transaction ID already used');
        const previous = existing.Transactions.find(transaction => transaction.id === record.id);
        if (previous && !fields.every(field => (previous[field] || null) === (record[field] || null))) throw new TransactionConflictError('Transaction ID already used');
        return !previous;
      });
      if (remaining.length) {
        const metadata = await sheets.spreadsheets.get({ spreadsheetId: connection.spreadsheet_id, fields: 'sheets(properties(sheetId,title))' });
        const transactionSheet = (metadata.data.sheets || []).find(sheet => sheet.properties && sheet.properties.title === 'Transactions');
        if (!transactionSheet || !Number.isInteger(transactionSheet.properties.sheetId)) throw new TransactionConflictError('Transactions sheet is unavailable');
        const rows = remaining.map(record => ({
          values: SHEET_COLUMNS.Transactions.map(key => {
            const value = record[key];
            return value == null || value === '' ? {} : { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } };
          })
        }));
        const requests = [];
        for (let index = 0; index < rows.length; index += IMPORT_CHUNK_SIZE) {
          requests.push({ appendCells: { sheetId: transactionSheet.properties.sheetId, rows: rows.slice(index, index + IMPORT_CHUNK_SIZE), fields: 'userEnteredValue' } });
        }
        const requestBody = { requests };
        if (Buffer.byteLength(JSON.stringify(requestBody), 'utf8') > MAX_IMPORT_REQUEST_BYTES) throw new TransactionInputError('Statement transactions are too large to import together.');
        if (!await store.startImportWrite(subject, importId)) throw new TransactionConflictError('Import was cancelled before saving');
        writing = true;
        await sheets.spreadsheets.batchUpdate({ spreadsheetId: connection.spreadsheet_id, requestBody }, { retry: false });
        const confirmed = await readSpreadsheet(sheets, connection.spreadsheet_id);
        if (!records.every(record => matchesRecord('Transactions', record, confirmed.Transactions.find(transaction => transaction.id === record.id)))) throw new Error('Statement transactions could not be confirmed');
      }
      if (!await store.finishImportWrite(subject, importId, writing ? 'sending' : 'preparing')) throw new TransactionConflictError('Import state changed');
      return records.map(record => record.id);
    } catch (error) {
      if (writing) await store.markImportWriteUncertain(subject, importId);
      else await store.finishImportWrite(subject, importId, 'preparing');
      throw error;
    }
  };
}

const IMPORT_RECOVERY_WAIT_MS = 5 * 60 * 1000;

function createImportRecovery({ store, readRecords, now = Date.now }) {
  return async function recoverImport(subject) {
    const pending = await store.getImportWrite(subject);
    if (!pending) return { status: 'none' };
    if (!pending.import_write_id) return { status: pending.write_status === 'needs_review' ? 'needs_review' : pending.write_status === 'in_progress' ? 'pending' : 'none' };
    const ids = pending.import_write_ids;
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')) throw new Error('Invalid import recovery state');
    const records = await readRecords(subject);
    if (!records || !Array.isArray(records.Transactions)) throw new Error('Import recovery records unavailable');
    const found = ids.filter(id => records.Transactions.some(transaction => transaction.id === id)).length;
    if (found && found !== ids.length) return { status: 'needs_review' };
    const phase = pending.import_write_phase;
    const started = Date.parse(pending.import_write_started_at);
    if (found === ids.length || (found === 0 && (phase === 'preparing' || (phase === 'sending' && Number.isFinite(started) && now() - started >= IMPORT_RECOVERY_WAIT_MS)))) {
      if (await store.finishImportWrite(subject, pending.import_write_id, phase)) return { status: found ? 'saved' : 'not_saved', ids };
    }
    return { status: 'pending' };
  };
}

function prepareMutation(input) {
  const allowed = ['requestId', 'operation', 'expected', 'replacement'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key)) || !['edit', 'delete'].includes(input.operation)) throw new TransactionInputError('Invalid transaction change');
  const expected = input.expected;
  if (!expected || typeof expected !== 'object' || Array.isArray(expected) || Object.keys(expected).some(key => !SHEET_COLUMNS.Transactions.includes(key))) throw new TransactionInputError('Invalid transaction change');
  if (typeof expected.id !== 'string' || !expected.id || expected.relatedId || !['income', 'expense'].includes(expected.type) || ['Money owed received', 'Loans & debt', 'Loan repayment'].includes(expected.category)) throw new TransactionInputError('Linked transactions cannot be changed here');
  try { validateRecord(expected, 'Transactions'); } catch { throw new TransactionInputError('Invalid transaction change'); }
  if (input.operation === 'delete' && input.replacement != null) throw new TransactionInputError('Invalid transaction change');
  const values = input.operation === 'edit' ? input.replacement : { type: expected.type, category: expected.category, amountMinor: expected.amountMinor, description: expected.description, date: expected.date };
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new TransactionInputError('Invalid transaction change');
  const record = prepareTransaction({ ...values, requestId: input.requestId }, expected.currency);
  if (record.id === expected.id) throw new TransactionInputError('Invalid transaction ID');
  record.type = input.operation + '-' + record.type;
  record.relatedId = expected.id + ':' + transactionFingerprint(expected);
  return record;
}

function createTransactionMutator({ store, cipher, makeSheets }) {
  return async function mutateTransaction(subject, input) {
    prepareMutation(input);
    const connection = await store.claimWrite(subject);
    if (!connection) throw new TransactionConflictError('Spreadsheet is busy or unavailable');
    let writing = false;
    try {
      const sheets = makeSheets(cipher.decrypt(connection.encrypted_refresh_token, subject));
      const existing = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (existing.Profile.length !== 1 || input.expected.currency !== existing.Profile[0].currency) throw new TransactionConflictError('Profile setup is required');
      const event = prepareMutation(input);
      const priorEvent = existing.TransactionEvents.find(item => item.id === event.id);
      if (priorEvent) {
        const fields = ['id', 'type', 'category', 'amountMinor', 'currency', 'description', 'date', 'relatedId'];
        if (!fields.every(field => (priorEvent[field] ?? null) === (event[field] ?? null))) throw new TransactionConflictError('Transaction ID already used');
        await store.finishWrite(subject);
        return { id: priorEvent.id };
      }
      if (existing.Transactions.some(item => item.id === event.id)) throw new TransactionConflictError('Transaction ID already used');
      const current = existing.Transactions.find(item => item.id === input.expected.id);
      if (!matchesRecord('Transactions', input.expected, current)) throw new TransactionConflictError('Transaction has changed');
      const timestamp = new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1)).toISOString();
      event.createdAt = timestamp;
      event.updatedAt = timestamp;
      writing = true;
      await sheets.spreadsheets.values.append({
        spreadsheetId: connection.spreadsheet_id,
        range: 'Transactions!A1',
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [SHEET_COLUMNS.Transactions.map(key => event[key] ?? '')] }
      }, { retry: false });
      const confirmed = await readSpreadsheet(sheets, connection.spreadsheet_id);
      const saved = confirmed.TransactionEvents.find(item => item.id === event.id);
      if (!matchesRecord('Transactions', event, saved)) throw new Error('Transaction change could not be confirmed');
      const result = confirmed.Transactions.find(item => item.id === input.expected.id);
      if (input.operation === 'delete' ? Boolean(result) : !result || result.updatedAt !== timestamp) throw new Error('Transaction change could not be confirmed');
      await store.finishWrite(subject);
      return { id: event.id };
    } catch (error) {
      if (writing) await store.markWriteUncertain(subject).catch(() => {});
      else await store.finishWrite(subject).catch(() => {});
      throw error;
    }
  };
}

module.exports = { createTransactionWriter, createImportTransactionWriter, createImportRecovery, createTransactionMutator, prepareTransaction, prepareMutation, TransactionInputError, TransactionConflictError, IMPORT_CHUNK_SIZE, IMPORT_RECOVERY_WAIT_MS };