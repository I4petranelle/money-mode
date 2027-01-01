const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { PRIVACY_VERSION } = require('../server/privacy-policy.cjs');

function makeClassList(initial = []) {
  const classes = new Set(initial);
  return {
    add(value) { classes.add(value); },
    remove(value) { classes.delete(value); },
    contains(value) { return classes.has(value); },
    toggle(value, force) {
      const next = force === undefined ? !classes.has(value) : Boolean(force);
      if (next) classes.add(value);
      else classes.delete(value);
      return next;
    }
  };
}

function loadApp(fetch, recovery = async () => ({ status: 'none' })) {
  const html = fs.readFileSync(path.join(__dirname, '..', 'money-mode.html'), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1].split('/* ---------- Nav build ---------- */')[0];
  const status = { textContent: '', isConnected: true };
  const actions = { innerHTML: '' };
  const accountMain = { classList: { add(value) { accountMain.hidden = value === 'hide'; }, remove() { accountMain.hidden = false; } } };
  const dashboard = { innerHTML: '', classList: { add(value) { dashboard.hidden = value === 'hide'; }, remove() { dashboard.hidden = false; } }, hidden: true };
  const accountNavClasses = makeClassList(['hide']);
  const accountNav = { innerHTML: '', classList: accountNavClasses };
  const accountMobileNav = { innerHTML: '', classList: makeClassList(['hide']) };
  const accountNavBackdrop = { classList: makeClassList() };
  const accountMenuToggle = { attributes: {}, classList: makeClassList(['hide']), setAttribute(name, value) { this.attributes[name] = value; } };
  const privacyView = { innerHTML: '', classList: { add() {}, remove() {} } };
  const sessionValues = new Map();
  const sessionStorage = { getItem(key) { return sessionValues.get(key) || null; }, setItem(key, value) { sessionValues.set(key, value); }, removeItem(key) { sessionValues.delete(key); } };
  const localValues = new Map();
  const localStorage = { getItem(key) { return localValues.get(key) || null; }, setItem(key, value) { localValues.set(key, value); } };
  const elements = { connectionLoader: { hidden: true }, accountMobileNav, accountNavBackdrop, accountMenuToggle };
  const listeners = {};
  const document = {
    body: { classList: makeClassList() },
    documentElement: { dataset: { deployment: 'preview' } },
    getElementById(id) { return elements[id] || (id === 'googleConnectionStatus' ? status : id === 'googleConnectionActions' ? actions : id === 'accountMain' ? accountMain : id === 'accountDashboard' ? dashboard : id === 'accountNav' ? accountNav : id === 'privacyView' ? privacyView : { addEventListener() {} }); },
    addEventListener(name, callback) { (listeners[name] ||= []).push(callback); }
  };
  const wrappedFetch = async (url, options) => {
    if (url === '/api/statement-import/recover') return { ok: true, json: recovery };
    const response = await fetch(url, options);
    if (!response.ok || !response.json || !['/api/auth/session', '/api/records'].includes(url)) return response;
    return { ...response, json: async () => ({ ...(url === '/api/auth/session' ? { privacyVersion: PRIVACY_VERSION } : { privacyRequired: false }), ...await response.json() }) };
  };
  const context = vm.createContext({ document, sessionStorage, localStorage, crypto: require('node:crypto').webcrypto, location: { protocol: 'https:', search: '' }, window: { scrollTo() {} }, URLSearchParams, fetch: wrappedFetch, console, setTimeout, clearTimeout });
  vm.runInContext(script, context);
  return { context, status, actions, accountMain, dashboard, accountNav, accountMobileNav, accountNavBackdrop, accountMenuToggle, sessionStorage, elements, listeners, privacyView, body: document.body };
}

function prepareTransactionForm(fixture) {
  Object.assign(fixture.elements, {
    accountTxError: { textContent: '' }, accountTxSave: { disabled: false }, accountTxAmount: { value: '12.34' },
    accountTxType: { value: 'expense' }, accountTxCategory: { value: 'Food' },
    accountTxDescription: { value: 'Lunch' }, accountTxDate: { value: '2026-12-09' }
  });
  fixture.context.accountRecords = { Profile: [{ id: 'profile-one', name: 'Jordan', currency: 'TTD' }], Transactions: [], Assets: [], Liabilities: [], Receivables: [], Repayments: [] };
  fixture.context.accountTxRequestId = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  fixture.context.closeModal = () => {};
  fixture.context.toast = () => {};
}

test('statement upload sends an explicitly selected bank and permits reselecting a file', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  const listeners = {};
  const file = { name: 'account-123.pdf', size: 100, type: 'application/pdf' };
  fixture.elements.statementPdfFile = { files: [file], value: 'account-123.pdf', addEventListener(name, callback) { listeners[name] = callback; } };
  fixture.elements.statementDropZone = { classList: makeClassList(), addEventListener() {} };
  fixture.elements.statementBank = { value: '', addEventListener(name, callback) { this.onChange = callback; } };
  fixture.elements.statementBankBrand = { hidden: true };
  fixture.elements.statementConsent = { checked: false };
  let request;
  fixture.context.XMLHttpRequest = class {
    constructor() { request = this; this.headers = {}; this.upload = {}; }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(name, value) { this.headers[name] = value; }
    send(value) { this.body = value; }
  };
  fixture.context.setAccountNavigation = () => {};
  fixture.context.setStatementImportProgress = () => {};
  fixture.context.renderStatementImportUpload();
  assert.match(fixture.dashboard.innerHTML, /Detect automatically/);
  assert.match(fixture.dashboard.innerHTML, /<label for="statementBank">Select your Bank<\/label>/);
  assert.doesNotMatch(fixture.dashboard.innerHTML, /If the bank name is an image/);
  assert.match(fixture.dashboard.innerHTML, /src="\/republic-bank-logo\.jpg"/);
  assert.equal(fixture.elements.statementBankBrand.hidden, true);
  fixture.elements.statementBank.value = 'republic-bank-tt';
  fixture.elements.statementBank.onChange();
  assert.equal(fixture.elements.statementBankBrand.hidden, false);
  fixture.elements.statementBank.value = '';
  fixture.elements.statementBank.onChange();
  assert.equal(fixture.elements.statementBankBrand.hidden, true);
  fixture.elements.statementBank.value = 'republic-bank-tt';
  fixture.elements.statementBank.onChange();
  assert.doesNotMatch(fixture.dashboard.innerHTML, /experimental|sample.tested|not fully supported|not.*certified/i);
  assert.match(fixture.dashboard.innerHTML, /Scanned PDFs and OCR are not supported/);
  assert.match(fixture.dashboard.innerHTML, /without automatic redaction/);
  assert.match(fixture.dashboard.innerHTML, /I consent to uploading and processing/);
  listeners.change();
  assert.equal(request, undefined);
  fixture.elements.statementConsent.checked = true;
  listeners.change();
  assert.equal(fixture.elements.statementPdfFile.value, '');
  assert.equal(request.url, '/api/statement-import/upload');
  assert.equal(request.headers['X-Statement-Bank'], 'republic-bank-tt');
  assert.equal(request.headers['X-Statement-Consent'], 'yes');
  assert.equal(request.headers['X-Statement-Filename'], 'statement.pdf');
  assert.equal(request.body, file);
  let reviewShown = false;
  fixture.context.renderStatementImportReview = () => { reviewShown = true; };
  request.status = 201;
  request.responseText = JSON.stringify({ token: { ciphertext: 'encrypted' }, review: { transactions: [] } });
  fixture.elements.statementBank.value = '';
  request.onload();
  assert.equal(reviewShown, true);
  assert.equal(fixture.context.statementImportState.selectedBank, 'republic-bank-tt');
});

test('statement review sends a user-entered statement date when rechecking', async () => {
  let requestBody;
  const fixture = loadApp(async (url, options) => {
    assert.equal(url, '/api/statement-import/review');
    requestBody = JSON.parse(options.body);
    return { ok: true, json: async () => ({ review: { statement: { statementDate: requestBody.statementDate } } }) };
  });
  fixture.context.statementImportState = { token: { ciphertext: 'encrypted' }, review: {} };
  fixture.context.collectStatementEdits = () => [];
  fixture.context.renderStatementImportReview = () => {};
  fixture.elements.statementImportDate = { value: '2025-02-05' };
  fixture.elements.statementImportMessage = { classList: makeClassList(), setAttribute() {} };
  await fixture.context.refreshStatementReview();
  assert.equal(requestBody.statementDate, '2025-02-05');
  assert.equal(fixture.context.statementImportState.review.statement.statementDate, '2025-02-05');
});

