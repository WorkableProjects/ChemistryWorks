// Library bulk actions (pure): selection ranges, retagging, copy codes, folders and archive flags (TestMeta).
import { MAX_TAGS_PER_QUESTION } from './schema.js';

const upper = (s) => String(s ?? '').trim().toUpperCase();
const MAX_CODE = 32;

/** Keys between `anchor` and `target` (inclusive) in display order. A missing anchor selects just the target. */
export function rangeKeys(order, anchor, target) {
  const a = order.indexOf(anchor); const b = order.indexOf(target);
  if (b < 0) return [];
  if (a < 0) return [target];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Add and/or remove tag ids on every question of a test. Returns a copy; `changed` counts questions that changed; `full` counts questions that were already at the tag limit. */
export function retagTest(test, { add = [], remove = [] } = {}) {
  const addIds = [...new Set(add.map(String).filter(Boolean))];
  const rm = new Set(remove.map(String));
  let changed = 0; let full = 0;
  const questions = (test.questions || []).map((q) => {
    const before = Array.isArray(q.tags) ? q.tags.map(String) : [];
    let next = before.filter((t) => !rm.has(t));
    for (const t of addIds) {
      if (next.includes(t)) continue;
      if (next.length >= MAX_TAGS_PER_QUESTION) { full++; continue; }
      next = [...next, t];
    }
    const same = next.length === before.length && next.every((t, i) => t === before[i]);
    if (same) return q;
    changed++;
    return { ...q, tags: next };
  });
  return { test: { ...test, questions }, changed, full };
}

/** "CODE-COPY", then "CODE-COPY2" ... the first not in `taken` (a Set or array of codes), within 32 characters. */
export function copyCode(code, taken = []) {
  const used = new Set([...taken].map(upper));
  const base = upper(code).replace(/-COPY\d*$/, '') || 'TEST';
  for (let n = 1; n < 1000; n++) {
    const suffix = n === 1 ? '-COPY' : `-COPY${n}`;
    const c = `${base.slice(0, Math.max(1, MAX_CODE - suffix.length))}${suffix}`;
    if (!used.has(c)) return c;
  }
  return `${base.slice(0, 20)}-COPY${Date.now() % 100000}`;
}

/** TestMeta shape: { CODE: { folder: string, archived: boolean } } with empty entries removed. */
export function normalizeMeta(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const code = upper(k);
    if (!code || !v || typeof v !== 'object') continue;
    const folder = String(v.folder || '').trim().slice(0, 60);
    const archived = v.archived === true || v.archived === 'true';
    if (folder || archived) out[code] = { folder, archived };
  }
  return out;
}

/** New meta after setting `folder` and/or `archived` on several codes (an undefined field is left as it is). */
export function applyMeta(meta, codes, { folder, archived } = {}) {
  const out = { ...normalizeMeta(meta) };
  for (const c of codes) {
    const code = upper(c);
    const cur = out[code] || { folder: '', archived: false };
    out[code] = { folder: folder === undefined ? cur.folder : String(folder).trim().slice(0, 60), archived: archived === undefined ? cur.archived : !!archived };
  }
  return normalizeMeta(out);
}

/** Sorted, de-duplicated folder names in use. */
export const folderList = (meta) => [...new Set(Object.values(normalizeMeta(meta)).map((m) => m.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));
export const isArchived = (meta, code) => !!(meta && meta[upper(code)] && meta[upper(code)].archived);
export const folderOf = (meta, code) => (meta && meta[upper(code)] ? meta[upper(code)].folder : '') || '';

/** Library filter on folder ('' = all, '__none__' = not in a folder) and archived (hidden unless `showArchived`). */
export function passesMeta(code, meta, { folder = '', showArchived = false } = {}) {
  if (!showArchived && isArchived(meta, code)) return false;
  if (folder === '__none__') return !folderOf(meta, code);
  return !folder || folderOf(meta, code) === folder;
}
