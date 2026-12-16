// Gradebook editing, pure pieces (docs/old/v9-sis-ui-plan.md 9.2 to 9.5): parse what was typed, build sisSaveScores changes, the optimistic
// score row, the inverse for Undo, fill down, paste. No DOM, no clock, no storage. Display numbers come from js/lib/sis/grade.js.
import { ymd } from '../../../lib/sis/terms.js';
import { formatPoints } from '../../../lib/sis/grade.js';

export const MAX_POINTS = 10000;
export const MAX_COMMENT = 500;
export const MAX_REASON = 300;
export const UNDO_LIMIT = 50;
export const BATCH_MAX = 200;

export const keyOf = (itemId, email) => `${email}|${itemId}`;
const hasNum = (v) => v !== '' && v != null && Number.isFinite(Number(v));

/**
 * What the teacher typed into a cell. '' clears. Up to 2 decimals, 0 to 10,000; above points possible is allowed (extra credit).
 * -> { ok: true, kind: 'clear' | 'points', points? } | { ok: false, code: 'nan' | 'negative' | 'decimals' | 'too_big' }
 */
export function parseEntry(text) {
  const t = String(text == null ? '' : text).trim();
  if (t === '') return { ok: true, kind: 'clear' };
  if (/^-/.test(t)) return { ok: false, code: 'negative' };
  if (/^(\d+\.?\d*|\.\d+)$/.test(t)) {
    const frac = t.split('.')[1] || '';
    if (frac.length > 2) return { ok: false, code: 'decimals' };
    const n = Number(t);
    if (n > MAX_POINTS) return { ok: false, code: 'too_big' };
    return { ok: true, kind: 'points', points: n };
  }
  return { ok: false, code: 'nan' };
}

/** A sisSaveScores change for one kind of entry. kind: points | clear | excused | missing. */
export function changeFor(itemId, email, kind, points) {
  const base = { itemId, email };
  switch (kind) {
    case 'points': return { ...base, points, code: '' };
    case 'excused': return { ...base, code: 'excused' };
    case 'missing': return { ...base, points: null, code: 'missing' };
    default: return { ...base, points: null, code: '' };
  }
}

const isLinked = (item) => !!item && item.source === 'cw';

/** A linked item needs a reason when the points differ from the ChemWorks score. `row` is the current score row (or null). */
export function needsReason(item, change, row) {
  if (!isLinked(item) || change.points == null) return false;
  const cw = row && row.cwPoints != null ? Number(row.cwPoints) : null;
  return cw !== Number(change.points);
}

/** No points and no code: nothing has been entered for this cell (a past-due blank still counts as blank). */
export const isBlankRow = (row) => !row || (!hasNum(row.points) && !row.code);

/** A fresh, empty score row (the shape the backend returns). */
export function emptyRow(item, email) {
  return { itemId: item.id, email, status: 'notTurnedIn', points: null, code: '', comment: '', cwStatus: '', cwPoints: null, released: item.released !== false, isOverride: false,
    reason: '', submittedAt: '', late: false, updatedBy: '', updatedAt: '' };
}

/**
 * The score row after a change, as the backend would answer it (same status rules as Sis.gs sisScoreRow_), so the grid and the engine
 * can recompute at once. `today` is the record's `generatedAt`.
 */
export function applyToRow(item, prev, ch, today) {
  const row = prev ? { ...prev } : emptyRow(item, ch.email);
  const linked = isLinked(item);
  if (ch.points !== undefined) {
    if (ch.points === null || ch.points === '') { row.points = linked ? row.cwPoints : null; row.isOverride = false; row.reason = ''; }
    else if (linked && row.cwPoints != null && Number(ch.points) === Number(row.cwPoints)) { row.points = Number(ch.points); row.isOverride = false; row.reason = ''; }
    else if (linked) { row.points = Number(ch.points); row.isOverride = true; row.reason = String(ch.reason || ''); }
    else { row.points = Number(ch.points); row.isOverride = false; row.reason = ''; }
  } else if (row.isOverride && ch.reason) row.reason = String(ch.reason);
  if (ch.code !== undefined) row.code = ch.code || '';
  if (ch.comment !== undefined) row.comment = String(ch.comment || '');
  const due = ymd(item.dueAt), day = ymd(today);
  const past = !!due && !!day && due < day;
  const blank = row.released === false || !(Number(item.pointsPossible) > 0) ? 'notTurnedIn' : (past ? 'missing' : 'notTurnedIn');
  if (row.code === 'excused') row.status = 'excused';
  else if (row.code === 'missing') row.status = blank;
  else if (hasNum(row.points)) row.status = row.released === false ? 'notReleased' : 'scored';
  else row.status = blank;
  if (row.status !== 'scored' && row.status !== 'notReleased') row.points = null;
  return row;
}

