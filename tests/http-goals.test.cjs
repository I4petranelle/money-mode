const assert = require('node:assert/strict');
const test = require('node:test');
const { createGoalHandler } = require('../server/http-goals.cjs');
const { PRIVACY_VERSION } = require('../server/privacy-policy.cjs');
function response() { return { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } }; }

test('goal writes require authentication and same-origin requests', async () => {
  let written;
  const handler = createGoalHandler({ origin: 'https://app.example', auth: { getSession: async token => token === 'session' ? { google_subject: 'user-one', privacy_version: PRIVACY_VERSION } : null }, writeGoal: async (...args) => { written = args; return { id: 'id' }; } });
  const request = { method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json', cookie: '__Host-mm_session=session' }, body: { name: 'Goal' } };
  const denied = response(); await handler({ ...request, headers: { ...request.headers, origin: 'https://other.example' } }, denied); assert.equal(denied.statusCode, 403);
  const anonymous = response(); await handler({ ...request, headers: { ...request.headers, cookie: '' } }, anonymous); assert.equal(anonymous.statusCode, 401);
  const accepted = response(); await handler(request, accepted); assert.deepEqual(written, ['user-one', { name: 'Goal' }]); assert.equal(accepted.statusCode, 201);
});
test('goal changes are bound to the authenticated user', async () => {
  let changed;
  const handler = createGoalHandler({ origin: 'https://app.example', auth: { getSession: async () => ({ google_subject: 'user-one', privacy_version: PRIVACY_VERSION }) }, changeGoal: async (...args) => { changed = args; return { id: 'event' }; } });
  const body = { operation: 'delete', expected: { id: 'goal' } }, res = response();
  await handler({ method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json' }, body }, res);
  assert.deepEqual(changed, ['user-one', body]); assert.equal(res.statusCode, 201);
});
