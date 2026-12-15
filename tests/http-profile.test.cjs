const assert = require('node:assert/strict');
const test = require('node:test');
const { createProfileHandler } = require('../server/http-profile.cjs');
const { ProfileInputError, ProfileConflictError } = require('../server/profile-write.cjs');

function response() {
  return { headers: {}, setHeader(name, value) { this.headers[name] = value; }, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
}

test('only an authenticated same-origin user can create their profile', async () => {
  let written;
  const handler = createProfileHandler({ origin: 'https://app.example', auth: { getSession: async token => token === 'session' ? { google_subject: 'user-one' } : null }, writeProfile: async (...args) => { written = args; } });
  const request = { method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json', cookie: '__Host-mm_session=session' }, body: { name: 'Alex' } };
  const denied = response();
  await handler({ ...request, headers: { ...request.headers, origin: 'https://other.example' } }, denied);
  assert.equal(denied.statusCode, 403);
  const anonymous = response();
  await handler({ ...request, headers: { ...request.headers, cookie: '' } }, anonymous);
  assert.equal(anonymous.statusCode, 401);
  const accepted = response();
  await handler(request, accepted);
  assert.deepEqual(written, ['user-one', { name: 'Alex' }]);
  assert.equal(accepted.statusCode, 201);
  assert.equal(accepted.headers['Cache-Control'], 'no-store');
});

test('validation, conflicting writes, and unexpected errors are sanitized', async () => {
  const auth = { getSession: async () => ({ google_subject: 'user' }) };
  for (const [error, status] of [[new ProfileInputError('private'), 400], [new ProfileConflictError('private'), 409], [new Error('private'), 503]]) {
    const handler = createProfileHandler({ origin: 'https://app.example', auth, writeProfile: async () => { throw error; } });
    const res = response();
    await handler({ method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json' }, body: {} }, res);
    assert.equal(res.statusCode, status);
    assert.equal(JSON.stringify(res.body).includes('private'), false);
  }
});