test('mobile statement pages retain edits and selections across 100 transactions', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  const makeRow = index => {
    const fields = {
      selected: { checked: false }, date: { value: '2025-02-05' }, description: { value: 'Item ' + index },
      type: { value: 'income' }, category: { value: 'Other income' }, amount: { value: '10.00' },
      duplicateOverride: { checked: false }
    };
    const summary = { description: {}, amount: {}, meta: {}, status: {} };
    return {
      fields, summary, classList: makeClassList(), dataset: { importId: String(index), originalCurrency: 'TTD', duplicateStatus: 'new', reviewRequired: 'true' },
      querySelector(selector) {
        const field = /^\[data-field="(.+)"\]$/.exec(selector);
        const mobile = /^\[data-mobile="(.+)"\]$/.exec(selector);
        return field ? fields[field[1]] : mobile ? summary[mobile[1]] : null;
      },
      scrollIntoView() { this.scrolled = true; }
    };
  };
  const rows = Array.from({ length: 100 }, (_, index) => makeRow(index));
  const makeNav = () => {
    const elements = { '[data-page-previous]': {}, '[data-page-next]': {}, '[data-page-status]': {} };
    return { elements, querySelector(selector) { return elements[selector]; } };
  };
  const navs = [makeNav(), makeNav()];
  fixture.context.document.querySelectorAll = selector => selector === '#statementImportRows tr' ? rows : selector === '.statement-review-pagination' ? navs : [];
  fixture.context.statementImportState = {};
  fixture.context.changeStatementReviewPage(0);
  assert.equal(rows[0].classList.contains('statement-page-hidden'), false);
  assert.equal(rows[20].classList.contains('statement-page-hidden'), true);
  assert.equal(navs[0].elements['[data-page-status]'].textContent, '1–20 of 100');
  rows[0].fields.selected.checked = true;
  rows[0].fields.description.value = 'Edited item';
  fixture.context.updateStatementMobileSummary(rows[0]);
  assert.equal(rows[0].summary.description.textContent, 'Edited item');
  assert.equal(rows[0].summary.meta.textContent, '05 Feb 2025 · Income · Other income');
  assert.equal(rows[0].summary.status.textContent, 'Check details');
  const toggle = {
    expanded: 'false',
    getAttribute() { return this.expanded; },
    setAttribute(name, value) { this.expanded = value; },
    querySelector() { return this.label; },
    label: {},
    closest() { return rows[0]; }
  };
  fixture.context.toggleStatementMobileRow(toggle);
  assert.equal(toggle.expanded, 'true');
  assert.equal(toggle.label.textContent, 'Hide');
  assert.equal(rows[0].classList.contains('statement-expanded'), true);
  fixture.context.toggleStatementMobileRow(toggle);
  assert.equal(toggle.expanded, 'false');
  assert.equal(rows[0].classList.contains('statement-expanded'), false);
  fixture.context.changeStatementReviewPage(1);
  assert.equal(rows[0].classList.contains('statement-page-hidden'), true);
  assert.equal(rows[20].classList.contains('statement-page-hidden'), false);
  assert.equal(rows[20].scrolled, true);
  rows[20].fields.selected.checked = true;
  const edits = fixture.context.collectStatementEdits();
  assert.equal(edits.length, 100);
  assert.equal(edits[0].selected, true);
  assert.equal(edits[0].description, 'Edited item');
  assert.equal(edits[0].reviewed, false);
  assert.equal(edits[20].selected, true);
  fixture.context.changeStatementReviewPage(-1);
  assert.equal(rows[0].fields.description.value, 'Edited item');
  assert.equal(navs[1].elements['[data-page-previous]'].disabled, true);
});

test('select all spans pages without approving reviews or duplicate overrides', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  const rows = Array.from({ length: 25 }, (_, index) => {
    const fields = {
      selected: { checked: false }, type: { value: 'income' }, amount: { value: '10.00' },
      duplicateOverride: { checked: false }
    };
    return {
      fields, dataset: { importId: String(index), duplicateStatus: index === 24 ? 'exact-duplicate' : 'new', reviewRequired: 'true' },
      querySelector(selector) {
        const field = /^\[data-field="(.+)"\]$/.exec(selector);
        return field ? fields[field[1]] : null;
      }
    };
  });
  fixture.context.document.querySelectorAll = selector => {
    if (selector === '#statementImportRows tr') return rows;
    if (selector === '#statementImportRows [data-field="selected"]') return rows.map(row => row.fields.selected);
    return [];
  };
  fixture.elements.statementImportSelectionSummary = { innerHTML: '' };
  fixture.elements.statementSelectAll = {};
  fixture.context.accountRecords = { Profile: [{ currency: 'TTD' }] };
  fixture.context.statementImportState = { review: { transactions: rows.map(row => ({ id: row.dataset.importId, exchangeRate: null })) } };
  fixture.context.updateStatementSelectionSummary();
  assert.match(fixture.elements.statementImportSelectionSummary.innerHTML, /<dt>Flagged<\/dt><dd>25<\/dd>/);
  fixture.context.selectAllStatementRows(true);
  assert.ok(rows.every(row => row.fields.selected.checked));
  assert.equal(rows[24].fields.duplicateOverride.checked, false);
  assert.equal(fixture.elements.statementSelectAll.checked, true);
  assert.match(fixture.elements.statementImportSelectionSummary.innerHTML, /<dd>25<\/dd>/);
  rows[24].fields.selected.checked = false;
  fixture.context.updateStatementSelectionSummary();
  assert.equal(fixture.elements.statementSelectAll.checked, false);
  assert.equal(fixture.elements.statementSelectAll.indeterminate, true);
  fixture.context.selectAllStatementRows(false);
  assert.ok(rows.every(row => !row.fields.selected.checked));
  assert.equal(fixture.elements.statementSelectAll.indeterminate, false);
  assert.match(fixture.elements.statementImportSelectionSummary.innerHTML, /<dt>Flagged<\/dt><dd>25<\/dd>/);
});

test('statement review presents a compact heading and select-all control', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  fixture.context.document.querySelectorAll = () => [];
  fixture.context.setAccountNavigation = () => {};
  fixture.context.changeStatementReviewPage = () => {};
  fixture.context.updateStatementSelectionSummary = () => {};
  fixture.context.accountRecords = { Profile: [{ currency: 'TTD' }] };
  fixture.context.statementImportState = { review: {
    statement: { statementPeriod: {}, currency: 'TTD' }, validation: { errors: [], valid: true },
    transactions: [{
      id: 'one', date: '2025-02-05', description: 'Item', type: 'income', category: 'Other income',
      amountMinor: 1000, profileAmountMinor: 1000, originalCurrency: 'TTD', profileCurrency: 'TTD',
      duplicate: { status: 'new', reason: 'No matching transaction was found.' },
      requiresReview: true, reviewReason: 'Check & verify'
    }]
  } };
  fixture.context.renderStatementImportReview();
  assert.match(fixture.dashboard.innerHTML, /<h2>Transactions<\/h2>/);
  assert.doesNotMatch(fixture.dashboard.innerHTML, /experimental|sample.tested|not fully supported|not.*certified/i);
  assert.match(fixture.dashboard.innerHTML, /onchange="selectAllStatementRows\(this.checked\)"> Select all \(1\)/);
  assert.match(fixture.dashboard.innerHTML, /class="btn small" type="button" id="statementImportApprove"/);
  assert.match(fixture.dashboard.innerHTML, /<summary>Check details<\/summary><small class="muted">Check &amp; verify<\/small>/);
  assert.doesNotMatch(fixture.dashboard.innerHTML, /data-field="reviewed"/);
  assert.doesNotMatch(fixture.dashboard.innerHTML, /No matching transaction was found/);
  assert.doesNotMatch(fixture.dashboard.innerHTML, /Transactions to review/);
  assert.doesNotMatch(fixture.dashboard.innerHTML, /Exchange rate/);
  assert.match(fixture.dashboard.innerHTML, /Converted amount/);
  fixture.context.accountRecords.Profile[0].currency = 'USD';
  fixture.context.renderStatementImportReview();
  assert.match(fixture.dashboard.innerHTML, /<th scope="col">Exchange rate<\/th>/);
  assert.match(fixture.dashboard.innerHTML, /<td data-label="Exchange rate">/);
  fixture.context.statementImportBusy = true;
  fixture.dashboard.innerHTML = 'Saving';
  fixture.context.renderStatementImportReview();
  assert.equal(fixture.dashboard.innerHTML, 'Saving');
});

