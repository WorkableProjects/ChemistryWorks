// ChemSIS inspector, score mode (docs/old/v9-sis-ui-plan.md 7.5): the right panel (a bottom sheet on phones) for one score. Score, status
// code, comment, an override reason for ChemWorks items, revert to the ChemWorks score, what it does to the grade, conflicts, and the
// history of changes. Everything is built with h() (text nodes), so nothing typed by a person is parsed as HTML.
import { h, icon, openModal } from '../../../ui.js';
import { fmtWhen } from '../../../lib/cs-time.js';
import { formatPoints, formatPercent } from '../../../lib/sis/grade.js';
import { GB } from './copy.js';
import { gradeStudent, percentRat } from './model.js';
import { parseEntry, changeFor, needsReason, applyToRow, MAX_COMMENT, MAX_REASON } from './edit-model.js';

const I = GB.insp;
const short = (by) => (by === I.you ? by : String(by || '').split('@')[0] || '—');
const when = (t) => { try { return fmtWhen(t); } catch { return ''; } };

let uid = 0;

/**
 * createInspector({ store, editor, say, sayError, readOnly, onClose, onSaved })
 * -> { el, open(key, opts?), close(), isOpen(), key(), refresh() }
 * key = "email|itemId" (the grid's data-key). opts = { draft?: { points }, needReason?: boolean, focus?: boolean }.
 */
