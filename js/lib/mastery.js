// Mastery by skill. Pure model, no DOM, no network.
//
// A skill is a tag id (js/lib/tags.js; NGSS standards are tags too). Evidence comes from graded work:
//   event = { tag, correct (0..1), at (ms), source: 'test' | 'practice' | 'game', weight, q?, key?, review? }
//
//   evidenceFromResults(results, tests, opts)  graded submissions -> events (tests weigh 1)
//   masteryFromEvents(events, now)             events -> { [tag]: entry }
//   masteryFromResults(results, tests, tagIndex, now)   the two together
//   nextReview(entry)                          when a Proficient / Mastered skill is due again (spaced repetition)
//
// entry = { level, score, n, last, due, days, reviews, firstAt }
//   score   time-weighted accuracy 0..1: each item counts weight * 0.5^(age / 21 days), so recent work matters most
//   n       items of evidence (not decayed)
//   level   'none' (no evidence) | 'developing' | 'proficient' | 'mastered'
//   last    time of the newest evidence (ms); due: when to practise it again (ms) or null; days: distinct days of evidence
//   reviews successful reviews in a row (drives the 1, 3, 7, 21 day spacing)

export const HALF_LIFE_DAYS = 21;
export const DAY_MS = 86400000;
export const LEVELS = ['none', 'developing', 'proficient', 'mastered'];
export const LEVEL_LABELS = { none: 'Not started', developing: 'Developing', proficient: 'Proficient', mastered: 'Mastered' };
export const SOURCE_WEIGHT = { test: 1, practice: 0.5, game: 0.5 };
export const THRESHOLDS = {
  proficient: { score: 0.6, n: 3 },
  mastered: { score: 0.85, n: 5, days: 2 },
};
/** Days to wait after the 1st, 2nd, 3rd and later successful review. Before any review: 1 day. */
export const REVIEW_DAYS = [1, 3, 7, 21];
/** A review day counts as a success at this accuracy or better, and as a miss below FAIL. */
export const REVIEW_PASS = 0.6;

const num = (v, d = 0) => { const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); return Number.isFinite(n) ? n : d; };
const clamp01 = (n) => Math.min(1, Math.max(0, n));

/** Milliseconds from a number or a date string; 0 when unreadable. */
export function toMs(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
}

/** Calendar day key of a time (UTC, so every device agrees). */
const dayKey = (ms) => Math.floor(ms / DAY_MS);

/** One clean evidence event, or null when it has no tag. */
export function makeEvent({ tag, correct, at, source = 'practice', weight, q, key, review } = {}) {
  if (!tag || typeof tag !== 'string') return null;
  const src = Object.prototype.hasOwnProperty.call(SOURCE_WEIGHT, source) ? source : 'practice';
  const w = weight != null && Number(weight) > 0 ? Number(weight) : SOURCE_WEIGHT[src];
  const ev = { tag, correct: clamp01(num(correct)), at: toMs(at) || 0, source: src, weight: w };
  if (q != null && q !== '') ev.q = String(q);
  if (key != null && key !== '') ev.key = String(key);
  if (review === true) ev.review = true;
  return ev;
}

/** Test lookup from an object { CODE: test }, a Map, or an array of tests. */
function testLookup(tests) {
  if (tests instanceof Map) return (code) => tests.get(code) || tests.get(String(code).toUpperCase()) || null;
  if (Array.isArray(tests)) { const m = new Map(tests.filter(Boolean).map((t) => [String(t.code || '').toUpperCase(), t])); return (code) => m.get(String(code || '').toUpperCase()) || null; }
  const o = tests && typeof tests === 'object' ? tests : {};
  return (code) => o[code] || o[String(code || '').toUpperCase()] || null;
}

