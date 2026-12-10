// Study hub and portfolio data for the app: what this device keeps (mistake notebook, plan progress, study log, reflections)
// and the wrappers for the corrections and reflections backend actions (apps-script/Portfolio.gs).
// Wrappers resolve { ok, data | error, unavailable? } and never throw. With no backend (demo sign-in, offline, older script)
// everything still works from this device, except sending corrections, which need the teacher's side.
//
// Local keys (all per student email):
//   notebook:<email>   { [key]: notebook item }     see js/lib/study-plan.js
//   study:<email>      { done: { [taskId]: 1 }, awarded: { [taskId]: 1 }, log: [{ at, minutes, code, task? }], goal, minutesPerDay,
//                        dates: { [CODE]: 'YYYY-MM-DD' } }
//   reflect:<email>    { [CODE]: { text, at, synced } }
//   portfolio:<email>  last server answer { corrections, reflections, settings }
//   corrdraft:<email>  { [submissionId]: { [key]: explanation } }

import { load, save } from './storage.js';
import { getLocalResults } from './submit.js';
import { adminCall, csStudentCall } from './api.js';
import { loadTestOnce } from './mastery-api.js';
import { showsCorrectness } from './attempt.js';
import { awardRound } from './xp.js';
import { mergeNotebook, mistakesFromResults, DEFAULT_GOAL, DEFAULT_MINUTES } from './study-plan.js';

const lc = (e) => String(e || '').trim().toLowerCase();
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const LOG_CAP = 400;

/* ---------------------------------------------------------------- mistake notebook */

export const readNotebook = (email) => obj(load(`notebook:${lc(email)}`, {}));
export const writeNotebook = (email, nb) => save(`notebook:${lc(email)}`, nb);

/** Add items (study-plan.js notebook items) and save. Returns the notebook. */
export function addToNotebook(email, items) {
  const nb = mergeNotebook(readNotebook(email), items);
  writeNotebook(email, nb);
  return nb;
}

/** Update one entry (note, fixed mark) and save. */
export function updateNotebook(email, fn) {
  const nb = fn(readNotebook(email));
  writeNotebook(email, nb);
  return nb;
}

/**
 * Read every missed question from the submissions saved on this device into the notebook. The right answer is only kept for
 * tests that show correct answers. Returns the notebook. Safe to call often.
 */
export async function refreshNotebook(user, { config } = {}) {
  const email = lc(user && user.email);
  if (!email) return {};
  const results = getLocalResults().filter((r) => r && r.submission_id && lc(r.student_email) === email);
  const codes = [...new Set(results.map((r) => String(r.test_code || '').toUpperCase()).filter(Boolean))];
  const tests = {};
  await Promise.all(codes.map(async (c) => { const t = await loadTestOnce(c, { config }); if (t) tests[c] = t; }));
  return addToNotebook(email, mistakesFromResults(results, tests, { showCorrect: (t) => !!t && showsCorrectness(t) }));
}

/* ---------------------------------------------------------------- study plan state */

export function readStudy(email) {
  const s = obj(load(`study:${lc(email)}`, {}));
  return {
    done: obj(s.done), awarded: obj(s.awarded), log: Array.isArray(s.log) ? s.log.filter((e) => e && Number(e.at) > 0) : [],
    goal: Number(s.goal) > 0 ? Number(s.goal) : DEFAULT_GOAL, minutesPerDay: Number(s.minutesPerDay) > 0 ? Number(s.minutesPerDay) : DEFAULT_MINUTES, dates: obj(s.dates),
  };
}
const writeStudy = (email, s) => save(`study:${lc(email)}`, { ...s, log: s.log.slice(-LOG_CAP) });

export function patchStudy(email, patch) {
  const s = { ...readStudy(email), ...patch };
  writeStudy(email, s);
  return s;
}

/** The test date the student set for a code (YYYY-MM-DD) or ''. */
export const studyDateFor = (email, code) => readStudy(email).dates[String(code || '').toUpperCase()] || '';
export function setStudyDate(email, code, date) {
  const s = readStudy(email);
  const c = String(code || '').toUpperCase();
  const dates = { ...s.dates };
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(date))) dates[c] = String(date); else delete dates[c];
  return patchStudy(email, { dates });
}

/** Add a session to the study log and give the XP for studying once (5 XP, via xp.js). Returns { gained } . */
export function logStudy(user, { minutes, code = '', task = '', now = Date.now() } = {}) {
  const email = lc(user && user.email);
  if (!email || !(minutes > 0)) return { gained: 0 };
  const s = readStudy(email);
  const awardKey = task || `${code}:${now}`;
  let gained = 0;
  if (!s.awarded[awardKey]) {
    try { gained = awardRound(email, { game: 'study', code: String(code || ''), score: null, total: 1 }, now).gained; } catch { gained = 0; }
    s.awarded[awardKey] = 1;
  }
  s.log = [...s.log.filter((e) => !(task && e.task === task)), { at: now, minutes: Math.round(minutes), code: String(code || ''), ...(task ? { task } : {}) }];
  writeStudy(email, s);
  return { gained };
}

