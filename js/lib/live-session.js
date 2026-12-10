// Live teacher-paced class sessions: the pure model (codes, phases, answer chart, scores, polling pace) and the API
// wrappers for apps-script/LiveSession.gs. The views are js/views/admin/live-session.js (teacher, projector) and
// js/views/join.js (student).
//
// Every wrapper resolves { ok, data | error, unavailable? } and never throws. A backend without live sessions answers
// `unknown_action` and the wrappers report { ok: false, unavailable: true } so the views can say what to do.
//
// Grading happens in the browser (answer keys are client side by design): the student's browser grades its own answer to
// show feedback, the teacher's browser grades everyone's raw answers for the chart and the scores.

import './qtypes/index.js'; // registers every question type, so formatAnswer and gradeQuestion know them
import { adminCall, csStudentCall } from './api.js';
import { gradeQuestion, formatAnswer, correctAnswerText } from './grading.js';
import { load, save } from './storage.js';
import { isManual } from './modes/common.js';
import { readStore, storeKey, recordEvents } from './mastery-api.js';

export const CODE_LENGTH = 5;
export const CODE_ALPHABET = 'ACDEFGHJKMNPRTUWXY';
export const SESSION_HOURS = 3;
export const PHASES = ['lobby', 'question', 'locked', 'revealed', 'ended'];
export const MODES = ['practice', 'cfu', 'team'];
export const MODE_LABELS = { practice: 'Practice', cfu: 'Check for understanding', team: 'Team' };
export const MODE_HINTS = {
  practice: 'Nothing is saved. Good for warm-ups and review.',
  cfu: 'Answers are saved and count toward each student’s skills.',
  team: 'Students play on teams and the projector shows team scores.',
};
export const PHASE_LABELS = { lobby: 'Waiting to start', question: 'Answering', locked: 'Answers locked', revealed: 'Results shown', ended: 'Ended' };
export const TEAM_NAMES = ['Team 1', 'Team 2', 'Team 3', 'Team 4', 'Team 5', 'Team 6'];
export const teamName = (i) => (Number.isInteger(i) && i >= 0 ? TEAM_NAMES[i] || `Team ${i + 1}` : '');

/* ---------------------------------------------------------------- codes */

/** The code as a student types it: upper case letters only, at most CODE_LENGTH. */
export function normalizeJoinCode(v) {
  return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z]/g, '').slice(0, CODE_LENGTH);
}
export const isJoinCode = (v) => normalizeJoinCode(v).length === CODE_LENGTH && String(v).trim().length >= CODE_LENGTH;

/** Code split for the projector ("AB CDE" reads better from the back of a room). */
export const spacedCode = (code) => String(code || '').split('').join(' ');

export function joinUrl(code, base = (typeof location !== 'undefined' ? location.href : '')) {
  try {
    const u = new URL(base);
    u.search = '';
    u.hash = '';
    u.searchParams.set('view', 'join');
    u.searchParams.set('code', normalizeJoinCode(code));
    return u.href;
  } catch { return `?view=join&code=${normalizeJoinCode(code)}`; }
}

/* ---------------------------------------------------------------- polling pace */

export const POLL_MS = 2000;
export const SLOW_POLL_MS = 5000;
export const MAX_BACKOFF_MS = 15000;

/**
 * Milliseconds until the next poll. About 2 s (jittered so a class does not hit the backend in the same instant),
 * 5 s when the tab is hidden or the session is idle (answers locked or results shown: nothing changes until the teacher acts), and an increasing
 * delay up to 15 s after failures. `random` is a 0..1 source, injectable for tests.
 */
export function pollDelay({ hidden = false, idle = false, failures = 0, random = Math.random } = {}) {
  const base = hidden || idle ? SLOW_POLL_MS : POLL_MS;
  const jitter = 1 + (random() - 0.5) * 0.4; // +-20%
  const backoff = failures > 0 ? Math.min(MAX_BACKOFF_MS, base * 2 ** Math.min(failures, 4)) : base;
  return Math.round(backoff * jitter);
}

/* ---------------------------------------------------------------- messages */

