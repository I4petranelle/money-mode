const { readCookie, SESSION_COOKIE } = require('./http-auth.cjs');
const { ProfileInputError, ProfileConflictError } = require('./profile-write.cjs');

function createProfileHandler({ auth, writeProfile, origin }) {
  return async function handleProfile(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return res.status(415).json({ error: 'JSON is required.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to finish setup.' });
      if (!req.body || typeof req.body !== 'object' || JSON.stringify(req.body).length > 4096) return res.status(400).json({ error: 'Invalid profile.' });
      await writeProfile(session.google_subject, req.body);
      return res.status(201).json({ status: 'saved' });
    } catch (error) {
      if (error instanceof ProfileInputError) return res.status(400).json({ error: 'Check the profile details and try again.' });
      if (error instanceof ProfileConflictError) return res.status(409).json({ error: 'Your spreadsheet is busy or already has a profile.' });
      return res.status(503).json({ error: 'Profile setup could not be completed. Please contact support before retrying.' });
    }
  };
}

module.exports = { createProfileHandler };