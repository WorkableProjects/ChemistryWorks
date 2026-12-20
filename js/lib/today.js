// Student home rules, pure (no DOM, no storage, no network, inputs never mutated). Used by js/views/home/*.
//   buildToday      the "Today" strip: what to do now, in priority order, deduplicated, at most 4 (#110 8.1)
//   ecSummary       the extra-credit number for the card, rounded and capped with the ChemSIS rules (#110 8.2)
//   practiceSuggestion  the one topic to practise next (#110 8.3)
//   topicInsights   per-topic averages, "below 70%", trends (#110 8.4)
// Tutoring sessions arrive already read from the ChemSIS record (see js/views/home/data.js); times are ms or ISO strings.

import { toMillis } from './dates.js';
import { roundEc, formatEc } from './sis/ec.js';

const DAY = 86400000;
export const TODAY_LIMIT = 4;
export const EC_MAX = 2;
export const EC_STEP = 0.5;
export const PRACTICE_MIN_ATTEMPTS = 3;
export const INSIGHT_MIN_ITEMS = 3;
export const INSIGHT_THRESHOLD = 70;
export const TREND_DELTA = 2;
export const NOT_ENOUGH = 'Not enough work yet';

/* ------------------------------------------------------------------ dates */

export const toMs = toMillis;
const DONE = new Set(['turned_in', 'graded', 'released']);

/** The due time of a Class Hub assignment (the student's own extension wins). */
export const dueOf = (a) => toMs(a.effectiveDueAt != null ? a.effectiveDueAt : a.dueAt);
/** Has the student handed this assignment in? */
export const isDone = (a) => DONE.has(a.status) || (a.status === 'late' && !!(a.submittedAt || a.late));

const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Whole calendar days from `now` to `t` (0 = today, 1 = tomorrow, -1 = yesterday). */
export const dayDiff = (t, now) => Math.round((startOfDay(t) - startOfDay(now)) / DAY);
const clock = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const weekday = (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'short' });
const dateShort = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/* ------------------------------------------------------------------ extra credit (#110 8.2) */

const num = (v) => { if (v === null || v === undefined || typeof v === 'boolean') return null; const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); return Number.isFinite(n) ? n : null; };

/**
 * What the Grade & extra credit card shows, from the ChemSIS extra-credit result of one class (`cls.ec`, the shape the
 * backend sends: js/lib/sis/ec.js ecPlain()).
 *   value     points added to the grade: the total (formula + the teacher's adjustment) rounded to the nearest 0.5
 *             (halves up: 1.24 -> 1.0, 1.25 -> 1.5, 1.75 -> 2.0) and capped at the class maximum (2 by default). null when unknown.
 *   notTurnedIn  extra-credit assignments with nothing handed in. They count as 0 in the number (the formula already does
 *             that: they lower participation) and are listed so the student can see what is left to do.
 * `{ enabled: false, unavailable: true }` when the data is missing; `{ enabled: false }` when the class has no extra credit.
 */
export function ecSummary(ec) {
  if (!ec || typeof ec !== 'object') return { enabled: false, unavailable: true, value: null, display: '—', notTurnedIn: [], missingCount: 0 };
  if (!ec.enabled) return { enabled: false, unavailable: false, value: null, display: '—', notTurnedIn: [], missingCount: 0 };
  const max = num(ec.max) > 0 ? num(ec.max) : EC_MAX;
  const step = ec.step !== undefined && num(ec.step) !== null ? num(ec.step) : EC_STEP;
  const list = (Array.isArray(ec.items) ? ec.items : []).filter((i) => i && (i.status === 'notTurnedIn' || i.status === 'missing'))
    .map((i) => ({ itemId: i.itemId, title: i.title || 'Extra credit', status: i.status }));
  const base = { enabled: true, unavailable: false, max, step, manual: !!ec.manual, qualifying: num(ec.qualifying) ?? 0, required: num(ec.required) ?? 0, notTurnedIn: list, missingCount: list.length };
  if (ec.excluded) return { ...base, excluded: true, value: null, display: '—' };
  const raw = num(ec.unrounded) !== null ? num(ec.unrounded) : num(ec.ec);
  if (raw === null) return { ...base, excluded: false, value: null, display: '—' };
  const value = Math.min(max, roundEc(raw, step));
  return { ...base, excluded: false, value, display: formatEc(value) };
}

