const { randomUUID } = require('node:crypto');
const { extractPdfText, PdfInputError } = require('./engine/pdf-extractor.cjs');
const { detectBank, getBankProfile } = require('./engine/bank-detector.cjs');
const { normalizeTransaction } = require('./engine/transaction-normalizer.cjs');
const { findDuplicates } = require('./engine/duplicate-detector.cjs');
const { validateStatement } = require('./engine/statement-validator.cjs');
const { createCurrencyConverter, multiplyMinorUnits } = require('./engine/currency-converter.cjs');
const { isAllowedCategory } = require('./engine/category-suggester.cjs');
const { parseCalendarDate } = require('./schemas/statement-schema.cjs');
const { ProfileParseError } = require('./profiles/republic-bank-tt.cjs');

const IMPORT_LIFETIME_MS = 15 * 60 * 1000;
const MAX_REVIEW_ROWS = 500;
const MAX_TOKEN_PAYLOAD_BYTES = 512 * 1024;

class ImportInputError extends Error {}
class ImportAccessError extends Error {}
class ImportExpiredError extends Error {}
class ImportReviewError extends Error {}

function assertToken(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.ciphertext !== 'string' || value.ciphertext.length > 1400000) throw new ImportAccessError('Invalid import session.');
}

function getToken(cipher, value, subject, now) {
  assertToken(value);
  let payload;
  try { payload = JSON.parse(cipher.decryptImport(value, subject)); }
  catch { throw new ImportAccessError('Import session is not available. Upload the statement again.'); }
  if (!payload || payload.version !== 1 || payload.subject !== subject || typeof payload.importId !== 'string' || !Array.isArray(payload.transactions) || !payload.statement) {
    throw new ImportAccessError('Import session is not available. Upload the statement again.');
  }
  if (!Number.isFinite(Date.parse(payload.expiresAt)) || Date.parse(payload.expiresAt) <= now) throw new ImportExpiredError('This review session expired. Upload the statement again.');
  return payload;
}

function validateProfileCurrency(payload, profileCurrency) {
  if (!['USD', 'TTD'].includes(profileCurrency) || payload.transactions.some(transaction => transaction.profileCurrency !== profileCurrency)) {
    throw new ImportReviewError('The profile currency changed. Upload the statement again using the current currency.');
  }
}

function makeDefaultEdits(transactions) {
  return transactions.map(transaction => ({
    id: transaction.id,
    selected: true,
    date: transaction.date,
    description: transaction.description,
    type: transaction.type,
    category: transaction.category,
    amountMinor: transaction.amountMinor,
    reviewed: false,
    duplicateOverride: false
  }));
}

function validateEdits(transactions, edits) {
  if (edits == null) return makeDefaultEdits(transactions);
  if (!Array.isArray(edits) || edits.length !== transactions.length || edits.length > MAX_REVIEW_ROWS) throw new ImportReviewError('Review details are invalid.');
  const byId = new Map(transactions.map(transaction => [transaction.id, transaction]));
  const seen = new Set();
  const validated = edits.map(edit => {
    if (!edit || typeof edit !== 'object' || Array.isArray(edit) || Object.keys(edit).some(key => !['id', 'selected', 'date', 'description', 'type', 'category', 'amountMinor', 'reviewed', 'duplicateOverride'].includes(key))) throw new ImportReviewError('Review details are invalid.');
    const source = byId.get(edit.id);
    if (!source || seen.has(edit.id)) throw new ImportReviewError('Review details are invalid.');
    seen.add(edit.id);
    if (typeof edit.selected !== 'boolean' || typeof edit.reviewed !== 'boolean' || typeof edit.duplicateOverride !== 'boolean') throw new ImportReviewError('Review details are invalid.');
    const date = edit.date ? parseCalendarDate(edit.date) : null;
    const validDate = !edit.date || (date && date === edit.date);
    const validType = edit.type === '' || ['income', 'expense'].includes(edit.type);
    const validCategory = edit.type === '' ? edit.category === '' : isAllowedCategory(edit.category, edit.type);
    if (!validDate || typeof edit.description !== 'string' || edit.description.length > 500 || !Number.isSafeInteger(edit.amountMinor) || edit.amountMinor <= 0 || !validType || !validCategory) throw new ImportReviewError('Check the date, description, amount, type, and category for each selected transaction.');
    return { ...edit, date };
  });
  const byEditId = new Map(validated.map(edit => [edit.id, edit]));
  return transactions.map(transaction => byEditId.get(transaction.id));
}

