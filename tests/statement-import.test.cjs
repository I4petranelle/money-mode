const assert = require('node:assert/strict');
const test = require('node:test');
const { createTokenCipher } = require('../server/token-crypto.cjs');
const { extractPdfText, MAX_PDF_BYTES, MAX_PAGES } = require('../server/statement-import/engine/pdf-extractor.cjs');
const { normalizeTransaction } = require('../server/statement-import/engine/transaction-normalizer.cjs');
const { findDuplicates } = require('../server/statement-import/engine/duplicate-detector.cjs');
const { validateStatement } = require('../server/statement-import/engine/statement-validator.cjs');
const { createCurrencyConverter, createFrankfurterProvider, multiplyMinorUnits } = require('../server/statement-import/engine/currency-converter.cjs');
const { parseMinorUnits, parseCalendarDate } = require('../server/statement-import/schemas/statement-schema.cjs');
const republicBank = require('../server/statement-import/profiles/republic-bank-tt.cjs');
const { createStatementImportService, ImportAccessError, ImportInputError, ImportReviewError } = require('../server/statement-import/import-review.cjs');
function fakeImportWriter(write) {
  return async (subject, importId, inputs) => {
    for (const input of inputs) await write(subject, input);
    return inputs.map(input => input.requestId);
  };
}
const reservationId = '4a0d964b-b0c8-4cea-b0da-03f88393d775';

const sampleText = [
  'REPUBLIC BANK LIMITED',
  'Statement Date: 30/11/2026',
  'Statement Period: 26/11/2026 to 30/11/2026',
  'Currency: TTD',
  'Opening Balance: TTD 0.00',
  'Total Credits: TTD 1,500.00',
  'Total Debits: TTD 0.00',
  'Closing Balance: TTD 1,500.00',
  'Date Description Amount Balance',
  '26/11/2026 Deposit 100.00 100.00',
  '27/11/2026 IB TRANSFER To go towards',
  'costume 1,400.00 1,500.00'
].join('\n');

function makePdf(pages) {
  const objects = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  const kids = pages.map((_, index) => (3 + index * 2) + ' 0 R').join(' ');
  objects.push('<< /Type /Pages /Kids [' + kids + '] /Count ' + pages.length + ' >>');
  const fontId = 3 + pages.length * 2;
  pages.forEach((lines, index) => {
    const pageId = 3 + index * 2;
    const contentId = pageId + 1;
    const operators = lines.length
      ? 'BT /F1 11 Tf 60 760 Td ' + lines.map((line, lineIndex) => (lineIndex ? '0 -16 Td ' : '') + '(' + line.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)') + ') Tj').join(' ') + ' ET'
      : 'BT /F1 11 Tf ET';
    const content = Buffer.from(operators, 'ascii');
    objects[pageId - 1] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ' + fontId + ' 0 R >> >> /Contents ' + contentId + ' 0 R >>';
    objects[contentId - 1] = '<< /Length ' + content.length + ' >>\nstream\n' + operators + '\nendstream';
  });
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  offsets.slice(1).forEach(offset => { pdf += String(offset).padStart(10, '0') + ' 00000 n \n'; });
  pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF';
  return Buffer.from(pdf, 'ascii');
}

function sampleStatement(overrides = {}) {
  return {
    bankId: 'republic-bank-tt',
    bankName: 'Republic Bank Limited',
    supportStatus: 'available',
    statementDate: '2026-11-30',
    statementPeriod: { startDate: '2026-11-26', endDate: '2026-11-30' },
    currency: 'TTD',
    openingBalanceMinor: 0,
    totalCreditsMinor: 150000,
    totalDebitsMinor: 0,
    closingBalanceMinor: 150000,
    transactions: [
      { date: '2026-11-26', description: 'Deposit', amountMinor: 10000, direction: 'credit', runningBalanceMinor: 10000, currency: 'TTD' },
      { date: '2026-11-27', description: 'IB TRANSFER To go towards costume', amountMinor: 140000, direction: 'credit', runningBalanceMinor: 150000, currency: 'TTD' }
    ],
    ...overrides
  };
}

function cipherForTests() {
  const key = Buffer.alloc(32, 7).toString('base64url');
  return createTokenCipher({ test: key }, 'test');
}

