// ChemSIS student pages: small shared view helpers (grade chip, scale, links). The numbers all come from the engine result.
import { h } from '../../../ui.js';
import { scaleMarker } from '../../../lib/sis/grade.js';
import { spokenLetter } from '../../../lib/sis/scale.js';
import { sisGrade } from '../parts/grade.js';
import { sisScale } from '../parts/scale.js';
import { STUDENT } from './copy.js';

const pctWords = (display) => String(display).replace(/%$/, '');

/** sis-grade for an engine result: chip + percent, or "No grades yet". */
export function gradeEl(result, size = '') {
  if (!result || result.empty) return h('span', { html: sisGrade({ empty: true, size, emptyLabel: 'No grades yet' }) });
  return h('span', { html: sisGrade({ letter: result.letter, percentText: result.display, ariaLabel: `${spokenLetter(result.letter)}, ${pctWords(result.display)} percent`, size }) });
}

/** The marker numbers of a result: { position (0..100), aria, below50 }. */
function marker(result) {
  const m = scaleMarker(result.exact);
  return { position: m.position * 100, aria: m.ariaLabel, below50: m.below50 };
}

/**
 * The sis-scale ruler as a live view. update(base, whatIf) repaints; while a what-if is showing the hollow marker moves in place
 * (so the 200 ms transform transition runs), and the ruler is rebuilt only when the kind of picture changes.
 */
export function scaleView(size = 'lg') {
  const host = h('div', { class: 'sis-student__scale', dataset: { testid: 'sis-student-scale' } });
  let kind = '';
  function update(base, wi) {
    const hasBase = base && !base.empty;
    const hasWi = wi && !wi.empty && !wi.unchanged;
    if (!hasBase && !hasWi) { kind = ''; host.replaceChildren(); return; }
    const shown = hasWi ? (hasBase ? base : wi) : base;
    const next = hasBase && hasWi ? 'whatif' : 'plain';
    const m = marker(shown);
    const w = hasBase && hasWi ? marker(wi) : null;
    const aria = w ? `${m.aria}. What if: ${w.aria}` : m.aria;
    if (next === 'whatif' && kind === 'whatif') {
      const mk = host.querySelector('.sis-scale__marker--whatif');
      mk.style.setProperty('--pos', String(w.position));
      mk.classList.toggle('sis-scale__marker--flip', w.position >= 84);
      host.querySelector('.sis-scale__bridge').style.setProperty('--pos2', String(w.position));
      host.querySelector('.sis-scale__readout').lastChild.textContent = ` What if ${wi.display}`;
      host.querySelector('.sis-scale').setAttribute('aria-label', aria);
      return;
    }
    kind = next;
    host.replaceChildren(h('div', { html: sisScale({ position: m.position, percentText: shown.display, ariaLabel: aria, size, whatIfPosition: w ? w.position : null, whatIfText: w ? wi.display : '', belowNote: m.below50 ? STUDENT.gradebook.below50 : '' }) }));
  }
  return { el: host, update };
}

/** A link that routes without a page load when the app handles it, and still works as a plain link (open in new tab, copy). */
export function routeLink(attrs, children, go) {
  return h('a', { ...attrs, on: { click: (e) => { if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); go(); } } }, ...children);
}
