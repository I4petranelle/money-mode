const { createRecordsHandler } = require('../server/http-records.cjs');
const { getRuntime } = require('../server/runtime.cjs');

module.exports = async function (req, res) {
  try {
    return await createRecordsHandler(getRuntime())(req, res);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'Spreadsheet access is not configured.' });
  }
};