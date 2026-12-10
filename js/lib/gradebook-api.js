// Gradebook backend calls (apps-script/Gradebook.gs). Every wrapper resolves { ok, data | error, unavailable?, local? } and never throws.
//
// Settings and teacher cell edits are kept in this browser too (localStorage `gradebook:<classId>`). With no backend or an
// older one (unknown_action) the gradebook keeps working from that copy and says so (`local: true`); once the backend answers,
// its copy wins and replaces the local one.

import { adminCall, csStudentCall } from './api.js';
import { load, save } from './storage.js';
import { normalizeSettings, defaultSettings } from './gradebook.js';

const key = (classId) => `gradebook:${classId}`;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const outdated = (r) => !!r && !r.ok && (r.unavailable === true || /unknown_action|no_backend_url|Failed to fetch|NetworkError|network/i.test(String(r.error || '')));

function readLocal(classId) {
  const v = load(key(classId), null);
  return { settings: normalizeSettings(isObj(v) ? v.settings : null), overrides: isObj(v) && isObj(v.overrides) ? v.overrides : {} };
}
function writeLocal(classId, { settings, overrides }) { save(key(classId), { settings, overrides }); }

/** { settings, overrides } for a class. */
export async function getGradebook(classId, { gasUrl } = {}) {
  if (!classId) return { ok: false, error: 'invalid_request' };
  if (!gasUrl) return { ok: true, local: true, data: readLocal(classId) };
  const r = await adminCall('getGradebook', { classId }, { gasUrl });
  if (r.ok) {
    const data = { settings: normalizeSettings(r.data.settings), overrides: isObj(r.data.overrides) ? r.data.overrides : {} };
    writeLocal(classId, data);
    return { ok: true, data };
  }
  if (outdated(r)) return { ok: true, local: true, data: readLocal(classId), notice: 'The backend does not have the gradebook yet, so changes are saved in this browser only.' };
  return r;
}

export async function saveGradebookSettings(classId, settings, { gasUrl } = {}) {
  const clean = normalizeSettings(settings);
  const local = readLocal(classId);
  if (!gasUrl) { writeLocal(classId, { ...local, settings: clean }); return { ok: true, local: true, data: { settings: clean } }; }
  const r = await adminCall('saveGradebookSettings', { classId, settings: clean }, { gasUrl });
  if (r.ok) {
    const stored = normalizeSettings(r.data.settings);
    writeLocal(classId, { ...local, settings: stored });
    return { ok: true, data: { settings: stored } };
  }
  if (outdated(r)) { writeLocal(classId, { ...local, settings: clean }); return { ok: true, local: true, data: { settings: clean } }; }
  return r;
}

/** Save one teacher edit. `cell` is { score?, excused?, late?, missing? }; an empty cell clears the edit. */
export async function saveGradebookCell(classId, email, assignmentId, cell, { gasUrl } = {}) {
  const e = String(email || '').trim().toLowerCase();
  const apply = () => {
    const local = readLocal(classId);
    const mine = { ...(local.overrides[e] || {}) };
    if (cell && Object.keys(cell).length) mine[assignmentId] = cell; else delete mine[assignmentId];
    const overrides = { ...local.overrides, [e]: mine };
    if (!Object.keys(mine).length) delete overrides[e];
    writeLocal(classId, { ...local, overrides });
    return overrides;
  };
  if (!gasUrl) return { ok: true, local: true, data: { overrides: apply() } };
  const r = await adminCall('saveGradebookCell', { classId, email: e, assignmentId, cell: cell || {} }, { gasUrl });
  if (r.ok) return { ok: true, data: { overrides: apply(), cell: r.data.cell || {} } };
  if (outdated(r)) return { ok: true, local: true, data: { overrides: apply() } };
  return r;
}

/** Student side: the late policy that applies to a test the student is about to submit. { policy: null | { percentPerDay, cap, graceHours }, dueAt } */
export async function getLatePolicy(testCode, { gasUrl, idToken } = {}) {
  if (!gasUrl || !testCode) return { ok: false, unavailable: true, error: 'no_backend_url' };
  const r = await csStudentCall('getLatePolicy', { testCode }, { gasUrl, idToken });
  if (!r.ok) return r;
  const p = r.data && isObj(r.data.policy) ? normalizeSettings({ latePolicy: r.data.policy }).latePolicy : null;
  return { ok: true, data: { policy: p && p.percentPerDay > 0 ? p : null, dueAt: (r.data && r.data.dueAt) || '' } };
}

export { defaultSettings };
