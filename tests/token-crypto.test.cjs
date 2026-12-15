const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const test = require('node:test');
const { createTokenCipher } = require('../server/token-crypto.cjs');

test('refresh tokens are encrypted with unique nonces and bound to the user', () => {
  const cipher = createTokenCipher({ first: randomBytes(32).toString('base64url') }, 'first');
  const first = cipher.encrypt('refresh-token', 'user-one');
  const second = cipher.encrypt('refresh-token', 'user-one');
  assert.notEqual(first.nonce, second.nonce);
  assert.notEqual(first.ciphertext, 'refresh-token');
  assert.equal(cipher.decrypt(first, 'user-one'), 'refresh-token');
  assert.throws(() => cipher.decrypt(first, 'user-two'));
  const bytes = Buffer.from(first.ciphertext, 'base64url');
  bytes[0] ^= 1;
  assert.throws(() => cipher.decrypt({ ...first, ciphertext: bytes.toString('base64url') }, 'user-one'));
  assert.throws(() => cipher.decrypt({ ...first, ciphertext: first.ciphertext + '!' }, 'user-one'));
});

test('key rotation decrypts old records while using the current key for new ones', () => {
  const keys = { old: randomBytes(32).toString('base64url'), next: randomBytes(32).toString('base64url') };
  const oldRecord = createTokenCipher(keys, 'old').encrypt('token', 'user-one');
  const rotated = createTokenCipher(keys, 'next');
  assert.equal(rotated.decrypt(oldRecord, 'user-one'), 'token');
  assert.equal(rotated.encrypt('token', 'user-one').keyId, 'next');
});

test('missing or malformed encryption keys fail closed', () => {
  assert.throws(() => createTokenCipher({}, 'missing'));
  assert.throws(() => createTokenCipher({ bad: 'not-a-key' }, 'bad'));
});