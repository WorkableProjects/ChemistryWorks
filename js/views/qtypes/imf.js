// `imf` student widget and review. Strongest mode: pick the strongest force for each substance. Rank mode: reuse the `ordering`
// widget to put the substances in order of boiling point, then pick the reason. Answer shapes: see js/lib/qtypes/imf.js.
import { h } from '../../ui.js';
import { ensureCssAll } from '../../lib/css-loader.js';
import { formulaToHTML } from '../../lib/formula.js';
import { IMFS, IMF_IDS, REASONS, REASON_IDS, def, feedbackFor, substanceLabel, substanceName } from '../../lib/qtypes/imf.js';
import ordering from './ordering.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === undefined || v === null ? '' : String(v));

function strongestWidget(q, api) {
  const read = () => {
    const a = isObj(api.get(q.id)) ? api.get(q.id) : {};
    return q.substances.map((_, i) => str(Array.isArray(a.imf) ? a.imf[i] : ''));
  };
  const selects = q.substances.map((s, i) => h('select', { class: 'select qim-select', 'aria-label': `Strongest force in ${s.formula}`, dataset: { testid: `imf-select-${i}` },
    on: { change: (e) => { const next = read(); next[i] = e.target.value; api.set(q.id, next.some(Boolean) ? { imf: next } : undefined); } } },
  h('option', { value: '' }, 'Choose a force'),
  IMF_IDS.map((id) => h('option', { value: id }, IMFS[id]))));
  const rows = q.substances.map((s, i) => h('li', { class: 'qim-row', dataset: { testid: `imf-row-${i}` } },
    h('span', { class: 'qim-sub' }, h('span', { class: 'formula', html: formulaToHTML(s.formula) }), substanceName(s) ? h('span', { class: 'qim-sub__name' }, substanceName(s)) : null),
    selects[i]));
  return {
    el: h('div', { class: 'qim-root', dataset: { testid: 'imf-widget' } },
      h('p', { class: 'q-hint' }, 'Choose the strongest force between the particles of each substance. Ionic compounds are in water.'),
      h('ul', { class: 'qim-rows' }, rows)),
    refresh(answer) {
      const a = isObj(answer) && Array.isArray(answer.imf) ? answer.imf : [];
      selects.forEach((sel, i) => { sel.value = str(a[i]); });
    },
    focus: () => selects[0]?.focus(),
  };
}

function rankWidget(q, api) {
  const key = def.correctAnswer(q).order;
  const read = () => (isObj(api.get(q.id)) ? api.get(q.id) : {});
  const write = (patch) => {
    const next = { ...read(), ...patch };
    if (!Array.isArray(next.order) || !next.order.length) delete next.order;
    if (!next.reason) delete next.reason;
    api.set(q.id, Object.keys(next).length ? next : undefined);
  };
  // Start in a fixed scrambled order that is not the answer: rotate the key by one.
  const start = key.length > 1 ? key.slice(1).concat(key[0]) : key.slice();
  let sub = null;
  sub = ordering.render({
    q: { id: q.id, items: start.map((id) => ({ id, text: substanceLabel(q.substances[Number(id)]) })), topLabel: 'Lowest boiling point', bottomLabel: 'Highest boiling point' },
    api: { get: () => read().order, set: (id, order) => { write({ order }); sub.refresh(order); } },
  });
  const select = h('select', { class: 'select qim-reason', 'aria-label': 'Because', dataset: { testid: 'imf-reason' }, on: { change: (e) => write({ reason: e.target.value }) } },
    h('option', { value: '' }, 'Choose a reason'), REASON_IDS.map((id) => h('option', { value: id }, REASONS[id])));
  return {
    el: h('div', { class: 'qim-root', dataset: { testid: 'imf-widget' } },
      h('p', { class: 'q-hint' }, 'Order the substances from the lowest to the highest boiling point.'),
      sub.el,
      h('label', { class: 'qim-because' }, h('span', { class: 'qim-because__label' }, 'Because'), select)),
    refresh(answer) {
      sub.refresh(isObj(answer) ? answer.order : undefined);
      select.value = str(isObj(answer) ? answer.reason : '');
    },
    focus: () => select.focus(),
  };
}

function render({ q, api }) {
  ensureCssAll(['qt-ordering']);
  const w = q.mode === 'rank' ? rankWidget(q, api) : strongestWidget(q, api);
  w.refresh(api.get(q.id));
  return w;
}

function review(q, answer, { key } = {}) {
  const text = key ? def.keyText(q) : (def.isAnswered(q, answer) ? def.format(q, answer) : '');
  if (!text) return null;
  const note = key || def.grade(q, answer).full ? '' : feedbackFor(q, answer);
  return h('span', { class: 'qim-review', dataset: { testid: 'imf-review' } },
    h('span', { class: 'qim-review__text' }, text), note ? h('span', { class: 'qim-review__note' }, note) : null);
}

export default { type: 'imf', render, review };