function getFrozenAmount(transaction, editedAmount) {
  if (transaction.currency === transaction.profileCurrency) return { profileAmountMinor: editedAmount, fxRequiresReview: false };
  const converted = multiplyMinorUnits(editedAmount, transaction.exchangeRate);
  return {
    profileAmountMinor: converted,
    fxRequiresReview: converted == null || !transaction.rateDate || !transaction.rateSource
  };
}

function reviewPayload(payload, edits, existingTransactions, statementDate) {
  let statement = payload.statement;
  if (statementDate !== undefined) {
    const parsedDate = typeof statementDate === 'string' ? parseCalendarDate(statementDate) : null;
    if (statementDate !== '' && (!parsedDate || parsedDate !== statementDate)) throw new ImportReviewError('Enter a valid statement date.');
    statement = { ...statement, statementDate: parsedDate };
  }
  const validatedEdits = validateEdits(payload.transactions, edits);
  const rows = payload.transactions.map((source, index) => {
    const edit = validatedEdits[index];
    const converted = getFrozenAmount(source, edit.amountMinor);
    const type = edit.type;
    const direction = type === 'income' ? 'credit' : type === 'expense' ? 'debit' : null;
    const needsReview = !source.date || !source.description || !source.direction || source.requiresReview || converted.fxRequiresReview;
    return {
      id: source.id,
      selected: edit.selected,
      date: edit.date,
      description: edit.description,
      type,
      category: edit.category,
      amountMinor: edit.amountMinor,
      originalCurrency: source.currency,
      profileCurrency: source.profileCurrency,
      profileAmountMinor: converted.profileAmountMinor,
      exchangeRate: source.exchangeRate,
      rateDate: source.rateDate,
      rateSource: source.rateSource,
      runningBalanceMinor: source.runningBalanceMinor,
      direction,
      originalDirection: source.direction,
      referenceNumber: source.referenceNumber,
      categoryConfidence: source.categoryConfidence,
      requiresReview: needsReview,
      reviewReason: source.reviewReason || source.fxReason || (converted.fxRequiresReview ? 'Historical exchange rate requires manual review.' : null),
      reviewed: edit.reviewed,
      duplicateOverride: edit.duplicateOverride
    };
  });
  const validationTransactions = rows.map(row => ({
    date: row.date,
    description: row.description,
    amountMinor: row.amountMinor,
    currency: row.originalCurrency,
    direction: row.direction,
    runningBalanceMinor: row.runningBalanceMinor
  }));
  const validation = validateStatement(statement, validationTransactions);
  const duplicates = findDuplicates(rows.map(row => ({
    ...row,
    currency: row.originalCurrency,
    profileCurrency: row.profileCurrency,
    type: row.type
  })), existingTransactions);
  rows.forEach((row, index) => {
    row.duplicate = duplicates[index];
    if (edits == null) row.selected = !row.requiresReview && row.duplicate.status === 'new';
  });
  const selected = rows.filter(row => row.selected);
  const totals = selected.reduce((sum, row) => {
    if (!Number.isSafeInteger(row.profileAmountMinor)) {
      sum.unconverted += 1;
    } else if (row.type === 'income') sum.incomeMinor += row.profileAmountMinor;
    else sum.expenseMinor += row.profileAmountMinor;
    if (row.duplicate.status === 'exact-duplicate' || row.duplicate.status === 'possible-duplicate') sum.duplicateCount += 1;
    if (row.requiresReview || row.duplicate.status === 'requires-review' || row.duplicate.status === 'possible-duplicate' || row.duplicate.status === 'exact-duplicate') sum.flaggedCount += 1;
    return sum;
  }, { selectedCount: selected.length, excludedCount: rows.length - selected.length, flaggedCount: 0, duplicateCount: 0, unconverted: 0, incomeMinor: 0, expenseMinor: 0 });
  return { importId: payload.importId, expiresAt: payload.expiresAt, statement, transactions: rows, validation, totals };
}

