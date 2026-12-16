// Gradebook grid rendering, read-only (docs/old/v9-sis-ui-plan.md 7.3, 7.4, 9.1, 9.6). Builds HTML strings (everything escaped) for
// speed: 36 students x 60 items renders as one string. Poll merges patch only the cells whose markup changed.
import { icon } from '../../../ui.js';
import { escapeHtml as esc } from '../../../lib/html.js';
import { sisGrade } from '../parts/grade.js';
import { spokenLetter } from '../../../lib/sis/scale.js';
import { GB } from './copy.js';
import { FROZEN_COLS, cellName, columnAverage, overallAverage } from './model.js';
import { navigate, clampPos, FIRST_ITEM } from './keys.js';

/** Every string given to this is built from escaped parts (esc / escapeHtml) or constants in this folder. */
export function setHtml(el, v) {
  el.innerHTML = v;
}

const iconCache = new Map();
/** icon() as an HTML string, built once per name and size. */
export function iconHtml(name, size = 12) {
  const k = name + size;
  if (!iconCache.has(k)) iconCache.set(k, icon(name, { size }).outerHTML);
  return iconCache.get(k);
}

// A cell's markup without its roving tabindex, so moving the tab stop never counts as a change.
const plain = (html) => html.replace(' tabindex="0"', ' tabindex="-1"');
const initials = (name) => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');

// ---------- cells ----------
/** Inner HTML and class list of an item cell. */
export function cellView(st, col, show, flag = '') {
  const max = `<span class="sis-cell__max">/${esc(col.possibleText)}</span>`;
  const pts = (t) => `<span class="sis-cell__v">${esc(t)}</span>`;
  const pct = (t) => (t ? `<span class="sis-cell__pct">${esc(t)}</span>` : '');
  const score = () => {
    if (show === 'percent') return st.percentText ? pct(st.percentText).replace('sis-cell__pct', 'sis-cell__v') : pts(st.pointsText);
    if (show === 'both') return pts(st.pointsText) + pct(st.percentText);
    return pts(st.pointsText) + max;
  };
  if (flag === 'failed' || flag === 'conflict') {
    return { cls: flag, markup: `<span class="sis-cell__status">${iconHtml('alert')}${esc(flag === 'failed' ? GB.edit.notSaved : GB.edit.conflictCell)}</span>` };
  }
  const ov = flag === 'saving' || flag === 'queued' ? `<span class="sis-cell__ov">${iconHtml('clock')}</span>` : st.override ? `<span class="sis-cell__ov">${iconHtml('pen')}</span>` : '';
  switch (st.kind) {
    case 'scored': return { cls: 'scored', markup: score() + ov };
    case 'missing': return { cls: 'missing', markup: `<span class="sis-cell__status">${iconHtml('alert')}${esc(GB.missing)}</span>` };
    case 'excused': return { cls: 'excused', markup: `<span class="sis-cell__status">${iconHtml('minus-circle')}${esc(GB.excused)}</span>` };
    case 'notreleased': return { cls: 'notreleased', markup: `${st.pointsText ? score() : '<span class="sis-cell__v">—</span>'}<span class="sis-cell__ov">${iconHtml('eye-off')}</span>` };
    case 'pending': return { cls: 'pending', markup: `<span class="sis-cell__status">${esc(GB.notGradedYet)}</span>` };
    default: return { cls: 'none', markup: `<span class="sis-cell__v" aria-hidden="true">—</span>` };
  }
}

function cellTip(st, col) {
  const bits = [];
  if (st.percentText && st.kind === 'scored') bits.push(st.percentText);
  if (st.extra) bits.push(GB.extraCredit);
  if (st.override) bits.push(GB.overrideTip(st.cwPoints == null ? '' : String(st.cwPoints)));
  if (st.kind === 'notreleased') bits.push(GB.notReleasedTip);
  if (!col.categoryId) bits.push(GB.notCounted);
  return bits.join('. ');
}

