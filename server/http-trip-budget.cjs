const { readCookie, SESSION_COOKIE } = require('./http-auth.cjs');
const { validateFlight, validateTripBudget, summarizeTripBudget } = require('./trip-budget.cjs');

function parseBody(body) {
  if (typeof body === 'string') {
    try { return JSON.parse(body); } catch { return null; }
  }
  return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
}

function createTripBudgetHandler({ auth, tripBudgetStore, origin }) {
  return async function handleTripBudget(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (req.method === 'GET') {
      try {
        const budget = await tripBudgetStore.getTripBudget();
        // Viewing is public. Session lookup only controls whether edit controls appear,
        // so an auth lookup failure must never prevent someone from reading the budget.
        let session = null;
        try { session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE)); } catch {}
        return res.status(200).json({ ...budget, summary: summarizeTripBudget(budget.settings, budget.items), canEdit: Boolean(session && session.is_admin === true) });
      } catch {
        return res.status(503).json({ error: 'Trip budget is temporarily unavailable.' });
      }
    }
    if (req.method !== 'PUT' && req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed.' });
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Request rejected.' });
    try {
      const session = await auth.getSession(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session) return res.status(401).json({ error: 'Sign in to continue.' });
      if (session.is_admin !== true) return res.status(403).json({ error: 'Admin access is not enabled for this account.' });
      const value = parseBody(req.body);
      if (req.method === 'PATCH') {
        const flight = validateFlight(value);
        if (!flight) return res.status(400).json({ error: 'Check the airline, cities, flight date and time.' });
        const budget = await tripBudgetStore.updateFlight(flight);
        return res.status(200).json({ ...budget, summary: summarizeTripBudget(budget.settings, budget.items), canEdit: true });
      }
      const update = validateTripBudget(value);
      if (!update) return res.status(400).json({ error: 'Check the traveler count and budget items.' });
      const budget = await tripBudgetStore.replaceTripBudget(update);
      return res.status(200).json({ ...budget, summary: summarizeTripBudget(budget.settings, budget.items), canEdit: true });
    } catch {
      return res.status(503).json({ error: 'Trip budget could not be saved.' });
    }
  };
}

module.exports = { createTripBudgetHandler };
