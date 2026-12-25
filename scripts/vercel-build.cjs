const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

const root = join(__dirname, '..');

if (process.env.VERCEL_ENV === 'preview') {
  const migration = spawnSync(
    process.execPath,
    [join(__dirname, 'apply-preview-schema.cjs'), '--preview'],
    { cwd: root, env: process.env, stdio: 'inherit' }
  );

  if (migration.error) {
    process.stderr.write('Preview schema migration could not start.\n');
    process.exit(1);
  }
  if (migration.status !== 0) process.exit(migration.status || 1);

  const seed = spawnSync(
    process.execPath,
    [join(__dirname, 'seed-trip-budget.cjs'), '--preview'],
    { cwd: root, env: process.env, stdio: 'inherit' }
  );
  if (seed.error) {
    process.stderr.write('Preview trip budget initialization could not start.\n');
    process.exit(1);
  }
  if (seed.status !== 0) process.exit(seed.status || 1);
}

if (process.env.VERCEL_ENV === 'production') {
  const migration = spawnSync(
    process.execPath,
    [join(__dirname, 'apply-production-schema.cjs'), '--production'],
    { cwd: root, env: process.env, stdio: 'inherit' }
  );

  if (migration.error) {
    process.stderr.write('Production schema migration could not start.\n');
    process.exit(1);
  }
  if (migration.status !== 0) process.exit(migration.status || 1);

  const seed = spawnSync(
    process.execPath,
    [join(__dirname, 'seed-trip-budget.cjs'), '--production'],
    { cwd: root, env: process.env, stdio: 'inherit' }
  );
  if (seed.error) {
    process.stderr.write('Production trip budget initialization could not start.\n');
    process.exit(1);
  }
  if (seed.status !== 0) process.exit(seed.status || 1);
}

require('./build.cjs');
