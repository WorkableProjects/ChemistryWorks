// ChemSIS bulk grading, pure model: pick the students a grade applies to, build the sisSaveScores changes, build the undo.
// No DOM, no network. Input is a sisGetClass reply ({ items, students, scores }); score rows carry
// { itemId, email, status: scored|missing|notTurnedIn|notReleased|excused, points, code, isOverride, reason, cwPoints, updatedAt }.
// Backend contract (apps-script/Sis.gs sisSaveScores): code is '' | 'excused' | 'missing'; points null clears; at most 200 changes per call;
// a linked (ChemWorks) item needs a `reason` when points differ from the ChemWorks score (that makes an override).

export const MAX_CHANGES = 200;
export const MAX_POINTS = 10000;
export const TARGETS = Object.freeze(['notturnedin', 'missing', 'blank', 'all', 'pick']);
export const GRADE_KINDS = Object.freeze(['points', 'excused', 'missing', 'clear']);

/** Normalised status of a score row: scored | missing | notturnedin | excused | unreleased. */
export function statusOf(row) {
  const s = String((row && row.status) || '').toLowerCase();
  if (s === 'notturnedin' || s === 'pending') return 'notturnedin';
  if (s === 'notreleased' || s === 'unreleased') return 'unreleased';
  if (s === 'scored' || s === 'missing' || s === 'excused') return s;
  return 'notturnedin';
}

/** A row with no score and not excused (Not turned in, or Missing). */
export const isBlank = (row) => ['notturnedin', 'missing'].includes(statusOf(row));

const rowKey = (itemId, email) => `${itemId}|${email}`;