test('extracts text and wrapped descriptions from a synthetic Republic Bank PDF', async () => {
  const lines = sampleText.split('\n');
  const extracted = await extractPdfText(makePdf([lines]));
  assert.equal(extracted.pageCount, 1);
  assert.match(extracted.text, /IB TRANSFER To go towards/);
  const statement = republicBank.parseStatementText(extracted.text);
  assert.equal(statement.bankId, 'republic-bank-tt');
  assert.equal(statement.statementDate, '2026-11-30');
  assert.deepEqual(statement.statementPeriod, { startDate: '2026-11-26', endDate: '2026-11-30' });
  assert.equal(statement.currency, 'TTD');
  assert.equal(statement.openingBalanceMinor, 0);
  assert.equal(statement.totalCreditsMinor, 150000);
  assert.equal(statement.totalDebitsMinor, 0);
  assert.equal(statement.closingBalanceMinor, 150000);
  assert.equal(statement.transactions[1].description, 'IB TRANSFER To go towards costume');
  assert.equal(statement.transactions[1].amountMinor, 140000);
  assert.equal(statement.transactions[1].direction, 'credit');
  assert.equal(statement.supportStatus, 'available');
});

test('imports a synthetic statement with permanently replaced account identifiers', async () => {
  const lines = sampleText.split('\n');
  lines.splice(1, 0, 'Account holder: REDACTED', 'Account number: REDACTED');
  const service = createStatementImportService({ cipher: cipherForTests() });
  const { review } = await service.createReview({
    pdfBuffer: makePdf([lines]), subject: 'user-one', profileCurrency: 'TTD', existingTransactions: []
  });
  assert.equal(review.validation.valid, true);
  assert.equal(review.transactions.length, 2);
  assert.equal(review.transactions[1].amountMinor, 140000);
});

test('reads dated balance summaries and excludes the page footer from wrapped transactions', async () => {
  const lines = [
    'Statement Period: 01/02/2025 to 05/02/2025',
    'Currency: TTD',
    'Beginning Balance',
    'as of 01/02/2025 0.00',
    'Deposits & Other Credits 1,300.00',
    'Cheques & Other Debits 0.00',
    'Ending Balance',
    'as of 05/02/2025 1,300.00',
    'Date Cheque # Description Amount Balance',
    '01/02 Deposit 70.00 70.00',
    '02/02 Transfer for',
    'supplies 1,230.00 1,300.00',
    'Page: 1',
    'SEE OVERLEAF',
    'Head Office 18-22 Example Street Phone 555 123 4567'
  ];
  const writes = [];
  const service = createStatementImportService({ cipher: cipherForTests(), writeImportTransactions: fakeImportWriter(async (...args) => writes.push(args)) });
  const input = { pdfBuffer: makePdf([lines]), subject: 'user-one', bankProfile: 'republic-bank-tt', profileCurrency: 'TTD', existingTransactions: [] };
  const { token, review } = await service.createReview(input);
  assert.equal(review.statement.statementDate, null);
  assert.equal(review.statement.openingBalanceMinor, 0);
  assert.equal(review.statement.totalCreditsMinor, 130000);
  assert.equal(review.statement.totalDebitsMinor, 0);
  assert.equal(review.statement.closingBalanceMinor, 130000);
  assert.deepEqual(review.transactions.map(row => [row.description, row.amountMinor, row.runningBalanceMinor, row.type]), [
    ['Deposit', 7000, 7000, 'income'],
    ['Transfer for supplies', 123000, 130000, 'income']
  ]);
  assert.deepEqual(review.validation.errors.map(error => error.code), ['statement-date-missing']);
  const edits = review.transactions.map(row => ({
    id: row.id, selected: true, date: row.date, description: row.description, type: row.type,
    category: row.category, amountMinor: row.amountMinor, reviewed: true, duplicateOverride: false
  }));
  const reviewInput = { token, subject: input.subject, edits, existingTransactions: [], profileCurrency: 'TTD' };
  assert.throws(() => service.review({ ...reviewInput, statementDate: '2025-02-30' }), /valid statement date/i);
  await assert.rejects(service.approve({ ...reviewInput, confirmation: true }), /validation/i);
  const checked = service.review({ ...reviewInput, statementDate: '2025-02-05' });
  assert.equal(checked.validation.valid, true);
  await service.approve({ ...reviewInput, statementDate: '2025-02-05', confirmation: true, reservationId });
  assert.deepEqual(writes.map(([, transaction]) => [transaction.type, transaction.amountMinor]), [['income', 7000], ['income', 123000]]);
});

