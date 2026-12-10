// `instrument` student widget and review: a drawn measuring instrument and a box for the reading.
// Answer: the reading as text. See js/lib/qtypes/instrument.js.
import { h } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { def, isDigital } from '../../lib/qtypes/instrument.js';
import { instrumentStage } from '../widgets/instrument-svg.js';

const str = (v) => (v === undefined || v === null ? '' : String(v));

function widget(q, api) {
  const hintId = `qi-hint-${q.id}`;
  const hint = isDigital(q)
    ? 'Write every digit the display shows.'
    : 'Write every certain digit from the scale and one more digit that you estimate. Tap the picture to zoom.';
  const input = h('input', {
    class: 'input q-input qi-input', type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off',
    placeholder: 'Reading', 'aria-label': `Your reading${q.unit ? ` in ${q.unit}` : ''}`, 'aria-describedby': hintId, dataset: { testid: 'instrument-input' },
    on: { input: () => api.set(q.id, input.value, { debounce: true }) },
  });
  return {
    el: h('div', { class: 'qi-root', dataset: { testid: 'instrument-widget' } },
      instrumentStage(q),
      h('p', { class: 'q-hint', id: hintId }, hint),
      h('div', { class: 'q-field' }, input, q.unit ? h('span', { class: 'q-unit' }, q.unit) : null)),
    refresh(answer) {
      if (document.activeElement !== input) input.value = str(answer);
    },
    focus: () => input.focus(),
  };
}

function review(q, answer, { key } = {}) {
  ensureCss('qt-instrument');
  if (key) return h('span', { class: 'qi-review', dataset: { testid: 'instrument-review' } }, def.keyText(q));
  if (!def.isAnswered(q, answer)) return null;
  return h('span', { class: 'qi-review', dataset: { testid: 'instrument-review' } }, def.format(q, answer));
}

export default { type: 'instrument', render: ({ q, api }) => widget(q, api), review };
