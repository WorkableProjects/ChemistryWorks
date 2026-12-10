// `sketch` editor: the drawing background (blank, grid, axes, a picture), the tools students get, and the rubric.
import { h, icon } from '../../../ui.js';
import { field, iconButton } from '../common.js';
import { TOOL_IDS, TOOL_LABELS } from '../../../lib/sketch-strokes.js';
import { BACKGROUNDS } from '../../../lib/qtypes/sketch.js';

const BG_LABELS = { blank: 'Blank page', grid: 'Grid paper', axes: 'Graph axes', image: 'A picture' };

function sketchEditor(q, redraw, changed) {
  q.rubric = Array.isArray(q.rubric) ? q.rubric : [];
  const bgSel = h('select', { class: 'select', 'aria-label': 'Drawing background', dataset: { testid: 'sketch-ed-background' }, on: { change: () => { q.background = bgSel.value; if (q.background === 'image' && !q.backgroundImage) q.backgroundImage = { url: '', alt: '' }; changed(); redraw(); } } },
    BACKGROUNDS.map((b) => h('option', { value: b, selected: q.background === b }, BG_LABELS[b])));
  const text = (obj, key, label, testid, placeholder = '') => {
    const inp = h('input', { class: 'input', type: 'text', value: obj[key] ?? '', placeholder, dataset: { testid }, on: { input: () => { obj[key] = inp.value; changed(); } } });
    return field(label, inp);
  };
  const num = (obj, key, label, testid) => {
    const inp = h('input', { class: 'input', type: 'number', min: '0', step: 'any', value: obj[key] ?? '', dataset: { testid }, on: { input: () => { obj[key] = inp.value.trim() === '' ? '' : Number(inp.value); changed(); } } });
    return field(label, inp);
  };
  let bgExtra = null;
  if (q.background === 'image') {
    q.backgroundImage = q.backgroundImage || { url: '', alt: '' };
    bgExtra = h('div', { class: 'adm-grid adm-grid--2' },
      text(q.backgroundImage, 'url', 'Picture address', 'sketch-ed-image-url', 'https://...'),
      text(q.backgroundImage, 'alt', 'Picture description (for screen readers)', 'sketch-ed-image-alt'));
  } else if (q.background === 'axes') {
    q.axes = q.axes || { xLabel: 'x', yLabel: 'y', xMax: 10, yMax: 10 };
    bgExtra = h('div', { class: 'adm-grid adm-grid--4' },
      text(q.axes, 'xLabel', 'Horizontal label', 'sketch-ed-xlabel'), text(q.axes, 'yLabel', 'Vertical label', 'sketch-ed-ylabel'),
      num(q.axes, 'xMax', 'Horizontal maximum', 'sketch-ed-xmax'), num(q.axes, 'yMax', 'Vertical maximum', 'sketch-ed-ymax'));
  }

  const tools = h('div', { class: 'row row--wrap', role: 'group', 'aria-label': 'Tools students can use' },
    TOOL_IDS.map((id) => {
      const box = h('input', { type: 'checkbox', checked: q.tools.includes(id), dataset: { testid: `sketch-ed-tool-${id}` }, on: { change: () => {
        const next = TOOL_IDS.filter((t) => (t === id ? box.checked : q.tools.includes(t)));
        if (!next.length) { box.checked = true; return; } // at least one tool
        q.tools = next; changed();
      } } });
      return h('label', { class: 'adm-inline' }, box, h('span', {}, TOOL_LABELS[id]));
    }));

  const sumEl = h('p', { class: 'field__hint', dataset: { testid: 'rubric-total' } });
  const rubricSum = () => Math.round(q.rubric.reduce((s, r) => s + (Number(r.points) || 0), 0) * 100) / 100;
  const showSum = () => {
    const sum = rubricSum();
    const ok = !q.rubric.length || sum === Number(q.points);
    sumEl.textContent = q.rubric.length ? `Rubric total: ${sum} pt${sum === 1 ? '' : 's'}${ok ? ' ✓' : ` (question is worth ${q.points})`}` : 'No rubric: you will type points freely while grading.';
    sumEl.classList.toggle('field-error', !ok);
  };
  const rows = q.rubric.map((r, i) => {
    const txt = h('input', { class: 'input', value: r.text || '', placeholder: `Criterion ${i + 1}`, 'aria-label': `Rubric criterion ${i + 1}`, dataset: { testid: `rubric-text-${i}` }, on: { input: () => { r.text = txt.value; changed(); } } });
    const pts = h('input', { class: 'input adm-points', type: 'number', min: '0', step: 'any', value: r.points ?? 1, 'aria-label': `Rubric criterion ${i + 1} points`, dataset: { testid: `rubric-points-${i}` },
      on: { input: () => { r.points = pts.value.trim() === '' ? '' : Number(pts.value); showSum(); changed(); } } });
    return h('div', { class: 'adm-opt adm-opt--plain' }, txt, pts, iconButton('x', 'Remove criterion', () => { q.rubric.splice(i, 1); redraw(); changed(); }, { testid: `rubric-remove-${i}` }));
  });
  const note = h('textarea', { class: 'textarea', rows: 3, placeholder: 'What a good drawing shows (optional)', dataset: { testid: 'sketch-ed-note' }, on: { input: () => { q.sampleNote = note.value; changed(); } } });
  note.value = q.sampleNote || '';
  showSum();
  return h('div', { class: 'stack' },
    h('p', { class: 'notice notice--info' }, icon('info'), h('span', {}, 'Not auto-graded. In the Grading tab you view each drawing at full size, mark it in red and tick rubric criteria.')),
    h('div', { class: 'adm-grid adm-grid--2' }, field('Background', bgSel)),
    bgExtra,
    h('div', { class: 'field__label' }, 'Tools'), tools,
    h('div', { class: 'field__label' }, 'Rubric criteria'),
    h('div', { class: 'adm-opts' }, rows),
    h('div', { class: 'row row--wrap' },
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'add-rubric' }, on: { click: () => { q.rubric.push({ text: '', points: 1 }); redraw(); changed(); } } }, icon('plus', { size: 16 }), 'Add criterion')),
    sumEl,
    field('Teacher note', note, 'Shown to you while grading, and to students in the review if "Show correct answers" is on.'));
}

export default { type: 'sketch', edit: ({ q, redraw, changed }) => sketchEditor(q, redraw, changed) };