/** question id -> tag ids for a test. */
function questionTags(test) {
  const out = new Map();
  for (const q of Array.isArray(test?.questions) ? test.questions : []) {
    const ids = Array.isArray(q?.tags) ? q.tags.filter((x) => typeof x === 'string' && x) : [];
    if (ids.length && q.id != null) out.set(String(q.id), ids);
  }
  return out;
}

/**
 * Events from graded submissions. A result is { test_code | code | testCode, submitted_at | timestamp | at, responses: [{ questionId,
 * pointsEarned, pointsPossible, needsGrading }], grades?: { [questionId]: points } }. A question with several tags counts toward
 * each. A teacher-graded answer with no grade yet is left out.
 */
export function evidenceFromResults(results, tests, { source = 'test', keyPrefix = '' } = {}) {
  const find = testLookup(tests);
  const out = [];
  for (const r of Array.isArray(results) ? results : []) {
    if (!r) continue;
    const code = String(r.test_code || r.testCode || r.code || '');
    const test = find(code);
    if (!test) continue;
    const byQ = questionTags(test);
    if (!byQ.size) continue;
    const at = toMs(r.submitted_at ?? r.timestamp ?? r.at ?? r.submittedAt);
    const grades = r.grades && typeof r.grades === 'object' ? r.grades : {};
    const rows = Array.isArray(r.responses) ? r.responses : Array.isArray(r.auto_responses) ? r.auto_responses : [];
    for (const row of rows) {
      if (!row || row.questionId == null) continue;
      const tags = byQ.get(String(row.questionId));
      if (!tags) continue;
      const graded = grades[row.questionId] != null && grades[row.questionId] !== '' ? num(grades[row.questionId], null) : null;
      if (row.needsGrading && graded === null) continue;
      const possible = num(row.pointsPossible);
      if (possible <= 0) continue;
      const earned = Math.min(possible, Math.max(0, graded !== null ? graded : num(row.pointsEarned)));
      for (const tag of tags) {
        const ev = makeEvent({ tag, correct: earned / possible, at, source, q: `${code}:${row.questionId}`, key: keyPrefix ? `${keyPrefix}${r.submission_id || at}:${row.questionId}:${tag}` : undefined });
        if (ev) out.push(ev);
      }
    }
  }
  return out;
}

/** The level for an evidence summary. */
export function levelFor({ score, n, days }) {
  if (!(n > 0)) return 'none';
  const m = THRESHOLDS.mastered;
  if (score >= m.score && n >= m.n && days >= m.days) return 'mastered';
  const p = THRESHOLDS.proficient;
  if (score >= p.score && n >= p.n) return 'proficient';
  return 'developing';
}

/** Days to wait after `reviews` successful reviews in a row. */
export const reviewGap = (reviews) => REVIEW_DAYS[Math.min(Math.max(0, Math.floor(num(reviews))), REVIEW_DAYS.length - 1)];

/**
 * When a skill is due for practice (ms) or null for a skill with no evidence.
 * A Developing skill is always due (now = its last evidence). Proficient and Mastered skills come back 1, 3, 7, then 21 days
 * after the last evidence, as the run of successful reviews grows.
 */
export function nextReview(entry) {
  if (!entry || !entry.level || entry.level === 'none' || !(entry.last > 0)) return null;
  if (entry.level === 'developing') return entry.last;
  return entry.last + reviewGap(entry.reviews) * DAY_MS;
}

export const isDue = (entry, now = Date.now()) => { const d = nextReview(entry); return d != null && d <= now; };

/** Successful reviews in a row: day by day over `review` events, a day at REVIEW_PASS or better adds one, a worse day resets. */
function reviewRun(events) {
  const days = new Map();
  for (const e of events) if (e.review) { const k = dayKey(e.at); const d = days.get(k) || { c: 0, n: 0 }; d.c += e.correct * e.weight; d.n += e.weight; days.set(k, d); }
  let run = 0;
  for (const k of [...days.keys()].sort((a, b) => a - b)) run = days.get(k).c / days.get(k).n >= REVIEW_PASS ? run + 1 : 0;
  return run;
}

