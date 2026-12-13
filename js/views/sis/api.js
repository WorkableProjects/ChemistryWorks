// ChemSIS staff API: one call helper for every sis* action, with the admin credentials the rest of the teacher apps use.
// api(action, body) always resolves to the backend reply object:
//   success  { result: 'success', ... }
//   failure  { result: 'error', error: '<code>', offline?: true }   (offline: the backend could not be reached)
// A confirmed Google admin sends their ID token; a Chem Scheduler owner or tutor sends the same token and is let in by the backend.
import { adminCall } from '../../lib/api.js';
import { getIdToken } from '../../lib/auth.js';

/** @param {{ gasUrl: string, fetchImpl?: Function }} opts */
export function makeStaffApi({ gasUrl, fetchImpl } = {}) {
  const recent = new Map(); // key -> { at, reply }: a reply the shell already fetched, handed to the page that asks next
  const inflight = new Map();
  const keyOf = (action, body) => `${action}:${JSON.stringify(body || {})}`;

  async function call(action, body = {}) {
    const token = getIdToken();
    const r = await adminCall(action, { ...body, ...(token ? { idToken: token } : {}) }, { gasUrl, fetchImpl });
    if (r.ok) return r.data;
    const err = String(r.error || 'unknown_error');
    const offline = err === 'no_backend_url' || !/^[a-z_]+$/.test(err); // backend codes are snake_case; anything else is a network failure
    return { result: 'error', error: offline ? 'offline' : err, ...(offline ? { offline: true } : {}) };
  }

  /** Reads (sisHome, sisGetSettings, sisGetClass, sisVersion) share one request while it is in flight and reuse a reply fetched under 3 s ago. */
  async function api(action, body = {}) {
    const read = /^sis(Home|GetSettings|GetClass|GetItems|Version|GetStudent)$/.test(action);
    if (!read) return call(action, body);
    const key = keyOf(action, body);
    const hit = recent.get(key);
    if (hit && Date.now() - hit.at < 3000 && action !== 'sisVersion') { recent.delete(key); return hit.reply; }
    if (inflight.has(key)) return inflight.get(key);
    const p = call(action, body).then((reply) => {
      if (reply && reply.result === 'success' && action !== 'sisVersion') recent.set(key, { at: Date.now(), reply });
      return reply;
    }).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }
  /** Drop the short-lived read memo (after a write). */
  api.forget = () => recent.clear();
  /** Take a reply back out of the memo so the next identical call hits the backend. */
  api.fresh = (action, body = {}) => { recent.delete(keyOf(action, body)); return api(action, body); };
  return api;
}
