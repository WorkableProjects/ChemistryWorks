// Student home: the ChemSIS facts the home needs (grade, extra credit, today's tutoring), read cache-first.
// The full record (sisMyRecord) is fetched in the background; only this small summary is kept in sessionStorage
// (js/lib/swr-cache.js: per tab, cleared at sign-out), with the time it was fetched so a stale copy can say so.

import { publicCall } from '../../lib/api.js';
import { getIdToken } from '../../lib/auth.js';
import { readCache, writeCache } from '../../lib/swr-cache.js';
import { ecSummary } from '../../lib/today.js';
import { classModel, sessionsOf } from '../sis/student/model.js';

/** A cached summary older than this is shown with "May be out of date" until a refresh succeeds. */
export const STALE_MS = 15 * 60e3;
const key = (email) => `home:sis:${String(email || '').toLowerCase()}`;

/** The small summary of a sisMyRecord reply: grade per class, extra credit per class, upcoming booked sessions. */
export function summarize(record, now = Date.now()) {
  const classes = [];
  for (const c of (record && record.classes) || []) {
    if (!c || !c.class) continue;
    let g = { empty: true, display: '', letter: '' };
    try { const r = classModel(c).result; g = { empty: !!r.empty, display: r.display || '', letter: r.letter || '' }; } catch { /* no grade for this class */ }
    classes.push({ id: c.class.id, name: c.class.name || c.class.id, ...g, ec: ecSummary(c.ec) });
  }
  const sessions = sessionsOf(record || {}, now).upcoming.slice(0, 10).map((s) => ({ id: s.id, status: s.status, start: s.start, end: s.end, location: s.location, title: s.title || 'Tutoring session', className: s.className }));
  return { fetchedAt: now, classes, sessions };
}

/** The cached summary for this student, or null. */
export const readSis = (email) => readCache(key(email), Infinity);

/** Can this sign-in talk to ChemSIS? (Google sign-in and a backend URL: not the demo sign-in.) */
export const canReach = (user, gasUrl) => !!(user && user.email && user.provider !== 'demo' && gasUrl);

/** Fetch and cache the summary. Resolves { ok: true, summary } or { ok: false, reason: 'unavailable' | 'offline' | 'error' }. Never throws. */
export async function refreshSis(user, { gasUrl, now = Date.now() } = {}) {
  if (!canReach(user, gasUrl)) return { ok: false, reason: 'unavailable' };
  let r;
  try { r = await publicCall('sisMyRecord', { idToken: getIdToken() || undefined }, { gasUrl }); } catch { r = null; }
  if (!r || !r.ok || !r.data) return { ok: false, reason: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error' };
  const summary = summarize(r.data, now);
  writeCache(key(user.email), summary);
  return { ok: true, summary };
}

/** Today's tutoring and extra credit, in the shape buildToday() takes. */
export function todayInputs(summary) {
  if (!summary) return { tutoring: [], ec: null };
  const notTurnedIn = summary.classes.flatMap((c) => (c.ec && c.ec.enabled && !c.ec.excluded ? c.ec.notTurnedIn : []));
  return { tutoring: summary.sessions, ec: { notTurnedIn } };
}
