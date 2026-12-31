const { readCookie, SESSION_COOKIE } = require('./http-auth.cjs');
const { PRIVACY_VERSION } = require('./privacy-policy.cjs');
const { MAX_PDF_BYTES } = require('./statement-import/engine/pdf-extractor.cjs');
const { ImportInputError, ImportAccessError, ImportExpiredError, ImportReviewError } = require('./statement-import/import-review.cjs');
const { TransactionConflictError } = require('./transaction-write.cjs');

const MAX_JSON_BYTES = 2 * 1024 * 1024;

class ImportTooLargeError extends ImportInputError {}

function setPrivateHeaders(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Cookie');
}

function parseJsonBody(body) {
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return null; }
  }
  return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
}

async function readJsonBody(req) {
  if (req.body != null && !Buffer.isBuffer(req.body)) {
    if (Buffer.byteLength(typeof req.body === 'string' ? req.body : JSON.stringify(req.body), 'utf8') > MAX_JSON_BYTES) throw new ImportReviewError('Review details are invalid.');
    return parseJsonBody(req.body);
  }
  const declaredSize = Number(req.headers['content-length']);
  if (Number.isFinite(declaredSize) && declaredSize > MAX_JSON_BYTES) throw new ImportReviewError('Review details are invalid.');
  const chunks = [];
  let length = 0;
  const source = Buffer.isBuffer(req.body) ? [req.body] : req;
  for await (const chunk of source) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += value.length;
    if (length > MAX_JSON_BYTES) throw new ImportReviewError('Review details are invalid.');
    chunks.push(value);
  }
  return parseJsonBody(Buffer.concat(chunks, length).toString('utf8'));
}

async function readPdfRequest(req) {
  const declaredSize = Number(req.headers['content-length']);
  if (Number.isFinite(declaredSize) && declaredSize > MAX_PDF_BYTES) throw new ImportTooLargeError('PDF files must be 3.5 MB or smaller.');
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > MAX_PDF_BYTES) throw new ImportTooLargeError('PDF files must be 3.5 MB or smaller.');
    return req.body;
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += value.length;
    if (length > MAX_PDF_BYTES) throw new ImportTooLargeError('PDF files must be 3.5 MB or smaller.');
    chunks.push(value);
  }
  return Buffer.concat(chunks, length);
}

async function authenticatedRecords({ req, auth, readRecords }) {
  const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
  if (!session) return { response: { status: 401, error: 'Sign in to import a statement.' } };
  if (session.privacy_version !== PRIVACY_VERSION) return { response: { status: 403, error: 'Review the privacy notice before continuing.' } };
  const records = await readRecords(session.google_subject);
  if (!records || !Array.isArray(records.Profile) || records.Profile.length !== 1) return { response: { status: 409, error: 'Complete spreadsheet setup before importing a statement.' } };
  return { session, records };
}

function sendFailure(res, error) {
  if (error instanceof ImportTooLargeError) return res.status(413).json({ error: error.message });
  if (error instanceof ImportInputError) return res.status(400).json({ error: error.message });
  if (error instanceof ImportAccessError) return res.status(403).json({ error: 'This import review is unavailable. Upload the statement again.' });
  if (error instanceof ImportExpiredError) return res.status(410).json({ error: error.message });
  if (error instanceof ImportReviewError) return res.status(409).json({ error: error.message });
  if (error instanceof TransactionConflictError) return res.status(409).json({ error: 'The spreadsheet is busy or needs review. Refresh and check before retrying.' });
  console.error('Statement import: unexpected failure');
  return res.status(503).json({ error: 'Statement import is temporarily unavailable.' });
}

