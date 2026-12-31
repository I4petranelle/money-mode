const { Pool } = require('pg');
const defaults = require('../server/trip-budget-defaults.cjs');

async function seedTripBudget(client) {
  await client.query('BEGIN');
  try {
    const s = defaults.settings;
    const inserted = await client.query(
      `INSERT INTO trip_budget_settings
        (trip_id, trip_name, start_date, flight_date, flight_time, cruise_name, cruise_start, cruise_end, traveler_count, exchange_rate, contingency_percent, flight_airline, flight_origin, flight_destination)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (trip_id) DO NOTHING RETURNING trip_id`,
      [s.tripId, s.tripName, s.startDate, s.flightDate, s.flightTime, s.cruiseName, s.cruiseStart, s.cruiseEnd, s.travelerCount, s.exchangeRate, s.contingencyPercent, s.flightAirline, s.flightOrigin, s.flightDestination]
    );
    if (inserted.rows.length) {
      for (let index = 0; index < defaults.items.length; index += 1) {
        const item = defaults.items[index];
        await client.query(
          `INSERT INTO trip_budget_items
            (item_id, trip_id, category, item_name, date_label, amount_cents, amount_basis, cost_scope, included, note, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [item.id, defaults.tripId, item.category, item.name, item.date, item.amountCents, item.basis, item.scope || 'shared', item.included, item.note, index]
        );
      }
      const legacyKeys = [
        defaults.tripId,
        `${defaults.tripId}:confirmed-flights-2026-12`,
        `${defaults.tripId}:customer-copy-buffer-20`,
        `${defaults.tripId}:customer-budget-shopping-2026-12`,
        `${defaults.tripId}:revised-meals-sightseeing-2026-12`,
        `${defaults.tripId}:cruise-and-travel-extras-2026-12`,
        `${defaults.tripId}:separate-individual-preferences-2026-12`
      ];
      await client.query(
        'INSERT INTO trip_budget_seed_state (seed_key) SELECT unnest($1::text[]) ON CONFLICT (seed_key) DO NOTHING',
        [legacyKeys]
      );
    }
    await client.query('COMMIT');
    return inserted.rows.length > 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const target = process.argv[2];
  const expectedTarget = target === '--preview' ? 'preview' : target === '--production' ? 'production' : null;
  if (!expectedTarget || process.env.VERCEL_ENV !== expectedTarget) {
    throw Object.assign(new Error('Explicit deployment environment confirmation required'), { code: 'ENVIRONMENT_CONFIRMATION_REQUIRED' });
  }
  const connectionString = expectedTarget === 'preview' ? process.env.MONEY_MODE_DATABASE_URL : process.env.DATABASE_URL;
  if (!connectionString) throw Object.assign(new Error('Trip budget database is missing'), { code: 'MISSING_TRIP_BUDGET_DATABASE' });

  const pool = new Pool({ connectionString, max: 1 });
  try {
    const client = await pool.connect();
    try {
      const initialized = await seedTripBudget(client);
      process.stdout.write(initialized ? 'Shared trip budget initialized.\n' : 'Existing shared trip budget preserved.\n');
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    const code = typeof error.code === 'string' && /^[A-Z0-9_]{3,32}$/.test(error.code) ? error.code : 'TRIP_BUDGET_SEED_ERROR';
    process.stderr.write(`Shared trip budget initialization failed (${code}).\n`);
    process.exitCode = 1;
  });
}

module.exports = { seedTripBudget };
