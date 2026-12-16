// Gradebook editing controller (docs/old/v9-sis-ui-plan.md 9.4, 9.5, 7.5): optimistic edits, a debounced batch queue to sisSaveScores with
// expectedUpdatedAt, conflicts, failed saves with retry, undo/redo (50), revert to the ChemWorks score, and this session's history.
// No DOM. Grades live in memory only (no localStorage: privacy). `onChange()` tells the page to repaint.
import { applyToRow, inverseOf, describeRow, keyOf, mergeChange, chunk, BISECT_ERRORS, UNDO_LIMIT } from './edit-model.js';

export const SAVE_DELAY_MS = 600;

export function createEditor({ store, api, getClassId, onChange, onToast, delay = SAVE_DELAY_MS }) {
  const queue = new Map(); // key -> { change, expected, rebase }
  const flags = new Map(); // key -> 'queued' | 'saving' | 'failed' | 'conflict'
  const failReasons = new Map(); // key -> backend error code
  const conflicts = new Map(); // key -> { mine, theirs }
  const undoStack = [], redoStack = [];
  const session = new Map(); // key -> [{ time, by, old, new, reason }] this page load
  let timer = null, running = null, rerun = false, offline = false, destroyed = false;

  const changed = () => { if (!destroyed) onChange(); };
  const today = () => store.record.generatedAt;
  const keyFlag = (k) => flags.get(k) || '';
  const split = (key) => { const i = key.indexOf('|'); return { email: key.slice(0, i), itemId: key.slice(i + 1) }; };

  function note(key, before, after, reason) {
    const list = session.get(key) || [];
    list.unshift({ time: new Date().toISOString(), by: 'You', old: describeRow(before), new: describeRow(after), reason: reason || '' });
    session.set(key, list.slice(0, 20));
  }

  /** Apply changes to the overlay and queue them. Returns the changes actually applied (an unknown item is skipped). */
  function apply(changes) {
    const inverse = [], forward = [];
    for (const ch of changes) {
      const item = store.item(ch.itemId);
      if (!item) continue;
      const key = keyOf(ch.itemId, ch.email);
      const prev = store.rowFor(ch.itemId, ch.email);
      const row = applyToRow(item, prev, ch, today());
      inverse.push(inverseOf(item, prev, ch));
      forward.push(ch);
      note(key, prev, row, ch.reason);
      store.setOverlay(key, row, 'queued');
      const server = store.serverRow(ch.itemId, ch.email);
      const q = queue.get(key);
      if (q) { q.change = mergeChange(q.change, ch); if (flags.get(key) === 'saving') q.rebase = true; }
      else queue.set(key, { change: { ...ch }, expected: server && server.updatedAt != null ? server.updatedAt : '', rebase: flags.get(key) === 'saving' });
      flags.set(key, 'queued');
      failReasons.delete(key);
      conflicts.delete(key);
    }
    return { forward, inverse };
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => { flush(); }, delay);
  }

  /** The one entry point for an edit: optimistic, queued, undoable. */
  function edit(changes, { label = '', record = true } = {}) {
    const { forward, inverse } = apply(changes);
    if (!forward.length) return { applied: 0 };
    if (record) {
      undoStack.push({ label, forward, inverse: inverse.reverse() });
      if (undoStack.length > UNDO_LIMIT) undoStack.shift();
      redoStack.length = 0;
    }
    changed();
    schedule();
    return { applied: forward.length };
  }

  function undo() {
    const e = undoStack.pop();
    if (!e) return null;
    apply(e.inverse);
    redoStack.push(e);
    changed(); schedule();
    return e;
  }
  function redo() {
    const e = redoStack.pop();
    if (!e) return null;
    apply(e.forward);
    undoStack.push(e);
    changed(); schedule();
    return e;
  }

  // ---------- saving ----------
  async function send(entries) {
    // entries: [{ key, change, expected }] -> resolves { ok: [{key}], conflicts: [{key, current}], failed: [{key, error}] }
    const body = { changes: entries.map((e) => ({ ...e.change, expectedUpdatedAt: e.expected })) };
    let r;
    try { r = await api('sisSaveScores', body); } catch (e) { r = { result: 'error', error: 'offline', offline: true }; }
    if (r && r.result === 'success') {
      offline = false;
      const cx = new Map((r.conflicts || []).map((c) => [keyOf(c.itemId, c.email), c.current]));
      return { ok: entries.filter((e) => !cx.has(e.key)).map((e) => e.key), conflicts: entries.filter((e) => cx.has(e.key)).map((e) => ({ key: e.key, current: cx.get(e.key) })), failed: [] };
    }
    const code = String((r && r.error) || 'unknown_error');
    if (entries.length > 1 && BISECT_ERRORS.has(code)) {
      const mid = Math.ceil(entries.length / 2);
      const [a, b] = [await send(entries.slice(0, mid)), await send(entries.slice(mid))];
      return { ok: [...a.ok, ...b.ok], conflicts: [...a.conflicts, ...b.conflicts], failed: [...a.failed, ...b.failed] };
    }
    if (r && r.offline) offline = true;
    return { ok: [], conflicts: [], failed: entries.map((e) => ({ key: e.key, error: code })) };
  }

  async function runFlush() {
    const entries = [];
    for (const [key, q] of queue) {
      if (flags.get(key) === 'saving') continue;
      const { itemId, email } = split(key);
      const server = store.serverRow(itemId, email);
      entries.push({ key, change: q.change, expected: q.rebase ? (server && server.updatedAt != null ? server.updatedAt : '') : q.expected });
    }
    if (!entries.length) return;
    entries.forEach((e) => { flags.set(e.key, 'saving'); store.setState(e.key, 'saving'); queue.get(e.key).rebase = false; });
    changed();
    const sent = new Set(entries.map((e) => e.key));
    let saved = 0;
    for (const part of chunk(entries)) {
      const res = await send(part);
      for (const key of res.ok) {
        const q = queue.get(key);
        // Edited again while this save was in flight: that newer edit is a different queue entry state; keep it waiting.
        if (q && q.change !== entries.find((e) => e.key === key).change) { flags.set(key, 'queued'); continue; }
        queue.delete(key); flags.delete(key); failReasons.delete(key);
        store.setState(key, 'saved');
        saved++;
      }
      for (const c of res.conflicts) {
        const q = queue.get(c.key);
        queue.delete(c.key);
        flags.set(c.key, 'conflict');
        conflicts.set(c.key, { mine: q ? q.change : null, theirs: c.current });
        store.dropOverlay(c.key);
        store.setServerRow(c.current);
      }
      for (const f of res.failed) { flags.set(f.key, 'failed'); failReasons.set(f.key, f.error); store.setState(f.key, 'failed'); }
    }
    changed();
    if (saved || conflicts.size) await refresh();
    for (const k of sent) if (flags.get(k) === 'queued') rerun = true;
  }

  /** Fetch the record again so rows carry their new updatedAt, then merge it under the overlay. */
  async function refresh() {
    try {
      const body = { classId: getClassId() };
      const reply = await (api.fresh ? api.fresh('sisGetClass', body) : api('sisGetClass', body));
      if (reply && reply.result === 'success' && !reply.unchanged) { store.adopt(reply); }
    } catch { /* the next poll adopts it */ }
    changed();
  }

  function flush() {
    clearTimeout(timer);
    if (running) { rerun = true; return running; }
    running = (async () => {
      try {
        do { rerun = false; await runFlush(); } while (rerun && !destroyed);
      } finally { running = null; changed(); }
    })();
    return running;
  }

  /** Retry everything that failed (and anything waiting). */
  function retry() {
    for (const [k, f] of flags) if (f === 'failed') flags.set(k, 'queued');
    for (const k of queue.keys()) if (store.overlayState(k) === 'failed') store.setState(k, 'queued');
    changed();
    return flush();
  }

  // ---------- conflicts ----------
  /** 'mine': send my change again over theirs. 'theirs': drop mine. */
  function resolve(key, which) {
    const c = conflicts.get(key);
    if (!c) return Promise.resolve();
    conflicts.delete(key); flags.delete(key);
    if (which === 'mine' && c.mine) {
      const { itemId, email } = split(key);
      const item = store.item(itemId);
      const prev = store.rowFor(itemId, email);
      store.setOverlay(key, applyToRow(item, prev, c.mine, today()), 'queued');
      queue.set(key, { change: c.mine, expected: c.theirs && c.theirs.updatedAt != null ? c.theirs.updatedAt : '', rebase: false });
      flags.set(key, 'queued');
      changed();
      return flush();
    }
    changed();
    return Promise.resolve();
  }

  // ---------- revert ----------
  async function revert(itemId, email) {
    const key = keyOf(itemId, email);
    queue.delete(key); flags.delete(key); store.dropOverlay(key);
    const before = store.rowFor(itemId, email);
    const r = await api('sisRevertScore', { itemId, email });
    if (r && r.result === 'success') {
      note(key, before, r.score || null, 'Back to the ChemWorks score');
      if (api.forget) api.forget();
      await refresh();
      return { ok: true };
    }
    changed();
    return { ok: false, error: (r && r.error) || 'unknown_error' };
  }

  // ---------- status ----------
  function status() {
    let waiting = 0, saving = 0, failed = 0, conflict = 0;
    for (const f of flags.values()) { if (f === 'queued') waiting++; else if (f === 'saving') saving++; else if (f === 'failed') failed++; else if (f === 'conflict') conflict++; }
    const state = failed ? (offline ? 'offline' : 'failed') : conflict ? 'conflict' : saving ? 'saving' : waiting ? 'waiting' : 'saved';
    return { state, waiting, saving, failed, conflict, offline };
  }

  return {
    edit, undo, redo, flush, retry, resolve, revert, status,
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    nextUndoLabel: () => (undoStack.length ? undoStack[undoStack.length - 1].label : ''),
    nextRedoLabel: () => (redoStack.length ? redoStack[redoStack.length - 1].label : ''),
    flag: keyFlag,
    failReason: (k) => failReasons.get(k) || '',
    conflict: (k) => conflicts.get(k) || null,
    conflictKeys: () => [...conflicts.keys()],
    history: (k) => session.get(k) || [],
    dirty: () => queue.size > 0 || !!running || [...flags.values()].some((f) => f === 'saving' || f === 'queued' || f === 'failed'),
    busy: () => !!running || queue.size > 0,
    destroy() { destroyed = true; clearTimeout(timer); },
  };
}
