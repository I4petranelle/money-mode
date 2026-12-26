const { createHash } = require('node:crypto');
const { readCookie, SESSION_COOKIE } = require('./http-auth.cjs');

function parseBody(body) {
  if (typeof body === 'string') {
    try { return JSON.parse(body); } catch { return null; }
  }
  return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
}

function validEmail(email) {
  return typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function createAdminHandler({ auth, getLoginStats, tripBudgetStore, origin }) {
  return async function handleAdmin(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (!['GET', 'POST', 'DELETE'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed.' });
    if (req.method !== 'GET' && req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to continue.' });
      if (session.is_admin !== true) return res.status(403).json({ error: 'Admin access is not enabled for this account.' });
      if (req.method === 'GET') {
        const [result, travelers] = await Promise.all([getLoginStats(), tripBudgetStore.listTravelers()]);
        return res.status(200).json({
          summary: result.summary,
          accounts: result.accounts.map(account => ({
            accountReference: createHash('sha256').update(account.google_subject).digest('hex').slice(0, 12),
            lastLoginAt: account.last_login_at,
            loginCount: account.login_count
          })),
          travelers: travelers.map(traveler => ({ email: traveler.email, createdAt: traveler.created_at }))
        });
      }
      const body = parseBody(req.body);
      if (!body || !validEmail(body.email)) return res.status(400).json({ error: 'Enter a valid email address.' });
      const email = body.email.trim().toLowerCase();
      if (req.method === 'POST') await tripBudgetStore.addTraveler(email);
      else await tripBudgetStore.removeTraveler(email);
      return res.status(200).json({ travelers: (await tripBudgetStore.listTravelers()).map(traveler => ({ email: traveler.email, createdAt: traveler.created_at })) });
    } catch {
      return res.status(503).json({ error: 'Admin information is temporarily unavailable.' });
    }
  };
}

module.exports = { createAdminHandler };
