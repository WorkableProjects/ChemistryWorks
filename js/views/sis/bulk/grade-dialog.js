// ChemSIS "Grade in bulk" dialog (docs/old/v9-sis-ui-plan.md sections 8.4, 9.3 to 9.5, 13).
// openBulkGrade(ctx, { itemId, status?, rec?, onDone? }): pick who (by status, everyone, or by hand), pick one grade (points, Excused,
// Missing, Clear), see a live count and a preview, Apply. One sisSaveScores call per 200 changes. A score someone else changed meanwhile
// is never overwritten: it is listed row by row. An Undo toast puts the previous values back.
import { h, icon, openModal, toast } from '../../../ui.js';
import { BULK } from './copy.js';
import {
  MAX_CHANGES, TARGETS, GRADE_KINDS, statusOf, countByStatus, pickTargets, rosterFor, validateGrade, needsReason, buildChanges, buildUndo, withExpected, chunk, mergeReplies, allowsExtraCredit,
} from './model.js';

const PREVIEW_MAX = 8;
const UNDO_MS = 12000;
const STATUS_WORD = { scored: 'scored', missing: 'missing', notturnedin: 'notturnedin', excused: 'excused', unreleased: 'unreleased' };

const fetchClass = (ctx) => (ctx.api.fresh ? ctx.api.fresh('sisGetClass', { classId: ctx.classId }) : ctx.api('sisGetClass', { classId: ctx.classId }));

/** "7" for a scored row, else the status word. */
function describeRow(score) {
  const st = statusOf(score);
  if (st === 'scored' || (st === 'unreleased' && score.points != null)) return `${score.points}`;
  return BULK.from[STATUS_WORD[st]] || BULK.from.notturnedin;
}
/** A score row from the backend ({ status, points }) in words. */
const nowWord = (cur) => describeRow(cur || {});

function errorKey(r) {
  if (r.error === 'forbidden') return BULK.forbidden;
  if (r.error === 'too_many_changes') return BULK.tooMany;
  return BULK.saveFailed;
}

/**
 * Open the dialog. Resolves to { close } once it is on screen, or null when the class could not be loaded.
 * `status` preselects who: notturnedin | missing | blank | all.
 */
