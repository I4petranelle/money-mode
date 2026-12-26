const test = require('node:test');
const assert = require('node:assert/strict');
const defaults = require('../server/trip-budget-defaults.cjs');
const { summarizeTripBudget, validateTripBudget } = require('../server/trip-budget.cjs');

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
