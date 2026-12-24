const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Pool } = require('pg');

async function main() {
  if (process.argv[2] !== '--preview') throw Object.assign(new Error('Explicit Preview confirmation required'), { code: 'PREVIEW_CONFIRMATION_REQUIRED' });
  const connectionString = process.env.MONEY_MODE_DATABASE_URL;
  if (!connectionString) throw Object.assign(new Error('Preview database is missing'), { code: 'MISSING_PREVIEW_DATABASE' });
  const pool = new Pool({ connectionString, max: 1 });
  try {
    const schema = readFileSync(join(__dirname, '..', 'server', 'schema.sql'), 'utf8');
    await pool.query(schema);
    process.stdout.write('Preview database schema applied.\n');
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  const code = typeof error.code === 'string' && /^[A-Z0-9_]{3,32}$/.test(error.code) ? error.code : 'MIGRATION_ERROR';
  process.stderr.write(`Preview schema migration failed (${code}). No database credentials were printed.\n`);
  process.exitCode = 1;
});
