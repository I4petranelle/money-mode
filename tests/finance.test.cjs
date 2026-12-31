const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadApp() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'money-mode.html'), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1].split('/* ---------- Nav build ---------- */')[0];
  const elements = {};
  const document = {
    getElementById(id) {
      return elements[id] || (elements[id] = { value: '', classList: { add() {}, remove() {} }, addEventListener() {} });
    },
    addEventListener() {},
    querySelectorAll() { return []; }
  };
  const context = vm.createContext({ document, window: {}, crypto: require('node:crypto').webcrypto, console, setTimeout, clearTimeout });
  vm.runInContext(script, context);
  context.render = () => {};
  context.toast = () => {};
  context.closeModal = () => {};
  return { context, elements };
}

test('demo activity rows show amounts without array contents or unintended controls', () => {
  const { context, elements } = loadApp();
  const date = context.todayOffset(0);
  context.state.transactions = [
    { id: 1, type: 'income', category: 'Salary', amount: 100, description: 'Pay', date },
    { id: 2, type: 'expense', category: 'Food', amount: 25, description: 'Lunch', date }
  ];
  const page = { innerHTML: '' };
  for (const render of [
    () => context.renderHome(page, context.totals()),
    () => context.renderActivity(page),
    () => { context.filterTx('all', { classList: { add() {} } }); page.innerHTML = elements.txlist.innerHTML; }
  ]) {
    render();
    assert.match(page.innerHTML, /\$ 100\.00/);
    assert.match(page.innerHTML, /\$ 25\.00/);
    assert.doesNotMatch(page.innerHTML, /\[object Object\]|class="row-actions"/);
  }
});

test('demo goals and income options do not offer money owed tracking', () => {
  const { context, elements } = loadApp();
  const page = { innerHTML: '' };
  context.renderGoals(page);
  assert.match(page.innerHTML, /Your goals/);
  assert.doesNotMatch(page.innerHTML, /money owed|openOwed|openRepay/i);
  context.renderRewards(page);
  assert.doesNotMatch(page.innerHTML, /Money recovered|owed to you/i);
  let modal = '';
  context.openModal = content => { modal = content; };
  elements.txAmount = { focus() {} };
  context.openTransaction('income');
  assert.doesNotMatch(modal, /Money owed received/);
});

test('demo filters retain date groups and distinguish years', () => {
  const { context, elements } = loadApp();
  context.state.transactions = [
    { id: 1, type: 'expense', category: 'Food', amount: 10, description: 'Old meal', date: '2025-12-08' },
    { id: 2, type: 'income', category: 'Salary', amount: 100, description: 'Pay', date: '2026-12-08' },
    { id: 3, type: 'expense', category: 'Food', amount: 20, description: 'New meal', date: '2026-12-08' }
  ];
  context.filterTx('all', { classList: { add() {} } });
  let html = elements.txlist.innerHTML;
  assert.equal((html.match(/class="transaction-date"/g) || []).length, 2);
  assert.ok(html.indexOf('2026</h3>') < html.indexOf('New meal'));
  assert.ok(html.indexOf('Pay') < html.indexOf('2025</h3>'));
  context.filterTx('expense', { classList: { add() {} } });
  html = elements.txlist.innerHTML;
  assert.equal((html.match(/class="transaction-date"/g) || []).length, 2);
  assert.doesNotMatch(html, /Pay/);
});

test('budget statuses distinguish thresholds and over-budget amounts', () => {
  const { context } = loadApp();
  for (const [used, label, color] of [[79, 'On track', 'var(--green)'], [80, 'Nearly spent', 'var(--amber)'], [100, 'At limit', 'var(--amber)'], [101, 'Over budget', 'var(--red)']]) {
    const status = context.budgetStatus(used, 100);
    assert.equal(status.label, label);
    assert.equal(status.color, color);
  }
  context.state.transactions = [{ type: 'expense', category: 'Food', amount: 101, date: context.todayOffset(0) }];
  const html = context.budgetBar({ category: 'Food', limit: 100 }, true);
  assert.match(html, /\$ 1\.00 <small>over/);
  assert.match(html, /Over budget/);
});

test('repayments received do not increase ordinary income', () => {
  const { context } = loadApp();
  const date = context.todayOffset(0);
  context.state.transactions = [
    { type: 'income', category: 'Salary', amount: 100, date },
    { type: 'income', category: 'Money owed received', amount: 25, date },
    { type: 'expense', category: 'Food', amount: 10, date }
  ];
  assert.equal(context.totals().income, 100);
  assert.equal(context.totals().expense, 10);
  assert.equal(context.totals().recovered, 25);
  assert.equal(context.totals().cashflow, 115);
  const dashboard = { innerHTML: '' };
  context.renderDashboard(dashboard, context.totals());
  assert.match(dashboard.innerHTML, /title="Income \$ 100\.00"/);
});

