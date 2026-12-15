const { createPrivacyHandler } = require('../server/http-privacy.cjs');
const { getRuntime } = require('../server/runtime.cjs');

module.exports = async function (req, res) {
  try { return await createPrivacyHandler(getRuntime())(req, res); }
  catch { res.setHeader('Cache-Control', 'no-store'); return res.status(503).json({ error: 'Privacy acknowledgment is not configured.' }); }
};