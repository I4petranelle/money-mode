const { isCalendarDate } = require('./calendar-date.cjs');

function validateFlight(flight) {
  if (!flight || typeof flight !== 'object' || Array.isArray(flight)) return null;
  if (!isCalendarDate(flight.date) || flight.date.startsWith('0000-')) return null;
  if (typeof flight.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(flight.time)) return null;
  for (const field of ['airline', 'origin', 'destination']) {
    if (typeof flight[field] !== 'string' || !flight[field].trim() || flight[field].trim().length > 80) return null;
  }
  return { date: flight.date, time: flight.time, airline: flight.airline.trim(), origin: flight.origin.trim(), destination: flight.destination.trim() };
}

function validateTripBudget(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { travelerCount, exchangeRate, contingencyPercent, items } = value;
  if (!Number.isInteger(travelerCount) || travelerCount < 1 || travelerCount > 25) return null;
  if (!Number.isFinite(exchangeRate) || exchangeRate < 0.01 || exchangeRate > 1000) return null;
  if (!Number.isFinite(contingencyPercent) || contingencyPercent < 0 || contingencyPercent > 50) return null;
  if (!Array.isArray(items) || items.length > 100) return null;
  const ids = new Set();
  const normalized = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    if (typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) || ids.has(item.id)) return null;
    if (typeof item.category !== 'string' || !item.category.trim() || item.category.trim().length > 60) return null;
    if (typeof item.name !== 'string' || !item.name.trim() || item.name.trim().length > 100) return null;
    if (typeof item.date !== 'string' || item.date.length > 40) return null;
    if (!Number.isSafeInteger(item.amountCents) || item.amountCents < 0 || item.amountCents > 999999999) return null;
    if (item.basis !== 'group' && item.basis !== 'per_person') return null;
    if (item.scope !== undefined && item.scope !== 'shared' && item.scope !== 'individual') return null;
    if (typeof item.included !== 'boolean' || typeof item.note !== 'string' || item.note.length > 500) return null;
    ids.add(item.id);
    normalized.push({
      id: item.id,
      category: item.category.trim(),
      name: item.name.trim(),
      date: item.date.trim(),
      amountCents: item.amountCents,
      basis: item.basis,
      scope: item.scope || 'shared',
      included: item.included,
      note: item.note.trim()
    });
  }
  return {
    travelerCount,
    exchangeRate: Math.round(exchangeRate * 10000) / 10000,
    contingencyPercent: Math.round(contingencyPercent * 100) / 100,
    items: normalized
  };
}

function summarizeTripBudget(settings, items) {
  const totalFor = scope => items.reduce((sum, item) => {
    if (!item.included) return sum;
    if ((item.scope || 'shared') !== scope) return sum;
    return sum + item.amountCents * (item.basis === 'per_person' ? settings.travelerCount : 1);
  }, 0);
  const sharedGroupCents = totalFor('shared');
  const individualGroupCents = totalFor('individual');
  const groupTotalCents = sharedGroupCents + individualGroupCents;
  const contingencyCents = Math.round(groupTotalCents * settings.contingencyPercent / 100);
  const targetGroupCents = groupTotalCents + contingencyCents;
  return {
    groupTotalCents,
    perPersonCents: Math.round(groupTotalCents / settings.travelerCount),
    sharedGroupCents,
    sharedPerPersonCents: Math.round(sharedGroupCents / settings.travelerCount),
    individualGroupCents,
    individualPerPersonCents: Math.round(individualGroupCents / settings.travelerCount),
    contingencyCents,
    targetGroupCents,
    targetPerPersonCents: Math.round(targetGroupCents / settings.travelerCount)
  };
}

module.exports = { validateFlight, validateTripBudget, summarizeTripBudget };
