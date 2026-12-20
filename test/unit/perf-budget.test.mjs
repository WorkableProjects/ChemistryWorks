// Route-level budgets (issue #114 / #110 §5.5): the first-load module graph, the service worker's eager precache, and route
// isolation (public pages load no app modules; the app's first load does not pull in the test-taking views).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, readdirSync } from 'node:fs';
import { staticGraph } from '../../scripts/stamp-version.mjs';
import { buildSite } from '../../scripts/build-site.mjs';

const budget = JSON.parse(readFileSync(new URL('../../perf-budget.json', import.meta.url), 'utf8'));
const size = (files) => files.reduce((t, f) => { try { return t + statSync(f).size; } catch { return t; } }, 0);
const over = (name, value, limit) => `${name}: ${value} is over the budget of ${limit} by ${value - limit} (perf-budget.json)`;

test('first-load module graph stays within budget', () => {
  const g = staticGraph('js/app.js');
  const bytes = size(g);
  assert.ok(bytes <= budget.entryGraphBytes, over('entry graph bytes', bytes, budget.entryGraphBytes));
  assert.ok(g.length <= budget.entryGraphModules, over('entry graph modules', g.length, budget.entryGraphModules));
});

test('the test-taking views are lazy (not in the first-load graph)', () => {
  const g = new Set(staticGraph('js/app.js'));
  for (const f of ['js/views/runner/index.js', 'js/views/results.js', 'js/views/feedback.js', 'js/views/submitted.js', 'js/views/admin.js', 'js/views/sis/index.js']) {
    assert.ok(!g.has(f), `${f} is statically imported by the app entry`);
  }
});

test('service worker eager precache (core) stays within budget and lazy files are still versioned shell files', () => {
  const src = readFileSync('sw-list.js', 'utf8');
  const { files, lazy } = JSON.parse(src.slice(src.indexOf('{'), src.lastIndexOf('}') + 1));
  const bytes = size(files);
  assert.ok(bytes <= budget.swCoreBytes, over('sw core bytes', bytes, budget.swCoreBytes));
  assert.ok(Array.isArray(lazy) && lazy.length > 0, 'lazy list missing');
  for (const f of [...files, ...lazy]) assert.doesNotThrow(() => statSync(f), `${f} listed in sw-list.js but missing`);
  for (const f of staticGraph('js/app.js')) assert.ok(files.includes(f), `${f} (first load) must be in the core`);
});

test('public pages load only the site script and stylesheet, never app modules', () => {
  for (const dir of ['site', 'site/login', 'site/services', 'site/staff']) {
    const html = readFileSync(`${dir}/index.html`, 'utf8');
    const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]).filter((s) => !/^https?:/.test(s));
    assert.ok(scripts.length <= budget.publicPageLocalScripts, `${dir}: ${scripts.join(', ')}`);
    assert.ok(!/(src|href)="[^"]*(js\/app\.js|css\/base\.css|css\/gradebook\.css|js\/views\/)/.test(html), `${dir} loads app assets`);
  }
});

test('committed site/ pages match site/_src (run npm run build:site)', async () => {
  const before = Object.fromEntries(['site/index.html', 'site/login/index.html', 'site/services/index.html', 'site/staff/index.html'].map((f) => [f, readFileSync(f, 'utf8')]));
  const written = await buildSite();
  for (const f of written) assert.equal(readFileSync(f, 'utf8'), before[f], `${f} is stale. Run: npm run build:site`);
  assert.deepEqual(readdirSync('site/_src/pages').filter((f) => f.endsWith('.html')).length, written.length);
});
