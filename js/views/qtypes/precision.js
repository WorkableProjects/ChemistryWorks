// `precision` student widget, builder editor hook and review.
//   classify: for each target, two yes / no questions. Answer { "0": { accurate, precise }, ... }
//   place:    click the target (or arrow keys and Enter) to place the hits. Answer { hits: [[x, y], ...] }
// See js/lib/qtypes/precision.js.
import { h } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { def, PATTERNS, cleanHits, describeHit } from '../../lib/qtypes/precision.js';
import { targetSvg, pointerToTarget } from '../widgets/target-svg.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const STEP = 0.05;
const BIG_STEP = 0.2;
const LIMIT = 1.1;

const definitions = () => h('p', { class: 'q-hint' }, 'Accurate: the hits are close to the bullseye on average. Precise: the hits are close to each other.');

function classifyWidget(q, api) {
  let state = isObj(api.get(q.id)) ? structuredClone(api.get(q.id)) : {};
  const sync = [];
  const commit = () => {
    const out = {};
    for (const [k, v] of Object.entries(state)) if (isObj(v) && (v.accurate !== undefined || v.precise !== undefined)) out[k] = v;
    api.set(q.id, Object.keys(out).length ? structuredClone(out) : undefined, { debounce: true });
  };
  const group = (i, key, legend) => {
    const name = `qp-${q.id}-${i}-${key}`;
    const radios = [['yes', true], ['no', false]].map(([word, val]) => {
      const input = h('input', { type: 'radio', name, value: word, checked: state[i]?.[key] === val, dataset: { testid: `precision-t${i}-${key}-${word}` },
        on: { change: () => { state[i] = { ...(state[i] || {}), [key]: val }; commit(); } } });
      sync.push(() => { input.checked = state[i]?.[key] === val; });
      return h('label', { class: 'qp-choice' }, input, h('span', {}, word === 'yes' ? 'Yes' : 'No'));
    });
    return h('fieldset', { class: 'qp-fieldset' }, h('legend', { class: 'qp-legend' }, legend), h('div', { class: 'qp-choices' }, radios));
  };
  const cards = q.targets.map((t, i) => h('div', { class: 'qp-card', dataset: { testid: `precision-target-${i}` } },
    h('p', { class: 'qp-card__title' }, t.label || `Target ${i + 1}`),
    targetSvg(t.hits, { testid: `precision-svg-${i}` }),
    group(i, 'accurate', 'Accurate?'), group(i, 'precise', 'Precise?')));
  return {
    el: h('div', { class: 'qp-root', dataset: { testid: 'precision-widget' } }, definitions(), h('div', { class: 'qp-cards' }, cards)),
    refresh(answer) {
      const next = isObj(answer) ? answer : {};
      if (JSON.stringify(next) === JSON.stringify(state)) return;
      if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.qp-root')) return;
      state = structuredClone(next);
      sync.forEach((fn) => fn());
    },
    focus: () => cards[0] && cards[0].querySelector('input')?.focus(),
  };
}

function placeWidget(q, api) {
  let hits = cleanHits((api.get(q.id) || {}).hits);
  let cursor = [0, 0];
  const want = PATTERNS[q.request] || PATTERNS['accurate-precise'];
  const status = h('p', { class: 'qp-status', 'aria-live': 'polite', dataset: { testid: 'precision-status' } });
  const holder = h('div', { class: 'qp-board', tabindex: '0', role: 'application', dataset: { testid: 'precision-board' },
    'aria-label': `Dart-board target. Place ${q.hitsRequired} hits. Use the arrow keys to move the marker, Enter to place a hit, Backspace to remove the last hit.` });
  const commit = () => api.set(q.id, hits.length ? { hits: structuredClone(hits) } : undefined, { debounce: true });
  const draw = () => {
    holder.replaceChildren(targetSvg(hits, { cursor, numbered: true, label: `Dart-board target with ${hits.length} of ${q.hitsRequired} hits placed.` }));
    status.textContent = hits.length >= q.hitsRequired ? `All ${q.hitsRequired} hits are placed. Remove one to change it.` : `${hits.length} of ${q.hitsRequired} hits placed.`;
  };
  const place = (p) => {
    if (hits.length >= q.hitsRequired) { status.textContent = `All ${q.hitsRequired} hits are placed. Remove one to place another.`; return; }
    hits = [...hits, [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000]];
    commit(); draw();
  };
  holder.addEventListener('click', (e) => {
    const svg = holder.querySelector('svg');
    const p = svg ? pointerToTarget(svg, e.clientX, e.clientY) : null;
    if (p && Math.hypot(p[0], p[1]) <= LIMIT) { cursor = p; place(p); }
    holder.focus({ preventScroll: true });
  });
  holder.addEventListener('keydown', (e) => {
    const k = e.key;
    const step = e.shiftKey ? BIG_STEP : STEP;
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[k];
    if (move) {
      e.preventDefault();
      cursor = [Math.max(-LIMIT, Math.min(LIMIT, cursor[0] + move[0])), Math.max(-LIMIT, Math.min(LIMIT, cursor[1] + move[1]))];
      draw();
      status.textContent = `Marker at ${describeHit(cursor)}. ${hits.length} of ${q.hitsRequired} hits placed.`;
    } else if (k === 'Enter' || k === ' ') {
      e.preventDefault();
      const before = hits.length;
      place(cursor);
      if (hits.length > before && hits.length < q.hitsRequired) status.textContent = `Hit placed at ${describeHit(cursor)}. ${hits.length} of ${q.hitsRequired} hits placed.`;
    }
    else if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); undo(); }
  });
  const undo = () => { if (hits.length) { hits = hits.slice(0, -1); commit(); draw(); } };
  const btn = (label, testid, fn) => h('button', { type: 'button', class: 'btn btn--ghost btn--sm qp-btn', dataset: { testid }, on: { click: fn } }, label);
  draw();
  return {
    el: h('div', { class: 'qp-root', dataset: { testid: 'precision-widget' } },
      h('p', { class: 'qp-request' }, `Place ${q.hitsRequired} hits that look `, h('strong', {}, want.label.toLowerCase()), '.'),
      definitions(), holder,
      h('div', { class: 'qp-actions' }, btn('Remove last hit', 'precision-undo', undo), btn('Clear all', 'precision-clear', () => { hits = []; commit(); draw(); })),
      status),
    refresh(answer) {
      const next = cleanHits((isObj(answer) ? answer : {}).hits);
      if (JSON.stringify(next) === JSON.stringify(hits)) return;
      hits = next; draw();
    },
    focus: () => holder.focus(),
  };
}

function widget(q, api) { return q.mode === 'place' ? placeWidget(q, api) : classifyWidget(q, api); }

function review(q, answer, { key } = {}) {
  ensureCss('qt-precision');
  const text = key ? def.keyText(q) : def.isAnswered(q, answer) ? def.format(q, answer) : null;
  if (text === null) return null;
  const hits = q.mode === 'place' ? cleanHits((key ? def.correctAnswer(q) : answer || {}).hits) : [];
  return h('span', { class: 'qp-review', dataset: { testid: 'precision-review' } }, hits.length ? targetSvg(hits, { numbered: true, testid: 'precision-review-target' }) : null, h('span', { class: 'qp-review__text' }, text));
}

export default { type: 'precision', render: ({ q, api }) => widget(q, api), review };
