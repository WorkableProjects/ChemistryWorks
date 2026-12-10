// Chem Scheduler preset locations (#58): pure helpers, no DOM. The backend (csCleanLocations_ / csLocationOk_ in
// apps-script/Code.gs) applies the same rules, so keep the two in step.

export const MAX_LOCATIONS = 30;
export const MAX_LOCATION_LEN = 120;

const norm = (s) => String(s == null ? '' : s).trim();
const key = (s) => norm(s).toLowerCase();

/** Trim, cut to 120 characters, drop blanks and case-insensitive duplicates, keep the first 30. */
export function cleanLocations(list) {
  const out = [], seen = new Set();
  for (const v of Array.isArray(list) ? list : []) {
    const t = norm(v).slice(0, MAX_LOCATION_LEN);
    if (!t || seen.has(key(t)) || out.length >= MAX_LOCATIONS) continue;
    seen.add(key(t)); out.push(t);
  }
  return out;
}

/** The preset a typed location matches (any case), else the text as typed. */
export function canonLocation(loc, presets) {
  const t = norm(loc);
  return (presets || []).find((p) => key(p) === key(t)) || t;
}
export const isPresetLocation = (loc, presets) => !!norm(loc) && (presets || []).some((p) => key(p) === key(loc));

/** Problems with an editable list (rows may include blanks the owner has not filled in yet). -> string[] */
export function listProblems(rows) {
  const out = [];
  const seen = new Map();
  rows.forEach((r, i) => {
    const t = norm(r);
    if (!t) { out.push(`Location ${i + 1} is empty. Fill it in or remove it.`); return; }
    if (t.length > MAX_LOCATION_LEN) out.push(`Location ${i + 1} is longer than ${MAX_LOCATION_LEN} characters.`);
    if (seen.has(key(t))) out.push(`“${t}” is in the list twice.`); else seen.set(key(t), i);
  });
  if (rows.length > MAX_LOCATIONS) out.push(`Use at most ${MAX_LOCATIONS} locations.`);
  return out;
}

/** Add a row, refusing blanks, duplicates and a full list. -> { list } or { error } */
export function addLocation(list, text) {
  const t = norm(text).slice(0, MAX_LOCATION_LEN);
  if (!t) return { error: 'Type a location first.' };
  if (list.length >= MAX_LOCATIONS) return { error: `You can have up to ${MAX_LOCATIONS} locations.` };
  if (list.some((p) => key(p) === key(t))) return { error: `“${t}” is already in the list.` };
  return { list: [...list, t] };
}

/** Move the item at `i` by `dir` (-1 up, +1 down). Returns a new array; out-of-range moves return the list unchanged. */
export function moveItem(list, i, dir) {
  const j = i + dir;
  if (i < 0 || i >= list.length || j < 0 || j >= list.length) return list.slice();
  const out = list.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/**
 * What the slot / event form shows for a location.
 * -> { mode: 'text' | 'select', select: '' | <preset> | '__custom', text }
 * - No presets: a plain text box (the old behavior).
 * - New item: the tutor's last-used location when it is a preset, else the default preset, else nothing.
 * - Editing: a preset selects it; empty selects nothing; anything else opens Custom with the text filled in.
 */
export function initialLocation({ presets = [], current = null, last = '', defaultLocation = '' } = {}) {
  if (!presets.length) return { mode: 'text', select: '', text: current == null ? norm(last) : norm(current) };
  if (current != null) {
    const c = norm(current);
    if (!c) return { mode: 'select', select: '', text: '' };
    const hit = presets.find((p) => key(p) === key(c));
    return hit ? { mode: 'select', select: hit, text: '' } : { mode: 'select', select: '__custom', text: c };
  }
  const lastHit = presets.find((p) => key(p) === key(last));
  if (lastHit) return { mode: 'select', select: lastHit, text: '' };
  const def = presets.find((p) => key(p) === key(defaultLocation));
  return { mode: 'select', select: def || '', text: '' };
}