test('reads the date under a periodic statement heading without using unrelated dates', async () => {
  const lines = [
    'REPUBLIC BANK LIMITED',
    'PERIODIC STATEMENT',
    'Example Street Date: 05/02/2025',
    'Period: 01/02/2025 to 05/02/2025',
    'Currency: TTD',
    'Beginning Balance',
    'as of 01/02/2025 0.00',
    'Deposits & Other Credits 70.00',
    'Cheques & Other Debits 0.00',
    'Ending Balance',
    'as of 05/02/2025 70.00',
    'Date Description Amount Balance',
    '01/02 Deposit 70.00 70.00'
  ];
  const extracted = await extractPdfText(makePdf([lines]));
  const statement = republicBank.parseStatementText(extracted.text);
  assert.equal(statement.statementDate, '2025-02-05');
  assert.equal(validateStatement(statement).valid, true);
  const sameLineDate = lines.filter(line => !line.includes('Example Street Date:'));
  sameLineDate[1] = 'PERIODIC STATEMENT Date: 05/02/2025';
  assert.equal(republicBank.parseStatementText(sameLineDate.join('\n')).statementDate, '2025-02-05');
  const missingDate = lines.filter(line => !line.includes('Example Street Date:'));
  missingDate.splice(3, 0, 'Unrelated Date: 04/02/2025');
  assert.equal(republicBank.parseStatementText(missingDate.join('\n')).statementDate, null);
});

test('does not use a date or the next summary label as a missing balance', () => {
  const text = [
    'REPUBLIC BANK LIMITED',
    'Beginning Balance',
    'Deposits & Other Credits 10.00',
    'Ending Balance',
    'as of 05/02/2025',
    'Statement Date: 05/02/2025',
    'Date Description Amount Balance',
    '01/02 Deposit 10.00 10.00'
  ].join('\n');
  const statement = republicBank.parseStatementText(text);
  assert.equal(statement.openingBalanceMinor, null);
  assert.equal(statement.totalCreditsMinor, 1000);
  assert.equal(statement.closingBalanceMinor, null);
});

test('continues reading transactions after a page footer', async () => {
  const pages = [[
    'REPUBLIC BANK LIMITED',
    'Statement Date: 05/02/2025',
    'Statement Period: 01/02/2025 to 05/02/2025',
    'Currency: TTD',
    'Opening Balance: 0.00',
    'Total Credits: 90.00',
    'Total Debits: 0.00',
    'Closing Balance: 90.00',
    'Date Description Amount Balance',
    '01/02 Deposit 70.00 70.00',
    'Page: 1',
    'Phone 555 123 4567'
  ], [
    'Date Description Amount Balance',
    '02/02 Transfer 20.00 90.00',
    'Page: 2'
  ]];
  const extracted = await extractPdfText(makePdf(pages));
  const statement = republicBank.parseStatementText(extracted.text);
  assert.deepEqual(statement.transactions.map(row => [row.amountMinor, row.runningBalanceMinor, row.direction]), [
    [7000, 7000, 'credit'], [2000, 9000, 'credit']
  ]);
  assert.equal(validateStatement(statement).valid, true);
});

test('reports unsupported Republic Bank statement currencies as an input error', async () => {
  const service = createStatementImportService({ cipher: cipherForTests(), writeTransaction: async () => {} });
  const pdf = makePdf([sampleText.replace(/TTD/g, 'EUR').split('\n')]);
  await assert.rejects(service.createReview({ pdfBuffer: pdf, subject: 'user-one', profileCurrency: 'TTD', existingTransactions: [] }), ImportInputError);
});

test('allows an explicit bank selection for an image-only logo and requires transaction review', async () => {
  const writes = [];
  const service = createStatementImportService({ cipher: cipherForTests(), writeTransaction: async (...args) => writes.push(args) });
  const pdfBuffer = makePdf([sampleText.split('\n').slice(1)]);
  const input = { pdfBuffer, subject: 'user-one', profileCurrency: 'TTD', existingTransactions: [] };
  await assert.rejects(service.createReview(input), /bank could not be detected/i);
  await assert.rejects(service.createReview({ ...input, bankProfile: 'unknown' }), /select a supported bank/i);
  const { token, review } = await service.createReview({ ...input, bankProfile: 'republic-bank-tt' });
  assert.equal(review.statement.bankIdentification, 'user-selected');
  assert.equal(review.validation.valid, true);
  assert.ok(review.transactions.every(row => row.requiresReview && !row.selected && /bank selected manually/i.test(row.reviewReason)));
  const edits = review.transactions.map(row => ({ id: row.id, selected: true, date: row.date, description: row.description, type: row.type, category: row.category, amountMinor: row.amountMinor, reviewed: false, duplicateOverride: false }));
  await assert.rejects(service.approve({ token, subject: input.subject, edits, confirmation: true, existingTransactions: [], profileCurrency: 'TTD' }), /review all selected/i);
  assert.equal(writes.length, 0);
});

