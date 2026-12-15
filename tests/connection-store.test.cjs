const assert = require('node:assert/strict');
const test = require('node:test');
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