function prepareStatementApproval(confirm) {
  const calls = [], prompts = [];
  let savedIds = [];
  const fixture = loadApp(async url => {
    assert.equal(url, '/api/records');
    return { ok: true, json: async () => ({ records: { Transactions: savedIds.map(id => ({ id })) } }) };
  });
  const row = (id, status, requiresReview) => ({
    id, selected: false, date: '2025-02-05', description: 'Synthetic ' + id, type: 'income',
    category: 'Other income', amountMinor: 1000, profileAmountMinor: 1000, requiresReview,
    duplicate: { status, reason: status + ' reason' }
  });
  const review = {
    statement: { statementDate: '2025-02-05', bankIdentification: 'user-selected' },
    validation: { valid: true, errors: [] },
    transactions: [row('one', 'new', true), row('two', 'possible-duplicate', false), row('three', 'exact-duplicate', false)]
  };
  fixture.context.statementImportState = { token: { ciphertext: 'encrypted' }, review };
  fixture.context.accountRecords = { Profile: [{ id: 'profile-one', currency: 'TTD' }] };
  fixture.context.setAccountNavigation = () => {};
  fixture.context.refreshAccountView = () => {};
  fixture.context.toast = () => {};
  fixture.context.renderStatementImportReview = () => { fixture.renderedReview = true; };
  fixture.context.collectStatementEdits = () => review.transactions.map((row, index) => ({
    id: row.id, selected: index === 0, date: row.date, description: row.description, type: row.type,
    category: row.category, amountMinor: row.amountMinor, reviewed: false, duplicateOverride: false
  }));
  const confirmStatementImport = fixture.context.confirmStatementImport;
  fixture.context.confirmStatementImport = (totals, skipReview) => { prompts.push({ totals, skipReview }); return Promise.resolve(confirm); };
  fixture.elements.statementImportApprove = { disabled: false, focus() {} };
  fixture.elements.statementImportDate = { value: '2025-02-05' };
  fixture.elements.statementImportMessage = { textContent: '', classList: makeClassList(), setAttribute() {} };
  fixture.elements.statementImportLoader = { hidden: true };
  fixture.context.document.createElement = () => ({ setAttribute() {} });
  fixture.dashboard.insertBefore = node => { fixture.resultNode = node; };
  fixture.context.postStatementImport = async (url, body) => {
    calls.push({ url, body });
    if (url.endsWith('/review')) {
      const updated = JSON.parse(JSON.stringify(review));
      updated.transactions.forEach((transaction, index) => Object.assign(transaction, body.edits[index]));
      if (fixture.changeReview) fixture.changeReview(updated);
      const selected = updated.transactions.filter(transaction => transaction.selected);
      updated.totals = {
        selectedCount: selected.length, excludedCount: updated.transactions.length - selected.length,
        flaggedCount: selected.filter(transaction => transaction.requiresReview || transaction.duplicate.status !== 'new').length,
        incomeMinor: selected.length * 1000, expenseMinor: 0
      };
      return { review: updated };
    }
    if (url.endsWith('/prepare')) return { result: { ready: true, reservationId: '4a0d964b-b0c8-4cea-b0da-03f88393d775' } };
    savedIds = body.edits.filter(edit => edit.selected).map(edit => edit.id);
    return { result: { savedIds, saved: savedIds.length, skipped: 0, excluded: body.edits.length - savedIds.length, warnings: 2 } };
  };
  return { fixture, review, calls, prompts, confirmStatementImport };
}

test('import requires confirmation that selected transactions were reviewed', async () => {
  const { fixture, calls, prompts } = prepareStatementApproval(true);
  await fixture.context.approveStatementImport();
  assert.equal(calls.length, 3);
  assert.equal(prompts[0].skipReview, undefined);
  const approval = calls[2].body;
  assert.equal(approval.acceptUnreviewed, undefined);
  assert.deepEqual(Array.from(approval.edits, edit => [edit.selected, edit.reviewed, edit.duplicateOverride]), [
    [true, true, false], [false, false, false], [false, false, false]
  ]);
  assert.equal(approval.expectedDuplicates[0].status, 'new');
  assert.match(fixture.resultNode.innerHTML, /Saved 1 transaction\. Excluded 2\./);
  assert.match(fixture.resultNode.innerHTML, /compare the imported transactions with your statement/i);
  assert.doesNotMatch(fixture.resultNode.innerHTML, /warning|refreshed|skipped/i);
});

test('canceling import confirmation never approves or records review', async () => {
  const { fixture, calls } = prepareStatementApproval(false);
  await fixture.context.approveStatementImport();
  assert.equal(calls.length, 1);
  assert.ok(calls[0].body.edits.every(edit => !edit.reviewed));
  assert.equal(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), null);
  assert.equal(fixture.elements.statementImportLoader.hidden, true);
});

test('statement confirmation uses the app modal and waits for explicit approval', async () => {
  const { fixture, calls, confirmStatementImport } = prepareStatementApproval(true);
  fixture.context.confirmStatementImport = confirmStatementImport;
  const modal = { innerHTML: '', attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; } };
  const cancel = { focus() { fixture.context.document.activeElement = this; } };
  const confirm = { addEventListener(name, callback) { this[name] = callback; }, focus() { fixture.context.document.activeElement = this; } };
  modal.querySelectorAll = () => [cancel, confirm];
  fixture.elements.modal = modal;
  fixture.elements.modalBack = { classList: makeClassList() };
  fixture.elements.statementConfirmCancel = cancel;
  fixture.elements.statementConfirmImport = confirm;

  const pending = fixture.context.approveStatementImport();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal(fixture.elements.modalBack.classList.contains('show'), true);
  assert.equal(modal.attributes['aria-label'], 'Confirm statement import');
  assert.match(modal.innerHTML, /1 selected · 2 excluded · 1 flagged/);
  assert.match(modal.innerHTML, /reviewed the selected transactions/);
  assert.equal(fixture.context.document.activeElement, cancel);
  let prevented = false;
  modal.onkeydown({ key: 'Tab', shiftKey: true, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(fixture.context.document.activeElement, confirm);
  confirm.click();
  await pending;
  assert.equal(calls.length, 3);
  assert.equal(fixture.elements.modalBack.classList.contains('show'), false);
  assert.equal(modal.attributes['aria-label'], undefined);
});

test('escape closes the app confirmation without approving', async () => {
  const { fixture, calls, confirmStatementImport } = prepareStatementApproval(true);
  fixture.context.confirmStatementImport = confirmStatementImport;
  fixture.elements.modal = { setAttribute() {}, removeAttribute() {} };
  fixture.elements.modalBack = { classList: makeClassList() };
  fixture.elements.statementConfirmCancel = { focus() {} };
  fixture.elements.statementConfirmImport = { addEventListener() {} };
  const pending = fixture.context.approveStatementImport();
  await new Promise(resolve => setImmediate(resolve));
  fixture.listeners.keydown[0]({ key: 'Escape' });
  await pending;
  assert.equal(calls.length, 1);
  assert.equal(fixture.context.statementImportBusy, false);
  assert.equal(fixture.elements.statementImportApprove.disabled, false);
});

test('reviewed import confirmation acknowledges review and duplicate warnings', async () => {
  const { fixture, confirmStatementImport } = prepareStatementApproval(true);
  fixture.elements.modal = { setAttribute() {}, removeAttribute() {} };
  fixture.elements.modalBack = { classList: makeClassList() };
  fixture.elements.statementConfirmCancel = { focus() {} };
  fixture.elements.statementConfirmImport = { addEventListener() {} };
  const pending = confirmStatementImport({ selectedCount: 2, excludedCount: 1, flaggedCount: 1, incomeMinor: 2000, expenseMinor: 0 }, false);
  assert.match(fixture.elements.modal.innerHTML, /reviewed the selected transactions and any duplicate warnings/);
  assert.doesNotMatch(fixture.elements.modal.innerHTML, /without reviewing each one/);
  fixture.context.closeModal();
  assert.equal(await pending, false);
});

test('statement import shows a loader until saving and read-back finish', async () => {
  const { fixture } = prepareStatementApproval(true);
  const post = fixture.context.postStatementImport;
  const fetch = fixture.context.fetch;
  let release, releaseRead;
  fixture.context.postStatementImport = (url, body) => url.endsWith('/approve')
    ? new Promise(resolve => { release = () => resolve(post(url, body)); })
    : post(url, body);
  fixture.context.fetch = (url, options) => new Promise(resolve => { releaseRead = () => resolve(fetch(url, options)); });
  const saving = fixture.context.approveStatementImport();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fixture.elements.statementImportLoader.hidden, false);
  assert.equal(fixture.elements.statementImportMessage.textContent, 'Saving transactions…');
  assert.equal(fixture.elements.statementImportApprove.disabled, true);
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fixture.elements.statementImportLoader.hidden, false);
  releaseRead();
  await saving;
  assert.equal(fixture.elements.statementImportLoader.hidden, true);
});

test('an interrupted import remains blocked until server recovery completes', async () => {
  let recoveryStatus = 'pending';
  const fixture = loadApp(async url => {
    if (url === '/api/auth/session') return { ok: true, json: async () => ({ authenticated: true }) };
    if (url === '/api/sheets') return { ok: true };
    if (url === '/api/records') return { ok: true, json: async () => ({ records: fixture.context.accountRecords }) };
    throw new Error('unexpected');
  }, async () => ({ status: recoveryStatus }));
  prepareTransactionForm(fixture);
  fixture.context.accountRecords.Budgets = [];
  fixture.sessionStorage.setItem('moneyMode.pendingTransaction.profile-one', 'import:first,second');
  await fixture.context.refreshGoogleConnection();
  assert.equal(fixture.context.accountWriteBlocked, true);
  assert.match(fixture.dashboard.innerHTML, /Check again/);
  assert.match(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), /^import:/);
  recoveryStatus = 'not_saved';
  await fixture.context.refreshGoogleConnection();
  assert.equal(fixture.context.accountWriteBlocked, false);
  assert.equal(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), null);
});

