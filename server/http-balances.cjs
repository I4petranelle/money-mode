const { readCookie, SESSION_COOKIE } = require('./http-auth.cjs');
const { BalanceInputError, BalanceConflictError } = require('./balance-write.cjs');
const { PRIVACY_VERSION } = require('./privacy-policy.cjs');

function createBalanceHandler({ auth, writeBalance, changeBalance, origin }) {
  return async function handleBalance(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return res.status(415).json({ error: 'JSON is required.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to save a balance.' });
      if (session.privacy_version !== PRIVACY_VERSION) return res.status(403).json({ error: 'Review the privacy notice before continuing.' });
      if (!req.body || typeof req.body !== 'object' || JSON.stringify(req.body).length > 4096) return res.status(400).json({ error: 'Invalid balance.' });
      const record = Object.hasOwn(req.body, 'operation') ? await changeBalance(session.google_subject, req.body) : await writeBalance(session.google_subject, req.body);
      return res.status(201).json({ record });
    } catch (error) {
      if (error instanceof BalanceInputError) return res.status(400).json({ error: 'Check the balance details.' });
      if (error instanceof BalanceConflictError) return res.status(409).json({ error: 'A balance with that name may already exist, or your spreadsheet is busy.' });
      return res.status(503).json({ error: 'The balance could not be confirmed. Please contact support before retrying.' });
    }
  };
}

module.exports = { createBalanceHandler };