/** The change that puts a cell back as `prev` had it (Undo). Only the fields `ch` touches are restored. */
export function inverseOf(item, prev, ch) {
  const out = { itemId: ch.itemId, email: ch.email };
  const linked = isLinked(item);
  if (ch.points !== undefined) {
    if (linked) {
      const had = prev && prev.isOverride && hasNum(prev.points) ? Number(prev.points) : null;
      out.points = had;
      if (had !== null) out.reason = (prev && prev.reason) || 'Restored by undo';
    } else out.points = prev && hasNum(prev.points) && prev.status !== 'excused' ? Number(prev.points) : null;
  }
  if (ch.code !== undefined) out.code = (prev && prev.code) || '';
  if (ch.comment !== undefined) out.comment = (prev && prev.comment) || '';
  return out;
}

/** Short words for a row, for history and undo labels: "17", "Excused", "Missing", "blank". */
export function describeRow(row) {
  if (!row) return '—';
  if (row.code === 'excused') return 'Excused';
  if (row.code === 'missing') return 'Missing';
  return hasNum(row.points) ? formatPoints(row.points) : '—';
}

/**
 * Fill down. `cells` is a rectangle as rows of { key, blank, ... } is not needed here: the caller passes per-column arrays of
 * { email, itemId, row } top to bottom. The first cell of each column is the source; only blank targets below it are filled.
 * -> { changes, filled, skippedLinked, empty } where `empty` = columns whose source is blank.
 */
export function planFill(columns, itemOf) {
  const changes = [];
  let skippedLinked = 0, empty = 0;
  for (const col of columns) {
    const [src, ...rest] = col;
    if (!src) continue;
    const item = itemOf(src.itemId);
    const row = src.row;
    if (!row || isBlankRow(row)) { empty++; continue; }
    let kind, points;
    if (row.code === 'excused') kind = 'excused';
    else if (row.code === 'missing') kind = 'missing';
    else if (hasNum(row.points)) { kind = 'points'; points = Number(row.points); } else { empty++; continue; }
    for (const t of rest) {
      if (!isBlankRow(t.row)) continue;
      const ch = changeFor(t.itemId, t.email, kind, points);
      if (needsReason(item, ch, t.row)) { skippedLinked++; continue; }
      changes.push(ch);
    }
  }
  return { changes, filled: changes.length, skippedLinked, empty };
}

/** Split clipboard text into one column of values. Rows are lines; with tabs only the first column is used. A trailing newline is dropped. */
export function parseClipboard(text) {
  const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.map((l) => l.split('\t')[0].trim());
}

/**
 * Paste a column of values down from the first target. `targets` are { email, itemId, row } top to bottom (as many as fit).
 * Non-blank cells are skipped, non-numbers are rejected, blank lines leave the cell alone.
 * -> { changes, pasted, skipped, rejected, needReason, overflow }
 */
export function planPaste(values, targets, itemOf) {
  const out = { changes: [], pasted: 0, skipped: 0, rejected: 0, needReason: 0, overflow: Math.max(0, values.length - targets.length) };
  values.forEach((v, i) => {
    const t = targets[i];
    if (!t || v === '') return;
    const p = parseEntry(v);
    if (!p.ok || p.kind !== 'points') { out.rejected++; return; }
    if (!isBlankRow(t.row)) { out.skipped++; return; }
    const ch = changeFor(t.itemId, t.email, 'points', p.points);
    if (needsReason(itemOf(t.itemId), ch, t.row)) { out.needReason++; return; }
    out.changes.push(ch);
    out.pasted++;
  });
  return out;
}

/** Text of a column of cells for Ctrl+C: points, or empty. */
export const copyText = (rows) => rows.map((r) => (r && r.status !== 'excused' && hasNum(r.points) && (r.status === 'scored' || r.status === 'notReleased') ? String(r.points) : '')).join('\n');

/** Merge a later change into a queued one for the same cell (later fields win). */
export const mergeChange = (a, b) => ({ ...a, ...b });

/** Split into sisSaveScores-sized chunks. */
export function chunk(list, size = BATCH_MAX) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Errors that reject the whole request for one bad change (Sis.gs validates first): worth bisecting to find the culprit. */
export const BISECT_ERRORS = new Set(['bad_request', 'reason_required', 'not_found', 'not_in_class']);