test('an import requiring manual review directs the user to support', async () => {
  const fixture = loadApp(async url => {
    if (url === '/api/auth/session') return { ok: true, json: async () => ({ authenticated: true }) };
    if (url === '/api/sheets') return { ok: true };
    if (url === '/api/records') return { ok: true, json: async () => ({ records: fixture.context.accountRecords }) };
    throw new Error('unexpected');
  }, async () => ({ status: 'needs_review' }));
  prepareTransactionForm(fixture);
  fixture.context.accountRecords.Budgets = [];
  fixture.sessionStorage.setItem('moneyMode.pendingTransaction.profile-one', 'import:first,second');
  await fixture.context.refreshGoogleConnection();
  assert.equal(fixture.context.accountWriteBlocked, true);
  assert.match(fixture.dashboard.innerHTML, /contact support/);
  assert.doesNotMatch(fixture.dashboard.innerHTML, /Check again/);
  assert.match(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), /^import:/);
});

test('privacy notice displays even when import cleanup is awaiting transaction records', async () => {
  const fixture = loadApp(async url => url === '/api/auth/session' ? { ok: true, json: async () => ({ authenticated: true }) } : url === '/api/records' ? { ok: true, json: async () => ({ privacyRequired: true, records: { Profile: [{ id: 'profile-one', name: 'Jordan' }] } }) } : { ok: true });
  fixture.sessionStorage.setItem('moneyMode.pendingTransaction.profile-one', 'import:first,second');
  await fixture.context.refreshGoogleConnection();
  assert.match(fixture.privacyView.innerHTML, /Hi Jordan/);
  assert.match(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), /^import:/);
});

test('manual transaction save shows a loader and restores the button on failure', async () => {
  let resolveSave;
  const fixture = loadApp(() => new Promise(resolve => { resolveSave = resolve; }));
  prepareTransactionForm(fixture);
  fixture.elements.accountTxSave.innerHTML = 'Save transaction';
  const saving = fixture.context.saveAccountTransaction({ preventDefault() {} });
  assert.match(fixture.elements.accountTxSave.innerHTML, /inline-loader/);
  assert.equal(fixture.elements.accountTxSave.disabled, true);
  resolveSave({ ok: false, status: 400 });
  await saving;
  assert.equal(fixture.elements.accountTxSave.innerHTML, 'Save transaction');
  assert.equal(fixture.elements.accountTxSave.disabled, false);
  assert.match(fixture.elements.accountTxError.textContent, /not saved/i);
});

test('individual review needs one confirmation for selected rows, not another click for selection changes', async () => {
  const { fixture, review, calls, prompts } = prepareStatementApproval(true);
  fixture.context.collectStatementEdits = () => review.transactions.map((row, index) => ({
    id: row.id, selected: index < 2, date: row.date, description: row.description,
    type: row.type, category: row.category, amountMinor: row.amountMinor, reviewed: false, duplicateOverride: false
  }));
  await fixture.context.approveStatementImport();
  assert.equal(calls.length, 3);
  assert.equal(prompts[0].skipReview, undefined);
  assert.deepEqual(Array.from(calls[2].body.edits, edit => edit.reviewed), [true, true, false]);
  assert.equal(calls[2].body.acceptUnreviewed, undefined);
});

test('changed duplicate warnings or unconfirmed exact duplicates stop approval', async () => {
  const changed = prepareStatementApproval(true);
  changed.fixture.changeReview = review => { review.transactions[0].duplicate = { status: 'possible-duplicate', reason: 'new warning' }; };
  await changed.fixture.context.approveStatementImport();
  assert.equal(changed.calls.length, 1);
  assert.equal(changed.prompts.length, 0);
  assert.equal(changed.fixture.renderedReview, true);

  const exact = prepareStatementApproval(true);
  exact.fixture.context.collectStatementEdits = () => exact.review.transactions.map((row, index) => ({
    id: row.id, selected: index === 2, date: row.date, description: row.description,
    type: row.type, category: row.category, amountMinor: row.amountMinor, reviewed: false, duplicateOverride: false
  }));
  await exact.fixture.context.approveStatementImport();
  assert.equal(exact.calls.length, 1);
  assert.equal(exact.prompts.length, 0);
  assert.equal(exact.fixture.renderedReview, true);
});

test('signed-out users can start Google sign-in', async () => {
  const fixture = loadApp(async () => ({ ok: true, json: async () => ({ authenticated: false }) }));
  await fixture.context.refreshGoogleConnection();
  assert.match(fixture.status.textContent, /Not connected/);
  assert.match(fixture.actions.innerHTML, /href="\/api\/auth\/start"/);
  assert.match(fixture.actions.innerHTML, /Continue with Google/);
  assert.equal(fixture.elements.connectionLoader.hidden, true);
});

test('last-used badge appears only after a confirmed Google session', async () => {
  let authenticated = false;
  const fixture = loadApp(async () => ({
    ok: true,
    json: async () => ({ authenticated, privacyRequired: authenticated, privacyVersion: PRIVACY_VERSION })
  }));
  await fixture.context.refreshGoogleConnection();
  assert.doesNotMatch(fixture.actions.innerHTML, /Last used/);
  authenticated = true;
  await fixture.context.refreshGoogleConnection();
  authenticated = false;
  await fixture.context.refreshGoogleConnection();
  assert.match(fixture.actions.innerHTML, /Continue with Google.*Last used/);
});

test('unavailable browser storage does not prevent Google sign-in or show a false badge', async () => {
  const fixture = loadApp(async () => ({
    ok: true,
    json: async () => ({ authenticated: true, privacyRequired: true, privacyVersion: PRIVACY_VERSION })
  }));
  const warnings = [];
  fixture.context.console = { warn(message) { warnings.push(message); } };
  fixture.context.localStorage = {
    getItem() { throw Object.assign(new Error('blocked'), { name: 'SecurityError' }); },
    setItem() { throw Object.assign(new Error('blocked'), { name: 'SecurityError' }); }
  };
  await fixture.context.refreshGoogleConnection();
  assert.match(fixture.privacyView.innerHTML, /Privacy notice/);
  assert.doesNotMatch(fixture.actions.innerHTML, /Last used/);
  assert.ok(warnings.length > 0);
});

test('connection loader is visible while checking and hides after failure', async () => {
  let rejectFetch;
  const fixture = loadApp(() => new Promise((resolve, reject) => { rejectFetch = reject; }));
  const refresh = fixture.context.refreshGoogleConnection();
  assert.equal(fixture.elements.connectionLoader.hidden, false);
  rejectFetch(new Error('network'));
  await refresh;
  assert.equal(fixture.elements.connectionLoader.hidden, true);
  assert.match(fixture.status.textContent, /unavailable/);
  assert.match(fixture.actions.innerHTML, /Continue with Google/);
});

test('signed-in users trigger spreadsheet setup without entering the demo', async () => {
  const calls = [];
  const fixture = loadApp(async (url, options) => {
    calls.push([url, options.method || 'GET']);
    return url === '/api/auth/session' ? { ok: true, json: async () => ({ authenticated: true }) } : url === '/api/records' ? { ok: true, json: async () => ({ records: { Profile: [] } }) } : { ok: true };
  });
  await fixture.context.refreshGoogleConnection();
  assert.deepEqual(calls, [['/api/auth/session', 'GET'], ['/api/sheets', 'POST'], ['/api/records', 'GET']]);
  assert.match(fixture.status.textContent, /Finish setting up your profile/);
  assert.match(fixture.actions.innerHTML, /onboardCountry/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'money-mode.html'), 'utf8');
  assert.match(html, /financial entries are not saved/i);
  assert.match(html, /id="demoApp"/);
  assert.match(html, /href="\?demo=1"/);
});

test('setup failures do not claim a spreadsheet is connected', async () => {
  const fixture = loadApp(async url => url === '/api/auth/session' ? { ok: true, json: async () => ({ authenticated: true }) } : { ok: false });
  await fixture.context.refreshGoogleConnection();
  assert.match(fixture.status.textContent, /needs attention/);
  assert.doesNotMatch(fixture.status.textContent, /spreadsheet created/);
});

test('completed profiles see the personalized privacy notice before the dashboard', async () => {
  const fixture = loadApp(async url => url === '/api/auth/session' ? { ok: true, json: async () => ({ authenticated: true }) } : url === '/api/records' ? { ok: true, json: async () => ({ privacyRequired: true, records: { Profile: [{ name: '<Jordan>' }] } }) } : { ok: true });
  await fixture.context.refreshGoogleConnection();
  assert.match(fixture.privacyView.innerHTML, /Hi &lt;Jordan&gt;/);
  assert.match(fixture.privacyView.innerHTML, /not stored in InBalance/);
  assert.match(fixture.privacyView.innerHTML, /<h2>Contact<\/h2><p>InBalance, New York, NY/);
  assert.doesNotMatch(fixture.privacyView.innerHTML, /Money Mode/);
  assert.match(fixture.privacyView.innerHTML, /privacyAcknowledge/);
  assert.equal(fixture.dashboard.hidden, true);
});


