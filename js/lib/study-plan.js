// Study hub logic. Pure: no DOM, no network, no storage.
//
//   buildPlan({ topics, mastery, today, testDate, minutesPerDay })   a day-by-day plan up to a test
//   planProgress(plan, done)                                         how much of a plan is ticked off
//   pickPracticeQuestions(pool, tags, opts)                          questions for a timed practice test
//   mistakesFromResults(results, tests, opts)                        missed questions for the mistake notebook
//   mergeNotebook / setNote / markFixed / notebookItems              the notebook (a plain object, see below)
//   reviewSheet({ ... })                                             what the printable review sheet shows
//   minutesSince / goalProgress / studyStreak                        weekly minutes goal and streak from a session log
//
// Dates: a day is an integer (days since 1970-01-01). A 'YYYY-MM-DD' string is read as that calendar day; a number
// or Date is read in the device's local calendar. Topics are skills (tag ids, see js/lib/mastery.js).

export const DAY_MS = 86400000;
export const TASK_MIN = 10;
export const MAX_PLAN_DAYS = 14;
export const DEFAULT_MINUTES = 30;
export const DEFAULT_GOAL = 120;
/** A skill below this score is "weak" and gets practice first. */
export const WEAK_BELOW = 0.6;
/** Score assumed for a skill with no evidence yet: between weak and proficient, so known weak skills still come first. */
export const UNKNOWN_SCORE = 0.5;

const WEAK_CYCLE = ['practice', 'flashcards', 'practice', 'review'];
const STRONG_CYCLE = ['review', 'flashcards', 'practice'];
export const TASK_LABELS = { practice: 'Practice questions', flashcards: 'Flashcards', review: 'Review mistakes', 'practice-test': 'Practice test' };

const num = (v, d = 0) => { const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); return Number.isFinite(n) ? n : d; };

/** Day number of a 'YYYY-MM-DD' string, a ms timestamp or a Date; null when unreadable. */
export function toDay(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return Math.floor(Date.UTC(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10)) / DAY_MS);
  const t = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}
/** 'YYYY-MM-DD' for a day number. */
export const dayString = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);

const scoreOf = (mastery, tag) => {
  const e = mastery && mastery[tag];
  return !e || e.level === 'none' || !(e.n > 0 || e.score > 0) ? UNKNOWN_SCORE : num(e.score, UNKNOWN_SCORE);
};

/**
 * A day-by-day plan from `today` to the test.
 *   topics   [{ tag, name }] on the test
 *   mastery  { [tag]: { level, score, n } } (js/lib/mastery.js); a missing skill counts as not started
 * Rules: the last day before the test is a practice test; the other days hold up to `minutesPerDay / 10` tasks each,
 * weakest skills first, a skill comes back after a gap that grows (1, 2, 3 days), and a skill's tasks rotate through
 * practice, flashcards and review. A test more than 14 days away gets the last 14 days.
 * -> { days: [{ date, offset, kind: 'study' | 'practice-test', minutes, tasks: [{ id, type, tag, name, minutes }] }],
 *      daysLeft, startsLate, minutesPerDay, reason? }
 */
export function buildPlan({ topics = [], mastery = {}, today, testDate, minutesPerDay = DEFAULT_MINUTES, maxDays = MAX_PLAN_DAYS } = {}) {
  const t0 = toDay(today == null ? Date.now() : today);
  const t1 = toDay(testDate);
  const minutes = Math.min(240, Math.max(TASK_MIN, Math.round(num(minutesPerDay, DEFAULT_MINUTES))));
  if (t0 == null || t1 == null) return { days: [], daysLeft: null, startsLate: false, minutesPerDay: minutes, reason: 'no_date' };
  const daysLeft = t1 - t0;
  if (daysLeft < 0) return { days: [], daysLeft, startsLate: false, minutesPerDay: minutes, reason: 'past' };

  const seen = new Set();
  let list = (Array.isArray(topics) ? topics : []).filter((t) => t && t.tag && !seen.has(t.tag) && seen.add(t.tag)).map((t) => ({ tag: t.tag, name: t.name || '', score: scoreOf(mastery, t.tag) }));
  if (!list.length) list = [{ tag: '', name: 'Your weakest skills', score: UNKNOWN_SCORE }];
  const byWeakness = (a, b) => a.score - b.score || a.tag.localeCompare(b.tag);

  const studyDays = Math.max(1, Math.min(daysLeft, maxDays));
  const first = daysLeft === 0 ? t0 : t1 - studyDays;
  const perDay = Math.max(1, Math.floor(minutes / TASK_MIN));
  const taskMinutes = Math.floor(minutes / perDay);
  const days = [];
  const state = new Map(list.map((t) => [t.tag, { due: 0, visits: 0 }]));
  const mk = (date, i, task) => ({ id: `${dayString(date)}:${i}`, ...task });

  for (let i = 0; i < studyDays; i += 1) {
    const date = first + i;
    const last = i === studyDays - 1;
    if (last) {
      days.push({ date: dayString(date), offset: date - t0, kind: 'practice-test', minutes, tasks: [mk(date, 0, { type: 'practice-test', tag: '', name: TASK_LABELS['practice-test'], minutes })] });
      break;
    }
    const ranked = [...list].sort((a, b) => {
      const da = state.get(a.tag).due <= i ? 0 : 1; const db = state.get(b.tag).due <= i ? 0 : 1;
      return da - db || byWeakness(a, b);
    }).slice(0, perDay);
    const tasks = ranked.map((t, k) => {
      const s = state.get(t.tag);
      const cycle = t.score < WEAK_BELOW ? WEAK_CYCLE : STRONG_CYCLE;
      const type = cycle[s.visits % cycle.length];
      s.visits += 1;
      s.due = i + Math.min(1 + s.visits, 4);
      return mk(date, k, { type, tag: t.tag, name: t.name, minutes: taskMinutes });
    });
    days.push({ date: dayString(date), offset: date - t0, kind: 'study', minutes: tasks.reduce((n, t) => n + t.minutes, 0), tasks });
  }
  return { days, daysLeft, startsLate: daysLeft > maxDays, minutesPerDay: minutes };
}

