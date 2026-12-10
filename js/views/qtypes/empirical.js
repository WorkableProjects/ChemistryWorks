// `empirical` question type: student widget (step cards) and review. Contract: docs/ARCHITECTURE.md, "TypeDef".
// Answer: { molarMass, pct_X, moles_X, ratio_X, multiplier, formula } (see js/lib/qtypes/empirical.js).
import { h } from '../../ui.js';
import { formulaToHTML } from '../../lib/formula.js';
import { def, stepSpecs, feedback, resolved } from '../../lib/qtypes/empirical.js';
import { stepCards, stepReview } from './stepcards.js';

const str = (v) => (v === undefined || v === null ? '' : String(v));
const formula = (f) => h('span', { class: 'formula', html: formulaToHTML(f) });

/** What the question states: the compound, the measurements, or the empirical formula and molar mass. */
function intro(question) {
  const q = resolved(question);
  const items = [];
  if (q.mode === 'percent') items.push(h('li', {}, 'Compound: ', formula(q.formula)));
  else if (q.mode === 'molecular') items.push(h('li', {}, 'Empirical formula: ', formula(q.empirical)), h('li', {}, `Molar mass: ${str(q.molarMass)} g/mol`));
  else (q.data || []).forEach((r) => items.push(h('li', {}, `${str(r.element)}: ${str(r.value)} ${q.dataType === 'mass' ? 'g' : '%'}`)));
  return h('div', { class: 'qs-intro' },
    h('ul', { class: 'qs-given', 'aria-label': 'Given', dataset: { testid: 'empirical-given' } }, items),
    q.mode === 'empirical' && q.dataType !== 'mass' ? h('p', { class: 'qs-hint' }, 'Assume a 100 g sample, so each percent is that many grams.') : null,
    q.guide === false ? h('p', { class: 'qs-hint' }, 'Work it out on paper, then enter the final answer.') : null);
}

function render({ q, api, readOnly }) {
  const specs = stepSpecs(q);
  if (!specs) return { el: h('p', { class: 'qs-hint', role: 'alert' }, 'This question is not set up correctly.'), refresh() {}, focus() {} };
  const shown = q.guide === false ? specs.filter((s) => s.final) : specs;
  return stepCards({ q, api, specs: shown, type: 'empirical', intro: intro(q), readOnly });
}

export default {
  type: 'empirical',
  render,
  review: (q, answer, { key } = {}) => stepReview({ def, q, answer, key, feedback, type: 'empirical' }),
};
