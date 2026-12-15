const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const test = require('node:test');
const { loadRuntimeConfig } = require('../server/runtime.cjs');

function config() {
  return { APP_ORIGIN: 'https://staging.example', GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', DATABASE_URL: 'postgres://example', TOKEN_ENCRYPTION_KEYS: JSON.stringify({ v1: randomBytes(32).toString('base64url') }), TOKEN_ENCRYPTION_CURRENT_KEY: 'v1' };
}

test('reports configuration failures without including credential values', () => {
  const cases = [
    [{ ...config(), DATABASE_URL: '' }, 'MISSING_CONFIGURATION'],
    [{ ...config(), APP_ORIGIN: 'https://staging.example/' }, 'INVALID_ORIGIN'],
    [{ ...config(), TOKEN_ENCRYPTION_KEYS: '{not-json' }, 'INVALID_KEY_JSON'],
    [{ ...config(), TOKEN_ENCRYPTION_CURRENT_KEY: 'other' }, 'INVALID_KEYS']
  ];
  for (const [input, code] of cases) assert.throws(() => loadRuntimeConfig(input), error => error.code === code && !error.message.includes('secret'));
  assert.equal(loadRuntimeConfig(config()).origin, 'https://staging.example');
});

test('Preview requires an explicit staging database and never falls back to the default', () => {
  const preview = { ...config(), VERCEL_ENV: 'preview' };
  assert.throws(() => loadRuntimeConfig(preview), error => error.code === 'MISSING_CONFIGURATION');
  preview.MONEY_MODE_DATABASE_URL = 'postgres://staging';
  assert.equal(loadRuntimeConfig(preview).databaseUrl, 'postgres://staging');
  assert.equal(loadRuntimeConfig({ ...preview, VERCEL_ENV: 'production' }).databaseUrl, 'postgres://example');
});