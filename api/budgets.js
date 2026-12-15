const { createBudgetHandler } = require('../server/http-budgets.cjs');
const { getRuntime } = require('../server/runtime.cjs');

module.exports = async function (req, res) {
  try {
    return await createBudgetHandler(getRuntime())(req, res);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'Budget saving is not configured.' });
  }
};