test('rejects malformed, empty, scanned, oversized, and over-page-limit PDFs', async () => {
  await assert.rejects(extractPdfText(Buffer.from('%PDF-not-a-valid-document')), /valid, text-based PDF/);
  await assert.rejects(extractPdfText(makePdf([[]])), /too little selectable text/);
  await assert.rejects(extractPdfText(Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(MAX_PDF_BYTES)])), /Invalid PDF file/);
  await assert.rejects(extractPdfText(makePdf(Array.from({ length: MAX_PAGES + 1 }, () => ['page']))), /between 1 and 50 pages/);
});

test('reports missing parser dependencies as server failures, not invalid PDFs', async () => {
  const Module = require('node:module');
  const originalLoad = Module._load;
  const failure = new Error('Parser dependency unavailable');
  try {
    Module._load = function (name, ...args) {
      if (name === '@napi-rs/canvas') throw failure;
      return originalLoad.call(this, name, ...args);
    };
    await assert.rejects(extractPdfText(makePdf([['Synthetic statement text']])), error => error === failure);
  } finally {
    Module._load = originalLoad;
  }
});

test('accepts a text PDF containing multiple pages', async () => {
  const extracted = await extractPdfText(makePdf([['Republic Bank Limited'], ['Account activity']]));
  assert.equal(extracted.pageCount, 2);
  assert.match(extracted.text, /Account activity/);
});

test('parses exact money and calendar dates without float arithmetic', () => {
  assert.equal(parseMinorUnits('TTD 1,500.00'), 150000);
  assert.equal(parseMinorUnits('1.400,75'), 140075);
  assert.equal(parseMinorUnits('(20.05)'), -2005);
  assert.equal(parseMinorUnits('1,23,456.78'), null);
  assert.equal(parseMinorUnits('not money'), null);
  assert.equal(parseCalendarDate('01/01', '2027'), '2027-01-01');
  assert.equal(parseCalendarDate('30/02/2027'), null);
});

test('infers credit/debit from balance movement and supports dates crossing year end', () => {
  const text = [
    'REPUBLIC BANK LIMITED',
    'Statement Date: 02/01/2027',
    'Statement Period: 30/12/2026 to 02/01/2027',
    'Currency: TTD',
    'Opening Balance: 100.00',
    'Total Credits: 0.00',
    'Total Debits: 20.00',
    'Closing Balance: 80.00',
    'Date Description Amount Balance',
    '01/01/2027 Withdrawal 20.00 80.00'
  ].join('\n');
  const statement = republicBank.parseStatementText(text);
  assert.deepEqual(statement.statementPeriod, { startDate: '2026-12-30', endDate: '2027-01-02' });
  assert.equal(statement.transactions[0].direction, 'debit');
  assert.equal(statement.transactions[0].date, '2027-01-01');
  assert.equal(validateStatement(statement).valid, true);
});

test('infers the statement year from a two-digit statement date and reads currency from summary lines', () => {
  const text = [
    'REPUBLIC BANK LIMITED',
    'Statement Date: 02/01/27',
    'Statement Period: 30/12 to 02/01',
    'Opening Balance: TTD 100.00',
    'Total Credits: TTD 0.00',
    'Total Debits: TTD 20.00',
    'Closing Balance: TTD 80.00',
    'Date Description Amount Balance',
    '01/01 Withdrawal 20.00 80.00'
  ].join('\n');
  const statement = republicBank.parseStatementText(text);
  assert.equal(statement.currency, 'TTD');
  assert.deepEqual(statement.statementPeriod, { startDate: '2026-12-30', endDate: '2027-01-02' });
  assert.equal(statement.statementDate, '2027-01-02');
  assert.equal(statement.transactions[0].date, '2027-01-01');
});

