// "Show your work": an optional small drawing area under a question with `showWork: true`. The work is stored in the attempt at
// answers['<qid>__work'] (see workKey), is never graded, and is shown to the teacher next to the answer. Called from one line in cards.js.
import { h } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { workKey, answerHasContent } from '../../lib/sketch-strokes.js';

/**
 * Adds the collapsible area after `anchor` (the question's answer widget) when the question asks for it.
 * Returns the <details> element, or null. The drawing tools load the first time the area opens.
 */
export function attachShowWork(rt, q, anchor) {
  if (!q || !q.showWork || !anchor) return null;
  const { state } = rt;
  ensureCss('qt-sketch');
  const key = workKey(q.id);
  const body = h('div', { class: 'sw__body' });
  const details = h('details', { class: 'sw', dataset: { testid: 'show-work' } },
    h('summary', {}, 'Show your work', h('span', { class: 'sw__hint' }, 'Optional. Your teacher can see it. It is not graded by the computer.')), body);
  let started = false;
  const start = async () => {
    if (started) return;
    started = true;
    const { createSketchPad } = await import('../widgets/sketch-canvas.js');
    const pad = createSketchPad({
      q: { background: 'grid' }, width: 640, height: 280, compact: true, withAlt: false, uid: `work-${q.id}`, label: 'Drawing area for your work', testid: 'show-work-pad',
      initial: state.answers[key],
      onChange: (answer) => {
        if (state.done || state.submitting) return;
        if (answer && answerHasContent(answer)) state.answers[key] = answer; else delete state.answers[key];
        rt.persist(true);
      },
    });
    body.append(pad.el);
  };
  details.addEventListener('toggle', () => { if (details.open) start(); });
  if (answerHasContent(state.answers[key])) { details.open = true; start(); } // work already saved: show it
  anchor.after(details);
  return details;
}
