const { createSheetsHandler } = require('../server/http-sheets.cjs');
const { getRuntime } = require('../server/runtime.cjs');

module.exports = async function (req, res) {
  try {
    return await createSheetsHandler(getRuntime())(req, res);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'Spreadsheet access is not configured.' });
  }
};