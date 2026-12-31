const { createStatementImportHandler } = require('../../server/http-statement-import.cjs');
const { getRuntime } = require('../../server/runtime.cjs');

module.exports = async function (req, res) {
  try { return await createStatementImportHandler(getRuntime())(req, res); }
  catch { res.setHeader('Cache-Control', 'no-store'); return res.status(503).json({ error: 'Statement import is temporarily unavailable.' }); }
};

module.exports.config = { api: { bodyParser: false } };
