// `sketch` student widget: a drawing canvas (pen, highlighter, eraser, shapes, text, undo/redo) that autosaves through api.set.
// review() gives the PNG of a stored drawing for results, grading and the PDF; annotate() is the teacher's red layer on top.
import { h, richText } from '../../ui.js';
import { createSketchPad, sketchCanvas, sketchImage } from '../widgets/sketch-canvas.js';
import { parseAnswer, encodeAnnotation } from '../../lib/sketch-strokes.js';

const pointsLabel = (p) => `${p} ${Number(p) === 1 ? 'pt' : 'pts'}`;
const MAX_WIDTH = { sm: 280, md: 460, lg: 700 };

function sketchWidget({ q, api, readOnly, uid }) {
  if (readOnly) {
    const holder = h('div', { class: 'sk-wrap', dataset: { testid: 'sketch-widget' } });
    const draw = (a) => holder.replaceChildren(sketchCanvas(a, q));
    draw(api.get(q.id));
    return { el: holder, refresh: draw };
  }
  const pad = createSketchPad({
    q, uid: uid || q.id, initial: api.get(q.id), label: `Drawing area for question`, withAlt: true,
    onChange: (answer) => api.set(q.id, answer, { debounce: true }),
  });
  const rubric = q.showRubric !== false && Array.isArray(q.rubric) && q.rubric.length
    ? h('div', { class: 'q-rubric', dataset: { testid: 'sketch-rubric' } },
      h('p', { class: 'q-rubric__title' }, 'How this will be graded'),
      h('ul', {}, q.rubric.map((r) => h('li', {}, richText(r.text, 'span'), h('span', { class: 'pill' }, pointsLabel(r.points))))))
    : null;
  const el = h('div', { class: 'sk-wrap', dataset: { testid: 'sketch-widget' } }, rubric, pad.el,
    h('p', { class: 'q-hint' }, 'Your teacher will grade this drawing. It saves as you draw.'));
  return { el, refresh: (answer) => pad.set(answer), focus: () => pad.focus(), destroy: () => pad.destroy() };
}

export default {
  type: 'sketch',
  render: (ctx) => sketchWidget(ctx),
  /** The picture of a stored drawing (null when there is none or for the answer key). */
  review(q, answer, { key = false, size = 'md', annotation = null } = {}) {
    if (key || !parseAnswer(answer)) return null;
    return sketchImage(answer, q, { annotation, maxWidth: MAX_WIDTH[size] || MAX_WIDTH.md });
  },
  /**
   * The teacher's view: the drawing at full size with a red layer to mark on. `annotation` is the stored string ('' for none);
   * onChange(string) gets the new one. Returns { el, getAnnotation() }.
   */
  annotate(q, answer, { annotation = '', onChange } = {}) {
    const base = parseAnswer(answer);
    let init = null;
    try { init = annotation ? JSON.parse(annotation) : null; } catch { init = null; }
    let current = annotation || '';
    const pad = createSketchPad({
      q, base, note: true, initial: init, withAlt: false, label: 'Drawing with your marks', testid: 'sketch-annotator',
      maxChars: 10800,
      onChange: (a) => { const m = a ? parseAnswer(a) : null; current = m ? encodeAnnotation(m) : ''; if (typeof onChange === 'function') onChange(current); },
    });
    return { el: pad.el, getAnnotation: () => current };
  },
};