test('completed profiles open their own dashboard without demo balances', async () => {
  const records = { Profile: [{ id: 'profile-one', name: 'Jordan', currency: 'USD' }], Transactions: [], Assets: [], Liabilities: [], Receivables: [], Repayments: [] };
  const fixture = loadApp(async url => url === '/api/auth/session' ? { ok: true, json: async () => ({ authenticated: true }) } : url === '/api/records' ? { ok: true, json: async () => ({ records }) } : { ok: true });
  await fixture.context.refreshGoogleConnection();
  assert.equal(fixture.accountMain.hidden, true);
  assert.equal(fixture.dashboard.hidden, false);
  assert.match(fixture.dashboard.innerHTML, /What's good, Jordan/);
  assert.match(fixture.dashboard.innerHTML, /\$ 0\.00/);
  assert.ok(fixture.dashboard.innerHTML.indexOf('Net worth') < fixture.dashboard.innerHTML.indexOf('Savings &amp; loans'));
  assert.doesNotMatch(fixture.dashboard.innerHTML, /Today's money mission/);
  assert.match(fixture.dashboard.innerHTML, /Savings &amp; loans/);
  assert.doesNotMatch(fixture.dashboard.innerHTML, /Daily check-in|Check-ins are still in development/);
  assert.match(fixture.dashboard.innerHTML, /No income recorded this month/);
  assert.ok(fixture.dashboard.innerHTML.indexOf('Recent activity') < fixture.dashboard.innerHTML.indexOf('Income vs. expenses'));
  assert.doesNotMatch(fixture.dashboard.innerHTML, /36,800|5,550|Alex/);
  assert.match(fixture.dashboard.innerHTML, /Add savings balance/);
  assert.match(fixture.dashboard.innerHTML, /Add current loan/);
  assert.doesNotMatch(fixture.dashboard.innerHTML, /money owed/i);
});

test('home shows the trip only for a listed signed-in traveler', async () => {
  let isTripTraveler = true;
  let flightDate = '2027-03-24';
  const fixture = loadApp(async url => {
    if (url === '/api/auth/session') return { ok: true, json: async () => ({ authenticated: true, isTripTraveler }) };
    if (url === '/api/sheets') return { ok: true };
    if (url === '/api/records') return { ok: true, json: async () => ({ records: fixture.context.accountRecords }) };
    if (url === '/api/trip-budget') return { ok: true, json: async () => ({ settings: { flightDate } }) };
    throw new Error('unexpected');
  });
  prepareTransactionForm(fixture);
  fixture.context.accountRecords.Budgets = [];
  await fixture.context.refreshGoogleConnection();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(fixture.dashboard.innerHTML, /Upcoming group trip/);
  assert.match(fixture.dashboard.innerHTML, /href="\/trip-budget"/);
  assert.match(fixture.dashboard.innerHTML, /24 Mar 2027/);
  flightDate = '2027-02-30';
  await fixture.context.refreshGoogleConnection();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(fixture.dashboard.innerHTML, /Trip date unavailable/);
  assert.doesNotMatch(fixture.dashboard.innerHTML, /24 Mar 2027/);
  isTripTraveler = false;
  await fixture.context.refreshGoogleConnection();
  assert.doesNotMatch(fixture.dashboard.innerHTML, /Upcoming group trip|href="\/trip-budget"/);
});

test('calendar dates display day and month names without timezone shifts', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  assert.equal(fixture.context.fmtDate('2025-02-05'), '05 Feb 2025');
  assert.equal(fixture.context.statementDisplayDate('2025-12-31'), '31 Dec 2025');
  assert.equal(fixture.context.statementDisplayDate('2025-02-30'), 'Not identified');
});

test('slow trip loading does not block the dashboard or restore a stale trip card', async () => {
  let resolveTrip, isTripTraveler = true;
  const fixture = loadApp(async url => {
    if (url === '/api/auth/session') return { ok: true, json: async () => ({ authenticated: true, isTripTraveler }) };
    if (url === '/api/sheets') return { ok: true };
    if (url === '/api/records') return { ok: true, json: async () => ({ records: fixture.context.accountRecords }) };
    if (url === '/api/trip-budget') return new Promise(resolve => { resolveTrip = resolve; });
    throw new Error('unexpected');
  });
  prepareTransactionForm(fixture);
  fixture.context.accountRecords.Budgets = [];
  await fixture.context.refreshGoogleConnection();
  assert.match(fixture.dashboard.innerHTML, /Loading trip date/);
  isTripTraveler = false;
  await fixture.context.refreshGoogleConnection();
  resolveTrip({ ok: true, json: async () => ({ settings: { flightDate: '2027-03-24' } }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(fixture.dashboard.innerHTML, /Upcoming group trip|24 Mar 2027/);
});

test('production account hides the development banner but retains unconfirmed save warnings', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  prepareTransactionForm(fixture);
  fixture.context.document.documentElement.dataset.deployment = 'production';
  fixture.context.renderAccountDashboard(fixture.context.accountRecords);
  assert.doesNotMatch(fixture.dashboard.innerHTML, /testing|sample|Loan payments and money owed are still in development/i);
  assert.match(fixture.dashboard.innerHTML, /Fictional data/);
  fixture.sessionStorage.setItem('moneyMode.pendingTransaction.profile-one', 'unconfirmed');
  fixture.context.renderAccountDashboard(fixture.context.accountRecords);
  assert.match(fixture.dashboard.innerHTML, /previous save could not be confirmed/i);
  assert.equal(fixture.context.accountWriteBlocked, true);
});

test('account dashboard calculates cash flow and net worth from Sheet records', async () => {
  const date = new Date();
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const records = {
    Profile: [{ id: 'profile-one', name: '<Jordan>', currency: 'TTD' }],
    Transactions: [
      { type: 'income', category: 'Salary', amountMinor: 100000, date: day, createdAt: '2026-01-01T00:00:00.000Z' },
      { type: 'expense', category: 'Food', amountMinor: 10000, date: day, createdAt: '2026-01-01T00:00:00.000Z' },
      { type: 'repayment', category: 'Money owed received', amountMinor: 5000, date: day, createdAt: '2026-01-01T00:00:00.000Z' }
    ],
    Assets: [{ balanceMinor: 50000 }],
    Liabilities: [{ balanceMinor: 20000 }],
    Receivables: [{ id: 'owed', originalMinor: 10000 }],
    Repayments: [{ type: 'receivable', relatedId: 'owed', principalMinor: 5000 }]
  };
  const fixture = loadApp(async url => url === '/api/auth/session' ? { ok: true, json: async () => ({ authenticated: true }) } : url === '/api/records' ? { ok: true, json: async () => ({ records }) } : { ok: true });
  await fixture.context.refreshGoogleConnection();
  assert.match(fixture.dashboard.innerHTML, /What's good, &lt;Jordan&gt;/);
  assert.match(fixture.dashboard.innerHTML, /\$ 1,000\.00/);
  assert.match(fixture.dashboard.innerHTML, /\$ 950\.00/);
  assert.match(fixture.dashboard.innerHTML, /\$ 350\.00/);
  assert.match(fixture.dashboard.innerHTML, /Includes money owed to you/);
  assert.match(fixture.dashboard.innerHTML, /90%/);
  assert.match(fixture.dashboard.innerHTML, /TTD/);
});

test('overpaid receivables do not display a misleading dashboard', async () => {
  const records = { Profile: [{ id: 'profile-one', name: 'Jordan', currency: 'TTD' }], Transactions: [], Assets: [], Liabilities: [], Receivables: [{ id: 'owed', originalMinor: 100 }], Repayments: [{ type: 'receivable', relatedId: 'owed', principalMinor: 101 }] };
  const fixture = loadApp(async url => url === '/api/auth/session' ? { ok: true, json: async () => ({ authenticated: true }) } : url === '/api/records' ? { ok: true, json: async () => ({ records }) } : { ok: true });
  await fixture.context.refreshGoogleConnection();
  assert.equal(fixture.dashboard.hidden, true);
  assert.match(fixture.status.textContent, /unavailable/);
});

test('a confirmed account transaction refreshes from the Sheet and clears the pending ID', async () => {
  let submitted;
  let fixture;
  fixture = loadApp(async (url, options) => {
    if (url === '/api/transactions') {
      submitted = JSON.parse(options.body);
      return { ok: true, json: async () => ({ record: { id: submitted.requestId } }) };
    }
    const records = { ...fixture.context.accountRecords, Transactions: [{ id: submitted.requestId, type: submitted.type, category: submitted.category, amountMinor: submitted.amountMinor, description: submitted.description, date: submitted.date, createdAt: '2026-12-09T12:00:00.000Z' }] };
    return { ok: true, json: async () => ({ records }) };
  });
  prepareTransactionForm(fixture);
  fixture.context.accountPage = 'activity';
  fixture.elements.accountTxList = { innerHTML: '' };
  await fixture.context.saveAccountTransaction({ preventDefault() {} });
  assert.equal(submitted.amountMinor, 1234);
  assert.equal(submitted.requestId, '4a0d964b-b0c8-4cea-b0da-03f88393d775');
  assert.equal(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), null);
  assert.equal(fixture.context.accountRecords.Transactions.length, 1);
  assert.equal(fixture.context.accountWriteBlocked, false);
  assert.match(fixture.dashboard.innerHTML, /Your transactions/);
  assert.match(fixture.elements.accountTxList.innerHTML, /Lunch/);
});

test('account sections have separate pages and budget totals use current records', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  prepareTransactionForm(fixture);
  const date = new Date();
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
  fixture.context.accountRecords.Budgets = [{ category: 'Food', limitMinor: 10000 }];
  fixture.context.accountRecords.Transactions = [
    { type: 'expense', category: 'Food', amountMinor: 2500, date: day, createdAt: day }
  ];
  const sections = {
    '#accountBudgets': '<section>Food budget controls</section>',
    '#accountBalances': '<section>Balance controls</section>',
    '#accountGoals': '<section>Goal controls</section>',
    '#accountAnalytics': '<section>Account analytics</section>',
    '.stats .card': '<section>Net worth</section>',
    '.stats': '<section>Account totals</section>',
    '.notice': '<aside>Testing notice</aside>'
  };
  fixture.dashboard.querySelector = selector => ({ outerHTML: sections[selector] });
  for (const [page, heading] of [['budget', 'Your budgets'], ['networth', 'Your net worth'], ['goals', 'Goals'], ['dashboard', 'Your money, in focus']]) {
    fixture.context.goAccount(page);
    assert.match(fixture.dashboard.innerHTML, new RegExp(heading));
    assert.match(fixture.accountNav.innerHTML, new RegExp(`aria-current="page" onclick="goAccount\\('${page}'\\)"`));
    assert.doesNotMatch(fixture.dashboard.innerHTML, /36,800|5,550|Monthly salary/);
    if (page === 'budget') {
      assert.match(fixture.dashboard.innerHTML, /\$ 100\.00/);
      assert.match(fixture.dashboard.innerHTML, /\$ 25\.00/);
      assert.match(fixture.dashboard.innerHTML, /\$ 75\.00/);
    }
    if (page === 'goals') {
      assert.match(fixture.dashboard.innerHTML, /Goal controls/);
      assert.doesNotMatch(fixture.dashboard.innerHTML, /money owed|owed back/i);
      assert.match(fixture.accountNav.innerHTML, /aria-label="Goals"/);
      assert.doesNotMatch(fixture.accountNav.innerHTML, /money owed/i);
    }
  }
});

test('production account sections render without a notice banner', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  prepareTransactionForm(fixture);
  fixture.context.document.documentElement.dataset.deployment = 'production';
  const sections = {
    '#accountBudgets': '<section>Budgets</section>', '#accountBalances': '<section>Balances</section>',
    '#accountGoals': '<section>Goals</section>', '#accountAnalytics': '<section>Analytics</section>',
    '.stats .card': '<section>Net worth</section>', '.stats': '<section>Totals</section>'
  };
  fixture.dashboard.querySelector = selector => sections[selector] ? { outerHTML: sections[selector] } : null;
  fixture.context.goAccount('budget');
  assert.match(fixture.dashboard.innerHTML, /Your budgets/);
  assert.doesNotMatch(fixture.dashboard.innerHTML, /Page unavailable|Loan payments and money owed are still in development/);
});

test('budget navigation indicates the active page only when selected', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  fixture.context.setAccountNavigation('home');
  assert.match(fixture.accountNav.innerHTML, /aria-label="Budgets" data-nav-page="budget"[^>]*class=""/);
  assert.doesNotMatch(fixture.accountNav.innerHTML, /aria-label="Budgets"[^>]*aria-current=/);
  fixture.context.setAccountNavigation('budget');
  assert.match(fixture.accountNav.innerHTML, /aria-label="Budgets"[^>]*class="active" aria-current="page"/);
});

