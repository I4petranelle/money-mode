const { SUPPORTED_CURRENCIES, parseCalendarDate } = require('../schemas/statement-schema.cjs');
const { suggestCategory } = require('./category-suggester.cjs');

function normalizeTransaction(transaction) {
  if (!transaction || typeof transaction !== 'object' || Array.isArray(transaction)) throw new TypeError('Invalid transaction');
  if (!Number.isSafeInteger(transaction.amountMinor) || transaction.amountMinor <= 0) throw new TypeError('Invalid transaction amount');
  if (!SUPPORTED_CURRENCIES.has(transaction.currency)) throw new TypeError('Unsupported transaction currency');
  const date = parseCalendarDate(transaction.date);
  const direction = transaction.direction === 'credit' || transaction.direction === 'debit' ? transaction.direction : null;
  const suggestion = suggestCategory(transaction.description, direction);
  const description = String(transaction.description || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  return {
    date,
    description,
    amountMinor: transaction.amountMinor,
    currency: transaction.currency,
    direction,
    type: direction === 'credit' ? 'income' : direction === 'debit' ? 'expense' : '',
    runningBalanceMinor: Number.isSafeInteger(transaction.runningBalanceMinor) ? transaction.runningBalanceMinor : null,
    referenceNumber: typeof transaction.referenceNumber === 'string' ? transaction.referenceNumber.slice(0, 40) : null,
    category: suggestion.category,
    categoryConfidence: suggestion.confidence,
    requiresReview: !direction || !date || !description || suggestion.requiresReview,
    reviewReason: !direction ? 'Transaction direction is unclear.' : !date ? 'Transaction date is unclear.' : !description ? 'Transaction description is missing.' : suggestion.reason || null
  };
}

module.exports = { normalizeTransaction };