function createStatementUploadHandler({ auth, origin, readRecords, claimStatementUpload, statementImport }) {
  return async function handleUpload(req, res) {
    setPrivateHeaders(res);
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    if (!/^application\/pdf(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return res.status(415).json({ error: 'Upload a PDF file.' });
    const filename = req.headers['x-statement-filename'];
    if (typeof filename !== 'string' || filename.length > 255 || !/\.pdf$/i.test(filename)) return res.status(400).json({ error: 'Choose a PDF file with a .pdf extension.' });
    if (req.headers['x-statement-consent'] !== 'yes') return res.status(400).json({ error: 'Please consent to processing your statement before uploading.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to import a statement.' });
      if (session.privacy_version !== PRIVACY_VERSION) return res.status(403).json({ error: 'Review the privacy notice before continuing.' });
      if (!await claimStatementUpload(session.google_subject)) {
        res.setHeader('Retry-After', '1800');
        return res.status(429).json({ error: 'Upload limit reached. Try again in 30 minutes.' });
      }
      const records = await readRecords(session.google_subject);
      if (!records || !Array.isArray(records.Profile) || records.Profile.length !== 1) return res.status(409).json({ error: 'Complete spreadsheet setup before importing a statement.' });
      const pdfBuffer = await readPdfRequest(req);
      const result = await statementImport.createReview({
        pdfBuffer,
        subject: session.google_subject,
        profileCurrency: records.Profile[0].currency,
        existingTransactions: records.Transactions,
        bankProfile: req.headers['x-statement-bank']
      });
      return res.status(201).json({ token: result.token, review: result.review });
    } catch (error) {
      return sendFailure(res, error);
    }
  };
}

function createStatementReviewHandler({ auth, origin, readRecords, statementImport }) {
  return async function handleReview(req, res) {
    setPrivateHeaders(res);
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return res.status(415).json({ error: 'JSON is required.' });
    try {
      const body = await readJsonBody(req);
      if (!body || Object.keys(body).some(key => !['token', 'edits', 'statementDate'].includes(key))) throw new ImportReviewError('Review details are invalid.');
      const { session, records, response } = await authenticatedRecords({ req, auth, readRecords });
      if (response) return res.status(response.status).json({ error: response.error });
      const review = statementImport.review({ token: body.token, subject: session.google_subject, edits: body.edits, statementDate: body.statementDate, existingTransactions: records.Transactions, profileCurrency: records.Profile[0].currency });
      return res.status(200).json({ review });
    } catch (error) {
      return sendFailure(res, error);
    }
  };
}

function createStatementApproveHandler({ auth, origin, readRecords, statementImport }, operation = 'approve') {
  return async function handleApprove(req, res) {
    setPrivateHeaders(res);
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return res.status(415).json({ error: 'JSON is required.' });
    try {
      const body = await readJsonBody(req);
      if (!body || Object.keys(body).some(key => !['token', 'edits', 'statementDate', 'confirmation', 'acceptUnreviewed', 'expectedDuplicates', 'reservationId'].includes(key))) throw new ImportReviewError('Review details are invalid.');
      const { session, records, response } = await authenticatedRecords({ req, auth, readRecords });
      if (response) return res.status(response.status).json({ error: response.error });
      const result = await statementImport[operation]({
        token: body.token,
        subject: session.google_subject,
        edits: body.edits,
        statementDate: body.statementDate,
        confirmation: body.confirmation,
        acceptUnreviewed: body.acceptUnreviewed,
        expectedDuplicates: body.expectedDuplicates,
        reservationId: body.reservationId,
        existingTransactions: records.Transactions,
        profileCurrency: records.Profile[0].currency
      });
      return res.status(200).json({ result });
    } catch (error) {
      return sendFailure(res, error);
    }
  };
}

function createStatementRecoverHandler({ auth, origin, recoverImport }) {
  return async function handleRecover(req, res) {
    setPrivateHeaders(res);
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to check an import.' });
      if (session.privacy_version !== PRIVACY_VERSION) return res.status(403).json({ error: 'Review the privacy notice before continuing.' });
      return res.status(200).json(await recoverImport(session.google_subject));
    } catch (error) {
      return sendFailure(res, error);
    }
  };
}

function createStatementImportHandler(dependencies) {
  const handlers = {
    upload: createStatementUploadHandler(dependencies),
    review: createStatementReviewHandler(dependencies),
    prepare: createStatementApproveHandler(dependencies, 'prepare'),
    approve: createStatementApproveHandler(dependencies),
    recover: createStatementRecoverHandler(dependencies)
  };
  return function handleStatementImport(req, res) {
    const action = req.query && req.query.action;
    if (!Object.hasOwn(handlers, action)) {
      setPrivateHeaders(res);
      return res.status(404).json({ error: 'Not found.' });
    }
    return handlers[action](req, res);
  };
}

module.exports = { createStatementImportHandler, createStatementUploadHandler, createStatementReviewHandler, createStatementApproveHandler, MAX_PDF_BYTES, MAX_JSON_BYTES };
