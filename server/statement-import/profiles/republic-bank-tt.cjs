const { parseCalendarDate, parseMinorUnits } = require('../schemas/statement-schema.cjs');

class ProfileParseError extends Error {}

const DATE_AT_START = /^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{4}-\d{1,2}-\d{1,2})\s*[|]?\s*(.*)$/;
const MONEY_TOKEN = /(?:TTD|USD)?\s*[-+]?(?:\(\s*)?(?:\d{1,3}(?:[,. ]\d{3})+|\d+)(?:[,.]\d{1,2})?(?:\s*\))?/gi;
const DATE_TOKEN = /\b(?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{4}-\d{1,2}-\d{1,2})\b/g;

function identify(text) {
  return /\brepublic\s+bank\b/i.test(text) && /\b(?:limited|trinidad|tobago|statement|account)\b/i.test(text);
}

function dateText(value) {
  return value && value.trim();
}

function inferDates(startText, endText, yearHint) {
  let endDate = parseCalendarDate(dateText(endText), yearHint);
  if (!endDate && endText) {
    const year = /\d{4}/.exec(endText);
    endDate = parseCalendarDate(endText, year && year[0]);
  }
  const endYear = endDate && endDate.slice(0, 4);
  let startDate = parseCalendarDate(dateText(startText), endYear || yearHint);
  if (startDate && endDate && startDate > endDate && !/\d{4}/.test(startText)) {
    startDate = parseCalendarDate(startText, String(Number(endYear) - 1));
  }
  return { startDate, endDate };
}

function findLabelAmount(lines, labels) {
  const label = new RegExp('\\b(?:' + labels.join('|') + ')\\b', 'i');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const match = label.exec(line);
    if (!match) continue;
    const from = line.slice(match.index + match[0].length).replace(DATE_TOKEN, '');
    const tokens = moneyTokens(from);
    if (tokens.length) return tokens[0].minor;
    if (lines[index + 1]) {
      const nextLine = lines[index + 1].replace(DATE_TOKEN, '').trim();
      if (!/^(?:as\s+of\s*)?(?:(?:TTD|USD)\s*)?[-+(\d]/i.test(nextLine)) continue;
      const next = moneyTokens(nextLine);
      if (next.length) return next[0].minor;
    }
  }
  return null;
}

function moneyTokens(text) {
  const tokens = [];
  let match;
  MONEY_TOKEN.lastIndex = 0;
  while ((match = MONEY_TOKEN.exec(text))) {
    const token = match[0].trim();
    const minor = parseMinorUnits(token);
    if (minor == null) continue;
    tokens.push({ text: token, minor, index: match.index, end: MONEY_TOKEN.lastIndex });
  }
  return tokens;
}

