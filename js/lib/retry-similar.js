// "Try one like this": pick a practice question for a missed one. Pure functions, no DOM.
//
//   isAlgorithmic(q)                          the question draws its own numbers
//   newVariant(pristine, nonce)               a fresh instance (new seed) of an algorithmic question, or null
//   sameTagCandidates(q, pools, { exclude })  other questions with a shared tag from the given tests, not the question itself
//   pickSimilar(q, pools, { nonce })          one of those, deterministic for a nonce; null when none
//   canRetry(q, pools)                        true when the button should show
import { applyAlgorithmic, seededRand } from './algorithmic.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

export const isAlgorithmic = (q) => isObj(q) && isObj(q.variables) && Object.keys(q.variables).length > 0;

/** `pristine` must be the question as authored (not yet drawn). Returns a drawn copy, or null. */
export function newVariant(pristine, nonce = '1') {
  if (!isAlgorithmic(pristine)) return null;
  try {
    const q = clone(pristine);
    delete q.drawn;
    if (!applyAlgorithmic(q, seededRand(`practice#${nonce}#${q.id}`))) return null;
    return q;
  } catch { return null; }
}

/** Teacher-graded questions cannot be checked on the spot, so they are never offered. */
const gradable = (q) => isObj(q) && !['short', 'open', 'orbital'].includes(q.type);

export function sameTagCandidates(q, pools = [], { exclude = [] } = {}) {
  const tags = new Set(Array.isArray(q && q.tags) ? q.tags : []);
  if (!tags.size) return [];
  const skip = new Set(exclude);
  const out = [];
  for (const test of pools) {
    for (const c of Array.isArray(test && test.questions) ? test.questions : []) {
      if (!gradable(c) || c.id === q.id || skip.has(c.id)) continue;
      if (Array.isArray(c.tags) && c.tags.some((t) => tags.has(t))) out.push(c);
    }
  }
  return out;
}

export function pickSimilar(q, pools, { nonce = 0, exclude = [] } = {}) {
  const list = sameTagCandidates(q, pools, { exclude });
  if (!list.length) return null;
  return clone(list[Math.abs(Number(nonce) || 0) % list.length]);
}

export const canRetry = (q, pools = []) => gradable(q) && (isAlgorithmic(q) || sameTagCandidates(q, pools).length > 0);
