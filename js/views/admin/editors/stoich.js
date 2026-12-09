// Builder editor for `stoich`: the equation (balanced in code), the mode and amounts, grading switches and a live solved example.
import { h } from '../../../ui.js';
import { def, MODES, MODE_IDS, GIVEN_UNITS, balanceEquation, equationString, stepSpecs, keyValues, parseEquation } from '../../../lib/qtypes/stoich.js';
import { field, switchEl } from '../common.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fmt = (x) => String(Number(Number(x).toPrecision(5)));

/** The live solved example: every step with its correct value. */
function exampleList(q) {
  const specs = stepSpecs(q);
  const key = specs && keyValues(q);
  if (isObj(q.vary) && Object.keys(q.vary).length) return h('p', { class: 'field__hint' }, 'The steps are worked out for each student from the values they get.');
  if (!specs || !key) return h('p', { class: 'field__hint' }, 'Fill in the equation and the amounts to see the worked example.');
  return h('ol', { class: 'qs-example', 'aria-label': 'Worked example', dataset: { testid: 'stoich-ed-example' } },
    specs.map((s) => {
      const v = key[s.id];
      const text = s.kind === 'coefs' ? v.join(', ') : Array.isArray(v) ? v.join(' or ') : typeof v === 'string' ? v : `${fmt(v)}${s.unit ? ` ${s.unit}` : ''}`;
      return h('li', { class: s.final ? 'qs-example__final' : '' }, `${s.label}: ${text}`);
    }));
}

