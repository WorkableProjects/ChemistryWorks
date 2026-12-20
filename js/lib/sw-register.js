// Registers the service worker (sw.js) and keeps every visitor on the newest release without a hard refresh.
//  - The worker script and its imports are always fetched past the HTTP cache (updateViaCache: 'none').
//  - The page checks for an update on every load, when the tab comes back into view, and every 30 minutes.
//  - A new worker takes over at once and reloads every open tab (sw.js). As a second net, every load also compares
//    its own SITE_VERSION with the deployed js/version.js; when they differ it deletes the old
//    app-code caches (never saved answers or cached tests) and reloads every open tab of the site (BroadcastChannel), once per version per tab.
import { SITE_VERSION } from '../version.js';

const RECHECK_MS = 30 * 60 * 1000;
const RELOAD_KEY = 'cw-version-reload';

/** True when a worker may be registered here (https, or localhost during development). */
export function canRegister(nav = globalThis.navigator, loc = globalThis.location) {
  return !!nav && 'serviceWorker' in nav && !!loc && (loc.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(loc.hostname));
}

/** The version string in a js/version.js source, or null. */
export function parseVersion(src) {
  const m = /SITE_VERSION\s*=\s*['"]([^'"]+)['"]/.exec(src || '');
  return m ? m[1] : null;
}

/** Same-origin files this page has loaded so far (Resource Timing; js/theme-boot.js raises the buffer). */
export function usedFiles(perf = globalThis.performance, origin = globalThis.location?.origin) {
  try { return [...new Set(perf.getEntriesByType('resource').map((e) => e.name).filter((n) => n.startsWith(`${origin}/`)))]; } catch { return []; }
}

const channel = typeof document !== 'undefined' && typeof BroadcastChannel === 'function' ? new BroadcastChannel('cw-version') : null;

/** Reload this tab once per deployed version (a guard so a broken deploy can never loop). Each tab refreshes the app
 *  files itself first: Chromium can reuse a tab's in-memory copy of an old file even after another tab refreshed it. */
async function reloadOnce(deployed, refreshed = false) {
  if (sessionStorage.getItem(RELOAD_KEY) === deployed) return;
  sessionStorage.setItem(RELOAD_KEY, deployed);
  if (!refreshed) await refreshHttpCache();
  location.reload();
}

/** Throw away the old app code: the app-shell caches (cw-shell-*), and ask the worker to update. The next load comes
 *  from the network. Nothing is unregistered, and saved answers, the submission outbox, settings
 *  (localStorage/sessionStorage) and cached tests (cw-data) are never touched. */
async function wipeSite() {
  try { for (const k of await caches.keys()) if (k.startsWith('cw-shell-')) await caches.delete(k); } catch { /* ignore */ }
  try { await (await navigator.serviceWorker?.getRegistration?.())?.update(); } catch { /* ignore */ }
}

/** Refresh the browser's own HTTP cache of the app files (Pages caches them for 10 minutes), so the reload below
 *  can't pick up old ones where no worker is running (private windows, blocked workers). Capped at 8 seconds. */
async function refreshHttpCache() {
  const work = (async () => {
    const list = await (await fetch(`sw-list.js?check=${Date.now()}`, { cache: 'no-store' })).text();
    const files = JSON.parse(list.slice(list.indexOf('{'), list.lastIndexOf('}') + 1)).files
      .filter((f) => /\.(js|css|html)$/.test(f));
    for (let i = 0; i < files.length; i += 24) {
      await Promise.all(files.slice(i, i + 24).map((f) => fetch(f, { cache: 'reload' }).catch(() => {})));
    }
  })().catch(() => {});
  await Promise.race([work, new Promise((r) => setTimeout(r, 8000))]);
}

/** Every load: if the deployed version differs from this page's, reset the whole site and reload every open tab. */
async function ensureLatest() {
  let deployed;
  try {
    const res = await fetch(`js/version.js?check=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    deployed = parseVersion(await res.text());
  } catch { return; } // offline: keep the cached version
  if (!deployed || deployed === SITE_VERSION) { sessionStorage.removeItem(RELOAD_KEY); return; }
  if (sessionStorage.getItem(RELOAD_KEY) === deployed) return; // already reset once for this version in this tab
  await wipeSite();
  await refreshHttpCache();
  channel?.postMessage({ type: 'CW_RELOAD', version: deployed });
  await reloadOnce(deployed, true);
  return true;
}

// Tabs left open, or restored from the back/forward cache without running any code: check again when shown
// (at most once a minute).
let lastCheck = Date.now();
function recheck() {
  if (Date.now() - lastCheck < 60 * 1000) return;
  lastCheck = Date.now();
  ensureLatest();
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') recheck(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) { lastCheck = 0; recheck(); } });
}

// Another tab found a newer version, or the new worker took over: reload this tab too.
channel?.addEventListener('message', (e) => { if (e.data?.type === 'CW_RELOAD') reloadOnce(e.data.version); });
if (typeof navigator !== 'undefined') {
  navigator.serviceWorker?.addEventListener?.('message', (e) => {
    if (e.data?.type === 'CW_RELOAD' && e.data.version !== SITE_VERSION) reloadOnce(e.data.version);
  });
}

async function registerServiceWorker() {
  if (await ensureLatest()) return; // reloading onto the deployed version
  let reg = null;
  if (canRegister()) {
    try {
      const hadController = !!navigator.serviceWorker.controller;
      reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController) reloadOnce(`controller-${Date.now()}`); // a new version took over; a first install is not
      });
      // Warm the cache, and tell the worker which files this page already loaded: on a first visit they came before
      // the worker controlled the page, so lazy files used then would otherwise be missing offline.
      const warm = () => navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: 'CW_WARM', used: usedFiles() })).catch(() => {});
      warm();
      if (!hadController) navigator.serviceWorker.addEventListener('controllerchange', warm, { once: true });
      const check = () => { reg.update().catch(() => {}); };
      check();
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      setInterval(check, RECHECK_MS);
    } catch { reg = null; } // blocked (private window, old browser): the site works as before, just not offline
  }
}

if (typeof document === 'undefined') { /* not in a browser */ }
else registerServiceWorker();
