const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('preview build skips database migrations and seeds', () => {
  const filename = path.join(__dirname, '..', 'scripts', 'vercel-build.cjs');
  let built = false;
  const mockedRequire = name => {
    if (name === 'node:child_process') return { spawnSync: () => { throw new Error('Preview must not run database commands'); } };
    if (name === 'node:path') return path;
    if (name === './build.cjs') { built = true; return {}; }
    throw new Error('Unexpected dependency: ' + name);
  };
  vm.runInNewContext(readFileSync(filename, 'utf8'), {
    require: mockedRequire,
    __dirname: path.dirname(filename),
    process: { env: { VERCEL_ENV: 'preview' } }
  }, { filename });
  assert.equal(built, true);
});

test('preview migration runs only when explicitly requested and stops the build on failure', () => {
  const filename = path.join(__dirname, '..', 'scripts', 'vercel-build.cjs');
  for (const status of [0, 1]) {
    const calls = [];
    let built = false;
    const mockedRequire = name => {
      if (name === 'node:child_process') return { spawnSync: (...args) => { calls.push(args); return { status }; } };
      if (name === 'node:path') return path;
      if (name === './build.cjs') { built = true; return {}; }
      throw new Error('Unexpected dependency: ' + name);
    };
    const run = () => vm.runInNewContext(readFileSync(filename, 'utf8'), {
      require: mockedRequire,
      __dirname: path.dirname(filename),
      process: { execPath: 'node', env: { VERCEL_ENV: 'preview', MONEY_MODE_APPLY_PREVIEW_SCHEMA: '1' }, exit: code => { throw new Error('exit ' + code); } }
    }, { filename });
    if (status) assert.throws(run, /exit 1/);
    else run();
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1][0], path.join(__dirname, '..', 'scripts', 'apply-preview-schema.cjs'));
    assert.equal(calls[0][1][1], '--preview');
    assert.equal(built, status === 0);
  }
});

test('production builds stop on migration or initialization failure', () => {
  const filename = path.join(__dirname, '..', 'scripts', 'vercel-build.cjs');
  for (const [statuses, expectedCalls, succeeds] of [[[1], 1, false], [[0, 1], 2, false], [[0, 0], 2, true]]) {
    const calls = [];
    let built = false;
    const mockedRequire = name => {
      if (name === 'node:child_process') return { spawnSync: (...args) => { calls.push(args); return { status: statuses[calls.length - 1] }; } };
      if (name === 'node:path') return path;
      if (name === './build.cjs') { built = true; return {}; }
      throw new Error('Unexpected dependency: ' + name);
    };
    const run = () => vm.runInNewContext(readFileSync(filename, 'utf8'), {
      require: mockedRequire,
      __dirname: path.dirname(filename),
      process: { execPath: 'node', env: { VERCEL_ENV: 'production' }, exit: code => { throw new Error('exit ' + code); } }
    }, { filename });
    if (succeeds) run();
    else assert.throws(run, /exit 1/);
    assert.equal(calls.length, expectedCalls);
    assert.equal(calls[0][1][0], path.join(__dirname, '..', 'scripts', 'apply-production-schema.cjs'));
    if (expectedCalls === 2) assert.equal(calls[1][1][0], path.join(__dirname, '..', 'scripts', 'seed-trip-budget.cjs'));
    assert.equal(built, succeeds);
  }
});
