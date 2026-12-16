// sis-weightbar (docs/old/v9-sis-ui-plan.md section 7.9): one navy-ramp segment per category, a 0 to 100 scale, a labelled legend and
// a live total. update(rows, status) repaints without rebuilding the node, so typing in a weight input keeps its focus.
import { h, icon } from '../../../ui.js';
import { SETUP } from './copy.js';
import { fmtHund, fmtHundShort } from './model.js';

const RAMP = [100, 78, 56, 38, 22];
const TICKS = [0, 25, 50, 75, 100];

export function weightBar() {
  const bar = h('div', { class: 'sis-weightbar__bar', role: 'img', dataset: { testid: 'sis-weightbar' } });
  const under = h('span', { class: 'sis-weightbar__over', hidden: true });
  const track = h('div', { class: 'sis-weightbar__track' }, bar, under);
  const ticks = h('div', { class: 'sis-weightbar__ticks', 'aria-hidden': 'true' }, ...TICKS.map((t) => h('span', { class: 'sis-weightbar__tick', style: { left: `${t}%` } }, String(t))));
  const legend = h('ul', { class: 'sis-weightbar__legend', dataset: { testid: 'sis-weightbar-legend' } });
  const total = h('output', { class: 'sis-weightbar__total', 'aria-live': 'polite', dataset: { testid: 'sis-weight-total', state: 'exact' } });
  const el = h('div', { class: 'sis-weightbar' }, track, ticks, legend);

  function update(rows, st) {
    const sum = Number.isNaN(st.total) ? st.hund.filter((n) => !Number.isNaN(n)).reduce((a, b) => a + b, 0) : st.total;
    const scale = Math.max(sum, 10000);
    bar.replaceChildren(...rows.map((r, i) => {
      const w = Number.isNaN(st.hund[i]) ? 0 : st.hund[i];
      return h('span', { class: 'sis-weightbar__seg', style: { width: `${(w * 100) / scale}%`, background: `color-mix(in srgb, var(--primary) ${RAMP[i % RAMP.length]}%, var(--bg-elev))` } });
    }));
    const over = st.state === 'over';
    under.hidden = !over;
    if (over) under.style.width = `${((sum - 10000) * 100) / scale}%`;
    bar.setAttribute('aria-label', SETUP.meter.label(rows.map((r, i) => `${r.name.trim() || SETUP.categories.anyName} ${Number.isNaN(st.hund[i]) ? '?' : fmtHund(st.hund[i])}%`).join(', ')));
    legend.replaceChildren(...rows.map((r, i) => h('li', { class: 'sis-weightbar__item' },
      h('span', { class: 'sis-weightbar__swatch', 'aria-hidden': 'true', style: { background: `color-mix(in srgb, var(--primary) ${RAMP[i % RAMP.length]}%, var(--bg-elev))` } }),
      h('span', { class: 'sis-weightbar__name' }, r.name.trim() || SETUP.categories.anyName), ' ',
      h('span', { class: 'sis-weightbar__pct cs-num' }, Number.isNaN(st.hund[i]) ? '–' : `${fmtHundShort(st.hund[i])}%`))),
    ...(over ? [h('li', { class: 'sis-weightbar__item sis-weightbar__item--over' }, SETUP.meter.overLegend(fmtHund(sum - 10000)))] : []));
    total.dataset.state = st.state;
    const text = st.state === 'exact' ? SETUP.meter.exact(fmtHund(sum)) : st.state === 'under' ? SETUP.meter.under(fmtHund(sum), fmtHund(st.diff))
      : st.state === 'over' ? SETUP.meter.over(fmtHund(sum), fmtHund(-st.diff)) : SETUP.meter.invalid;
    total.replaceChildren(icon(st.state === 'exact' ? 'check' : 'alert', { size: 16 }), h('span', {}, text));
  }
  return { el, total, update };
}