export async function openBulkGrade(ctx, { itemId, status = 'notturnedin', rec = null, onDone = null } = {}) {
  let record = rec;
  if (!record) {
    const r = await fetchClass(ctx);
    if (!r || r.result !== 'success') { toast(BULK.loadFailed, { type: 'error' }); return null; }
    record = r;
  }
  const item = (record.items || []).find((i) => i.id === itemId);
  if (!item) { toast(BULK.itemGone, { type: 'error' }); return null; }

  const counts = countByStatus(record, itemId);
  const roster = rosterFor(record, itemId);
  const st = { target: TARGETS.includes(status) ? status : 'notturnedin', picked: new Set(), kind: 'excused', value: '', reason: '', touchedReason: false, busy: false };
  const linked = item.source === 'cw';
  const uid = Math.random().toString(36).slice(2, 7);

  // ----- groups -----
  const radios = {};
  const targetRow = (t) => {
    const n = t === 'pick' ? null : (t === 'all' ? counts.total : counts[t]);
    const label = t === 'pick' ? BULK.targets.pick : BULK.targetCount(BULK.targets[t], n);
    const input = h('input', { type: 'radio', name: `bulk-target-${uid}`, value: t, checked: st.target === t, dataset: { testid: `sis-bulk-target-${t}` }, on: { change: () => { st.target = t; sync(); } } });
    radios[t] = input;
    return h('label', { class: 'sis-bulk__opt' }, input, h('span', {}, label));
  };
  const whoGroup = h('fieldset', { class: 'sis-bulk__group' }, h('legend', { class: 'sis-bulk__legend' }, BULK.whoLegend), ...TARGETS.map(targetRow));

  const pickBoxes = new Map();
  const pickList = h('ul', { class: 'sis-bulk__people' }, ...roster.map((p) => {
    const cb = h('input', { type: 'checkbox', dataset: { testid: 'sis-bulk-pick', email: p.email }, on: { change: () => { if (cb.checked) st.picked.add(p.email); else st.picked.delete(p.email); sync(); } } });
    pickBoxes.set(p.email, cb);
    return h('li', {}, h('label', { class: 'sis-bulk__opt' }, cb, h('span', {}, p.name), h('span', { class: 'sis-bulk__status' }, describeRow(p.score))));
  }));
  const setAll = (on) => { st.picked = new Set(on ? roster.map((p) => p.email) : []); pickBoxes.forEach((cb) => { cb.checked = on; }); sync(); };
  const pickBox = h('fieldset', { class: 'sis-bulk__group sis-bulk__pick', dataset: { testid: 'sis-bulk-pick-box' } },
    h('legend', { class: 'sis-bulk__legend' }, BULK.pickLegend),
    h('div', { class: 'sis-bulk__pickbar' },
      h('button', { type: 'button', class: 'btn btn--ghost btn--sm', on: { click: () => setAll(true) } }, BULK.pickAll),
      h('button', { type: 'button', class: 'btn btn--ghost btn--sm', on: { click: () => setAll(false) } }, BULK.pickNone)),
    pickList);

  const count = h('p', { class: 'sis-bulk__count', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sis-bulk-count' } });

  // ----- grade -----
  const kindRadios = {};
  const pointsErr = h('p', { class: 'field-error', id: `bulk-points-err-${uid}`, dataset: { testid: 'sis-bulk-points-error' } });
  const pointsInput = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'input sis-bulk__points', 'aria-label': BULK.pointsLabel, 'aria-describedby': `bulk-points-err-${uid}`,
    dataset: { testid: 'sis-bulk-points' }, on: { input: () => { st.value = pointsInput.value; st.kind = 'points'; kindRadios.points.checked = true; sync(); }, focus: () => { st.kind = 'points'; kindRadios.points.checked = true; sync(); } } });
  const kindRow = (k) => {
    const input = h('input', { type: 'radio', name: `bulk-kind-${uid}`, value: k, checked: st.kind === k, dataset: { testid: `sis-bulk-kind-${k}` }, on: { change: () => { st.kind = k; sync(); } } });
    kindRadios[k] = input;
    if (k === 'points') {
      return h('div', { class: 'sis-bulk__opt sis-bulk__opt--points' }, h('label', { class: 'sis-bulk__opt' }, input, h('span', {}, BULK.kinds.points)), pointsInput,
        h('span', { class: 'sis-bulk__max' }, allowsExtraCredit(item) ? BULK.extraCreditItem : BULK.outOf(item.pointsPossible)));
    }
    return h('div', {}, h('label', { class: 'sis-bulk__opt' }, input, h('span', {}, BULK.kinds[k])), h('span', { class: 'sis-bulk__hint' }, BULK.kindHint[k]));
  };
  const gradeGroup = h('fieldset', { class: 'sis-bulk__group' }, h('legend', { class: 'sis-bulk__legend' }, BULK.gradeLegend), ...GRADE_KINDS.map(kindRow), pointsErr);

  const reasonErr = h('p', { class: 'field-error', id: `bulk-reason-err-${uid}`, dataset: { testid: 'sis-bulk-reason-error' } });
  const reasonInput = h('input', { type: 'text', class: 'input', id: `bulk-reason-${uid}`, maxlength: '300', autocomplete: 'off', 'aria-describedby': `bulk-reason-hint-${uid} bulk-reason-err-${uid}`,
    dataset: { testid: 'sis-bulk-reason' }, on: { input: () => { st.reason = reasonInput.value; sync(); }, blur: () => { st.touchedReason = true; sync(); } } });
  const reasonField = h('div', { class: 'field sis-bulk__reason', hidden: true },
    h('label', { class: 'field__label', for: `bulk-reason-${uid}` }, BULK.reasonLabel), reasonInput,
    h('span', { class: 'field__hint', id: `bulk-reason-hint-${uid}` }, BULK.reasonHint), reasonErr);

  const previewList = h('ul', { class: 'sis-bulk__preview', dataset: { testid: 'sis-bulk-preview' } });
  const previewBox = h('section', { class: 'sis-bulk__previewbox', 'aria-label': BULK.previewTitle }, h('h3', { class: 'sis-bulk__legend' }, BULK.previewTitle), previewList);
  const formErr = h('p', { class: 'field-error', role: 'alert', dataset: { testid: 'sis-bulk-error' } });

  const cancelBtn = h('button', { type: 'button', class: 'btn btn--ghost', dataset: { testid: 'sis-bulk-cancel' }, on: { click: () => modal.close() } }, BULK.cancel);
  const applyBtn = h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'sis-bulk-apply' }, on: { click: () => apply() } }, BULK.apply);
  const footer = h('div', { class: 'modal__actions' }, cancelBtn, applyBtn);

  const form = h('div', { class: 'sis-bulk__form' },
    h('p', { class: 'sis-bulk__intro' }, BULK.intro), whoGroup, pickBox, count, gradeGroup, reasonField, previewBox, formErr, footer);
  const body = h('div', { class: 'sis-bulk', dataset: { testid: 'sis-bulk' } }, form);

  const grade = () => ({ kind: st.kind, value: st.value });
  const targets = () => pickTargets(record, itemId, st.target, [...st.picked]);

  function toWord(g) {
    if (g.kind === 'points') return String(st.value).trim();
    return BULK.to[g.kind === 'clear' ? 'clear' : g.kind];
  }

  function sync() {
    const g = grade();
    const list = targets();
    const v = validateGrade(g, item);
    pickBox.hidden = st.target !== 'pick';
    count.textContent = list.length ? BULK.applies(list.length) : BULK.appliesNone;
    count.dataset.count = String(list.length);
    // Points error: only once something is typed (an empty field just keeps Apply off).
    const typed = g.kind === 'points' && String(st.value).trim() !== '';
    const msg = !v.ok && typed ? (v.code === 'too_high' ? BULK.pointsError.too_high(item.pointsPossible) : BULK.pointsError[v.code]) : '';
    pointsErr.textContent = msg;
    pointsInput.setAttribute('aria-invalid', msg ? 'true' : 'false');
    pointsInput.classList.toggle('is-invalid', !!msg);
    const askReason = needsReason(item, g, list);
    reasonField.hidden = !askReason;
    const reasonMissing = askReason && !st.reason.trim();
    reasonErr.textContent = reasonMissing && st.touchedReason ? BULK.reasonError : '';
    reasonInput.setAttribute('aria-invalid', reasonMissing && st.touchedReason ? 'true' : 'false');
    // Preview
    const shown = list.slice(0, PREVIEW_MAX);
    const lis = shown.map((p) => h('li', {}, BULK.previewRow(p.name, describeRow(p.score), v.ok ? toWord(g) : '…')));
    if (list.length > shown.length) lis.push(h('li', { class: 'sis-bulk__more' }, BULK.previewMore(list.length - shown.length)));
    previewList.replaceChildren(...lis);
    previewBox.hidden = !list.length;
    applyBtn.disabled = st.busy || !v.ok || !list.length || reasonMissing;
    applyBtn.textContent = st.busy ? BULK.applying : BULK.apply;
    applyBtn.setAttribute('aria-busy', st.busy ? 'true' : 'false');
  }

  // ----- saving -----
  async function saveAll(changes) {
    const replies = [];
    for (const part of chunk(changes)) {
      const r = await ctx.api('sisSaveScores', { changes: part });
      replies.push(r && r.result === 'success' ? r : r || { result: 'error', error: 'unknown_error' });
      if (!r || r.result !== 'success') break;
    }
    ctx.api.forget?.();
    return { replies, merged: mergeReplies(replies) };
  }

  async function refresh() {
    const r = await fetchClass(ctx);
    return r && r.result === 'success' ? r : null;
  }

  function offerUndo(g, before) {
    if (!before.length) return;
    const undoChanges = buildUndo(item, g, before);
    toast(BULK.done(g.kind, before.length, g.kind === 'points' ? String(g.value).trim() : ''), {
      type: 'success', timeout: UNDO_MS,
      action: { label: BULK.undo, onClick: () => undo(undoChanges, before.length) },
    });
  }

  let after = null; // the class record right after our save: its updatedAt values are what Undo expects
  async function undo(undoChanges, n) {
    const changes = withExpected(undoChanges, after);
    const { merged } = await saveAll(changes);
    const fresh = await refresh();
    if (fresh) onDone?.(fresh);
    if (!merged.ok) { toast(BULK.undoFailed, { type: 'error' }); return; }
    toast(merged.conflicts.length ? BULK.undoConflicts(merged.conflicts.length) : BULK.undone(n), { type: merged.conflicts.length ? 'warning' : 'success' });
  }

  async function apply() {
    if (st.busy) return;
    const g = grade();
    const list = targets();
    let changes;
    try { changes = buildChanges(item, g, list, { reason: st.reason }); } catch (e) {
      if (String(e.message) === 'reason_required') { st.touchedReason = true; sync(); reasonInput.focus(); }
      return;
    }
    st.busy = true; formErr.textContent = ''; sync();
    const { replies, merged } = await saveAll(changes);
    const fresh = await refresh();
    after = fresh || after;
    if (fresh) onDone?.(fresh);
    st.busy = false;
    const conflictEmails = new Set(merged.conflicts.map((c) => c.email));
    const savedUpTo = Math.min(changes.length, merged.done * MAX_CHANGES);
    const savedTargets = list.slice(0, savedUpTo).filter((p) => !conflictEmails.has(p.email));
    if (!merged.ok) {
      if (merged.done > 0) { // an earlier chunk saved: close, keep the part that saved undoable
        modal.close();
        toast(BULK.savePartial(savedUpTo, changes.length), { type: 'error', timeout: UNDO_MS });
        offerUndo(g, savedTargets);
        return;
      }
      formErr.textContent = errorKey(replies[replies.length - 1] || {});
      if (replies[replies.length - 1]?.error === 'reason_required') { st.touchedReason = true; reasonField.hidden = false; }
      sync();
      return;
    }
    if (merged.conflicts.length) { showConflicts(g, merged.conflicts, list, savedTargets, merged.saved, changes); return; }
    modal.close();
    if (!merged.saved) { toast(BULK.nothingChanged, { type: 'info' }); return; }
    offerUndo(g, savedTargets);
  }

  // ----- conflicts (plan 9.5): never overwrite silently -----
  function showConflicts(g, conflicts, list, savedTargets, saved, changes) {
    const names = new Map(roster.map((p) => [p.email, p.name]));
    if (saved) offerUndo(g, savedTargets);
    const rows = conflicts.map((c) => h('li', { dataset: { testid: 'sis-bulk-conflict', email: c.email } }, icon('alert', { size: 14 }), ' ', BULK.conflictNow(names.get(c.email) || c.email, nowWord(c.current))));
    const keep = h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'sis-bulk-keep' }, on: { click: () => keepMine() } }, BULK.conflictKeep);
    const leave = h('button', { type: 'button', class: 'btn btn--ghost', dataset: { testid: 'sis-bulk-leave' }, on: { click: () => modal.close() } }, BULK.conflictLeave);
    async function keepMine() {
      keep.disabled = true;
      const now = new Map(conflicts.map((c) => [c.email, c.current]));
      const mine = changes.filter((c) => now.has(c.email)).map((c) => ({ ...c, expectedUpdatedAt: now.get(c.email).updatedAt == null ? '' : now.get(c.email).updatedAt }));
      const { merged } = await saveAll(mine);
      const fresh = await refresh();
      after = fresh || after;
      if (fresh) onDone?.(fresh);
      modal.close();
      if (!merged.ok) { toast(BULK.saveFailed, { type: 'error' }); return; }
      offerUndo(g, conflicts.map((c) => ({ email: c.email, name: names.get(c.email) || c.email, score: c.current })));
    }
    body.replaceChildren(h('div', { class: 'sis-bulk__conflicts', dataset: { testid: 'sis-bulk-conflicts' } },
      h('p', { class: 'sis-bulk__count', role: 'status' }, BULK.conflictLead(conflicts.length)),
      saved ? h('p', { class: 'sis-bulk__hint' }, BULK.savedSome(saved)) : null,
      h('ul', { class: 'sis-bulk__preview' }, ...rows),
      h('div', { class: 'modal__actions' }, leave, keep)));
    keep.focus();
  }

  const modal = openModal({ title: BULK.title(item.title), body, actions: [], testid: 'sis-bulk-dialog', wide: true });
  modal.el.classList.add('sis-bulk-modal');
  sync();
  requestAnimationFrame(() => radios[st.target]?.focus());
  return modal;
}
