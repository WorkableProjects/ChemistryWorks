// Adaptive practice: ten questions picked from the skills a student still needs, a step harder after three right in a row,
// with due reviews of skills already learned mixed in. Pure logic, no DOM. The view is js/views/modes/adaptive.js.
//
//   selectNext({ pool, asked, mastery, tier, now, difficulty?, focus?, position? }) -> { id, review } | null
//   nextState(state, correct) -> { streak, tier }
//   buildPool(entries, mastery, { tag, now, limit, difficulty }) -> entries chosen for a session pool
//
// A pool entry is a question { id, type, tags?, points? } (the attempt's questions). Teacher-graded questions are never picked.
import { isManual } from './common.js';
import { isDue } from '../mastery.js';

export const SESSION_LENGTH = 10;
export const STEP_UP_AFTER = 3;
/** Difficulty tiers (0 easy .. 2 hard) and the difficulty each one aims at. */
export const TIER_TARGET = [0.2, 0.5, 0.8];
export const CORRECT_POINTS = 100;
/** Every 4th question is a due review when there is one. */
export const REVIEW_EVERY = 4;
export const POOL_LIMIT = 40;
export const MIN_QUESTIONS = 3;

const clamp01 = (n) => Math.min(1, Math.max(0, n));

/**
 * 0 (easy) .. 1 (hard). `history` is { n, pct } for the question, the share of right answers so far; with fewer than two
 * answers on record the points decide (1 point = easy, 5 or more = hard).
 */
export function difficultyOf(q, history = null) {
  if (history && history.n >= 2) return clamp01(1 - history.pct);
  return clamp01(((Number(q && q.points) || 1) - 1) / 4);
}

/** How much a skill needs practice, 0..1: unknown 0.7, Developing 0.5 to 1 (lower score = more), due reviews about 0.4, the rest low. */
export function skillNeed(entry, now = Date.now()) {
  if (!entry || entry.level === 'none') return 0.7;
  if (entry.level === 'developing') return 1 - 0.5 * clamp01(entry.score);
  return isDue(entry, now) ? (entry.level === 'proficient' ? 0.45 : 0.4) : 0.05;
}

const tagsOf = (q) => (Array.isArray(q && q.tags) ? q.tags.filter((t) => typeof t === 'string' && t) : []);

/** The tag that drives a question: the one that needs practice most. */
export function drivingTag(q, mastery, now = Date.now()) {
  let best = null; let need = -1;
  for (const t of tagsOf(q)) { const n = skillNeed(mastery && mastery[t], now); if (n > need) { need = n; best = t; } }
  return { tag: best, need: need < 0 ? 0.3 : need };
}

/** Is this question a review of a skill that is Proficient or Mastered and due? */
export function isReview(q, mastery, now = Date.now()) {
  const t = drivingTag(q, mastery, now).tag;
  const e = t && mastery ? mastery[t] : null;
  return !!e && (e.level === 'proficient' || e.level === 'mastered') && isDue(e, now);
}

/**
 * The next question, or null when the pool is used up. Weak skills first, aimed at the current tier's difficulty. With a `focus`
 * tag the session sticks to it, except that every 4th pick is a due review of another skill when one exists.
 */
export function selectNext({ pool, asked, mastery = {}, tier = 0, now = Date.now(), difficulty = (q) => difficultyOf(q), focus = '', position = 0 } = {}) {
  const taken = asked instanceof Set ? asked : new Set(asked || []);
  let cands = (Array.isArray(pool) ? pool : []).filter((q) => q && !taken.has(q.id) && !isManual(q));
  if (!cands.length) return null;
  const reviewSlot = position > 0 && position % REVIEW_EVERY === REVIEW_EVERY - 1;
  if (focus) {
    const onFocus = cands.filter((q) => tagsOf(q).includes(focus));
    const reviews = reviewSlot ? cands.filter((q) => !tagsOf(q).includes(focus) && isReview(q, mastery, now)) : [];
    cands = reviews.length ? reviews : onFocus.length ? onFocus : cands;
  } else if (reviewSlot) {
    const reviews = cands.filter((q) => isReview(q, mastery, now));
    if (reviews.length) cands = reviews;
  }
  const target = TIER_TARGET[Math.min(Math.max(0, tier), TIER_TARGET.length - 1)];
  let best = null; let bestScore = -Infinity;
  for (const q of cands) {
    const s = drivingTag(q, mastery, now).need - 0.6 * Math.abs(difficulty(q) - target);
    if (s > bestScore + 1e-9) { best = q; bestScore = s; }
  }
  return best ? { id: best.id, review: isReview(best, mastery, now) } : null;
}

/** After an answer: three right in a row move up a tier (and restart the count); a wrong answer drops one tier. */
export function nextState(state, correct) {
  const tier = Math.min(Math.max(0, Number(state && state.tier) || 0), TIER_TARGET.length - 1);
  const streak = Number(state && state.streak) || 0;
  if (!correct) return { streak: 0, tier: Math.max(0, tier - 1) };
  const s = streak + 1;
  return s >= STEP_UP_AFTER ? { streak: 0, tier: Math.min(TIER_TARGET.length - 1, tier + 1) } : { streak: s, tier };
}

/**
 * Questions for a session pool, best need first: all auto-graded, tagged questions of the focus tag (up to `limit`), plus a few due
 * reviews of other skills; without a focus the questions of the weakest skills. Entries are questions as given.
 */
export function buildPool(questions, mastery = {}, { tag = '', now = Date.now(), limit = POOL_LIMIT, difficulty = (q) => difficultyOf(q) } = {}) {
  const cands = (Array.isArray(questions) ? questions : []).filter((q) => q && !isManual(q) && tagsOf(q).length);
  const rank = (a, b) => drivingTag(b, mastery, now).need - drivingTag(a, mastery, now).need || difficulty(a) - difficulty(b) || String(a.id).localeCompare(String(b.id));
  if (tag) {
    const own = cands.filter((q) => tagsOf(q).includes(tag)).sort(rank).slice(0, limit);
    const reviews = cands.filter((q) => !tagsOf(q).includes(tag) && isReview(q, mastery, now)).sort(rank).slice(0, 6);
    return [...own, ...reviews];
  }
  return cands.sort(rank).slice(0, limit);
}

export const adaptive = {
  id: 'adaptive', title: 'Adaptive practice', blurb: 'Ten questions from the skills you still need. They get harder as you improve', icon: 'sparkle', order: 5.5,
  pacing: 'none', minQuestions: MIN_QUESTIONS,
  available: (test) => {
    const qs = (test && test.questions) || [];
    if (test && (test.showResults === false || test.showCorrectAnswers === false)) return { ok: false, reason: 'This practice hides answers, so it cannot mark them' };
    return qs.filter((q) => !isManual(q)).length >= MIN_QUESTIONS ? { ok: true } : { ok: false, reason: `Needs at least ${MIN_QUESTIONS} questions that mark automatically` };
  },
  rules: () => ({
    clock: 'none', lives: 0, maxSkips: 0, skipCost: 0, order: (qs) => qs.map((q) => q.id), secondsFor: () => null, init: () => ({}),
    apply: (state, { outcome }) => ({ state, points: outcome === 'correct' ? CORRECT_POINTS : 0 }),
  }),
  scoring: (attempt, events) => {
    const list = Array.isArray(events) ? events : [];
    return { score: list.reduce((n, e) => n + (Number(e.points) || 0), 0), detail: { correct: list.filter((e) => e.outcome === 'correct').length, resolved: list.length } };
  },
};
