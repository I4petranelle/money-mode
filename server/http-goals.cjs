const { readCookie, SESSION_COOKIE } = require('./http-auth.cjs');
const { GoalInputError, GoalConflictError } = require('./goal-write.cjs');
const { PRIVACY_VERSION } = require('./privacy-policy.cjs');

function createGoalHandler({ auth, writeGoal, changeGoal, origin }) {
  return async function handleGoal(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return res.status(415).json({ error: 'JSON is required.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to save a goal.' });
      if (session.privacy_version !== PRIVACY_VERSION) return res.status(403).json({ error: 'Review the privacy notice before continuing.' });
      if (!req.body || typeof req.body !== 'object' || JSON.stringify(req.body).length > 4096) return res.status(400).json({ error: 'Invalid goal.' });
      const record = Object.hasOwn(req.body, 'operation') ? await changeGoal(session.google_subject, req.body) : await writeGoal(session.google_subject, req.body);
      return res.status(201).json({ record });
    } catch (error) {
      if (error instanceof GoalInputError) return res.status(400).json({ error: 'Check the goal details.' });
      if (error instanceof GoalConflictError) return res.status(409).json({ error: 'The goal changed, the name is in use, or the spreadsheet is busy. Refresh and check before retrying.' });
      return res.status(503).json({ error: 'The goal could not be confirmed. Please contact support before retrying.' });
    }
  };
}

module.exports = { createGoalHandler };