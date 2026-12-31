const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('shared API route dispatches budgets and goals to their existing handlers', async () => {
  const filename = path.join(__dirname, '..', 'api', '[resource].js');
  const runtime = {};
  const calls = [];
  const dependencies = {
    '../server/http-budgets.cjs': { createBudgetHandler: value => (req, res) => { calls.push(['budgets', value]); return res.status(201).json({}); } },
    '../server/http-goals.cjs': { createGoalHandler: value => (req, res) => { calls.push(['goals', value]); return res.status(201).json({}); } },
    '../server/runtime.cjs': { getRuntime: () => runtime }
  };
  const module = { exports: {} };
  vm.runInNewContext(readFileSync(filename, 'utf8'), { module, require: name => dependencies[name] }, { filename });
  const response = () => ({ status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });
  for (const resource of ['budgets', 'goals']) {
    const res = response();
    await module.exports({ query: { resource } }, res);
    assert.equal(res.statusCode, 201);
  }
  assert.deepEqual(calls, [['budgets', runtime], ['goals', runtime]]);
  const missing = response();
  await module.exports({ query: { resource: 'unknown' } }, missing);
  assert.equal(missing.statusCode, 404);
});
