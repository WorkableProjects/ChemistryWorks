// Gradebook grid editing behavior (docs/old/v9-sis-ui-plan.md 9.1 to 9.3): navigation mode and edit mode, type-to-overwrite, Enter / Tab
// flow, E and M, Delete, range selection, fill down (blanks only), copy and paste with rejection, undo and redo. DOM only here; the
// rules live in edit-model.js and the saving in editor.js. Attached to the grid by index.js through `grid.set({ onKey, afterRender })`.
import { h } from '../../../ui.js';
import { GB } from './copy.js';
import { FIRST_ITEM } from './keys.js';
import { parseEntry, changeFor, needsReason, isBlankRow, planFill, planPaste, parseClipboard, copyText, describeRow } from './edit-model.js';

const DIGIT = /^[0-9.\-]$/;

/**
 * @param {object} o
 * @param {ReturnType<import('./grid.js').createGrid>} o.grid
 * @param {ReturnType<import('./editor.js').createEditor>} o.editor
 * @param {ReturnType<import('./store.js').createStore>} o.store
 * @param {(msg:string)=>void} o.say          polite announcement (also shown)
 * @param {(msg:string)=>void} o.sayError     assertive announcement
 * @param {(key:string, opts?:object)=>void} o.openInspector
 * @param {()=>boolean} o.inspectorOpen
 * @param {()=>void} o.closeInspector
 * @param {()=>boolean} o.readOnly
 */
