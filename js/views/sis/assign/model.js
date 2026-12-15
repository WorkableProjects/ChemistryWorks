// ChemSIS Assignments, pure model: filters, release state, the manual item form (validate + payload), category change plans.
// No DOM, no network. Items come from a sisGetClass reply: { id, title, categoryId, pointsPossible, assignedAt, dueAt, source, released }.
import { ymd } from '../../../lib/sis/terms.js';
import { countByStatus } from '../bulk/model.js';

export const TITLE_MAX = 80;
export const POINTS_MAX = 100000;
export const SOURCES = Object.freeze(['all', 'cw', 'manual']);

/** Items by due date (undated last), then title. */
export function sortItems(items) {
  return (items || []).slice().sort((a, b) => String(ymd(a.dueAt) || '9999').localeCompare(String(ymd(b.dueAt) || '9999')) || String(a.title).localeCompare(String(b.title)));
}

export const needsCategoryCount = (items) => (items || []).filter((i) => !i.categoryId).length;

/** filters: { q, needsOnly, source }. Needs-category only applies while something needs one. */
export function filterItems(items, { q = '', needsOnly = false, source = 'all' } = {}) {
  const text = String(q || '').trim().toLowerCase();
  const needs = needsOnly && needsCategoryCount(items) > 0;
  return (items || []).filter((i) => {
    if (needs && i.categoryId) return false;
    if (source === 'cw' && i.source !== 'cw') return false;
    if (source === 'manual' && i.source === 'cw') return false;
    return !text || String(i.title).toLowerCase().includes(text);
  });
}

/** 'released' | 'notReleased' | 'partly'. A linked item is held back per score (ChemWorks Released At); a manual one as a whole. */
export function releaseState(item, counts) {
  if (item.source !== 'cw') return item.released === false ? 'notReleased' : 'released';
  const c = counts || {};
  if (!c.unreleased) return 'released';
  return (c.scored || 0) + (c.excused || 0) > 0 ? 'partly' : 'notReleased';
}

/** { scored, total } for the Scored column. */
export function scoredCounts(rec, itemId) {
  const c = countByStatus(rec, itemId);
  return { scored: c.scored, total: c.total, counts: c };
}

// ----- manual item form -----
export const emptyForm = () => ({ title: '', categoryId: '', points: '', assignedAt: '', dueAt: '', released: true, ecCounts: true });

/** Form values for an existing manual item. Dates become YYYY-MM-DD for the date inputs. */
export function formFor(item) {
  if (!item) return emptyForm();
  return { title: item.title || '', categoryId: item.categoryId || '', points: item.pointsPossible == null ? '' : String(item.pointsPossible), assignedAt: ymd(item.assignedAt) || '', dueAt: ymd(item.dueAt) || '', released: item.released !== false, ecCounts: item.ecSkip !== true };
}

const POINTS_RE = /^\d+(\.\d{1,2})?$|^\.\d{1,2}$/;

/** -> { ok, errors: { title?, points?, order? } }. */
export function validateForm(form) {
  const errors = {};
  const title = String(form.title || '').trim();
  if (!title) errors.title = 'title';
  else if (title.length > TITLE_MAX) errors.title = 'titleLong';
  const pts = String(form.points == null ? '' : form.points).trim();
  if (!POINTS_RE.test(pts)) errors.points = 'points';
  else if (Number(pts) > POINTS_MAX) errors.points = 'pointsBig';
  if (form.assignedAt && form.dueAt && form.dueAt < form.assignedAt) errors.order = 'order';
  return { ok: !Object.keys(errors).length, errors };
}

/**
 * The sisSaveItem `item` for a form. Dates that were not edited keep the stored value (with its time of day), so editing a title never moves a due time.
 * `existing` is the item being edited, or null for a new one.
 */
export function itemPayload(form, existing = null) {
  const keep = (field, text) => (existing && ymd(existing[field]) === text ? existing[field] || '' : text);
  const out = {
    title: String(form.title).trim(),
    categoryId: form.categoryId || '',
    pointsPossible: Number(String(form.points).trim()),
    assignedAt: keep('assignedAt', form.assignedAt || ''),
    dueAt: keep('dueAt', form.dueAt || ''),
    released: !!form.released,
    ecSkip: form.ecCounts === false,
  };
  if (existing) out.id = existing.id;
  // A linked (ChemWorks) item: only the category and the extra credit toggle are the teacher's to change.
  if (existing && existing.source === 'cw') {
    const own = { id: existing.id, categoryId: out.categoryId, ecSkip: out.ecSkip };
    // An imported test (no ChemWorks class assignment) keeps its own dates in ChemSIS.
    return existing.classIds && existing.classIds.length ? { ...own, assignedAt: out.assignedAt, dueAt: out.dueAt } : own;
  }
  return out;
}

/** The items whose category would change if `ids` were set to `categoryId`: [{ id, title, from }]. Used for the confirm text and Undo. */
export function categoryPlan(items, ids, categoryId) {
  const set = new Set(ids);
  return (items || []).filter((i) => set.has(i.id) && String(i.categoryId || '') !== String(categoryId || '')).map((i) => ({ id: i.id, title: i.title, from: i.categoryId || '' }));
}

/** Group a plan by the category each item came from: [{ categoryId, ids }], so an Undo is one sisSaveItem per old category. */
export function undoGroups(plan) {
  const by = new Map();
  for (const p of plan) { if (!by.has(p.from)) by.set(p.from, []); by.get(p.from).push(p.id); }
  return [...by].map(([categoryId, ids]) => ({ categoryId, ids }));
}

export const categoryNameOf = (settings, id) => ((settings && settings.categories) || []).find((c) => c.id === id)?.name || '';
