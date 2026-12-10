// `percenterror` student widget and review. Answer: the percentage as text. See js/lib/qtypes/percenterror.js.
import { h } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { def } from '../../lib/qtypes/percenterror.js';
import { sciInput } from '../widgets/sci-input.js';

const str = (v) => (v === undefined || v === null ? '' : String(v));
const chip = (label, value, unit) => h('li', { class: 'qd-chip' }, h('span', { class: 'qd-chip__label' }, label), h('span', { class: 'qd-chip__value' }, `${value} ${unit}`.trim()));

function widget(q, api) {
  const box = sciInput({ label: 'Percent error', testid: 'percenterror-input', value: str(api.get(q.id)), onInput: (t) => api.set(q.id, t, { debounce: true }) });
  return {
    el: h('div', { class: 'qd-root', dataset: { testid: 'percenterror-widget' } },
      h('ul', { class: 'qd-givens', 'aria-label': 'Given values' }, chip('Experimental value', q.experimental, q.unit), chip('Accepted value', q.accepted, q.unit)),
      h('p', { class: 'q-hint' }, q.signed
        ? 'Keep the sign: a negative percent error means the experimental value is below the accepted value.'
        : 'Give the percent error as a positive number (the absolute value).'),
      h('div', { class: 'qd-answer' }, box.el, h('span', { class: 'q-unit' }, '%'))),
    refresh(answer) { box.set(str(answer)); },
    focus: () => box.focus(),
  };
}

function review(q, answer, { key } = {}) {
  ensureCss('qt-percenterror');
  if (key) return h('span', { class: 'qd-review', dataset: { testid: 'percenterror-review' } }, def.keyText(q));
  if (!def.isAnswered(q, answer)) return null;
  return h('span', { class: 'qd-review', dataset: { testid: 'percenterror-review' } }, def.format(q, answer));
}

export default { type: 'percenterror', render: ({ q, api }) => widget(q, api), review };
