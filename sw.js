// ChemistryWorks service worker: the app shell works offline, tests and the changelog stay fresh when online.
//  - Shell (sw-list.js): precached in a cache named for SITE_VERSION and served cache-first, so one version's files
//    never mix with another's. A new version takes over at once (skipWaiting) and reloads every open tab, so no
//    browser can stay on an old release, whatever page code that old release left behind.
//  - Page loads (index.html, Scheduler/) are network-first: online visitors always get the deployed HTML.
//  - Everything else on this site (tests, catalog, changelog, config): network-first with a cache fallback.
//  - Fonts and KaTeX from their CDNs: cached after first use.
//  - Apps Script and Google requests are never touched.
// Every URL is relative to the worker's scope, because Pages serves the site under /ChemistryWorks/.
// Stamped by scripts/build-sw-list.mjs. sw.js changes on every release, so every browser sees the update, and the
// versioned import URL can never come from a stale HTTP cache (older registrations allowed that for imports).
const SW_VERSION = '7.4.1';
importScripts(`sw-list.js?v=${SW_VERSION}`);

const { version, files } = self.CW_SW;
const SHELL_CACHE = `cw-shell-${version}`;
const DATA_CACHE = 'cw-data';
const EXTERNAL_CACHE = 'cw-external';
const EXTERNAL_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com'];

const scope = new URL(self.registration.scope);
const shellUrls = files.map((f) => new URL(f, scope).href);
const shellSet = new Set(shellUrls);
const indexUrl = new URL('index.html', scope).href;
const schedulerUrl = new URL('Scheduler/index.html', scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // Each file on its own, past the HTTP cache: one missing file must never block an update (a 404 on
    // Scheduler/index.html kept every browser on 6.3.0). Only the main page is required.
    await Promise.all(shellUrls.map(async (u) => {
      try {
        const res = await fetch(new Request(u, { cache: 'no-cache' }));
        if (res.ok) await cache.put(u, res);
        else if (u === indexUrl) throw new Error(`index.html ${res.status}`);
      } catch (err) {
        if (u === indexUrl) throw err;
      }
    }));
    // Take over without waiting: older page code (6.x) only released a waiting worker after a click.
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    let replacedOlder = false;
    for (const name of await caches.keys()) {
      if (name.startsWith('cw-shell-') && name !== SHELL_CACHE) { await caches.delete(name); replacedOlder = true; }
    }
    await self.clients.claim();
    // An update: reload every open tab onto this version (answers in progress are autosaved and restored).
    // A first install needs no reload: the page already came from the network.
    if (replacedOlder) {
      for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
        client.navigate(client.url).catch(() => {});
      }
    }
  })());
});

// Kept for pages from older releases that still post it.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

async function networkFirst(request) {
  const cache = await caches.open(DATA_CACHE);
  try {
    const res = await fetch(request);
    if (res && res.ok) cache.put(request, res.clone());
    return res;
  } catch (err) {
    const hit = (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }));
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirstExternal(request) {
  const cache = await caches.open(EXTERNAL_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone());
  return res;
}

// Page loads: the network first (past the HTTP cache), so every load gets the deployed HTML; the cached shell only offline.
async function pageLoad(request, cachedUrl) {
  try {
    const res = await fetch(request, { cache: 'no-store' });
    if (res && res.ok) return res;
    throw new Error(`HTTP ${res && res.status}`);
  } catch (err) {
    const hit = await caches.open(SHELL_CACHE).then((c) => c.match(cachedUrl));
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin !== scope.origin) {
    if (EXTERNAL_HOSTS.includes(url.hostname)) event.respondWith(cacheFirstExternal(request));
    return; // Apps Script, Google sign-in and everything else go straight to the network
  }

  // Page loads (/, /?code=ABC, /index.html) get the cached shell of this version.
  const atRoot = url.pathname === scope.pathname || url.pathname === `${scope.pathname}index.html`;
  // The Chem Scheduler direct link (/Scheduler/) has its own cached shell.
  if (request.mode === 'navigate' && (url.pathname === `${scope.pathname}Scheduler/` || url.pathname === `${scope.pathname}Scheduler/index.html`)) {
    event.respondWith(pageLoad(request, schedulerUrl));
    return;
  }
  if (request.mode === 'navigate' && atRoot) {
    event.respondWith(pageLoad(request, indexUrl));
    return;
  }

  const bare = url.origin + url.pathname;
  // A file stamped for another release (?v=8.0.0 while this worker is 7.3.0) is not in this cache: fetch it.
  const stamp = url.searchParams.get('v');
  // ?check=... is the page asking what is deployed (js/lib/sw-register.js): always the network.
  if (url.searchParams.has('check')) return;
  if (shellSet.has(bare) && (!stamp || stamp === version)) {
    // A stamped URL (?v=...) finds the same file: the cache is already per version.
    event.respondWith((async () => (await caches.open(SHELL_CACHE).then((c) => c.match(bare))) || fetch(request))());
    return;
  }

  if (url.pathname.startsWith(scope.pathname)) event.respondWith(networkFirst(request));
});
