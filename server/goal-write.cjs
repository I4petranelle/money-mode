const { readSpreadsheet, validateRecord, matchesRecord, goalFingerprint, SHEET_COLUMNS } = require('./google-sheets.cjs');

class GoalInputError extends Error {}
class GoalConflictError extends Error {}

function prepareGoal(input, currency) {
  const allowed = ['requestId', 'name', 'targetMinor', 'progressMinor'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) throw new GoalInputError('Invalid goal');
  if (typeof input.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(input.requestId)) throw new GoalInputError('Invalid goal ID');
  if (typeof input.name !== 'string' || input.name !== input.name.trim()) throw new GoalInputError('Invalid goal');
  const now = new Date().toISOString();
  const record = { id: input.requestId, name: input.name, targetMinor: input.targetMinor, progressMinor: input.progressMinor, currency, createdAt: now, updatedAt: now };
  try { validateRecord(record, 'Goals'); } catch { throw new GoalInputError('Invalid goal'); }
  return record;
}

function createGoalWriter({ store, cipher, makeSheets }) {
  return async function writeGoal(subject, input) {
    prepareGoal(input, 'TTD');
    const connection = await store.claimWrite(subject);
    if (!connection) throw new GoalConflictError('Spreadsheet is busy or unavailable');
    let writing = false;
    try {
      const sheets = makeSheets(cipher.decrypt(connection.encrypted_refresh_token, subject));
      const existing = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (existing.Profile.length !== 1) throw new GoalConflictError('Profile setup is required');
      const record = prepareGoal(input, existing.Profile[0].currency);
      if (existing.GoalEvents.some(event => event.id.split(':')[1] === record.id)) throw new GoalConflictError('Goal ID already used');
      const previous = existing.Goals.find(goal => goal.id === record.id);
      if (!previous && existing.GoalEvents.some(event => event.id.split(':')[2] === record.id)) throw new GoalConflictError('Goal ID already used');
      if (previous) {
        if (previous.name !== record.name || previous.targetMinor !== record.targetMinor || previous.progressMinor !== record.progressMinor || previous.currency !== record.currency) throw new GoalConflictError('Goal ID already used');
        await store.finishWrite(subject);
        return previous;
      }
      if (existing.Goals.some(goal => goal.name.trim().toLowerCase() === record.name.toLowerCase())) throw new GoalConflictError('Goal name already exists');
      writing = true;
      await sheets.spreadsheets.values.append({
        spreadsheetId: connection.spreadsheet_id, range: 'Goals!A1', valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [SHEET_COLUMNS.Goals.map(key => record[key] ?? '')] }
      }, { retry: false });
      const confirmed = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (!matchesRecord('Goals', record, confirmed.Goals.find(goal => goal.id === record.id))) throw new Error('Goal could not be confirmed');
      await store.finishWrite(subject);
      return record;
    } catch (error) {
      if (writing) await store.markWriteUncertain(subject).catch(() => {});
      else await store.finishWrite(subject).catch(() => {});
      throw error;
    }
  };
}

function prepareGoalMutation(input) {
  const allowed = ['requestId', 'operation', 'expected', 'replacement'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key)) || !['edit', 'delete'].includes(input.operation)) throw new GoalInputError('Invalid goal change');
  const expected = input.expected;
  if (!expected || typeof expected !== 'object' || Array.isArray(expected) || Object.keys(expected).some(key => !SHEET_COLUMNS.Goals.includes(key))) throw new GoalInputError('Invalid goal change');
  if (typeof expected.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(expected.id)) throw new GoalInputError('Invalid goal ID');
  try { validateRecord(expected, 'Goals'); } catch { throw new GoalInputError('Invalid goal change'); }
  if (input.operation === 'delete' && input.replacement != null) throw new GoalInputError('Invalid goal change');
  const values = input.operation === 'edit' ? input.replacement : { name: expected.name, targetMinor: expected.targetMinor, progressMinor: expected.progressMinor };
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new GoalInputError('Invalid goal change');
  const record = prepareGoal({ ...values, requestId: input.requestId }, expected.currency);
  if (record.id === expected.id) throw new GoalInputError('Invalid goal ID');
  record.id = `goal-${input.operation}:${input.requestId}:${expected.id}:${goalFingerprint(expected)}`;
  return record;
}

function createGoalMutator({ store, cipher, makeSheets }) {
  return async function mutateGoal(subject, input) {
    prepareGoalMutation(input);
    const connection = await store.claimWrite(subject);
    if (!connection) throw new GoalConflictError('Spreadsheet is busy or unavailable');
    let writing = false;
    try {
      const sheets = makeSheets(cipher.decrypt(connection.encrypted_refresh_token, subject));
      const existing = await readSpreadsheet(sheets, connection.spreadsheet_id);
      if (existing.Profile.length !== 1 || input.expected.currency !== existing.Profile[0].currency) throw new GoalConflictError('Profile setup is required');
      const event = prepareGoalMutation(input), priorEvent = existing.GoalEvents.find(item => item.id.split(':')[1] === input.requestId);
      if (priorEvent) {
        if (priorEvent.id !== event.id || priorEvent.name !== event.name || priorEvent.targetMinor !== event.targetMinor || priorEvent.progressMinor !== event.progressMinor || priorEvent.currency !== event.currency) throw new GoalConflictError('Goal ID already used');
        await store.finishWrite(subject); return { id: input.requestId };
      }
      if (existing.Goals.some(item => item.id === input.requestId) || existing.GoalEvents.some(item => item.id.split(':')[2] === input.requestId)) throw new GoalConflictError('Goal ID already used');
      const current = existing.Goals.find(item => item.id === input.expected.id);
      if (!matchesRecord('Goals', input.expected, current)) throw new GoalConflictError('Goal has changed');
      if (input.operation === 'edit' && existing.Goals.some(item => item.id !== current.id && item.name.trim().toLowerCase() === event.name.toLowerCase())) throw new GoalConflictError('Goal name already exists');
      const timestamp = new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1)).toISOString(); event.createdAt = timestamp; event.updatedAt = timestamp;
      writing = true;
      await sheets.spreadsheets.values.append({ spreadsheetId: connection.spreadsheet_id, range: 'Goals!A1', valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS', requestBody: { values: [SHEET_COLUMNS.Goals.map(key => event[key] ?? '')] } }, { retry: false });
      const confirmed = await readSpreadsheet(sheets, connection.spreadsheet_id), saved = confirmed.GoalEvents.find(item => item.id === event.id), result = confirmed.Goals.find(item => item.id === current.id);
      if (!matchesRecord('Goals', event, saved) || (input.operation === 'delete' ? Boolean(result) : !result || result.updatedAt !== timestamp)) throw new Error('Goal change could not be confirmed');
      await store.finishWrite(subject); return { id: input.requestId };
    } catch (error) {
      if (writing) await store.markWriteUncertain(subject).catch(() => {}); else await store.finishWrite(subject).catch(() => {});
      throw error;
    }
  };
}

module.exports = { createGoalWriter, createGoalMutator, prepareGoal, prepareGoalMutation, GoalInputError, GoalConflictError };