test('supports explicit debit and credit columns', () => {
  const text = [
    'REPUBLIC BANK LIMITED',
    'Statement Date: 01/12/2026',
    'Statement Period: 01/12/2026 to 01/12/2026',
    'Currency: TTD',
    'Opening Balance: 100.00',
    'Total Credits: 0.00',
    'Total Debits: 20.00',
    'Closing Balance: 80.00',
    'Date Description Debit Credit Balance',
    '01/12/2026 Purchase 20.00 0.00 80.00'
  ].join('\n');
  const statement = republicBank.parseStatementText(text);
  assert.equal(statement.transactions[0].direction, 'debit');
  assert.equal(statement.transactions[0].amountMinor, 2000);
});

test('preserves reference numbers and ignores summary lines after the transaction table', () => {
  const text = [
    'REPUBLIC BANK LIMITED',
    'Statement Date: 26/11/2026',
    'Statement Period: 26/11/2026 to 26/11/2026',
    'Currency: TTD',
    'Opening Balance: 0.00',
    'Total Credits: 100.00',
    'Total Debits: 0.00',
    'Closing Balance: 100.00',
    'Date Description Reference Amount Balance',
    '26/11/2026 Deposit 12345 100.00 100.00',
    'Total credits 100.00'
  ].join('\n');
  const statement = republicBank.parseStatementText(text);
  assert.equal(statement.transactions.length, 1);
  assert.equal(statement.transactions[0].description, 'Deposit');
  assert.equal(statement.transactions[0].referenceNumber, '12345');
  assert.equal(statement.transactions[0].amountMinor, 10000);
});

test('does not guess unsigned direction when balance and totals are ambiguous', () => {
  const text = [
    'REPUBLIC BANK LIMITED',
    'Statement Date: 26/11/2026',
    'Statement Period: 26/11/2026 to 26/11/2026',
    'Currency: TTD',
    'Opening Balance: 100.00',
    'Total Credits: 20.00',
    'Total Debits: 20.00',
    'Closing Balance: 100.00',
    'Date Description Amount Balance',
    '26/11/2026 Adjustment 20.00 100.00'
  ].join('\n');
  const statement = republicBank.parseStatementText(text);
  assert.equal(statement.transactions[0].direction, null);
  assert.equal(statement.transactions[0].requiresReview, true);
});

test('normalizes income and expenses while flagging missing context and rejecting invalid values', () => {
  assert.equal(normalizeTransaction({ date: '26/11/2026', description: 'Payroll', amountMinor: 20000, currency: 'TTD', direction: 'credit' }).type, 'income');
  assert.equal(normalizeTransaction({ date: '2026-11-26', description: 'Grocery store', amountMinor: 5000, currency: 'USD', direction: 'debit' }).type, 'expense');
  const unclear = normalizeTransaction({ date: null, description: '', amountMinor: 100, currency: 'TTD', direction: null });
  assert.equal(unclear.requiresReview, true);
  assert.equal(unclear.date, null);
  assert.throws(() => normalizeTransaction({ date: '2026-11-26', amountMinor: 0, currency: 'TTD', direction: 'credit' }), /amount/);
  assert.throws(() => normalizeTransaction({ date: '2026-11-26', amountMinor: 100, currency: 'EUR', direction: 'credit' }), /currency/);
});

test('duplicate detection is conservative for existing and in-statement transactions', () => {
  const transactions = [
    { id: 'one', date: '2026-11-26', amountMinor: 1000, profileAmountMinor: 1000, originalCurrency: 'TTD', currency: 'TTD', profileCurrency: 'TTD', type: 'expense', description: 'Market 21' },
    { id: 'two', date: '2026-11-26', amountMinor: 1000, profileAmountMinor: 1000, originalCurrency: 'TTD', currency: 'TTD', profileCurrency: 'TTD', type: 'expense', description: 'Market 21' },
    { id: 'three', date: '2026-11-26', amountMinor: 1000, profileAmountMinor: 1000, originalCurrency: 'TTD', currency: 'TTD', profileCurrency: 'TTD', type: 'expense', description: 'Bus fare' }
  ];
  const existing = [{ id: 'saved', date: '2026-11-26', amountMinor: 1000, currency: 'TTD', type: 'expense', description: 'Market 21' }];
  const results = findDuplicates(transactions, existing);
  assert.equal(results[0].status, 'exact-duplicate');
  assert.equal(results[1].status, 'exact-duplicate');
  assert.equal(results[1].reason, 'Matches another transaction in this statement.');
  assert.equal(results[2].status, 'new');
  assert.equal(findDuplicates([{ ...transactions[0], description: 'Market Central Food shop' }], [{ ...existing[0], description: 'Market Central Food' }])[0].status, 'possible-duplicate');
  assert.equal(findDuplicates([{ ...transactions[0], description: 'Different merchant' }], existing)[0].status, 'new');
  const referenceTransactions = [
    { ...transactions[0], id: 'ref-one', referenceNumber: '1001' },
    { ...transactions[0], id: 'ref-two', referenceNumber: '1002' }
  ];
  assert.deepEqual(findDuplicates(referenceTransactions).map(result => result.status), ['new', 'new']);
});

