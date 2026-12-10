// Mastery data for the app: the student's evidence log (this device), the adaptive practice set builder, and the
// teacher's class heat map (computed in the browser from the results the Sheet already returns).
// Every function resolves and never throws. There is no backend action: students' per-question work is read from
// what the browser already holds, teachers' from `getResults`.
//
// Student store  key `mastery:<email>` -> { events, ingested: { [submissionId]: 1 }, names: { [tag]: { name, color } },
//                codes: { [CODE]: { title, single, submitted } } }
//   events: see js/lib/mastery.js (test, practice and game evidence). Capped at 3000, oldest dropped.

import { load, save, keys, remove } from './storage.js';
import { getLocalResults } from './submit.js';
import { listAttempts, progressKey, showsCorrectness } from './attempt.js';
import { loadTest } from './tests.js';
import { instantiateTest } from './instantiate.js';
import { normalizeTest } from './schema.js';
import { gradeQuestion } from './grading.js';
import { getIdToken } from './auth.js';
import { recalledTagIndex } from './tag-stats.js';
import { resolve as resolveTag, tagDefsFor } from './tags.js';
import { adminCall, publishTest, saveAssignment } from './api.js';
import { isManual } from './modes/common.js';
import { buildPool, difficultyOf, SESSION_LENGTH } from './modes/adaptive.js';
import {
  makeEvent, evidenceFromResults, masteryFromEvents, questionHistory, practiceStreak, stuckSkills, workOnNext, toMs,
} from './mastery.js';

export const ADAPTIVE_PREFIX = 'ADAPTIVE-';
const EVENT_CAP = 3000;
const lc = (e) => String(e || '').trim().toLowerCase();
export const storeKey = (email) => `mastery:${lc(email)}`;
export const isAdaptiveCode = (code) => String(code || '').toUpperCase().startsWith(ADAPTIVE_PREFIX);

/* ---------------------------------------------------------------- local store */

export function readStore(email) {
  const r = load(storeKey(email), null);
  const o = r && typeof r === 'object' && !Array.isArray(r) ? r : {};
  return {
    events: Array.isArray(o.events) ? o.events.filter((e) => e && e.tag) : [],
    ingested: o.ingested && typeof o.ingested === 'object' ? o.ingested : {},
    names: o.names && typeof o.names === 'object' ? o.names : {},
    codes: o.codes && typeof o.codes === 'object' ? o.codes : {},
  };
}

function writeStore(email, s) {
  const events = s.events.length > EVENT_CAP ? s.events.slice(-EVENT_CAP) : s.events;
  return save(storeKey(email), { ...s, events });
}

/** Add events. An event with a `key` replaces the stored one with the same key. Returns how many were stored. */
export function recordEvents(email, events) {
  const list = (Array.isArray(events) ? events : []).map((e) => makeEvent(e)).filter(Boolean);
  if (!email || !list.length) return 0;
  const s = readStore(email);
  const keyed = new Map(list.filter((e) => e.key).map((e) => [e.key, e]));
  const kept = s.events.filter((e) => !(e.key && keyed.has(e.key)));
  s.events = [...kept, ...list].sort((a, b) => a.at - b.at);
  writeStore(email, s);
  return list.length;
}

/** Evidence from an adaptive or other practice session: items are { tag, correct (0|1), q?, review? }. */
export function recordPractice(email, items, { source = 'practice', at = Date.now() } = {}) {
  return recordEvents(email, (Array.isArray(items) ? items : []).map((i) => ({ ...i, source, at })));
}

/* ---------------------------------------------------------------- reading what the device holds */

const testCache = new Map(); // CODE -> Promise<test | null>, for this page load

/** A test by code (bundled or published), cached; null when it cannot be loaded. */
export function loadTestOnce(code, { config, idToken = null } = {}) {
  const c = String(code || '').toUpperCase();
  if (!testCache.has(c)) {
    testCache.set(c, loadTest(c, { config, idToken }).then((r) => r.test).catch(() => { testCache.delete(c); return null; }));
  }
  return testCache.get(c);
}
export const clearTestCache = () => testCache.clear();

const tokenFor = (user) => { try { return user && user.provider === 'google' ? getIdToken() : null; } catch { return null; } };

/** Remember the tag names the app has seen for these tests. */
function learnNames(store, test) {
  const idx = recalledTagIndex(test && test.code);
  for (const q of Array.isArray(test && test.questions) ? test.questions : []) {
    for (const t of Array.isArray(q.tags) ? q.tags : []) if (idx[t] && idx[t].name) store.names[t] = { name: String(idx[t].name), color: idx[t].color || 'gray' };
  }
}

/**
 * Read new evidence from this device into the store: submitted tests (from the saved submissions) and answers saved in
 * unfinished tests and game modes. Returns { added, snapshot }. Safe to call often.
 */
