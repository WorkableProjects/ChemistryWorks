// Builder editor for `density`: mode, given values, units, and a live look at the cylinders for water displacement.
import { h, mount } from '../../../ui.js';
import { field, switchEl } from '../common.js';
import { def, MODES, MODE_IDS, UNKNOWNS, DEFAULT_UNITS, cylinderOf } from '../../../lib/qtypes/density.js';
import { instrumentStage } from '../../widgets/instrument-svg.js';
import { boundInput, varyField } from './measure-common.js';
import { numOf } from '../../../lib/qtypes/measure.js';

const CAP = { mass: 'Mass', volume: 'Volume', density: 'Density' };

/** A new mode starts with sensible numbers for what it needs, so the teacher edits rather than types from nothing. */
function seedMode(q) {
  const fill = (k, v) => { if (!q[k]) q[k] = v; };
  if (q.mode === 'displacement') { fill('mass', '54.0'); fill('before', '20.0'); fill('after', '27.4'); }
  else if (q.mode === 'sinkfloat') { fill('mass', '15.0'); fill('volume', '20.0'); fill('fluidDensity', '1.00'); fill('fluid', 'water'); }
  else if (q.unknown === 'density') { fill('mass', '54.0'); fill('volume', '20.0'); }
}

export function densityEditor(q, redraw, changed) {
  if (!q.units || typeof q.units !== 'object') q.units = { ...DEFAULT_UNITS };
  if (!q.cylinder || typeof q.cylinder !== 'object') q.cylinder = { min: 0, max: 50, smallest: 1 };
  const preview = h('div', { class: 'qd-edit__preview', dataset: { testid: 'density-ed-preview' } });
  const checker = h('p', { class: 'field__hint', 'aria-live': 'polite', dataset: { testid: 'density-ed-checker' } });
  const refresh = () => {
    const varied = q.vary && typeof q.vary === 'object' && Object.keys(q.vary).length > 0;
    const key = def.keyText({ ...q, askDensity: q.askDensity !== false });
    checker.textContent = varied ? 'The answer is worked out for each student from the values they get.' : key === '—' ? 'Fill in every value. The answer is worked out from them.' : `Answer: ${key}`;
    if (q.mode === 'displacement') {
      const c = cylinderOf(q);
      const spec = (v) => ({ instrument: 'cylinder', ...c, unit: q.units.volume, value: numOf(v) });
      mount(preview, h('div', { class: 'qd-cylinders' },
        h('div', { class: 'qd-cylinder' }, h('p', { class: 'qd-cylinder__title' }, 'Before'), instrumentStage(spec(q.before), { zoom: false })),
        h('div', { class: 'qd-cylinder' }, h('p', { class: 'qd-cylinder__title' }, 'After'), instrumentStage(spec(q.after), { zoom: false, object: true }))));
    } else mount(preview, null);
  };
  const base = { changed, after: refresh, inputmode: 'decimal' };
  const text = (obj, key, label, testid, opts = {}) => boundInput(obj, key, { ...base, label, testid, ...opts });
  const modeSel = h('select', { class: 'select', 'aria-label': 'Mode', dataset: { testid: 'density-ed-mode' }, on: { change: (e) => { q.mode = e.target.value; seedMode(q); def.normalize(q); changed(); redraw(); } } },
    MODE_IDS.map((m) => h('option', { value: m, selected: q.mode === m }, MODES[m])));
  const num = (v) => (v.trim() === '' ? '' : Number(v));

  let fields;
  if (q.mode === 'displacement') {
    fields = [
      h('div', { class: 'adm-grid adm-grid--3' }, text(q, 'mass', 'Mass of the object', 'density-ed-mass'), text(q, 'before', 'Water level before', 'density-ed-before'), text(q, 'after', 'Water level with the object', 'density-ed-after')),
      h('div', { class: 'adm-grid adm-grid--3' },
        text(q.cylinder, 'min', 'Cylinder bottom', 'density-ed-cyl-min', { parse: num }), text(q.cylinder, 'max', 'Cylinder top', 'density-ed-cyl-max', { parse: num }), text(q.cylinder, 'smallest', 'Smallest division', 'density-ed-cyl-smallest', { parse: num })),
    ];
  } else if (q.mode === 'sinkfloat') {
    fields = [
      h('div', { class: 'adm-grid adm-grid--2' }, text(q, 'mass', 'Mass of the object', 'density-ed-mass'), text(q, 'volume', 'Volume of the object', 'density-ed-volume')),
      h('div', { class: 'adm-grid adm-grid--2' }, text(q, 'fluid', 'Liquid', 'density-ed-fluid', { inputmode: undefined }), text(q, 'fluidDensity', 'Density of the liquid', 'density-ed-fluid-density')),
      switchEl({ label: 'Also ask for the density of the object', hint: 'Students compute it, with units and significant figures', checked: q.askDensity !== false, testid: 'density-ed-ask', onChange: (v) => { q.askDensity = v; refresh(); changed(); } }),
    ];
  } else {
    const unkSel = h('select', { class: 'select', 'aria-label': 'Student finds', dataset: { testid: 'density-ed-unknown' }, on: { change: (e) => { q.unknown = e.target.value; changed(); redraw(); } } },
      UNKNOWNS.map((k) => h('option', { value: k, selected: q.unknown === k }, CAP[k].toLowerCase())));
    fields = [field('Student finds', unkSel),
      h('div', { class: 'adm-grid adm-grid--2' }, UNKNOWNS.filter((k) => k !== q.unknown).map((k) => text(q, k, `${CAP[k]} given`, `density-ed-${k}`)))];
  }
  refresh();
  return h('div', { class: 'stack' },
    field('Mode', modeSel),
    ...fields,
    preview,
    h('div', { class: 'adm-grid adm-grid--3' },
      text(q.units, 'mass', 'Mass unit', 'density-ed-unit-mass', { inputmode: undefined }), text(q.units, 'volume', 'Volume unit', 'density-ed-unit-volume', { inputmode: undefined }), text(q.units, 'density', 'Density unit', 'density-ed-unit-density', { inputmode: undefined })),
    h('div', { class: 'adm-grid adm-grid--2' },
      text(q, 'tolerance', 'Tolerance (%)', 'density-ed-tolerance', { type: 'number', min: '0', step: 'any', inputmode: undefined, parse: (v) => (v === '' ? 1 : Number(v)) }),
      text(q, 'sigFigs', 'Significant figures', 'density-ed-sigfigs', { type: 'number', min: '1', max: '15', step: '1', inputmode: undefined, hint: q.mode === 'displacement' ? 'Leave empty to use the fewer of the mass and the volume' : 'Leave empty to accept any', parse: (v) => (v === '' ? undefined : Number(v)) })),
    checker,
    varyField(q, { normalize: def.normalize, changed, after: refresh, testid: 'density-ed-vary', example: '{"m": {"min": 20, "max": 90, "step": 0.5}}' }));
}

export default { type: 'density', edit: ({ q, redraw, changed }) => densityEditor(q, redraw, changed) };
