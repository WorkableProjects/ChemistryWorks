// Highlighter and strike-out for a question card. Keyboard reachable: toolbar buttons are normal buttons,
// strike mode turns option clicks (Enter / Space on a focused option too) into "rule out", and X toggles a focused option.
// marksBar({ card, qid, getStruck, setStruck }) -> { el, refresh() }

import { h, toast } from '../../ui.js';
import { segmentsFor, cleanHighlights } from './comfort-model.js';

// Highlights are stored as character offsets into the question text (math is skipped), so they survive a reload
// and a re-render. See comfort-model.js segmentsFor / cleanHighlights.
const textNodes = (container) => {
  const out = [];
  const walk = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement && n.parentElement.closest('.katex, .sr-only, script, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  while (walk.nextNode()) out.push(walk.currentNode);
  return out;
};

/** The current text selection inside `container` as [start, end] offsets, or null. */
export function selectionOffsets(container) {
  const sel = typeof getSelection === 'function' ? getSelection() : null;
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return null;
  let pos = 0; let start = -1; let end = -1;
  for (const n of textNodes(container)) {
    const len = n.nodeValue.length;
    if (!range.intersectsNode(n)) { pos += len; continue; }
    const from = n === range.startContainer ? range.startOffset : 0;
    const to = n === range.endContainer ? range.endOffset : len;
    if (to > from) { if (start < 0) start = pos + from; end = pos + to; }
    pos += len;
  }
  return start >= 0 && end > start ? [start, end] : null;
}

/** Wraps the offsets [start, end) in <mark> elements (one per text node they touch). */
export function applyHighlight(container, start, end) {
  const nodes = textNodes(container);
  const segs = segmentsFor(nodes.map((n) => n.nodeValue.length), start, end);
  for (const { node, from, to } of segs.reverse()) {
    const t = nodes[node];
    const r = document.createRange();
    r.setStart(t, from); r.setEnd(t, to);
    const mark = document.createElement('mark');
    mark.className = 'tool-mark';
    r.surroundContents(mark);
  }
}

export function clearHighlights(container) {
  container.querySelectorAll('mark.tool-mark').forEach((m) => { m.replaceWith(...m.childNodes); });
  container.normalize();
}

/** Redraws all stored highlights on the container. */
export function paintHighlights(container, list) {
  clearHighlights(container);
  for (const [a, b] of cleanHighlights(list)) { try { applyHighlight(container, a, b); } catch { /* text changed: skip */ } }
}

/** Wrap the current text selection (inside `container`) in <mark>. Returns the new offsets or null when it cannot. */
export function highlightSelection(container) {
  const off = selectionOffsets(container);
  if (!off) return null;
  getSelection().removeAllRanges();
  return off;
}

export function marksBar({ card, qid, getStruck, setStruck, getHighlights = () => [], setHighlights = () => {}, features = () => ({ highlight: true, eliminate: true }) }) {
  let strikeMode = false;
  const textArea = () => card.querySelector('.q-text');
  const OPTION = '.opt[data-option-id], .q-tf__btn[data-option-id]';
  const options = () => [...card.querySelectorAll(OPTION)];
  const hasOptions = () => options().length > 0;

  const hl = h('button', { type: 'button', class: 'btn btn--ghost btn--sm tool-btn', dataset: { testid: 'mark-highlight' },
    title: 'Select text in the question, then press to highlight it',
    on: { click: () => {
      const t = textArea();
      const off = t ? highlightSelection(t) : null;
      if (!off) { toast('Select some plain text in the question first.', { type: 'info' }); return; }
      setHighlights(cleanHighlights([...getHighlights(), off]));
      refresh();
    } } }, 'Highlight');
  const unhl = h('button', { type: 'button', class: 'btn btn--ghost btn--sm tool-btn', dataset: { testid: 'mark-clear-highlights' },
    on: { click: () => { setHighlights([]); refresh(); } } }, 'Clear highlights');
  const strike = h('button', { type: 'button', class: 'btn btn--ghost btn--sm tool-btn', 'aria-pressed': 'false', hidden: true, dataset: { testid: 'mark-strike-mode' },
    title: 'Cross-out mode: choosing an option rules it out instead of answering. You can also press X on a focused option.',
    on: { click: () => { strikeMode = !strikeMode; sync(); } } }, 'Cross out options');

  function toggleStruck(optEl) {
    const id = optEl.dataset.optionId;
    const cur = new Set(getStruck());
    if (cur.has(id)) cur.delete(id); else cur.add(id);
    setStruck([...cur]);
    refresh();
  }
  function sync() {
    strike.setAttribute('aria-pressed', String(strikeMode));
    strike.classList.toggle('is-on', strikeMode);
    card.classList.toggle('is-strike-mode', strikeMode);
  }
  function refresh() {
    const f = features();
    hl.hidden = !f.highlight; unhl.hidden = !f.highlight;
    el.hidden = !f.highlight && !f.eliminate;
    if (!f.eliminate && strikeMode) { strikeMode = false; sync(); }
    const t = textArea();
    if (t) {
      const want = JSON.stringify(cleanHighlights(getHighlights()));
      if (t.dataset.cwHl !== want || (cleanHighlights(getHighlights()).length && !t.querySelector('mark.tool-mark'))) { paintHighlights(t, getHighlights()); t.dataset.cwHl = want; }
    }
    const struck = new Set(getStruck());
    strike.hidden = !hasOptions() || !f.eliminate;
    for (const o of options()) {
      const on = struck.has(o.dataset.optionId);
      o.classList.toggle('is-struck', on);
      let sr = o.querySelector('.tool-struck-sr');
      if (on && !sr) { sr = h('span', { class: 'sr-only tool-struck-sr' }, ' (ruled out)'); o.appendChild(sr); }
      if (!on && sr) sr.remove();
    }
  }
  // Capture phase: in strike mode the click never reaches the option's own handler, so the answer does not change.
  card.addEventListener('click', (e) => {
    const o = strikeMode ? e.target.closest?.(OPTION) : null;
    if (!o || !card.contains(o)) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    toggleStruck(o);
  }, true);
  card.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'x' || e.ctrlKey || e.metaKey || e.altKey || !features().eliminate) return;
    const o = e.target.closest?.(OPTION);
    if (!o) return;
    e.preventDefault(); e.stopPropagation();
    toggleStruck(o);
  });
  const el = h('div', { class: 'tool-marks', role: 'group', 'aria-label': 'Marking tools', dataset: { testid: 'marks-bar' } }, hl, unhl, strike);
  return { el, refresh };
}