/** Entries by tag from events. `now` is ms. */
export function masteryFromEvents(events, now = Date.now()) {
  const by = new Map();
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || !e.tag) continue;
    if (!by.has(e.tag)) by.set(e.tag, []);
    by.get(e.tag).push(e);
  }
  const out = {};
  for (const [tag, list] of by) {
    list.sort((a, b) => a.at - b.at);
    let num0 = 0; let den = 0; let last = 0; let first = Infinity;
    const days = new Set();
    for (const e of list) {
      const age = Math.max(0, (now - e.at) / DAY_MS);
      const w = num(e.weight, 1) * 0.5 ** (age / HALF_LIFE_DAYS);
      num0 += w * e.correct; den += w;
      last = Math.max(last, e.at); first = Math.min(first, e.at);
      days.add(dayKey(e.at));
    }
    const score = den > 0 ? num0 / den : 0;
    const entry = { level: levelFor({ score, n: list.length, days: days.size }), score: Math.round(score * 1000) / 1000, n: list.length, last, due: null, days: days.size, reviews: reviewRun(list), firstAt: first };
    entry.due = nextReview(entry);
    out[tag] = entry;
  }
  return out;
}

/**
 * Mastery per skill from graded submissions: `{ [tag]: { level, score, n, last, due, ... } }`.
 * `tagIndex` ({ id: { name } }, optional) adds `name` to each entry that it knows.
 */
export function masteryFromResults(results, tests, tagIndex, now = Date.now()) {
  const m = masteryFromEvents(evidenceFromResults(results, tests), now);
  if (tagIndex && typeof tagIndex === 'object') for (const [tag, e] of Object.entries(m)) { const n = tagIndex[tag]?.name; if (typeof n === 'string' && n) e.name = n; }
  return m;
}

/** Entries as a sorted list: lowest score first among due or developing skills. */
export function workOnNext(mastery, now = Date.now(), limit = 5) {
  return Object.entries(mastery || {})
    .filter(([, e]) => e.level === 'developing' || (e.level !== 'none' && isDue(e, now)))
    .sort((a, b) => (a[1].level === 'developing' ? 0 : 1) - (b[1].level === 'developing' ? 0 : 1) || a[1].score - b[1].score || a[0].localeCompare(b[0]))
    .slice(0, limit).map(([tag, e]) => ({ tag, ...e }));
}

/** Per question share of right answers from events carrying `q`: { [q]: { n, correct, pct } }. */
export function questionHistory(events) {
  const out = {};
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || !e.q) continue;
    const h = out[e.q] || { n: 0, correct: 0, pct: 0 };
    h.n += 1; h.correct += e.correct; h.pct = h.correct / h.n;
    out[e.q] = h;
  }
  return out;
}

/** How a level changed: 'up' | 'down' | 'same' (a missing entry counts as 'none'). */
export function levelChange(before, after) {
  const a = LEVELS.indexOf(before?.level || 'none');
  const b = LEVELS.indexOf(after?.level || 'none');
  return b > a ? 'up' : b < a ? 'down' : 'same';
}

/** Skills that stayed Developing for at least `days` days (first evidence that long ago): the cue to suggest tutoring. */
export function stuckSkills(mastery, now = Date.now(), days = 14) {
  return Object.entries(mastery || {}).filter(([, e]) => e.level === 'developing' && e.firstAt > 0 && now - e.firstAt >= days * DAY_MS).map(([tag]) => tag);
}

/** Streak of consecutive days with evidence, counting back from today (or yesterday). */
export function practiceStreak(events, now = Date.now()) {
  const days = new Set((Array.isArray(events) ? events : []).filter((e) => e && e.at > 0).map((e) => dayKey(e.at)));
  let d = dayKey(now);
  if (!days.has(d)) d -= 1;
  let n = 0;
  while (days.has(d)) { n += 1; d -= 1; }
  return n;
}
