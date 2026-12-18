// Student identity via Google Identity Services, with a demo fallback for local use.
// The signed-in user is kept in sessionStorage so a refresh mid-test does not sign the student out.
//
// User shape: { name: string, email: string, picture: string|null, provider: 'google'|'demo', idToken?: string, idTokenExp?: number }
// v3: the Google ID token is kept (sessionStorage) so the backend can verify the student's email.
// v10.2: Workable Launcher sign-in (issue #129). A user signed in with a one-time code carries a device token
// ("cwl_...") as idToken, with provider 'google' and launcher: true, so every Google-only path works unchanged. It is
// kept in localStorage, so the Launcher stays signed in between launches.

import { clearCache } from './swr-cache.js';
import { load, save, remove } from './storage.js';

const KEY = 'user';
const LAUNCHER_KEY = 'launcherUser';
let currentUser = load(KEY, null, 'session') || load(LAUNCHER_KEY, null, 'local');
const listeners = new Set();

export function getUser() {
  return currentUser;
}

/**
 * The current Google ID token when it has more than 60 s left, else null. When it is missing or about to
 * expire, asks Google Identity Services (auto_select) to re-issue one silently; the new token arrives via the
 * sign-in callback and replaces the stored user without a visible sign-out.
 */
export function getIdToken(nowMs = Date.now()) {
  const u = currentUser;
  if (!u || u.provider !== 'google') return null;
  if (u.launcher) return u.idToken || null; // device tokens do not expire on a clock; the backend decides
  if (u.idToken && Number(u.idTokenExp) * 1000 - nowMs > 60000) return u.idToken;
  try { if (typeof window !== 'undefined') window.google?.accounts?.id?.prompt(); } catch { /* ignore */ }
  return null;
}

/** Like getIdToken(), but waits up to `timeoutMs` for a silent refresh. */
export async function getFreshIdToken(timeoutMs = 4000) {
  const t = getIdToken();
  if (t) return t;
  if (!currentUser || currentUser.provider !== 'google') return null;
  return new Promise((resolve) => {
    const off = onAuthChange((u) => {
      if (u?.idToken && Number(u.idTokenExp) * 1000 - Date.now() > 60000) { off(); clearTimeout(timer); resolve(u.idToken); }
    });
    const timer = setTimeout(() => { off(); resolve(null); }, timeoutMs);
  });
}

export function onAuthChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setUser(user) {
  currentUser = user;
  remove(KEY, 'session');
  remove(LAUNCHER_KEY, 'local');
  if (user) save(user.launcher ? LAUNCHER_KEY : KEY, user, user.launcher ? 'local' : 'session');
  listeners.forEach((fn) => fn(user));
}

/**
 * Sign in with a Workable Launcher device token (from launcherRedeem). `user` is { email, name, picture }.
 * Also reachable from the Launcher app as window.ChemistryWorks.launcherSignIn({ token, user }).
 */
export function signInWithLauncherToken({ token, user } = {}) {
  if (!/^cwl_[A-Za-z0-9]{32,64}$/.test(String(token || '')) || !user || !user.email) throw new Error('Invalid Launcher sign-in.');
  setUser({ name: user.name || user.email, email: String(user.email).toLowerCase(), picture: user.picture || null, provider: 'google', launcher: true,
    idToken: token, idTokenExp: Math.floor(Date.now() / 1000) + 90 * 86400 });
  return currentUser;
}

export function signOut() {
  if (currentUser?.launcher) {
    // Best effort: sign this device out on the backend too, so the stored token stops working.
    const token = currentUser.idToken;
    import('./launcher.js').then((m) => m.signOutDevice({ idToken: token })).catch(() => {});
  } else if (currentUser?.provider === 'google' && window.google?.accounts?.id) {
    try { window.google.accounts.id.disableAutoSelect(); } catch { /* ignore */ }
  }
  setUser(null);
  clearCache();
}

/** Decode the payload of a Google ID token (JWT). The token is not verified client-side. */
function decodeJwt(token) {
  const part = String(token).split('.')[1];
  if (!part) throw new Error('Malformed credential');
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
  const json = decodeURIComponent(
    atob(b64).split('').map((c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''),
  );
  return JSON.parse(json);
}

function emailAllowed(email, domains = []) {
  if (!domains || !domains.length) return true;
  const d = String(email).split('@')[1]?.toLowerCase();
  return domains.some((x) => String(x).toLowerCase() === d);
}

export function googleConfigured(config) {
  return Boolean(config.GOOGLE_CLIENT_ID);
}

export function demoAllowed(config) {
  return !googleConfigured(config) && config.ALLOW_DEMO_SIGNIN !== false;
}

/** Wait for the GIS script (loaded async in index.html). Resolves false after `timeoutMs`. */
function waitForGis(timeoutMs = 8000) {
  return new Promise((resolve) => {
    const start = Date.now();
    (function poll() {
      if (window.google?.accounts?.id) return resolve(true);
      if (Date.now() - start > timeoutMs) return resolve(false);
      setTimeout(poll, 100);
    })();
  });
}

/**
 * Render the official "Sign in with Google" button into `container`.
 * Calls onError(message) for domain rejections or SDK load failures.
 */
export async function renderGoogleButton(container, config, { onError } = {}) {
  const ok = await waitForGis();
  if (!ok) {
    onError?.('Google Sign-In could not load. Check your connection or ad blocker and refresh.');
    return false;
  }
  window.google.accounts.id.initialize({
    client_id: config.GOOGLE_CLIENT_ID,
    auto_select: true,
    cancel_on_tap_outside: true,
    callback: (response) => {
      try {
        const p = decodeJwt(response.credential);
        if (!emailAllowed(p.email, config.ALLOWED_EMAIL_DOMAINS)) {
          onError?.(`Please sign in with your school account (${config.ALLOWED_EMAIL_DOMAINS.join(', ')}).`);
          return;
        }
        setUser({ name: p.name || p.email, email: p.email, picture: p.picture || null, provider: 'google', idToken: response.credential, idTokenExp: Number(p.exp) || 0 });
      } catch (err) {
        onError?.('Sign-in failed: ' + err.message);
      }
    },
  });
  window.google.accounts.id.renderButton(container, { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'signin_with', width: 280 });
  return true;
}

/** Demo sign-in (no Google client configured). Validates a plausible email. */
export function demoSignIn(name, email) {
  const n = String(name || '').trim();
  const e = String(email || '').trim().toLowerCase();
  if (!n) throw new Error('Enter your full name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('Enter a valid email address.');
  setUser({ name: n, email: e, picture: null, provider: 'demo' });
  return currentUser;
}
