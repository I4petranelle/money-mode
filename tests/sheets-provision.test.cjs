const assert = require('node:assert/strict');
const test = require('node:test');
const { createSheetProvisioner } = require('../server/sheets-provision.cjs');

test('provisions a claimed connection and stores only its spreadsheet ID', async () => {
  const calls = [];
  const store = {
    claimProvision: async subject => { calls.push(['claim', subject]); return { encrypted_refresh_token: 'encrypted' }; },
    completeProvision: async (...args) => { calls.push(['complete', ...args]); },
    markProvisionUncertain: async () => { throw new Error('unexpected'); }
  };
  const cipher = { decrypt: (token, subject) => { assert.equal(token, 'encrypted'); assert.equal(subject, 'user'); return 'refresh-token'; } };
  const provision = createSheetProvisioner({ store, cipher, makeSheets: token => {
    assert.equal(token, 'refresh-token');
    return { spreadsheets: { create: async () => ({ data: { spreadsheetId: 'id', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/id/edit' } }) } };
  } });
  assert.deepEqual(await provision('user'), { status: 'ready', spreadsheetId: 'id' });
  assert.deepEqual(calls, [['claim', 'user'], ['complete', 'user', 'id']]);
});

test('an in-progress attempt does not create another spreadsheet', async () => {
  const store = { claimProvision: async () => null, getProvisionStatus: async () => ({ provisioning_status: 'in_progress', spreadsheet_id: null }) };
  const provision = createSheetProvisioner({ store, cipher: {}, makeSheets: () => { throw new Error('should not be called'); } });
  assert.deepEqual(await provision('user'), { status: 'in_progress' });
});

test('an uncertain Google response requires review instead of retrying', async () => {
  let review = false;
  const store = { claimProvision: async () => ({ encrypted_refresh_token: 'encrypted' }), markProvisionUncertain: async () => { review = true; } };
  const provision = createSheetProvisioner({ store, cipher: { decrypt: () => 'token' }, makeSheets: () => ({ spreadsheets: { create: async () => { throw new Error('timeout'); } } }) });
  await assert.rejects(provision('user'), /timeout/);
  assert.equal(review, true);
});