export function createInspector({ store, editor, say, sayError, readOnly, onClose }) {
  const id = `sis-insp-${++uid}`;
  const el = h('aside', { class: 'sis-inspector', id, role: 'region', 'aria-label': I.label, hidden: true, dataset: { testid: 'sis-inspector' } });
  let cur = null; // { key, email, itemId, draft, needReason, showAll }
  let nodes = null;

  const split = (key) => { const i = key.indexOf('|'); return { email: key.slice(0, i), itemId: key.slice(i + 1) }; };

  function context() {
    if (!cur) return null;
    const m = store.model();
    const row = m.rows.find((r) => r.email === cur.email);
    const col = m.cols.find((c) => c.id === cur.itemId);
    const item = store.item(cur.itemId);
    if (!row || !col || !item) return null;
    return { m, row, col, item, score: store.rowFor(cur.itemId, cur.email), st: m.cell(cur.email, cur.itemId) };
  }

  function initialDraft(c, opts) {
    const code = c.score && c.score.code === 'excused' ? 'excused' : c.score && c.score.code === 'missing' ? 'missing'
      : c.st.kind === 'scored' || c.st.kind === 'notreleased' ? 'scored' : c.st.kind === 'missing' && c.score && c.score.code === 'missing' ? 'missing' : 'blank';
    const points = c.st && (c.st.kind === 'scored' || c.st.kind === 'notreleased') ? c.st.pointsText : '';
    const d = { code, points, comment: (c.score && c.score.comment) || '', reason: (c.score && c.score.isOverride && c.score.reason) || '' };
    if (opts && opts.draft && opts.draft.points != null) { d.code = 'scored'; d.points = String(opts.draft.points); d.reason = ''; }
    return d;
  }

  // ---------- draft -> change ----------
  function parsedDraft() {
    const d = cur.draft;
    if (d.code !== 'scored') return { ok: true, kind: d.code === 'blank' ? 'clear' : d.code };
    const p = parseEntry(d.points);
    if (p.ok && p.kind === 'clear') return { ok: false, code: 'nan' };
    return p;
  }
  function draftChange(c) {
    const p = parsedDraft();
    if (!p.ok) return { error: p.code };
    const ch = changeFor(c.item.id, cur.email, p.kind, p.points);
    if (p.kind === 'excused') { /* code only */ }
    const comment = cur.draft.comment.trim() === ((c.score && c.score.comment) || '') ? undefined : cur.draft.comment.slice(0, MAX_COMMENT);
    if (comment !== undefined) ch.comment = comment;
    const need = needsReason(c.item, ch, c.score);
    if (need) ch.reason = cur.draft.reason.trim().slice(0, MAX_REASON);
    return { change: ch, need };
  }
  const sameAsNow = (c, ch) => {
    const row = c.score;
    const now = applyToRow(c.item, row, ch, store.record.generatedAt);
    return !!row ? (String(now.points) === String(row.points) && now.code === row.code && now.comment === row.comment && now.isOverride === row.isOverride && now.status === row.status)
      : (now.points == null && !now.code && !now.comment);
  };

  // ---------- live feedback ----------
  function moveText(c, ch) {
    const catId = c.col.categoryId;
    if (!catId) return '';
    try {
      const rec = store.effectiveRecord();
      const before = gradeStudent(rec, cur.email, (id) => store.rowFor(id, cur.email)).g.categories.find((x) => x.id === catId);
      const row = applyToRow(c.item, c.score, ch, store.record.generatedAt);
      const after = gradeStudent(rec, cur.email, (id) => (id === cur.itemId ? row : store.rowFor(id, cur.email))).g.categories.find((x) => x.id === catId);
      if (!after || !after.active) return '';
      if (!before || before.display === after.display) return I.stays(c.col.categoryName, after.display);
      return I.moves(c.col.categoryName, before.display, after.display);
    } catch { return ''; }
  }

  function countsView(c) {
    const st = c.st;
    let why = '';
    if (!c.col.categoryId) why = I.whyNot.category;
    else if (st.kind === 'notreleased') why = I.whyNot.unreleased;
    else if (st.kind === 'excused') why = I.whyNot.excused;
    else if (st.kind === 'pending') why = I.whyNot.pending;
    else if (st.kind === 'notturnedin') why = I.whyNot.notYet;
    const yes = !why;
    const p = parsedDraft();
    let move = '';
    if (yes || (c.col.categoryId && p.ok)) {
      const ch = p.ok ? changeFor(c.item.id, cur.email, p.kind, p.points) : null;
      if (ch && !sameAsNow(c, ch)) move = moveText(c, ch);
    }
    return h('div', { class: 'sis-insp__counts' },
      h('p', { class: 'sis-insp__line', dataset: { testid: 'sis-insp-counts' } }, h('strong', {}, yes ? I.yes : I.no), why ? ` ${why}` : ''),
      move ? h('p', { class: 'sis-insp__line sis-insp__muted', dataset: { testid: 'sis-insp-move' } }, move) : null);
  }

  function historyView(key, c) {
    const audit = (store.record.audit || []).filter((r) => r.target === key.split('|').reverse().join('|'));
    const rows = [
      ...editor.history(key).map((r) => ({ time: r.time, by: r.by, text: I.historyRow(r.old, r.new), reason: r.reason })),
      ...audit.map((r) => ({ time: r.time, by: r.by, text: I.historyRow(r.old || '—', r.new || '—'), reason: r.reason })),
    ].sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
    const shown = cur.showAll ? rows : rows.slice(0, 5);
    const list = rows.length
      ? h('ul', { class: 'sis-insp__history', dataset: { testid: 'sis-insp-history' } }, shown.map((r) => h('li', {},
        h('span', { class: 'cs-time' }, when(r.time)), ' ', h('span', { class: 'sis-insp__who' }, short(r.by)), ' ', h('span', { class: 'sis-insp__chg tnum' }, r.text),
        r.reason ? h('span', { class: 'sis-insp__why' }, r.reason) : null)))
      : h('p', { class: 'sis-insp__muted', dataset: { testid: 'sis-insp-history' } }, I.historyEmpty);
    const more = rows.length > 5 ? h('button', { type: 'button', class: 'btn btn--ghost btn--sm', on: { click: () => { cur.showAll = !cur.showAll; renderInfo(); } } }, cur.showAll ? I.seeLess : I.seeAll) : null;
    return h('div', {}, list, more);
  }

  function sourceView(c) {
    const linked = c.item.source === 'cw';
    const row = c.score;
    const parts = [h('p', { class: 'sis-insp__line' }, icon(linked ? 'link' : 'pen', { size: 14 }), ' ', linked ? I.fromCw : I.byHand)];
    if (linked) {
      const cw = row && row.cwPoints != null ? I.cwScore(formatPoints(row.cwPoints), c.col.possibleText) : I.cwNone;
      parts.push(h('p', { class: 'sis-insp__line sis-insp__muted tnum', dataset: { testid: 'sis-insp-cw' } }, cw));
      if (row && row.isOverride) {
        parts.push(h('p', { class: 'sis-insp__line' }, icon('pen', { size: 14 }), ' ', I.override, row.reason ? h('span', { class: 'sis-insp__why' }, row.reason) : null));
        if (!readOnly()) parts.push(h('button', { type: 'button', class: 'btn btn--secondary btn--sm', dataset: { testid: 'sis-insp-revert' }, on: { click: () => confirmRevert(c) } }, icon('rotate-ccw', { size: 14 }), ' ', I.revert));
      }
    }
    return h('div', {}, parts);
  }

  function confirmRevert(c) {
    const row = c.score;
    openModal({
      title: I.revertTitle, testid: 'sis-revert-modal',
      body: h('p', {}, I.revertBody(formatPoints(row.points), row.cwPoints != null ? formatPoints(row.cwPoints) : '—')),
      actions: [
        { label: I.revertKeep, variant: 'ghost' },
        { label: I.revertConfirm, variant: 'primary', testid: 'sis-revert-confirm', onClick: async (close) => {
          close();
          const r = await editor.revert(cur.itemId, cur.email);
          if (r.ok) { say(I.reverted); if (cur) { cur.draft = initialDraft(context(), null); build(); } } else sayError(I.failReason(r.error));
        } },
      ],
    });
  }

  function conflictView(key) {
    const cf = editor.conflict(key);
    if (!cf) return null;
    const t = cf.theirs || {};
    const val = t.code === 'excused' ? GB.excused : t.code === 'missing' ? GB.missing : t.points != null && t.points !== '' ? formatPoints(t.points) : '—';
    return h('section', { class: 'sis-insp__sec sis-insp__conflict', dataset: { testid: 'sis-insp-conflict' } },
      h('h3', {}, I.conflictHead),
      h('p', { class: 'sis-insp__line', role: 'alert' }, I.conflict(short(t.updatedBy), t.updatedAt ? when(t.updatedAt) : '', val)),
      h('div', { class: 'sis-insp__row' },
        h('button', { type: 'button', class: 'btn btn--primary btn--sm', dataset: { testid: 'sis-insp-keep-mine' }, on: { click: () => { editor.resolve(cur.key, 'mine'); close(); } } }, I.keepMine),
        h('button', { type: 'button', class: 'btn btn--secondary btn--sm', dataset: { testid: 'sis-insp-use-theirs' }, on: { click: () => { editor.resolve(cur.key, 'theirs'); close(); } } }, I.useTheirs)));
  }

  function failedView(key) {
    if (editor.flag(key) !== 'failed') return null;
    return h('section', { class: 'sis-insp__sec sis-insp__failed', dataset: { testid: 'sis-insp-failed' } },
      h('p', { class: 'sis-insp__line', role: 'alert' }, icon('alert', { size: 14 }), ' ', `${I.failed} ${I.failReason(editor.failReason(key))}`),
      h('button', { type: 'button', class: 'btn btn--secondary btn--sm', on: { click: () => editor.retry() } }, I.retry));
  }

  // ---------- form ----------
  function build() {
    const c = context();
    if (!c) { close(); return; }
    const d = cur.draft;
    const ro = readOnly();
    const sid = `${id}-score`, rid = `${id}-reason`, cid = `${id}-comment`, kid = `${id}-code`;
    const scoreInput = h('input', { type: 'text', id: sid, class: 'sis-insp__input tnum', inputmode: 'decimal', autocomplete: 'off', value: d.points, disabled: ro, 'aria-describedby': `${id}-live`, dataset: { testid: 'sis-insp-score' },
      on: { input: (e) => { d.points = e.target.value; if (d.points.trim() !== '' && d.code !== 'scored') { d.code = 'scored'; code.value = 'scored'; } live(); } } });
    const code = h('select', { id: kid, class: 'sis-insp__select', disabled: ro, dataset: { testid: 'sis-insp-code' }, on: { change: (e) => { d.code = e.target.value; if (d.code !== 'scored') { d.points = ''; scoreInput.value = ''; } live(); } } },
      I.codes.map(([v, label]) => h('option', { value: v, selected: v === d.code }, label)));
    const pct = h('output', { class: 'sis-insp__pct tnum', dataset: { testid: 'sis-insp-pct' }, 'aria-label': I.percentLabel });
    const liveMsg = h('p', { id: `${id}-live`, class: 'sis-insp__line sis-insp__muted', role: 'status', dataset: { testid: 'sis-insp-live' } });
    const err = h('p', { class: 'sis-insp__err', role: 'alert', dataset: { testid: 'sis-insp-err' } });
    const reason = h('textarea', { id: rid, class: 'sis-insp__text', rows: 2, maxlength: String(MAX_REASON), 'aria-required': 'true', disabled: ro, value: d.reason, dataset: { testid: 'sis-insp-reason' },
      on: { input: (e) => { d.reason = e.target.value; reason.removeAttribute('aria-invalid'); err.textContent = ''; } } });
    const reasonBox = h('div', { class: 'sis-insp__field', hidden: true, dataset: { testid: 'sis-insp-reason-box' } },
      h('label', { for: rid }, I.reasonLabel), reason, h('p', { class: 'sis-insp__muted sis-insp__help' }, I.reasonHelp));
    const counter = h('span', { class: 'sis-insp__count tnum', hidden: true });
    const comment = h('textarea', { id: cid, class: 'sis-insp__text', rows: 3, maxlength: String(MAX_COMMENT), disabled: ro, value: d.comment, dataset: { testid: 'sis-insp-comment' },
      on: { input: (e) => { d.comment = e.target.value; counter.hidden = d.comment.length < 450; counter.textContent = I.commentCount(d.comment.length, MAX_COMMENT); } } });

    const info = h('div', { class: 'sis-insp__info' });
    const title = h('div', { class: 'sis-insp__titles' }, h('h2', { class: 'sis-insp__title', id: `${id}-t` }, c.row.name), h('p', { class: 'sis-insp__sub' }, c.col.title));
    const closeBtn = h('button', { type: 'button', class: 'btn btn--ghost btn--sm sis-insp__close', 'aria-label': I.close, dataset: { testid: 'sis-insp-close' }, on: { click: () => close() } }, icon('x', { size: 18 }));
    const save = h('button', { type: 'button', class: 'btn btn--primary', disabled: ro, dataset: { testid: 'sis-insp-save' }, on: { click: () => save_() } }, I.save);
    const closeFoot = h('button', { type: 'button', class: 'btn btn--ghost', on: { click: () => close() } }, I.close);

    el.replaceChildren(
      h('header', { class: 'sis-insp__head' }, title, closeBtn),
      h('div', { class: 'sis-insp__body' },
        h('div', { class: 'sis-insp__top', dataset: { testid: 'sis-insp-top' } }),
        h('section', { class: 'sis-insp__sec' }, h('h3', {}, I.scoreHead),
          h('div', { class: 'sis-insp__field' }, h('label', { for: sid }, I.scoreLabel),
            h('div', { class: 'sis-insp__row' }, scoreInput, h('span', { class: 'sis-insp__of tnum' }, I.of(c.col.possibleText)), pct)),
          liveMsg, err, reasonBox,
          h('div', { class: 'sis-insp__field' }, h('label', { for: kid }, I.codeLabel), code),
          h('div', { class: 'sis-insp__field' }, h('label', { for: cid }, I.commentLabel), comment, counter)),
        h('section', { class: 'sis-insp__sec' }, h('h3', {}, I.sourceHead), h('div', { dataset: { testid: 'sis-insp-source' } })),
        h('section', { class: 'sis-insp__sec' }, h('h3', {}, I.countsHead), h('div', { dataset: { testid: 'sis-insp-countsbox' } })),
        h('section', { class: 'sis-insp__sec' }, h('h3', {}, I.historyHead), h('div', { dataset: { testid: 'sis-insp-historybox' } })),
        info),
      h('footer', { class: 'sis-insp__foot' }, closeFoot, save));
    el.setAttribute('aria-labelledby', `${id}-t`);
    nodes = { scoreInput, code, pct, liveMsg, err, reason, reasonBox, comment, counter, top: el.querySelector('[data-testid="sis-insp-top"]'),
      source: el.querySelector('[data-testid="sis-insp-source"]'), counts: el.querySelector('[data-testid="sis-insp-countsbox"]'), history: el.querySelector('[data-testid="sis-insp-historybox"]') };
    counter.hidden = d.comment.length < 450; counter.textContent = I.commentCount(d.comment.length, MAX_COMMENT);
    if (ro) nodes.top.append(h('p', { class: 'sis-insp__line sis-insp__muted' }, I.readOnly));
    renderInfo();
    live();
  }

  /** Update what depends on the draft: percent, extra-credit note, whether a reason is needed, the grade move. */
  function live() {
    const c = context();
    if (!c || !nodes) return;
    const p = parsedDraft();
    nodes.err.textContent = '';
    nodes.scoreInput.removeAttribute('aria-invalid');
    let pctText = '', extra = '';
    if (cur.draft.code === 'scored' && p.ok && p.kind === 'points') {
      const r = percentRat(p.points, c.col.possible);
      pctText = r ? formatPercent(r) : '';
      if (c.col.possible > 0 && p.points > c.col.possible) extra = I.extra(formatPoints(p.points), c.col.possibleText, pctText);
    }
    nodes.pct.textContent = pctText;
    nodes.liveMsg.textContent = extra;
    const ch = p.ok ? changeFor(c.item.id, cur.email, p.kind, p.points) : null;
    const need = !!ch && cur.draft.code === 'scored' && needsReason(c.item, ch, c.score) && !readOnly();
    nodes.reasonBox.hidden = !need;
    nodes.counts.replaceChildren(countsView(c));
  }

  function renderInfo() {
    const c = context();
    if (!c || !nodes) return;
    nodes.top.replaceChildren(...[conflictView(cur.key), failedView(cur.key)].filter(Boolean), ...(readOnly() ? [h('p', { class: 'sis-insp__line sis-insp__muted' }, I.readOnly)] : []));
    nodes.source.replaceChildren(sourceView(c));
    nodes.history.replaceChildren(historyView(cur.key, c));
    nodes.counts.replaceChildren(countsView(c));
  }

  function save_() {
    const c = context();
    if (!c || readOnly()) return;
    const r = draftChange(c);
    if (r.error) {
      nodes.scoreInput.setAttribute('aria-invalid', 'true');
      nodes.err.textContent = r.error === 'negative' ? GB.edit.negative : r.error === 'decimals' ? GB.edit.decimals : r.error === 'too_big' ? GB.edit.tooBig : GB.edit.invalid;
      nodes.scoreInput.focus();
      return;
    }
    if (r.need && !r.change.reason) {
      nodes.reasonBox.hidden = false;
      nodes.reason.setAttribute('aria-invalid', 'true');
      nodes.err.textContent = I.reasonRequired;
      nodes.reason.focus();
      return;
    }
    if (sameAsNow(c, r.change) && r.change.comment === undefined) { close(); return; }
    const v = r.change.code === 'excused' ? GB.excused : r.change.code === 'missing' ? GB.missing : r.change.points != null ? formatPoints(r.change.points) : GB.edit.blank;
    editor.edit([r.change], { label: GB.edit.label(c.row.name, c.col.title, v) });
    close();
  }

  // ---------- open / close ----------
  function open(key, opts = {}) {
    const { email, itemId } = split(key);
    cur = { key, email, itemId, needReason: !!opts.needReason, showAll: false, draft: null };
    const c = context();
    if (!c) { cur = null; return; }
    cur.draft = initialDraft(c, opts);
    build();
    el.hidden = false;
    el.dataset.open = 'true';
    if (opts.focus !== false) {
      const target = cur.needReason && !nodes.reasonBox.hidden ? nodes.reason : editor.conflict(key) ? el.querySelector('[data-testid="sis-insp-keep-mine"]') : readOnly() ? el.querySelector('[data-testid="sis-insp-close"]') : nodes.scoreInput;
      target.focus();
      if (target === nodes.scoreInput) target.select();
    }
    if (cur.needReason) say(GB.edit.reasonNeeded);
  }

  function close({ restore = true } = {}) {
    if (!cur) return;
    const key = cur.key, inside = el.contains(document.activeElement);
    cur = null; nodes = null;
    el.hidden = true;
    delete el.dataset.open;
    el.replaceChildren();
    onClose(key, inside && restore);
  }

  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Enter' && e.target.matches && e.target.matches('input')) { e.preventDefault(); save_(); }
  });

  return {
    el,
    open, close,
    isOpen: () => !!cur,
    key: () => (cur ? cur.key : ''),
    /** After the record changed (poll, save, conflict): redraw what is read-only, leave the typed fields alone. */
    refresh() { if (!cur) return; if (!context()) { close({ restore: false }); return; } renderInfo(); },
  };
}