test('admin navigation appears only for an authenticated admin session', async () => {
  let isAdmin = true;
  const fixture = loadApp(async url => {
    if (url === '/api/auth/session') return { ok: true, json: async () => ({ authenticated: true, isAdmin }) };
    if (url === '/api/sheets') return { ok: true };
    if (url === '/api/records') return { ok: true, json: async () => ({ records: fixture.context.accountRecords }) };
    throw new Error('unexpected');
  });
  prepareTransactionForm(fixture);
  fixture.context.accountRecords.Budgets = [];
  await fixture.context.refreshGoogleConnection();
  assert.match(fixture.accountNav.innerHTML, /class="account-admin" href="\/admin"[^>]*>Admin<\/a>/);
  isAdmin = false;
  await fixture.context.refreshGoogleConnection();
  assert.doesNotMatch(fixture.accountNav.innerHTML, /class="account-admin"/);
});

test('account navigation links to the terms of use', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  fixture.context.setAccountNavigation('home');
  assert.match(fixture.accountNav.innerHTML, /href="\/terms">Terms of Use<\/a>/);
});

test('account menu links to the website home and blocks navigation while saving', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  fixture.context.setAccountNavigation('home');
  const link = fixture.accountNav.innerHTML.match(/<a class="account-home" href="\/" onclick="([^"]+)">[\s\S]*?<span>Home<\/span><\/a>/);
  assert.ok(link);
  fixture.context.toast = () => {};
  for (const [saving, importing, expected] of [[false, false, false], [true, false, true], [false, true, true]]) {
    let prevented = false;
    fixture.context.accountTxSaving = saving;
    fixture.context.statementImportBusy = importing;
    fixture.context.event = { preventDefault() { prevented = true; } };
    vm.runInContext(link[1], fixture.context);
    assert.equal(prevented, expected);
  }
});

test('invalid account totals show an error instead of an incomplete page', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  prepareTransactionForm(fixture);
  fixture.context.accountRecords.Assets = [{ balanceMinor: Number.MAX_SAFE_INTEGER }, { balanceMinor: 1 }];
  fixture.context.console = { error() {} };
  fixture.context.goAccount('networth');
  assert.match(fixture.dashboard.innerHTML, /Page unavailable/);
  assert.match(fixture.dashboard.innerHTML, /contact support/);
  assert.equal(fixture.context.accountWriteBlocked, true);
});

test('an uncertain save blocks another write until its ID is found in the Sheet', async () => {
  const fixture = loadApp(async () => { throw new Error('network'); });
  prepareTransactionForm(fixture);
  await fixture.context.saveAccountTransaction({ preventDefault() {} });
  const pending = fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one');
  assert.equal(pending, fixture.context.accountTxRequestId);
  assert.equal(fixture.context.accountWriteBlocked, true);
  assert.match(fixture.elements.accountTxError.textContent, /could not be confirmed/);
  assert.equal(fixture.context.checkPendingTransaction(fixture.context.accountRecords), true);
  fixture.context.accountRecords.Transactions.push({ id: pending });
  assert.equal(fixture.context.checkPendingTransaction(fixture.context.accountRecords), false);
  assert.equal(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), null);
});

test('a rejected transaction clears the pending ID without claiming it was saved', async () => {
  const fixture = loadApp(async () => ({ ok: false, status: 400 }));
  prepareTransactionForm(fixture);
  await fixture.context.saveAccountTransaction({ preventDefault() {} });
  assert.equal(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), null);
  assert.equal(fixture.context.accountWriteBlocked, false);
  assert.match(fixture.elements.accountTxError.textContent, /not saved/);
});

test('account activity lists only the signed-in user transactions', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  prepareTransactionForm(fixture);
  fixture.elements.accountTxList = { innerHTML: '' };
  fixture.context.accountRecords.Transactions = [
    { type: 'income', category: 'Salary', amountMinor: 500, date: '2026-12-09', createdAt: '2026-12-09T12:00:00.000Z', description: 'Pay' },
    { type: 'expense', category: 'Food', amountMinor: 125, date: '2026-12-08', createdAt: '2026-12-08T12:00:00.000Z', description: 'Lunch' }
  ];
  fixture.context.renderAccountActivity();
  assert.match(fixture.elements.accountTxList.innerHTML, /Pay/);
  assert.match(fixture.elements.accountTxList.innerHTML, /Lunch/);
  assert.doesNotMatch(fixture.elements.accountTxList.innerHTML, /Monthly salary/);
  fixture.context.filterAccountTransactions('expense');
  assert.match(fixture.elements.accountTxList.innerHTML, /Lunch/);
  assert.doesNotMatch(fixture.elements.accountTxList.innerHTML, /Pay/);
});

test('account activity groups dates and keeps groups correct after filtering', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  prepareTransactionForm(fixture);
  fixture.elements.accountTxList = { innerHTML: '' };
  fixture.context.accountRecords.Transactions = [
    { id: 'a', type: 'expense', category: 'Food', amountMinor: 125, date: '2025-12-08', createdAt: '2025-12-08T12:00:00Z', description: 'Earlier' },
    { id: 'b', type: 'income', category: 'Salary', amountMinor: 500, date: '2026-12-08', createdAt: '2026-12-08T12:00:00Z', description: 'Pay' },
    { id: 'c', type: 'expense', category: 'Food', amountMinor: 250, date: '2026-12-08', createdAt: '2026-12-08T13:00:00Z', description: 'Lunch' }
  ];
  fixture.context.renderAccountActivity();
  let html = fixture.elements.accountTxList.innerHTML;
  assert.equal((html.match(/class="transaction-date"/g) || []).length, 2);
  assert.ok(html.indexOf('2026</h2>') < html.indexOf('Lunch'));
  assert.ok(html.indexOf('Pay') < html.indexOf('2025</h2>'));
  assert.match(html, /Edit transaction/);
  assert.match(html, /<small>Food<\/small>/);
  assert.doesNotMatch(html, /<small>Food ·/);
  fixture.context.filterAccountTransactions('income');
  html = fixture.elements.accountTxList.innerHTML;
  assert.equal((html.match(/class="transaction-date"/g) || []).length, 1);
  assert.match(html, /Pay/);
  assert.doesNotMatch(html, /Lunch|Earlier/);
  fixture.context.renderAccountDashboard(fixture.context.accountRecords);
  assert.match(fixture.dashboard.innerHTML, /Food ·/);
});

