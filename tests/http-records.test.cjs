const assert = require('node:assert/strict');
const test = require('node:test');
const { createRecordsHandler } = require('../server/http-records.cjs');
const { SpreadsheetDataError } = require('../server/google-sheets.cjs');
const { PRIVACY_VERSION } = require('../server/privacy-policy.cjs');

function response() {
  return { headers: {}, setHeader(name, value) { this.headers[name] = value; }, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
}

test('records are read only for the authenticated subject and never cached', async () => {
  let subject;
  const handler = createRecordsHandler({ auth: { getSession: async token => token === 'session' ? { google_subject: 'user-one', privacy_version: PRIVACY_VERSION } : null }, readRecords: async value => { subject = value; return { Transactions: [] }; } });
  const anonymous = response();
  await handler({ method: 'GET', headers: {} }, anonymous);
  assert.equal(anonymous.statusCode, 401);
  assert.equal(subject, undefined);
  const signedIn = response();
  await handler({ method: 'GET', headers: { cookie: '__Host-mm_session=session' }, query: { subject: 'user-two' } }, signedIn);
  assert.equal(subject, 'user-one');
  assert.equal(signedIn.headers['Cache-Control'], 'no-store');
  assert.deepEqual(signedIn.body, { privacyRequired: false, records: { Transactions: [] } });
});

test('invalid or inaccessible spreadsheets do not return data', async () => {
  const auth = { getSession: async () => ({ google_subject: 'user' }) };
  for (const [error, status] of [[new SpreadsheetDataError('private detail'), 409], [{ code: 404 }, 403], [{ response: { status: 403 } }, 403], [{ response: { data: { error: 'invalid_grant' } } }, 401], [new Error('private detail'), 503], [null, 503]]) {
    const handler = createRecordsHandler({ auth, readRecords: async () => { throw error; } });
    const res = response();
    await handler({ method: 'GET', headers: {} }, res);
    assert.equal(res.statusCode, status);
    assert.equal(JSON.stringify(res.body).includes('private detail'), false);
  }
});
