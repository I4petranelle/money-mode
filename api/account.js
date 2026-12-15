const { createAccountHandler } = require('../server/http-account.cjs');
const { getRuntime } = require('../server/runtime.cjs');

module.exports = async function (req, res) {
  try { return await createAccountHandler(getRuntime())(req, res); }
  catch { res.setHeader('Cache-Control', 'no-store'); return res.status(503).json({ error: 'Account deletion is not configured.' }); }
};
