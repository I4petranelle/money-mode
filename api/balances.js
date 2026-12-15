const { createBalanceHandler } = require('../server/http-balances.cjs');
const { getRuntime } = require('../server/runtime.cjs');

module.exports = async function (req, res) {
  try { return await createBalanceHandler(getRuntime())(req, res); }
  catch { res.setHeader('Cache-Control', 'no-store'); return res.status(503).json({ error: 'Balance saving is not configured.' }); }
};