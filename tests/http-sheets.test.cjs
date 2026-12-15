const assert = require('node:assert/strict');
const test = require('node:test');
const { createSheetsHandler } = require('../server/http-sheets.cjs');

function response() {
  return { headers: {}, setHeader(name, value) { this.headers[name] = value; }, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
}

test('only an authenticated same-origin user can create their spreadsheet', async () => {
  let subject;
  const handler = createSheetsHandler({ origin: 'https://app.example', auth: { getSession: async token => token === 'session' ? { google_subject: 'user' } : null }, provision: async value => { subject = value; return { status: 'ready', spreadsheetId: 'private-id' }; } });
  const denied = response();
  await handler({ method: 'POST', headers: { origin: 'https://other.example', cookie: '__Host-mm_session=session' } }, denied);
  assert.equal(denied.statusCode, 403);
  const anonymous = response();
  await handler({ method: 'POST', headers: { origin: 'https://app.example' } }, anonymous);
  assert.equal(anonymous.statusCode, 401);
  const allowed = response();
  await handler({ method: 'POST', headers: { origin: 'https://app.example', cookie: '__Host-mm_session=session' } }, allowed);
  assert.equal(subject, 'user');
  assert.deepEqual(allowed.body, { status: 'ready' });
  assert.equal(allowed.headers['Cache-Control'], 'no-store');
});

test('uncertain provisioning is not reported as a successful connection', async () => {
  const handler = createSheetsHandler({ origin: 'https://app.example', auth: { getSession: async () => ({ google_subject: 'user' }) }, provision: async () => ({ status: 'needs_review' }) });
  const res = response();
  await handler({ method: 'POST', headers: { origin: 'https://app.example' } }, res);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.status, 'needs_review');
});