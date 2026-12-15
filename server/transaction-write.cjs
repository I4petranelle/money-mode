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

module.exports = { createTransactionWriter, createTransactionMutator, prepareTransaction, prepareMutation, TransactionInputError, TransactionConflictError };