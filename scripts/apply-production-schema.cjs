const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Pool } = require('pg');

async function main() {
  if (process.argv[2] !== '--production' || process.env.VERCEL_ENV !== 'production') {
    throw Object.assign(new Error('Explicit Production deployment confirmation required'), { code: 'PRODUCTION_CONFIRMATION_REQUIRED' });
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw Object.assign(new Error('Production database is missing'), { code: 'MISSING_PRODUCTION_DATABASE' });
  const pool = new Pool({ connectionString, max: 1 });
  try {
    const schema = readFileSync(join(__dirname, '..', 'server', 'schema.sql'), 'utf8');
    await pool.query(schema);
    process.stdout.write('Production database schema applied.\n');
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  const code = typeof error.code === 'string' && /^[A-Z0-9_]{3,32}$/.test(error.code) ? error.code : 'MIGRATION_ERROR';
  process.stderr.write(`Production schema migration failed (${code}). No database credentials were printed.\n`);
  process.exitCode = 1;
});
