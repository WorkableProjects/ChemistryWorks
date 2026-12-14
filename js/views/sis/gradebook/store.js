// Gradebook data store (Phase 6): the last server record plus the teacher's unsaved or just-saved rows laid over it ("overlay").
// The model the grid draws is built from that merge, so an edit shows at once and the engine recomputes the student's Overall locally.
// Overlay entries stay until the server has confirmed them and a fresh record has been adopted. No DOM, no storage.
import { buildModel } from './model.js';
import { keyOf } from './edit-model.js';

export function createStore(record) {
  let server = record;
  let serverRows = new Map();
  const overlay = new Map(); // key -> { row, state: 'queued' | 'saving' | 'saved' | 'failed' }
  let cached = null;
  const index = (rec) => { serverRows = new Map((rec.scores || []).map((s) => [keyOf(s.itemId, s.email), s])); };
  index(record);

  const items = () => new Map((server.items || []).map((i) => [i.id, i]));
  let itemMap = items();

  function effective() {
    const rows = new Map(serverRows);
    const touched = new Set();
    for (const [k, o] of overlay) { rows.set(k, o.row); touched.add(o.row.email); }
    let results = server.results;
    if (results && touched.size) { results = { ...results }; for (const e of touched) delete results[e]; }
    const rec = { ...server, scores: [...rows.values()] };
    if (results) rec.results = results; else delete rec.results;
    return rec;
  }

  return {
    get record() { return server; },
    get version() { return server.version || ''; },
    /** The merged model (cached until something changes). */
    model() { if (!cached) cached = buildModel(effective()); return cached; },
    effectiveRecord: effective,
    item: (id) => itemMap.get(id) || null,
    /** The row a cell shows now: the overlay row, else the server row, else undefined. */
    rowFor(itemId, email) { const k = keyOf(itemId, email); const o = overlay.get(k); return o ? o.row : serverRows.get(k); },
    /** The server's own row, ignoring unsaved edits (its updatedAt is what a write is compared to). */
    serverRow(itemId, email) { return serverRows.get(keyOf(itemId, email)); },
    overlayState(key) { const o = overlay.get(key); return o ? o.state : ''; },
    setOverlay(key, row, state) { overlay.set(key, { row, state }); cached = null; },
    setState(key, state) { const o = overlay.get(key); if (o) o.state = state; },
    dropOverlay(key) { if (overlay.delete(key)) cached = null; },
    /** Put one server row in (a conflict reply carries the other teacher's row). */
    setServerRow(row) { serverRows.set(keyOf(row.itemId, row.email), row); cached = null; },
    /** Adopt a fresh record. Rows that are waiting, saving or failed stay on top; confirmed ones are dropped. */
    adopt(next) {
      server = next; index(next); itemMap = items();
      for (const [k, o] of overlay) if (o.state === 'saved') overlay.delete(k);
      cached = null;
    },
    hasOverlay: () => overlay.size > 0,
    invalidate() { cached = null; },
  };
}
