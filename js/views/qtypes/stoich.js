// `stoich` question type: student widget (step cards) and review. Contract: docs/ARCHITECTURE.md, "TypeDef".
// Answer: { coefficients, molarMass, moles, ..., value } (see js/lib/qtypes/stoich.js).
import { h } from '../../ui.js';
import { formulaToHTML } from '../../lib/formula.js';
import { def, stepSpecs, parseEquation, feedback } from '../../lib/qtypes/stoich.js';
import { stepCards, stepReview } from './stepcards.js';

const str = (v) => (v === undefined || v === null ? '' : String(v));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const formula = (f) => h('span', { class: 'formula', html: formulaToHTML(f) });

/** The equation as given (not balanced) and the amounts the question states. */
function intro(q) {
  const eq = parseEquation(q.equation);
  const list = (items) => items.flatMap((f, i) => (i ? [' + ', formula(f)] : [formula(f)]));
  const amount = (g) => (isObj(g) && g.species ? h('li', {}, `${str(g.value)} ${str(g.unit)} of `, formula(g.species)) : null);
  const extra = [];
  if (q.mode === 'percent-yield' && isObj(q.actual)) extra.push(h('li', {}, `Actual yield: ${str(q.actual.value)} g of `, formula(q.target)));
  if (q.mode === 'molarity' && isObj(q.solution)) extra.push(h('li', {}, `Volume of solution: ${str(q.solution.volumeL)} L`));
  return h('div', { class: 'qs-intro' },
    eq ? h('p', { class: 'qs-given-eq', dataset: { testid: 'stoich-equation' } }, h('span', { class: 'qs-label' }, 'Equation '), list(eq.reactants), ' → ', list(eq.products)) : null,
    h('ul', { class: 'qs-given', 'aria-label': 'Given', dataset: { testid: 'stoich-given' } }, amount(q.given), q.mode === 'limiting' ? amount(q.given2) : null, extra),
    q.guide === false ? h('p', { class: 'qs-hint' }, 'Work it out on paper, then enter the final answer.') : null);
}

function render({ q, api, readOnly }) {
  const specs = stepSpecs(q);
  if (!specs) return { el: h('p', { class: 'qs-hint', role: 'alert' }, 'This question is not set up correctly.'), refresh() {}, focus() {} };
  const shown = q.guide === false ? specs.filter((s) => s.final) : specs;
  return stepCards({ q, api, specs: shown, type: 'stoich', intro: intro(q), readOnly });
}

export default {
  type: 'stoich',
  render,
  review: (q, answer, { key } = {}) => stepReview({ def, q, answer, key, feedback, type: 'stoich' }),
};
