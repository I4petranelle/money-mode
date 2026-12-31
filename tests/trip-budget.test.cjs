const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const defaults = require('../server/trip-budget-defaults.cjs');
const { summarizeTripBudget, validateTripBudget } = require('../server/trip-budget.cjs');
const { createTripBudgetStore } = require('../server/trip-budget-store.cjs');

test('initial trip estimate matches the supplied total and contingency', () => {
  const summary = summarizeTripBudget(defaults.settings, defaults.items);
  assert.equal(summary.groupTotalCents, 510900);
  assert.equal(summary.perPersonCents, 170300);
  assert.equal(summary.sharedGroupCents, 468400);
  assert.equal(summary.sharedPerPersonCents, 156133);
  assert.equal(summary.individualGroupCents, 42500);
  assert.equal(summary.individualPerPersonCents, 14167);
  assert.equal(summary.contingencyCents, 102180);
  assert.equal(summary.targetGroupCents, 613080);
  assert.equal(summary.targetPerPersonCents, 204360);
});

test('trip totals use traveler count for per-person items and exclude TBD items', () => {
  const settings = { travelerCount: 4, contingencyPercent: 0 };
  const items = [
    { amountCents: 1000, basis: 'per_person', included: true },
    { amountCents: 500, basis: 'group', included: true },
    { amountCents: 9000, basis: 'group', included: false }
  ];
  const summary = summarizeTripBudget(settings, items);
  assert.equal(summary.groupTotalCents, 4500);
  assert.equal(summary.perPersonCents, 1125);
});

test('trip budget validation accepts a simple admin update', () => {
  const result = validateTripBudget({
    travelerCount: 4,
    exchangeRate: 6.9,
    contingencyPercent: 10,
    items: [{ id: 'hotel', category: 'Stay', name: 'Hotel', date: 'Apr 3', amountCents: 40000, basis: 'group', included: true, note: 'Estimate' }]
  });
  assert.equal(result.travelerCount, 4);
  assert.equal(result.items[0].amountCents, 40000);
});

test('trip budget validation rejects duplicate IDs, invalid basis, and excess amounts', () => {
  const base = { travelerCount: 3, exchangeRate: 6.8, contingencyPercent: 10, items: [] };
  const item = { id: 'same', category: 'Stay', name: 'Hotel', date: '', amountCents: 100, basis: 'group', included: true, note: '' };
  assert.equal(validateTripBudget({ ...base, items: [item, item] }), null);
  assert.equal(validateTripBudget({ ...base, items: [{ ...item, basis: 'unknown' }] }), null);
  assert.equal(validateTripBudget({ ...base, items: [{ ...item, amountCents: Number.MAX_SAFE_INTEGER }] }), null);
  assert.equal(validateTripBudget({ ...base, travelerCount: 0 }), null);
});

test('trip dates are read as calendar strings directly from PostgreSQL', async () => {
  let query;
  const store = createTripBudgetStore({ query: async sql => {
    if (sql.includes('trip_budget_settings')) {
      query = sql;
      return { rows: [{ trip_id: 'trip', start_date: '2027-03-24', flight_date: '2027-03-24', cruise_start: '2027-03-26', cruise_end: '2027-04-03', traveler_count: 3, exchange_rate: 6.8, contingency_percent: 20 }] };
    }
    return { rows: [] };
  } });
  const result = await store.getTripBudget();
  assert.match(query, /TO_CHAR\(start_date, 'YYYY-MM-DD'\)/);
  assert.match(query, /TO_CHAR\(flight_date, 'YYYY-MM-DD'\)/);
  assert.equal(result.settings.startDate, '2027-03-24');
  assert.equal(result.settings.cruiseEnd, '2027-04-03');
});

test('trip page displays dates with month names and rejects invalid dates', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'trip-budget.html'), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/\n\s*loadBudget\(\);\s*$/, '');
  const elements = new Map();
  const document = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '', classList: { add() {}, remove() {} } });
    return elements.get(id);
  } };
  const context = vm.createContext({ document, Intl, Date, Number, Math, fetch: async () => ({ ok: true, json: async () => ({ settings: { ...defaults.settings, flightDate: '2027-02-30' }, items: [] }) }) });
  vm.runInContext(script, context);
  context.budget = { settings: defaults.settings, items: defaults.items, canEdit: false };
  context.render();
  assert.match(elements.get('tripMeta').textContent, /24 Mar 2027/);
  assert.match(elements.get('flightDetails').textContent, /24 Mar 2027/);
  assert.equal(elements.get('departureDate').textContent, '24 Mar 2027');
  assert.match(elements.get('cruiseDates').textContent, /26 Mar 2027 – 03 Apr 2027/);
  assert.match(elements.get('itemsBody').innerHTML, /24–26 Mar/);
  assert.doesNotMatch(elements.get('summary').innerHTML, /Individual preferences/);
  assert.match(elements.get('summary').innerHTML, /USD \$5,109\.00/);
  assert.match(elements.get('itemsBody').innerHTML, /Individual preferences/);
  assert.match(elements.get('currencyTotals').innerHTML, /Each with buffer in USD/);
  const flightDays = context.flightDays;
  for (const [days, title, value] of [[2, 'Miami, here we come!', '2 days'], [1, 'Miami, here we come!', '1 day'], [0, 'It’s flight day!', 'Today'], [-1, 'Your Miami flight has departed', 'Departed']]) {
    context.flightDays = () => days;
    context.render();
    assert.equal(elements.get('countdownTitle').textContent, title);
    assert.equal(elements.get('countdownValue').textContent, value);
  }
  context.flightDays = flightDays;
  assert.equal(context.formatTripLabel('03/04/2027'), '03/04/2027');
  await context.loadBudget();
  assert.equal(elements.get('tripMeta').textContent, 'Trip dates unavailable');
  assert.equal(elements.get('countdownValue').textContent, '—');
  assert.match(elements.get('itemsBody').innerHTML, /Trip dates are unavailable/);
});