const ERRORS = {
  not_found: 'No live session has that code. Check the code on the board.',
  session_ended: 'This session has ended.',
  not_joined: 'You are not in this session yet.',
  locked: 'The teacher has locked answers for this question.',
  wrong_question: 'The class has moved on to another question.',
  session_full: 'This session is full.',
  rate_limited: 'Too many requests. Wait a moment and try again.',
  invalid_team: 'Pick one of the listed teams.',
  unauthorized: 'Sign in with your school account to join.',
  identity_not_configured: 'Sign-in is not set up on this deployment.',
  too_many_sessions: 'You already have five live sessions open. End one first.',
  no_questions: 'Pick at least one question.',
  too_many_questions: 'A live session can have at most 60 questions.',
  question_too_large: 'One of the questions is too large to send.',
  answer_too_large: 'That answer is too long.',
  forbidden: 'Only the teacher who started this session can control it.',
  invalid_phase: 'That step is not available right now.',
  no_backend_url: 'Live sessions need the class backend. Connect it in Settings.',
};
export const OUTDATED_NOTICE = 'The backend does not have live sessions yet. Redeploy apps-script/Code.gs (with LiveSession.gs) and try again.';

export const liveErrorText = (code) => ERRORS[code] || (code ? `Something went wrong (${code}).` : 'Something went wrong.');

const isOutdated = (r) => !!r && !r.ok && (r.unavailable === true || /unknown_action/.test(String(r.error || '')));
const isNetwork = (r) => !!r && !r.ok && (r.unavailable === true || /Failed to fetch|NetworkError|network|Load failed|no_backend_url/i.test(String(r.error || '')));
export { isNetwork as isNetworkFailure };

function wrap(r) {
  if (r.ok) return r;
  if (isOutdated(r) && !/no_backend_url/.test(String(r.error))) return { ...r, unavailable: true, notice: OUTDATED_NOTICE };
  return r;
}

/* ---------------------------------------------------------------- teacher API */

export const createLiveSession = (payload, { gasUrl } = {}) => adminCall('liveCreate', payload, { gasUrl }).then(wrap);
export const controlLiveSession = (sessionId, op, extra = {}, { gasUrl } = {}) => adminCall('liveControl', { sessionId, op, ...extra }, { gasUrl }).then(wrap);
export const getLiveResults = (sessionId, extra = {}, { gasUrl } = {}) => adminCall('liveResults', { sessionId, ...extra }, { gasUrl }).then(wrap);
export const getLiveQuestions = (sessionId, { gasUrl } = {}) => adminCall('liveQuestions', { sessionId }, { gasUrl }).then(wrap);
export const myLiveSessions = ({ gasUrl } = {}) => adminCall('liveMine', {}, { gasUrl }).then(wrap);

/* ---------------------------------------------------------------- student API */

function studentPayload(user, payload) {
  const p = { ...payload };
  if (user && user.provider !== 'google' && user.email) p.studentEmail = user.email; // honoured only when the backend allows unverified sign-in
  if (user && user.name && p.name === undefined) p.name = user.name;
  return p;
}
const student = (action) => (user, payload, { gasUrl } = {}) => (gasUrl
  ? csStudentCall(action, studentPayload(user, payload), { gasUrl }).then(wrap)
  : Promise.resolve({ ok: false, error: 'no_backend_url', unavailable: true }));

export const joinLiveSession = student('liveJoin');
export const getLiveState = student('liveState');
export const sendLiveAnswer = student('liveAnswer');

/* ---------------------------------------------------------------- questions for a session */

const SECRET_FIELDS = ['section'];

/** A clean copy of a question for sending to students (teacher-only builder fields removed). */
export function sessionQuestion(q, tagNames = {}) {
  const c = JSON.parse(JSON.stringify(q || {}));
  for (const k of SECRET_FIELDS) delete c[k];
  const names = {};
  for (const t of Array.isArray(c.tags) ? c.tags : []) if (tagNames[t] && tagNames[t].name) names[t] = { name: String(tagNames[t].name), color: tagNames[t].color || 'gray' };
  if (Object.keys(names).length) c.tagNames = names;
  return c;
}

/** Manual (teacher-graded) types cannot be graded live; they are left out of the chart and scores. */
export function isGradable(q) {
  return !!q && !isManual(q);
}

/* ---------------------------------------------------------------- grading and chart */

const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

