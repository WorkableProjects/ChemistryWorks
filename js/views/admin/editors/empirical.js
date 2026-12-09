// Builder editor for `empirical`: the kind of problem, its data, grading switches and a live solved example.
import { h } from '../../../ui.js';
import { def, MODES, MODE_IDS, stepSpecs, keyValues, formulaFromCounts } from '../../../lib/qtypes/empirical.js';
import { field, switchEl } from '../common.js';

const fmt = (x) => String(Number(Number(x).toPrecision(5)));

function exampleList(q) {
  const specs = stepSpecs(q);
  const key = specs && keyValues(q);
  if (!specs || !key) return h('p', { class: 'field__hint' }, 'Fill in the data to see the worked example.');
  const drawn = Array.isArray(q.compounds) && q.compounds.length && !q.drawn;
  return h('div', { class: 'stack' },
    drawn ? h('p', { class: 'field__hint' }, 'Each student gets one of the compounds with their own measurements (about 1 % off). This example uses a sample.') : null,
    h('ol', { class: 'qs-example', 'aria-label': 'Worked example', dataset: { testid: 'empirical-ed-example' } },
      specs.map((s) => {
        const v = key[s.id];
        const text = s.kind === 'formula' ? formulaFromCounts(Array.isArray(v) ? v[0] : v) : `${fmt(v)}${s.unit ? ` ${s.unit}` : ''}`;
        return h('li', { class: s.final ? 'qs-example__final' : '' }, `${s.label}: ${text}`);
      })));
}

function edit({ q, redraw, changed }) {
  def.normalize(q);
  const example = h('div', { dataset: { testid: 'empirical-ed-example-host' } }, exampleList(q));
  const refresh = () => example.replaceChildren(exampleList(q));
  const text = (label, value, set, { testid, hint, placeholder } = {}) => field(label, h('input', { class: 'input', type: 'text', value, autocomplete: 'off', spellcheck: 'false', placeholder: placeholder || '', 'aria-label': label, dataset: { testid },
    on: { input: (e) => { set(e.target.value.trim()); refresh(); changed(); } } }), hint);

  const modeSel = h('select', { class: 'select', 'aria-label': 'Kind of problem', dataset: { testid: 'empirical-ed-mode' },
    on: { change: (e) => { q.mode = e.target.value; def.normalize(q); changed(); redraw(); } } },
  MODE_IDS.map((m) => h('option', { value: m, selected: q.mode === m }, MODES[m])));

  const dataRows = () => q.data.map((row, i) => h('div', { class: 'adm-grid adm-grid--3 qs-ed-row' },
    text(`Element ${i + 1}`, row.element, (v) => { row.element = v; }, { testid: `empirical-ed-el-${i}`, placeholder: 'C' }),
    text(`${q.dataType === 'mass' ? 'Grams' : 'Percent'} of element ${i + 1}`, row.value, (v) => { row.value = v; }, { testid: `empirical-ed-val-${i}`, placeholder: '40.0' }),
    h('button', { class: 'btn btn--ghost', type: 'button', 'aria-label': `Remove element ${i + 1}`, on: { click: () => { q.data.splice(i, 1); changed(); redraw(); } } }, 'Remove')));

  const typeSel = h('select', { class: 'select', 'aria-label': 'Data given as', dataset: { testid: 'empirical-ed-datatype' },
    on: { change: (e) => { q.dataType = e.target.value; changed(); redraw(); } } },
  h('option', { value: 'percent', selected: q.dataType === 'percent' }, 'Percent by mass (assume 100 g)'),
  h('option', { value: 'mass', selected: q.dataType === 'mass' }, 'Grams of each element'));

  const compounds = h('textarea', { class: 'input', rows: 2, spellcheck: 'false', 'aria-label': 'Compounds to draw from', dataset: { testid: 'empirical-ed-compounds' },
    on: { change: (e) => { q.compounds = e.target.value.split(/[,\n]/).map((c) => c.trim()).filter(Boolean); def.normalize(q); refresh(); changed(); } } });
  compounds.value = q.compounds.join(', ');

  const modeFields = q.mode === 'percent'
    ? [text('Compound', q.formula, (v) => { q.formula = v; }, { testid: 'empirical-ed-formula', placeholder: 'Ca(OH)2', hint: 'Students give the percent of every element.' })]
    : q.mode === 'molecular'
      ? [h('div', { class: 'adm-grid adm-grid--2' },
        text('Empirical formula', q.empirical, (v) => { q.empirical = v; }, { testid: 'empirical-ed-empirical', placeholder: 'CH2O' }),
        text('Molar mass (g/mol)', q.molarMass, (v) => { q.molarMass = v; }, { testid: 'empirical-ed-molarmass', placeholder: '180.2' }))]
      : [field('Data given as', typeSel), ...dataRows(),
        h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'empirical-ed-add-row' }, on: { click: () => { q.data.push({ element: '', value: '' }); changed(); redraw(); } } }, 'Add element')];

  return h('div', { class: 'stack' },
    field('Kind of problem', modeSel),
    ...modeFields,
    field('Compounds to draw from (optional)', compounds, q.mode === 'molecular'
      ? 'Molecular formulas, separated by commas. Each student gets one, with a molar mass about 1 % off.'
      : q.mode === 'empirical' ? 'Formulas, separated by commas. Each student gets one, with measurements about 1 % off. Use {data} in the text for the numbers.' : 'Formulas, separated by commas. Each student gets one. Use {formula} in the text.'),
    h('div', { class: 'adm-grid adm-grid--2' },
      field('Tolerance (%)', h('input', { class: 'input', type: 'number', min: '0', step: 'any', value: q.tolerance ?? 1, 'aria-label': 'Tolerance in percent', dataset: { testid: 'empirical-ed-tolerance' },
        on: { input: (e) => { q.tolerance = e.target.value === '' ? 1 : Number(e.target.value); refresh(); changed(); } } })),
      field('Significant figures in percent answers', h('input', { class: 'input', type: 'number', min: '1', max: '15', step: '1', value: q.sigFigs ?? '', 'aria-label': 'Significant figures required', dataset: { testid: 'empirical-ed-sigfigs' },
        on: { input: (e) => { if (e.target.value === '') delete q.sigFigs; else q.sigFigs = Number(e.target.value); refresh(); changed(); } } }), 'Leave empty to accept any')),
    switchEl({ label: 'Show the step guide', hint: 'On: students see a card for each step and earn credit for each. Off: only the final answer, all or nothing.', checked: q.guide !== false, testid: 'empirical-ed-guide',
      onChange: (v) => { q.guide = v; changed(); } }),
    h('div', { class: 'stack' }, h('div', { class: 'field__label' }, 'Worked example'), example));
}

export default { type: 'empirical', edit };
