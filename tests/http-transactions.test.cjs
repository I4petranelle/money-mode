const assert = require('node:assert/strict');
const test = require('node:test');
const { createTransactionHandler } = require('../server/http-transactions.cjs');
const { TransactionInputError, TransactionConflictError } = require('../server/transaction-write.cjs');
const { PRIVACY_VERSION } = require('../server/privacy-policy.cjs');

function response() {
  return { headers: {}, setHeader(name, value) { this.headers[name] = value; }, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
}

test('transaction writes require authentication and same-origin requests', async () => {
  let written;
  const handler = createTransactionHandler({ origin: 'https://app.example', auth: { getSession: async token => token === 'session' ? { google_subject: 'user-one', privacy_version: PRIVACY_VERSION } : null }, writeTransaction: async (...args) => { written = args; return { id: 'id' }; } });
  const request = { method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json', cookie: '__Host-mm_session=session' }, body: { type: 'expense' } };
  const denied = response();
  await handler({ ...request, headers: { ...request.headers, origin: 'https://other.example' } }, denied);
  assert.equal(denied.statusCode, 403);
  const anonymous = response();
  await handler({ ...request, headers: { ...request.headers, cookie: '' } }, anonymous);
  assert.equal(anonymous.statusCode, 401);
  const accepted = response();
  await handler(request, accepted);
  assert.deepEqual(written, ['user-one', { type: 'expense' }]);
  assert.equal(accepted.statusCode, 201);
  assert.equal(accepted.headers['Cache-Control'], 'no-store');
});

test('transaction errors are sanitized', async () => {
  const auth = { getSession: async () => ({ google_subject: 'user', privacy_version: PRIVACY_VERSION }) };
  for (const [error, status] of [[new TransactionInputError('private'), 400], [new TransactionConflictError('private'), 409], [new Error('private'), 503]]) {
    const handler = createTransactionHandler({ origin: 'https://app.example', auth, writeTransaction: async () => { throw error; } });
    const res = response();
    await handler({ method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json' }, body: {} }, res);
    assert.equal(res.statusCode, status);
    assert.equal(JSON.stringify(res.body).includes('private'), false);
  }
});

test('transaction changes are bound to the authenticated user', async () => {
  let changed;
  const handler = createTransactionHandler({ origin: 'https://app.example', auth: { getSession: async () => ({ google_subject: 'user-one', privacy_version: PRIVACY_VERSION }) }, changeTransaction: async (...args) => { changed = args; return { id: 'event' }; } });
  const res = response();
  const body = { operation: 'delete', expected: { id: 'transaction' } };
  await handler({ method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json' }, body }, res);
  assert.deepEqual(changed, ['user-one', body]);
  assert.equal(res.statusCode, 201);
});
