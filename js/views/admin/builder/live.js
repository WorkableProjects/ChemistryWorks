// Builder live preview (8.0): the question you are editing, drawn the way a student sees it, beside the editor.
// It follows focus: click into any question (or a part of a multipart question) and the preview switches to it.

import { h, mount, richText, renderMath } from '../../../ui.js';
import { TYPE_LABELS } from '../../../lib/schema.js';
import { withQuestionImage } from '../../question-image.js';
import { debounce } from '../common.js';
import { S } from './state.js';

export function createLivePreview(bc) {
  const body = h('div', { class: 'bld-live__body', tabindex: '0', role: 'region', 'aria-label': 'Student view of the question', dataset: { testid: 'builder-live-body' } });
  const title = h('span', { class: 'bld-live__q' });
  bc.liveEl = h('section', { class: 'bld-live', 'aria-label': 'Student preview of the selected question', dataset: { testid: 'builder-live' } },
    h('div', { class: 'bld-live__head' }, h('strong', {}, 'Student view'), title),
    body);
  bc.activeQ = null;

  async function draw() {
    const qs = S.test.questions;
    const q = qs.includes(bc.activeQ) ? bc.activeQ : qs[0];
    if (!q) { title.textContent = ''; mount(body, h('p', { class: 'faint' }, 'Add a question to see how students will see it.')); return; }
    const n = qs.indexOf(q) + 1;
    title.textContent = `Question ${n} · ${TYPE_LABELS[q.type] || q.type}`;
    try {
      const { buildWidget } = await import('../../runner/widgets.js');
      const answers = {};
      const w = buildWidget(q, { get: (id) => answers[id], set: (id, v) => { answers[id] = v; } });
      const card = h('div', { class: 'bld-live__card', inert: true },
        withQuestionImage(q.type === 'hotspot' ? { ...q, image: undefined } : q, w.textEl || richText(q.text || '', 'div', 'q-text')), w.el);
      labelParts(card, n);
      mount(body, card);
      try { w.refresh(undefined); } catch { /* ignore */ }
      renderMath(body);
    } catch {
      mount(body, h('p', { class: 'muted' }, 'This question is not complete enough to preview yet.'));
    }
  }
  bc.drawLive = debounce(draw, 200);
  bc.cleanups.push(() => bc.drawLive.cancel());
  bc.setActiveQ = (q) => { if (q && q !== bc.activeQ) { bc.activeQ = q; bc.drawLive(); } };
  draw();
}

/** Multipart parts read as 3A, 3B, … (question number + part letter) instead of (a), (b). */
export function labelParts(root, n) {
  root.querySelectorAll('.mp-part__label').forEach((el, k) => {
    const letter = (el.dataset.letter || String.fromCharCode(97 + k)).toUpperCase();
    el.textContent = `${n}${letter}`;
  });
}
