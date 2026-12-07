// Registers the service worker (sw.js) and keeps every visitor on the newest release without a hard refresh.
//  - The worker script and its imports are always fetched past the HTTP cache (updateViaCache: 'none').
//  - The page checks for an update on every load, when the tab comes back into view, and every 30 minutes.
//  - A new worker takes over at once and reloads every open tab (sw.js). As a second net, every load also compares
//    its own SITE_VERSION with the deployed js/version.js and reloads once past all caches when they differ.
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

/** Every load: if the deployed version differs from this page's, update the worker and reload once. */
async function ensureLatest(reg) {
  let deployed;
  try {
    const res = await fetch(`js/version.js?check=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    deployed = parseVersion(await res.text());
  } catch { return; } // offline: keep the cached version
  if (!deployed || deployed === SITE_VERSION) { sessionStorage.removeItem(RELOAD_KEY); return; }
  if (sessionStorage.getItem(RELOAD_KEY) === deployed) return; // already tried once this tab: never loop
  sessionStorage.setItem(RELOAD_KEY, deployed);
  try { if (reg) await reg.update(); } catch { /* the reload below still fetches the page from the network */ }
  location.reload();
}

async function registerServiceWorker() {
  let reg = null;
  if (canRegister()) {
    try {
      const hadController = !!navigator.serviceWorker.controller;
      reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController) location.reload(); // a new version took over; a first install is not an update
      });
      const check = () => { reg.update().catch(() => {}); };
      check();
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      setInterval(check, RECHECK_MS);
    } catch { reg = null; } // blocked (private window, old browser): the site works as before, just not offline
  }
  await ensureLatest(reg);
}

if (typeof document === 'undefined') { /* not in a browser */ }
else registerServiceWorker();
