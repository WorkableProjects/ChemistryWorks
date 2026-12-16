// Phone card list (docs/old/v9-sis-ui-plan.md 8.2, phones at 720 px and under): one card per student, grade on the card, the
// assignments behind an expand button. Same model and filters as the grid; tapping an item opens the inspector in Phase 6.
import { escapeHtml as esc } from '../../../lib/html.js';
import { sisGrade } from '../parts/grade.js';
import { spokenLetter } from '../../../lib/sis/scale.js';
import { GB } from './copy.js';
import { iconHtml, setHtml } from './grid.js';
import { h, icon } from '../../../ui.js';

const initials = (name) => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');

function itemLine(st, col, email, who, flag) {
  let value, word = '';
  switch (st.kind) {
    case 'scored': value = `${esc(st.pointsText)}<span class="sis-card__of">/${esc(col.possibleText)}</span>`; break;
    case 'missing': word = `<span class="sis-cell__status">${iconHtml('alert')}${esc(GB.missing)}</span>`; break;
    case 'excused': word = `<span class="sis-cell__status">${iconHtml('minus-circle')}${esc(GB.excused)}</span>`; break;
    case 'notreleased': value = `${st.pointsText ? esc(st.pointsText) : '—'}`; word = `<span class="sis-cell__status">${iconHtml('eye-off')}${esc(GB.notReleased)}</span>`; break;
    case 'pending': word = `<span class="sis-cell__status">${esc(GB.notGradedYet)}</span>`; break;
    default: value = '<span aria-hidden="true">—</span>'; word = `<span class="sr-only">${esc(GB.notTurnedIn)}</span>`;
  }
  if (flag === 'failed') word = `<span class="sis-cell__status">${iconHtml('alert')}${esc(GB.edit.notSaved)}</span>`;
  else if (flag === 'conflict') word = `<span class="sis-cell__status">${iconHtml('alert')}${esc(GB.edit.conflictCell)}</span>`;
  else if (flag === 'saving' || flag === 'queued') word += `<span class="sis-cell__ov sis-card__busy">${iconHtml('clock')}<span class="sr-only">${esc(GB.edit.saving)}</span></span>`;
  const cls = ['sis-card__score', st.band ? `sis-cell--${st.band}` : '', st.kind === 'missing' ? 'sis-cell--missing' : '', st.kind === 'excused' || st.kind === 'notreleased' ? 'sis-cell--dashed' : ''].filter(Boolean).join(' ');
  return `<li class="sis-card__item"><button type="button" class="sis-card__open" data-key="${esc(email + '|' + col.id)}" aria-label="${esc(GB.cardOpen(col.title, who))}">`
    + `<span class="sis-card__title">${esc(col.title)}${col.dueText ? `<span class="sis-card__due"> · ${esc(col.dueText)}</span>` : ''}</span>`
    + `<span class="${cls}">${value ? `<span class="sis-card__val">${value}</span>` : ''}${word}</span></button></li>`;
}

export function cardsHtml({ model, rows, cols, openEmails = new Set(), flagOf = null }) {
  if (!rows.length) return '';
  return rows.map((row, i) => {
    const res = row.result, open = openEmails.has(row.email), id = `sis-card-${i}`;
    const photo = row.picture ? `<img class="sis-grid__photo" src="${esc(row.picture)}" alt="" width="24" height="24" referrerpolicy="no-referrer" loading="lazy">`
      : `<span class="sis-grid__photo sis-grid__photo--init" aria-hidden="true">${esc(initials(row.name))}</span>`;
    const grade = res.empty ? sisGrade({ empty: true, size: 'sm', emptyLabel: GB.noGrades })
      : sisGrade({ letter: res.letter, percentText: res.display, size: 'sm', ariaLabel: `${spokenLetter(res.letter)}, ${res.display.replace('%', '')} percent` });
    const miss = res.missing > 0 ? `<span class="sis-card__missing">${iconHtml('alert')}${esc(GB.cards.missing(res.missing))}</span>` : '';
    const items = cols.length ? cols.map((c) => itemLine(model.cell(row.email, c.id), c, row.email, row.name, flagOf ? flagOf(row.email + '|' + c.id) : '')).join('') : `<li class="sis-card__item">${esc(GB.cards.none)}</li>`;
    return `<div class="sis-card" data-email="${esc(row.email)}">`
      + `<button type="button" class="sis-card__head" aria-expanded="${open}" aria-controls="${id}">`
      + `${photo}<span class="sis-card__who"><span class="sis-card__name">${esc(row.name)}</span>${miss}</span>${grade}<span class="sis-card__chev" aria-hidden="true">${iconHtml(open ? 'chevron-up' : 'chevron-down', 18)}</span></button>`
      + `<ul class="sis-card__items" id="${id}"${open ? '' : ' hidden'}>${items}</ul></div>`;
  }).join('');
}