function itemCell(model, row, col, r, c, show, rovingKey, flagOf) {
  const st = model.cell(row.email, col.id);
  const key = `${row.email}|${col.id}`;
  const flag = flagOf ? flagOf(key) : '';
  const v = cellView(st, col, show, flag);
  const busy = flag === 'saving' || flag === 'queued';
  const cls = ['sis-cell', `sis-cell--${v.cls}`, st.band ? `sis-cell--${st.band}` : '', st.extra ? 'sis-cell--extra' : '', st.override ? 'sis-cell--override' : '',
    busy ? 'sis-cell--saving' : '', col.categoryId ? '' : 'sis-cell--uncounted'].filter(Boolean).join(' ');
  const tip = flag === 'failed' ? GB.edit.notSavedTip : flag === 'conflict' ? GB.edit.conflictTip : cellTip(st, col);
  const spoken = cellName(row.name, col, st) + (flag === 'failed' ? ` ${GB.edit.notSaved}.` : flag === 'conflict' ? ` ${GB.edit.conflictTip}` : busy ? ` ${GB.edit.saving}` : '');
  return `<td role="gridcell" class="${cls}" data-r="${r}" data-c="${c}" data-key="${esc(key)}" tabindex="${key === rovingKey ? 0 : -1}" aria-label="${esc(spoken)}"${busy ? ' aria-busy="true"' : ''}${tip ? ` title="${esc(tip)}"` : ''}>${v.markup}</td>`;
}

function overallCell(row, r, rovingKey) {
  const res = row.result, key = row.email + '|overall';
  const grade = res.empty
    ? sisGrade({ empty: true, size: 'sm', emptyLabel: GB.noGrades })
    : sisGrade({ letter: res.letter, percentText: res.display, size: 'sm', ariaLabel: `${spokenLetter(res.letter)}, ${res.display.replace('%', '')} percent` });
  const name = res.empty ? `${row.name}, ${GB.overall}: ${GB.noGrades}` : `${row.name}, ${GB.overall}: ${spokenLetter(res.letter)}, ${res.display.replace('%', '')} percent`;
  return `<td role="gridcell" class="sis-grid__overall" data-r="${r}" data-c="1" data-key="${esc(key)}" tabindex="${key === rovingKey ? 0 : -1}" aria-label="${esc(name)}">${grade}</td>`;
}

function nameCell(row, r, rovingKey) {
  const key = row.email + '|name';
  const photo = row.picture ? `<img class="sis-grid__photo" src="${esc(row.picture)}" alt="" width="24" height="24" referrerpolicy="no-referrer" loading="lazy">`
    : `<span class="sis-grid__photo sis-grid__photo--init" aria-hidden="true">${esc(initials(row.name))}</span>`;
  const acc = row.hasAccommodations ? `<span class="sis-grid__acc" title="${esc(GB.hasAccommodations)}">${iconHtml('info', 14)}<span class="sr-only">${esc(GB.hasAccommodations)}</span></span>` : '';
  return `<th scope="row" role="rowheader" class="sis-grid__name" data-r="${r}" data-c="0" data-key="${esc(key)}" tabindex="${key === rovingKey ? 0 : -1}">${photo}<span class="sis-grid__nametext" title="${esc(row.name)}">${esc(row.name)}</span>${acc}</th>`;
}

function headCell(col, sort) {
  const src = col.source === 'cw'
    ? `<span class="sis-grid__src" title="${esc(GB.fromChemWorks)}">${iconHtml('link')}<span class="sr-only">${esc(GB.fromChemWorks)}</span></span>`
    : `<span class="sis-grid__src" title="${esc(GB.addedByHand)}">${iconHtml('pen')}<span class="sr-only">${esc(GB.addedByHand)}</span></span>`;
  const cat = col.needsCategory
    ? `<span class="sis-gchip sis-gchip--needs"><span class="sis-gchip__dot" aria-hidden="true"></span>${esc(GB.needsCategory)}</span>`
    : `<span class="sis-gchip" title="${esc(col.categoryName)}">${esc(col.categoryName)}</span>`;
  const rel = col.released ? '' : `<span class="sis-grid__rel" title="${esc(GB.notReleasedChip)}">${iconHtml('eye-off')}<span class="sr-only">${esc(GB.notReleasedChip)}</span></span>`;
  const meta = `${col.dueText ? col.dueText + ' · ' : ''}${col.possibleText} pts`;
  const sorted = sort === `item:${col.id}`;
  return `<th scope="col" role="columnheader" class="sis-grid__head" data-col="${esc(col.id)}"${sorted ? ' aria-sort="ascending"' : ''}>`
    + `<button type="button" class="sis-grid__bulk" data-bulk-item="${esc(col.id)}" data-testid="sis-gb-bulk" aria-label="${esc(GB.gradeInBulk(col.title))}" title="${esc(GB.gradeInBulk(col.title))}">${iconHtml('users', 14)}</button>`
    + `<span class="sis-grid__title" title="${esc(col.title)}">${esc(col.title)}</span>`
    + `<span class="sis-grid__meta" title="${esc(meta)}">${esc(meta)}</span><span class="sis-grid__chips">${src}${rel}${cat}</span></th>`;
}

