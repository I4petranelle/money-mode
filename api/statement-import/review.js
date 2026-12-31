const { createStatementReviewHandler } = require('../../server/http-statement-import.cjs');
const { getRuntime } = require('../../server/runtime.cjs');

module.exports = async function (req, res) {
  try { return await createStatementReviewHandler(getRuntime())(req, res); }
  catch { res.setHeader('Cache-Control', 'no-store'); return res.status(503).json({ error: 'Statement review is temporarily unavailable.' }); }
};
