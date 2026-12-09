// Builder editor for `percenterror`: the two values, the sign convention, tolerance and significant figures, with the worked answer.
import { h } from '../../../ui.js';
import { field } from '../common.js';
import { def, percentError } from '../../../lib/qtypes/percenterror.js';
import { boundInput, varyField } from './measure-common.js';

export function percentErrorEditor(q, redraw, changed) {
  const checker = h('p', { class: 'field__hint', 'aria-live': 'polite', dataset: { testid: 'percenterror-ed-checker' } });
  const refresh = () => {
    const varied = q.vary && typeof q.vary === 'object' && Object.keys(q.vary).length > 0;
    checker.textContent = varied ? 'The answer is worked out for each student from the values they get.'
      : Number.isFinite(percentError(q)) ? `Answer: ${def.keyText(q)}` : 'Fill in both values. The answer is worked out from them.';
  };
  const base = { changed, after: refresh };
  const sign = h('select', { class: 'select', 'aria-label': 'Sign convention', dataset: { testid: 'percenterror-ed-signed' }, on: { change: (e) => { q.signed = e.target.value === 'signed'; refresh(); changed(); } } },
    h('option', { value: 'absolute', selected: q.signed !== true }, 'Absolute value (always positive)'),
    h('option', { value: 'signed', selected: q.signed === true }, 'Keep the sign (experimental − accepted)'));
  refresh();
  return h('div', { class: 'stack' },
    h('div', { class: 'adm-grid adm-grid--3' },
      boundInput(q, 'experimental', { ...base, label: 'Experimental value', testid: 'percenterror-ed-experimental', inputmode: 'decimal' }),
      boundInput(q, 'accepted', { ...base, label: 'Accepted value', testid: 'percenterror-ed-accepted', inputmode: 'decimal' }),
      boundInput(q, 'unit', { ...base, label: 'Unit (shown to students)', testid: 'percenterror-ed-unit' })),
    field('Sign convention', sign),
    h('div', { class: 'adm-grid adm-grid--2' },
      boundInput(q, 'tolerance', { ...base, label: 'Tolerance (%)', type: 'number', min: '0', step: 'any', testid: 'percenterror-ed-tolerance', parse: (v) => (v === '' ? 1 : Number(v)) }),
      boundInput(q, 'sigFigs', { ...base, label: 'Significant figures', type: 'number', min: '1', max: '15', step: '1', testid: 'percenterror-ed-sigfigs', hint: 'Leave empty to accept any', parse: (v) => (v === '' ? undefined : Number(v)) })),
    checker,
    varyField(q, { normalize: def.normalize, changed, after: refresh, testid: 'percenterror-ed-vary', example: '{"e": {"min": 9.2, "max": 9.7, "step": 0.01}}' }));
}

export default { type: 'percenterror', edit: ({ q, redraw, changed }) => percentErrorEditor(q, redraw, changed) };