function edit({ q, redraw, changed }) {
  def.normalize(q);
  const parsed = parseEquation(q.equation);
  const species = parsed ? [...parsed.reactants, ...parsed.products] : [];
  const example = h('div', { dataset: { testid: 'stoich-ed-example-host' } }, exampleList(q));
  const refresh = () => { example.replaceChildren(exampleList(q)); balancedText.textContent = balancedLine(); };
  const balancedLine = () => {
    const b = balanceEquation(q.equation);
    return b ? `Balanced: ${equationString([...b.reactants, ...b.products], b.coefficients, b.reactants.length)}` : 'The equation cannot be balanced yet. Write it like H2 + O2 -> H2O.';
  };
  const balancedText = h('span', { class: 'field__hint', 'aria-live': 'polite', dataset: { testid: 'stoich-ed-balanced' } }, balancedLine());

  const speciesSelect = (label, value, onPick, testid) => {
    const list = value && !species.includes(value) ? [value, ...species] : species;
    return field(label, h('select', { class: 'select', 'aria-label': label, dataset: { testid },
      on: { change: (e) => { onPick(e.target.value); refresh(); changed(); } } },
    h('option', { value: '', selected: !value }, 'Choose a substance'),
    list.map((f) => h('option', { value: f, selected: f === value }, f))));
  };
  const amountRow = (g, name, testid) => h('div', { class: 'adm-grid adm-grid--3' },
    speciesSelect(name, g.species, (v) => { g.species = v; }, `${testid}-species`),
    field('Amount', h('input', { class: 'input', type: 'text', value: g.value, inputmode: 'decimal', 'aria-label': `Amount of ${name.toLowerCase()}`, dataset: { testid: `${testid}-value` },
      on: { input: (e) => { g.value = e.target.value.trim(); refresh(); changed(); } } })),
    field('Unit', h('select', { class: 'select', 'aria-label': `Unit of ${name.toLowerCase()}`, dataset: { testid: `${testid}-unit` },
      on: { change: (e) => { g.unit = e.target.value; refresh(); changed(); redraw(); } } },
    GIVEN_UNITS.map((u) => h('option', { value: u, selected: g.unit === u }, u === 'L' ? 'L (gas at STP)' : u === 'g' ? 'g' : 'mol')))));

  const equation = h('input', { class: 'input', type: 'text', value: q.equation, autocomplete: 'off', spellcheck: 'false', placeholder: 'H2 + O2 -> H2O', 'aria-label': 'Equation', dataset: { testid: 'stoich-ed-equation' },
    on: { input: (e) => { q.equation = e.target.value; refresh(); changed(); }, change: () => redraw() } });
  const modeSel = h('select', { class: 'select', 'aria-label': 'Kind of problem', dataset: { testid: 'stoich-ed-mode' },
    on: { change: (e) => { q.mode = e.target.value; def.normalize(q); changed(); redraw(); } } },
  MODE_IDS.map((m) => h('option', { value: m, selected: q.mode === m }, MODES[m])));

  const varyIn = h('textarea', { class: 'input', rows: 3, 'aria-label': 'Variables for each student', spellcheck: 'false', dataset: { testid: 'stoich-ed-vary' },
    on: { change: (e) => {
      const t = e.target.value.trim();
      if (!t) delete q.vary;
      else { try { q.vary = JSON.parse(t); } catch { q.vary = 'invalid'; } }
      def.normalize(q); refresh(); changed();
    } } });
  varyIn.value = isObj(q.vary) ? JSON.stringify(q.vary) : '';

  return h('div', { class: 'stack' },
    field('Equation', equation, 'It does not need to be balanced. Students balance it as the first step.'),
    balancedText,
    h('div', { class: 'adm-grid adm-grid--2' }, field('Kind of problem', modeSel), speciesSelect('Substance asked for', q.target, (v) => { q.target = v; }, 'stoich-ed-target')),
    amountRow(q.given, 'Given substance', 'stoich-ed-given'),
    q.mode === 'limiting' ? amountRow(q.given2, 'Second reactant', 'stoich-ed-given2') : null,
    q.mode === 'percent-yield' ? field('Actual yield (g)', h('input', { class: 'input', type: 'text', value: q.actual.value, inputmode: 'decimal', 'aria-label': 'Actual yield in grams', dataset: { testid: 'stoich-ed-actual' },
      on: { input: (e) => { q.actual.value = e.target.value.trim(); refresh(); changed(); } } })) : null,
    q.mode === 'molarity' ? field('Volume of solution (L)', h('input', { class: 'input', type: 'text', value: q.solution.volumeL, inputmode: 'decimal', 'aria-label': 'Volume of solution in litres', dataset: { testid: 'stoich-ed-volume' },
      on: { input: (e) => { q.solution.volumeL = e.target.value.trim(); refresh(); changed(); } } })) : null,
    h('div', { class: 'adm-grid adm-grid--2' },
      field('Tolerance (%)', h('input', { class: 'input', type: 'number', min: '0', step: 'any', value: q.tolerance ?? 1, 'aria-label': 'Tolerance in percent', dataset: { testid: 'stoich-ed-tolerance' },
        on: { input: (e) => { q.tolerance = e.target.value === '' ? 1 : Number(e.target.value); refresh(); changed(); } } })),
      field('Significant figures in the final answer', h('input', { class: 'input', type: 'number', min: '1', max: '15', step: '1', value: q.sigFigs ?? '', 'aria-label': 'Significant figures required', dataset: { testid: 'stoich-ed-sigfigs' },
        on: { input: (e) => { if (e.target.value === '') delete q.sigFigs; else q.sigFigs = Number(e.target.value); refresh(); changed(); } } }), 'Leave empty to accept any')),
    switchEl({ label: 'Show the step guide', hint: 'On: students see a card for each step and earn credit for each. Off: only the final answer box, all or nothing.', checked: q.guide !== false, testid: 'stoich-ed-guide',
      onChange: (v) => { q.guide = v; changed(); } }),
    field('Change the values for each student (optional)', varyIn, 'Variables as JSON, such as {"m": {"min": 2, "max": 8, "step": 0.5}}. Use {m} in the text and in the amounts.'),
    h('div', { class: 'stack' }, h('div', { class: 'field__label' }, 'Worked example'), example));
}

export default { type: 'stoich', edit };
