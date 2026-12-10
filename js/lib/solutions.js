// Worked solutions. Pure functions, no DOM.
//
//   solutionText(q, { seed? })   the question's `solution` with {placeholders} replaced by the student's own numbers.
//   hasSolution(q)               true when the teacher wrote one.
//
// An algorithmic question that was already drawn (q.drawn) has its placeholders replaced by the instantiate step. A question
// that was not drawn yet (test loaded fresh) is drawn here with the same seed the runner used (`seed#alg#<id>`), so the numbers
// match what the student saw. `{answer}` is replaced by the answer key when the question has a single numeric key.
import { applyAlgorithmic, seededRand, substitute } from './algorithmic.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const hasSolution = (q) => isObj(q) && typeof q.solution === 'string' && q.solution.trim() !== '';

function keyText(q) {
  const k = q.type === 'sigfigs' ? q.answer : q.type === 'dimensional' && isObj(q.answer) ? q.answer.value : q.correctAnswer;
  return typeof k === 'number' || (typeof k === 'string' && k.trim() !== '') ? String(k) : null;
}

/** The worked solution text for `q` ('' when none). Never throws. */
export function solutionText(q, { seed = '' } = {}) {
  if (!hasSolution(q)) return '';
  let src = q;
  if (isObj(q.variables) && Object.keys(q.variables).length && !isObj(q.drawn) && seed) {
    try { src = JSON.parse(JSON.stringify(q)); applyAlgorithmic(src, seededRand(`${seed}#alg#${q.id}`)); } catch { src = q; }
  }
  const key = keyText(src);
  return substitute(String(src.solution), key === null ? {} : { answer: key });
}