function avgCell(a, c) {
  const body = a ? sisGrade({ letter: a.letter, percentText: a.display, size: 'sm' }) : '<span class="sis-cell__v" aria-hidden="true">—</span>';
  return `<td role="gridcell" class="sis-grid__avg" data-c="${c}"${a ? '' : ' aria-label="No grades yet"'}>${body}</td>`;
}

/** Whole table as one HTML string. */
export function tableHtml({ model, rows, cols, view, label, pos, cellFlag }) {
  const rovingKey = rows.length ? keyAt(rows, cols, pos) : '';
  const total = rows.length + 2; // header and footer rows count
  const colCount = cols.length + FROZEN_COLS;
  const nameSort = view.sort === 'name' ? ' aria-sort="ascending"' : '';
  const overallSort = view.sort === 'overall' ? ' aria-sort="ascending"' : '';
  const head = `<tr role="row" aria-rowindex="1"><th scope="col" role="columnheader" class="sis-grid__corner"${nameSort}>${esc(GB.corner)}</th>`
    + `<th scope="col" role="columnheader" class="sis-grid__ohead"${overallSort}>${esc(GB.overall)}</th>${cols.map((c) => headCell(c, view.sort)).join('')}</tr>`;
  const body = rows.map((row, r) => `<tr role="row" aria-rowindex="${r + 2}" data-email="${esc(row.email)}">${nameCell(row, r, rovingKey)}${overallCell(row, r, rovingKey)}${cols.map((col, i) => itemCell(model, row, col, r, i + FROZEN_COLS, view.show, rovingKey, cellFlag)).join('')}</tr>`).join('');
  const oa = overallAverage(rows);
  const foot = `<tr role="row" aria-rowindex="${total}"><th scope="row" role="rowheader" class="sis-grid__name sis-grid__avglabel">${esc(GB.classAverage)}</th>${avgCell(oa, 1)}${cols.map((c, i) => avgCell(columnAverage(model, c, rows), i + FROZEN_COLS)).join('')}</tr>`;
  return `<table class="sis-grid__table" role="grid" aria-readonly="true" aria-label="${esc(label)}" aria-rowcount="${total}" aria-colcount="${colCount}" style="--sis-n:${cols.length}">`
    + `<thead>${head}</thead><tbody>${body}</tbody><tfoot>${foot}</tfoot></table>`;
}

function keyAt(rows, cols, pos) {
  const row = rows[Math.min(pos.row, rows.length - 1)];
  if (!row) return '';
  if (pos.col === 0) return row.email + '|name';
  if (pos.col === 1) return row.email + '|overall';
  const col = cols[Math.min(pos.col - FROZEN_COLS, cols.length - 1)];
  return col ? `${row.email}|${col.id}` : row.email + '|name';
}

// ---------- the grid object ----------
/**
 * createGrid() -> { el, set(state), focus(), getPos(), destroy() }
 * state = { model, rows, cols, view:{show,density,sort}, label, onAction(action) }
 * set() renders everything when the structure changed (rows, columns, view, sort) and otherwise patches changed cells only.
 */
