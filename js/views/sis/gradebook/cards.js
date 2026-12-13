// Phone card list (docs/v9-sis-ui-plan.md 8.2, phones at 720 px and under): one card per student, grade on the card, the
// assignments behind an expand button. Same model and filters as the grid; tapping an item opens the inspector in Phase 6.
import { escapeHtml as esc } from '../../../lib/html.js';
import { sisGrade } from '../parts/grade.js';
import { spokenLetter } from '../../../lib/sis/scale.js';
import { GB } from './copy.js';
import { iconHtml, setHtml } from './grid.js';

const initials = (name) => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');

function itemLine(st, col) {
  let value, word = '';
  switch (st.kind) {
    case 'scored': value = `${esc(st.pointsText)}<span class="sis-card__of">/${esc(col.possibleText)}</span>`; break;
    case 'missing': word = `<span class="sis-cell__status">${iconHtml('alert')}${esc(GB.missing)}</span>`; break;
    case 'excused': word = `<span class="sis-cell__status">${iconHtml('minus-circle')}${esc(GB.excused)}</span>`; break;
    case 'notreleased': value = `${st.pointsText ? esc(st.pointsText) : '—'}`; word = `<span class="sis-cell__status">${iconHtml('eye-off')}${esc(GB.notReleased)}</span>`; break;
    case 'pending': word = `<span class="sis-cell__status">${esc(GB.notGradedYet)}</span>`; break;
    default: value = '<span aria-hidden="true">—</span>'; word = `<span class="sr-only">${esc(GB.notTurnedIn)}</span>`;
  }
  const cls = ['sis-card__score', st.band ? `sis-cell--${st.band}` : '', st.kind === 'missing' ? 'sis-cell--missing' : '', st.kind === 'excused' || st.kind === 'notreleased' ? 'sis-cell--dashed' : ''].filter(Boolean).join(' ');
  return `<li class="sis-card__item"><span class="sis-card__title">${esc(col.title)}${col.dueText ? `<span class="sis-card__due"> · ${esc(col.dueText)}</span>` : ''}</span>`
    + `<span class="${cls}">${value ? `<span class="sis-card__val">${value}</span>` : ''}${word}</span></li>`;
}

export function cardsHtml({ model, rows, cols, openEmails = new Set() }) {
  if (!rows.length) return '';
  return rows.map((row, i) => {
    const res = row.result, open = openEmails.has(row.email), id = `sis-card-${i}`;
    const photo = row.picture ? `<img class="sis-grid__photo" src="${esc(row.picture)}" alt="" width="24" height="24" referrerpolicy="no-referrer" loading="lazy">`
      : `<span class="sis-grid__photo sis-grid__photo--init" aria-hidden="true">${esc(initials(row.name))}</span>`;
    const grade = res.empty ? sisGrade({ empty: true, size: 'sm', emptyLabel: GB.noGrades })
      : sisGrade({ letter: res.letter, percentText: res.display, size: 'sm', ariaLabel: `${spokenLetter(res.letter)}, ${res.display.replace('%', '')} percent` });
    const miss = res.missing > 0 ? `<span class="sis-card__missing">${iconHtml('alert')}${esc(GB.cards.missing(res.missing))}</span>` : '';
    const items = cols.length ? cols.map((c) => itemLine(model.cell(row.email, c.id), c)).join('') : `<li class="sis-card__item">${esc(GB.cards.none)}</li>`;
    return `<div class="sis-card" data-email="${esc(row.email)}">`
      + `<button type="button" class="sis-card__head" aria-expanded="${open}" aria-controls="${id}">`
      + `${photo}<span class="sis-card__who"><span class="sis-card__name">${esc(row.name)}</span>${miss}</span>${grade}<span class="sis-card__chev" aria-hidden="true">${iconHtml(open ? 'chevron-up' : 'chevron-down', 18)}</span></button>`
      + `<ul class="sis-card__items" id="${id}"${open ? '' : ' hidden'}>${items}</ul></div>`;
  }).join('');
}

/** createCards() -> { el, set({model, rows, cols}), destroy() }. Expanded cards stay expanded across refreshes. */
export function createCards() {
  const el = document.createElement('div');
  el.className = 'sis-gcards';
  el.dataset.testid = 'sis-cards';
  el.setAttribute('role', 'list');
  el.setAttribute('aria-label', GB.cards.label);
  const open = new Set();
  let last = null;
  el.addEventListener('click', (e) => {
    const btn = e.target.closest('.sis-card__head');
    if (!btn) return;
    const card = btn.closest('.sis-card'), email = card.dataset.email, list = card.querySelector('.sis-card__items');
    const nowOpen = list.hidden;
    list.hidden = !nowOpen;
    if (nowOpen) open.add(email); else open.delete(email);
    btn.setAttribute('aria-expanded', String(nowOpen));
    setHtml(btn.querySelector('.sis-card__chev'), iconHtml(nowOpen ? 'chevron-up' : 'chevron-down', 18));
  });
  return {
    el,
    set(state) {
      last = state;
      const had = el.contains(document.activeElement) ? document.activeElement.closest('.sis-card')?.dataset.email : null;
      setHtml(el, cardsHtml({ ...last, openEmails: open }));
      el.querySelectorAll('.sis-card').forEach((c) => c.setAttribute('role', 'listitem'));
      if (had) el.querySelector(`.sis-card[data-email="${CSS.escape(had)}"] .sis-card__head`)?.focus();
    },
    destroy() { el.remove(); },
  };
}
