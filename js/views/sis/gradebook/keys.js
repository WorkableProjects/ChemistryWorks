// Gradebook keyboard model (docs/old/v9-sis-ui-plan.md 9.1, 9.2), navigation mode only. Pure: a reducer from (position, key) to the
// next position, so Phase 6 can add edit mode on top (it will add `mode` to the state and handle Enter, digits, E, M, Esc, Tab
// before calling this). Columns: 0 = student name, 1 = Overall, 2.. = assignments. Rows: 0..rows-1 (students as displayed).
import { FROZEN_COLS } from './model.js';

export const PAGE_ROWS = 10;
export const FIRST_ITEM = FROZEN_COLS;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * @param {{row:number, col:number}} pos
 * @param {{key:string, ctrl?:boolean, meta?:boolean, shift?:boolean, alt?:boolean}} e
 * @param {{rows:number, cols:number}} dims   cols counts the frozen columns too (items + 2)
 * @returns {{row:number, col:number, action?:'search'|'help'}|null}  null = not ours, leave the event alone
 */
export function navigate(pos, e, dims) {
  const { rows, cols } = dims;
  if (e.alt) return null;
  const lastRow = rows - 1, lastCol = cols - 1, mod = !!(e.ctrl || e.meta);
  const at = (row, col) => ({ row: clamp(row, 0, Math.max(0, lastRow)), col: clamp(col, 0, Math.max(0, lastCol)) });
  if (rows <= 0 || cols <= 0) return null;
  // Letter keys act only in navigation mode and never with a modifier (so browser shortcuts still work).
  if (!mod && e.key === '/') return { ...pos, action: 'search' };
  if (!mod && e.key === '?') return { ...pos, action: 'help' };
  if (e.shift && !mod && e.key.startsWith('Arrow')) return null; // range selection arrives with editing
  switch (e.key) {
    case 'ArrowLeft': return mod ? null : at(pos.row, pos.col - 1);
    case 'ArrowRight': return mod ? null : at(pos.row, pos.col + 1);
    case 'ArrowUp': return mod ? null : at(pos.row - 1, pos.col);
    case 'ArrowDown': return mod ? null : at(pos.row + 1, pos.col);
    case 'Home': return mod ? at(0, Math.min(FIRST_ITEM, lastCol)) : at(pos.row, Math.min(FIRST_ITEM, lastCol));
    case 'End': return mod ? at(lastRow, lastCol) : at(pos.row, lastCol);
    case 'PageUp': return mod ? null : at(pos.row - PAGE_ROWS, pos.col);
    case 'PageDown': return mod ? null : at(pos.row + PAGE_ROWS, pos.col);
    default: return null;
  }
}

/** Keep a stored position valid after the rows or columns changed (filters, sort, a refreshed record). */
export function clampPos(pos, dims) {
  return { row: clamp(pos.row, 0, Math.max(0, dims.rows - 1)), col: clamp(pos.col, 0, Math.max(0, dims.cols - 1)) };
}
