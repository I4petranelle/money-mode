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
      await client.query('INSERT INTO trip_budget_seed_state (seed_key) VALUES ($1)', [`${defaults.tripId}:confirmed-flights-2026-12`]);
    } else {
      const refreshKey = `${defaults.tripId}:confirmed-flights-2026-12`;
      const refreshed = await client.query('SELECT seed_key FROM trip_budget_seed_state WHERE seed_key = $1 FOR UPDATE', [refreshKey]);
      if (!refreshed.rows.length) {
        const s = defaults.settings;
        await client.query(
          `UPDATE trip_budget_settings SET
            trip_name=$2, start_date=$3, flight_date=$4, flight_time=$5, cruise_name=$6,
            cruise_start=$7, cruise_end=$8, traveler_count=$9, exchange_rate=$10, contingency_percent=$11,
            updated_at=NOW()
           WHERE trip_id=$1`,
          [s.tripId, s.tripName, s.startDate, s.flightDate, s.flightTime, s.cruiseName, s.cruiseStart, s.cruiseEnd, s.travelerCount, s.exchangeRate, s.contingencyPercent]
        );
        await client.query('DELETE FROM trip_budget_items WHERE trip_id = $1', [defaults.tripId]);
        for (let index = 0; index < defaults.items.length; index += 1) {
          const item = defaults.items[index];
          await client.query(
            `INSERT INTO trip_budget_items
              (item_id, trip_id, category, item_name, date_label, amount_cents, amount_basis, included, note, sort_order)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
            [item.id, defaults.tripId, item.category, item.name, item.date, item.amountCents, item.basis, item.included, item.note, index]
          );
        }
        await client.query('INSERT INTO trip_budget_seed_state (seed_key) VALUES ($1)', [refreshKey]);
      }
    }
    const customerCopyKey = `${defaults.tripId}:customer-copy-buffer-20`;
    const customerCopy = await client.query('SELECT seed_key FROM trip_budget_seed_state WHERE seed_key = $1 FOR UPDATE', [customerCopyKey]);
    if (!customerCopy.rows.length) {
      await client.query(
        'UPDATE trip_budget_settings SET contingency_percent = 20, updated_at = NOW() WHERE trip_id = $1',
        [defaults.tripId]
      );
      await client.query(
        'UPDATE trip_budget_items SET note = $2 WHERE trip_id = $1 AND item_id = $3',
        [defaults.tripId, 'American Airlines fare confirmed. Departs 3:13 PM and arrives 7:35 PM.', 'flight-pos-mia']
      );
      await client.query(
        'UPDATE trip_budget_items SET note = $2 WHERE trip_id = $1 AND item_id = $3',
        [defaults.tripId, 'American Airlines fare confirmed. First flight leaves MCO at 7:56 AM; final arrival and connection details still need confirmation.', 'flight-mco-pos']
      );
      await client.query('INSERT INTO trip_budget_seed_state (seed_key) VALUES ($1)', [customerCopyKey]);
    }
    const customerBudgetKey = `${defaults.tripId}:customer-budget-shopping-2026-12`;
    const customerBudget = await client.query('SELECT seed_key FROM trip_budget_seed_state WHERE seed_key = $1 FOR UPDATE', [customerBudgetKey]);
    if (!customerBudget.rows.length) {
      await client.query(
        `UPDATE trip_budget_items SET item_name = 'Souvenirs', amount_cents = 5000,
          category = 'Miscellaneous', date_label = 'Trip', amount_basis = 'group', included = TRUE,
          note = '', sort_order = 30
         WHERE trip_id = $1 AND item_id = 'small-purchases'`,
        [defaults.tripId]
      );
      await client.query(
        `INSERT INTO trip_budget_items
          (item_id, trip_id, category, item_name, date_label, amount_cents, amount_basis, included, note, sort_order)
         VALUES ('mall-shopping',$1,'Miscellaneous','Mall shopping','Trip',30000,'group',TRUE,'',29)
         ON CONFLICT (item_id) DO NOTHING`,
        [defaults.tripId]
      );
      await client.query('UPDATE trip_budget_items SET note = $2 WHERE trip_id = $1', [defaults.tripId, '']);
      await client.query('INSERT INTO trip_budget_seed_state (seed_key) VALUES ($1)', [customerBudgetKey]);
    }
    const revisedMealsKey = `${defaults.tripId}:revised-meals-sightseeing-2026-12`;
    const revisedMeals = await client.query('SELECT seed_key FROM trip_budget_seed_state WHERE seed_key = $1 FOR UPDATE', [revisedMealsKey]);
    if (!revisedMeals.rows.length) {
      await client.query(
        `UPDATE trip_budget_items SET amount_cents = CASE item_id
          WHEN 'food-miami-dinner' THEN 12000
          WHEN 'food-miami-lunch' THEN 10500
          WHEN 'food-tampa-dinner' THEN 10500
          WHEN 'food-orlando-apr3' THEN 15000
          WHEN 'food-orlando-apr4' THEN 4500
          WHEN 'food-snacks' THEN 12000
          ELSE amount_cents END,
          note = ''
         WHERE trip_id = $1 AND item_id IN
          ('food-miami-dinner','food-miami-lunch','food-tampa-dinner','food-orlando-apr3','food-orlando-apr4','food-snacks')`,
        [defaults.tripId]
      );
      await client.query(
        `DELETE FROM trip_budget_items WHERE trip_id = $1
         AND item_id IN ('food-miami-breakfast','food-tampa-breakfast','south-beach','bayside','miami-parking','tampa-sightseeing','icon-park','disney-springs','orlando-activities')`,
        [defaults.tripId]
      );
      await client.query(
        `INSERT INTO trip_budget_items
          (item_id, trip_id, category, item_name, date_label, amount_cents, amount_basis, included, note, sort_order)
         VALUES ('sightseeing-total',$1,'Sightseeing & activities','Sightseeing & activities','Trip',36000,'group',TRUE,'',19)
         ON CONFLICT (item_id) DO UPDATE SET amount_cents=EXCLUDED.amount_cents,
          category=EXCLUDED.category,item_name=EXCLUDED.item_name,date_label=EXCLUDED.date_label,
          amount_basis=EXCLUDED.amount_basis,included=EXCLUDED.included,note=EXCLUDED.note,sort_order=EXCLUDED.sort_order`,
        [defaults.tripId]
      );
      await client.query(
        `UPDATE trip_budget_items SET note = 'Breakfast included for all 3 adults. Confirm taxes and fees.'
         WHERE trip_id = $1 AND item_id IN ('hotel-miami','hotel-tampa','hotel-orlando')`,
        [defaults.tripId]
      );
      await client.query('INSERT INTO trip_budget_seed_state (seed_key) VALUES ($1)', [revisedMealsKey]);
    }
    const extrasKey = `${defaults.tripId}:cruise-and-travel-extras-2026-12`;
    const extras = await client.query('SELECT seed_key FROM trip_budget_seed_state WHERE seed_key = $1 FOR UPDATE', [extrasKey]);
    if (!extras.rows.length) {
      const extraItems = [
        ['cruise-excursions', 'Cruise excursions', 'Shore excursions', 'Mar 27–Apr 3', 45000, 23],
        ['port-day-spending', 'Port-day spending', 'Local transportation, food, drinks and shopping ashore', 'Mar 27–Apr 3', 18000, 24],
        ['travel-essentials', 'Travel essentials', 'Toiletries, sunscreen, medication, adapters, laundry and other essentials', 'Before / during trip', 12000, 25]
      ];
      for (const [id, category, name, date, amountCents, sortOrder] of extraItems) {
        await client.query(
          `INSERT INTO trip_budget_items
            (item_id, trip_id, category, item_name, date_label, amount_cents, amount_basis, included, note, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,'group',TRUE,'',$7)
           ON CONFLICT (item_id) DO UPDATE SET category=EXCLUDED.category,item_name=EXCLUDED.item_name,
            date_label=EXCLUDED.date_label,amount_cents=EXCLUDED.amount_cents,amount_basis=EXCLUDED.amount_basis,
            included=EXCLUDED.included,note=EXCLUDED.note,sort_order=EXCLUDED.sort_order`,
          [id, defaults.tripId, category, name, date, amountCents, sortOrder]
        );
      }
      await client.query('INSERT INTO trip_budget_seed_state (seed_key) VALUES ($1)', [extrasKey]);
    }
    const scopeKey = `${defaults.tripId}:separate-individual-preferences-2026-12`;
    const scoped = await client.query('SELECT seed_key FROM trip_budget_seed_state WHERE seed_key = $1 FOR UPDATE', [scopeKey]);
    if (!scoped.rows.length) {
      await client.query(
        `UPDATE trip_budget_items SET category = 'Individual preferences', cost_scope = 'individual'
         WHERE trip_id = $1 AND item_id IN ('unexpected','mall-shopping','small-purchases')`,
        [defaults.tripId]
      );
      await client.query('INSERT INTO trip_budget_seed_state (seed_key) VALUES ($1)', [scopeKey]);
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
