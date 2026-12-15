const { readCookie, SESSION_COOKIE } = require('./http-auth.cjs');

function createSheetsHandler({ auth, provision, origin }) {
  return async function handleSheets(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to connect your spreadsheet.' });
      const result = await provision(session.google_subject);
      if (result.status === 'ready') return res.status(200).json({ status: 'ready' });
      return res.status(409).json({ status: result.status, error: 'Spreadsheet setup needs attention before it can continue.' });
    } catch {
      return res.status(503).json({ error: 'Spreadsheet setup could not be completed. Please do not retry until it has been checked.' });
    }
  };
}

module.exports = { createSheetsHandler };