export async function refreshStudentMastery(user, { config, now = Date.now() } = {}) {
  const email = lc(user && user.email);
  if (!email) return { added: 0, snapshot: snapshotFrom(emptyStore(), now) };
  const store = readStore(email);
  const idToken = tokenFor(user);
  const results = getLocalResults().filter((r) => r && r.submission_id && lc(r.student_email) === email);
  const fresh = results.filter((r) => !store.ingested[r.submission_id]);
  const attempts = listAttempts(email).filter((a) => a.code && !isAdaptiveCode(a.code));
  const codes = [...new Set([...results.map((r) => String(r.test_code || '').toUpperCase()), ...attempts.map((a) => String(a.code).toUpperCase())].filter(Boolean))];
  const tests = {};
  await Promise.all(codes.map(async (c) => { const t = await loadTestOnce(c, { config, idToken }); if (t) tests[c] = t; }));

  const submitted = new Set(results.map((r) => String(r.test_code || '').toUpperCase()));
  for (const c of codes) {
    const t = tests[c];
    if (!t) continue;
    store.codes[c] = { title: t.title || c, single: t.singleSubmission === true, submitted: submitted.has(c) || !!(store.codes[c] && store.codes[c].submitted) };
    learnNames(store, t);
  }

  const events = [];
  const ready = fresh.filter((r) => tests[String(r.test_code || '').toUpperCase()]);
  events.push(...evidenceFromResults(ready, tests, { source: 'test' }));
  for (const r of ready) store.ingested[r.submission_id] = 1;
  // A submitted test replaces the progress evidence read from its unfinished attempt.
  const done = new Set(ready.map((r) => String(r.test_code || '').toUpperCase()));
  if (done.size) store.events = store.events.filter((e) => !(e.key && [...done].some((c) => e.key.startsWith(`p:${c}:`))));

  // Unfinished work: what the student answered so far in a test or a game mode, marked by the same rules as the runner.
  for (const a of attempts) {
    const code = String(a.code).toUpperCase();
    const raw = tests[code];
    if (!raw || !showsCorrectness(raw)) continue;
    const rec = load(progressKey(email, a.code), null);
    if (!rec || typeof rec !== 'object' || !rec.answers) continue;
    let inst = raw;
    try { inst = instantiateTest(raw, { email }); } catch { inst = raw; }
    const source = (rec.lastMode || 'study') === 'study' ? 'practice' : 'game';
    const at = Number(rec.updatedAt) || now;
    for (const q of inst.questions || []) {
      const ans = rec.answers[q.id];
      if (ans === undefined || isManual(q) || !Array.isArray(q.tags) || !q.tags.length) continue;
      let ok = null;
      try { const g = gradeQuestion(q, ans, { hintUsed: Array.isArray(rec.hints) && rec.hints.includes(q.id) }); ok = g.needsGrading ? null : g.isCorrect ? 1 : 0; } catch { ok = null; }
      if (ok === null) continue;
      for (const tag of q.tags) events.push(makeEvent({ tag, correct: ok, at, source, q: `${code}:${q.id}`, key: `p:${code}:${q.id}:${tag}` }));
    }
  }

  const clean = events.filter(Boolean);
  if (clean.length || fresh.length) {
    const keyed = new Map(clean.filter((e) => e.key).map((e) => [e.key, e]));
    store.events = [...store.events.filter((e) => !(e.key && keyed.has(e.key))), ...clean].sort((a, b) => a.at - b.at);
  }
  writeStore(email, store);
  return { added: clean.length, snapshot: snapshotFrom(store, now) };
}

const emptyStore = () => ({ events: [], ingested: {}, names: {}, codes: {} });

function snapshotFrom(store, now) {
  const mastery = masteryFromEvents(store.events, now);
  for (const [tag, e] of Object.entries(mastery)) { const n = store.names[tag]; e.name = (n && n.name) || ''; }
  return {
    events: store.events, mastery, history: questionHistory(store.events), names: store.names, codes: store.codes,
    streak: practiceStreak(store.events, now), next: workOnNext(mastery, now), stuck: stuckSkills(mastery, now),
  };
}

/** Mastery from what is stored now (no loading). */
export function studentSnapshot(email, now = Date.now()) { return snapshotFrom(readStore(email), now); }

/** The display name of a skill: the stored name, else the app's tag index, else "Unknown tag". */
export function skillName(tag, names = {}) {
  const n = names[tag] && names[tag].name;
  return n || 'Unknown tag';
}

/* ---------------------------------------------------------------- adaptive practice set */

/** Where a pooled question came from: ids of a mixed practice set are `CODE~questionId`. */
export function originKey(testCode, id) {
  const s = String(id);
  const i = s.indexOf('~');
  return i > 0 ? `${s.slice(0, i)}:${s.slice(i + 1)}` : `${testCode}:${s}`;
}