function amountDescription(raw, tokens, amountTokenCount) {
  const chosen = tokens.slice(-amountTokenCount);
  const reference = tokens.length > amountTokenCount ? tokens[tokens.length - amountTokenCount - 1] : null;
  const start = reference ? reference.index : chosen[0].index;
  let description = raw.slice(0, start).replace(/[|:,\s]+$/g, '').replace(/^[|:,\s]+/g, '').replace(/\s+/g, ' ').trim();
  let referenceNumber = reference ? reference.text.replace(/\D/g, '') : null;
  if (!referenceNumber) {
    const textReference = /\b(?:cheque|check|ref(?:erence)?)(?:\s*(?:no\.?|number))?\s*[:#-]?\s*([A-Z0-9-]{2,40})\b/i.exec(raw);
    if (textReference) referenceNumber = textReference[1];
  }
  if (reference) description = description.replace(/\b(?:cheque|check|ref(?:erence)?)(?:\s*(?:no\.?|number))?\s*[:#-]?\s*$/i, '').trim();
  return { chosen, description, referenceNumber };
}

function buildTransactionRows(lines) {
  const rows = [];
  let pending = null;
  for (const line of lines) {
    const match = DATE_AT_START.exec(line.replace(/\s+/g, ' ').trim());
    if (match) {
      if (pending) rows.push(pending);
      pending = { dateText: match[1], raw: match[2] || '' };
    } else if (pending && /^(?:total\s+(?:credits?|debits?|deposits?|withdrawals?)|closing\s+balance|ending\s+balance|statement\s+summary|page\s*:?\s*\d+)\b/i.test(line.trim())) {
      rows.push(pending);
      pending = null;
    } else if (pending && line.trim()) {
      pending.raw += ' ' + line.trim();
    }
  }
  if (pending) rows.push(pending);
  return rows;
}

function classifyRow(row, statement, previousBalance, summary, tableHasDebitCredit) {
  const tokens = moneyTokens(row.raw);
  const separateColumns = tableHasDebitCredit && tokens.length >= 3;
  const valueCount = separateColumns ? 3 : 2;
  const { chosen, description, referenceNumber } = amountDescription(row.raw, tokens, valueCount);
  if (chosen.length < 2) return null;
  let amountMinor, runningBalanceMinor, direction = null;
  if (separateColumns) {
    const debitMinor = Math.abs(chosen[0].minor), creditMinor = Math.abs(chosen[1].minor);
    runningBalanceMinor = chosen[2].minor;
    if (debitMinor > 0 && creditMinor === 0) { direction = 'debit'; amountMinor = debitMinor; }
    else if (creditMinor > 0 && debitMinor === 0) { direction = 'credit'; amountMinor = creditMinor; }
    else if (debitMinor === 0 && creditMinor === 0) return null;
    else amountMinor = 0;
  } else {
    const amountToken = chosen[chosen.length - 2];
    const balanceToken = chosen[chosen.length - 1];
    amountMinor = Math.abs(amountToken.minor);
    runningBalanceMinor = balanceToken.minor;
    if (amountToken.minor < 0) direction = 'debit';
    else if (previousBalance != null && runningBalanceMinor !== previousBalance && Math.abs(runningBalanceMinor - previousBalance) === amountMinor) {
      direction = runningBalanceMinor > previousBalance ? 'credit' : 'debit';
    } else {
      const creditsRemaining = Number.isSafeInteger(summary.totalCreditsMinor) ? summary.totalCreditsMinor - summary.knownCredits : null;
      const debitsRemaining = Number.isSafeInteger(summary.totalDebitsMinor) ? summary.totalDebitsMinor - summary.knownDebits : null;
      if (creditsRemaining === amountMinor && debitsRemaining === 0) direction = 'credit';
      else if (debitsRemaining === amountMinor && creditsRemaining === 0) direction = 'debit';
    }
  }
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || !Number.isSafeInteger(runningBalanceMinor)) return null;
  return {
    dateText: row.dateText,
    description,
    amountMinor,
    direction,
    runningBalanceMinor,
    referenceNumber,
    currency: statement.currency,
    requiresReview: !direction,
    reviewReason: direction ? null : 'Direction could not be established from the amount and running balance.'
  };
}

function parseStatementText(text, { bankSelected = false } = {}) {
  if (typeof text !== 'string' || (!bankSelected && !identify(text))) throw new ProfileParseError('Unsupported or unrecognized bank statement.');
  const lines = text.split(/\r?\n/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const flattened = lines.join(' ');
  const tableStart = lines.findIndex(line => /\bdate\b/i.test(line) && /\bdescription\b/i.test(line));
  const summaryLines = tableStart >= 0 ? lines.slice(0, tableStart) : lines;
  const periodLine = lines.find(line => /\b(?:statement\s+)?period\b/i.test(line)) || '';
  const periodIndex = periodLine.search(/\b(?:statement\s+)?period\b/i);
  const periodDates = periodLine.slice(periodIndex >= 0 ? periodIndex : 0).match(DATE_TOKEN) || [];
  const statementDateLine = summaryLines.find(line => /\bstatement\s+date\b|\bdate\s+of\s+statement\b/i.test(line)) || '';
  const statementDateMatch = statementDateLine.match(DATE_TOKEN);
  let statementDateText = statementDateMatch && statementDateMatch[0];
  if (!statementDateText) {
    const headerIndex = summaryLines.findIndex(line => /\bperiodic\s+statement\b/i.test(line));
    if (headerIndex >= 0) {
      const dateLabel = new RegExp('\\bdate\\s*:\\s*(' + DATE_TOKEN.source + ')', 'i');
      for (let index = headerIndex; index < Math.min(summaryLines.length, headerIndex + 4); index += 1) {
        if (index > headerIndex && /\bperiod\s*:/i.test(summaryLines[index])) break;
        const match = dateLabel.exec(summaryLines[index]);
        if (match) { statementDateText = match[1]; break; }
      }
    }
  }
  const parsedStatementDate = statementDateText && parseCalendarDate(statementDateText);
  const statementYear = parsedStatementDate && parsedStatementDate.slice(0, 4);
  let statementPeriod = inferDates(periodDates[0], periodDates[1], statementYear);
  if (!statementPeriod.startDate || !statementPeriod.endDate) {
    const dateLine = lines.find(line => /\bfrom\b.+\bto\b/i.test(line)) || '';
    const dates = dateLine.match(DATE_TOKEN) || [];
    if (dates.length >= 2) statementPeriod = inferDates(dates[0], dates[1], statementYear);
  }
  const currencyLine = lines.find(line => /\bcurrency\b/i.test(line));
  const currencySummaryLine = summaryLines.find(line => /\b(?:opening|total\s+credits?|total\s+debits?|closing)\b/i.test(line) && /\b[A-Z]{3}\b/.test(line));
  const currencyEvidence = currencyLine || currencySummaryLine || '';
  const currencyName = /trinidad(?:\s+and|&)\s+tobago/i.test(currencyEvidence) ? 'TTD' : /united\s+states|u\.?s\.?\s+dollars?/i.test(currencyEvidence) ? 'USD' : null;
  const labeledCurrency = /\bcurrency\b\s*[:=-]?\s*([A-Za-z]{3})\b/i.exec(currencyEvidence);
  const currencyMatch = labeledCurrency || /\b([A-Z]{3})\b/.exec(currencyEvidence);
  const currency = currencyName || (currencyMatch ? currencyMatch[1].toUpperCase() : null);
  const statementDate = statementDateText ? parseCalendarDate(statementDateText, statementPeriod.endDate && statementPeriod.endDate.slice(0, 4)) : null;
  const statement = {
    bankId: 'republic-bank-tt',
    bankName: 'Republic Bank Limited',
    supportStatus: 'experimental / sample-tested',
    statementDate,
    statementPeriod,
    statementNumber: (flattened.match(/\bstatement\s+(?:no\.?|number|#)\s*[:#-]?\s*([A-Z0-9-]{2,40})/i) || [])[1] || null,
    currency,
    openingBalanceMinor: findLabelAmount(summaryLines, ['opening\\s+balance', 'beginning\\s+balance', 'balance\\s+brought\\s+forward', 'previous\\s+balance']),
    totalCreditsMinor: findLabelAmount(summaryLines, ['total\\s+credits?', 'credits\\s+total', 'total\\s+deposits?', 'deposits?\\s*&\\s*other\\s+credits?']),
    totalDebitsMinor: findLabelAmount(summaryLines, ['total\\s+debits?', 'debits\\s+total', 'total\\s+withdrawals?', 'cheques?\\s*&\\s*other\\s+debits?']),
    closingBalanceMinor: findLabelAmount(summaryLines, ['closing\\s+balance', 'ending\\s+balance', 'balance\\s+carried\\s+forward']),
    transactions: []
  };
  if (statement.currency && !['TTD', 'USD'].includes(statement.currency)) throw new ProfileParseError('This statement currency is not supported.');
  const tableLines = tableStart >= 0 ? lines.slice(tableStart + 1) : lines;
  const header = tableStart >= 0 ? lines[tableStart] : '';
  const tableHasDebitCredit = /\bdebit\b/i.test(header) && /\bcredit\b/i.test(header);
  const rows = buildTransactionRows(tableLines);
  const summary = { ...statement, knownCredits: 0, knownDebits: 0 };
  let previousBalance = statement.openingBalanceMinor;
  for (const row of rows) {
    const transaction = classifyRow(row, statement, previousBalance, summary, tableHasDebitCredit);
    if (!transaction) continue;
    const dateYearHint = statement.statementPeriod.endDate && statement.statementPeriod.endDate.slice(0, 4);
    let date = parseCalendarDate(row.dateText, dateYearHint);
    if (date && statement.statementPeriod.startDate && statement.statementPeriod.endDate && date > statement.statementPeriod.endDate && !/\d{4}/.test(row.dateText)) {
      date = parseCalendarDate(row.dateText, String(Number(dateYearHint) - 1));
    }
    transaction.date = date;
    if (!date) {
      transaction.requiresReview = true;
      transaction.reviewReason = 'Transaction date could not be established.';
    }
    statement.transactions.push(transaction);
    previousBalance = transaction.runningBalanceMinor;
    if (transaction.direction === 'credit') summary.knownCredits += transaction.amountMinor;
    if (transaction.direction === 'debit') summary.knownDebits += transaction.amountMinor;
  }
  return statement;
}

module.exports = { id: 'republic-bank-tt', name: 'Republic Bank Limited', supportStatus: 'experimental / sample-tested', identify, parseStatementText, ProfileParseError };
