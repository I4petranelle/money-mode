const { Pool } = require('pg');
const defaults = require('../server/trip-budget-defaults.cjs');

async function main() {
  const target = process.argv[2];
  const expectedTarget = target === '--preview' ? 'preview' : target === '--production' ? 'production' : null;
  if (!expectedTarget || process.env.VERCEL_ENV !== expectedTarget) {
    throw Object.assign(new Error('Explicit deployment environment confirmation required'), { code: 'ENVIRONMENT_CONFIRMATION_REQUIRED' });
  }
  const connectionString = expectedTarget === 'preview' ? process.env.MONEY_MODE_DATABASE_URL : process.env.DATABASE_URL;
  if (!connectionString) throw Object.assign(new Error('Trip budget database is missing'), { code: 'MISSING_TRIP_BUDGET_DATABASE' });

  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const seed = await client.query('SELECT seed_key FROM trip_budget_seed_state WHERE seed_key = $1 FOR UPDATE', [defaults.tripId]);
    if (!seed.rows.length) {
      const s = defaults.settings;
      await client.query(
        `INSERT INTO trip_budget_settings
          (trip_id, trip_name, start_date, flight_date, flight_time, cruise_name, cruise_start, cruise_end, traveler_count, exchange_rate, contingency_percent)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (trip_id) DO NOTHING`,
        [s.tripId, s.tripName, s.startDate, s.flightDate, s.flightTime, s.cruiseName, s.cruiseStart, s.cruiseEnd, s.travelerCount, s.exchangeRate, s.contingencyPercent]
      );
      for (let index = 0; index < defaults.items.length; index += 1) {
        const item = defaults.items[index];
        await client.query(
          `INSERT INTO trip_budget_items
            (item_id, trip_id, category, item_name, date_label, amount_cents, amount_basis, included, note, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (item_id) DO NOTHING`,
          [item.id, defaults.tripId, item.category, item.name, item.date, item.amountCents, item.basis, item.included, item.note, index]
        );
      }
      await client.query('INSERT INTO trip_budget_seed_state (seed_key) VALUES ($1)', [defaults.tripId]);
    }
    await client.query('COMMIT');
    process.stdout.write('Shared trip budget is initialized.\n');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => {
  const code = typeof error.code === 'string' && /^[A-Z0-9_]{3,32}$/.test(error.code) ? error.code : 'TRIP_BUDGET_SEED_ERROR';
  process.stderr.write(`Shared trip budget initialization failed (${code}).\n`);
  process.exitCode = 1;
});
