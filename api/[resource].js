const { createBudgetHandler } = require('../server/http-budgets.cjs');
const { createGoalHandler } = require('../server/http-goals.cjs');
const { getRuntime } = require('../server/runtime.cjs');

module.exports = async function (req, res) {
  const resource = req.query && req.query.resource;
  const factory = resource === 'budgets' ? createBudgetHandler : resource === 'goals' ? createGoalHandler : null;
  if (!factory) return res.status(404).json({ error: 'Not found.' });
  try { return await factory(getRuntime())(req, res); }
  catch {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: resource === 'budgets' ? 'Budget saving is not configured.' : 'Goal saving is not configured.' });
  }
};