/* ------------------------------------------------------------------ Today strip (#110 8.1) */

const GROUP = { overdue: 0, today: 1, tutoring: 2, tomorrow: 3, ec: 4 };

/** Per-source stale flags: `stale: true` marks everything, or `{ upNext, tutoring, ec }` marks one source. */
const staleOf = (stale, source) => (stale && typeof stale === 'object' ? !!stale[source] : !!stale);

/**
 * The Today strip, with the number that did not fit.
 *   upNext    Class Hub assignments (js/views/home/upnext.js shape: id, title, testCode, dueAt/effectiveDueAt, status, opensAt)
 *   tutoring  booked sessions [{ id, start, title?, location?, className? }]
 *   ec        ecSummary() result (its `notTurnedIn` rows are listed)
 * Priority: overdue > due today > tutoring today > due tomorrow > extra credit not turned in; inside a group the earliest
 * time first, then title. An assignment appears once (an extra-credit item that is also an Up next assignment is dropped from
 * the EC group). Returns { items (at most `limit`), more (how many did not fit), total }.
 */
export function buildTodayFull({ upNext = [], tutoring = [], ec = null, now = Date.now(), limit = TODAY_LIMIT, stale = false } = {}) {
  const out = [];
  const seen = new Set();
  const take = (key, item) => { if (seen.has(key)) return; seen.add(key); out.push(item); };

  for (const a of Array.isArray(upNext) ? upNext : []) {
    if (!a || a.id == null || isDone(a)) continue;
    const opens = toMs(a.opensAt);
    if (opens != null && opens > now) continue; // not open yet: nothing to do today
    const due = dueOf(a);
    if (due == null) continue;
    const d = dayDiff(due, now);
    const title = a.title || a.testCode || 'Assignment';
    const code = a.testCode ? String(a.testCode).toUpperCase() : '';
    const base = { id: String(a.id), title, due, href: code ? `?code=${encodeURIComponent(code)}` : '?view=study', view: code ? 'test' : 'study', params: code ? { code } : {}, stale: staleOf(stale, 'upNext') };
    if (due < now) take(`a:${a.id}`, { ...base, kind: 'overdue', group: GROUP.overdue, at: due, when: d === 0 ? `Was due at ${clock(due)}` : d === -1 ? 'Was due yesterday' : `Was due ${dateShort(due)}` });
    else if (d === 0) take(`a:${a.id}`, { ...base, kind: 'due', group: GROUP.today, at: due, when: `Due today, ${clock(due)}` });
    else if (d === 1) take(`a:${a.id}`, { ...base, kind: 'due', group: GROUP.tomorrow, at: due, when: `Due tomorrow, ${clock(due)}` });
  }

  for (const s of Array.isArray(tutoring) ? tutoring : []) {
    const start = s ? toMs(s.start) : null;
    if (start == null || dayDiff(start, now) !== 0 || (s.status && s.status !== 'booked')) continue;
    const end = s.end ? toMs(s.end) : start + 60 * 60000; // no end time: assume an hour
    if (end < now) continue; // already finished
    take(`t:${s.id ?? start}`, { kind: 'tutoring', id: String(s.id ?? start), group: GROUP.tutoring, at: start, title: s.title || 'Tutoring session', when: `Today, ${clock(start)}${s.location ? ` · ${s.location}` : ''}`,
      href: '?view=sis&tab=tutoring', view: 'sisstudent', params: { tab: 'tutoring' }, stale: staleOf(stale, 'tutoring') });
  }

  const list = ec && Array.isArray(ec.notTurnedIn) ? ec.notTurnedIn : [];
  for (const i of list) {
    if (!i || i.itemId == null) continue;
    take(`a:${i.itemId}`, { kind: 'ec', id: String(i.itemId), group: GROUP.ec, at: Infinity, title: i.title || 'Extra credit', when: 'Extra credit, not turned in',
      href: '?view=sis&tab=profile', view: 'sisstudent', params: { tab: 'profile' }, stale: staleOf(stale, 'ec') });
  }

  out.sort((x, y) => x.group - y.group || (x.at === y.at ? 0 : x.at - y.at) || x.title.localeCompare(y.title));
  const cap = Math.max(0, Math.floor(limit));
  const items = out.slice(0, cap).map(({ group, at, due, ...item }) => item);
  return { items, more: Math.max(0, out.length - cap), total: out.length };
}

