const { readCookie, SESSION_COOKIE } = require('./http-auth.cjs');

function createAccountHandler({ auth, deleteAccount, origin }) {
  return async function handleAccount(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to delete your InBalance account.' });
      const deleted = await deleteAccount(session.google_subject);
      if (!deleted) return res.status(404).json({ error: 'The InBalance account was not found.' });
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
      return res.status(200).json({ deleted: true, googleSheetDeleted: false });
    } catch {
      return res.status(503).json({ error: 'The InBalance account could not be deleted. Please try again.' });
    }
  };
}

module.exports = { createAccountHandler };
