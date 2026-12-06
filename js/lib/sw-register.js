// Registers the service worker (sw.js) and keeps every visitor on the newest release without a hard refresh.
//  - The worker script and its imports are always fetched past the HTTP cache (updateViaCache: 'none').
//  - The page checks for an update on load, when the tab comes back into view, and every 30 minutes.
//  - A new version is applied automatically (skip waiting + reload) unless a test is in progress
//    (body[data-view] is runner or game); then a Reload toast is offered and the update applies on the next safe moment.
import { toast } from '../ui.js';

const UPDATE_TOAST_MS = 10 * 60 * 1000;
const RECHECK_MS = 30 * 60 * 1000;

/** True when a worker may be registered here (https, or localhost during development). */
export function canRegister(nav = globalThis.navigator, loc = globalThis.location) {
  return !!nav && 'serviceWorker' in nav && !!loc && (loc.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(loc.hostname));
}

/** True when reloading now could cost a student work: a test is open. */
export function isBusy(doc = globalThis.document) {
  return !!doc?.body && ['runner', 'game'].includes(doc.body.dataset.view);
}

let reloading = false;
let toasted = false;

function activate(reg) {
  if (!reg.waiting) return false;
  reloading = true;
  reg.waiting.postMessage({ type: 'SKIP_WAITING' });
  return true;
}

function applyUpdate(reg) {
  if (!reg.waiting || !navigator.serviceWorker.controller) return;
  if (!isBusy()) { activate(reg); return; }
  if (toasted) return;
  toasted = true;
  toast('A new version is ready', {
    type: 'info',
    timeout: UPDATE_TOAST_MS,
    action: { label: 'Reload', onClick: () => { if (!activate(reg)) location.reload(); } },
  });
}

/** Register sw.js (relative to the page, so it works under /ChemistryWorks/). Resolves to the registration or null. */
async function registerServiceWorker() {
  if (!canRegister()) return null;
  try {
    const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) location.reload(); // the first worker claiming a fresh page is not an update
    });
    const check = () => { reg.update().catch(() => {}); };
    reg.addEventListener('updatefound', () => {
      const next = reg.installing;
      if (!next) return;
      next.addEventListener('statechange', () => { if (next.state === 'installed') applyUpdate(reg); });
    });
    applyUpdate(reg); // a version that installed during an earlier visit
    check();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (reg.waiting) applyUpdate(reg); else check();
    });
    // Leaving a test (view change) is a safe moment to apply a waiting update.
    new MutationObserver(() => { if (reg.waiting) applyUpdate(reg); })
      .observe(document.body, { attributes: true, attributeFilter: ['data-view'] });
    setInterval(check, RECHECK_MS);
    return reg;
  } catch {
    return null; // blocked (private window, old browser): the site works as before, just not offline
  }
}

if (typeof document === 'undefined') { /* not in a browser */ }
else if (document.readyState === 'complete') registerServiceWorker();
else window.addEventListener('load', () => { registerServiceWorker(); });