test('statement validation checks reconciliation, transaction totals, dates, and running balances', () => {
  assert.equal(validateStatement(sampleStatement()).valid, true);
  const closingMismatch = validateStatement(sampleStatement({ closingBalanceMinor: 150001 }));
  assert.equal(closingMismatch.valid, false);
  assert.ok(closingMismatch.errors.some(error => error.code === 'statement-reconciliation-failed'));
  const missingTransaction = validateStatement(sampleStatement({ transactions: [sampleStatement().transactions[0]] }));
  assert.ok(missingTransaction.errors.some(error => error.code === 'credit-total-mismatch'));
  const missingSummary = validateStatement(sampleStatement({ totalDebitsMinor: null }));
  assert.ok(missingSummary.errors.some(error => error.code === 'debits-missing'));
});

test('converts and rounds using integer minor units with one historical lookup per pair and range', async () => {
  let calls = 0;
  const converter = createCurrencyConverter({ fetchRates: async request => {
    calls += 1;
    assert.deepEqual(request, { fromCurrency: 'USD', toCurrency: 'TTD', startDate: '2026-11-19', endDate: '2026-11-30' });
    return [
      { date: '2026-11-25', base: 'USD', quote: 'TTD', rate: 6.7 },
      { date: '2026-11-26', base: 'USD', quote: 'TTD', rate: 6.8 }
    ];
  } });
  const transactions = [
    { date: '2026-11-26', amountMinor: 12500, currency: 'USD' },
    { date: '2026-11-27', amountMinor: 10000, currency: 'USD' }
  ];
  const converted = await converter(transactions, 'TTD', { startDate: '2026-11-26', endDate: '2026-11-30' });
  assert.equal(calls, 1);
  assert.equal(converted[0].convertedAmountMinor, 85000);
  assert.equal(converted[0].exchangeRate, '6.8');
  assert.equal(converted[1].rateDate, '2026-11-26');
  assert.equal(converted[1].convertedAmountMinor, 68000);
  assert.equal(multiplyMinorUnits(100, 1.005), 101);
});

test('same-currency conversion is unchanged and failed or invalid rates need review', async () => {
  const same = createCurrencyConverter({ fetchRates: async () => { throw new Error('must not fetch'); } });
  assert.deepEqual(await same([{ date: '2026-11-26', amountMinor: 123, currency: 'TTD' }], 'TTD', { startDate: '2026-11-26', endDate: '2026-11-26' }), [
    { convertedAmountMinor: 123, exchangeRate: null, rateDate: null, requiresReview: false }
  ]);
  const missing = createCurrencyConverter({ fetchRates: async () => { throw new Error('offline'); } });
  assert.equal((await missing([{ date: '2026-11-26', amountMinor: 100, currency: 'USD' }], 'TTD', { startDate: '2026-11-26', endDate: '2026-11-26' }))[0].requiresReview, true);
  let wideRangeFetched = false;
  const wideRange = createCurrencyConverter({ fetchRates: async () => { wideRangeFetched = true; return []; } });
  assert.equal((await wideRange([{ date: '2020-01-01', amountMinor: 100, currency: 'USD' }], 'TTD', { startDate: '2020-01-01', endDate: '2022-01-01' }))[0].requiresReview, true);
  assert.equal(wideRangeFetched, false);
  const invalid = createCurrencyConverter({ fetchRates: async () => [{ date: '2026-11-26', base: 'TTD', quote: 'USD', rate: 0 }] });
  assert.equal((await invalid([{ date: '2026-11-26', amountMinor: 100, currency: 'TTD' }], 'USD', { startDate: '2026-11-26', endDate: '2026-11-26' }))[0].convertedAmountMinor, null);
  const reverse = createCurrencyConverter({ fetchRates: async () => [{ date: '2026-11-26', base: 'TTD', quote: 'USD', rate: 0.148 }] });
  const reverseResult = await reverse([{ date: '2026-11-26', amountMinor: 100000, currency: 'TTD' }], 'USD', { startDate: '2026-11-26', endDate: '2026-11-26' });
  assert.equal(reverseResult[0].convertedAmountMinor, 14800);
  assert.equal(reverseResult[0].rateDate, '2026-11-26');
});

