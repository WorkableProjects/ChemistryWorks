// ChemSIS what-if (docs/old/v9-sis-ui-plan.md 10.2): practice scores, left-out items and practice assignments, all in memory.
// Nothing here touches the network or storage: the state lives in this closure and is gone when the page is. The math is the
// grade engine's whatIf() (js/lib/sis/grade.js), which never mutates its input.
import { computeGrade, whatIf } from '../../../lib/sis/grade.js';

/** A score someone typed: a finite number, 0 or more. Returns null for anything else (empty, text, negative). */
export function parseScore(text) {
  const t = String(text ?? '').trim();
  if (!/^\d+(\.\d{0,2})?$|^\.\d{1,2}$/.test(t)) return null;
  return Number(t);
}

/** @param {object} input engine input of the class (js/views/sis/student/model.js engineInput) */
export function createWhatIf(input) {
  const scores = {}; // itemId -> { points }
  const drop = new Set();
  const added = []; // { id, categoryId, pointsPossible, points, title }
  let seq = 0;
  const itemOf = new Map(input.items.map((i) => [i.id, i]));

  const api = {
    /** Practice score for a real item. Empty or null removes it. */
    setScore(id, points) {
      if (points == null) delete scores[id]; else scores[id] = { points };
    },
    hasScore: (id) => Object.prototype.hasOwnProperty.call(scores, id),
    scoreOf: (id) => (scores[id] ? scores[id].points : null),
    toggleDrop(id) { if (drop.has(id)) drop.delete(id); else drop.add(id); return drop.has(id); },
    isDropped: (id) => drop.has(id),
    addPractice({ categoryId, pointsPossible, points, title = 'Practice assignment' }) {
      const p = { id: `practice-${++seq}`, categoryId, pointsPossible: Number(pointsPossible), points: Number(points), title };
      added.push(p);
      return p;
    },
    removePractice(id) { const i = added.findIndex((p) => p.id === id); if (i >= 0) added.splice(i, 1); },
    practice: () => added.map((p) => ({ ...p })),
    reset() { for (const k of Object.keys(scores)) delete scores[k]; drop.clear(); added.length = 0; },
    get dirty() { return Object.keys(scores).length > 0 || drop.size > 0 || added.length > 0; },
    /** Category ids touched by any change (the Totals table marks them with the What if chip). */
    changedCategories() {
      const out = new Set();
      for (const id of [...Object.keys(scores), ...drop]) { const it = itemOf.get(id); if (it && it.categoryId) out.add(it.categoryId); }
      for (const p of added) out.add(p.categoryId);
      return out;
    },
    /** The engine's whatIf() over the current changes, or the plain grade when nothing changed. */
    compute() {
      if (!api.dirty) return { ...computeGrade(input), delta: { hundredths: 0, text: '' }, before: null, unchanged: true };
      return whatIf(input, { scores: { ...scores }, drop: [...drop], add: added.map((p) => ({ id: p.id, title: p.title, categoryId: p.categoryId, pointsPossible: p.pointsPossible, points: p.points })) });
    },
  };
  return api;
}
