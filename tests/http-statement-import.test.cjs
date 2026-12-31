const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const test = require('node:test');
const { createStatementImportHandler, createStatementUploadHandler, createStatementReviewHandler, createStatementApproveHandler, MAX_PDF_BYTES, MAX_JSON_BYTES } = require('../server/http-statement-import.cjs');
const { PRIVACY_VERSION } = require('../server/privacy-policy.cjs');

function response() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
}

function request(body, headers = {}) {
  const req = Readable.from(Buffer.isBuffer(body) ? [body] : []);
  if (body && !Buffer.isBuffer(body)) req.body = body;
  req.method = 'POST';
  req.headers = { origin: 'https://app.example', 'content-type': 'application/json', cookie: '__Host-mm_session=session', ...headers };
  return req;
}

function dependencies(overrides = {}) {
  const calls = [];
  return {
    calls,
    auth: { getSession: async token => token === 'session' ? { google_subject: 'user-one', privacy_version: PRIVACY_VERSION } : null },
    origin: 'https://app.example',
    claimStatementUpload: async subject => { calls.push(['claimStatementUpload', subject]); return true; },
    readRecords: async subject => {
      calls.push(['readRecords', subject]);
      return { Profile: [{ currency: 'TTD' }], Transactions: [] };
    },
    statementImport: {
      createReview: async input => { calls.push(['createReview', input]); return { token: { ciphertext: 'encrypted' }, review: { transactions: [] } }; },
      review: input => { calls.push(['review', input]); return { transactions: [] }; },
      prepare: async input => { calls.push(['prepare', input]); return { ready: true }; },
      approve: async input => { calls.push(['approve', input]); return { saved: 1, skipped: 0, excluded: 0, warnings: 0, savedIds: ['id'] }; }
    },
    recoverImport: async subject => { calls.push(['recover', subject]); return { status: 'none' }; },
    ...overrides
  };
}

test('statement upload requires same-origin authenticated PDF with filename and privacy confirmation', async () => {
  const deps = dependencies();
  const handler = createStatementUploadHandler(deps);
  const pdf = Buffer.from('%PDF-1.4 synthetic bytes');
  const headers = { 'content-type': 'application/pdf', 'x-statement-filename': 'statement.pdf', 'x-statement-consent': 'yes', 'content-length': String(pdf.length) };
  const noConsent = response();
  await handler(request(pdf, { ...headers, 'x-statement-consent': '' }), noConsent);
  assert.equal(noConsent.statusCode, 400);
  assert.equal(deps.calls.length, 0);
  const rejected = response();
  await handler(request(pdf, { ...headers, origin: 'https://other.example' }), rejected);
  assert.equal(rejected.statusCode, 403);
  const wrongMime = response();
  await handler(request(pdf, { ...headers, 'content-type': 'application/octet-stream' }), wrongMime);
  assert.equal(wrongMime.statusCode, 415);
  const wrongExtension = response();
  await handler(request(pdf, { ...headers, 'x-statement-filename': 'statement.txt' }), wrongExtension);
  assert.equal(wrongExtension.statusCode, 400);
  const anonymous = response();
  await handler(request(pdf, { ...headers, cookie: '' }), anonymous);
  assert.equal(anonymous.statusCode, 401);
  const accepted = response();
  await handler(request(pdf, headers), accepted);
  assert.equal(accepted.statusCode, 201);
  assert.equal(accepted.headers['Cache-Control'], 'no-store');
  assert.equal(deps.calls.find(call => call[0] === 'createReview')[1].subject, 'user-one');
  const selectedBank = response();
  await handler(request(pdf, { ...headers, 'x-statement-bank': 'republic-bank-tt' }), selectedBank);
  assert.equal(selectedBank.statusCode, 201);
  assert.equal(deps.calls.filter(call => call[0] === 'createReview')[1][1].bankProfile, 'republic-bank-tt');
});

test('statement upload enforces the request-size limit before processing', async () => {
  const deps = dependencies();
  const handler = createStatementUploadHandler(deps);
  const res = response();
  await handler(request(Buffer.from('%PDF-1.4'), {
    'content-type': 'application/pdf',
    'x-statement-filename': 'statement.pdf',
    'x-statement-consent': 'yes',
    'content-length': String(MAX_PDF_BYTES + 1)
  }), res);
  assert.equal(res.statusCode, 413);
  assert.equal(deps.calls.some(call => call[0] === 'createReview'), false);
});

test('upload limit denies before reading Sheets or processing the PDF and fails closed on store errors', async () => {
  const headers = { 'content-type': 'application/pdf', 'x-statement-filename': 'statement.pdf', 'x-statement-consent': 'yes' };
  const deps = dependencies({ claimStatementUpload: async () => false });
  const limited = response();
  await createStatementUploadHandler(deps)(request(Buffer.from('%PDF-1.4'), headers), limited);
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.headers['Retry-After'], '1800');
  assert.equal(deps.calls.length, 0);
  const unavailable = dependencies({ claimStatementUpload: async () => { throw new Error('database details'); } });
  const failure = response();
  await createStatementUploadHandler(unavailable)(request(Buffer.from('%PDF-1.4'), headers), failure);
  assert.equal(failure.statusCode, 503);
  assert.doesNotMatch(JSON.stringify(failure.body), /database details/);
  assert.equal(unavailable.calls.length, 0);
});

