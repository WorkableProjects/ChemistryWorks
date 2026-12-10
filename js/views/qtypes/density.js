// `density` student widget and review. Answers: solve { value, unit }; displacement { volume, density, unit };
// sinkfloat { choice, value, unit }. See js/lib/qtypes/density.js.
import { h } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { def, cylinderOf } from '../../lib/qtypes/density.js';
import { instrumentStage } from '../widgets/instrument-svg.js';
import { sciInput } from '../widgets/sci-input.js';

const str = (v) => (v === undefined || v === null ? '' : String(v));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const LABELS = { mass: 'Mass', volume: 'Volume', density: 'Density' };

const chip = (label, value, unit) => h('li', { class: 'qd-chip' }, h('span', { class: 'qd-chip__label' }, label), h('span', { class: 'qd-chip__value' }, `${value} ${unit}`.trim()));

function widget(q, api) {
  let state = isObj(api.get(q.id)) ? { ...api.get(q.id) } : {};
  const syncers = [];
  let first = null;
  const commit = () => {
    const out = Object.fromEntries(Object.entries(state).filter(([, v]) => str(v).trim() !== ''));
    api.set(q.id, Object.keys(out).length ? out : undefined, { debounce: true });
  };
  const numberBox = (key, label, testid) => {
    const box = sciInput({ label, testid, value: str(state[key]), onInput: (t) => { state[key] = t; commit(); } });
    syncers.push((a) => box.set(str(a[key])));
    first = first || box.input;
    return box.el;
  };
  const unitBox = (placeholder) => {
    const input = h('input', {
      class: 'input qd-unit-input', type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', placeholder, 'aria-label': 'Unit of your answer', value: str(state.unit), dataset: { testid: 'density-unit' },
      on: { input: () => { state.unit = input.value; commit(); } },
    });
    syncers.push((a) => { if (document.activeElement !== input) input.value = str(a.unit); });
    return input;
  };
  const row = (label, ...controls) => h('div', { class: 'qd-step' }, h('span', { class: 'qd-step__label' }, label), ...controls);
  const u = q.units || {};
  let body;

  if (q.mode === 'displacement') {
    const c = cylinderOf(q);
    const spec = (value) => ({ instrument: 'cylinder', ...c, unit: u.volume, value: Number(value) });
    body = [
      h('div', { class: 'qd-cylinders' },
        h('div', { class: 'qd-cylinder' }, h('p', { class: 'qd-cylinder__title' }, 'Before'), instrumentStage(spec(q.before), { label: 'cylinder before the object is added', testid: 'density-cyl-before' })),
        h('div', { class: 'qd-cylinder' }, h('p', { class: 'qd-cylinder__title' }, 'After the object is added'), instrumentStage(spec(q.after), { object: true, label: 'cylinder with the object in the water', testid: 'density-cyl-after' }))),
      h('ul', { class: 'qd-givens', 'aria-label': 'Given values' }, chip('Mass of the object', q.mass, u.mass)),
      row('1  Volume of the object', h('p', { class: 'q-hint' }, `Read both cylinders to the estimated digit and subtract. Give the volume in ${u.volume}.`), h('div', { class: 'qd-answer' }, numberBox('volume', 'Volume of the object', 'density-volume'), h('span', { class: 'q-unit' }, u.volume))),
      row('2  Density of the object', h('div', { class: 'qd-answer' }, numberBox('density', 'Density of the object', 'density-density'), unitBox(u.density))),
    ];
  } else if (q.mode === 'sinkfloat') {
    const name = `qd-sf-${q.id}`;
    const radios = ['sink', 'float'].map((v) => {
      const input = h('input', { type: 'radio', name, value: v, checked: state.choice === v, dataset: { testid: `density-choice-${v}` }, on: { change: () => { state.choice = v; commit(); } } });
      syncers.push((a) => { input.checked = a.choice === v; });
      return h('label', { class: 'qd-choice' }, input, h('span', {}, v === 'sink' ? 'Sinks' : 'Floats'));
    });
    body = [
      h('ul', { class: 'qd-givens', 'aria-label': 'Given values' }, chip('Mass of the object', q.mass, u.mass), chip('Volume of the object', q.volume, u.volume), chip(`Density of ${q.fluid}`, q.fluidDensity, u.density)),
      row('1  Sink or float', h('fieldset', { class: 'qd-fieldset' }, h('legend', { class: 'sr-only' }, `Does the object sink or float in ${q.fluid}?`), h('div', { class: 'qd-choices' }, radios))),
      q.askDensity ? row('2  Density of the object', h('div', { class: 'qd-answer' }, numberBox('value', 'Density of the object', 'density-value'), unitBox(u.density))) : null,
    ];
  } else {
    const givens = ['mass', 'volume', 'density'].filter((k) => k !== q.unknown).map((k) => chip(LABELS[k], q[k], u[k]));
    body = [
      h('ul', { class: 'qd-givens', 'aria-label': 'Given values' }, givens),
      row(`Find the ${q.unknown}`, h('div', { class: 'qd-answer' }, numberBox('value', `Your ${q.unknown}`, 'density-value'), unitBox(u[q.unknown]))),
    ];
  }

  return {
    el: h('div', { class: 'qd-root', dataset: { testid: 'density-widget' } }, ...body, h('p', { class: 'q-hint' }, 'Write the unit with your answer. Your answer is checked for its value, its unit and its significant figures.')),
    refresh(answer) {
      const next = isObj(answer) ? answer : {};
      if (JSON.stringify(next) === JSON.stringify(state)) return;
      if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.qd-root')) return;
      state = { ...next };
      syncers.forEach((fn) => fn(state));
    },
    focus: () => first && first.focus(),
  };
}

function review(q, answer, { key } = {}) {
  ensureCss('qt-density');
  if (key) return h('span', { class: 'qd-review', dataset: { testid: 'density-review' } }, def.keyText(q));
  if (!def.isAnswered(q, answer)) return null;
  return h('span', { class: 'qd-review', dataset: { testid: 'density-review' } }, def.format(q, answer));
}

export default { type: 'density', render: ({ q, api }) => widget(q, api), review };
