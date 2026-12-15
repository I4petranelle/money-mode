const assert = require('node:assert/strict');
const test = require('node:test');
const { createPrivacyHandler } = require('../server/http-privacy.cjs');
const { createRecordsHandler } = require('../server/http-records.cjs');
const { createTransactionHandler } = require('../server/http-transactions.cjs');
const { PRIVACY_VERSION } = require('../server/privacy-policy.cjs');

function response() { return { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } }; }

test('privacy acknowledgment requires a profile and is bound to the signed-in user', async () => {
  let accepted;
  const handler = createPrivacyHandler({ origin: 'https://app.example', auth: { getSession: async () => ({ google_subject: 'user-one' }) }, readRecords: async () => ({ Profile: [{ id: 'profile' }] }), acceptPrivacy: async (...args) => { accepted = args; } });
  const res = response();
  await handler({ method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json' }, body: { version: PRIVACY_VERSION } }, res);
  assert.equal(res.statusCode, 200); assert.deepEqual(accepted, ['user-one', PRIVACY_VERSION]);
  const rejected = response();
  await handler({ method: 'POST', headers: { origin: 'https://other.example', 'content-type': 'application/json' }, body: { version: PRIVACY_VERSION } }, rejected);
  assert.equal(rejected.statusCode, 403);
});

test('financial records and writes stay blocked until the notice is acknowledged', async () => {
  const auth = { getSession: async () => ({ google_subject: 'user-one', privacy_version: null }) };
  const records = createRecordsHandler({ auth, readRecords: async () => ({ Profile: [{ name: 'User' }], Transactions: [{ amountMinor: 123 }] }) });
  const read = response(); await records({ method: 'GET', headers: {} }, read);
  assert.deepEqual(read.body, { privacyRequired: true, records: { Profile: [{ name: 'User' }] } });
  let called = false;
  const transactions = createTransactionHandler({ auth, origin: 'https://app.example', writeTransaction: async () => { called = true; } });
  const write = response(); await transactions({ method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json' }, body: {} }, write);
  assert.equal(write.statusCode, 403); assert.equal(called, false);
});
