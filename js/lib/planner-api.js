// Planning backend calls (apps-script/Planner.gs): unit plans, school holidays, library folders and archive flags.
// Every wrapper resolves { ok, data | error, local? } and never throws.
//
// With no backend, or one that does not have these actions yet (unknown_action), plans and test folders are kept in this
// browser (localStorage `planner:<classId>` and `testmeta`) and the result says `local: true`. Once the backend answers, its
// copy wins and replaces the local one.
import { adminCall } from './api.js';
import { load, save } from './storage.js';
import { cleanItems, isYmd } from './unit-planner.js';
import { normalizeMeta, applyMeta } from './library-bulk.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const outdated = (r) => !!r && !r.ok && (r.unavailable === true || /unknown_action|no_backend_url|Failed to fetch|NetworkError|network/i.test(String(r.error || '')));
export const OLD_BACKEND_NOTICE = 'The backend does not have the planner yet, so this is saved in this browser only. Update Code.gs and add Planner.gs to keep it in your Google Sheet.';

const planKey = (classId) => `planner:${classId}`;
export function cleanPlan(raw) {
  const p = isObj(raw) ? raw : {};
  return { items: cleanItems(p.items), holidays: [...new Set((Array.isArray(p.holidays) ? p.holidays : []).filter(isYmd))].sort() };
}
const readPlan = (classId) => cleanPlan(load(planKey(classId), null));

/** The plan of a class: { items, holidays }. */
export async function getPlan(classId, { gasUrl } = {}) {
  if (!classId) return { ok: false, error: 'invalid_request' };
  if (!gasUrl) return { ok: true, local: true, data: { plan: readPlan(classId) } };
  const r = await adminCall('getPlanner', { classId }, { gasUrl });
  if (r.ok) {
    // A plan saved here while the backend was old stays until the first save to the backend.
    const remote = cleanPlan(r.data.plan);
    const local = readPlan(classId);
    const plan = !r.data.saved && (local.items.length || local.holidays.length) ? local : remote;
    save(planKey(classId), plan);
    return { ok: true, data: { plan } };
  }
  if (outdated(r)) return { ok: true, local: true, notice: OLD_BACKEND_NOTICE, data: { plan: readPlan(classId) } };
  return r;
}

export async function savePlan(classId, plan, { gasUrl } = {}) {
  const clean = cleanPlan(plan);
  if (!gasUrl) { save(planKey(classId), clean); return { ok: true, local: true, data: { plan: clean } }; }
  const r = await adminCall('savePlanner', { classId, plan: clean }, { gasUrl });
  if (r.ok) { const stored = r.data.plan ? cleanPlan(r.data.plan) : clean; save(planKey(classId), stored); return { ok: true, data: { plan: stored } }; }
  if (outdated(r)) { save(planKey(classId), clean); return { ok: true, local: true, notice: OLD_BACKEND_NOTICE, data: { plan: clean } }; }
  return r;
}

/** School-wide holidays and days off from Chem Scheduler's calendar: [{ type, title, start_date, end_date }]. `available` is false when the backend cannot say. */
export async function getSchoolHolidays({ gasUrl } = {}) {
  if (!gasUrl) return { ok: true, data: { events: [], available: false } };
  const r = await adminCall('plannerHolidays', {}, { gasUrl });
  if (r.ok) return { ok: true, data: { events: Array.isArray(r.data.events) ? r.data.events : [], available: true } };
  if (outdated(r)) return { ok: true, data: { events: [], available: false } };
  return r;
}

/* ---- test folders and archive flags (TestMeta) ---- */
const META_KEY = 'testmeta';
const readMeta = () => normalizeMeta(load(META_KEY, {}));

/** { CODE: { folder, archived } } */
export async function getTestMeta({ gasUrl } = {}) {
  if (!gasUrl) return { ok: true, local: true, data: { meta: readMeta() } };
  const r = await adminCall('getTestMeta', {}, { gasUrl });
  if (r.ok) {
    const meta = normalizeMeta(r.data.meta);
    save(META_KEY, meta);
    return { ok: true, data: { meta } };
  }
  if (outdated(r)) return { ok: true, local: true, data: { meta: readMeta() } };
  return r;
}

/** Set `folder` and/or `archived` on several tests. Fields left undefined stay as they are. */
export async function saveTestMeta(codes, { folder, archived } = {}, { gasUrl } = {}) {
  const list = [...new Set((codes || []).map((c) => String(c).toUpperCase()).filter(Boolean))];
  if (!list.length) return { ok: false, error: 'invalid_request' };
  const body = { codes: list };
  if (folder !== undefined) body.folder = folder;
  if (archived !== undefined) body.archived = archived;
  const localSave = () => { const meta = applyMeta(readMeta(), list, { folder, archived }); save(META_KEY, meta); return meta; };
  if (!gasUrl) return { ok: true, local: true, data: { meta: localSave() } };
  const r = await adminCall('saveTestMeta', body, { gasUrl });
  if (r.ok) { const meta = r.data.meta ? normalizeMeta(r.data.meta) : localSave(); save(META_KEY, meta); return { ok: true, data: { meta } }; }
  if (outdated(r)) return { ok: true, local: true, data: { meta: localSave() } };
  return r;
}