/** { fraction 0..1, points, possible, correct, answered, needsGrading } for one raw answer. */
export function gradeLive(q, answer) {
  let g;
  try { g = gradeQuestion(q, answer); } catch { g = { answered: false, isCorrect: false, pointsEarned: 0, pointsPossible: 1 }; }
  const possible = Number(g.pointsPossible) > 0 ? Number(g.pointsPossible) : 1;
  const points = Number(g.pointsEarned) || 0;
  return {
    answered: !!g.answered, correct: !!g.isCorrect, points, possible, fraction: Math.min(1, Math.max(0, points / possible)),
    needsGrading: !!g.needsGrading,
  };
}

function bucketKey(q, answer) {
  switch (q.type) {
    case 'mcq': case 'imagechoice': return String(answer);
    case 'truefalse': return String(answer === true || answer === 'true');
    case 'multi': return (Array.isArray(answer) ? answer.map(String) : []).sort().join(',');
    default: return clean(formatAnswer(q, answer)).toLowerCase().replace(/\s+/g, '');
  }
}

/** The options a choice question always shows in its chart, even with no votes: [{ key, answer }]. */
function fixedBuckets(q) {
  if (q.type === 'mcq' || q.type === 'imagechoice') return (Array.isArray(q.options) ? q.options : []).map((o) => ({ key: String(o.id), answer: o.id }));
  if (q.type === 'truefalse') return [{ key: 'true', answer: true }, { key: 'false', answer: false }];
  return [];
}

/**
 * The answer distribution of one question, anonymous. `answers` is the list from liveResults ([{ answer }]).
 * -> { total, answered, unanswered?, buckets: [{ key, label, count, share, correct }], correctCount, correctShare, common: [...wrong buckets, most first] }
 * `joined` is how many students are in the session, so "did not answer" can be shown.
 */
export function distribution(q, answers, joined = 0) {
  const list = (Array.isArray(answers) ? answers : []).filter((a) => a && a.answer !== undefined && a.answer !== null);
  const map = new Map();
  for (const f of fixedBuckets(q)) map.set(f.key, { key: f.key, rep: f.answer, count: 0 });
  for (const a of list) {
    let k;
    try { k = bucketKey(q, a.answer); } catch { continue; }
    if (!k) continue;
    if (!map.has(k)) map.set(k, { key: k, rep: a.answer, count: 0 });
    map.get(k).count += 1;
  }
  const answered = list.length;
  let correctCount = 0;
  const buckets = [...map.values()].map((b) => {
    const g = gradeLive(q, b.rep);
    const label = clean(formatAnswer(q, b.rep)) || '—';
    if (g.correct) correctCount += b.count;
    return { key: b.key, label, count: b.count, share: answered ? b.count / answered : 0, correct: g.correct, fraction: g.fraction };
  });
  const fixed = fixedBuckets(q).length > 0;
  if (!fixed) buckets.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const common = buckets.filter((b) => !b.correct && b.count > 0).sort((a, b) => b.count - a.count).slice(0, 5);
  const total = Math.max(joined, answered);
  return {
    total, answered, unanswered: Math.max(0, total - answered), buckets, correctCount,
    correctShare: answered ? correctCount / answered : 0, common, answerText: correctAnswerText(q),
  };
}

/* ---------------------------------------------------------------- scores */

/**
 * Scores from the raw answers of every question. Points come from the question's grading (partial credit counts).
 * `joined` is [{ email, name, team }]; `answersByIndex` { [index]: [{ email, answer, at? }] }; only questions up to
 * `upTo` (inclusive, default all) count, so a score is never shown for a question that is still open.
 * -> players [{ email, name, team, points, correct, answered }] best first.
 */
export function playerScores(questions, answersByIndex, joined, { upTo = Infinity } = {}) {
  const by = new Map();
  for (const j of Array.isArray(joined) ? joined : []) by.set(j.email, { email: j.email, name: j.name, team: j.team, points: 0, correct: 0, answered: 0 });
  questions.forEach((q, i) => {
    if (i > upTo) return;
    for (const a of (answersByIndex && answersByIndex[i]) || []) {
      const p = by.get(a.email) || (by.set(a.email, { email: a.email, name: a.name || a.email, team: a.team ?? -1, points: 0, correct: 0, answered: 0 }), by.get(a.email));
      const g = gradeLive(q, a.answer);
      if (!g.answered) continue;
      p.answered += 1;
      p.points += g.points;
      if (g.correct) p.correct += 1;
    }
  });
  return [...by.values()].map((p) => ({ ...p, points: Math.round(p.points * 100) / 100 }))
    .sort((a, b) => b.points - a.points || b.correct - a.correct || a.name.localeCompare(b.name));
}

