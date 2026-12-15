const { createProfileHandler } = require('../server/http-profile.cjs');
const { getRuntime } = require('../server/runtime.cjs');

module.exports = async function (req, res) {
  try {
    return await createProfileHandler(getRuntime())(req, res);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'Profile setup is not configured.' });
  }
};