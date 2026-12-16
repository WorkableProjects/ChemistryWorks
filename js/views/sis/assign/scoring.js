// Per-item scoring view (docs/old/v9-sis-ui-plan.md section 8.4): one assignment, every student of one class, typed straight in.
//   Enter saves and moves to the next student (arrow keys move too), a code select sets Excused or Missing, a comment opens under the row,
//   "Only blank scores" narrows the table, "Fill blank scores with…" gives every blank row one grade and offers Undo.
// Saving is sisSaveScores with expectedUpdatedAt, so a score a colleague changed meanwhile is shown, not overwritten. A linked (ChemWorks)
// item asks for a reason before a score that differs from ChemWorks (an override) and offers "Use ChemWorks score" to take it back.
import { h, icon, toast } from '../../../ui.js';
import { shortDay } from '../route.js';
import { ASSIGN } from './copy.js';
import { BULK } from '../bulk/copy.js';
import { categoryNameOf } from './model.js';
import { askReason } from './reason.js';
import { fetchClassFresh, saveScores } from './save.js';
import { rosterFor, statusOf, isBlank, pickTargets, validateGrade, buildChanges, buildUndo, withExpected, needsReason, allowsExtraCredit } from '../bulk/model.js';

const S = ASSIGN.scoring;
const UNDO_MS = 12000;
const STATUS_ICON = { scored: 'check', missing: 'alert', notturnedin: 'minus', excused: 'minus-circle', unreleased: 'eye-off' };