/** Tick or untick a plan task. Ticking logs its minutes and awards XP the first time only. Returns { done, gained }. */
export function setTaskDone(user, task, done, { code = '', now = Date.now() } = {}) {
  const email = lc(user && user.email);
  const s = readStudy(email);
  if (done) {
    const r = logStudy(user, { minutes: task.minutes, code, task: task.id, now });
    const next = readStudy(email);
    writeStudy(email, { ...next, done: { ...next.done, [task.id]: 1 } });
    return { done: true, gained: r.gained };
  }
  const done2 = { ...s.done };
  delete done2[task.id];
  writeStudy(email, { ...s, done: done2, log: s.log.filter((e) => e.task !== task.id) });
  return { done: false, gained: 0 };
}

/* ---------------------------------------------------------------- reflections */

export const readReflections = (email) => obj(load(`reflect:${lc(email)}`, {}));

/** Save a reflection on this device, then send it. Resolves { ok, synced, error? }. */
export async function saveReflection(user, testCode, text, { gasUrl, idToken } = {}) {
  const email = lc(user && user.email);
  const code = String(testCode || '').trim().toUpperCase();
  const body = String(text || '').trim().slice(0, 1000);
  if (!email || !code) return { ok: false, synced: false, error: 'missing' };
  if (!body) return { ok: false, synced: false, error: 'empty_text' };
  const all = readReflections(email);
  all[code] = { text: body, at: Date.now(), synced: false };
  save(`reflect:${email}`, all);
  if (!gasUrl || user.provider === 'demo') return { ok: true, synced: false };
  const r = await csStudentCall('saveReflection', { testCode: code, text: body }, { gasUrl, idToken });
  if (r.ok) { all[code].synced = true; save(`reflect:${email}`, all); return { ok: true, synced: true }; }
  return { ok: true, synced: false, error: r.error };
}

/* ---------------------------------------------------------------- corrections (student) */

export const readDrafts = (email) => obj(load(`corrdraft:${lc(email)}`, {}));
export function saveDraft(email, submissionId, answers) {
  const all = readDrafts(email);
  if (answers && Object.keys(answers).length) all[submissionId] = answers; else delete all[submissionId];
  save(`corrdraft:${lc(email)}`, all);
}

/** Send corrections. items: [{ questionId, explanation }]. -> { ok, data: { saved, corrections } } | { ok: false, error } */
export const submitCorrection = ({ gasUrl, idToken, submissionId, items } = {}) => csStudentCall('submitCorrection', { submissionId, items }, { gasUrl, idToken });

/**
 * The student's corrections and reflections from the backend, with the last answer kept on this device as a fallback.
 * -> { corrections, reflections, settings, synced }
 */
export async function loadPortfolioData(user, { gasUrl, idToken } = {}) {
  const email = lc(user && user.email);
  const cached = obj(load(`portfolio:${email}`, {}));
  const base = { corrections: Array.isArray(cached.corrections) ? cached.corrections : [], reflections: Array.isArray(cached.reflections) ? cached.reflections : [], settings: obj(cached.settings), synced: false };
  if (!email || !gasUrl || user.provider === 'demo') return base;
  const r = await csStudentCall('portfolioData', {}, { gasUrl, idToken });
  if (!r.ok) return base;
  const d = r.data;
  const out = { corrections: Array.isArray(d.corrections) ? d.corrections : [], reflections: Array.isArray(d.reflections) ? d.reflections : [], settings: obj(d.settings), synced: true };
  save(`portfolio:${email}`, { corrections: out.corrections, reflections: out.reflections, settings: out.settings });
  return out;
}

/** My tutoring sessions from Chem Scheduler when the backend has them: [{ start, status, title, note }] or []. */
export async function loadTutoringSessions(user, { gasUrl, idToken } = {}) {
  if (!gasUrl || !user || user.provider === 'demo') return [];
  const r = await csStudentCall('csMySessions', {}, { gasUrl, idToken });
  return r.ok && Array.isArray(r.data.sessions) ? r.data.sessions.filter((s) => s && s.start) : [];
}

/* ---------------------------------------------------------------- teacher */

/** { ok, data: { corrections, settings } }. filters: { email?, testCode?, submissionId?, status? } */
export const adminCorrections = ({ gasUrl, adminKey, ...filters } = {}) => adminCall('listCorrections', filters, { gasUrl, adminKey });
/** status: 'approved' | 'rejected' | 'pending'. creditPoints is optional (the most the test allows when left out). */
export const adminReviewCorrection = ({ gasUrl, adminKey, id, status, creditPoints, note } = {}) => adminCall('reviewCorrection', { id, status, creditPoints, note }, { gasUrl, adminKey });
export const adminReflections = ({ gasUrl, adminKey, ...filters } = {}) => adminCall('listReflections', filters, { gasUrl, adminKey });
