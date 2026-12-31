const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { createConnectionStore } = require('../server/connection-store.cjs');

test('OAuth attempts are consumed atomically and bound to the browser', async () => {
  const calls = [];
  const store = createConnectionStore({ query: async (...args) => { calls.push(args); return { rows: [{ nonce: 'nonce', code_verifier: 'verifier' }] }; } });
  const attempt = await store.consumeAttempt('state-hash', 'browser-hash');
  assert.equal(attempt.nonce, 'nonce');
  assert.match(calls[0][0], /^DELETE FROM oauth_attempts/);
  assert.match(calls[0][0], /browser_hash = \$2 AND expires_at > NOW\(\)/);
  assert.deepEqual(calls[0][1], ['state-hash', 'browser-hash']);
});

test('a new connection requires a refresh token', async () => {
  const store = createConnectionStore({ query: async () => ({ rows: [] }) });
  await assert.rejects(store.saveConnection('subject', null), /refresh token/);
});

test('connection metadata stores the encrypted token without financial records', async () => {
  const calls = [];
  const store = createConnectionStore({ query: async (...args) => { calls.push(args); return { rows: [] }; } });
  const token = { version: 1, keyId: 'key', ciphertext: 'encrypted' };
  await store.saveConnection('subject', token);
  assert.deepEqual(calls[0][1], ['subject', JSON.stringify(token)]);
});

test('successful session creation updates only login time and count on the account', async () => {
  const calls = [];
  const store = createConnectionStore({ query: async (...args) => { calls.push(args); return { rowCount: 1, rows: [{ google_subject: 'subject' }] }; } });
  const expiresAt = new Date('2026-12-23T18:00:00.000Z');
  await store.createSession('session-hash', 'subject', expiresAt);
  assert.match(calls[0][0], /^WITH created_session AS/);
  assert.match(calls[0][0], /INSERT INTO user_sessions/);
  assert.match(calls[0][0], /last_login_at = NOW\(\), login_count = login_count \+ 1/);
  assert.deepEqual(calls[0][1], ['session-hash', 'subject', expiresAt, false, null]);
});

test('session stores encrypted email and checks the current traveler roster', async () => {
  const calls = [];
  const store = createConnectionStore({ query: async (...args) => { calls.push(args); return { rowCount: 1, rows: [{ is_traveler: true }] }; } });
  const email = { ciphertext: 'encrypted' };
  await store.createSession('session-hash', 'subject', new Date(), false, email);
  assert.equal(calls[0][1][4], JSON.stringify(email));
  assert.equal(await store.isTripTraveler('traveler@example.com'), true);
  assert.deepEqual(calls[1][1], ['traveler@example.com']);
  assert.match(calls[1][0], /trip_budget_travelers/);
});

test('login tracking failure is reported instead of silently losing the audit count', async () => {
  const store = createConnectionStore({ query: async () => ({ rowCount: 0, rows: [] }) });
  await assert.rejects(store.createSession('session-hash', 'subject', new Date()), /Login could not be recorded/);
});

test('statement upload limit is atomic, per account, and expires after 30 minutes', async () => {
  const db = new PGlite();
  try {
    await db.exec(fs.readFileSync(path.join(__dirname, '..', 'server', 'schema.sql'), 'utf8'));
    await db.query("INSERT INTO google_connections (google_subject, encrypted_refresh_token) VALUES ('one', '{}'), ('two', '{}')");
    const store = createConnectionStore(db);
    const attempts = await Promise.all(Array.from({ length: 10 }, () => store.claimStatementUpload('one')));
    assert.equal(attempts.filter(Boolean).length, 5);
    assert.equal(await store.claimStatementUpload('one'), false);
    assert.equal(await store.claimStatementUpload('two'), true);
    await db.query("UPDATE google_connections SET statement_upload_attempts[1] = statement_timestamp() - INTERVAL '30 minutes 1 second' WHERE google_subject = 'one'");
    assert.equal(await store.claimStatementUpload('one'), true);
    assert.equal(await store.claimStatementUpload('one'), false);
    const result = await db.query("SELECT cardinality(statement_upload_attempts) AS count FROM google_connections WHERE google_subject = 'one'");
    assert.equal(result.rows[0].count, 5);
  } finally {
    await db.close();
  }
});
