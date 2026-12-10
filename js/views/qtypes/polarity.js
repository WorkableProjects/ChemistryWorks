// `polarity` student widget and review. Bond mode: one row per bond with three choices (and which atom is δ− when marking is on).
// Molecule mode: pick the shape and polar or nonpolar. Answer shapes: see js/lib/qtypes/polarity.js.
import { h } from '../../ui.js';
import { formulaToHTML } from '../../lib/formula.js';
import { electronegativity } from '../../lib/chemdata-trends.js';
import { MOLECULAR_GEOMETRIES } from '../../lib/qtypes/vsepr.js';
import { CLASSES, CLASS_IDS, POLARITIES, def, feedbackFor, thresholdsOf } from '../../lib/qtypes/polarity.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === undefined || v === null ? '' : String(v));
const bondName = (p) => `${p[0]}–${p[1]}`;
const atomText = (q, s) => (q.showValues !== false && electronegativity(s) !== null ? `${s} (${electronegativity(s)})` : s);

function radio(name, value, label, checked, onChange, testid) {
  const input = h('input', { type: 'radio', name, value, class: 'qpo-radio', checked, on: { change: onChange } });
  return { input, el: h('label', { class: 'qpo-choice', dataset: { testid } }, input, h('span', {}, label)) };
}

function bondWidget(q, api) {
  const read = () => {
    const a = isObj(api.get(q.id)) ? api.get(q.id) : {};
    return { classes: q.pairs.map((_, i) => str(Array.isArray(a.classes) ? a.classes[i] : '')), poles: q.pairs.map((_, i) => str(Array.isArray(a.poles) ? a.poles[i] : '')) };
  };
  const save = (state) => {
    const out = {};
    if (state.classes.some(Boolean)) out.classes = state.classes;
    if (q.marking && state.poles.some(Boolean)) out.poles = state.poles;
    api.set(q.id, Object.keys(out).length ? out : undefined);
  };
  const t = thresholdsOf(q);
  const inputs = [];
  const rows = q.pairs.map((p, i) => {
    const ins = { classes: new Map(), poles: new Map() };
    inputs.push(ins);
    const classGroup = h('div', { class: 'qpo-choices', role: 'radiogroup', 'aria-label': `Type of bond ${bondName(p)}` },
      CLASS_IDS.map((id) => {
        const r = radio(`qpo-${q.id}-class-${i}`, id, CLASSES[id], false, () => { const s = read(); s.classes[i] = id; if (id !== 'polar') s.poles[i] = ''; save(s); }, `polarity-${i}-${id}`);
        ins.classes.set(id, r.input);
        return r.el;
      }));
    const poleGroup = !q.marking ? null : h('div', { class: 'qpo-choices qpo-poles', role: 'radiogroup', 'aria-label': `Which atom of ${bondName(p)} is δ−` },
      h('span', { class: 'qpo-poles__label' }, 'Partial negative (δ−) on'),
      [...new Set(p)].map((sym) => {
        const r = radio(`qpo-${q.id}-pole-${i}`, sym, sym, false, () => { const s = read(); s.poles[i] = sym; save(s); }, `polarity-${i}-pole-${sym}`);
        ins.poles.set(sym, r.input);
        return r.el;
      }));
    return h('li', { class: 'qpo-row', dataset: { testid: `polarity-bond-${i}` } },
      h('div', { class: 'qpo-bond' }, h('span', { class: 'qpo-bond__name' }, `${atomText(q, p[0])} – ${atomText(q, p[1])}`)),
      classGroup, poleGroup);
  });
  return {
    el: h('div', { class: 'qpo-root', dataset: { testid: 'polarity-widget' } },
      h('p', { class: 'q-hint' }, `Compare the electronegativity of the two atoms. A difference below ${t.nonpolar} is nonpolar covalent, up to ${t.ionic} is polar covalent, and above ${t.ionic} is ionic.`),
      h('ol', { class: 'qpo-rows' }, rows)),
    refresh(answer) {
      const a = isObj(answer) ? answer : {};
      inputs.forEach((ins, i) => {
        const c = Array.isArray(a.classes) ? str(a.classes[i]) : '';
        const pole = Array.isArray(a.poles) ? str(a.poles[i]) : '';
        for (const [id, input] of ins.classes) input.checked = c === id;
        for (const [sym, input] of ins.poles) input.checked = pole === sym;
      });
    },
    focus: () => inputs[0]?.classes.values().next().value?.focus(),
  };
}

function moleculeWidget(q, api) {
  const read = () => (isObj(api.get(q.id)) ? { ...api.get(q.id) } : {});
  const write = (patch) => {
    const next = { ...read(), ...patch };
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    api.set(q.id, Object.keys(next).length ? next : undefined);
  };
  const shape = h('select', { class: 'select qpo-shape', 'aria-label': 'Molecular shape', dataset: { testid: 'polarity-shape' }, on: { change: (e) => write({ shape: e.target.value }) } },
    h('option', { value: '' }, 'Choose a shape'), MOLECULAR_GEOMETRIES.map((s) => h('option', { value: s }, s)));
  const radios = new Map();
  const polar = h('div', { class: 'qpo-choices', role: 'radiogroup', 'aria-label': 'Is the molecule polar or nonpolar' },
    Object.entries(POLARITIES).map(([id, label]) => {
      const r = radio(`qpo-${q.id}-mol`, id, label, false, () => write({ polarity: id }), `polarity-${id}`);
      radios.set(id, r.input);
      return r.el;
    }));
  const bonds = q.pairs.map((p) => h('li', { class: 'qpo-bondlist__item' }, `${atomText(q, p[0])} – ${atomText(q, p[1])}`));
  return {
    el: h('div', { class: 'qpo-root', dataset: { testid: 'polarity-widget' } },
      h('p', { class: 'qpo-formula' }, h('strong', null, 'Molecule: '), h('span', { class: 'formula', html: formulaToHTML(q.formula) })),
      h('p', { class: 'q-hint' }, 'Bonds in the molecule:'),
      h('ul', { class: 'qpo-bondlist', dataset: { testid: 'polarity-bonds' } }, bonds),
      h('label', { class: 'qpo-field' }, h('span', { class: 'qpo-field__label' }, 'Shape'), shape),
      h('div', { class: 'qpo-field' }, h('span', { class: 'qpo-field__label' }, 'Polarity'), polar)),
    refresh(answer) {
      const a = isObj(answer) ? answer : {};
      shape.value = str(a.shape);
      for (const [id, input] of radios) input.checked = a.polarity === id;
    },
    focus: () => shape.focus(),
  };
}

function render({ q, api }) {
  const w = q.mode === 'molecule' ? moleculeWidget(q, api) : bondWidget(q, api);
  w.refresh(api.get(q.id));
  return w;
}

function review(q, answer, { key } = {}) {
  const text = key ? def.keyText(q) : (def.isAnswered(q, answer) ? def.format(q, answer) : '');
  if (!text) return null;
  const note = key || def.grade(q, answer).full ? '' : feedbackFor(q, answer);
  return h('span', { class: 'qpo-review', dataset: { testid: 'polarity-review' } },
    h('span', { class: 'qpo-review__text' }, text), note ? h('span', { class: 'qpo-review__note' }, note) : null);
}

export default { type: 'polarity', render, review };
