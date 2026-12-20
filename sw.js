// ChemistryWorks service worker: the app shell works offline, tests and the changelog stay fresh when online.
//  - Shell (sw-list.js): cached in the background, in a cache named for SITE_VERSION, and served cache-first, so one version's files
//    never mix with another's. A new version takes over at once (skipWaiting) and reloads every open tab, so no
//    browser can stay on an old release, whatever page code that old release left behind.
//  - Page loads (index.html, Scheduler/) are network-first: online visitors always get the deployed HTML.
//  - Everything else on this site (tests, catalog, changelog, config): network-first with a cache fallback.
//  - Fonts and KaTeX from their CDNs: cached after first use.
//  - Apps Script and Google requests are never touched.
// Every URL is relative to the worker's scope, because Pages serves the site under /ChemistryWorks/.
// Stamped by scripts/build-sw-list.mjs. sw.js changes on every release, so every browser sees the update, and the
// versioned import URL can never come from a stale HTTP cache (older registrations allowed that for imports).
const SW_VERSION = '10.3.1';
importScripts(`sw-list.js?v=${SW_VERSION}`);

const { version, files, lazy = [] } = self.CW_SW;
const SHELL_CACHE = `cw-shell-${version}`;
const DATA_CACHE = 'cw-data';
const EXTERNAL_CACHE = 'cw-external';
const EXTERNAL_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com'];

const scope = new URL(self.registration.scope);
const shellUrls = files.map((f) => new URL(f, scope).href);
// `files` are warmed in the background; `lazy` files are versioned shell files cached on first use (issue #114).
const shellSet = new Set([...shellUrls, ...lazy.map((f) => new URL(f, scope).href)]);
const indexUrl = new URL('index.html', scope).href;
const schedulerUrl = new URL('Scheduler/index.html', scope).href;

// Install is one or two requests, so a new version takes over within a second in every browser. (Precaching ~380
// files first took 15+ seconds on Pages; a refresh or a closed tab in that window left the old version in control.)
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const res = await fetch(new Request(indexUrl, { cache: 'no-store' }));
    if (!res.ok) throw new Error(`index.html ${res.status}`);
    await cache.put(indexUrl, res);
    // Take over without waiting: older page code (6.x) only released a waiting worker after a click.
    await self.skipWaiting();
  })());
});

/** True when a newer worker is installing or waiting: stop background work so it can take over at once. */
const superseded = () => !!(self.registration.installing || self.registration.waiting);

/** Fill the shell cache in the background, so the app works offline once this has finished. It stops as soon as a
 *  newer version appears (browsers hold a new worker until the old one's tasks end). Each page load resumes it. */
async function warmShell() {
  const cache = await caches.open(SHELL_CACHE);
  for (let i = 0; i < shellUrls.length; i += 20) {
    if (superseded()) return;
    await Promise.all(shellUrls.slice(i, i + 20).map(async (u) => {
      try {
        if (await cache.match(u)) return;
        const res = await fetch(new Request(u, { cache: 'no-cache' }));
        if (res.ok) await cache.put(u, res);
      } catch { /* offline or missing: fetched on demand later */ }
    }));
  }
}

/** Cache the shell files (core or lazy) of this version that the page reports it already loaded. */
async function keepUsed(urls) {
  const cache = await caches.open(SHELL_CACHE);
  const want = [...new Set(urls.map((u) => {
    try {
      const url = new URL(u);
      const stamp = url.searchParams.get('v');
      if (url.origin !== scope.origin || url.searchParams.has('check') || (stamp && stamp !== version)) return '';
      return shellSet.has(url.origin + url.pathname) ? url.origin + url.pathname : '';
    } catch { return ''; }
  }).filter(Boolean))];
  for (let i = 0; i < want.length; i += 20) {
    if (superseded()) return;
    await Promise.all(want.slice(i, i + 20).map(async (u) => {
      try {
        if (await cache.match(u)) return;
        const res = await fetch(new Request(u, { cache: 'no-cache' }));
        if (res.ok) await cache.put(u, res);
      } catch { /* offline: fetched on demand later */ }
    }));
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Remove older app-code caches. Cached tests (cw-data) and saved answers (localStorage) are kept.
    let replacedOlder = false;
    for (const name of await caches.keys()) {
      if (name.startsWith('cw-shell-') && name !== SHELL_CACHE) { await caches.delete(name); replacedOlder = true; }
    }
    await self.clients.claim();
    // An update: reload every open tab, on every page of the site, onto this version. Answers in progress are
    // autosaved and restored. navigate() reloads pages from any release; newer pages also listen for CW_RELOAD.
    if (replacedOlder) {
      for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
        client.postMessage({ type: 'CW_RELOAD', version });
        if (client.navigate) client.navigate(client.url).catch(() => {});
      }
    }
    warmShell(); // not awaited: activation must never wait on ~380 downloads (a newer worker queues behind it)
  })());
});

// SKIP_WAITING: kept for pages from older releases that still post it.
// CW_WARM: every page load asks for missing shell files, so offline use completes even if a background fill was cut off.
self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') self.skipWaiting();
  if (type === 'CW_WARM') {
    // `used`: files the page already loaded, possibly before this worker controlled it (the first visit). Keep the
    // versioned shell files among them, so a file loaded only then (a lazy view, its imports) still works offline.
    const used = Array.isArray(event.data.used) ? event.data.used : [];
    event.waitUntil(Promise.all([warmShell(), keepUsed(used)]).then(() => event.source && event.source.postMessage({ type: 'CW_WARMED', version })));
  }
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

// Shell files: this version's cache, else the network (and keep a copy).
async function shellFile(bare, request) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(bare);
  if (hit) return hit;
  // no-cache: revalidate with the server, so a file of an older release in the browser's HTTP cache (Pages sends
  // max-age=600) can never be mixed into this version.
  const res = await fetch(bare, { cache: 'no-cache', credentials: 'same-origin' });
  if (res && res.ok) cache.put(bare, res.clone());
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
    event.respondWith(shellFile(bare, request));
    return;
  }

  if (url.pathname.startsWith(scope.pathname)) event.respondWith(networkFirst(request));
});
