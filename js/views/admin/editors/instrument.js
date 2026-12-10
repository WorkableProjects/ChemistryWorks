// Builder editor for `instrument`: pick the instrument and its scale, set the value, and see the drawing as students will.
import { h, mount } from '../../../ui.js';
import { field } from '../common.js';
import { def, KINDS, KIND_IDS, requiredDecimals, isDigital } from '../../../lib/qtypes/instrument.js';
import { instrumentStage } from '../../widgets/instrument-svg.js';
import { boundInput, varyField } from './measure-common.js';
import { isObj, hasPlaceholder, fixed } from '../../../lib/qtypes/measure.js';

export function instrumentEditor(q, redraw, changed) {
  const stage = h('div', { class: 'qi-edit__stage', dataset: { testid: 'instrument-ed-preview' } });
  const note = h('p', { class: 'field__hint', 'aria-live': 'polite', dataset: { testid: 'instrument-ed-note' } });
  const refresh = () => {
    const value = Number(q.value);
    const varied = isObj(q.vary) && Object.keys(q.vary).length > 0;
    mount(stage, instrumentStage({ ...q, value: Number.isFinite(value) ? value : (Number(q.min) + Number(q.max)) / 2 }, { zoom: false }));
    if (varied && typeof q.value === 'string' && hasPlaceholder(q.value)) note.textContent = 'The reading is drawn for each student. The preview shows the middle of the scale.';
    else if (!Number.isFinite(value) || !(Number(q.smallest) > 0)) note.textContent = 'Fill in the value and the smallest division.';
    else {
      const d = requiredDecimals(q);
      note.textContent = isDigital(q)
        ? `Students copy every digit shown: ${fixed(value, d)} ${q.unit || ''}`.trim()
        : `Students should write ${fixed(value, d)} ${q.unit || ''}. The value counts within ± ${Number(q.smallest) / 2}; the last digit is the estimated one.`.replace('  ', ' ');
    }
  };
  const kindSel = h('select', {
    class: 'select', 'aria-label': 'Instrument', dataset: { testid: 'instrument-ed-kind' },
    on: { change: (e) => {
      const d = KINDS[e.target.value];
      Object.assign(q, { instrument: e.target.value, min: d.min, max: d.max, smallest: d.smallest, unit: d.unit, value: d.value });
      delete q.vary;
      changed(); redraw();
    } },
  }, KIND_IDS.map((k) => h('option', { value: k, selected: q.instrument === k }, KINDS[k].label)));
  const num = (v) => (v.trim() === '' ? '' : Number(v));
  const common = { changed, after: refresh, type: 'text', inputmode: 'decimal' };
  const scale = isDigital(q)
    ? [boundInput(q, 'smallest', { ...common, label: 'Last digit shown', hint: 'The smallest step the display changes by, such as 0.01', testid: 'instrument-ed-smallest', parse: num }),
      boundInput(q, 'unit', { ...common, inputmode: undefined, label: 'Unit', testid: 'instrument-ed-unit' })]
    : q.instrument === 'balance-beam'
      ? [boundInput(q, 'smallest', { ...common, label: 'Smallest division of the front beam', testid: 'instrument-ed-smallest', parse: num }),
        boundInput(q, 'unit', { ...common, inputmode: undefined, label: 'Unit', testid: 'instrument-ed-unit' })]
      : [boundInput(q, 'min', { ...common, label: 'Bottom of the scale', testid: 'instrument-ed-min', parse: num }),
        boundInput(q, 'max', { ...common, label: 'Top of the scale', testid: 'instrument-ed-max', parse: num }),
        boundInput(q, 'smallest', { ...common, label: 'Smallest division', hint: 'The gap between two marks', testid: 'instrument-ed-smallest', parse: num }),
        boundInput(q, 'unit', { ...common, inputmode: undefined, label: 'Unit', testid: 'instrument-ed-unit' })];
  const valueIn = boundInput(q, 'value', { ...common, label: 'Value shown', hint: 'What the instrument reads. Use one digit past the smallest division, or {name} for a drawn value.', testid: 'instrument-ed-value',
    parse: (v) => (hasPlaceholder(v) ? v.trim() : v.trim() === '' ? '' : Number(v)) });
  refresh();
  return h('div', { class: 'stack' },
    h('div', { class: 'qi-edit' },
      h('div', { class: 'stack' }, field('Instrument', kindSel), h('div', { class: 'adm-grid adm-grid--2' }, ...scale), valueIn, note),
      stage),
    varyField(q, { normalize: def.normalize, changed, after: refresh, testid: 'instrument-ed-vary', example: '{"v": {"min": 10, "max": 40, "step": 0.1}}' }));
}

export default { type: 'instrument', edit: ({ q, redraw, changed }) => instrumentEditor(q, redraw, changed) };
