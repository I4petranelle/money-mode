const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const defaults = require('../server/trip-budget-defaults.cjs');
const { summarizeTripBudget, validateTripBudget, validateFlight } = require('../server/trip-budget.cjs');
const { createTripBudgetStore } = require('../server/trip-budget-store.cjs');
const { seedTripBudget } = require('../scripts/seed-trip-budget.cjs');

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

test('flight validation accepts complete details and rejects invalid dates, times and names', () => {
  const flight = { airline: ' Caribbean Airlines ', origin: 'Port of Spain', destination: 'New York', date: '2028-02-29', time: '23:45' };
  assert.deepEqual(validateFlight(flight), { ...flight, airline: 'Caribbean Airlines' });
  for (const invalid of [{ date: '2027-02-29' }, { date: '0000-01-01' }, { time: '24:00' }, { time: '' }, { airline: ' ' }, { origin: 'x'.repeat(81) }, { destination: null }]) {
    assert.equal(validateFlight({ ...flight, ...invalid }), null);
  }
});

test('trip initialization preserves an existing budget even when seed markers are absent', async () => {
  const queries = [];
  const client = { async query(sql) {
    queries.push(sql);
    if (sql.includes('INSERT INTO trip_budget_settings')) return { rows: [] };
    return { rows: [] };
  } };
  assert.equal(await seedTripBudget(client), false);
  assert.equal(queries.length, 3);
  assert.equal(queries[0], 'BEGIN');
  assert.match(queries[1], /ON CONFLICT \(trip_id\) DO NOTHING RETURNING trip_id/);
  assert.equal(queries[2], 'COMMIT');
});

test('trip initialization inserts a complete new budget with correct scopes', async () => {
  const queries = [];
  const client = { async query(sql, values) {
    queries.push({ sql, values });
    if (sql.includes('INSERT INTO trip_budget_settings')) return { rows: [{ trip_id: defaults.tripId }] };
    return { rows: [] };
  } };
  assert.equal(await seedTripBudget(client), true);
  const items = queries.filter(query => query.sql.includes('INSERT INTO trip_budget_items'));
  assert.equal(items.length, defaults.items.length);
  assert.equal(items.find(query => query.values[0] === 'mall-shopping').values[7], 'individual');
  assert.equal(items.find(query => query.values[0] === 'hotel-miami').values[7], 'shared');
  assert.match(queries[queries.length - 2].sql, /INSERT INTO trip_budget_seed_state/);
  assert.equal(queries[queries.length - 1].sql, 'COMMIT');
});

test('failed trip initialization rolls back instead of leaving a partial budget', async () => {
  const queries = [];
  const client = { async query(sql) {
    queries.push(sql);
    if (sql.includes('INSERT INTO trip_budget_settings')) return { rows: [{ trip_id: defaults.tripId }] };
    if (sql.includes('INSERT INTO trip_budget_items')) throw new Error('conflicting item');
    return { rows: [] };
  } };
  await assert.rejects(seedTripBudget(client), /conflicting item/);
  assert.equal(queries[queries.length - 1], 'ROLLBACK');
  assert.ok(!queries.includes('COMMIT'));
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

test('updating flight details does not rewrite budget items', async () => {
  const queries = [];
  let released = false;
  const client = {
    async query(sql, values) {
      queries.push({ sql, values });
      if (sql.includes('UPDATE trip_budget_settings')) return { rowCount: 1 };
      if (sql.includes('SELECT *') && sql.includes('trip_budget_settings')) return { rows: [{ trip_id: defaults.tripId, flight_date: '2027-03-25', flight_time: '08:30', flight_airline: 'Caribbean Airlines', flight_origin: 'Port of Spain', flight_destination: 'New York', traveler_count: 3, exchange_rate: 6.8, contingency_percent: 20 }] };
      return { rows: [] };
    },
    release() { released = true; }
  };
  const store = createTripBudgetStore({ async connect() { return client; } });
  const result = await store.updateFlight({ date: '2027-03-25', time: '08:30', airline: 'Caribbean Airlines', origin: 'Port of Spain', destination: 'New York' });
  assert.equal(result.settings.flightDestination, 'New York');
  assert.equal(result.settings.flightDate, '2027-03-25');
  assert.ok(!queries.some(query => /DELETE|INSERT/.test(query.sql)));
  assert.equal(queries[queries.length - 1].sql, 'COMMIT');
  assert.equal(released, true);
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
  for (const [days, title, value] of [[2, 'Miami, here we come!', '2 days'], [1, 'Miami, here we come!', '1 day'], [0, 'It’s flight day!', 'Today'], [-1, 'Your flight has departed', 'Departed']]) {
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

test('admin can save flight details without replacing or resetting budget edits', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'trip-budget.html'), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/\n\s*loadBudget\(\);\s*$/, '');
  const elements = new Map();
  const document = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '', value: '', classList: { add() {}, remove() {} } });
    return elements.get(id);
  } };
  let request;
  const updated = { ...defaults.settings, flightAirline: 'Caribbean Airlines', flightOrigin: 'Port of Spain', flightDestination: 'New York', flightDate: '2027-03-25', flightTime: '08:30' };
  const context = vm.createContext({ document, Intl, Date, Number, Math, fetch: async (url, options) => {
    request = { url, ...options };
    return { ok: true, json: async () => ({ settings: updated }) };
  } });
  vm.runInContext(script, context);
  context.budget = { settings: { ...defaults.settings }, items: [{ id: 'unsaved-item' }], canEdit: true };
  context.renderFlightAdmin(false);
  elements.get('flightAirline').value = 'Caribbean Airlines';
  elements.get('flightDestination').value = 'New York';
  elements.get('flightDate').value = '2027-03-25';
  elements.get('flightTime').value = '08:30';
  context.renderFlightAdmin(false);
  assert.equal(elements.get('flightDestination').value, 'New York');
  await context.saveFlight({ preventDefault() {} });
  assert.equal(request.url, '/api/trip-budget');
  assert.equal(request.method, 'PATCH');
  assert.deepEqual(JSON.parse(request.body), { airline: 'Caribbean Airlines', origin: 'Port of Spain', destination: 'New York', date: '2027-03-25', time: '08:30' });
  assert.match(elements.get('flightDetails').textContent, /Port of Spain to New York · Caribbean Airlines · 25 Mar 2027 at 8:30 AM/);
  assert.equal(elements.get('arrivalCity').textContent, 'New York');
  assert.equal(elements.get('flightSaveStatus').textContent, 'Saved.');
  assert.equal(context.budget.items[0].id, 'unsaved-item');
  context.fetch = async () => ({ ok: false, json: async () => ({ error: 'Check the airline, cities, flight date and time.' }) });
  elements.get('flightAirline').value = 'Unsaved change';
  await context.saveFlight({ preventDefault() {} });
  assert.match(elements.get('flightSaveStatus').textContent, /Check the airline/);
  assert.equal(elements.get('flightAirline').value, 'Unsaved change');
  assert.equal(context.budget.settings.flightAirline, 'Caribbean Airlines');
  context.fetch = async () => ({ ok: true, json: async () => ({ settings: updated }) });
  await context.saveFlight({ preventDefault() {} });
  assert.match(elements.get('flightSaveStatus').textContent, /could not be confirmed/);
  assert.equal(elements.get('flightAirline').value, 'Unsaved change');
});