/** The Today items only: [{ kind: 'due'|'overdue'|'tutoring'|'ec', id, title, when, href, view, params, stale }]. */
export const buildToday = (args = {}) => buildTodayFull(args).items;

/* ------------------------------------------------------------------ topics from mastery evidence */

const nameFn = (names) => (typeof names === 'function' ? names : (tag) => (names && names[tag] && names[tag].name) || tag);

/**
 * Per topic from graded evidence events (js/lib/mastery.js makeEvent: { tag, correct 0..1, at }): one event is one graded
 * question. Returns [{ id, name, n, avg }] with avg as a percentage.
 */
export function topicsFromEvents(events, names = {}) {
  const nameOf = nameFn(names);
  const by = new Map();
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || !e.tag || !Number.isFinite(Number(e.correct))) continue;
    const t = by.get(e.tag) || { id: e.tag, name: nameOf(e.tag), n: 0, sum: 0 };
    t.n += 1; t.sum += Math.min(1, Math.max(0, Number(e.correct)));
    by.set(e.tag, t);
  }
  return [...by.values()].map(({ sum, ...t }) => ({ ...t, avg: (sum / t.n) * 100 }));
}

/* ------------------------------------------------------------------ practice suggestion (#110 8.3) */

const same = (a, b) => Math.abs(a - b) < 1e-6;

/**
 * The topic to practise next. Eligible: at least `minAttempts` (3) graded attempts. The lowest average wins; a tie goes to the
 * topic with fewer attempts, then to the name in alphabetical order. null when no topic is eligible.
 * `topics`: [{ id, name, n, avg }] (avg as a percentage).
 */
export function practiceSuggestion(topics, { minAttempts = PRACTICE_MIN_ATTEMPTS } = {}) {
  const ok = (Array.isArray(topics) ? topics : []).filter((t) => t && Number(t.n) >= minAttempts && Number.isFinite(Number(t.avg)));
  if (!ok.length) return null;
  const best = ok.slice().sort((a, b) => (same(a.avg, b.avg) ? 0 : a.avg - b.avg) || a.n - b.n || String(a.name).localeCompare(String(b.name)))[0];
  const pct = Math.round(best.avg);
  return { id: best.id, name: best.name, n: best.n, avg: best.avg, reason: `Lowest of your topics: ${pct}% over ${best.n} questions` };
}

/* ------------------------------------------------------------------ topic insights (#110 8.4) */

/**
 * The score of one piece of work for insights, or null when it must not count.
 *   excused, unreleased (released === false) and ungraded (graded === false, pending, not turned in) work is left out;
 *   missing work counts as 0 only when its due date has passed;
 *   scored work counts as pct, or points / possible.
 */
