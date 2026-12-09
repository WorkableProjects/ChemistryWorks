// `polarity` editor: bonds, the ΔEN limits, and for molecules the shape. The classes and the polar or nonpolar key come from data.
import { h } from '../../../ui.js';
import { field, switchEl } from '../common.js';
import { MOLECULAR_GEOMETRIES } from '../../../lib/qtypes/vsepr.js';
import { def, MODES, parsePairs, deltaEN, bondClasses, bondPoles, classLabel, moleculePolarity, DEFAULT_THRESHOLDS } from '../../../lib/qtypes/polarity.js';

const MODE_LABELS = { bond: 'Classify each bond', molecule: 'Shape and polarity of a molecule' };

function polarityEditor(q, redraw, changed) {
  const check = h('div', { class: 'field__hint', 'aria-live': 'polite', dataset: { testid: 'polarity-ed-check' } });
  const showCheck = () => {
    const errors = [];
    def.validate(q, 'This question', errors);
    if (errors.length) { check.replaceChildren(errors.join(' ')); return; }
    const classes = bondClasses(q);
    const poles = bondPoles(q);
    const lines = q.pairs.map((p, i) => `${p[0]}–${p[1]}: ΔEN ${deltaEN(p[0], p[1])}, ${classLabel(classes[i]).toLowerCase()}${poles[i] ? `, δ− on ${poles[i]}` : ''}`);
    if (q.mode === 'molecule') lines.push(`Molecule: ${moleculePolarity(q)}`);
    check.replaceChildren(...lines.map((t) => h('div', {}, t)));
  };
  const refresh = () => { def.normalize(q); showCheck(); changed(); };

  const mode = h('select', { class: 'select', 'aria-label': 'Version', dataset: { testid: 'polarity-ed-mode' },
    on: { change: (e) => { q.mode = e.target.value; def.normalize(q); changed(); redraw(); } } },
  MODES.map((m) => h('option', { value: m, selected: q.mode === m }, MODE_LABELS[m])));
  const pairs = h('textarea', { class: 'input', rows: 4, spellcheck: 'false', 'aria-label': 'Bonds', placeholder: 'H-Cl\nC-C\nNa-Cl', dataset: { testid: 'polarity-ed-pairs' },
    on: { input: () => { q.pairs = parsePairs(pairs.value); showCheck(); changed(); } } });
  pairs.value = (q.pairs || []).map((p) => `${p[0]}-${p[1]}`).join('\n');
  const lim = (key, label) => field(label, h('input', { class: 'input', type: 'number', min: '0', step: '0.1', value: q.thresholds[key], 'aria-label': label, dataset: { testid: `polarity-ed-${key}` },
    on: { input: (e) => { q.thresholds[key] = e.target.value === '' ? DEFAULT_THRESHOLDS[key] : Number(e.target.value); showCheck(); changed(); } } }));
  const bond = q.mode !== 'molecule';
  const formula = h('input', { class: 'input', type: 'text', value: q.formula || '', autocomplete: 'off', placeholder: 'e.g. CO2', 'aria-label': 'Molecule formula', dataset: { testid: 'polarity-ed-formula' },
    on: { input: () => { q.formula = formula.value.trim(); showCheck(); changed(); } } });
  const shape = h('select', { class: 'select', 'aria-label': 'Shape', dataset: { testid: 'polarity-ed-shape' }, on: { change: (e) => { q.shape = e.target.value; refresh(); } } },
    h('option', { value: '' }, 'Choose a shape'), MOLECULAR_GEOMETRIES.map((s) => h('option', { value: s, selected: q.shape === s }, s)));
  showCheck();
  return h('div', { class: 'stack' },
    field('Version', mode),
    bond ? null : h('div', { class: 'adm-grid adm-grid--2' }, field('Molecule formula', formula), field('Shape (VSEPR)', shape)),
    field(bond ? 'Bonds, one per line' : 'Every bond in the molecule, one per line', pairs, bond ? 'Two element symbols joined by a dash, such as H-Cl.' : 'List a bond once for each time it appears: CO2 has C-O twice.'),
    h('div', { class: 'adm-grid adm-grid--2' }, lim('nonpolar', 'Nonpolar below ΔEN'), lim('ionic', 'Ionic above ΔEN')),
    h('div', { class: 'row row--wrap' },
      bond ? switchEl({ label: 'Ask for δ+ and δ−', hint: 'Students also mark the more electronegative atom of each polar bond.', checked: !!q.marking, testid: 'polarity-ed-marking', onChange: (v) => { q.marking = v; refresh(); } }) : null,
      switchEl({ label: 'Show electronegativity values', checked: q.showValues !== false, testid: 'polarity-ed-values', onChange: (v) => { q.showValues = v; changed(); } })),
    check);
}

export default { type: 'polarity', edit: ({ q, redraw, changed }) => polarityEditor(q, redraw, changed) };
