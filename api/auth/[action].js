const { createAuthHandler } = require('../../server/http-auth.cjs');
const { getRuntime } = require('../../server/runtime.cjs');

module.exports = async function (req, res) {
  try {
    return await createAuthHandler(getRuntime())(req, res);
  } catch (error) {
    const allowed = ['MISSING_CONFIGURATION', 'INVALID_ORIGIN', 'INVALID_KEY_JSON', 'INVALID_KEYS'];
    console.error('Authentication configuration:', allowed.includes(error && error.code) ? error.code : 'UNEXPECTED_ERROR');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'Sign-in is not configured.' });
  }
};