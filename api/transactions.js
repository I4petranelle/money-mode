const { createTransactionHandler } = require('../server/http-transactions.cjs');
const { getRuntime } = require('../server/runtime.cjs');

module.exports = async function (req, res) {
  try {
    return await createTransactionHandler(getRuntime())(req, res);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'Transaction saving is not configured.' });
  }
};