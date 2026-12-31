const { OAUTH_LIFETIME_MS, SESSION_LIFETIME_MS } = require('./google-auth.cjs');
const { PRIVACY_VERSION } = require('./privacy-policy.cjs');

const OAUTH_COOKIE = '__Host-mm_oauth';
const SESSION_COOKIE = '__Host-mm_session';

function readCookie(header, name) {
  if (typeof header !== 'string') return null;
  const values = header.split(';').map(part => part.trim()).filter(part => part.startsWith(name + '='));
  return values.length === 1 ? values[0].slice(name.length + 1) : null;
}

function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function createAuthHandler({ auth, origin }) {
  return async function handleAuth(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const action = req.query.action;
    if (action === 'start' && req.method === 'GET') {
      try {
        const start = await auth.start();
        res.setHeader('Set-Cookie', cookie(OAUTH_COOKIE, start.browserToken, OAUTH_LIFETIME_MS / 1000));
        return res.redirect(302, start.authorizationUrl);
      } catch (error) {
        const allowed = ['42P01', '28P01', '3D000', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND'];
        console.error('Authentication start:', allowed.includes(error && error.code) ? error.code : 'OTHER_ERROR');
        return res.status(503).json({ error: 'Sign-in is temporarily unavailable.' });
      }
    }
    if (action === 'callback' && req.method === 'GET') {
      res.setHeader('Set-Cookie', cookie(OAUTH_COOKIE, '', 0));
      try {
        const session = await auth.complete({ state: req.query.state, code: req.query.code, browserToken: readCookie(req.headers.cookie, OAUTH_COOKIE) });
        res.setHeader('Set-Cookie', [cookie(OAUTH_COOKIE, '', 0), cookie(SESSION_COOKIE, session.sessionToken, SESSION_LIFETIME_MS / 1000)]);
        return res.redirect(303, `${origin}/app?auth=connected`);
      } catch {
        return res.redirect(303, `${origin}/app?auth=failed`);
      }
    }
    if (action === 'session' && req.method === 'GET') {
      try {
        const sessionToken = readCookie(req.headers.cookie, SESSION_COOKIE);
        const session = await auth.getSession(sessionToken);
        const isTripTraveler = session ? await auth.isTripTraveler(session, sessionToken) : false;
        return res.status(200).json({ authenticated: Boolean(session), isAdmin: Boolean(session && session.is_admin === true), isTripTraveler, privacyRequired: Boolean(session && session.privacy_version !== PRIVACY_VERSION), privacyVersion: PRIVACY_VERSION });
      } catch {
        return res.status(503).json({ error: 'Session is temporarily unavailable.' });
      }
    }
    if (action === 'logout' && req.method === 'POST') {
      if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
      try {
        await auth.signOut(readCookie(req.headers.cookie, SESSION_COOKIE));
        res.setHeader('Set-Cookie', cookie(SESSION_COOKIE, '', 0));
        return res.status(200).json({ authenticated: false });
      } catch {
        return res.status(503).json({ error: 'Sign-out is temporarily unavailable.' });
      }
    }
    return res.status(404).json({ error: 'Not found.' });
  };
}

module.exports = { createAuthHandler, readCookie, SESSION_COOKIE };
