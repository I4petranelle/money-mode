const assert = require('node:assert/strict');
const { copyFileSync, cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('build publishes distinct metadata and valid social images without indexing shared pages', async () => {
  const root = path.join(__dirname, '..');
  const temp = mkdtempSync(path.join(os.tmpdir(), 'inbalance-build-test-'));
  try {
    mkdirSync(path.join(temp, 'scripts'));
    mkdirSync(path.join(temp, 'public'));
    cpSync(path.join(root, 'assets'), path.join(temp, 'assets'), { recursive: true });
    for (const file of ['build.cjs', 'social-images.cjs']) copyFileSync(path.join(root, 'scripts', file), path.join(temp, 'scripts', file));
    for (const file of ['money-mode.html', 'admin.html', 'trip-budget.html']) copyFileSync(path.join(root, file), path.join(temp, file));
    for (const file of ['index.html', 'terms.html', '404.html', 'sitemap.xml', 'robots.txt']) copyFileSync(path.join(root, 'public', file), path.join(temp, 'public', file));
    const result = spawnSync(process.execPath, [path.join(temp, 'scripts', 'build.cjs')], {
      env: { ...process.env, VERCEL_ENV: 'preview', NODE_PATH: path.join(root, 'node_modules') },
      encoding: 'utf8'
    });
    assert.equal(result.status, 0, result.stderr);
    const pages = [
      ['index.html', '/', 'home'],
      ['money-mode.html', '/app', 'app'],
      ['privacy.html', '/privacy', 'privacy'],
      ['terms.html', '/terms', 'terms'],
      ['trip-budget.html', '/trip-budget', 'trip'],
      ['admin.html', '/admin', 'admin']
    ];
    const titles = new Set(), descriptions = new Set(), images = new Set();
    const { loadImage } = require('@napi-rs/canvas');
    for (const [file, route, image] of pages) {
      const html = readFileSync(path.join(temp, 'public', file), 'utf8');
      const title = html.match(/<title>([^<]+)<\/title>/)[1];
      const description = html.match(/<meta name="description" content="([^"]+)">/)[1];
      titles.add(title);
      descriptions.add(description);
      assert.match(html, new RegExp(`<link rel="canonical" href="https://money-mode-five\\.vercel\\.app${route}">`));
      assert.ok(html.includes(`content="https://money-mode-five.vercel.app/social-${image}.png"`));
      assert.match(html, /rel="icon"/);
      const bytes = readFileSync(path.join(temp, 'public', `social-${image}.png`));
      const decoded = await loadImage(bytes);
      assert.equal(decoded.width, 1200);
      assert.equal(decoded.height, 630);
      images.add(bytes.toString('base64'));
      if (route === '/admin' || route === '/trip-budget') assert.match(html, /name="robots" content="noindex/);
    }
    assert.equal(titles.size, pages.length);
    assert.equal(descriptions.size, pages.length);
    assert.equal(images.size, pages.length);
    const sitemap = readFileSync(path.join(temp, 'public', 'sitemap.xml'), 'utf8');
    assert.match(sitemap, /\/privacy<\/loc>/);
    assert.doesNotMatch(sitemap, /\/admin|\/trip-budget/);
    assert.match(readFileSync(path.join(temp, 'public', '404.html'), 'utf8'), /We couldn't find that page/);
    const config = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8'));
    assert.equal(config.rewrites.find(rewrite => rewrite.source === '/privacy').destination, '/privacy.html');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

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