test('account budgets describe healthy, nearly spent and exceeded limits', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  prepareTransactionForm(fixture);
  const day = `${fixture.context.monthKey()}-01`;
  fixture.context.accountRecords.Budgets = [
    { category: 'Food', limitMinor: 10000 }, { category: 'Travel', limitMinor: 10000 }, { category: 'Fun', limitMinor: 10000 }
  ];
  fixture.context.accountRecords.Transactions = [
    { type: 'expense', category: 'Food', amountMinor: 7900, date: day, createdAt: day },
    { type: 'expense', category: 'Travel', amountMinor: 8000, date: day, createdAt: day },
    { type: 'expense', category: 'Fun', amountMinor: 10001, date: day, createdAt: day }
  ];
  fixture.context.renderAccountDashboard(fixture.context.accountRecords);
  assert.match(fixture.dashboard.innerHTML, /color:var\(--green\)">On track/);
  assert.match(fixture.dashboard.innerHTML, /color:var\(--amber\)">Nearly spent/);
  assert.match(fixture.dashboard.innerHTML, /color:var\(--red\)">Over budget/);
  assert.match(fixture.dashboard.innerHTML, /\$ 0\.01 over/);
});

test('budget actions use the mobile swipe row and close with other open rows', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  prepareTransactionForm(fixture);
  fixture.context.accountRecords.Budgets = [{ id: '4a0d964b-b0c8-4cea-b0da-03f88393d775', category: 'Food', limitMinor: 10000 }];
  fixture.context.renderAccountDashboard(fixture.context.accountRecords);
  assert.match(fixture.dashboard.innerHTML, /class="budget-row budget-entry"><div class="budget-content"/);
  assert.match(fixture.dashboard.innerHTML, /class="row-actions"><button[^>]+title="Edit budget"/);
  assert.match(fixture.dashboard.innerHTML, /title="Delete budget"/);
  const budget = { classList: makeClassList(), querySelector: () => ({}) };
  const transaction = { classList: makeClassList(['swipe-open']) };
  const rows = [budget, transaction];
  fixture.context.document.querySelectorAll = selector => {
    assert.match(selector, /budget-entry\.swipe-open/);
    return rows.filter(row => row.classList.contains('swipe-open'));
  };
  const target = { closest(selector) { assert.match(selector, /budget-entry/); return budget; } };
  fixture.listeners.touchstart[0]({ target, changedTouches: [{ clientX: 100, clientY: 10 }] });
  fixture.listeners.touchend[0]({ changedTouches: [{ clientX: 30, clientY: 12 }] });
  assert.equal(budget.classList.contains('swipe-open'), true);
  assert.equal(transaction.classList.contains('swipe-open'), false);
  fixture.listeners.touchstart[0]({ target, changedTouches: [{ clientX: 30, clientY: 10 }] });
  fixture.listeners.touchend[0]({ changedTouches: [{ clientX: 100, clientY: 12 }] });
  assert.equal(budget.classList.contains('swipe-open'), false);
});

test('sign-out clears the account dashboard and in-memory records', async () => {
  const fixture = loadApp(async url => url === '/api/auth/logout' ? { ok: true } : { ok: true, json: async () => ({ authenticated: false }) });
  prepareTransactionForm(fixture);
  fixture.dashboard.innerHTML = 'private account data';
  await fixture.context.signOutGoogle();
  assert.equal(fixture.context.accountRecords, null);
  assert.equal(fixture.context.accountTxRequestId, null);
  assert.equal(fixture.dashboard.innerHTML, '');
  assert.equal(fixture.dashboard.hidden, true);
  assert.match(fixture.actions.innerHTML, /Continue with Google/);
});

test('a confirmed budget is read back and clears its pending save', async () => {
  let submitted;
  let fixture;
  fixture = loadApp(async (url, options) => {
    if (url === '/api/budgets') {
      submitted = JSON.parse(options.body);
      return { ok: true, json: async () => ({ record: { id: submitted.requestId } }) };
    }
    return { ok: true, json: async () => ({ records: { ...fixture.context.accountRecords, Budgets: [{ id: submitted.requestId, category: submitted.category, limitMinor: submitted.limitMinor }] } }) };
  });
  prepareTransactionForm(fixture);
  fixture.context.accountRecords.Budgets = [];
  fixture.context.accountBudgetRequestId = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  Object.assign(fixture.elements, { accountBudgetError: { textContent: '' }, accountBudgetSave: { disabled: false }, accountBudgetLimit: { value: '50.25' }, accountBudgetCategory: { value: 'Food' } });
  await fixture.context.saveAccountBudget({ preventDefault() {} });
  assert.equal(submitted.limitMinor, 5025);
  assert.equal(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), null);
  assert.match(fixture.dashboard.innerHTML, /\$ 50\.25 left/);
});

test('uncertain budgets block saves until the matching budget is read back', async () => {
  const fixture = loadApp(async () => { throw new Error('network'); });
  prepareTransactionForm(fixture);
  fixture.context.accountRecords.Budgets = [];
  fixture.context.accountBudgetRequestId = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  Object.assign(fixture.elements, { accountBudgetError: { textContent: '' }, accountBudgetSave: { disabled: false }, accountBudgetLimit: { value: '50' }, accountBudgetCategory: { value: 'Food' } });
  await fixture.context.saveAccountBudget({ preventDefault() {} });
  assert.equal(fixture.context.accountWriteBlocked, true);
  assert.match(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), /^budget:/);
  assert.equal(fixture.context.checkPendingTransaction(fixture.context.accountRecords), true);
  fixture.context.accountRecords.Budgets.push({ id: fixture.context.accountBudgetRequestId });
  assert.equal(fixture.context.checkPendingTransaction(fixture.context.accountRecords), false);
});

test('ordinary transactions show edit and delete controls while linked repayments do not', () => {
  const fixture = loadApp(async () => { throw new Error('unexpected'); });
  fixture.context.accountRecords = { Profile: [{ currency: 'TTD' }] };
  const ordinary = { id: 'transaction', type: 'expense', category: 'Food', description: 'Lunch', amountMinor: 125, date: '2026-12-09', relatedId: null };
  assert.match(fixture.context.accountTxRow(ordinary), /\$ 1\.25/);
  assert.match(fixture.context.accountTxRow(ordinary), /Edit transaction/);
  assert.match(fixture.context.accountTxRow(ordinary), /Delete transaction/);
  assert.doesNotMatch(fixture.context.accountTxRow({ ...ordinary, type: 'repayment', category: 'Money owed received' }), /Edit transaction/);
});

test('editing sends a snapshot and confirms the change event from the Sheet', async () => {
  let submitted;
  let fixture;
  fixture = loadApp(async (url, options) => {
    if (url === '/api/transactions') { submitted = JSON.parse(options.body); return { ok: true, json: async () => ({ record: { id: submitted.requestId } }) }; }
    const updated = { ...fixture.context.accountTxExpected, amountMinor: submitted.replacement.amountMinor };
    return { ok: true, json: async () => ({ records: { ...fixture.context.accountRecords, Transactions: [updated], TransactionEvents: [{ id: submitted.requestId }] } }) };
  });
  prepareTransactionForm(fixture);
  fixture.context.accountTxExpected = { id: 'original', type: 'expense', category: 'Food', amountMinor: 100, currency: 'TTD', description: 'Lunch', date: '2026-12-09', relatedId: null, createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  await fixture.context.saveAccountTransaction({ preventDefault() {} });
  assert.equal(submitted.operation, 'edit');
  assert.equal(submitted.expected.id, 'original');
  assert.equal(submitted.replacement.amountMinor, 1234);
  assert.equal(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), null);
});

test('deletion confirms the change event and removes the transaction from the account', async () => {
  let submitted;
  let fixture;
  fixture = loadApp(async (url, options) => {
    if (url === '/api/transactions') { submitted = JSON.parse(options.body); return { ok: true, json: async () => ({ record: { id: submitted.requestId } }) }; }
    return { ok: true, json: async () => ({ records: { ...fixture.context.accountRecords, Transactions: [], TransactionEvents: [{ id: submitted.requestId }] } }) };
  });
  prepareTransactionForm(fixture);
  fixture.context.accountTxExpected = { id: 'original', type: 'expense', category: 'Food', amountMinor: 100, currency: 'TTD', description: 'Lunch', date: '2026-12-09', relatedId: null, createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  await fixture.context.deleteAccountTransaction({ preventDefault() {} });
  assert.equal(submitted.operation, 'delete');
  assert.equal(submitted.expected.id, 'original');
  assert.equal(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), null);
  assert.equal(fixture.context.accountRecords.Transactions.length, 0);
});