test('review and approval are authenticated, no-store, same-origin POSTs', async () => {
  const deps = dependencies();
  const review = createStatementReviewHandler(deps);
  const approve = createStatementApproveHandler(deps);
  const reviewResponse = response();
  await review(request({ token: { ciphertext: 'encrypted' }, edits: [], statementDate: '2025-02-05' }), reviewResponse);
  assert.equal(reviewResponse.statusCode, 200);
  assert.equal(reviewResponse.headers['Cache-Control'], 'no-store');
  assert.equal(deps.calls.find(call => call[0] === 'review')[1].subject, 'user-one');
  assert.equal(deps.calls.find(call => call[0] === 'review')[1].profileCurrency, 'TTD');
  assert.equal(deps.calls.find(call => call[0] === 'review')[1].statementDate, '2025-02-05');
  const approveResponse = response();
  const expectedDuplicates = [{ id: 'id', status: 'new', reason: 'No match.' }];
  await approve(request({ token: { ciphertext: 'encrypted' }, edits: [], statementDate: '2025-02-05', confirmation: true, expectedDuplicates }), approveResponse);
  assert.equal(approveResponse.statusCode, 200);
  assert.equal(approveResponse.body.result.savedIds[0], 'id');
  assert.equal(deps.calls.find(call => call[0] === 'approve')[1].profileCurrency, 'TTD');
  assert.equal(deps.calls.find(call => call[0] === 'approve')[1].statementDate, '2025-02-05');
  assert.deepEqual(deps.calls.find(call => call[0] === 'approve')[1].expectedDuplicates, expectedDuplicates);
  const anonymous = response();
  await approve(request({ token: { ciphertext: 'encrypted' }, edits: [], confirmation: true }, { cookie: '' }), anonymous);
  assert.equal(anonymous.statusCode, 401);
  const crossOrigin = response();
  await review(request({ token: { ciphertext: 'encrypted' } }, { origin: 'https://other.example' }), crossOrigin);
  assert.equal(crossOrigin.statusCode, 403);
});

test('review accepts valid bounded payloads larger than one mebibyte', async () => {
  const deps = dependencies();
  const handler = createStatementReviewHandler(deps);
  const res = response();
  await handler(request({ token: { ciphertext: 'x'.repeat(1100000) }, edits: [] }), res);
  assert.equal(res.statusCode, 200);
});

test('dynamic import routes accept bounded raw JSON and reject unknown actions', async () => {
  const deps = dependencies();
  const handler = createStatementImportHandler(deps);
  for (const action of ['review', 'prepare', 'approve']) {
    const req = request(Buffer.from(JSON.stringify({ token: { ciphertext: 'encrypted' }, edits: [], ...(action !== 'review' ? { confirmation: true } : {}) })));
    req.query = { action };
    const res = response();
    await handler(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(deps.calls.find(call => call[0] === action)[1].subject, 'user-one');
  }
  const malformed = request(Buffer.from('{'));
  malformed.query = { action: 'review' };
  const malformedResponse = response();
  await handler(malformed, malformedResponse);
  assert.equal(malformedResponse.statusCode, 409);
  const oversized = request(Buffer.alloc(MAX_JSON_BYTES + 1, 120));
  oversized.query = { action: 'review' };
  const oversizedResponse = response();
  await handler(oversized, oversizedResponse);
  assert.equal(oversizedResponse.statusCode, 409);
  const unknown = request({});
  unknown.query = { action: 'unknown' };
  const unknownResponse = response();
  await handler(unknown, unknownResponse);
  assert.equal(unknownResponse.statusCode, 404);
});

test('import recovery requires an authenticated same-origin session', async () => {
  const deps = dependencies(), handler = createStatementImportHandler(deps);
  const req = request({}); req.query = { action: 'recover' };
  const res = response();
  await handler(req, res);
  assert.equal(res.body.status, 'none');
  assert.equal(res.headers['Cache-Control'], 'no-store');
  const anonymous = request({}, { cookie: '' }); anonymous.query = { action: 'recover' };
  const denied = response();
  await handler(anonymous, denied);
  assert.equal(denied.statusCode, 401);
  const crossOrigin = request({}, { origin: 'https://other.example' }); crossOrigin.query = { action: 'recover' };
  const forbidden = response();
  await handler(crossOrigin, forbidden);
  assert.equal(forbidden.statusCode, 403);
  assert.deepEqual(deps.calls.filter(call => call[0] === 'recover'), [['recover', 'user-one']]);
});

test('statement import endpoint errors do not reveal statement or provider details', async () => {
  const deps = dependencies({
    statementImport: {
      createReview: async () => { throw new Error('confidential statement contents'); },
      review() {},
      approve() {}
    }
  });
  const handler = createStatementUploadHandler(deps);
  const res = response();
  const logged = [];
  const originalError = console.error;
  try {
    console.error = (...args) => logged.push(args);
    await handler(request(Buffer.from('%PDF-1.4'), {
      'content-type': 'application/pdf',
      'x-statement-filename': 'statement.pdf',
      'x-statement-consent': 'yes'
    }), res);
  } finally {
    console.error = originalError;
  }
  assert.equal(res.statusCode, 503);
  assert.doesNotMatch(JSON.stringify(res.body), /confidential statement contents/);
  assert.deepEqual(logged, [['Statement import: unexpected failure']]);
});
