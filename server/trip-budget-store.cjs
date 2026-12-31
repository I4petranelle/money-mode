const TRIP_ID = 'florida-royal-caribbean-2027';

function mapSettings(row) {
  return {
    tripId: row.trip_id,
    tripName: row.trip_name,
    startDate: row.start_date,
    flightDate: row.flight_date,
    flightTime: row.flight_time,
    flightAirline: row.flight_airline,
    flightOrigin: row.flight_origin,
    flightDestination: row.flight_destination,
    cruiseName: row.cruise_name,
    cruiseStart: row.cruise_start,
    cruiseEnd: row.cruise_end,
    travelerCount: Number(row.traveler_count),
    exchangeRate: Number(row.exchange_rate),
    contingencyPercent: Number(row.contingency_percent)
  };
}

function mapItem(row) {
  return {
    id: row.item_id,
    category: row.category,
    name: row.item_name,
    date: row.date_label,
    amountCents: Number(row.amount_cents),
    basis: row.amount_basis,
    scope: row.cost_scope || 'shared',
    included: row.included,
    note: row.note
  };
}

function createTripBudgetStore(pool) {
  async function readTripBudget(queryable) {
    const settings = await queryable.query(`SELECT *,
      TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
      TO_CHAR(flight_date, 'YYYY-MM-DD') AS flight_date,
      TO_CHAR(cruise_start, 'YYYY-MM-DD') AS cruise_start,
      TO_CHAR(cruise_end, 'YYYY-MM-DD') AS cruise_end
      FROM trip_budget_settings WHERE trip_id = $1`, [TRIP_ID]);
    if (!settings.rows.length) throw new Error('Trip budget is not initialized');
    const items = await queryable.query('SELECT * FROM trip_budget_items WHERE trip_id = $1 ORDER BY sort_order, item_id', [TRIP_ID]);
    return { settings: mapSettings(settings.rows[0]), items: items.rows.map(mapItem) };
  }

  async function getTripBudget() {
    return readTripBudget(pool);
  }

  async function replaceTripBudget({ travelerCount, exchangeRate, contingencyPercent, items }) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query(
        `UPDATE trip_budget_settings
         SET traveler_count = $2, exchange_rate = $3, contingency_percent = $4, updated_at = NOW()
         WHERE trip_id = $1 RETURNING trip_id`,
        [TRIP_ID, travelerCount, exchangeRate, contingencyPercent]
      );
      if (updated.rowCount !== 1) throw new Error('Trip budget is not initialized');
      await client.query('DELETE FROM trip_budget_items WHERE trip_id = $1', [TRIP_ID]);
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        await client.query(
          `INSERT INTO trip_budget_items
            (item_id, trip_id, category, item_name, date_label, amount_cents, amount_basis, cost_scope, included, note, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [item.id, TRIP_ID, item.category, item.name, item.date, item.amountCents, item.basis, item.scope, item.included, item.note, index]
        );
      }
      const budget = await readTripBudget(client);
      await client.query('COMMIT');
      return budget;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function updateFlight({ date, time, airline, origin, destination }) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query(
        `UPDATE trip_budget_settings SET flight_date = $2, flight_time = $3, flight_airline = $4,
          flight_origin = $5, flight_destination = $6, updated_at = NOW()
         WHERE trip_id = $1 RETURNING trip_id`,
        [TRIP_ID, date, time, airline, origin, destination]
      );
      if (updated.rowCount !== 1) throw new Error('Trip budget is not initialized');
      const budget = await readTripBudget(client);
      await client.query('COMMIT');
      return budget;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function listTravelers() {
    const result = await pool.query('SELECT email, created_at FROM trip_budget_travelers ORDER BY email');
    return result.rows;
  }

  async function addTraveler(email) {
    const normalizedEmail = String(email).trim().toLowerCase();
    const result = await pool.query(
      'INSERT INTO trip_budget_travelers (email) VALUES ($1) ON CONFLICT (email) DO NOTHING RETURNING email, created_at',
      [normalizedEmail]
    );
    if (result.rows[0]) return result.rows[0];
    const existing = await pool.query('SELECT email, created_at FROM trip_budget_travelers WHERE email = $1', [normalizedEmail]);
    return existing.rows[0] || null;
  }

  async function removeTraveler(email) {
    const result = await pool.query('DELETE FROM trip_budget_travelers WHERE email = $1', [String(email).trim().toLowerCase()]);
    return result.rowCount > 0;
  }

  return { getTripBudget, replaceTripBudget, updateFlight, listTravelers, addTraveler, removeTraveler };
}

module.exports = { createTripBudgetStore, TRIP_ID };
