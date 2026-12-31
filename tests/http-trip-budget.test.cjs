const test = require('node:test');
const assert = require('node:assert/strict');
const defaults = require('../server/trip-budget-defaults.cjs');
const { createTripBudgetHandler } = require('../server/http-trip-budget.cjs');

function response() {
  return {
    headers: {},
    statusCode: 200,
    setHeader(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
}

function fixture(session, authError = false) {
  let saved = null, savedFlight = null;
  const budget = { settings: defaults.settings, items: defaults.items };
  const handler = createTripBudgetHandler({
    auth: { async getSession() { if (authError) throw new Error('Auth unavailable'); return session; } },
    tripBudgetStore: {
      async getTripBudget() { return budget; },
      async replaceTripBudget(update) { saved = update; return { settings: { ...defaults.settings, ...update }, items: update.items }; },
      async updateFlight(flight) { savedFlight = flight; return { settings: defaults.settings, items: defaults.items }; },
    },
    origin: 'https://staging.example'
  });
  return { handler, saved: () => saved, savedFlight: () => savedFlight };
}

test('trip budget is publicly viewable while editing remains admin-only', async () => {
  const guest = fixture(null), guestResponse = response();
  await guest.handler({ method: 'GET', headers: {} }, guestResponse);
  assert.equal(guestResponse.statusCode, 200);
  assert.equal(guestResponse.body.canEdit, false);
  assert.equal(guestResponse.body.summary.groupTotalCents, 510900);

  const authUnavailable = fixture(null, true), publicResponse = response();
  await authUnavailable.handler({ method: 'GET', headers: {} }, publicResponse);
  assert.equal(publicResponse.statusCode, 200);
  assert.equal(publicResponse.body.canEdit, false);

  const admin = fixture({ is_admin: true }), adminResponse = response();
  await admin.handler({ method: 'GET', headers: {} }, adminResponse);
  assert.equal(adminResponse.body.canEdit, true);
});

test('trip budget edits require same-origin admin session', async () => {
  const guest = fixture(null), denied = response();
  await guest.handler({ method: 'PUT', headers: { origin: 'https://staging.example' }, body: {} }, denied);
  assert.equal(denied.statusCode, 401);
  assert.equal(guest.saved(), null);

  const admin = fixture({ is_admin: true }), wrongOrigin = response();
  await admin.handler({ method: 'PUT', headers: { origin: 'https://other.example' }, body: {} }, wrongOrigin);
  assert.equal(wrongOrigin.statusCode, 403);
  assert.equal(admin.saved(), null);
});

test('admin can save traveler count and an added item', async () => {
  const admin = fixture({ is_admin: true }), result = response();
  const update = {
    travelerCount: 4,
    exchangeRate: 6.8,
    contingencyPercent: 10,
    items: [{ id: 'extra-bag', category: 'Flights', name: 'Extra bag', date: 'Mar 24', amountCents: 6000, basis: 'group', included: true, note: '' }]
  };
  await admin.handler({ method: 'PUT', headers: { origin: 'https://staging.example' }, body: update }, result);
  assert.equal(result.statusCode, 200);
  assert.equal(admin.saved().travelerCount, 4);
  assert.equal(result.body.items[0].id, 'extra-bag');
});

test('flight edits require an admin and same-origin request, and leave the budget untouched', async () => {
  const flight = { airline: 'Caribbean Airlines', origin: 'Port of Spain', destination: 'New York', date: '2027-03-25', time: '08:30' };
  const guest = fixture(null), denied = response();
  await guest.handler({ method: 'PATCH', headers: { origin: 'https://staging.example' }, body: flight }, denied);
  assert.equal(denied.statusCode, 401);
  const admin = fixture({ is_admin: true }), wrongOrigin = response();
  await admin.handler({ method: 'PATCH', headers: { origin: 'https://other.example' }, body: flight }, wrongOrigin);
  assert.equal(wrongOrigin.statusCode, 403);
  const invalid = response();
  await admin.handler({ method: 'PATCH', headers: { origin: 'https://staging.example' }, body: { ...flight, date: '2027-02-30' } }, invalid);
  assert.equal(invalid.statusCode, 400);
  assert.equal(admin.savedFlight(), null);
  const result = response();
  await admin.handler({ method: 'PATCH', headers: { origin: 'https://staging.example' }, body: flight }, result);
  assert.equal(result.statusCode, 200);
  assert.deepEqual(admin.savedFlight(), flight);
  assert.equal(admin.saved(), null);
});
