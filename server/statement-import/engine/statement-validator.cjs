function safeSum(values) {
  let sum = 0;
  for (const value of values) {
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(sum + value)) return null;
    sum += value;
  }
  return sum;
}

function validateStatement(statement, transactions = statement.transactions) {
  const errors = [];
  if (!statement || typeof statement.statementDate !== 'string') errors.push({ code: 'statement-date-missing', message: 'Statement date is missing or invalid.' });
  if (!statement || !statement.statementPeriod || typeof statement.statementPeriod.startDate !== 'string' || typeof statement.statementPeriod.endDate !== 'string' || statement.statementPeriod.startDate > statement.statementPeriod.endDate) {
    errors.push({ code: 'statement-period-missing', message: 'Statement period is missing or invalid.' });
  }
  if (!statement || !['USD', 'TTD'].includes(statement.currency)) errors.push({ code: 'statement-currency-missing', message: 'Statement currency is missing or unsupported.' });
  if (!statement || !Number.isSafeInteger(statement.openingBalanceMinor)) errors.push({ code: 'opening-balance-missing', message: 'Opening balance is missing or invalid.' });
  if (!statement || !Number.isSafeInteger(statement.totalCreditsMinor)) errors.push({ code: 'credits-missing', message: 'Total credits are missing or invalid.' });
  if (!statement || !Number.isSafeInteger(statement.totalDebitsMinor)) errors.push({ code: 'debits-missing', message: 'Total debits are missing or invalid.' });
  if (!statement || !Number.isSafeInteger(statement.closingBalanceMinor)) errors.push({ code: 'closing-balance-missing', message: 'Closing balance is missing or invalid.' });
  if (!statement || !Array.isArray(transactions) || !transactions.length) errors.push({ code: 'transactions-missing', message: 'No transactions were extracted.' });
  if (!statement || !Array.isArray(transactions)) return { valid: false, errors, warnings: [] };
  if (errors.length) return { valid: false, errors, warnings: [] };
  const credits = [], debits = [];
  let expectedBalance = statement.openingBalanceMinor;
  for (const transaction of transactions) {
    if (!transaction || !Number.isSafeInteger(transaction.amountMinor) || transaction.amountMinor <= 0) {
      errors.push({ code: 'transaction-amount-invalid', message: 'A transaction amount is missing or invalid.' });
      continue;
    }
    if (!['credit', 'debit'].includes(transaction.direction)) {
      errors.push({ code: 'transaction-direction-unclear', message: 'A transaction direction must be confirmed.' });
      continue;
    }
    if (transaction.direction === 'credit') {
      credits.push(transaction.amountMinor);
      expectedBalance += transaction.amountMinor;
    } else {
      debits.push(transaction.amountMinor);
      expectedBalance -= transaction.amountMinor;
    }
    if (!Number.isSafeInteger(expectedBalance)) {
      errors.push({ code: 'balance-overflow', message: 'Transaction balances exceed supported limits.' });
      continue;
    }
    if (!Number.isSafeInteger(transaction.runningBalanceMinor) || transaction.runningBalanceMinor !== expectedBalance) {
      errors.push({ code: 'running-balance-mismatch', message: 'A transaction running balance does not match the statement.' });
    }
    if (transaction.currency !== statement.currency) errors.push({ code: 'currency-mismatch', message: 'Transaction currency does not match the statement.' });
    if (typeof transaction.date !== 'string' || transaction.date < statement.statementPeriod.startDate || transaction.date > statement.statementPeriod.endDate) {
      errors.push({ code: 'transaction-date-outside-period', message: 'A transaction date falls outside the statement period.' });
    }
  }
  const creditTotal = safeSum(credits), debitTotal = safeSum(debits);
  if (creditTotal !== statement.totalCreditsMinor) errors.push({ code: 'credit-total-mismatch', message: 'Extracted credits do not match the statement total.' });
  if (debitTotal !== statement.totalDebitsMinor) errors.push({ code: 'debit-total-mismatch', message: 'Extracted debits do not match the statement total.' });
  if (statement.openingBalanceMinor + statement.totalCreditsMinor - statement.totalDebitsMinor !== statement.closingBalanceMinor) {
    errors.push({ code: 'statement-reconciliation-failed', message: 'Opening balance plus credits less debits does not equal closing balance.' });
  }
  if (expectedBalance !== statement.closingBalanceMinor) errors.push({ code: 'running-balance-final-mismatch', message: 'The final running balance does not match the closing balance.' });
  return { valid: errors.length === 0, errors, warnings: [] };
}

module.exports = { validateStatement };