function createStatementImportService({ cipher, reserveImport, writeImportTransactions, fetchRates, now = Date.now }) {
  async function createReview({ pdfBuffer, subject, profileCurrency, existingTransactions, bankProfile }) {
    const selectedProfile = bankProfile == null ? null : getBankProfile(bankProfile);
    if (bankProfile != null && !selectedProfile) throw new ImportInputError('Select a supported bank.');
    let extracted;
    try { extracted = await extractPdfText(pdfBuffer); }
    catch (error) {
      if (error instanceof PdfInputError) throw new ImportInputError(error.message);
      throw error;
    }
    const detectedProfile = detectBank(extracted.text);
    if (detectedProfile && selectedProfile && detectedProfile.id !== selectedProfile.id) throw new ImportInputError('The selected bank does not match the statement.');
    const profile = selectedProfile || detectedProfile;
    if (!profile) throw new ImportInputError('The bank could not be detected. Select a supported bank and try again.');
    const bankManuallySelected = Boolean(selectedProfile && !detectedProfile);
    let statement;
    try { statement = profile.parseStatementText(extracted.text, { bankSelected: bankManuallySelected }); }
    catch (error) {
      if (error instanceof ProfileParseError) throw new ImportInputError(error.message);
      throw error;
    }
    statement.pageCount = extracted.pageCount;
    statement.bankIdentification = bankManuallySelected ? 'user-selected' : 'detected';
    if (!statement.currency) throw new ImportInputError('The statement currency could not be identified.');
    if (!['USD', 'TTD'].includes(profileCurrency)) throw new ImportInputError('Your profile currency could not be confirmed.');
    if (!Array.isArray(statement.transactions) || statement.transactions.length > MAX_REVIEW_ROWS) throw new ImportInputError('This statement has too many transactions to review.');
    const normalized = statement.transactions.map(transaction => {
      const row = normalizeTransaction(transaction);
      if (!bankManuallySelected) return row;
      return { ...row, requiresReview: true, reviewReason: [row.reviewReason, 'Bank selected manually; verify this transaction against your statement.'].filter(Boolean).join(' ') };
    });
    const converter = createCurrencyConverter({ fetchRates });
    const converted = await converter(normalized, profileCurrency, statement.statementPeriod);
    const expiresAt = new Date(now() + IMPORT_LIFETIME_MS).toISOString();
    const transactions = normalized.map((transaction, index) => ({
      id: randomUUID(),
      ...transaction,
      currency: transaction.currency,
      profileCurrency,
      profileAmountMinor: converted[index] && converted[index].convertedAmountMinor,
      exchangeRate: converted[index] && converted[index].exchangeRate || null,
      rateDate: converted[index] && converted[index].rateDate || null,
      rateSource: converted[index] && converted[index].rateSource || null,
      fxReason: converted[index] && converted[index].reason || null
    }));
    const payload = {
      version: 1,
      subject,
      importId: randomUUID(),
      expiresAt,
      statement,
      transactions
    };
    const serialized = JSON.stringify(payload);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_TOKEN_PAYLOAD_BYTES) throw new ImportInputError('This statement contains too much transaction detail to review in one session.');
    const token = cipher.encryptImport(serialized, subject);
    const review = reviewPayload(payload, null, existingTransactions);
    return { token, review };
  }

  function review({ token, subject, edits, statementDate, existingTransactions, profileCurrency }) {
    const payload = getToken(cipher, token, subject, now());
    validateProfileCurrency(payload, profileCurrency);
    return reviewPayload(payload, edits, existingTransactions, statementDate);
  }

  function validateApproval({ token, subject, edits, statementDate, confirmation, acceptUnreviewed, expectedDuplicates, existingTransactions, profileCurrency }) {
    if (confirmation !== true) throw new ImportReviewError('Explicit confirmation is required.');
    if (acceptUnreviewed !== undefined && typeof acceptUnreviewed !== 'boolean') throw new ImportReviewError('Review details are invalid.');
    const payload = getToken(cipher, token, subject, now());
    validateProfileCurrency(payload, profileCurrency);
    const review = reviewPayload(payload, edits, existingTransactions, statementDate);
    if (!review.transactions.length || review.totals.selectedCount < 1) throw new ImportReviewError('Select at least one transaction to import.');
    if (!review.validation.valid) throw new ImportReviewError('Statement validation must be resolved before approval.');
    const selected = review.transactions.filter(row => row.selected);
    if (expectedDuplicates !== undefined) {
      if (!Array.isArray(expectedDuplicates) || expectedDuplicates.length !== selected.length ||
          selected.some((row, index) => !expectedDuplicates[index] || expectedDuplicates[index].id !== row.id ||
            expectedDuplicates[index].status !== row.duplicate.status || expectedDuplicates[index].reason !== row.duplicate.reason)) {
        throw new ImportReviewError('Duplicate status changed. Select Recheck before importing.');
      }
    }
    for (const row of selected) {
      if (acceptUnreviewed && row.duplicate.status !== 'new') throw new ImportReviewError('Review duplicate warnings before importing.');
      if (acceptUnreviewed && (!row.date || !row.description.trim() || !row.type || !row.category)) throw new ImportReviewError('A selected transaction needs more information.');
      if (row.requiresReview && !row.reviewed && !acceptUnreviewed) throw new ImportReviewError('Review all selected transactions marked for attention.');
      if (row.duplicate.status === 'requires-review') throw new ImportReviewError('A selected transaction needs more information.');
      if (row.duplicate.status === 'exact-duplicate' && (!row.reviewed || !row.duplicateOverride)) throw new ImportReviewError('Confirm any exact duplicates before importing.');
      if (row.duplicate.status === 'possible-duplicate' && !row.reviewed) throw new ImportReviewError('Review possible duplicates before importing.');
      if (!Number.isSafeInteger(row.profileAmountMinor) || row.profileAmountMinor <= 0) throw new ImportReviewError('A selected transaction has no usable profile-currency amount.');
    }
    return { payload, review, selected };
  }

  async function prepare(input) {
    const { selected } = validateApproval(input);
    const reservationId = randomUUID();
    await reserveImport(input.subject, reservationId, selected.map(row => row.id));
    return { ready: true, reservationId };
  }

  async function approve(input) {
    const { payload, review, selected } = validateApproval(input);
    if (typeof input.reservationId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(input.reservationId)) throw new ImportReviewError('Prepare the import before saving.');
    const savedIds = await writeImportTransactions(input.subject, input.reservationId, selected.map(row => ({
        requestId: row.id,
        type: row.type,
        category: row.category,
        amountMinor: row.profileAmountMinor,
        description: row.description,
        date: row.date
      })), input.profileCurrency);
    return {
      importId: payload.importId,
      saved: savedIds.length,
      skipped: 0,
      excluded: review.totals.excludedCount,
      warnings: selected.filter(row => row.requiresReview || row.duplicate.status !== 'new').length,
      savedIds
    };
  }

  return { createReview, review, prepare, approve };
}

module.exports = { createStatementImportService, ImportInputError, ImportAccessError, ImportExpiredError, ImportReviewError, IMPORT_LIFETIME_MS, MAX_REVIEW_ROWS, MAX_TOKEN_PAYLOAD_BYTES };