test('Frankfurter requests only currency pair and date range and returns dated rates', async () => {
  let calledUrl;
  const provider = createFrankfurterProvider({ fetchImpl: async url => {
    calledUrl = new URL(url);
    return { ok: true, json: async () => [{ date: '2026-11-26', base: 'USD', quote: 'TTD', rate: 6.74 }] };
  } });
  const rates = await provider({ fromCurrency: 'USD', toCurrency: 'TTD', startDate: '2026-11-19', endDate: '2026-11-30' });
  assert.equal(calledUrl.origin, 'https://api.frankfurter.dev');
  assert.equal(calledUrl.searchParams.get('base'), 'USD');
  assert.equal(calledUrl.searchParams.get('quotes'), 'TTD');
  assert.equal(calledUrl.searchParams.get('from'), '2026-11-19');
  assert.equal(calledUrl.searchParams.get('to'), '2026-11-30');
  assert.equal(rates[0].rate, 6.74);
});

test('foreign exchange rates are frozen in the encrypted review session', async () => {
  let calls = 0;
  const service = createStatementImportService({
    cipher: cipherForTests(),
    fetchRates: async () => {
      calls += 1;
      return [{ date: '2026-11-26', base: 'USD', quote: 'TTD', rate: calls === 1 ? 6.8 : 9 }];
    },
    writeTransaction: async () => {}
  });
  const usdPdf = makePdf([sampleText.replace(/TTD/g, 'USD').split('\n')]);
  const { token, review } = await service.createReview({ pdfBuffer: usdPdf, subject: 'user-one', profileCurrency: 'TTD', existingTransactions: [] });
  assert.equal(calls, 1);
  assert.equal(review.transactions[0].exchangeRate, '6.8');
  assert.equal(review.transactions[0].rateDate, '2026-11-26');
  assert.equal(review.transactions[0].profileAmountMinor, 68000, JSON.stringify(review.transactions[0]));
  const edited = review.transactions.map(transaction => ({ id: transaction.id, selected: false, date: transaction.date, description: transaction.description, type: transaction.type, category: transaction.category, amountMinor: transaction.amountMinor * 2, reviewed: true, duplicateOverride: false }));
  const updated = service.review({ token, subject: 'user-one', edits: edited, existingTransactions: [], profileCurrency: 'TTD' });
  assert.equal(updated.transactions[0].profileAmountMinor, 136000);
  assert.equal(updated.transactions[0].exchangeRate, '6.8');
  assert.equal(calls, 1);
  assert.throws(() => service.review({ token, subject: 'user-one', edits: edited, existingTransactions: [], profileCurrency: 'USD' }), /profile currency changed/i);
});

test('only explicitly approved review rows use the existing writer and retries keep their IDs', async () => {
  const cipher = cipherForTests();
  const records = [];
  const writes = [];
  const reservations = [];
  const service = createStatementImportService({
    cipher,
    reserveImport: async (subject, importId, ids) => reservations.push({ subject, importId, ids }),
    writeImportTransactions: fakeImportWriter(async (subject, input) => {
      writes.push({ subject, input });
      if (!records.some(record => record.id === input.requestId)) records.push({ id: input.requestId, type: input.type, category: input.category, amountMinor: input.amountMinor, currency: 'TTD', description: input.description, date: input.date });
    })
  });
  const { token, review } = await service.createReview({ pdfBuffer: makePdf([sampleText.split('\n')]), subject: 'user-one', profileCurrency: 'TTD', existingTransactions: [] });
  assert.equal(review.validation.valid, true);
  assert.equal(review.transactions[0].selected, false);
  const edits = review.transactions.map(transaction => ({ id: transaction.id, selected: true, date: transaction.date, description: transaction.description, type: transaction.type, category: transaction.category, amountMinor: transaction.amountMinor, reviewed: true, duplicateOverride: false }));
  const reordered = service.review({ token, subject: 'user-one', edits: [...edits].reverse(), existingTransactions: [], profileCurrency: 'TTD' });
  assert.deepEqual(reordered.transactions.map(row => [row.id, row.description]), edits.map(row => [row.id, row.description]));
  await service.prepare({ token, subject: 'user-one', edits, confirmation: true, existingTransactions: records, profileCurrency: 'TTD' });
  assert.equal(reservations.length, 1);
  assert.deepEqual(reservations[0].ids, edits.map(edit => edit.id));
  assert.equal(writes.length, 0);
  const first = await service.approve({ token, subject: 'user-one', edits, confirmation: true, reservationId, existingTransactions: records, profileCurrency: 'TTD' });
  const second = await service.approve({ token, subject: 'user-one', edits, confirmation: true, reservationId, existingTransactions: records, profileCurrency: 'TTD' });
  assert.equal(first.saved, 2);
  assert.equal(second.saved, 2);
  assert.equal(records.length, 2);
  assert.equal(writes.length, 4);
  assert.ok(writes.every(call => call.subject === 'user-one' && call.input.amountMinor > 0));
});

