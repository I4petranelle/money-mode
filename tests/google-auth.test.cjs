const assert = require('node:assert/strict');
const test = require('node:test');
const { createGoogleAuth, DRIVE_FILE_SCOPE } = require('../server/google-auth.cjs');
const { createTokenCipher } = require('../server/token-crypto.cjs');

function setup(adminEmails = new Set()) {
  let pending;
  let options;
  let saved;
  let session;
  const client = {
    generateCodeVerifierAsync: async () => ({ codeVerifier: 'verifier', codeChallenge: 'challenge' }),
    generateAuthUrl: input => { options = input; return 'https://accounts.google.com/test'; },
    getToken: async input => {
      assert.equal(input.codeVerifier, 'verifier');
      return { tokens: { id_token: 'id-token', refresh_token: 'refresh-token', scope: `openid ${DRIVE_FILE_SCOPE}` } };
    },
    verifyIdToken: async ({ audience }) => {
      assert.equal(audience, 'client-id');
      return { getPayload: () => ({ sub: 'google-subject', nonce: pending.nonce }) };
    }
  };
  const store = {
    createAttempt: async attempt => { pending = attempt; },
    consumeAttempt: async (stateHash, browserHash) => {
      if (!pending || pending.stateHash !== stateHash || pending.browserHash !== browserHash) return null;
      const attempt = pending;
      pending = null;
      return { nonce: attempt.nonce, code_verifier: attempt.codeVerifier };
    },
    saveConnection: async (...args) => { saved = args; },
    createSession: async (...args) => { session = args; }
  };
  let verifiedNonce;
  client.verifyIdToken = async ({ audience }) => {
    assert.equal(audience, 'client-id');
    return { getPayload: () => ({ sub: 'google-subject', nonce: verifiedNonce }) };
  };
  const originalCreateAttempt = store.createAttempt;
  store.createAttempt = async attempt => { verifiedNonce = attempt.nonce; await originalCreateAttempt(attempt); };
  const cipher = { encrypt: (token, subject) => ({ token: 'encrypted', subject }) };
  return { auth: createGoogleAuth({ client, clientId: 'client-id', store, cipher, adminEmails }), client, store, cipher, getOptions: () => options, getSaved: () => saved, getSession: () => session };
}

test('Google sign-in uses PKCE, a nonce, narrow scope and a browser-bound single-use state', async () => {
  const fixture = setup();
  const start = await fixture.auth.start();
  const options = fixture.getOptions();
  assert.equal(options.code_challenge_method, 'S256');
  assert.equal(options.code_challenge, 'challenge');
  assert.equal(options.access_type, 'offline');
  assert.deepEqual(options.scope, ['openid', 'email', 'profile', DRIVE_FILE_SCOPE]);
  await assert.rejects(fixture.auth.complete({ state: options.state, browserToken: 'x'.repeat(43), code: 'code' }));
  const result = await fixture.auth.complete({ state: options.state, browserToken: start.browserToken, code: 'code' });
  assert.deepEqual(fixture.getSaved(), ['google-subject', { token: 'encrypted', subject: 'google-subject' }]);
  assert.notEqual(fixture.getSession()[0], result.sessionToken);
  await assert.rejects(fixture.auth.complete({ state: options.state, browserToken: start.browserToken, code: 'code' }));
});

test('sign-in fails when Sheets permission is denied', async () => {
  const fixture = setup();
  fixture.client.getToken = async () => ({ tokens: { id_token: 'id-token', scope: 'openid' } });
  const start = await fixture.auth.start();
  await assert.rejects(fixture.auth.complete({ state: fixture.getOptions().state, browserToken: start.browserToken, code: 'code' }), /not granted/);
  assert.equal(fixture.getSaved(), undefined);
});

test('sign-in fails when the verified ID token has the wrong nonce', async () => {
  const fixture = setup();
  fixture.client.verifyIdToken = async () => ({ getPayload: () => ({ sub: 'google-subject', nonce: 'wrong' }) });
  const start = await fixture.auth.start();
  await assert.rejects(fixture.auth.complete({ state: fixture.getOptions().state, browserToken: start.browserToken, code: 'code' }), /identity/);
  assert.equal(fixture.getSaved(), undefined);
});

test('admin role is assigned only to a verified allowlisted Google email', async () => {
  const fixture = setup(new Set(['owner@example.com']));
  fixture.client.verifyIdToken = async () => ({ getPayload: () => ({ sub: 'google-subject', nonce: fixture.pendingNonce, email: 'OWNER@example.com', email_verified: true }) });
  const start = await fixture.auth.start();
  const pendingNonce = fixture.getOptions().nonce;
  fixture.client.verifyIdToken = async () => ({ getPayload: () => ({ sub: 'google-subject', nonce: pendingNonce, email: 'OWNER@example.com', email_verified: true }) });
  await fixture.auth.complete({ state: fixture.getOptions().state, browserToken: start.browserToken, code: 'code' });
  assert.equal(fixture.getSession()[3], true);
});

test('verified email is encrypted for its session and checked against the current roster', async () => {
  const fixture = setup();
  const start = await fixture.auth.start();
  const nonce = fixture.getOptions().nonce;
  fixture.client.verifyIdToken = async () => ({ getPayload: () => ({ sub: 'google-subject', nonce, email: ' Traveler@Example.com ', email_verified: true }) });
  const realCipher = createTokenCipher({ key: Buffer.alloc(32, 7).toString('base64url') }, 'key');
  let emailSubject;
  fixture.cipher.encrypt = (value, subject) => {
    if (value === 'refresh-token') return { token: 'encrypted', subject };
    emailSubject = subject;
    return realCipher.encrypt(value, subject);
  };
  const session = await fixture.auth.complete({ state: fixture.getOptions().state, browserToken: start.browserToken, code: 'code' });
  assert.match(emailSubject, /^session-email:google-subject:/);
  assert.doesNotMatch(JSON.stringify(fixture.getSession()[4]), /traveler@example\.com/);
  fixture.cipher.decrypt = realCipher.decrypt;
  let listed = true;
  fixture.store.isTripTraveler = async email => { assert.equal(email, 'traveler@example.com'); return listed; };
  const storedSession = { google_subject: 'google-subject', encrypted_verified_email: fixture.getSession()[4] };
  assert.equal(await fixture.auth.isTripTraveler(storedSession, session.sessionToken), true);
  await assert.rejects(fixture.auth.isTripTraveler(storedSession, 'x'.repeat(43)));
  listed = false;
  assert.equal(await fixture.auth.isTripTraveler(storedSession, session.sessionToken), false);
  assert.equal(await fixture.auth.isTripTraveler({ google_subject: 'google-subject' }, session.sessionToken), false);
});

test('unverified Google email is not used for trip membership', async () => {
  const fixture = setup();
  const start = await fixture.auth.start();
  const nonce = fixture.getOptions().nonce;
  fixture.client.verifyIdToken = async () => ({ getPayload: () => ({ sub: 'google-subject', nonce, email: 'traveler@example.com', email_verified: false }) });
  await fixture.auth.complete({ state: fixture.getOptions().state, browserToken: start.browserToken, code: 'code' });
  assert.equal(fixture.getSession()[4], null);
});
