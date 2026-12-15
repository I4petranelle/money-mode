const { readSpreadsheet, validateRecord, matchesRecord, balanceFingerprint, SHEET_COLUMNS } = require('./google-sheets.cjs');

class BalanceInputError extends Error {}
class BalanceConflictError extends Error {}

function prepareBalance(input, currency) {
  const allowed = ['requestId', 'name', 'kind', 'balanceMinor'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) throw new BalanceInputError('Invalid balance');
  if (typeof input.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(input.requestId)) throw new BalanceInputError('Invalid balance ID');
  if (typeof input.name !== 'string' || input.name !== input.name.trim() || !['savings', 'asset', 'loan', 'debt'].includes(input.kind)) throw new BalanceInputError('Invalid balance');
  const table = ['savings', 'asset'].includes(input.kind) ? 'Assets' : 'Liabilities';
  const now = new Date().toISOString();
  const record = { id: input.requestId, name: input.name, kind: input.kind, balanceMinor: input.balanceMinor, currency, createdAt: now, updatedAt: now };
  try { validateRecord(record, table); } catch { throw new BalanceInputError('Invalid balance'); }
  return { table, record };
}

function createBalanceWriter({ store, cipher, makeSheets }) {
  return async function writeBalance(subject, input) {
    prepareBalance(input, 'TTD');
    const connection = await store.claimWrite(subject);
    if (!connection) throw new BalanceConflictError('Spreadsheet is busy or unavailable');
    let writing = false;
    try {
      const sheets = makeSheets(cipher.decrypt(connection.encrypted_refresh_token, subject));
      const existing = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (existing.Profile.length !== 1) throw new BalanceConflictError('Profile setup is required');
      const { table, record } = prepareBalance(input, existing.Profile[0].currency);
      if (existing.BalanceEvents.some(event => event.id.split(':')[1] === record.id)) throw new BalanceConflictError('Balance ID already used');
      const previous = existing.Assets.concat(existing.Liabilities).find(balance => balance.id === record.id);
      if (!previous && existing.BalanceEvents.some(event => event.id.split(':')[2] === record.id)) throw new BalanceConflictError('Balance ID already used');
      if (previous) {
        if (previous.name !== record.name || previous.kind !== record.kind || previous.balanceMinor !== record.balanceMinor || previous.currency !== record.currency) throw new BalanceConflictError('Balance ID already used');
        await store.finishWrite(subject);
        return previous;
      }
      if (existing[table].some(balance => balance.name.trim().toLowerCase() === record.name.toLowerCase())) throw new BalanceConflictError('Balance name already exists');
      writing = true;
      await sheets.spreadsheets.values.append({
        spreadsheetId: connection.spreadsheet_id, range: `${table}!A1`, valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [SHEET_COLUMNS[table].map(key => record[key] ?? '')] }
      }, { retry: false });
      const confirmed = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (!matchesRecord(table, record, confirmed[table].find(balance => balance.id === record.id))) throw new Error('Balance could not be confirmed');
      await store.finishWrite(subject);
      return record;
    } catch (error) {
      if (writing) await store.markWriteUncertain(subject).catch(() => {});
      else await store.finishWrite(subject).catch(() => {});
      throw error;
    }
  };
}