test('every selected transaction must be explicitly reviewed before import', async () => {
  const writes = [];
  const service = createStatementImportService({
    cipher: cipherForTests(),
    writeImportTransactions: fakeImportWriter(async (subject, input) => writes.push({ subject, input }))
  });
  const { token, review } = await service.createReview({
    pdfBuffer: makePdf([sampleText.split('\n')]), subject: 'user-one', profileCurrency: 'TTD', existingTransactions: []
  });
  const edits = review.transactions.map((row, index) => ({
    id: row.id, selected: index === 0, date: row.date, description: row.description, type: row.type,
    category: row.category, amountMinor: row.amountMinor, reviewed: false, duplicateOverride: false
  }));
  const expectedDuplicates = [{ id: review.transactions[0].id, ...review.transactions[0].duplicate }];
  const input = { token, subject: 'user-one', edits, confirmation: true, reservationId, expectedDuplicates, existingTransactions: [], profileCurrency: 'TTD' };
  await assert.rejects(service.approve({ ...input, confirmation: false }), /explicit confirmation/i);
  await assert.rejects(service.approve(input), /review all selected/i);
  await assert.rejects(service.prepare({ ...input, acceptUnreviewed: true }), /review all selected/i);
  await assert.rejects(service.approve({ ...input, acceptUnreviewed: true }), /review all selected/i);
  assert.equal(writes.length, 0);
  edits[0].reviewed = true;
  await service.approve(input);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].input.requestId, edits[0].id);
});

test('import token encryption is user-bound and separate from refresh-token encryption', () => {
  const cipher = cipherForTests();
  const token = cipher.encryptImport('short-lived review', 'user-one');
  assert.equal(cipher.decryptImport(token, 'user-one'), 'short-lived review');
  assert.throws(() => cipher.decryptImport(token, 'user-two'));
  assert.throws(() => cipher.decrypt(token, 'user-one'));
});

test('encrypted import reviews expire, reject cross-user access, and require explicit duplicate resolution', async () => {
  const cipher = cipherForTests();
  let currentTime = Date.parse('2026-11-30T12:00:00.000Z');
  const writes = [];
  const service = createStatementImportService({ cipher, writeImportTransactions: fakeImportWriter(async (subject, input) => writes.push({ subject, input })), now: () => currentTime });
  const duplicate = { id: 'existing-id', date: '2026-11-26', description: 'Deposit', type: 'income', category: 'Other income', amountMinor: 10000, currency: 'TTD' };
  const { token, review } = await service.createReview({ pdfBuffer: makePdf([sampleText.split('\n')]), subject: 'user-one', profileCurrency: 'TTD', existingTransactions: [duplicate] });
  assert.throws(() => service.review({ token, subject: 'user-two', existingTransactions: [], profileCurrency: 'TTD' }), ImportAccessError);
  const edits = review.transactions.map(transaction => ({ id: transaction.id, selected: true, date: transaction.date, description: transaction.description, type: transaction.type, category: transaction.category, amountMinor: transaction.amountMinor, reviewed: true, duplicateOverride: false }));
  await assert.rejects(service.approve({ token, subject: 'user-one', edits, confirmation: true, existingTransactions: [duplicate], profileCurrency: 'TTD' }), ImportReviewError);
  edits[0].duplicateOverride = true;
  await service.approve({ token, subject: 'user-one', edits, confirmation: true, reservationId, existingTransactions: [duplicate], profileCurrency: 'TTD' });
  assert.equal(writes.length, 2);
  currentTime += 16 * 60 * 1000;
  assert.throws(() => service.review({ token, subject: 'user-one', existingTransactions: [], profileCurrency: 'TTD' }), /expired/);
});
