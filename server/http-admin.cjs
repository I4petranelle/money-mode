const { createHash } = require('node:crypto');
const { readCookie, SESSION_COOKIE } = require('./http-auth.cjs');

function createAdminHandler({ auth, getLoginStats }) {
  return async function handleAdmin(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to continue.' });
      if (session.is_admin !== true) return res.status(403).json({ error: 'Admin access is not enabled for this account.' });
      const result = await getLoginStats();
      return res.status(200).json({
        summary: result.summary,
        accounts: result.accounts.map(account => ({
          accountReference: createHash('sha256').update(account.google_subject).digest('hex').slice(0, 12),
          lastLoginAt: account.last_login_at,
          loginCount: account.login_count
        }))
      });
    } catch {
      return res.status(503).json({ error: 'Login activity is temporarily unavailable.' });
    }
  };
}

module.exports = { createAdminHandler };