/** { total, done, pct } for a plan and a set / object of ticked task ids. */
export function planProgress(plan, done) {
  const ids = (plan && plan.days ? plan.days : []).flatMap((d) => d.tasks.map((t) => t.id));
  const has = (id) => (done instanceof Set ? done.has(id) : !!(done && done[id]));
  const n = ids.filter(has).length;
  return { total: ids.length, done: n, pct: ids.length ? Math.round((n / ids.length) * 100) : 0 };
}

/* ---------------------------------------------------------------- practice test */

const norm = (q) => String((q && q.text) || '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Questions for a timed practice test: questions that carry at least one of `tags`, no two with the same text, taken in
 * turn from the weakest tag first so every topic is covered. `pool` is a list of question objects with `id` and `tags`;
 * the caller leaves out manually graded ones. `mastery` orders the tags. Ids are kept.
 */
export function pickPracticeQuestions(pool, tags, { size = 10, mastery = {} } = {}) {
  const want = [...new Set((Array.isArray(tags) ? tags : []).filter(Boolean))].sort((a, b) => scoreOf(mastery, a) - scoreOf(mastery, b) || a.localeCompare(b));
  const seen = new Set();
  const lanes = new Map(want.map((t) => [t, []]));
  for (const q of Array.isArray(pool) ? pool : []) {
    if (!q || !Array.isArray(q.tags)) continue;
    const key = norm(q) || String(q.id);
    if (seen.has(key)) continue;
    const tag = want.find((t) => q.tags.includes(t));
    if (!tag) continue;
    seen.add(key);
    lanes.get(tag).push(q);
  }
  const out = [];
  const limit = Math.max(1, Math.floor(num(size, 10)));
  while (out.length < limit && [...lanes.values()].some((l) => l.length)) {
    for (const t of want) { const q = lanes.get(t).shift(); if (q && out.length < limit) out.push(q); }
  }
  return out;
}

/** Minutes for a practice test of `n` questions: 90 seconds each, between 5 and 90. */
export const practiceMinutes = (n) => Math.min(90, Math.max(5, Math.round(num(n) * 1.5)));

/* ---------------------------------------------------------------- mistake notebook */
// notebook = { [key]: { key, code, title, qid, text, given, correct, tags, at, note, fixed } }   key = `${code}:${qid}`

const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

/**
 * Missed questions from graded submissions (js/lib/submit.js payloads or released rows) as notebook items. A question
 * with points left on the table counts; one a teacher still has to grade does not. The correct answer is only kept when
 * `showCorrect(test)` says the student may see it (default: the test shows correct answers).
 */
export function mistakesFromResults(results, tests, { showCorrect } = {}) {
  const find = (code) => (tests instanceof Map ? tests.get(code) : tests && tests[code]) || null;
  const out = [];
  for (const r of Array.isArray(results) ? results : []) {
    if (!r) continue;
    const code = String(r.test_code || r.code || '').toUpperCase();
    const test = find(code);
    const grades = r.grades && typeof r.grades === 'object' ? r.grades : {};
    const allow = typeof showCorrect === 'function' ? showCorrect(test, r) : !test || test.showCorrectAnswers !== false;
    const at = Date.parse(r.submitted_at || r.timestamp || '') || 0;
    const byQ = new Map((test && Array.isArray(test.questions) ? test.questions : []).map((q) => [String(q.id), q]));
    for (const row of Array.isArray(r.responses) ? r.responses : []) {
      if (!row || row.questionId == null) continue;
      const g = grades[row.questionId];
      if (row.needsGrading && (g == null || g === '')) continue;
      const possible = num(row.pointsPossible);
      const earned = g != null && g !== '' ? num(g) : num(row.pointsEarned);
      if (possible <= 0 || earned >= possible) continue;
      const q = byQ.get(String(row.questionId));
      out.push({
        key: `${code}:${row.questionId}`, code, title: String(r.test_title || (test && test.title) || code), qid: String(row.questionId),
        text: clip(row.questionText || (q && q.text), 600), given: clip(row.givenAnswerText, 300), correct: allow ? clip(row.correctAnswerText, 300) : '',
        tags: q && Array.isArray(q.tags) ? q.tags.filter((t) => typeof t === 'string') : [], at, possible, earned,
      });
    }
  }
  return out;
}

/** Add items to a notebook; an item already there keeps the student's note and fixed mark but takes the newer answer. */
export function mergeNotebook(nb, items) {
  const out = { ...(nb && typeof nb === 'object' ? nb : {}) };
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || !it.key) continue;
    const old = out[it.key];
    out[it.key] = old ? { ...old, ...it, note: old.note || '', fixed: old.at >= it.at ? old.fixed === true : false, at: Math.max(old.at || 0, it.at || 0) } : { ...it, note: '', fixed: false };
  }
  return out;
}
export function setNote(nb, key, note) {
  if (!nb || !nb[key]) return nb || {};
  return { ...nb, [key]: { ...nb[key], note: clip(note, 1000) } };
}
export function markFixed(nb, key, fixed = true) {
  if (!nb || !nb[key]) return nb || {};
  return { ...nb, [key]: { ...nb[key], fixed: fixed === true } };
}
/** Notebook entries, newest first; `code` and `tag` narrow them, fixed ones are left out unless asked for. */
export function notebookItems(nb, { code = '', tag = '', includeFixed = false } = {}) {
  return Object.values(nb && typeof nb === 'object' ? nb : {})
    .filter((i) => i && i.key && (!code || i.code === code) && (!tag || (i.tags || []).includes(tag)) && (includeFixed || !i.fixed))
    .sort((a, b) => (b.at || 0) - (a.at || 0) || a.key.localeCompare(b.key));
}

