// PWA files: the precache list is generated, the manifest points at real files, every URL is relative, and the
// page policy lets the worker and manifest load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { buildSwList } from '../../scripts/build-sw-list.mjs';
import { canRegister, usedFiles } from '../../js/lib/sw-register.js';
import { SITE_VERSION } from '../../js/version.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('sw-list.js is up to date (run npm run build:sw-list)', async () => {
  assert.equal(read('sw-list.js'), await buildSwList());
});

test('sw.js carries the site version and imports the versioned list (run npm run build:sw-list)', async () => {
  const { stampSw } = await import('../../scripts/build-sw-list.mjs');
  const sw = read('sw.js');
  assert.equal(sw, stampSw(sw));
  assert.ok(sw.includes(`const SW_VERSION = '${SITE_VERSION}';`));
  assert.match(sw, /importScripts\(`sw-list\.js\?v=\$\{SW_VERSION\}`\)/);
});

test('the precache list carries the site version and only existing, relative files', async () => {
  const list = read('sw-list.js');
  assert.ok(list.includes(`"version": "${SITE_VERSION}"`));
  const { files } = JSON.parse(list.slice(list.indexOf('{'), list.lastIndexOf('}') + 1));
  assert.ok(files.includes('index.html') && files.includes('css/base.css') && files.includes('js/app.js'));
  for (const f of files) {
    assert.ok(!f.startsWith('/') && !/^https?:/.test(f), `${f} is relative`);
    assert.ok(existsSync(new URL(`../../${f}`, import.meta.url)), `${f} exists`);
  }
  assert.ok(!files.some((f) => f.startsWith('data/') || f.startsWith('changelog/')), 'tests and changelog are network-first');
});