function prepareBalanceMutation(input) {
  const allowed = ['requestId', 'operation', 'expected', 'replacement'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key)) || !['edit', 'delete'].includes(input.operation)) throw new BalanceInputError('Invalid balance change');
  const expected = input.expected;
  if (!expected || typeof expected !== 'object' || Array.isArray(expected) || Object.keys(expected).some(key => !SHEET_COLUMNS.Assets.includes(key))) throw new BalanceInputError('Invalid balance change');
  if (typeof expected.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(expected.id)) throw new BalanceInputError('Invalid balance ID');
  const table = ['savings', 'asset'].includes(expected.kind) ? 'Assets' : ['loan', 'debt'].includes(expected.kind) ? 'Liabilities' : null;
  if (!table) throw new BalanceInputError('Invalid balance change');
  try { validateRecord(expected, table); } catch { throw new BalanceInputError('Invalid balance change'); }
  if (input.operation === 'delete' && input.replacement != null) throw new BalanceInputError('Invalid balance change');
  const values = input.operation === 'edit' ? input.replacement : { name: expected.name, kind: expected.kind, balanceMinor: expected.balanceMinor };
  if (!values || typeof values !== 'object' || Array.isArray(values) || values.kind !== expected.kind) throw new BalanceInputError('Invalid balance change');
  const prepared = prepareBalance({ ...values, requestId: input.requestId }, expected.currency);
  if (prepared.record.id === expected.id || prepared.table !== table) throw new BalanceInputError('Invalid balance ID');
  prepared.record.id = `balance-${input.operation}:${input.requestId}:${expected.id}:${balanceFingerprint(table, expected)}`;
  return prepared;
}

function createBalanceMutator({ store, cipher, makeSheets }) {
  return async function mutateBalance(subject, input) {
    prepareBalanceMutation(input);
    const connection = await store.claimWrite(subject);
    if (!connection) throw new BalanceConflictError('Spreadsheet is busy or unavailable');
    let writing = false;
    try {
      const sheets = makeSheets(cipher.decrypt(connection.encrypted_refresh_token, subject));
      const existing = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (existing.Profile.length !== 1 || input.expected.currency !== existing.Profile[0].currency) throw new BalanceConflictError('Profile setup is required');
      const { table, record: event } = prepareBalanceMutation(input), priorEvent = existing.BalanceEvents.find(item => item.id.split(':')[1] === input.requestId);
      if (priorEvent) {
        if (priorEvent.id !== event.id || priorEvent.name !== event.name || priorEvent.kind !== event.kind || priorEvent.balanceMinor !== event.balanceMinor || priorEvent.currency !== event.currency) throw new BalanceConflictError('Balance ID already used');
        await store.finishWrite(subject); return { id: input.requestId };
      }
      if (existing.Assets.concat(existing.Liabilities).some(item => item.id === input.requestId) || existing.BalanceEvents.some(item => item.id.split(':')[2] === input.requestId)) throw new BalanceConflictError('Balance ID already used');
      const current = existing[table].find(item => item.id === input.expected.id);
      if (!matchesRecord(table, input.expected, current)) throw new BalanceConflictError('Balance has changed');
      if (input.operation === 'delete' && table === 'Liabilities' && existing.Repayments.some(item => item.type === 'debt' && item.relatedId === current.id)) throw new BalanceConflictError('Debt has linked repayments');
      if (input.operation === 'edit' && existing[table].some(item => item.id !== current.id && item.name.trim().toLowerCase() === event.name.toLowerCase())) throw new BalanceConflictError('Balance name already exists');
      const timestamp = new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1)).toISOString(); event.createdAt = timestamp; event.updatedAt = timestamp;
      writing = true;
      await sheets.spreadsheets.values.append({ spreadsheetId: connection.spreadsheet_id, range: `${table}!A1`, valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS', requestBody: { values: [SHEET_COLUMNS[table].map(key => event[key] ?? '')] } }, { retry: false });
      const confirmed = await readSpreadsheet(sheets, connection.spreadsheet_id), saved = confirmed.BalanceEvents.find(item => item.id === event.id), result = confirmed[table].find(item => item.id === current.id);
      if (!matchesRecord(table, event, saved) || (input.operation === 'delete' ? Boolean(result) : !result || result.updatedAt !== timestamp)) throw new Error('Balance change could not be confirmed');
      await store.finishWrite(subject); return { id: input.requestId };
    } catch (error) {
      if (writing) await store.markWriteUncertain(subject).catch(() => {}); else await store.finishWrite(subject).catch(() => {});
      throw error;
    }
  };
}

module.exports = { createBalanceWriter, createBalanceMutator, prepareBalance, prepareBalanceMutation, BalanceInputError, BalanceConflictError };