/** createCards() -> { el, set({model, rows, cols, flagOf?, onOpen?, onBulk?}), focusItem(key), destroy() }. Expanded cards stay expanded across refreshes. */
export function createCards() {
  const el = document.createElement('div');
  el.className = 'sis-gcards';
  el.dataset.testid = 'sis-cards';
  const list = document.createElement('div');
  list.className = 'sis-gcards__list';
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', GB.cards.label);
  // Grade in bulk is per assignment, so on phones it is a picker above the student cards.
  const select = h('select', { class: 'cs-select sis-gcards__pick', 'aria-label': GB.bulkMenu.pick, dataset: { testid: 'sis-gb-bulk-pick' } });
  const go = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary sis-gcards__go', dataset: { testid: 'sis-gb-bulk-phone' } }, icon('users', { size: 16 }), GB.bulkMenu.go);
  const tools = h('div', { class: 'sis-gcards__tools', role: 'group', 'aria-label': GB.bulkMenu.label }, select, go);
  el.append(tools, list);
  const open = new Set();
  let last = null, colSig = '';
  go.addEventListener('click', () => { if (last && last.onBulk && select.value) last.onBulk(select.value); });
  list.addEventListener('click', (e) => {
    const item = e.target.closest('.sis-card__open');
    if (item) { if (last && last.onOpen) last.onOpen(item.dataset.key); return; }
    const btn = e.target.closest('.sis-card__head');
    if (!btn) return;
    const card = btn.closest('.sis-card'), email = card.dataset.email, items = card.querySelector('.sis-card__items');
    const nowOpen = items.hidden;
    items.hidden = !nowOpen;
    if (nowOpen) open.add(email); else open.delete(email);
    btn.setAttribute('aria-expanded', String(nowOpen));
    setHtml(btn.querySelector('.sis-card__chev'), iconHtml(nowOpen ? 'chevron-up' : 'chevron-down', 18));
  });
  return {
    el, list,
    set(state) {
      last = state;
      const sig = state.cols.map((c) => c.id).join(',');
      if (sig !== colSig) {
        const keep = select.value;
        colSig = sig;
        select.replaceChildren(...state.cols.map((c) => h('option', { value: c.id }, c.title)));
        if (keep && state.cols.some((c) => c.id === keep)) select.value = keep;
      }
      tools.hidden = !state.cols.length || !state.onBulk;
      const had = list.contains(document.activeElement) ? document.activeElement : null;
      const hadKey = had && had.dataset ? had.dataset.key : '', hadCard = had ? had.closest('.sis-card')?.dataset.email : null;
      setHtml(list, cardsHtml({ ...last, openEmails: open }));
      list.querySelectorAll('.sis-card').forEach((c) => c.setAttribute('role', 'listitem'));
      if (hadKey) list.querySelector(`.sis-card__open[data-key="${CSS.escape(hadKey)}"]`)?.focus();
      else if (hadCard) list.querySelector(`.sis-card[data-email="${CSS.escape(hadCard)}"] .sis-card__head`)?.focus();
    },
    focusItem(key) { list.querySelector(`.sis-card__open[data-key="${CSS.escape(key)}"]`)?.focus(); },
    destroy() { el.remove(); },
  };
}