test('budget editing confirms the change event and refreshes the amount', async () => {
  let submitted, fixture;
  fixture = loadApp(async (url, options) => {
    if (url === '/api/budgets') { submitted = JSON.parse(options.body); return { ok: true, json: async () => ({ record: { id: submitted.requestId } }) }; }
    const updated = { ...fixture.context.accountBudgetExpected, limitMinor: submitted.replacement.limitMinor };
    return { ok: true, json: async () => ({ records: { ...fixture.context.accountRecords, Budgets: [updated], BudgetEvents: [{ id: 'budget-edit:' + submitted.requestId + ':target:hash' }] } }) };
  });
  prepareTransactionForm(fixture);
  fixture.context.accountRecords.Budgets = [];
  fixture.context.accountBudgetRequestId = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  fixture.context.accountBudgetExpected = { id: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', category: 'Food', limitMinor: 10000, currency: 'TTD', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  Object.assign(fixture.elements, { accountBudgetError: { textContent: '' }, accountBudgetSave: { disabled: false }, accountBudgetLimit: { value: '150.25' }, accountBudgetCategory: { value: 'Food' } });
  await fixture.context.saveAccountBudget({ preventDefault() {} });
  assert.equal(submitted.operation, 'edit');
  assert.equal(submitted.replacement.limitMinor, 15025);
  assert.equal(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), null);
  assert.match(fixture.dashboard.innerHTML, /\$ 150\.25 left/);
});

test('budget deletion confirms the change event and removes the budget', async () => {
  let submitted, fixture;
  fixture = loadApp(async (url, options) => {
    if (url === '/api/budgets') { submitted = JSON.parse(options.body); return { ok: true, json: async () => ({ record: { id: submitted.requestId } }) }; }
    return { ok: true, json: async () => ({ records: { ...fixture.context.accountRecords, Budgets: [], BudgetEvents: [{ id: 'budget-delete:' + submitted.requestId + ':target:hash' }] } }) };
  });
  prepareTransactionForm(fixture);
  fixture.context.accountRecords.Budgets = [];
  fixture.context.accountBudgetRequestId = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  fixture.context.accountBudgetExpected = { id: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', category: 'Food', limitMinor: 10000, currency: 'TTD', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  Object.assign(fixture.elements, { accountBudgetError: { textContent: '' }, accountBudgetSave: { disabled: false } });
  await fixture.context.deleteAccountBudget({ preventDefault() {} });
  assert.equal(submitted.operation, 'delete');
  assert.equal(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), null);
  assert.equal(fixture.context.accountRecords.Budgets.length, 0);
});

test('a confirmed savings balance updates account net worth without becoming income', async () => {
  let submitted, fixture;
  fixture = loadApp(async (url, options) => {
    if (url === '/api/balances') { submitted = JSON.parse(options.body); return { ok: true, json: async () => ({ record: { id: submitted.requestId } }) }; }
    return { ok: true, json: async () => ({ records: { ...fixture.context.accountRecords, Assets: [{ id: submitted.requestId, name: submitted.name, kind: submitted.kind, balanceMinor: submitted.balanceMinor }] } }) };
  });
  prepareTransactionForm(fixture);
  fixture.context.accountBalanceRequestId = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  Object.assign(fixture.elements, { accountBalanceError: { textContent: '' }, accountBalanceSave: { disabled: false }, accountBalanceAmount: { value: '150.25' }, accountBalanceName: { value: 'Savings' }, accountBalanceKind: { value: 'savings' } });
  await fixture.context.saveAccountBalance({ preventDefault() {} });
  assert.equal(submitted.balanceMinor, 15025);
  assert.equal(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), null);
  assert.match(fixture.dashboard.innerHTML, /\$ 150\.25/);
  assert.equal(fixture.context.accountRecords.Transactions.length, 0);
});

test('an uncertain balance save blocks additional writes until confirmed', async () => {
  const fixture = loadApp(async () => { throw new Error('network'); });
  prepareTransactionForm(fixture);
  fixture.context.accountBalanceRequestId = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  Object.assign(fixture.elements, { accountBalanceError: { textContent: '' }, accountBalanceSave: { disabled: false }, accountBalanceAmount: { value: '50' }, accountBalanceName: { value: 'Loan' }, accountBalanceKind: { value: 'loan' } });
  await fixture.context.saveAccountBalance({ preventDefault() {} });
  assert.equal(fixture.context.accountWriteBlocked, true);
  assert.equal(fixture.context.checkPendingTransaction(fixture.context.accountRecords), true);
  fixture.context.accountRecords.Liabilities.push({ id: fixture.context.accountBalanceRequestId });
  assert.equal(fixture.context.checkPendingTransaction(fixture.context.accountRecords), false);
});

test('goal creation saves progress without adding an asset', async () => {
  let submitted, fixture;
  fixture = loadApp(async (url, options) => {
    if (url === '/api/goals') { submitted = JSON.parse(options.body); return { ok: true, json: async () => ({ record: { id: submitted.requestId } }) }; }
    return { ok: true, json: async () => ({ records: { ...fixture.context.accountRecords, Goals: [{ id: submitted.requestId, name: submitted.name, targetMinor: submitted.targetMinor, progressMinor: submitted.progressMinor }] } }) };
  });
  prepareTransactionForm(fixture); fixture.context.accountRecords.Goals = [];
  fixture.context.accountGoalRequestId = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  Object.assign(fixture.elements, { accountGoalError: { textContent: '' }, accountGoalSave: { disabled: false }, accountGoalName: { value: 'Emergency fund' }, accountGoalTarget: { value: '1000' }, accountGoalProgress: { value: '50' } });
  await fixture.context.saveAccountGoal({ preventDefault() {} });
  assert.equal(submitted.targetMinor, 100000); assert.equal(submitted.progressMinor, 5000);
  assert.equal(fixture.context.accountRecords.Assets.length, 0); assert.match(fixture.dashboard.innerHTML, /Emergency fund/);
});

test('goal editing confirms its history event', async () => {
  let submitted, fixture;
  fixture = loadApp(async (url, options) => {
    if (url === '/api/goals') { submitted = JSON.parse(options.body); return { ok: true, json: async () => ({ record: { id: submitted.requestId } }) }; }
    return { ok: true, json: async () => ({ records: { ...fixture.context.accountRecords, Goals: [{ ...fixture.context.accountGoalExpected, ...submitted.replacement }], GoalEvents: [{ id: 'goal-edit:' + submitted.requestId + ':target:hash' }] } }) };
  });
  prepareTransactionForm(fixture); fixture.context.accountRecords.Goals = [];
  fixture.context.accountGoalRequestId = '4a0d964b-b0c8-4cea-b0da-03f88393d775';
  fixture.context.accountGoalExpected = { id: 'dd4dcbf0-1598-4bce-bfaf-ddddc4d747ae', name: 'Emergency fund', targetMinor: 100000, progressMinor: 5000, currency: 'TTD', createdAt: '2026-12-09T12:00:00.000Z', updatedAt: '2026-12-09T12:00:00.000Z' };
  Object.assign(fixture.elements, { accountGoalError: { textContent: '' }, accountGoalSave: { disabled: false }, accountGoalName: { value: 'Emergency fund' }, accountGoalTarget: { value: '1000' }, accountGoalProgress: { value: '75' } });
  await fixture.context.saveAccountGoal({ preventDefault() {} });
  assert.equal(submitted.operation, 'edit'); assert.equal(submitted.replacement.progressMinor, 7500);
  assert.equal(fixture.sessionStorage.getItem('moneyMode.pendingTransaction.profile-one'), null);
});

test('mobile bottom nav shows the 5 tabs in order and hides when signed out', () => {
  const fixture = loadApp(async () => ({ ok: true }));
  fixture.context.toggleAccountMenu();
  assert.equal(fixture.accountNavBackdrop.classList.contains('show'), false);
  assert.equal(fixture.body.classList.contains('menu-open'), false);
  fixture.context.setAccountNavigation('dashboard');
  const labels = Array.from(fixture.accountMobileNav.innerHTML.matchAll(/<button[^>]*>[\s\S]*?<\/svg>([^<]+)<\/button>/g), match => match[1]);
  assert.deepEqual(labels, ['Overview', 'Transactions', 'Dashboard', 'Budget', 'Rewards']);
  assert.match(fixture.accountMobileNav.innerHTML, /data-nav-page="dashboard" class="active" aria-current="page"/);
  assert.equal(fixture.accountMenuToggle.classList.contains('hide'), false);
  assert.equal(fixture.accountMobileNav.classList.contains('hide'), false);
  fixture.context.toggleAccountMenu();
  assert.equal(fixture.accountNav.classList.contains('open'), true);
  assert.equal(fixture.accountNavBackdrop.classList.contains('show'), true);
  assert.equal(fixture.accountMenuToggle.attributes['aria-expanded'], 'true');
  fixture.context.hideAccountNavigation();
  assert.equal(fixture.accountNav.classList.contains('hide'), true);
  assert.equal(fixture.accountMobileNav.classList.contains('hide'), true);
  assert.equal(fixture.accountMenuToggle.classList.contains('hide'), true);
  assert.equal(fixture.body.classList.contains('menu-open'), false);
});
