const { createStatementApproveHandler } = require('../../server/http-statement-import.cjs');
const { getRuntime } = require('../../server/runtime.cjs');

module.exports = async function (req, res) {
  try { return await createStatementApproveHandler(getRuntime())(req, res); }
  catch { res.setHeader('Cache-Control', 'no-store'); return res.status(503).json({ error: 'Statement approval is temporarily unavailable.' }); }
};
