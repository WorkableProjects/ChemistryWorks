// Apps Script Web App client. Every function resolves (never throws).
// POST bodies are text/plain JSON so the browser treats them as simple CORS requests (no preflight).

import { adminRequestAuth } from './admin-session.js';
import { getFreshIdToken } from './auth.js';

const TEXT_HEADERS = { 'Content-Type': 'text/plain;charset=utf-8' };

function defaultFetch() {
  return typeof fetch === 'function' ? fetch : null;
}

async function parse(res) {
  if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 'error'}`);
  return res.json();
}

async function get(gasUrl, params, fetchImpl) {
  if (!gasUrl) throw new Error('no_backend_url');
  const f = fetchImpl || defaultFetch();
  if (!f) throw new Error('fetch_unavailable');
  const url = new URL(gasUrl);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return parse(await f(url.toString(), { method: 'GET' }));
}

async function post(gasUrl, body, fetchImpl) {
  if (!gasUrl) throw new Error('no_backend_url');
  const f = fetchImpl || defaultFetch();
  if (!f) throw new Error('fetch_unavailable');
  return parse(await f(gasUrl, { method: 'POST', headers: TEXT_HEADERS, body: JSON.stringify(body) }));
}

// Admin POST. The body carries the admin credentials from adminRequestAuth() ({ idToken } for a confirmed
// Google admin, { adminKey } when a key is set); an explicit `adminKey` argument wins. When the Google token has
// expired mid-session ('invalid_token') it is refreshed silently once and the request retried, never a password.
async function adminPost(gasUrl, body, adminKey, fetchImpl, { idToken } = {}) {
  const full = { ...adminRequestAuth(), ...body };
  if (adminKey !== undefined && adminKey !== null && adminKey !== '') full.adminKey = adminKey;
  if (idToken) full.idToken = idToken;
  const d = await post(gasUrl, full, fetchImpl);
  if (d && d.result === 'error' && d.error === 'invalid_token' && full.idToken) {
    const fresh = await getFreshIdToken();
    if (fresh && fresh !== full.idToken) return post(gasUrl, { ...full, idToken: fresh }, fetchImpl);
  }
  return d;
}

const msg = (e) => (e && e.message) || String(e);
const OUTDATED_BACKEND = 'unknown_action: the deployed Apps Script is out of date. Paste the latest apps-script/Code.gs, then Deploy > Manage deployments > Edit > New version > Deploy.';
const failure = (data) => {
  const e = (data && data.error) || 'unknown_error';
  return e === 'unknown_action' ? OUTDATED_BACKEND : e;
};

export async function pingBackend({ gasUrl, fetchImpl } = {}) {
  try {
    const d = await get(gasUrl, { action: 'ping' }, fetchImpl);
    return d && d.result === 'success' ? { ok: true, version: d.version } : { ok: false, error: failure(d) };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

export async function fetchPublishedTest(code, { gasUrl, fetchImpl } = {}) {
  const r = await fetchPublishedTestResult(code, { gasUrl, fetchImpl });
  return r.test || null;
}

// { test } or { error: 'not_open'|'closed'|'not_on_roster'|..., opensAt, closesAt, title }. With an idToken the
// POST form is used, which applies the student's extension and roster check server-side.
export async function fetchPublishedTestResult(code, { gasUrl, fetchImpl, idToken } = {}) {
  try {
    const d = idToken ? await post(gasUrl, { action: 'getTest', code, idToken }, fetchImpl) : await get(gasUrl, { action: 'getTest', code }, fetchImpl);
    if (d && d.result === 'success' && d.test) return { test: d.test, tagIndex: d.tagIndex && typeof d.tagIndex === 'object' ? d.tagIndex : {} };
    return { error: (d && d.error) || 'not_found', opensAt: d?.opensAt, closesAt: d?.closesAt, title: d?.title || '' };
  } catch (e) {
    return { error: 'network' };
  }
}

// tagDefs: [{ id, name, color, description }] for every tag the test uses (omitted when not given).
// -> { ok: true, tags: [{ id, ownerEmail, name, color, description, applied }] } | { ok: false, error, ids? }
// `ids` lists the tag ids behind an `unknown_tag` error.
export async function publishTest(test, { gasUrl, adminKey, tagDefs, fetchImpl } = {}) {
  try {
    const body = { action: 'publishTest', test };
    if (Array.isArray(tagDefs)) body.tagDefs = tagDefs;
    const d = await adminPost(gasUrl, body, adminKey, fetchImpl);
    if (d && d.result === 'success') return { ok: true, tags: Array.isArray(d.tags) ? d.tags : [] };
    const out = { ok: false, error: failure(d) };
    if (d && Array.isArray(d.ids)) out.ids = d.ids;
    return out;
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

export async function listPublishedTests({ gasUrl, adminKey, fetchImpl } = {}) {
  try {
    const d = await adminPost(gasUrl, { action: 'listTests' }, adminKey, fetchImpl);
    return d && d.result === 'success'
      ? { ok: true, tests: Array.isArray(d.tests) ? d.tests : [] }
      : { ok: false, tests: [], error: failure(d) };
  } catch (e) {
    return { ok: false, tests: [], error: msg(e) };
  }
}

export async function deletePublishedTest(code, { gasUrl, adminKey, fetchImpl } = {}) {
  try {
    const d = await adminPost(gasUrl, { action: 'deleteTest', code }, adminKey, fetchImpl);
    return d && d.result === 'success' ? { ok: true } : { ok: false, error: failure(d) };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

export async function fetchResults({ gasUrl, adminKey, testCode, fetchImpl } = {}) {
  try {
    const body = { action: 'getResults', includeAnswers: true };
    if (testCode) body.testCode = testCode;
    const d = await adminPost(gasUrl, body, adminKey, fetchImpl);
    return d && d.result === 'success'
      ? { ok: true, rows: Array.isArray(d.rows) ? d.rows : [] }
      : { ok: false, rows: [], error: failure(d) };
  } catch (e) {
    return { ok: false, rows: [], error: msg(e) };
  }
}

// Saves a teacher's grade for one submission. grades: { [questionId]: points }. The backend recomputes
// the final score from the stored responses and returns { final_score, score_total, final_percentage, graded_at }.
// v2: comments ({ [questionId]: text }, omitted = keep existing) and release (true = release grade + comments
// to the student, false = un-release, omitted = unchanged). grade also carries { comments, released_at }.
export async function saveGrade({ gasUrl, adminKey, submissionId, grades, note = '', comments, release, gradedBy, fetchImpl } = {}) {
  try {
    const body = { action: 'saveGrade', submissionId, grades, note };
    if (comments !== undefined) body.comments = comments;
    if (release !== undefined) body.release = !!release;
    if (gradedBy !== undefined) body.gradedBy = String(gradedBy);
    const d = await adminPost(gasUrl, body, adminKey, fetchImpl);
    if (!d || d.result !== 'success') return { ok: false, error: failure(d) };
    // A pre-2.0 backend saves grades but silently drops comments/release/gradedBy: its reply has no `comments`.
    if (comments !== undefined && !(d.grade && d.grade.comments && typeof d.grade.comments === 'object')) {
      return { ok: true, grade: d.grade || null, row: d.row || null, warning: 'Grade saved, but comments were NOT saved: the deployed Apps Script is out of date. Paste the latest apps-script/Code.gs, then Deploy > Manage deployments > Edit > New version > Deploy.' };
    }
    return { ok: true, grade: d.grade || null, row: d.row || null };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

// Completed submissions per test code (admin). { ok, counts: { CODE: n }, error? }
export async function fetchSubmissionCounts({ gasUrl, adminKey, fetchImpl } = {}) {
  try {
    const d = await adminPost(gasUrl, { action: 'getSubmissionCounts' }, adminKey, fetchImpl);
    return d && d.result === 'success' && d.counts && typeof d.counts === 'object'
      ? { ok: true, counts: d.counts }
      : { ok: false, counts: {}, error: failure(d) };
  } catch (e) {
    return { ok: false, counts: {}, error: msg(e) };
  }
}

// Student feedback for one of their own submissions. The backend identifies the student from the Google ID token
// (`idToken`, or a fresh one when none is passed); without one it replies `unauthorized`.
// -> { ok: true, released: false } | { ok: true, released: true, released_at, status, final_score, score_total,
//      final_percentage, grades: { qid: points }, comments: { qid: text } } | { ok: false, error }
//    error is 'unauthorized' / 'invalid_token' (sign in again), 'not_authorized' (another student's submission) or other.
export async function fetchFeedback({ gasUrl, submissionId, idToken, fetchImpl } = {}) {
  try {
    let token = idToken;
    if (!token) {
      try { token = await getFreshIdToken(); } catch { token = ''; }
    }
    const d = await post(gasUrl, { action: 'getFeedback', submissionId, ...(token ? { idToken: token } : {}) }, fetchImpl);
    if (!d || d.result !== 'success') return { ok: false, error: failure(d) };
    const { result, ...rest } = d;
    return { ok: true, ...rest, released: d.released === true };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

// The signed-in student's submissions for one test (no admin key; identity verified on the server
// from the Google ID token). -> { ok: true, submitted, attempts, latest, feedback?, others? } |
// { ok: false, error } (error 'identity_not_configured' / OUTDATED_BACKEND / network -> caller fails open).
export async function fetchStudentStatus({ gasUrl, testCode, idToken, studentEmail, fetchImpl } = {}) {
  try {
    const body = { action: 'getStudentStatus', testCode };
    if (idToken) body.idToken = idToken;
    if (studentEmail) body.studentEmail = studentEmail;
    const d = await post(gasUrl, body, fetchImpl);
    if (!d || d.result !== 'success') return { ok: false, error: failure(d) };
    const { result, ...rest } = d;
    return { ok: true, ...rest, submitted: d.submitted === true, attempts: Number(d.attempts) || 0 };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

// Admin: release every Graded / Auto-graded submission of a test. -> { ok, released: n, error? }
export async function releaseAll({ gasUrl, adminKey, testCode, fetchImpl } = {}) {
  try {
    const d = await adminPost(gasUrl, { action: 'releaseAll', testCode }, adminKey, fetchImpl);
    return d && d.result === 'success' ? { ok: true, released: Number(d.released) || 0 } : { ok: false, error: failure(d) };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

// Admin: allow (or revoke) one more submission for the student of this submission.
// -> { ok, retake_allowed_at, error? }
export async function allowRetake({ gasUrl, adminKey, submissionId, allow = true, fetchImpl } = {}) {
  try {
    const d = await adminPost(gasUrl, { action: 'allowRetake', submissionId, allow: !!allow }, adminKey, fetchImpl);
    return d && d.result === 'success' ? { ok: true, retake_allowed_at: d.retake_allowed_at || '' } : { ok: false, error: failure(d) };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

// admin accounts ----

// Who am I? Confirms the signed-in Google user is on the Admins sheet.
// -> { ok: true, email, role, via } | { ok: false, error: 'not_admin' | 'invalid_token' | ... }
export async function whoAmI({ gasUrl, idToken, adminKey, fetchImpl } = {}) {
  try {
    const d = await adminPost(gasUrl, { action: 'whoami' }, adminKey, fetchImpl, { idToken });
    return d && d.result === 'success' ? { ok: true, email: d.email || '', role: d.role || 'admin', via: d.via || '' } : { ok: false, error: failure(d) };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

// -> { ok, admins: [{ email, role, added_by, added_at }] }
export async function listAdmins({ gasUrl, adminKey, fetchImpl } = {}) {
  try {
    const d = await adminPost(gasUrl, { action: 'listAdmins' }, adminKey, fetchImpl);
    return d && d.result === 'success' ? { ok: true, admins: Array.isArray(d.admins) ? d.admins : [] } : { ok: false, admins: [], error: failure(d) };
  } catch (e) {
    return { ok: false, admins: [], error: msg(e) };
  }
}

// Owner only: add an admin or change a role. role: 'owner' | 'admin'. -> { ok, email, role, updated }
export async function saveAdmin({ gasUrl, adminKey, email, role = 'admin', fetchImpl } = {}) {
  try {
    const d = await adminPost(gasUrl, { action: 'saveAdmin', email, role }, adminKey, fetchImpl);
    return d && d.result === 'success' ? { ok: true, email: d.email, role: d.role, updated: d.updated === true } : { ok: false, error: failure(d) };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

// Owner only. Errors: 'cannot_remove_self', 'last_owner', 'not_found', 'owner_only'.
export async function removeAdmin({ gasUrl, adminKey, email, fetchImpl } = {}) {
  try {
    const d = await adminPost(gasUrl, { action: 'removeAdmin', email }, adminKey, fetchImpl);
    return d && d.result === 'success' ? { ok: true } : { ok: false, error: failure(d) };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

// Activity log, newest first. -> { ok, rows: [{ time, admin, action, target, details }] }
export async function getLog({ gasUrl, adminKey, limit = 100, fetchImpl } = {}) {
  try {
    const d = await adminPost(gasUrl, { action: 'getLog', limit }, adminKey, fetchImpl);
    return d && d.result === 'success' ? { ok: true, rows: Array.isArray(d.rows) ? d.rows : [] } : { ok: false, rows: [], error: failure(d) };
  } catch (e) {
    return { ok: false, rows: [], error: msg(e) };
  }
}

// ---------- Actions (generic helpers; every function resolves, never throws) ----------
// adminCall('listClasses', {}, { gasUrl }) -> { ok: true, data } | { ok: false, error }   (admin credentials merged as above)
export async function adminCall(action, payload = {}, { gasUrl, adminKey, fetchImpl } = {}) {
  try {
    const d = await adminPost(gasUrl, { action, ...payload }, adminKey, fetchImpl);
    return d && d.result === 'success' ? { ok: true, data: d } : { ok: false, error: failure(d) };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}
// Public (student) actions: progressPing, getTest (POST, with idToken), submitGameScore, getLeaderboard, reportError.
// `unavailable` is true when the deployed backend is unreachable.
export async function publicCall(action, payload = {}, { gasUrl, fetchImpl } = {}) {
  try {
    const d = await post(gasUrl, { action, ...payload }, fetchImpl);
    if (d && d.result === 'success') return { ok: true, data: d };
    return { ok: false, error: (d && d.error) || 'unknown_error', data: d };
  } catch (e) {
    return { ok: false, error: msg(e), unavailable: true };
  }
}

// ---------- Student profile, sync and batch ----------
// Every wrapper resolves { ok: true, data } | { ok: false, error, unavailable? } and never throws.
// No gasUrl or an old backend -> { ok: false, unavailable: true }: callers keep working from localStorage.
async function studentCall(action, payload, { gasUrl, idToken, fetchImpl } = {}) {
  if (!gasUrl) return { ok: false, error: 'no_backend_url', unavailable: true };
  let token = idToken;
  if (!token) {
    try { token = await getFreshIdToken(); } catch (e) { token = ''; }
  }
  return publicCall(action, { ...payload, idToken: token || undefined }, { gasUrl, fetchImpl });
}

export const getStudentProfile = ({ gasUrl, idToken, fetchImpl } = {}) => studentCall('getStudentProfile', {}, { gasUrl, idToken, fetchImpl });
export const saveStudentProfile = ({ gasUrl, idToken, prefs, fetchImpl } = {}) => studentCall('saveStudentProfile', { prefs }, { gasUrl, idToken, fetchImpl });
export const syncProgress = ({ gasUrl, idToken, attempt, xp, fetchImpl } = {}) => studentCall('syncProgress', { attempt, xp }, { gasUrl, idToken, fetchImpl });
export const getStudentProfileAdmin = ({ gasUrl, adminKey, email, fetchImpl } = {}) => adminCall('getStudentProfileAdmin', { email }, { gasUrl, adminKey, fetchImpl });
// requests: [{ action, ...fields }] (max 50). -> { ok, data: { results: [...] } }
export const batchCall = ({ gasUrl, adminKey, requests, fetchImpl } = {}) => adminCall('batch', { requests }, { gasUrl, adminKey, fetchImpl });

// ---------- Fast reads ----------
// -> { ok, data: { tests: [{ code, title, updatedAt, status, questionCount, points, needsGrading, submissionCount }] } }
export const listTestsSummary = ({ gasUrl, adminKey, fetchImpl } = {}) => adminCall('listTests', { summary: true }, { gasUrl, adminKey, fetchImpl });
// since = ms epoch from a previous `now`. -> { ok, data: { rows, now } }
export const getResultsSince = ({ gasUrl, adminKey, testCode, status, since, fetchImpl } = {}) => adminCall('getResults', { testCode, status, since, includeAnswers: true }, { gasUrl, adminKey, fetchImpl });

// ---------- Class Hub ----------
// Admin. assignment: { id?, classId, testCode, title?, instructions?, opensAt?, dueAt?, lateAllowed?, required?, modes?, publishAt? } -> { data: { assignment, post? } }
export const saveAssignment = ({ gasUrl, adminKey, assignment, postToClassroom, fetchImpl } = {}) => adminCall('saveAssignment', { assignment, postToClassroom }, { gasUrl, adminKey, fetchImpl });
export const deleteAssignment = ({ gasUrl, adminKey, id, deleteInClassroom, fetchImpl } = {}) => adminCall('deleteAssignment', { id, deleteInClassroom }, { gasUrl, adminKey, fetchImpl });
export const listStream = ({ gasUrl, adminKey, classId, fetchImpl } = {}) => adminCall('listStream', { classId }, { gasUrl, adminKey, fetchImpl });
export const listAssignments = ({ gasUrl, adminKey, classId, fetchImpl } = {}) => adminCall('listAssignments', { classId }, { gasUrl, adminKey, fetchImpl });
// With `id` (and pinned / body) edits an existing post instead of creating one.
export const postStream = ({ gasUrl, adminKey, classId, body, type, pinned, id, fetchImpl } = {}) => adminCall('postStream', { classId, body, type, pinned, id }, { gasUrl, adminKey, fetchImpl });
export const deleteStreamPost = ({ gasUrl, adminKey, id, fetchImpl } = {}) => adminCall('deleteStreamPost', { id }, { gasUrl, adminKey, fetchImpl });
export const getAssignmentStatus = ({ gasUrl, adminKey, id, fetchImpl } = {}) => adminCall('getAssignmentStatus', { id }, { gasUrl, adminKey, fetchImpl });
export const remindMissing = ({ gasUrl, adminKey, id, fetchImpl } = {}) => adminCall('remindMissing', { id }, { gasUrl, adminKey, fetchImpl });
// Student.
export const getClassHub = ({ gasUrl, idToken, fetchImpl } = {}) => studentCall('getClassHub', {}, { gasUrl, idToken, fetchImpl });
export const markNotificationsRead = ({ gasUrl, idToken, ids, all, fetchImpl } = {}) => studentCall('markNotificationsRead', { ids, all }, { gasUrl, idToken, fetchImpl });

// ---------- Tags ----------
// -> { ok, data: { tags: [{ id, ownerEmail, ownerName, name, color, description, firstTestCode, createdAt, updatedAt, mergedInto, usage: { questions, tests } }] } }
export const listTags = ({ gasUrl, adminKey, fetchImpl } = {}) => adminCall('listTags', {}, { gasUrl, adminKey, fetchImpl });
// tag: { id, name?, color?, description? }. Owner only; edits a Sheet tag, never creates one.
export const saveTag = ({ gasUrl, adminKey, tag, fetchImpl } = {}) => adminCall('saveTag', { tag }, { gasUrl, adminKey, fetchImpl });
export const deleteTag = ({ gasUrl, adminKey, id, fetchImpl } = {}) => adminCall('deleteTag', { id }, { gasUrl, adminKey, fetchImpl });
// -> { ok, data: { into, rewrittenTests, rewrittenQuestions } }
export const mergeTags = ({ gasUrl, adminKey, from, into, fetchImpl } = {}) => adminCall('mergeTags', { from, into }, { gasUrl, adminKey, fetchImpl });

// ---------- Google Classroom ----------
// All run as the deploying account; every reply carries `syncAccount`.
// -> { ok, data: { courses: [{ id, name, section, room, courseState }], syncAccount } }
export const listClassroomCourses = ({ gasUrl, adminKey, fetchImpl } = {}) => adminCall('listClassroomCourses', {}, { gasUrl, adminKey, fetchImpl });
// courseId '' unlinks. -> { ok, data: { classId, classroomCourseId, courseName, syncAccount } }
export const linkClassroomCourse = ({ gasUrl, adminKey, classId, courseId, fetchImpl } = {}) => adminCall('linkClassroomCourse', { classId, courseId }, { gasUrl, adminKey, fetchImpl });
// mode: 'merge' (default) | 'replace'. -> { ok, data: { added, total, skippedNoEmail, syncAccount } }
export const importClassroomRoster = ({ gasUrl, adminKey, classId, mode, fetchImpl } = {}) => adminCall('importClassroomRoster', { classId, mode }, { gasUrl, adminKey, fetchImpl });
// -> { ok, data: { courseWorkId, courseWorkState, maxPoints, syncAccount, counts, rows: [{ email, name, points, possible, released, classroomDraft, classroomAssigned, lastSent, action, target }] } }
export const previewGradeSync = ({ gasUrl, adminKey, assignmentId, fetchImpl } = {}) => adminCall('previewGradeSync', { assignmentId }, { gasUrl, adminKey, fetchImpl });
// Call again with the returned `cursor` until `done`. -> { ok, data: { done, cursor, synced, failed, skipped, results: [{ email, status, error? }], syncAccount } }
export const syncGrades = ({ gasUrl, adminKey, assignmentId, overwrite, emails, cursor, fetchImpl } = {}) => adminCall('syncGrades', { assignmentId, overwrite, emails, cursor }, { gasUrl, adminKey, fetchImpl });

// ---------- Chem Scheduler (student side) ----------
export const csStudentCall = (action, payload = {}, { gasUrl, idToken, fetchImpl } = {}) => studentCall(action, payload, { gasUrl, idToken, fetchImpl });
