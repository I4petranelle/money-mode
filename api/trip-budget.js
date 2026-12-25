const { createTripBudgetHandler } = require('../server/http-trip-budget.cjs');
const { getRuntime } = require('../server/runtime.cjs');

module.exports = async function (req, res) {
  try { return await createTripBudgetHandler(getRuntime())(req, res); }
  catch { res.setHeader('Cache-Control', 'no-store'); return res.status(503).json({ error: 'Trip budget is not configured.' }); }
};