export function createGrid() {
  const el = document.createElement('div');
  el.className = 'sis-grid';
  el.dataset.testid = 'sis-grid';
  const scroll = document.createElement('div');
  scroll.className = 'sis-grid__scroll';
  el.append(scroll);
  let state = null, pos = { row: 0, col: FIRST_ITEM }, sig = '', sigs = new Map(), table = null;
  const updateScrolled = () => { scroll.dataset.scrolled = scroll.scrollLeft > 0 ? 'true' : 'false'; };
  scroll.addEventListener('scroll', updateScrolled, { passive: true });

  const dims = () => ({ rows: state ? state.rows.length : 0, cols: state ? state.cols.length + FROZEN_COLS : 0 });
  const cellAt = (r, c) => scroll.querySelector(`[data-r="${r}"][data-c="${c}"]`);
  function setRoving(r, c, { focus = false } = {}) {
    const next = cellAt(r, c);
    if (!next) return;
    scroll.querySelectorAll('[tabindex="0"]').forEach((n) => n.setAttribute('tabindex', '-1'));
    next.setAttribute('tabindex', '0');
    pos = { row: r, col: c };
    if (focus) next.focus();
  }

  scroll.addEventListener('focusin', (e) => {
    const t = e.target.closest('[data-r][data-c]');
    if (!t || t.dataset.editing) return;
    const r = Number(t.dataset.r), c = Number(t.dataset.c);
    if (r !== pos.row || c !== pos.col || t.getAttribute('tabindex') !== '0') setRoving(r, c);
  });
  scroll.addEventListener('keydown', (e) => {
    if (!state || !e.target.closest('[data-r][data-c]')) return;
    if (state.onKey && state.onKey(e, pos)) return; // editing keys (js/views/sis/gradebook/grid-edit.js) get the first look
    const next = navigate(pos, { key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey }, dims());
    if (!next) return;
    e.preventDefault();
    if (next.action) { state.onAction && state.onAction(next.action); return; }
    setRoving(next.row, next.col, { focus: true });
  });

  function renderAll() {
    setHtml(scroll, tableHtml(state));
    table = scroll.firstElementChild;
    sigs = new Map();
    scroll.querySelectorAll('td[data-key]').forEach((td) => sigs.set(td.dataset.key, plain(td.outerHTML)));
    const ms = performance.now() - state.t0;
    el.dataset.renderMs = String(Math.floor(ms));
    if (state.afterRender) state.afterRender();
  }

  /** Rebuild one cell from the current model (after an edit ends). Keeps its tab stop and focus. */
  function refreshCell(td) {
    if (!state || !td) return td;
    const r = Number(td.dataset.r), c = Number(td.dataset.c);
    const row = state.rows[r], col = state.cols[c - FROZEN_COLS];
    if (!row || !col) return td;
    const tab = td.dataset.tab || td.getAttribute('tabindex'), keep = td === document.activeElement || td.contains(document.activeElement);
    delete td.dataset.editing; delete td.dataset.tab;
    const html = itemCell(state.model, row, col, r, c, state.view.show, '', state.cellFlag);
    td.outerHTML = html;
    const n = scroll.querySelector(`td[data-r="${r}"][data-c="${c}"]`);
    n.setAttribute('tabindex', tab);
    sigs.set(n.dataset.key, plain(n.outerHTML));
    if (keep) n.focus();
    if (state.afterRender) state.afterRender();
    return n;
  }

  function patch() {
    const { model, rows, cols, view } = state;
    let changed = 0;
    const hadFocus = scroll.contains(document.activeElement);
    const rovingKey = ''; // markup is compared without the tab stop; it is put back on the replaced cell below
    rows.forEach((row, r) => {
      const next = [[`${row.email}|overall`, () => overallCell(row, r, rovingKey)], ...cols.map((col, i) => [`${row.email}|${col.id}`, () => itemCell(model, row, col, r, i + FROZEN_COLS, view.show, rovingKey, state.cellFlag)])];
      for (const [key, build] of next) {
        const html = build();
        if (sigs.get(key) === html) continue;
        const td = scroll.querySelector(`td[data-key="${CSS.escape(key)}"]`);
        if (!td || !td.isConnected || td.dataset.editing) continue; // a cell being edited is never overwritten
        const keep = td === document.activeElement, tab = td.getAttribute('tabindex');
        td.outerHTML = html;
        sigs.set(key, html);
        changed++;
        const n = scroll.querySelector(`td[data-key="${CSS.escape(key)}"]`);
        if (n) { n.setAttribute('tabindex', tab); if (keep) n.focus(); }
      }
    });
    // footer averages and the corner/overall averages are cheap: rebuild the footer row
    const foot = scroll.querySelector('tfoot tr');
    if (foot) {
      const oa = overallAverage(rows);
      setHtml(foot, `<th scope="row" role="rowheader" class="sis-grid__name sis-grid__avglabel">${esc(GB.classAverage)}</th>${avgCell(oa, 1)}${cols.map((c, i) => avgCell(columnAverage(model, c, rows), i + FROZEN_COLS)).join('')}`);
    }
    if (hadFocus && !scroll.contains(document.activeElement)) setRoving(pos.row, pos.col, { focus: true });
    if (state.afterRender) state.afterRender();
    return changed;
  }

  return {
    el, scroll,
    /** Returns the number of cells that changed (all of them after a full render). */
    set(next) {
      state = { ...next, pos, t0: performance.now() };
      const view = state.view;
      el.dataset.density = view.density;
      el.dataset.show = view.show;
      pos = clampPos(pos, dims());
      state.pos = pos;
      const nextSig = [state.rows.map((r) => r.email).join(','), state.cols.map((c) => c.id).join(','), view.show, view.sort, state.label].join('#');
      if (nextSig !== sig || !table) {
        const had = scroll.contains(document.activeElement);
        sig = nextSig;
        renderAll();
        if (had) setRoving(pos.row, pos.col, { focus: true });
        return state.rows.length * state.cols.length;
      }
      return patch();
    },
    focus() { setRoving(pos.row, pos.col, { focus: true }); },
    cellAt, setRoving, refreshCell, dims,
    cellFor: (key) => scroll.querySelector(`td[data-key="${CSS.escape(key)}"]`),
    state: () => state,
    getPos: () => ({ ...pos }),
    destroy() { el.remove(); },
  };
}
