// `imf` editor: the substances, with the strongest force and boiling point worked out by the rules unless overridden.
import { h, icon } from '../../../ui.js';
import { field, iconButton } from '../common.js';
import { def, MODES, IMFS, IMF_IDS, imfOf, imfLabel, bpOf, rankKey, reasonKey, reasonLabel, substanceName, MAX_SUBSTANCES } from '../../../lib/qtypes/imf.js';

const MODE_LABELS = { strongest: 'Name the strongest force', rank: 'Rank by boiling point' };

function imfEditor(q, redraw, changed) {
  const check = h('p', { class: 'field__hint', 'aria-live': 'polite', dataset: { testid: 'imf-ed-check' } });
  const showCheck = () => {
    const errors = [];
    def.validate(q, 'This question', errors);
    check.textContent = errors.length ? errors.join(' ') : `Answer: ${def.keyText(q)}`;
  };
  const mode = h('select', { class: 'select', 'aria-label': 'Version', dataset: { testid: 'imf-ed-mode' },
    on: { change: (e) => { q.mode = e.target.value; def.normalize(q); changed(); redraw(); } } },
  MODES.map((m) => h('option', { value: m, selected: q.mode === m }, MODE_LABELS[m])));

  const rows = q.substances.map((s, i) => {
    const auto = imfOf({ ...s, imf: undefined });
    const formula = h('input', { class: 'input', type: 'text', value: s.formula, autocomplete: 'off', spellcheck: 'false', 'aria-label': `Formula of substance ${i + 1}`, placeholder: 'e.g. CH3OH', dataset: { testid: `imf-ed-formula-${i}` },
      on: { change: () => { s.formula = formula.value.trim(); def.normalize(q); changed(); redraw(); } } });
    const name = h('input', { class: 'input', type: 'text', value: s.name || '', autocomplete: 'off', 'aria-label': `Name of substance ${i + 1}`, placeholder: substanceName({ formula: s.formula }) || 'Optional', dataset: { testid: `imf-ed-name-${i}` },
      on: { input: () => { if (name.value.trim()) s.name = name.value.trim(); else delete s.name; changed(); } } });
    const force = h('select', { class: 'select', 'aria-label': `Strongest force of substance ${i + 1}`, dataset: { testid: `imf-ed-force-${i}` },
      on: { change: (e) => { if (e.target.value) s.imf = e.target.value; else delete s.imf; showCheck(); changed(); } } },
    h('option', { value: '', selected: !s.imf }, auto ? `By the rules: ${imfLabel(auto).toLowerCase()}` : 'Not in the table: choose'),
    IMF_IDS.map((id) => h('option', { value: id, selected: s.imf === id }, IMFS[id])));
    const known = bpOf({ formula: s.formula });
    const bp = h('input', { class: 'input', type: 'number', step: 'any', value: s.bp ?? '', 'aria-label': `Boiling point of substance ${i + 1} in degrees Celsius`, placeholder: known !== null ? String(known) : '°C', dataset: { testid: `imf-ed-bp-${i}` },
      on: { input: () => { if (bp.value === '') delete s.bp; else s.bp = Number(bp.value); showCheck(); changed(); } } });
    return h('div', { class: 'adm-grid adm-grid--4', dataset: { testid: `imf-ed-row-${i}` } },
      field('Formula', formula), field('Name', name), field('Strongest force', force),
      field('Boiling point (°C)', h('div', { class: 'row' }, bp, iconButton('x', 'Remove substance', () => { q.substances.splice(i, 1); changed(); redraw(); }, { testid: `imf-ed-remove-${i}` }))));
  });
  showCheck();
  return h('div', { class: 'stack' },
    field('Version', mode, q.mode === 'rank' ? `The reason students choose is decided from the forces: ${q.substances.length ? reasonLabel(reasonKey(q)).toLowerCase() : 'none yet'}.` : null),
    h('div', { class: 'stack' }, rows),
    h('div', { class: 'row row--wrap' },
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', disabled: q.substances.length >= MAX_SUBSTANCES, dataset: { testid: 'imf-ed-add' }, on: { click: () => { q.substances.push({ formula: '' }); changed(); redraw(); } } }, icon('plus', { size: 16 }), 'Add substance')),
    q.mode === 'rank' && rankKey(q) ? h('p', { class: 'field__hint' }, 'Boiling points come from a table of common substances. Set one here to use your own value.') : null,
    check);
}

export default { type: 'imf', edit: ({ q, redraw, changed }) => imfEditor(q, redraw, changed) };