export function insightScore(item, now = Date.now()) {
  if (!item || item.status === 'excused' || item.released === false || item.graded === false) return null;
  if (item.status === 'missing') { const due = toMs(item.dueAt); return due != null && due <= now ? 0 : null; }
  if (item.status !== undefined && item.status !== 'scored' && item.status !== 'graded') return null;
  const direct = num(item.pct);
  if (direct !== null) return Math.min(100, Math.max(0, direct));
  const p = num(item.points), m = num(item.possible);
  return p !== null && m !== null && m > 0 ? Math.min(100, Math.max(0, (p / m) * 100)) : null;
}

/** The whole-number percent to print: never rounds a value under the threshold up to it (69.99 prints 69%, not 70%). */
export const shownPercent = (avg, threshold = INSIGHT_THRESHOLD) => (avg < threshold ? Math.min(Math.round(avg), threshold - 1) : Math.round(avg));

/**
 * Topic insights from graded work.
 *   items  [{ topic, status?, pct? | points + possible, released?, graded?, dueAt?, at? }]  (at orders the work for trends)
 * Returns { topics, belowCount, improving, mostImproved, tied }:
 *   topics   [{ topic, n, enough, avg (null when not enough), shown (whole %), label ('Not enough work yet' or null),
 *             below, delta (recent half minus earlier half, null without enough work), trend: 'up' | 'down' | 'steady' | null }]
 *            in alphabetical order. A topic with fewer than 3 counted items has no average and is never "below 70%".
 *   belowCount  topics under 70% among the eligible ones only.
 *   improving   names of topics trending up, alphabetical.
 *   mostImproved  the topic with the biggest gain, only when exactly one topic has it; on a tie it is null and the tied topics
 *               are listed alphabetically in `tied` (no ranking word is implied).
 */
export function insightsFrom(items, { now = Date.now(), minItems = INSIGHT_MIN_ITEMS, threshold = INSIGHT_THRESHOLD } = {}) {
  const by = new Map();
  (Array.isArray(items) ? items : []).forEach((item, i) => {
    const score = insightScore(item, now);
    if (score === null || !item.topic) return;
    const list = by.get(item.topic) || [];
    list.push({ score, at: toMs(item.at ?? item.dueAt) ?? 0, i });
    by.set(item.topic, list);
  });
  const topics = [...by.entries()].map(([topic, list]) => {
    const n = list.length;
    if (n < minItems) return { topic, n, enough: false, avg: null, shown: null, label: NOT_ENOUGH, below: false, delta: null, trend: null };
    const avg = list.reduce((s, x) => s + x.score, 0) / n;
    const ordered = list.slice().sort((a, b) => a.at - b.at || a.i - b.i);
    const half = Math.floor(n / 2);
    const mean = (xs) => xs.reduce((s, x) => s + x.score, 0) / xs.length;
    const delta = Math.round((mean(ordered.slice(-half)) - mean(ordered.slice(0, half))) * 10) / 10;
    return { topic, n, enough: true, avg, shown: shownPercent(avg, threshold), label: null, below: avg < threshold, delta, trend: delta >= TREND_DELTA ? 'up' : delta <= -TREND_DELTA ? 'down' : 'steady' };
  }).sort((a, b) => a.topic.localeCompare(b.topic));
  const up = topics.filter((t) => t.trend === 'up');
  const top = up.length ? Math.max(...up.map((t) => t.delta)) : null;
  const leaders = up.filter((t) => t.delta === top).map((t) => t.topic);
  return { topics, belowCount: topics.filter((t) => t.below).length, improving: up.map((t) => t.topic), mostImproved: leaders.length === 1 ? leaders[0] : null, tied: leaders.length > 1 ? leaders : [] };
}

/** Insight items from mastery evidence events (each graded question is one item; evidence only holds graded, released work). */
export function insightItemsFromEvents(events, names = {}) {
  const nameOf = nameFn(names);
  return (Array.isArray(events) ? events : []).filter((e) => e && e.tag && Number.isFinite(Number(e.correct)))
    .map((e) => ({ topic: nameOf(e.tag), status: 'scored', pct: Number(e.correct) * 100, at: e.at }));
}