test('sw.js names its cache after the version, skips Apps Script and Google, and has no absolute paths', () => {
  const sw = read('sw.js');
  assert.match(sw, /cw-shell-\$\{version\}/);
  assert.match(sw, /Apps Script, Google sign-in and everything else go straight to the network/);
  assert.ok(!/['"`]\/[A-Za-z]/.test(sw.replace(/\/\/.*$/gm, '')), 'no root-absolute URLs');
});

test('manifest has relative start_url and scope, and its icons exist', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  assert.ok(m.name && m.short_name && m.icons.length >= 2);
  for (const i of m.icons) assert.ok(existsSync(new URL(`../../${i.src}`, import.meta.url)), `${i.src} exists`);
  assert.ok(m.icons.some((i) => i.sizes === '512x512'));
});

test('index.html links the manifest, registers from a module and allows the worker in the CSP', () => {
  const html = read('index.html');
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest"/);
  assert.match(html, /<script type="module" src="js\/lib\/sw-register\.js\?v=/);
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  assert.match(csp, /worker-src 'self'/);
  assert.match(csp, /manifest-src 'self'/);
});

test('the Pages workflow publishes the worker, its list, the manifest and every precached file', async () => {
  const y = read('.github/workflows/pages.yml');
  assert.match(y, /node scripts\/build-pages\.mjs/);
  const assembler = read('scripts/build-pages.mjs');
  for (const f of ['sw.js', 'sw-list.js', 'manifest.webmanifest']) assert.match(assembler, new RegExp(f.replace('.', '\\.')));
  const { precacheFiles } = await import('../../scripts/build-sw-list.mjs');
  for (const f of await precacheFiles()) assert.ok(assembler.includes(f.split('/')[0]), `${f} is published by pages.yml`);
});

test('install fetches only index.html (fast takeover in every browser); the rest is cached in the background', () => {
  const sw = read('sw.js');
  assert.ok(!/cache\.addAll\(/.test(sw), 'no all-or-nothing addAll');
  const install = sw.slice(sw.indexOf("addEventListener('install'"), sw.indexOf('async function warmShell'));
  assert.ok(!install.includes('shellUrls'), 'install does not download the whole shell');
  assert.match(sw, /warmShell\(\); \/\/ not awaited/);
  assert.match(sw, /if \(superseded\(\)\) return;/, 'background fill yields to a newer version');
  assert.match(sw.slice(sw.indexOf('async function shellFile')), /cache: 'no-cache'/, 'on-demand shell files skip the stale HTTP cache');
});

test('canRegister needs https or localhost and service worker support', () => {
  const nav = { serviceWorker: {} };
  assert.equal(canRegister(nav, { protocol: 'https:', hostname: 'x.github.io' }), true);
  assert.equal(canRegister(nav, { protocol: 'http:', hostname: '127.0.0.1' }), true);
  assert.equal(canRegister(nav, { protocol: 'http:', hostname: 'example.org' }), false);
  assert.equal(canRegister({}, { protocol: 'https:', hostname: 'x.github.io' }), false);
});

test('Chem Scheduler direct link: Scheduler/index.html is generated from index.html and precached; manifest shortcut', async () => {
  const { schedulerHtml } = await import('../../scripts/stamp-version.mjs');
  assert.equal(read('Scheduler/index.html'), schedulerHtml(read('index.html')), 'run npm run stamp:version');
  assert.match(read('Scheduler/index.html'), /<base href="\.\.\/" \/>[\s\S]*<title>Chem Scheduler<\/title>[\s\S]*cs-favicon\.svg/);
  const { precacheFiles } = await import('../../scripts/build-sw-list.mjs');
  const files = await precacheFiles();
  assert.ok(files.includes('Scheduler/index.html') && files.includes('assets/brand/cs/cs-app-icon-512.png'));
  assert.equal(JSON.parse(read('manifest.webmanifest')).shortcuts[0].url, 'Scheduler/');
  assert.match(read('404.html'), /scheduler\\\/\?\$\/i/);
});

test('updates bypass the HTTP cache, take over at once and reload old tabs', async () => {
  const src = read('js/lib/sw-register.js');
  assert.match(src, /updateViaCache: 'none'/);
  const sw = read('sw.js');
  assert.match(sw, /skipWaiting\(\)/);
  assert.match(sw, /client\.navigate\(client\.url\)/);
  assert.match(sw, /cache: 'no-store'/, 'page loads are network-first');
  const { parseVersion } = await import('../../js/lib/sw-register.js');
  assert.equal(parseVersion(read('js/version.js')), SITE_VERSION);
  assert.equal(parseVersion('nothing'), null);
});

test('updates delete only old app-code caches, never cached tests or saved answers', () => {
  const reg = read('js/lib/sw-register.js');
  assert.match(reg, /if \(k\.startsWith\('cw-shell-'\)\) await caches\.delete\(k\)/);
  assert.ok(!/localStorage\.(clear|removeItem)/.test(reg));
  assert.ok(!/unregister\(/.test(reg), 'never unregisters (WebKit can drop caches with it)');
  assert.ok(!/caches\.delete\(DATA_CACHE\)/.test(read('sw.js')));
});

test('the version check also runs when a tab is shown again or restored from the back/forward cache', () => {
  const reg = read('js/lib/sw-register.js');
  assert.match(reg, /addEventListener\('pageshow'/);
  assert.match(reg, /visibilityState === 'visible'\) recheck\(\)/);
  assert.match(reg, /await refreshHttpCache\(\);/);
});

test('every script the HTML pages load is always cached, and files used before the worker took over are kept', async () => {
  const { files } = JSON.parse((await buildSwList()).replace(/^[\s\S]*?=\s*/, '').replace(/;\s*$/, ''));
  for (const html of ['index.html', 'Scheduler/index.html']) {
    for (const [, src] of read(html).matchAll(/<script[^>]*\ssrc="(?!https?:)([^"?]+)/g)) assert.ok(files.includes(src), `${html} loads ${src}: it must be in the core list`);
  }
  const perf = { getEntriesByType: () => [{ name: 'https://x.test/js/a.js?v=1' }, { name: 'https://x.test/js/a.js?v=1' }, { name: 'https://cdn.test/k.css' }] };
  assert.deepEqual(usedFiles(perf, 'https://x.test'), ['https://x.test/js/a.js?v=1'], 'same-origin files only, once each');
  assert.deepEqual(usedFiles({}, 'https://x.test'), [], 'no Resource Timing: nothing');
  const sw = read('sw.js');
  assert.match(sw, /keepUsed\(used\)/, 'the worker caches the files the page reports');
});