/** Team scores: average points per member (so a bigger team has no edge), with the total and member count. */
export function teamScores(players, teamCount) {
  const out = [];
  for (let t = 0; t < teamCount; t++) {
    const m = players.filter((p) => p.team === t);
    const points = m.reduce((s, p) => s + p.points, 0);
    out.push({ team: t, name: teamName(t), members: m.length, points: Math.round(points * 100) / 100, average: m.length ? Math.round((points / m.length) * 100) / 100 : 0 });
  }
  return out.sort((a, b) => b.average - a.average || b.points - a.points || a.team - b.team);
}

/** How many students are in each team: [n, n, ...] for the lobby. */
export function teamCounts(joined, teamCount) {
  const n = Array.from({ length: teamCount }, () => 0);
  for (const j of Array.isArray(joined) ? joined : []) if (j.team >= 0 && j.team < teamCount) n[j.team] += 1;
  return n;
}

/** Final summary numbers for the end-of-session screen: per question share correct, plus the toughest question. */
export function sessionSummary(questions, answersByIndex, joined) {
  const rows = questions.map((q, i) => {
    const d = distribution(q, (answersByIndex && answersByIndex[i]) || [], joined.length);
    return { index: i, id: q.id, text: String(q.text || '').slice(0, 140), answered: d.answered, correctShare: d.correctShare, type: q.type };
  });
  const scored = rows.filter((r) => r.answered > 0);
  const hardest = scored.length ? scored.reduce((a, b) => (b.correctShare < a.correctShare ? b : a)) : null;
  const avg = scored.length ? scored.reduce((s, r) => s + r.correctShare, 0) / scored.length : 0;
  return { rows, hardest, averageCorrect: avg, students: joined.length };
}

/* ---------------------------------------------------------------- student side records */

const recKey = (email, sessionId) => `live:${String(email || '').toLowerCase()}:${sessionId}`;

/** What this device remembers of the student's answers in a session: { [index]: { points, possible, correct, qid } }. */
export function readLiveRecord(email, sessionId) {
  const v = load(recKey(email, sessionId), null);
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

/**
 * Remember the student's graded result for one revealed question. In a check for understanding it also becomes
 * evidence for their skills (one event per tag of the question, keyed so a reload never counts twice).
 */
export function recordLiveResult({ email, sessionId, mode, index, question, answer, at = Date.now() }) {
  if (!email || !sessionId || !question) return null;
  const g = gradeLive(question, answer);
  const rec = readLiveRecord(email, sessionId);
  rec[index] = { qid: question.id, points: g.points, possible: g.possible, correct: g.correct, answered: g.answered };
  save(recKey(email, sessionId), rec);
  if (mode === 'cfu' && g.answered && !g.needsGrading) {
    const tags = Array.isArray(question.tags) ? question.tags.filter((t) => typeof t === 'string' && t) : [];
    if (tags.length) {
      recordEvents(email, tags.map((tag) => ({ tag, correct: g.fraction, at, source: 'test', key: `live:${sessionId}:${question.id}:${tag}`, q: `live:${question.id}` })));
      const names = question.tagNames && typeof question.tagNames === 'object' ? question.tagNames : null;
      if (names) {
        const store = readStore(email);
        let changed = false;
        for (const t of tags) if (names[t] && !(store.names[t] && store.names[t].name)) { store.names[t] = { name: String(names[t].name), color: names[t].color || 'gray' }; changed = true; }
        if (changed) save(storeKey(email), store);
      }
    }
  }
  return g;
}

/** "3 of 5 correct" style totals from a stored record. */
export function recordTotals(rec) {
  const rows = Object.values(rec || {});
  return { answered: rows.filter((r) => r.answered).length, correct: rows.filter((r) => r.correct).length, points: rows.reduce((s, r) => s + (r.points || 0), 0), possible: rows.reduce((s, r) => s + (r.possible || 0), 0), questions: rows.length };
}
