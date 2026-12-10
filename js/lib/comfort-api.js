// Comfort accommodations (apps-script/Comfort.gs): per-student tool switches and break limits that a teacher sets, kept
// beside the standard accommodations. Wrappers resolve { ok, data | error, unavailable? } and never throw.
// An older backend answers unknown_action: the student then simply gets the tools the test itself turns on.

import { adminCall, csStudentCall } from './api.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const COMFORT_ACC_TOOLS = ['focus', 'reading', 'eliminator', 'highlighter', 'tts', 'breaks'];

/** Keeps only the known switches (booleans) and the break limits (small whole numbers). */
export function cleanComfortAcc(raw) {
  const r = isObj(raw) ? raw : {};
  const out = {};
  for (const k of COMFORT_ACC_TOOLS) if (r[k] === true) out[k] = true;
  const n = (v, lo, hi) => { const x = Math.floor(Number(v)); return Number.isFinite(x) && x >= lo ? Math.min(hi, x) : null; };
  const lim = n(r.breakLimit, 1, 20); const min = n(r.breakMinutes, 1, 60);
  if (out.breaks && lim) out.breakLimit = lim;
  if (out.breaks && min) out.breakMinutes = min;
  return out;
}

/** The signed-in student's comfort accommodation for one test -> { ok, data: { comfort } }. */
export async function getMyComfortAccommodation(testCode, { gasUrl } = {}) {
  if (!gasUrl || !testCode) return { ok: false, error: 'no_backend_url', unavailable: true };
  const r = await csStudentCall('getComfortAccommodation', { testCode }, { gasUrl });
  return r.ok ? { ok: true, data: { comfort: cleanComfortAcc(r.data && r.data.comfort) } } : r;
}

/** Admin: every comfort accommodation row -> { ok, data: { list: [{ email, testCode, comfort }] } }. */
export async function listComfortAccommodations({ gasUrl } = {}) {
  const r = await adminCall('getComfortAccommodations', {}, { gasUrl });
  if (!r.ok) return r;
  const list = (Array.isArray(r.data.list) ? r.data.list : []).map((a) => ({ email: String(a.email || ''), testCode: String(a.testCode || '*'), comfort: cleanComfortAcc(a.comfort) }));
  return { ok: true, data: { list } };
}

export function saveComfortAccommodation({ email, testCode, comfort }, { gasUrl } = {}) {
  return adminCall('saveComfortAccommodation', { email, testCode: testCode || '', comfort: cleanComfortAcc(comfort) }, { gasUrl });
}

export function deleteComfortAccommodation({ email, testCode }, { gasUrl } = {}) {
  return adminCall('deleteComfortAccommodation', { email, testCode: testCode || '' }, { gasUrl });
}
