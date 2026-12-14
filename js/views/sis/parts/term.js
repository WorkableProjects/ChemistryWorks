// The read-only "current grading period" indicator shared by the staff command bar and the student shell:
// "Semester 1 · Aug 6 – Dec 18" plus a status ("Current · 5 days left", "Ended Dec 18", "Starts Jan 11").
// It is a labelled group, not a control: nothing to press, the sheet decides the period.
import { h } from '../../../ui.js';
import { SHELL } from '../copy.js';
import { shortDay, longDay, dayRange } from '../route.js';

/** @param {{ id, label, start, end, status, daysLeft }|null} term  @param {string} [extra] extra class */
export function termIndicator(term, extra = '') {
  const el = h('div', { class: ['sis-term', extra].filter(Boolean).join(' '), role: 'group', dataset: { testid: 'sis-term' } });
  setTerm(el, term);
  return el;
}

export function setTerm(el, term) {
  el.hidden = !term;
  if (!term) { el.replaceChildren(); return; }
  const status = SHELL.term.status(term, shortDay);
  const word = term.status === 'ended' ? 'ended' : term.status === 'upcoming' ? 'upcoming' : 'current';
  const left = word === 'current' && term.daysLeft != null && term.daysLeft <= 14 ? status.replace(/^Current · /, ', ') : '';
  el.dataset.status = term.status;
  el.setAttribute('aria-label', SHELL.term.aria(term, longDay(term.start), longDay(term.end), word + left));
  el.replaceChildren(
    h('span', { class: 'sis-term__name', dataset: { testid: 'sis-term-name' } }, SHELL.term.text(term, dayRange(term))),
    h('span', { class: 'sis-term__status', dataset: { testid: 'sis-term-status' } }, status));
}
