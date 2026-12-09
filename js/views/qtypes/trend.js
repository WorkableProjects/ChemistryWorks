// `trend` student widget and review. Rank mode reuses the `ordering` widget (drag, arrow buttons, keyboard) and adds a
// "because" dropdown; arrows mode shows the periodic table and two direction pickers. Answer shapes: see js/lib/qtypes/trend.js.
import { h, seededShuffle } from '../../ui.js';
import { ensureCssAll } from '../../lib/css-loader.js';
import { ELEMENTS } from '../../lib/elements.js';
import { PROPERTIES } from '../../lib/chemdata-trends.js';
import { REASONS, REASON_IDS, def, feedbackFor, propertyLabel } from '../../lib/qtypes/trend.js';
import ordering from './ordering.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v === undefined || v === null ? '' : String(v));

/** The items in a scrambled order that is the same for a student every time and never the answer itself. */
function scrambled(q, key) {
  const items = q.items.slice();
  let out = seededShuffle(items, q.id);
  if (key && out.every((x, i) => x === key[i]) && out.length > 1) out = out.slice(1).concat(out[0]);
  return out;
}

/** A periodic table for looking at, with the question's elements marked. */
export function tableView(highlight = []) {
  const marked = new Set(highlight);
  const at = (period, group) => ELEMENTS.find((x) => x.period === period && x.group === group);
  const rows = [];
  for (let period = 1; period <= 7; period++) {
    const cells = [h('th', { scope: 'row', class: 'qtr-head' }, String(period))];
    for (let g = 1; g <= 18; g++) {
      const e = at(period, g);
      cells.push(e ? h('td', { class: ['qtr-cell', marked.has(e.symbol) && 'is-marked'] }, e.symbol) : h('td', { class: 'qtr-gap' }));
    }
    rows.push(h('tr', {}, cells));
  }
  const head = h('tr', {}, h('td', {}), Array.from({ length: 18 }, (_, i) => h('th', { scope: 'col', class: 'qtr-head' }, String(i + 1))));
  const label = `Periodic table with groups 1 to 18 across and periods 1 to 7 down.${marked.size ? ` Marked: ${[...marked].join(', ')}.` : ''}`;
  return h('div', { class: 'qtr-table', role: 'img', 'aria-label': label },
    h('div', { class: 'qtr-scroll', 'aria-hidden': 'true' }, h('table', { class: 'qtr-grid' }, h('thead', {}, head), h('tbody', {}, rows))));
}

function rankWidget(q, api) {
  const key = def.correctAnswer(q).order;
  const start = scrambled(q, key);
  const read = () => { const a = api.get(q.id); return isObj(a) ? a : {}; };
  let sub = null;
  const write = (patch) => {
    const next = { ...read(), ...patch };
    if (!Array.isArray(next.order) || !next.order.length) delete next.order;
    if (!next.reason) delete next.reason;
    api.set(q.id, Object.keys(next).length ? next : undefined);
  };
  sub = ordering.render({
    q: { id: q.id, items: start.map((x) => ({ id: x, text: x })),
      topLabel: q.direction === 'decreasing' ? 'Largest' : 'Smallest', bottomLabel: q.direction === 'decreasing' ? 'Smallest' : 'Largest' },
    api: {
      get: () => read().order,
      set: (id, order) => { write({ order }); sub.refresh(order); },
    },
  });
  const select = q.reasons === false ? null : h('select', { class: 'select qtr-reason', 'aria-label': 'Because', dataset: { testid: 'trend-reason' },
    on: { change: (e) => write({ reason: e.target.value }) } },
  h('option', { value: '' }, 'Choose a reason'),
  REASON_IDS.map((id) => h('option', { value: id }, REASONS[id])));
  const sync = (answer) => { if (select) select.value = str(isObj(answer) ? answer.reason : ''); };
  sync(api.get(q.id));
  return {
    el: h('div', { class: 'qtr-root', dataset: { testid: 'trend-widget' } },
      h('p', { class: 'q-hint' }, `${propertyLabel(q.property)}${PROPERTIES[q.property].unit ? ` (${PROPERTIES[q.property].unit})` : ''}: order the items from ${q.direction === 'decreasing' ? 'largest to smallest' : 'smallest to largest'}.`),
      sub.el,
      select ? h('label', { class: 'qtr-because' }, h('span', { class: 'qtr-because__label' }, 'Because'), select) : null),
    refresh(answer) {
      sub.refresh(isObj(answer) ? answer.order : undefined);
      sync(answer);
    },
    focus: () => (select || sub.el.querySelector('button'))?.focus(),
  };
}

const ARROW_CHOICES = {
  across: { legend: 'Across a period', options: [['left', 'Left', '←'], ['right', 'Right', '→']] },
  down: { legend: 'Down a group', options: [['up', 'Up', '↑'], ['down', 'Down', '↓']] },
};

function arrowsWidget(q, api) {
  const radios = new Map();
  const read = () => { const a = api.get(q.id); return isObj(a) ? a : {}; };
  const group = (axis) => {
    const spec = ARROW_CHOICES[axis];
    const name = `trend-${q.id}-${axis}`;
    return h('fieldset', { class: 'qtr-pick', dataset: { testid: `trend-${axis}` } },
      h('legend', { class: 'qtr-pick__legend' }, spec.legend),
      h('p', { class: 'qtr-pick__hint' }, `${propertyLabel(q.property)} increases ${axis === 'across' ? 'toward the…' : 'going…'}`),
      h('div', { class: 'qtr-pick__opts' }, spec.options.map(([value, label, arrow]) => {
        const input = h('input', { type: 'radio', name, value, class: 'qtr-pick__radio', on: { change: () => api.set(q.id, { ...read(), [axis]: value }) } });
        radios.set(`${axis}:${value}`, input);
        return h('label', { class: 'qtr-pick__card', dataset: { testid: `trend-${axis}-${value}` } }, input, h('span', { class: 'qtr-pick__arrow', 'aria-hidden': 'true' }, arrow), h('span', {}, label));
      })));
  };
  return {
    el: h('div', { class: 'qtr-root', dataset: { testid: 'trend-widget' } },
      h('p', { class: 'q-hint' }, 'Look at the periodic table, then choose the direction in which the value gets larger.'),
      tableView(q.items),
      h('div', { class: 'qtr-picks' }, group('across'), group('down'))),
    refresh(answer) {
      const a = isObj(answer) ? answer : {};
      for (const [k, input] of radios) { const [axis, value] = k.split(':'); input.checked = a[axis] === value; }
    },
    focus: () => radios.values().next().value?.focus(),
  };
}

function render({ q, api }) {
  ensureCssAll(['qt-ordering']);
  const w = q.mode === 'arrows' ? arrowsWidget(q, api) : rankWidget(q, api);
  w.refresh(api.get(q.id));
  return w;
}

function review(q, answer, { key } = {}) {
  const text = key ? def.keyText(q) : (def.isAnswered(q, answer) ? def.format(q, answer) : '');
  if (!text) return null;
  const note = key ? '' : (def.grade(q, answer).full ? '' : feedbackFor(q, answer));
  return h('span', { class: 'qtr-review', dataset: { testid: 'trend-review' } },
    h('span', { class: 'qtr-review__text' }, text), note ? h('span', { class: 'qtr-review__note' }, note) : null);
}

export default { type: 'trend', render, review };
