const { readCookie, SESSION_COOKIE } = require('./http-auth.cjs');
const { SpreadsheetDataError } = require('./google-sheets.cjs');
const { PRIVACY_VERSION } = require('./privacy-policy.cjs');

function createRecordsHandler({ auth, readRecords }) {
  return async function handleRecords(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Cookie');
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to view your records.' });
      const records = await readRecords(session.google_subject);
      if (!records) return res.status(409).json({ error: 'Your spreadsheet is not ready.' });
      if (session.privacy_version !== PRIVACY_VERSION) return res.status(200).json({ privacyRequired: true, records: { Profile: records.Profile } });
      return res.status(200).json({ privacyRequired: false, records });
    } catch (error) {
      if (error instanceof SpreadsheetDataError) return res.status(409).json({ error: 'Your spreadsheet needs review before it can be used.' });
      const googleError = error && error.response && error.response.data && error.response.data.error;
      if (error && (error.code === 'invalid_grant' || googleError === 'invalid_grant')) return res.status(401).json({ error: 'Google access expired or was revoked. Reconnect your account.' });
      const status = Number(error && (error.status || (error.response && error.response.status) || error.code));
      if ([401, 403, 404].includes(status)) return res.status(403).json({ error: 'Your spreadsheet is inaccessible. Reconnect Google or check the spreadsheet in Drive.' });
      return res.status(503).json({ error: 'Your records are temporarily unavailable.' });
    }
  };
}

module.exports = { createRecordsHandler };