export async function mountScoring(root, ctx, { itemId, cls: startClass, back }) {
  const classes = ctx.classes || [];
  let cls = startClass || ctx.classId || (classes[0] && classes[0].id) || '';
  let rec = null, alive = true, onlyBlank = false;
  const rows = new Map(); // email -> row refs
  const wrap = h('div', { class: 'sis-assign sis-scoring', dataset: { testid: 'sis-scoring' } });
  root.replaceChildren(wrap);

  const item = () => (rec.items || []).find((i) => i.id === itemId);

  async function load(fresh = false) {
    ctx.setStatus('loading');
    const r = fresh ? await fetchClassFresh(ctx, cls) : await ctx.api('sisGetClass', { classId: cls });
    if (!alive) return;
    if (r.result !== 'success') {
      if (r.error === 'forbidden') return ctx.setStatus('denied');
      return ctx.setStatus(r.offline ? 'offline' : 'error', { retry: () => load() });
    }
    rec = r;
    if (!item()) { ctx.setStatus('empty', { title: BULK.itemGone, action: { label: S.back, onClick: back } }); wrap.replaceChildren(); return; }
    paint();
    ctx.setStatus('ready');
  }
  async function reload() {
    const r = await fetchClassFresh(ctx, cls);
    if (alive && r && r.result === 'success') { rec = r; refreshRows(); }
  }

  // ----- header -----
  function paintHeader() {
    const it = item();
    const cat = it.categoryId ? categoryNameOf(rec.settings, it.categoryId) : BULK.page.needsCategory;
    const pts = Number(it.pointsPossible) > 0 ? `${it.pointsPossible} points` : BULK.page.extraCredit;
    const backBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', dataset: { testid: 'sis-scoring-back' }, on: { click: () => back(cls) } }, icon('left', { size: 16 }), S.back);
    ctx.setHeader({ title: it.title, meta: S.meta(cat, it.dueAt ? shortDay(it.dueAt) : BULK.page.noDue, pts), actions: [backBtn] });
  }

  // ----- paint -----
  function paint() {
    const it = item();
    paintHeader();
    const tabs = h('div', { class: 'cs-tabs sis-scoring__tabs', role: 'tablist', 'aria-label': S.classTabs, dataset: { testid: 'sis-scoring-tabs' } },
      ...classes.map((c) => h('button', { type: 'button', role: 'tab', class: 'cs-tab', id: `sis-tab-${c.id}`, 'aria-selected': String(c.id === cls), tabindex: c.id === cls ? '0' : '-1', dataset: { testid: 'sis-scoring-tab', classId: c.id },
        on: { click: () => switchClass(c.id), keydown: (e) => tabKey(e, c.id) } }, c.name, c.period ? ` · P${c.period}` : '')));
    const linked = it.source === 'cw';
    const note = linked ? h('p', { class: 'sis-scoring__linked cs-meta', dataset: { testid: 'sis-scoring-linked' } }, ASSIGN.linkedLine, ' ',
      h('a', { class: 'sis-link', href: '?admin=true&app=cw' }, 'Open ChemWorks')) : null;
    wrap.replaceChildren(...[note, classes.length > 1 ? tabs : null, toolbar(it), tableFor(it)].filter(Boolean));
  }
  function tabKey(e, id) {
    const i = classes.findIndex((c) => c.id === id);
    const j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
    if (j === null || !classes[j]) return;
    e.preventDefault();
    switchClass(classes[j].id, true);
  }
  async function switchClass(id, focus = false) {
    if (id === cls) return;
    cls = id;
    await load();
    if (focus) wrap.querySelector(`#sis-tab-${CSS.escape(id)}`)?.focus();
  }

  // ----- toolbar: only blank, fill blanks -----
  let fillKind = 'missing', fillValue = '';
  function toolbar(it) {
    const only = h('input', { type: 'checkbox', checked: onlyBlank, dataset: { testid: 'sis-scoring-onlyblank' }, on: { change: () => { onlyBlank = only.checked; paint(); wrap.querySelector('[data-testid="sis-scoring-onlyblank"]')?.focus(); } } });
    const kind = h('select', { class: 'cs-select sis-scoring__fillkind', 'aria-label': S.fillLegend, dataset: { testid: 'sis-fill-kind' }, on: { change: () => { fillKind = kind.value; pts.hidden = fillKind !== 'points'; } } },
      ...['missing', 'excused', 'points'].map((k) => h('option', { value: k }, S.fillWith[k])));
    kind.value = fillKind;
    const pts = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'cs-input sis-score__input', 'aria-label': S.fillPoints, value: fillValue, hidden: fillKind !== 'points', dataset: { testid: 'sis-fill-points' }, on: { input: () => { fillValue = pts.value; } } });
    const go = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', dataset: { testid: 'sis-fill-go' }, on: { click: () => fillBlanks(it) } }, S.fill);
    const total = rosterFor(rec, itemId).length;
    const shown = visiblePeople().length;
    return h('div', { class: 'sis-scoring__bar' },
      h('label', { class: 'check' }, only, h('span', {}, S.onlyMissing)),
      h('div', { class: 'sis-scoring__fill', role: 'group', 'aria-label': S.fillLegend }, h('span', { class: 'sis-scoring__filllabel' }, S.fillLegend), kind, pts, go),
      h('p', { class: 'cs-meta sis-scoring__count', role: 'status', dataset: { testid: 'sis-scoring-count' } }, S.count(shown, total)));
  }

  const visiblePeople = () => rosterFor(rec, itemId).filter((p) => !onlyBlank || isBlank(p.score));

  function tableFor(it) {
    rows.clear();
    const people = visiblePeople();
    const cls0 = classes.find((c) => c.id === cls);
    if (!people.length) return h('p', { class: 'sis-assign__none', dataset: { testid: 'sis-scoring-none' } }, rosterFor(rec, itemId).length ? S.noRows : S.noStudents);
    const body = h('tbody', {}, ...people.flatMap((p) => { const r = makeRow(it, p); rows.set(p.email, r); return [r.tr, r.commentTr]; }));
    return h('div', { class: 'sis-scoring__scroll' }, h('table', { class: 'cs-table sis-table sis-scoring__table', dataset: { testid: 'sis-scoring-table' } },
      h('caption', { class: 'sr-only' }, S.tableLabel(it.title, cls0 ? cls0.name : '')),
      h('thead', {}, h('tr', {}, ...['student', 'score', 'code', 'comment', 'status'].map((k) => h('th', { scope: 'col' }, S.cols[k])))), body));
  }

  function makeRow(it, p) {
    const r = { email: p.email, name: p.name, p, committed: '' };
    const sc = p.score;
    r.err = h('p', { class: 'sis-score__err', role: 'alert', id: `sis-err-${rows.size}-${Math.random().toString(36).slice(2, 6)}`, dataset: { testid: 'sis-score-error' } });
    r.input = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'cs-input sis-score__input', 'aria-label': S.scoreLabel(p.name), 'aria-describedby': r.err.id, dataset: { testid: 'sis-score-input', email: p.email },
      on: { keydown: (e) => onKey(e, r), blur: () => commitPoints(r) } });
    r.code = h('select', { class: 'cs-select sis-score__code', 'aria-label': S.codeLabel(p.name), dataset: { testid: 'sis-score-code', email: p.email }, on: { change: () => commitCode(r) } },
      ...['', 'excused', 'missing'].map((k) => h('option', { value: k }, S.codes[k])));
    r.commentBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm sis-score__comment', 'aria-label': S.commentOpen(p.name), 'aria-expanded': 'false', dataset: { testid: 'sis-score-comment-btn', email: p.email },
      on: { click: () => toggleComment(r) } }, icon('pen', { size: 16 }));
    r.ta = h('textarea', { class: 'cs-textarea sis-score__ta', rows: '2', maxlength: '500', 'aria-label': S.commentLabel(p.name), dataset: { testid: 'sis-score-comment', email: p.email }, on: { blur: () => commitComment(r) } });
    r.commentTr = h('tr', { class: 'sis-score__commentrow', hidden: true }, h('td', { colspan: '5' }, r.ta));
    r.status = h('td', {});
    r.tr = h('tr', { dataset: { testid: 'sis-score-row', email: p.email } },
      h('th', { scope: 'row', class: 'sis-score__name' }, p.name),
      h('td', {}, r.input, r.err), h('td', {}, r.code), h('td', {}, r.commentBtn), r.status);
    fill(r, p, true);
    return r;
  }

  const pointsText = (sc) => (sc.points == null || statusOf(sc) === 'excused' ? '' : String(sc.points));

  /** Put a score row's values into its controls. A focused input the person is typing in is left alone. */
  function fill(r, p, force = false) {
    const sc = p.score;
    r.p = p;
    if (force || document.activeElement !== r.input) { r.input.value = pointsText(sc); r.committed = r.input.value; }
    if (force || document.activeElement !== r.code) r.code.value = sc.code === 'excused' || sc.code === 'missing' ? sc.code : '';
    if (force || document.activeElement !== r.ta) r.ta.value = sc.comment || '';
    r.commentBtn.classList.toggle('has-comment', !!sc.comment);
    r.commentBtn.title = sc.comment ? S.commentHas : '';
    const st = statusOf(sc);
    r.tr.dataset.status = st;
    r.status.replaceChildren(h('div', { class: 'sis-score__statusbox' },
      h('span', { class: 'sis-score__state', dataset: { testid: 'sis-score-status', status: st } }, icon(STATUS_ICON[st], { size: 14 }), S.status[st]),
      sc.isOverride ? h('span', { class: 'cs-tag sis-chip', title: sc.reason || '', dataset: { testid: 'sis-score-override' } }, S.overridden) : null,
      sc.isOverride && sc.cwPoints != null ? h('span', { class: 'cs-meta' }, S.cwScore(sc.cwPoints)) : null,
      sc.isOverride ? h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', 'aria-label': S.revertFor(p.name), dataset: { testid: 'sis-score-revert', email: p.email }, on: { click: () => revert(r) } }, icon('rotate-ccw', { size: 14 }), S.revert) : null));
  }
  function refreshRows() {
    const by = new Map(rosterFor(rec, itemId).map((p) => [p.email, p]));
    for (const [email, r] of rows) { const p = by.get(email); if (p) fill(r, p); }
    const cnt = wrap.querySelector('[data-testid="sis-scoring-count"]');
    if (cnt) cnt.textContent = S.count(rows.size, by.size);
  }

  function setErr(r, text) {
    r.err.textContent = text || '';
    r.input.setAttribute('aria-invalid', text ? 'true' : 'false');
  }
  const markBusy = (list, on) => list.forEach((r) => r.tr.setAttribute('aria-busy', on ? 'true' : 'false'));
  const nowWord = (cur) => { const st = statusOf(cur || {}); return st === 'scored' && cur.points != null ? String(cur.points) : S.status[st]; };

  /** Save changes for some rows; show conflicts and failures on the rows. Resolves to true when everything saved. */
  async function persist(list, changes) {
    markBusy(list, true);
    const { replies, merged } = await saveScores(ctx, changes);
    await reload();
    markBusy(list, false);
    if (!alive) return false;
    if (!merged.ok) {
      const e = replies[replies.length - 1] || {};
      const text = e.error === 'forbidden' ? S.forbidden : S.saveFailed;
      list.forEach((r) => setErr(r, text));
      return false;
    }
    for (const c of merged.conflicts) { const r = rows.get(c.email); if (r) setErr(r, S.changedMeanwhile(nowWord(c.current))); }
    list.forEach((r) => { if (!merged.conflicts.some((c) => c.email === r.email)) setErr(r, ''); });
    return !merged.conflicts.length;
  }

  // ----- single-cell edits -----
  async function commitPoints(r) {
    const it = item();
    const text = r.input.value.trim();
    if (text === r.committed) return;
    const p = rosterFor(rec, itemId).find((x) => x.email === r.email);
    if (!p) return;
    let grade;
    if (text === '') {
      if (statusOf(p.score) !== 'scored' && p.score.points == null) { r.committed = text; return; }
      grade = { kind: 'clear' };
    } else {
      grade = { kind: 'points', value: text };
      const v = validateGrade(grade, it);
      if (!v.ok) { setErr(r, v.code === 'too_high' ? S.pointsError.too_high(it.pointsPossible) : S.pointsError[v.code] || S.pointsError.nan); return; }
    }
    let reason = '';
    if (needsReason(it, grade, [p])) {
      reason = await askReason();
      if (reason === null) { r.input.value = pointsText(p.score); r.committed = r.input.value; setErr(r, ''); return; }
    }
    const previous = r.committed;
    r.committed = text;
    setErr(r, '');
    let changes;
    try { changes = buildChanges(it, grade, [p], { reason }); } catch { r.committed = previous; return; }
    const ok = await persist([r], changes);
    if (!ok && alive) r.committed = previous;
  }

  async function commitCode(r) {
    const it = item();
    const p = rosterFor(rec, itemId).find((x) => x.email === r.email);
    const v = r.code.value;
    let changes;
    if (v === '') changes = [{ itemId, email: r.email, code: '', expectedUpdatedAt: p.score.updatedAt == null ? '' : p.score.updatedAt }];
    else changes = buildChanges(it, { kind: v }, [p]);
    setErr(r, '');
    await persist([r], changes);
  }

  async function commitComment(r) {
    const p = rosterFor(rec, itemId).find((x) => x.email === r.email);
    const text = r.ta.value.trim();
    if (!p || text === String(p.score.comment || '')) return;
    await persist([r], [{ itemId, email: r.email, comment: text, expectedUpdatedAt: p.score.updatedAt == null ? '' : p.score.updatedAt }]);
  }

  function toggleComment(r) {
    const open = r.commentTr.hidden;
    r.commentTr.hidden = !open;
    r.commentBtn.setAttribute('aria-expanded', String(open));
    if (open) r.ta.focus();
  }

  async function revert(r) {
    setErr(r, '');
    markBusy([r], true);
    const res = await ctx.api('sisRevertScore', { itemId, email: r.email });
    ctx.api.forget?.();
    await reload();
    markBusy([r], false);
    if (res && res.result === 'success') toast(S.reverted(r.name), { type: 'success' });
    else setErr(r, S.saveFailed);
  }

  function onKey(e, r) {
    if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = [...rows.values()];
    const i = list.indexOf(r);
    const next = list[e.key === 'ArrowUp' ? i - 1 : i + 1];
    if (e.key === 'Enter') commitPoints(r);
    if (next) { next.input.focus(); next.input.select(); }
  }

  // ----- fill blanks -----
  async function fillBlanks(it) {
    const targets = pickTargets(rec, itemId, 'blank');
    if (!targets.length) { toast(S.fillNone, { type: 'info' }); return; }
    const grade = fillKind === 'points' ? { kind: 'points', value: fillValue } : { kind: fillKind };
    const v = validateGrade(grade, it);
    if (!v.ok) { toast(v.code === 'too_high' ? S.pointsError.too_high(it.pointsPossible) : (S.pointsError[v.code] || S.pointsError.nan), { type: 'error' }); wrap.querySelector('[data-testid="sis-fill-points"]')?.focus(); return; }
    let reason = '';
    if (needsReason(it, grade, targets)) { reason = await askReason(); if (reason === null) return; }
    const changes = buildChanges(it, grade, targets, { reason });
    const { replies, merged } = await saveScores(ctx, changes);
    const fresh = await fetchClassFresh(ctx, cls);
    if (!alive) return;
    if (fresh && fresh.result === 'success') rec = fresh;
    paint();
    if (!merged.ok) { toast((replies[replies.length - 1] || {}).error === 'forbidden' ? S.forbidden : S.saveFailed, { type: 'error' }); return; }
    const conflicted = new Set(merged.conflicts.map((c) => c.email));
    const done = targets.filter((t) => !conflicted.has(t.email));
    if (!merged.saved) { toast(BULK.nothingChanged, { type: 'info' }); return; }
    const undoChanges = buildUndo(it, grade, done);
    const after = rec;
    toast(S.filled(merged.saved), { type: 'success', timeout: UNDO_MS, action: { label: ASSIGN.undo, onClick: async () => {
      const res = await saveScores(ctx, withExpected(undoChanges, after));
      const f2 = await fetchClassFresh(ctx, cls);
      if (alive && f2 && f2.result === 'success') { rec = f2; paint(); }
      toast(res.merged.ok ? S.undone(done.length) : S.undoFailed, { type: res.merged.ok ? 'success' : 'error' });
    } } });
  }

  ctx.onChange(() => { if (ctx.classId && ctx.classId !== cls && classes.some((c) => c.id === ctx.classId)) { cls = ctx.classId; load(); } });
  await load();
  return () => { alive = false; };
}