const focusByCode = new Map();
/** The tag a mixed practice set focuses on ('' = weakest skills). */
export const adaptiveFocus = (test) => (test && (test.adaptiveTag || focusByCode.get(String(test.code).toUpperCase()))) || '';

/** Remove unfinished mixed practice records for this student (they are not real tests). Keeps `except`. */
export function purgeAdaptiveRecords(email, except = '') {
  for (const k of keys(`progress:${email}:${ADAPTIVE_PREFIX}`)) if (!except || !k.endsWith(`:${except}`)) remove(k);
}

/**
 * A practice set for one skill or the weakest skills, from tests this student can already open: tests they submitted, and
 * unfinished tests that are not single-submission. -> { test, count } or { test: null, reason }.
 */
export async function buildAdaptiveTest(user, { tag = '', config, now = Date.now() } = {}) {
  const email = lc(user && user.email);
  if (!email) return { test: null, reason: 'Sign in to practise' };
  const { snapshot } = await refreshStudentMastery(user, { config, now });
  const idToken = tokenFor(user);
  const codes = Object.entries(snapshot.codes).filter(([, c]) => c.submitted || !c.single).map(([code]) => code);
  const all = [];
  for (const code of codes) {
    const raw = await loadTestOnce(code, { config, idToken });
    if (!raw) continue;
    let inst = raw;
    try { inst = instantiateTest(raw, { email }); } catch { inst = raw; }
    for (const q of inst.questions || []) {
      if (isManual(q) || !Array.isArray(q.tags) || !q.tags.length) continue;
      const { section, ...rest } = q;
      all.push({ ...rest, id: `${code}~${q.id}` });
    }
  }
  const diff = (q) => difficultyOf(q, snapshot.history[originKey('', q.id)]);
  let chosen = buildPool(all, snapshot.mastery, { tag, now, difficulty: diff });
  if (chosen.length < SESSION_LENGTH) {
    const have = new Set(chosen.map((q) => q.id));
    chosen = [...chosen, ...buildPool(all.filter((q) => !have.has(q.id)), snapshot.mastery, { now, difficulty: diff, limit: SESSION_LENGTH - chosen.length })];
  }
  if (chosen.length < 3) return { test: null, reason: tag ? 'There are not enough questions on this skill yet. Try a test that covers it first.' : 'There are not enough tagged questions yet. Finish a test first.' };
  purgeAdaptiveRecords(email);
  const code = `${ADAPTIVE_PREFIX}${now.toString(36).toUpperCase()}`;
  const name = tag ? skillName(tag, snapshot.names) : '';
  const test = normalizeTest({
    code, title: name ? `Practice: ${name}` : 'Adaptive practice', description: '', gameMode: true, showResults: true, showCorrectAnswers: true,
    gameOptions: { games: ['adaptive'], untimed: true }, adaptiveTag: tag || '', questions: chosen,
  });
  focusByCode.set(code, tag || '');
  return { test, count: chosen.length };
}

/* ---------------------------------------------------------------- teacher side */

/**
 * Class heat map data. `rows` are normalized submissions (normalizeRow), `testFor(code)` gives the test or null,
 * `emails` the students of the class. -> { skills: [{ tag, name }], students: [{ email, name, cells: { [tag]: entry } }] }
 * Skills are ordered by how many students are not yet Proficient; students by name.
 */
export function classHeatmap(rows, testFor, students, now = Date.now()) {
  const wanted = new Map((students || []).map((s) => [lc(s.email), s]));
  const byStudent = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const em = lc(r && r.student_email);
    if (!em || (wanted.size && !wanted.has(em)) || r.status === 'extra') continue;
    if (!byStudent.has(em)) byStudent.set(em, []);
    byStudent.get(em).push(r);
  }
  const out = [];
  const tagCount = new Map();
  for (const [em, s] of wanted.size ? wanted : new Map([...byStudent.keys()].map((e) => [e, { email: e, name: '' }]))) {
    const mine = byStudent.get(em) || [];
    const tests = {};
    for (const r of mine) { const t = testFor(r.test_code); if (t) tests[r.test_code] = t; }
    const events = evidenceFromResults(mine.map((r) => ({ ...r, responses: r.responses })), tests, { source: 'test' });
    const cells = masteryFromEvents(events, now);
    for (const tag of Object.keys(cells)) tagCount.set(tag, (tagCount.get(tag) || 0) + (cells[tag].level === 'developing' ? 1 : 0));
    out.push({ email: em, name: (s && s.name) || mine.find((r) => r.student_name)?.student_name || em, cells });
  }
  const skills = [...tagCount.keys()].sort((a, b) => (tagCount.get(b) - tagCount.get(a)) || a.localeCompare(b)).map((tag) => ({ tag, name: resolveTag([tag])[0].name }));
  out.sort((a, b) => a.name.localeCompare(b.name) || a.email.localeCompare(b.email));
  return { skills, students: out };
}

