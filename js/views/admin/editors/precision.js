// Builder editor for `precision`: classify mode lists the targets (each made from a pattern, redrawn on demand, with a live
// picture); place mode sets the pattern the student must show and how many hits.
import { h, icon } from '../../../ui.js';
import { field } from '../common.js';
import { def, MODES, PATTERNS, PATTERN_IDS, MIN_TARGETS, MAX_TARGETS, classifyHits, generateHits, patternLabel, accurateWithin, preciseWithin, makeRand } from '../../../lib/qtypes/precision.js';
import { targetSvg } from '../../widgets/target-svg.js';
import { boundInput } from './measure-common.js';

const patternOf = (q, hits) => { const c = classifyHits(hits, accurateWithin(q), preciseWithin(q)); return c.accurate ? (c.precise ? 'accurate-precise' : 'accurate-not-precise') : (c.precise ? 'precise-not-accurate' : 'neither'); };
const fresh = (q, pattern, n) => generateHits(pattern, makeRand(Math.floor(Math.random() * 1e9) + 1), n, accurateWithin(q), preciseWithin(q));

export function precisionEditor(q, redraw, changed) {
  const modeSel = h('select', { class: 'select', 'aria-label': 'Mode', dataset: { testid: 'precision-ed-mode' }, on: { change: (e) => { q.mode = e.target.value; def.normalize(q); changed(); redraw(); } } },
    Object.entries(MODES).map(([k, label]) => h('option', { value: k, selected: q.mode === k }, label)));
  const patternSel = (value, onChange, testid, label) => h('select', { class: 'select', 'aria-label': label, dataset: { testid }, on: { change: (e) => onChange(e.target.value) } },
    PATTERN_IDS.map((p) => h('option', { value: p, selected: value === p }, PATTERNS[p].label)));

  let body;
  if (q.mode === 'place') {
    const holder = h('div', { class: 'qp-edit__preview', dataset: { testid: 'precision-ed-preview' } });
    const show = () => holder.replaceChildren(targetSvg(generateHits(q.request, makeRand(11), q.hitsRequired, accurateWithin(q), preciseWithin(q)), { numbered: true, label: 'An example of the hits that earn full credit.' }),
      h('p', { class: 'field__hint' }, 'An example of hits that earn full credit.'));
    show();
    body = h('div', { class: 'stack' },
      h('div', { class: 'adm-grid adm-grid--2' },
        field('Students show', patternSel(q.request, (v) => { q.request = v; show(); changed(); }, 'precision-ed-request', 'Pattern students show')),
        boundInput(q, 'hitsRequired', { label: 'Number of hits', type: 'number', min: '3', max: '10', step: '1', testid: 'precision-ed-hits', parse: (v) => Number(v) || 4, after: show, changed })),
      holder);
  } else {
    const list = h('div', { class: 'qp-edit__targets', dataset: { testid: 'precision-ed-targets' } });
    const addBtn = h('button', { type: 'button', class: 'btn btn--ghost btn--sm', dataset: { testid: 'precision-ed-add' }, on: { click: () => {
      if (q.targets.length >= MAX_TARGETS) return;
      q.targets.push({ hits: fresh(q, 'accurate-precise', 4) }); changed(); drawList();
    } } }, icon('plus', { size: 14 }), 'Add target');
    const drawList = () => {
      addBtn.disabled = q.targets.length >= MAX_TARGETS;
      list.replaceChildren(...q.targets.map((t, i) => {
        const pic = h('div', { class: 'qp-edit__pic' });
        const note = h('p', { class: 'field__hint' });
        const show = () => {
          pic.replaceChildren(targetSvg(t.hits, { numbered: true, testid: `precision-ed-svg-${i}` }));
          const c = classifyHits(t.hits, accurateWithin(q), preciseWithin(q));
          note.textContent = `Counts as: ${patternLabel(c.accurate, c.precise).toLowerCase()}`;
        };
        show();
        const count = h('input', { class: 'input', type: 'number', min: '3', max: '10', step: '1', value: t.hits.length, 'aria-label': `Hits in target ${i + 1}`, dataset: { testid: `precision-ed-count-${i}` } });
        const regen = (pattern) => { t.hits = fresh(q, pattern, Number(count.value) || 4); show(); changed(); };
        const sel = patternSel(patternOf(q, t.hits), regen, `precision-ed-pattern-${i}`, `Pattern of target ${i + 1}`);
        count.addEventListener('change', () => regen(sel.value));
        return h('div', { class: 'qp-edit__target', dataset: { testid: `precision-ed-target-${i}` } },
          pic,
          h('div', { class: 'stack' },
            h('p', { class: 'qp-card__title' }, `Target ${i + 1}`),
            field('Pattern', sel), field('Hits', count),
            note,
            h('div', { class: 'qp-actions' },
              h('button', { type: 'button', class: 'btn btn--ghost btn--sm', dataset: { testid: `precision-ed-redraw-${i}` }, on: { click: () => regen(sel.value) } }, icon('refresh', { size: 14 }), 'Redraw hits'),
              h('button', { type: 'button', class: 'btn btn--ghost btn--sm', 'aria-label': `Remove target ${i + 1}`, disabled: q.targets.length <= MIN_TARGETS || undefined, dataset: { testid: `precision-ed-remove-${i}` },
                on: { click: () => { q.targets.splice(i, 1); changed(); drawList(); } } }, icon('trash', { size: 14 }), 'Remove'))));
      }));
    };
    drawList();
    body = h('div', { class: 'stack' }, list, h('div', {}, addBtn));
  }
  return h('div', { class: 'stack' },
    field('Mode', modeSel),
    body,
    h('div', { class: 'adm-grid adm-grid--2' },
      boundInput(q, 'accurateWithin', { label: 'Accurate when the middle is within', hint: 'As a share of the target radius. Default 0.3.', type: 'number', min: '0.05', max: '1', step: '0.05', testid: 'precision-ed-acc', parse: (v) => (v === '' ? undefined : Number(v)), changed }),
      boundInput(q, 'preciseWithin', { label: 'Precise when hits are within', hint: 'Average distance between the hits and their middle. Default 0.3.', type: 'number', min: '0.05', max: '1', step: '0.05', testid: 'precision-ed-prec', parse: (v) => (v === '' ? undefined : Number(v)), changed })));
}

export default { type: 'precision', edit: ({ q, redraw, changed }) => precisionEditor(q, redraw, changed) };