/** The roster of a class reply with each student's row for one item: [{ email, name, score }] in name order. */
export function rosterFor(rec, itemId) {
  const by = new Map();
  for (const r of (rec && rec.scores) || []) if (r.itemId === itemId) by.set(rowKey(itemId, r.email), r);
  return ((rec && rec.students) || [])
    .map((s) => ({ email: s.email, name: s.name || s.email, score: by.get(rowKey(itemId, s.email)) || { itemId, email: s.email, status: 'notTurnedIn', points: null, code: '', updatedAt: '' } }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.email.localeCompare(b.email));
}

/** Counts of an item's roster by status: { total, scored, missing, notturnedin, excused, unreleased, blank }. */
export function countByStatus(rec, itemId) {
  const out = { total: 0, scored: 0, missing: 0, notturnedin: 0, excused: 0, unreleased: 0, blank: 0 };
  for (const p of rosterFor(rec, itemId)) {
    out.total++;
    const st = statusOf(p.score);
    out[st]++;
    if (isBlank(p.score)) out.blank++;
  }
  return out;
}

/** The students a grade applies to. target: notturnedin | missing | blank | all | pick (with `picked` emails). */
export function pickTargets(rec, itemId, target, picked = []) {
  const roster = rosterFor(rec, itemId);
  switch (target) {
    case 'notturnedin': return roster.filter((p) => statusOf(p.score) === 'notturnedin');
    case 'missing': return roster.filter((p) => statusOf(p.score) === 'missing');
    case 'blank': return roster.filter((p) => isBlank(p.score));
    case 'all': return roster;
    case 'pick': { const set = new Set(picked); return roster.filter((p) => set.has(p.email)); }
    default: return [];
  }
}

/** Parse what a teacher typed: a plain non-negative number with up to 2 decimals. Returns a number or null. */
export function parsePoints(text) {
  const t = String(text == null ? '' : text).trim();
  if (!/^\d+(\.\d{1,2})?$|^\.\d{1,2}$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Does this item take scores above its points possible? Only an extra-credit item (0 points possible) does. */
export const allowsExtraCredit = (item) => !(Number(item && item.pointsPossible) > 0);

/**
 * Validate a grade for an item. grade: { kind: 'points', value } | { kind: 'excused' } | { kind: 'missing' } | { kind: 'clear' }.
 * -> { ok: true, points } or { ok: false, code: 'empty'|'nan'|'negative'|'too_high'|'too_big' }.
 */
export function validateGrade(grade, item) {
  if (!grade || !GRADE_KINDS.includes(grade.kind)) return { ok: false, code: 'kind' };
  if (grade.kind !== 'points') return { ok: true, points: null };
  const raw = String(grade.value == null ? '' : grade.value).trim();
  if (!raw) return { ok: false, code: 'empty' };
  if (/^-/.test(raw)) return { ok: false, code: 'negative' };
  const n = parsePoints(raw);
  if (n === null) return { ok: false, code: 'nan' };
  if (n > MAX_POINTS) return { ok: false, code: 'too_big' };
  if (!allowsExtraCredit(item) && n > Number(item.pointsPossible)) return { ok: false, code: 'too_high' };
  return { ok: true, points: n };
}

/** A linked item needs a reason when a points grade differs from the ChemWorks score of any target. */
export function needsReason(item, grade, targets) {
  if (!item || item.source !== 'cw' || !grade || grade.kind !== 'points') return false;
  const v = validateGrade(grade, item);
  if (!v.ok) return false;
  return targets.some((p) => p.score.cwPoints !== v.points);
}

const changeFor = (item, grade, points, p, reason) => {
  const base = { itemId: item.id, email: p.email, expectedUpdatedAt: p.score.updatedAt == null ? '' : p.score.updatedAt };
  switch (grade.kind) {
    case 'points': return { ...base, points, code: '', ...(item.source === 'cw' && p.score.cwPoints !== points ? { reason } : {}) };
    case 'excused': return { ...base, code: 'excused' };
    case 'missing': return { ...base, points: null, code: 'missing' };
    default: return { ...base, points: null, code: '' };
  }
};

/** The sisSaveScores changes for a grade applied to targets ([{ email, score }]). Throws on an invalid grade or a missing reason. */
export function buildChanges(item, grade, targets, { reason = '' } = {}) {
  const v = validateGrade(grade, item);
  if (!v.ok) throw new Error(`invalid_grade:${v.code}`);
  const why = String(reason || '').trim();
  if (needsReason(item, grade, targets) && !why) throw new Error('reason_required');
  return targets.map((p) => changeFor(item, grade, v.points, p, why));
}

/**
 * Changes that put each target back as it was. Only the fields the grade touched are restored (an Excused grade leaves points alone).
 * A linked item's override is restored with its old reason; one that was never overridden goes back to the ChemWorks score (points null).
 */
export function buildUndo(item, grade, before) {
  return before.map((p) => {
    const s = p.score;
    const base = { itemId: item.id, email: p.email };
    const code = s.code === 'excused' || s.code === 'missing' ? s.code : '';
    if (grade.kind === 'excused') return { ...base, code };
    const had = item.source === 'cw' ? (s.isOverride ? s.points : null) : (s.points == null || statusOf(s) === 'excused' ? null : s.points);
    return { ...base, points: had, code, ...(item.source === 'cw' && had !== null ? { reason: s.reason || 'Restored after bulk grading' } : {}) };
  });
}

/** Add the current updatedAt of each row to undo changes, so undoing never overwrites someone else's newer edit. */
export function withExpected(changes, rec) {
  const by = new Map(((rec && rec.scores) || []).map((r) => [rowKey(r.itemId, r.email), r]));
  return changes.map((c) => { const r = by.get(rowKey(c.itemId, c.email)); return r ? { ...c, expectedUpdatedAt: r.updatedAt == null ? '' : r.updatedAt } : c; });
}

/** Split into sisSaveScores-sized chunks. */
export function chunk(list, size = MAX_CHANGES) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Merge chunked sisSaveScores replies: { ok, saved, conflicts, error, done } where done is the number of chunks that saved. */
export function mergeReplies(replies) {
  const out = { ok: true, saved: 0, conflicts: [], error: '', done: 0 };
  for (const r of replies) {
    if (!r || r.result !== 'success') { out.ok = false; out.error = (r && r.error) || 'unknown_error'; break; }
    out.saved += r.saved || 0;
    out.conflicts.push(...(r.conflicts || []));
    out.done++;
  }
  return out;
}
