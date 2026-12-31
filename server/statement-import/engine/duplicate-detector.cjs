function normalizeDescription(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function similarity(first, second) {
  if (first === second) return 1;
  if (!first || !second) return 0;
  const a = new Set(first.split(' ')), b = new Set(second.split(' '));
  const intersection = [...a].filter(word => b.has(word)).length;
  return intersection / Math.max(a.size, b.size);
}

function signature(transaction, amountMinor = transaction.amountMinor) {
  return [transaction.date, amountMinor, transaction.currency, transaction.type, normalizeDescription(transaction.description), transaction.referenceNumber || ''].join('|');
}

function findDuplicates(transactions, existingTransactions = []) {
  const previous = [];
  const results = transactions.map((transaction, index) => {
    if (!transaction.type || !Number.isSafeInteger(transaction.profileAmountMinor)) {
      return { status: 'requires-review', reason: transaction.reviewReason || 'Direction or converted amount needs review.' };
    }
    const amountMinor = transaction.profileAmountMinor;
    const currentDescription = normalizeDescription(transaction.description);
    const inStatement = previous.find(candidate => signature(candidate.transaction, candidate.amountMinor) === signature(transaction, amountMinor));
    if (inStatement) {
      return { status: 'exact-duplicate', reason: 'Matches another transaction in this statement.', duplicateIndex: inStatement.index };
    }
    previous.push({ transaction, amountMinor, index });
    const exact = existingTransactions.find(record => record.id !== transaction.id &&
      record.date === transaction.date &&
      record.amountMinor === amountMinor &&
      record.currency === transaction.profileCurrency &&
      record.type === transaction.type &&
      normalizeDescription(record.description) === currentDescription
    );
    if (exact) return { status: 'exact-duplicate', reason: 'Date, amount, direction, currency, and description match a saved transaction.' };
    const possible = existingTransactions.find(record => record.id !== transaction.id &&
      record.date === transaction.date &&
      record.amountMinor === amountMinor &&
      record.currency === transaction.profileCurrency &&
      record.type === transaction.type &&
      similarity(normalizeDescription(record.description), currentDescription) >= 0.75
    );
    if (possible) return { status: 'possible-duplicate', reason: 'Date, amount, and direction match a saved transaction with a similar description.' };
    return { status: 'new', reason: 'No matching transaction was found.' };
  });
  return results;
}

module.exports = { findDuplicates, normalizeDescription };
