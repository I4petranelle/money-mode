const { readCookie, SESSION_COOKIE } = require('./http-auth.cjs');
const { BudgetInputError, BudgetConflictError } = require('./budget-write.cjs');
const { PRIVACY_VERSION } = require('./privacy-policy.cjs');

function createBudgetHandler({ auth, writeBudget, changeBudget, origin }) {
  return async function handleBudget(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return res.status(415).json({ error: 'JSON is required.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to save a budget.' });
      if (session.privacy_version !== PRIVACY_VERSION) return res.status(403).json({ error: 'Review the privacy notice before continuing.' });
      if (!req.body || typeof req.body !== 'object' || JSON.stringify(req.body).length > 4096) return res.status(400).json({ error: 'Invalid budget.' });
      const record = Object.hasOwn(req.body, 'operation') ? await changeBudget(session.google_subject, req.body) : await writeBudget(session.google_subject, req.body);
      return res.status(201).json({ record });
    } catch (error) {
      if (error instanceof BudgetInputError) return res.status(400).json({ error: 'Check the budget details.' });
      if (error instanceof BudgetConflictError) return res.status(409).json({ error: 'The budget changed, the category is in use, or the spreadsheet is busy. Refresh and check before retrying.' });
      return res.status(503).json({ error: 'The budget could not be confirmed. Please contact support before retrying.' });
    }
  };
}

module.exports = { createBudgetHandler };