export function attachEdit({ grid, editor, store, say, sayError, openInspector, inspectorOpen, closeInspector, readOnly }) {
  const scroll = grid.scroll;
  let sel = null; // { a: {r,c}, h: {r,c} }

  // ---------- lookups ----------
  const info = (r, c) => {
    const s = grid.state();
    if (!s) return null;
    const row = s.rows[r], col = s.cols[c - FIRST_ITEM];
    if (!row || !col) return null;
    return { r, c, row, col, email: row.email, itemId: col.id, key: `${row.email}|${col.id}`, item: store.item(col.id), score: store.rowFor(col.id, row.email) };
  };
  const infoOf = (td) => info(Number(td.dataset.r), Number(td.dataset.c));
  const itemOf = (id) => store.item(id);
  const dims = () => grid.dims();
  const label = (i, v) => GB.edit.label(i.row.name, i.col.title, v);
  const table = () => scroll.querySelector('table');
  const setReadonlyAttr = (on) => { const t = table(); if (t) t.setAttribute('aria-readonly', on ? 'true' : 'false'); };

  // ---------- selection ----------
  const rect = () => (sel ? { r0: Math.min(sel.a.r, sel.h.r), r1: Math.max(sel.a.r, sel.h.r), c0: Math.min(sel.a.c, sel.h.c), c1: Math.max(sel.a.c, sel.h.c) } : null);
  function paint() {
    scroll.querySelectorAll('.sis-cell--sel').forEach((n) => n.classList.remove('sis-cell--sel'));
    const R = rect();
    if (!R || (R.r0 === R.r1 && R.c0 === R.c1)) return;
    for (let r = R.r0; r <= R.r1; r++) for (let c = R.c0; c <= R.c1; c++) { const n = grid.cellAt(r, c); if (n) n.classList.add('sis-cell--sel'); }
  }
  const clearSel = () => { if (sel) { sel = null; paint(); } };
  /** The cells an action applies to: the range's item cells, else the focused cell. */
  function targets(pos) {
    const R = rect() || { r0: pos.row, r1: pos.row, c0: pos.col, c1: pos.col };
    const out = [];
    for (let r = R.r0; r <= R.r1; r++) for (let c = Math.max(R.c0, FIRST_ITEM); c <= R.c1; c++) { const i = info(r, c); if (i) out.push(i); }
    return out;
  }

  // ---------- moving ----------
  function moveTo(r, c) {
    const d = dims();
    const rr = Math.max(0, Math.min(d.rows - 1, r)), cc = Math.max(0, Math.min(d.cols - 1, c));
    grid.setRoving(rr, cc, { focus: true });
  }
  function moveFlow(pos, dir) { // Tab: next assignment, at the row end the next student's first
    const d = dims();
    let r = pos.row, c = pos.col + dir;
    if (c >= d.cols) { c = FIRST_ITEM; r += 1; } else if (c < FIRST_ITEM) { c = d.cols - 1; r -= 1; }
    if (r < 0 || r >= d.rows) return false;
    moveTo(r, c);
    return true;
  }

  // ---------- edit mode ----------
  const errText = (code) => ({ nan: GB.edit.invalid, negative: GB.edit.negative, decimals: GB.edit.decimals, too_big: GB.edit.tooBig }[code] || GB.edit.invalid);

  function startEdit(td, typed, { selectAll = false } = {}) {
    if (readOnly()) return;
    const i = infoOf(td);
    if (!i || td.dataset.editing) return;
    const st = store.model().cell(i.email, i.itemId);
    const initial = st && (st.kind === 'scored' || st.kind === 'notreleased') && st.pointsText ? st.pointsText : '';
    const input = h('input', { type: 'text', class: 'sis-cell__input', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', 'aria-label': td.getAttribute('aria-label') || '',
      'aria-describedby': 'sis-gb-err', value: typed != null ? typed : initial, dataset: { testid: 'sis-cell-input' } });
    td.dataset.editing = '1';
    td.dataset.initial = initial;
    td.dataset.tab = td.getAttribute('tabindex') || '-1';
    td.setAttribute('tabindex', '-1'); // the input is the tab stop while editing (no nested focus targets)
    td.replaceChildren(input);
    setReadonlyAttr(false);
    input.focus();
    if (selectAll) input.select(); else { const n = input.value.length; input.setSelectionRange(n, n); }
  }

  function endEdit(td) {
    setReadonlyAttr(true);
    return grid.refreshCell(td);
  }

  /** Commit what is in the cell's input. Returns false (and stays in edit mode) when it is not valid. */
  function commit(td) {
    const input = td.querySelector('input');
    if (!input) return true;
    const p = parseEntry(input.value);
    if (!p.ok) { input.setAttribute('aria-invalid', 'true'); sayError(errText(p.code)); return false; }
    const i = infoOf(td);
    const initial = td.dataset.initial || '';
    endEdit(td);
    const same = p.kind === 'clear' ? initial === '' : initial !== '' && Number(initial) === p.points;
    if (i && !same) submit(i, p);
    return true;
  }

  function cancel(td) { endEdit(td); }

  /** One parsed entry for one cell. A linked score that differs from ChemWorks needs a reason: that goes through the inspector. */
  function submit(i, p) {
    const row = i.score;
    const ch = changeFor(i.itemId, i.email, p.kind, p.points);
    if (p.kind === 'clear') {
      const linked = i.item && i.item.source === 'cw';
      if (linked ? !(row && (row.isOverride || row.code)) : isBlankRow(row)) return;
    }
    if (needsReason(i.item, ch, row)) { say(GB.edit.reasonNeeded); openInspector(i.key, { draft: { points: p.points }, needReason: true }); return; }
    editor.edit([ch], { label: label(i, p.kind === 'clear' ? GB.edit.blank : String(p.points)) });
  }

  function editKey(e, td) {
    const pos = { row: Number(td.dataset.r), col: Number(td.dataset.c) };
    if (e.key === 'Escape') { e.preventDefault(); cancel(td); return true; }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (commit(td)) moveTo(pos.row + (e.shiftKey ? -1 : 1), pos.col);
      return true;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (commit(td)) moveFlow(pos, e.shiftKey ? -1 : 1);
      return true;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (commit(td)) moveTo(pos.row + (e.key === 'ArrowUp' ? -1 : 1), pos.col);
      return true;
    }
    return true; // everything else types (or moves the caret); the grid keeps out of it
  }

  // ---------- actions on cells ----------
  function setKind(kind, pos) {
    const cells = targets(pos);
    const changes = [];
    for (const i of cells) {
      const row = i.score;
      if (kind === 'excused' && row && row.code === 'excused') continue;
      if (kind === 'missing' && row && row.code === 'missing') continue;
      changes.push(changeFor(i.itemId, i.email, kind));
    }
    if (!changes.length) return;
    const first = cells[0];
    editor.edit(changes, { label: changes.length === 1 ? label(first, kind === 'excused' ? GB.excused : GB.missing) : GB.edit.labelMany(changes.length, kind === 'excused' ? GB.excused : GB.missing) });
    say(changes.length === 1 ? GB.edit.setOne(kind === 'excused' ? GB.excused : GB.missing) : GB.edit.setMany(changes.length, kind === 'excused' ? GB.excused : GB.missing));
  }

  function clearCells(pos) {
    const cells = targets(pos);
    const changes = [];
    for (const i of cells) {
      const linked = i.item && i.item.source === 'cw';
      if (linked ? !(i.score && (i.score.isOverride || i.score.code)) : isBlankRow(i.score)) continue;
      changes.push(changeFor(i.itemId, i.email, 'clear'));
    }
    if (!changes.length) return;
    editor.edit(changes, { label: changes.length === 1 ? label(cells[0], GB.edit.blank) : GB.edit.labelMany(changes.length, GB.edit.blank) });
    say(GB.edit.clearedMany(changes.length));
  }

  function fillDown(pos) {
    const R = rect();
    if (!R || R.r0 === R.r1) { say(GB.edit.fillNone); return; }
    const columns = [];
    for (let c = Math.max(R.c0, FIRST_ITEM); c <= R.c1; c++) {
      const col = [];
      for (let r = R.r0; r <= R.r1; r++) { const i = info(r, c); if (i) col.push({ email: i.email, itemId: i.itemId, row: i.score }); }
      columns.push(col);
    }
    const plan = planFill(columns, itemOf);
    if (!plan.filled) { say(plan.skippedLinked ? GB.edit.fillLinked(plan.skippedLinked) : GB.edit.fillNone); return; }
    editor.edit(plan.changes, { label: GB.edit.labelFill(plan.filled) });
    say(GB.edit.fillDone(plan.filled) + (plan.skippedLinked ? ' ' + GB.edit.fillLinked(plan.skippedLinked) : ''));
  }

  function doUndo() {
    const e = editor.undo();
    say(e ? GB.edit.undone(e.label) : GB.edit.nothingToUndo);
  }
  function doRedo() {
    const e = editor.redo();
    say(e ? GB.edit.redone(e.label) : GB.edit.nothingToRedo);
  }

  // ---------- keys ----------
  function navKey(e, pos) {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    const lower = k.length === 1 ? k.toLowerCase() : k;
    if (mod && !e.altKey) {
      if (lower === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return true; }
      if (lower === 'y') { e.preventDefault(); doRedo(); return true; }
      if (lower === 'd' && pos.col >= FIRST_ITEM && !readOnly()) { e.preventDefault(); fillDown(pos); return true; }
      return false; // Ctrl+Home / End, copy and paste (their own events), browser shortcuts
    }
    if (e.altKey) return false;
    if (e.shiftKey && k.startsWith('Arrow')) {
      const d = dims();
      const a = sel ? sel.a : { r: pos.row, c: pos.col }, hd = sel ? { ...sel.h } : { r: pos.row, c: pos.col };
      if (k === 'ArrowUp') hd.r = Math.max(0, hd.r - 1);
      if (k === 'ArrowDown') hd.r = Math.min(d.rows - 1, hd.r + 1);
      if (k === 'ArrowLeft') hd.c = Math.max(FIRST_ITEM, hd.c - 1);
      if (k === 'ArrowRight') hd.c = Math.min(d.cols - 1, hd.c + 1);
      if (pos.col < FIRST_ITEM) return false;
      sel = { a, h: hd };
      e.preventDefault();
      grid.setRoving(hd.r, hd.c, { focus: true });
      paint();
      return true;
    }
    if (k.startsWith('Arrow') || ['Home', 'End', 'PageUp', 'PageDown'].includes(k)) { clearSel(); return false; }
    if (k === 'Escape') {
      if (inspectorOpen()) { e.preventDefault(); closeInspector(); return true; }
      if (sel) { e.preventDefault(); clearSel(); return true; }
      return false;
    }
    if (pos.col < FIRST_ITEM) return false;
    const i = info(pos.row, pos.col);
    if (!i) return false;
    const td = grid.cellAt(pos.row, pos.col);
    if (k === ' ') { e.preventDefault(); openInspector(i.key); return true; }
    if (k === 'Enter' && e.shiftKey) { e.preventDefault(); openInspector(i.key); return true; }
    const flag = editor.flag(i.key);
    if (k === 'Enter' && flag === 'failed') { e.preventDefault(); editor.retry(); return true; }
    if (k === 'Enter' && flag === 'conflict') { e.preventDefault(); openInspector(i.key); return true; }
    if (readOnly()) return false;
    if (k === 'Enter') { e.preventDefault(); startEdit(td, null); return true; }
    if (DIGIT.test(k)) { e.preventDefault(); clearSel(); startEdit(td, k); return true; }
    if (lower === 'e') { e.preventDefault(); setKind('excused', pos); return true; }
    if (lower === 'm') { e.preventDefault(); setKind('missing', pos); return true; }
    if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); clearCells(pos); return true; }
    return false;
  }

  function onKey(e, pos) {
    const td = e.target.closest('[data-r][data-c]');
    if (!td) return false;
    if (td.dataset.editing) return editKey(e, td);
    if (e.target !== td) return false;
    return navKey(e, pos);
  }

  // ---------- pointer ----------
  scroll.addEventListener('dblclick', (e) => {
    const td = e.target.closest('td[data-r][data-c]');
    if (!td || td.dataset.editing || Number(td.dataset.c) < FIRST_ITEM) return;
    startEdit(td, null, { selectAll: true });
  });
  scroll.addEventListener('click', (e) => {
    const td = e.target.closest('td[data-r][data-c]');
    if (!td) return;
    const r = Number(td.dataset.r), c = Number(td.dataset.c);
    if (e.shiftKey && c >= FIRST_ITEM) {
      const p = grid.getPos();
      sel = { a: sel ? sel.a : { r: p.row, c: p.col }, h: { r, c } };
      paint();
    } else if (!td.dataset.editing && sel) clearSel();
  });
  scroll.addEventListener('focusout', (e) => {
    const td = e.target.closest && e.target.closest('td[data-editing]');
    if (!td) return;
    if (e.relatedTarget && td.contains(e.relatedTarget)) return;
    // Leaving the cell with the pointer (or the window) saves a valid entry and drops an invalid one.
    if (!td.isConnected || !td.dataset.editing) return;
    const input = td.querySelector('input');
    if (!input) return;
    if (!parseEntry(input.value).ok) { sayError(errText(parseEntry(input.value).code)); cancel(td); return; }
    commit(td);
  });

  // ---------- clipboard ----------
  scroll.addEventListener('copy', (e) => {
    if (e.target.closest && e.target.closest('input')) return;
    const p = grid.getPos();
    if (p.col < FIRST_ITEM) return;
    const R = rect() || { r0: p.row, r1: p.row, c0: p.col, c1: p.col };
    const rows = [];
    for (let r = R.r0; r <= R.r1; r++) { const i = info(r, R.c0 < FIRST_ITEM ? FIRST_ITEM : R.c0); if (i) rows.push(i.score); }
    if (!rows.length) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', copyText(rows));
    say(GB.edit.copied(rows.length));
  });
  scroll.addEventListener('paste', (e) => {
    if (e.target.closest && e.target.closest('input')) return;
    const p = grid.getPos();
    if (p.col < FIRST_ITEM || readOnly()) return;
    e.preventDefault();
    const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    const values = parseClipboard(text);
    if (!values.length) return;
    const R = rect();
    const r0 = R ? R.r0 : p.row, c = R ? Math.max(R.c0, FIRST_ITEM) : p.col;
    const d = dims();
    const list = [];
    for (let r = r0; r < d.rows; r++) { const i = info(r, c); if (i) list.push({ email: i.email, itemId: i.itemId, row: i.score }); }
    const plan = planPaste(values, list, itemOf);
    if (plan.changes.length) editor.edit(plan.changes, { label: GB.edit.labelPaste(plan.pasted) });
    const msg = GB.edit.pasted(plan);
    if (plan.rejected || plan.needReason) sayError(msg); else say(msg);
  });

  return {
    onKey,
    afterRender: paint,
    clearSel,
    startEdit,
    undo: doUndo,
    redo: doRedo,
    describe: describeRow,
    range: () => rect(),
    setReadonlyAttr,
  };
}
