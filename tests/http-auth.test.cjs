const assert = require('node:assert/strict');
const test = require('node:test');
const { createAuthHandler } = require('../server/http-auth.cjs');

function response() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    redirect(code, value) { this.statusCode = code; this.location = value; return this; }
  };
}

test('sign-in sets a secure browser-bound cookie before redirecting to Google', async () => {
  const handler = createAuthHandler({ origin: 'https://app.example', auth: { start: async () => ({ authorizationUrl: 'https://accounts.google.com/test', browserToken: 'browser' }) } });
  const res = response();
  await handler({ method: 'GET', query: { action: 'start' }, headers: {} }, res);
  assert.equal(res.location, 'https://accounts.google.com/test');
  assert.match(res.headers['Set-Cookie'], /HttpOnly; Secure; SameSite=Lax/);
  assert.equal(res.headers['Cache-Control'], 'no-store');
});

test('callback sets an HTTP-only session and removes the OAuth cookie', async () => {
  let input;
  const handler = createAuthHandler({ origin: 'https://app.example', auth: { complete: async value => { input = value; return { sessionToken: 'session' }; } } });
  const res = response();
  await handler({ method: 'GET', query: { action: 'callback', code: 'code', state: 'state' }, headers: { cookie: '__Host-mm_oauth=browser' } }, res);
  assert.deepEqual(input, { state: 'state', code: 'code', browserToken: 'browser' });
  assert.equal(res.location, 'https://app.example/app?auth=connected');
  assert.match(res.headers['Set-Cookie'][0], /Max-Age=0/);
  assert.match(res.headers['Set-Cookie'][1], /__Host-mm_session=session; Path=\/; HttpOnly; Secure; SameSite=Lax/);
});

test('cross-origin logout is rejected and duplicate cookies are ignored', async () => {
  let called = false;
  const handler = createAuthHandler({ origin: 'https://app.example', auth: { signOut: async () => { called = true; }, getSession: async token => { assert.equal(token, null); return null; } } });
  const res = response();
  await handler({ method: 'POST', query: { action: 'logout' }, headers: { origin: 'https://other.example' } }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(called, false);
  const sessionRes = response();
  await handler({ method: 'GET', query: { action: 'session' }, headers: { cookie: '__Host-mm_session=one; __Host-mm_session=two' } }, sessionRes);
  assert.equal(sessionRes.body.authenticated, false);
  assert.equal(sessionRes.body.isAdmin, false);
});

test('session reports admin access only for an authenticated admin', async () => {
  for (const [session, expected] of [[{ is_admin: true }, true], [{ is_admin: false }, false], [null, false]]) {
    const handler = createAuthHandler({ origin: 'https://app.example', auth: { getSession: async () => session, isTripTraveler: async () => false } });
    const res = response();
    await handler({ method: 'GET', query: { action: 'session' }, headers: {} }, res);
    assert.equal(res.body.isAdmin, expected);
  }
});

test('session reports trip membership without exposing the email', async () => {
  for (const isTraveler of [true, false]) {
    const session = { google_subject: 'subject', encrypted_verified_email: { ciphertext: 'private' } };
    const handler = createAuthHandler({ origin: 'https://app.example', auth: {
      getSession: async () => session,
      isTripTraveler: async (actual, token) => { assert.equal(actual, session); assert.equal(token, 'session'); return isTraveler; }
    } });
    const res = response();
    await handler({ method: 'GET', query: { action: 'session' }, headers: { cookie: '__Host-mm_session=session' } }, res);
    assert.equal(res.body.isTripTraveler, isTraveler);
    assert.doesNotMatch(JSON.stringify(res.body), /private|email|subject/i);
  }
});

test('sign-in start failures do not expose error details in responses', async () => {
  const handler = createAuthHandler({ origin: 'https://app.example', auth: { start: async () => { const error = new Error('private detail'); error.code = '42P01'; throw error; } } });
  const res = response();
  const original = console.error;
  const messages = [];
  console.error = (...args) => { messages.push(args.join(' ')); };
  try { await handler({ method: 'GET', query: { action: 'start' }, headers: {} }, res); } finally { console.error = original; }
  assert.equal(res.statusCode, 503);
  assert.deepEqual(messages, ['Authentication start: 42P01']);
  assert.equal(JSON.stringify(res.body).includes('private detail'), false);
});