/**
 * Recent wrong answers of some students on one skill, newest first: [{ email, name, code, at, text, given, correct }].
 */
export function wrongAnswers(rows, testFor, tag, emails, limit = 40) {
  const want = new Set((emails || []).map(lc));
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const em = lc(r && r.student_email);
    if (!em || (want.size && !want.has(em)) || r.status === 'extra') continue;
    const t = testFor(r.test_code);
    const ids = new Set((t && t.questions || []).filter((q) => Array.isArray(q.tags) && q.tags.includes(tag)).map((q) => String(q.id)));
    if (!ids.size) continue;
    const grades = r.grades && typeof r.grades === 'object' ? r.grades : {};
    for (const x of Array.isArray(r.responses) ? r.responses : []) {
      if (!x || !ids.has(String(x.questionId)) || x.needsGrading) continue;
      const possible = Number(x.pointsPossible) || 0;
      const earned = grades[x.questionId] != null ? Number(grades[x.questionId]) : Number(x.pointsEarned) || 0;
      if (possible <= 0 || earned >= possible) continue;
      out.push({ email: em, name: r.student_name || em, code: r.test_code, at: toMs(r.timestamp), text: String(x.questionText || ''), given: String(x.givenAnswerText ?? ''), correct: String(x.correctAnswerText ?? '') });
    }
  }
  return out.sort((a, b) => b.at - a.at).slice(0, limit);
}

/* ---------------------------------------------------------------- targeted practice (teacher) */

export const PRACTICE_SIZE = 10;
const normText = (q) => String((q && q.text) || '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Auto-graded questions that carry `tag`, from tests and bank questions, without duplicates (same text), at most `size`. */
export function practiceQuestions(tag, sources, size = PRACTICE_SIZE) {
  const seen = new Set();
  const out = [];
  for (const q of Array.isArray(sources) ? sources : []) {
    if (!q || isManual(q) || !Array.isArray(q.tags) || !q.tags.includes(tag)) continue;
    const key = normText(q) || JSON.stringify(q);
    if (seen.has(key)) continue;
    seen.add(key);
    const { section, ...rest } = q;
    out.push({ ...rest, id: `p${out.length + 1}` });
    if (out.length >= size) break;
  }
  return out;
}

/** The practice test for one skill. `now` makes the code. */
export function practiceTest(tag, name, questions, now = Date.now()) {
  const code = `PR${now.toString(36).toUpperCase().slice(-6)}${Math.floor(Math.random() * 36).toString(36).toUpperCase()}`;
  return normalizeTest({
    code, title: `Practice: ${name}`, description: `Extra practice on ${name}.`, gameMode: true, showResults: true, showCorrectAnswers: true,
    singleSubmission: false, questions,
  });
}

/**
 * Make a practice test for a skill from the questions teachers already have (loaded tests and the bank), publish it and assign
 * it to the class as optional practice. Assignments belong to a class, so the students it is meant for are named in the instructions.
 * -> { ok: true, code, count, assignment } | { ok: false, error }
 */
export async function createPracticeAssignment({ gasUrl, adminKey, classId, tag, name, students = [], tests = [], now = Date.now() } = {}) {
  if (!classId) return { ok: false, error: 'Choose a class first' };
  const bank = await adminCall('listBank', {}, { gasUrl, adminKey });
  const bankQs = bank.ok && Array.isArray(bank.data.items) ? bank.data.items.map((i) => i && i.question).filter(Boolean) : [];
  const fromTests = (Array.isArray(tests) ? tests : []).flatMap((t) => (t && Array.isArray(t.questions) ? t.questions : []));
  const questions = practiceQuestions(tag, [...fromTests, ...bankQs]);
  if (!questions.length) return { ok: false, error: 'No auto-graded questions carry this skill yet' };
  const test = practiceTest(tag, name, questions, now);
  const pub = await publishTest(test, { gasUrl, adminKey, tagDefs: tagDefsFor(test) });
  if (!pub.ok) return { ok: false, error: pub.error || 'Could not publish the practice test' };
  const who = students.map((s) => s.name || s.email).filter(Boolean);
  const instructions = `Practice on ${name}.${who.length ? ` Suggested for: ${who.join(', ')}.` : ''}`.slice(0, 1900);
  const r = await saveAssignment({ gasUrl, adminKey, assignment: { classId, testCode: test.code, title: test.title, instructions, required: false, lateAllowed: true, modes: [] } });
  if (!r.ok) return { ok: false, error: r.error || 'Could not create the assignment', code: test.code };
  return { ok: true, code: test.code, count: questions.length, assignment: r.data.assignment || null };
}
