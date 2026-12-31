const assert = require('node:assert/strict');
const test = require('node:test');
const { createBalanceHandler } = require('../server/http-balances.cjs');
const { PRIVACY_VERSION } = require('../server/privacy-policy.cjs');
function response() { return { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } }; }

test('balance writes require authentication and same-origin requests', async () => {
  let written;
  const handler = createBalanceHandler({ origin: 'https://app.example', auth: { getSession: async token => token === 'session' ? { google_subject: 'user-one', privacy_version: PRIVACY_VERSION } : null }, writeBalance: async (...args) => { written = args; return { id: 'id' }; } });
  const request = { method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json', cookie: '__Host-mm_session=session' }, body: { name: 'Savings' } };
  const denied = response();
  await handler({ ...request, headers: { ...request.headers, origin: 'https://other.example' } }, denied);
  assert.equal(denied.statusCode, 403);
  const anonymous = response();
  await handler({ ...request, headers: { ...request.headers, cookie: '' } }, anonymous);
  assert.equal(anonymous.statusCode, 401);
  const accepted = response();
  await handler(request, accepted);
  assert.deepEqual(written, ['user-one', { name: 'Savings' }]);
  assert.equal(accepted.statusCode, 201);
});
