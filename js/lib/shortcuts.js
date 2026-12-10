// Keyboard shortcuts shared by every screen: the map shown in the "?" overlay, the "G then X" sequence matcher and the
// registry that screens use to add their own shortcuts. Pure logic plus one document listener (installShortcuts).
//
//   SEQUENCES            second key of "G then X" -> action id
//   globalRows()         the rows the overlay always lists
//   createSequence()     feed keys, get back an action when a sequence completes
//   registerShortcuts()  a screen adds { actions: { grading: fn }, page: { title, rows }, admin }; returns unregister()
//   installShortcuts({ isBlocked, openOverlay }) -> remove()

export const SEQUENCE_TIMEOUT_MS = 1200;

/** Second key of "G then X" -> { action, label, admin }. `admin` entries only run and show on teacher screens. */
export const SEQUENCES = {
  g: { action: 'grading', label: 'Open Grading', admin: true },
  l: { action: 'library', label: 'Open Library', admin: true },
  b: { action: 'builder', label: 'Open Builder', admin: true },
  c: { action: 'classes', label: 'Open Classes', admin: true },
  h: { action: 'home', label: 'Go home' },
  s: { action: 'scheduler', label: 'Open Chem Scheduler' },
  k: { action: 'gradebook', label: 'Open Gradebook', admin: true },
};

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
export const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl';

/** Rows of the overlay: [{ keys: ['G', 'then', 'L'], text }]. */
export function globalRows({ admin = false } = {}) {
  const rows = [
    { keys: [MOD_LABEL, 'K'], text: 'Open the command palette' },
    { keys: ['?'], text: 'Show this list' },
  ];
  for (const [k, s] of Object.entries(SEQUENCES)) {
    if (s.admin && !admin) continue;
    rows.push({ keys: ['G', 'then', k.toUpperCase()], text: s.label });
  }
  return rows;
}

/** Keys that work inside any palette. */
export const PALETTE_ROWS = [
  { keys: ['↑', '↓'], text: 'Move between results' },
  { keys: ['Enter'], text: 'Run the selected result' },
  { keys: [MOD_LABEL, 'P'], text: 'Pin or unpin the selected result' },
  { keys: ['Esc'], text: 'Close' },
];

/** True when typing into a field: single-key shortcuts must stay out of the way. */
export function isTypingTarget(t) {
  if (!t || !t.tagName) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable === true;
}

/**
 * "G then X" matcher. `press(key, now)` returns { state: 'start' } after G, { state: 'done', second, entry } when the second
 * key completes a sequence, or { state: 'none' }. A second key that is not in the map cancels the sequence.
 */
export function createSequence({ timeout = SEQUENCE_TIMEOUT_MS, map = SEQUENCES } = {}) {
  let armedAt = 0;
  let armed = false;
  return {
    press(key, now = Date.now()) {
      const k = String(key || '').toLowerCase();
      if (armed && now - armedAt <= timeout) {
        armed = false;
        if (map[k]) return { state: 'done', second: k, entry: map[k] };
        return { state: 'none' };
      }
      armed = false;
      if (k === 'g') { armed = true; armedAt = now; return { state: 'start' }; }
      return { state: 'none' };
    },
    reset() { armed = false; },
    get armed() { return armed; },
  };
}

/* ---- registry: screens add their own actions and page shortcuts ---- */
const regs = new Set();

/** { actions: { grading: () => ..., home: () => ... }, page?: { title, rows }, admin?: boolean }. Returns unregister(). */
export function registerShortcuts(reg) {
  const entry = { ...reg };
  regs.add(entry);
  return () => { regs.delete(entry); };
}

/** Run an action with the most recently registered screen that handles it. Returns true when something ran. */
export function runShortcutAction(action) {
  for (const r of [...regs].reverse()) {
    const fn = r.actions && r.actions[action];
    if (typeof fn === 'function') { fn(); return true; }
  }
  return false;
}

/** What the overlay shows: global rows (teacher ones only while a teacher screen is registered) plus page sections. */
export function overlayModel(extraPages = []) {
  const all = [...regs];
  const admin = all.some((r) => r.admin);
  const pages = [...all.map((r) => r.page), ...extraPages].filter((p) => p && Array.isArray(p.rows) && p.rows.length);
  return { global: globalRows({ admin }), pages };
}

/**
 * One document listener: "?" opens the overlay and "G then X" runs a registered action. `isBlocked()` returns true while the
 * shortcuts must stay quiet (a test is open, a dialog is showing). Returns a function that removes the listener.
 */
export function installShortcuts({ isBlocked = () => false, openOverlay, doc = document } = {}) {
  const seq = createSequence();
  const onKey = (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTypingTarget(e.target) || isBlocked()) { seq.reset(); return; }
    if (e.key === '?') { e.preventDefault(); openOverlay?.(); return; }
    if (e.key.length !== 1) return;
    const r = seq.press(e.key);
    if (r.state === 'done' && runShortcutAction(r.entry.action)) e.preventDefault();
  };
  doc.addEventListener('keydown', onKey);
  return () => doc.removeEventListener('keydown', onKey);
}