/** The text notes a teacher attached to a test: announcement and text references. -> [{ title, text }] */
export function testNotes(test) {
  const out = [];
  if (test && String(test.announcement || '').trim()) out.push({ title: 'From your teacher', text: String(test.announcement).trim() });
  for (const r of test && Array.isArray(test.references) ? test.references : []) {
    if (r && r.type === 'text' && String(r.content || '').trim()) out.push({ title: String(r.title || 'Reference'), text: String(r.content).trim() });
  }
  return out;
}

/** Content of the printable review sheet: topics, notes and the missed questions of one test. */
export function reviewSheet({ test, items = [], topics = [], mastery = {} } = {}) {
  return {
    code: (test && test.code) || '', title: (test && test.title) || '',
    notes: testNotes(test),
    topics: topics.map((t) => ({ tag: t.tag, name: t.name, score: Math.round(scoreOf(mastery, t.tag) * 100), started: !!(mastery[t.tag] && mastery[t.tag].n > 0) })),
    items: Array.isArray(items) ? items : [],
  };
}

/* ---------------------------------------------------------------- goals and streaks */
// log = [{ at (ms), minutes, code? }]

/** Minutes studied in the last 7 days (rolling). */
export function minutesSince(log, now = Date.now(), days = 7) {
  return Math.round((Array.isArray(log) ? log : []).filter((e) => e && num(e.at) > now - days * DAY_MS && num(e.at) <= now + DAY_MS).reduce((n, e) => n + Math.max(0, num(e.minutes)), 0));
}
export function goalProgress(log, goal = DEFAULT_GOAL, now = Date.now()) {
  const g = Math.max(10, Math.round(num(goal, DEFAULT_GOAL)));
  const minutes = minutesSince(log, now);
  return { minutes, goal: g, pct: Math.min(100, Math.round((minutes / g) * 100)), met: minutes >= g };
}
/** Consecutive days with a study session, counting back from today (or yesterday). */
export function studyStreak(log, now = Date.now()) {
  const days = new Set((Array.isArray(log) ? log : []).filter((e) => e && num(e.minutes) > 0).map((e) => toDay(num(e.at))).filter((d) => d != null));
  let d = toDay(now);
  if (!days.has(d)) d -= 1;
  let n = 0;
  while (days.has(d)) { n += 1; d -= 1; }
  return n;
}
