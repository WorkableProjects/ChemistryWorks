// Speed: "show the last copy, then refresh". A small per-tab cache of backend replies so a view can paint the data it
// showed a moment ago at once while the fresh request is out. sessionStorage only: it disappears when the tab closes,
// and signOut() clears it, so nothing is left behind on a shared computer. Keys are per user.
const PREFIX = 'cw:swr:';

/** The cached value for `key` if it is younger than `maxAgeMs`, else null. */
export function readCache(key, maxAgeMs = 30 * 60e3) {
  try {
    const raw = sessionStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const { at, value } = JSON.parse(raw);
    return Date.now() - at < maxAgeMs ? value : null;
  } catch { return null; }
}

/** Keep `value` for `key`. Quota or privacy-mode errors are ignored: the cache is only a speed-up. */
export function writeCache(key, value) {
  try { sessionStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), value })); } catch { /* ignore */ }
}

/** Drop every cached reply (sign-out). */
export function clearCache() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(PREFIX)) sessionStorage.removeItem(k);
    }
  } catch { /* ignore */ }
}