test('repayment changes only the selected receivable when names match', () => {
  const { context, elements } = loadApp();
  context.state.owed = [];
  context.state.assets = [];
  elements.owedPerson = { value: 'Jordan' };
  elements.owedAmount = { value: '100' };
  elements.owedDue = { value: '' };
  context.saveOwed({ preventDefault() {} });
  elements.owedAmount.value = '200';
  context.saveOwed({ preventDefault() {} });
  context.repayIdx = 0;
  elements.repayAmount = { value: '25' };
  elements.repayDate = { value: '2026-12-01' };
  context.saveRepay({ preventDefault() {} });
  assert.equal(context.state.owed[0].remaining, 75);
  assert.equal(context.state.owed[1].remaining, 200);
  assert.equal(context.state.assets[0].amount, 75);
  assert.equal(context.state.assets[1].amount, 200);
  assert.equal(context.state.owed[0].repayments.length, 1);
  assert.equal(context.state.owed[0].repayments[0].amount, 25);
  assert.equal(context.state.owed[0].repayments[0].date, '2026-12-01');
  assert.equal(context.state.owed[1].repayments.length, 0);
  assert.equal(context.state.transactions.at(-1).receivableId, context.state.owed[0].id);
});

test('calendar keys use the local date rather than UTC', () => {
  const { context } = loadApp();
  const localDate = {
    getFullYear: () => 2026,
    getMonth: () => 11,
    getDate: () => 31,
    toISOString: () => '2027-01-01T04:30:00.000Z'
  };
  assert.equal(context.localDateKey(localDate), '2026-12-31');
});

test('loan payments reduce the selected liability and record principal plus interest once', () => {
  const { context, elements } = loadApp();
  context.state.debts = [{ id: 'loan-one', name: 'Loan', amount: 100 }, { id: 'loan-two', name: 'Loan', amount: 200 }];
  context.state.transactions = [];
  context.debtRepayIdx = 0;
  elements.debtPrincipal = { value: '25' };
  elements.debtInterest = { value: '2.50' };
  elements.debtRepayDate = { value: context.todayOffset(0) };
  context.saveDebtRepayment({ preventDefault() {} });
  assert.equal(context.state.debts[0].amount, 75);
  assert.equal(context.state.debts[1].amount, 200);
  assert.equal(context.state.transactions.length, 1);
  assert.equal(context.state.transactions[0].amount, 27.5);
  assert.equal(context.state.transactions[0].debtId, 'loan-one');
  assert.equal(context.totals().expense, 27.5);
});

test('loan payments cannot exceed the outstanding principal', () => {
  const { context, elements } = loadApp();
  context.state.debts = [{ id: 'loan-one', name: 'Loan', amount: 100 }];
  context.state.transactions = [];
  context.debtRepayIdx = 0;
  elements.debtPrincipal = { value: '101' };
  elements.debtInterest = { value: '0' };
  elements.debtRepayDate = { value: context.todayOffset(0) };
  context.saveDebtRepayment({ preventDefault() {} });
  assert.equal(context.state.debts[0].amount, 100);
  assert.equal(context.state.transactions.length, 0);
});

test('generic transactions cannot bypass the linked receivable repayment flow', () => {
  const { context, elements } = loadApp();
  context.state.transactions = [];
  elements.txType = { value: 'income' };
  elements.txCategory = { value: 'Money owed received' };
  elements.txAmount = { value: '25' };
  context.saveTransaction({ preventDefault() {} });
  assert.equal(context.state.transactions.length, 0);
});

test('check-ins are awarded only once per day and match recorded activity', () => {
  const { context } = loadApp();
  context.state.transactions = [];
  context.state.checkins = [];
  context.state.xp = 0;
  context.recordCheckin('activity');
  assert.equal(context.state.checkins.length, 0);
  context.recordCheckin('no_transactions');
  context.recordCheckin('no_transactions');
  assert.equal(context.state.checkins.length, 1);
  assert.equal(context.state.xp, 10);
  assert.equal(context.currentStreak(), 1);
});

test('no-transaction check-ins are rejected when transactions exist today', () => {
  const { context } = loadApp();
  context.state.transactions = [{ date: context.todayOffset(0) }];
  context.state.checkins = [];
  context.recordCheckin('no_transactions');
  assert.equal(context.state.checkins.length, 0);
  context.recordCheckin('activity');
  assert.equal(context.state.checkins.length, 1);
});

test('rewards use current XP and do not award donation-based badges', () => {
  const { context } = loadApp();
  context.state.xp = 250;
  const page = { innerHTML: '' };
  context.renderRewards(page);
  assert.match(page.innerHTML, /Level 3/);
  assert.match(page.innerHTML, /50 \/ 100 XP/);
  assert.doesNotMatch(page.innerHTML, /Giving heart/);
  assert.match(page.innerHTML, /Debt paid/);
  assert.match(page.innerHTML, /1,000 expenses/);
});

test('profile changes cannot silently relabel an existing currency', () => {
  const { context, elements } = loadApp();
  elements.pcurrency = { value: 'USD' };
  elements.pname = { value: 'Changed' };
  context.saveProfile();
  assert.equal(context.state.currency, 'TTD');
  assert.equal(context.state.name, 'Alex');
});