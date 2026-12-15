const { readCookie, SESSION_COOKIE } = require('./http-auth.cjs');
const { PRIVACY_VERSION } = require('./privacy-policy.cjs');

function createPrivacyHandler({ auth, readRecords, acceptPrivacy, origin }) {
  return async function handlePrivacy(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return res.status(415).json({ error: 'JSON is required.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to continue.' });
      if (!req.body || req.body.version !== PRIVACY_VERSION || Object.keys(req.body).length !== 1) return res.status(409).json({ error: 'The notice has changed. Please refresh and read it again.' });
      await acceptPrivacy(session.google_subject, PRIVACY_VERSION);
      return res.status(200).json({ acknowledged: true });
    } catch {
      return res.status(503).json({ error: 'The acknowledgment could not be saved. Please try again.' });
    }
  };
}

module.exports = { createPrivacyHandler };
