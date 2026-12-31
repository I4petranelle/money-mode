const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RATE_AGE_DAYS = 7;
const MAX_RATE_RANGE_DAYS = 366;

function rateToFraction(value) {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value : '';
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const scale = 10n ** BigInt((match[2] || '').length);
  const numerator = BigInt(match[1] + (match[2] || ''));
  return numerator > 0n ? { numerator, denominator: scale, text } : null;
}

function multiplyMinorUnits(amountMinor, rate) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) return null;
  const fraction = rateToFraction(rate);
  if (!fraction) return null;
  const result = (BigInt(amountMinor) * fraction.numerator * 2n + fraction.denominator) / (fraction.denominator * 2n);
  return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : null;
}

function daysBetween(first, second) {
  return Math.floor((Date.parse(second + 'T00:00:00Z') - Date.parse(first + 'T00:00:00Z')) / DAY_MS);
}

function createFrankfurterProvider({ fetchImpl = globalThis.fetch } = {}) {
  return async function fetchRates({ fromCurrency, toCurrency, startDate, endDate }) {
    const url = new URL('https://api.frankfurter.dev/v2/rates');
    url.searchParams.set('from', startDate);
    url.searchParams.set('to', endDate);
    url.searchParams.set('base', fromCurrency);
    url.searchParams.set('quotes', toCurrency);
    const response = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Historical exchange rate service is unavailable.');
    const body = await response.json();
    if (!Array.isArray(body)) throw new Error('Historical exchange rate response is invalid.');
    return body.map(item => ({
      date: item.date,
      rate: item.rate,
      base: item.base || item.currency_base || fromCurrency,
      quote: item.quote || item.currency || toCurrency
    }));
  };
}

function createCurrencyConverter({ fetchRates = createFrankfurterProvider(), cache = new Map() } = {}) {
  return async function convertTransactions(transactions, targetCurrency, statementPeriod) {
    if (!Array.isArray(transactions)) throw new TypeError('Transactions are required');
    const sourceCurrency = transactions[0] && transactions[0].currency;
    if (!sourceCurrency || !['USD', 'TTD'].includes(sourceCurrency) || !['USD', 'TTD'].includes(targetCurrency)) {
      return transactions.map(() => ({ convertedAmountMinor: null, requiresReview: true, reason: 'Unsupported currency.' }));
    }
    if (transactions.some(transaction => transaction.currency !== sourceCurrency)) {
      return transactions.map(() => ({ convertedAmountMinor: null, requiresReview: true, reason: 'Statement transactions have inconsistent currencies.' }));
    }
    if (sourceCurrency === targetCurrency) {
      return transactions.map(transaction => ({ convertedAmountMinor: transaction.amountMinor, exchangeRate: null, rateDate: null, requiresReview: false }));
    }
    if (!statementPeriod || !statementPeriod.startDate || !statementPeriod.endDate) {
      return transactions.map(() => ({ convertedAmountMinor: null, requiresReview: true, reason: 'Statement dates are needed for historical conversion.' }));
    }
    const periodDays = daysBetween(statementPeriod.startDate, statementPeriod.endDate);
    if (!Number.isFinite(periodDays) || periodDays < 0 || periodDays > MAX_RATE_RANGE_DAYS) {
      return transactions.map(() => ({ convertedAmountMinor: null, requiresReview: true, reason: 'This statement period is too wide for automatic historical conversion.' }));
    }
    const startDate = new Date(Date.parse(statementPeriod.startDate + 'T00:00:00Z') - 7 * DAY_MS).toISOString().slice(0, 10);
    const endDate = statementPeriod.endDate;
    const key = [sourceCurrency, targetCurrency, startDate, endDate].join(':');
    let pending = cache.get(key);
    if (!pending) {
      pending = Promise.resolve().then(() => fetchRates({ fromCurrency: sourceCurrency, toCurrency: targetCurrency, startDate, endDate }));
      cache.set(key, pending);
    }
    let rates;
    try {
      rates = await pending;
    } catch {
      return transactions.map(() => ({ convertedAmountMinor: null, requiresReview: true, reason: 'Historical exchange rate is unavailable.' }));
    }
    return transactions.map(transaction => {
      if (!transaction.date) return { convertedAmountMinor: null, requiresReview: true, reason: 'Transaction date is needed for historical conversion.' };
      const eligible = rates.filter(item => typeof item.date === 'string' && item.date <= transaction.date && item.date >= startDate && item.base === sourceCurrency && item.quote === targetCurrency).sort((a, b) => b.date.localeCompare(a.date));
      const selected = eligible[0];
      if (!selected || daysBetween(selected.date, transaction.date) > MAX_RATE_AGE_DAYS) {
        return { convertedAmountMinor: null, requiresReview: true, reason: 'A current historical exchange rate is unavailable for this date.' };
      }
      const convertedAmountMinor = multiplyMinorUnits(transaction.amountMinor, selected.rate);
      const rate = rateToFraction(selected.rate);
      if (convertedAmountMinor == null || !rate) return { convertedAmountMinor: null, requiresReview: true, reason: 'The historical exchange rate is invalid.' };
      return { convertedAmountMinor, exchangeRate: rate.text, rateDate: selected.date, rateSource: 'Frankfurter (aggregated reference rates)', requiresReview: false };
    });
  };
}

module.exports = { createCurrencyConverter, createFrankfurterProvider, multiplyMinorUnits, rateToFraction, MAX_RATE_AGE_DAYS };
