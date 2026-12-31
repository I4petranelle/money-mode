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
