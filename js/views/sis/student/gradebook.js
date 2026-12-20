// ChemSIS student Gradebook details (docs/old/v9-sis-ui-plan.md 8.9, 10.1, 10.2): the class summary, the items table, the Totals table,
// "Only missing", the missing cost line and the practice-mode what-if. Reads only the student's own released work.
// What-if is memory only: no fetch, no storage. Leaving the page, picking another class or pressing Done drops it.
import { h, icon, openModal, toast } from '../../../ui.js';
import { formatRelative } from '../../../lib/dates.js';
import { formatPercent, letterFor } from '../../../lib/sis/grade.js';
import { bandFamily } from '../../../lib/sis/scale.js';
import { ymd } from '../../../lib/sis/terms.js';
import { shortDay } from '../route.js';
import { COPY } from '../copy.js';
import { totalsTable } from '../parts/totals.js';
import { STUDENT } from './copy.js';
import { sortRows, scoreText } from './model.js';
import { createWhatIf, parseScore } from './whatif.js';
import { gradeEl, scaleView } from './bits.js';
import { buildReport } from '../report/model.js';
import { printReport } from '../report/output.js';

const G = STUDENT.gradebook, W = STUDENT.whatIf;
const STATUS_ICON = { graded: 'check', notGradedYet: 'clock', missing: 'alert', notTurnedIn: 'hourglass', excused: 'minus' };

/** @param {HTMLElement} root @param {object} env { record, models: Map, params, setParams, ctx, go, href } */
export function mountGradebook(root, env) {
  const ids = [...env.models.keys()];
  let classId = ids.includes(env.params.class) ? env.params.class : ids[0];
  let onlyMissing = env.params.missing === '1' || env.params.missing === 1;
  let sortDir = 'desc';
  let model, wi, on = false, liveTimer = 0, disposed = false;
  let rowsByItem = new Map();

  // ---- fixed chrome -------------------------------------------------------------------------------------------------------
  const select = h('select', { class: 'cs-select sis-mygb__class', id: 'sis-gb-class', dataset: { testid: 'sis-gb-class' },
    on: { change: () => { classId = select.value; env.setParams({ class: classId }); load(); } } },
    ...ids.map((id) => h('option', { value: id, selected: id === classId }, env.models.get(id).cls.class.name)));
  const missingBtn = h('button', { type: 'button', class: 'toggle-pill sis-mygb__toggle', 'aria-pressed': String(onlyMissing), dataset: { testid: 'sis-gb-only-missing' },
    on: { click: () => { onlyMissing = !onlyMissing; env.setParams({ missing: onlyMissing ? 1 : null }); paintToggles(); paintRows(); } } },
    h('span', { class: 'toggle-pill__dot', 'aria-hidden': 'true' }), G.onlyMissing);
  const whatBtn = h('button', { type: 'button', class: 'toggle-pill sis-mygb__toggle', 'aria-pressed': 'false', dataset: { testid: 'sis-gb-whatif' },
    on: { click: () => setWhatIf(!on) } }, h('span', { class: 'toggle-pill__dot', 'aria-hidden': 'true' }), G.whatIf);
  const printBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm sis-mygb__print', dataset: { testid: 'sis-gb-print' },
    on: { click: () => { if (!on) window.print(); } } }, icon('printer', { size: 16 }), G.print);
  const printNote = h('span', { class: 'sr-only', id: 'sis-gb-print-note' }, G.printOff);
  // Print by topic: the student copy of the Assignments by topic report (sisMyTopicReport: released rows only, no override reasons, no one else).
  let topicBusy = false;
  const topicBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm sis-mygb__print', dataset: { testid: 'sis-gb-print-topics' },
    on: { click: async () => {
      if (on || topicBusy) return;
      topicBusy = true; topicBtn.setAttribute('aria-busy', 'true');
      const r = await env.call('sisMyTopicReport', { classId });
      topicBusy = false; topicBtn.removeAttribute('aria-busy');
      if (!r || !r.ok) { toast(r && (r.error === 'no_topics' || r.data?.error === 'no_topics') ? G.printTopicsNone : G.printTopicsFailed, { type: 'error' }); return; }
      const cats = (env.models.get(classId)?.cls?.settings?.categories) || [];
      printReport(buildReport(r.data, { scope: 'student', categories: cats, audience: 'student' }), { title: G.printTopics });
    } } }, icon('file-text', { size: 16 }), G.printTopics);

  const band = h('div', { class: 'sis-wi-band', hidden: true, role: 'region', 'aria-label': W.band, dataset: { testid: 'sis-whatif-band' } },
    icon('flask', { size: 18 }), h('p', { class: 'sis-wi-band__text' }, W.band),
    h('div', { class: 'sis-wi-band__actions' },
      h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', dataset: { testid: 'sis-whatif-add' }, on: { click: () => openAdd() } }, icon('plus', { size: 16 }), W.addPractice),
      h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', dataset: { testid: 'sis-whatif-reset' }, on: { click: () => { wi.reset(); paintRows(); paintResult(); } } }, W.reset),
      h('button', { type: 'button', class: 'cs-btn cs-btn--primary cs-btn--sm', dataset: { testid: 'sis-whatif-done' }, on: { click: () => setWhatIf(false, true) } }, W.done)));

  const summaryGrade = h('div', { class: 'sis-mygb__grade', dataset: { testid: 'sis-gb-grade' } });
  const scale = scaleView('lg');
  const updated = h('p', { class: 'cs-meta sis-mygb__updated', dataset: { testid: 'sis-gb-updated' } });
  const live = h('p', { class: 'sr-only', 'aria-live': 'polite', role: 'status', dataset: { testid: 'sis-whatif-live' } });
  const resultLine = h('p', { class: 'sis-mygb__result', dataset: { testid: 'sis-whatif-result' }, hidden: true });
  const summary = h('section', { class: 'cs-card sis-mygb__summary', 'aria-label': 'Class summary', dataset: { testid: 'sis-gb-summary' } },
    summaryGrade, scale.el, resultLine, updated, live);

  const totalsHost = h('aside', { class: 'sis-mygb__totals', 'aria-label': 'Totals', dataset: { testid: 'sis-gb-totals' } });
  const note = h('p', { class: 'cs-meta sis-mygb__note', dataset: { testid: 'sis-gb-note' } });
  const tbody = h('tbody', {});
  const dueBtn = h('button', { type: 'button', class: 'sis-mygb__sort', dataset: { testid: 'sis-gb-sort-due' },
    on: { click: () => { sortDir = sortDir === 'desc' ? 'asc' : 'desc'; paintRows(); } } }, G.cols.due, icon('sort', { size: 14 }));
  const dueTh = h('th', { scope: 'col', 'aria-sort': 'descending' }, dueBtn);
  const table = h('table', { class: 'sis-myitems', dataset: { testid: 'sis-items' } },
    h('caption', { class: 'sr-only' }, ''),
    h('thead', {}, h('tr', {},
      h('th', { scope: 'col' }, G.cols.item), h('th', { scope: 'col', class: 'sis-myitems__num' }, G.cols.score), h('th', { scope: 'col', class: 'sis-myitems__num' }, G.cols.percent),
      h('th', { scope: 'col' }, G.cols.status), dueTh, h('th', { scope: 'col' }, G.cols.comment))),
    tbody);
  const emptyRows = h('p', { class: 'cs-meta sis-mygb__empty', hidden: true, dataset: { testid: 'sis-gb-empty' } });
  const itemsHost = h('section', { class: 'sis-mygb__items', 'aria-label': G.itemsTitle }, note, h('div', { class: 'sis-myitems__wrap', tabindex: '0', role: 'region', 'aria-label': `${G.itemsTitle} table` }, table), emptyRows);

  const page = h('div', { class: 'sis-mygb', dataset: { testid: 'sis-gradebook', whatif: 'false' } },
    h('div', { class: 'sis-mygb__head' },
      h('div', { class: 'sis-mygb__field' }, h('label', { for: 'sis-gb-class', class: 'sis-mygb__label' }, G.classLabel), select),
      h('div', { class: 'sis-mygb__controls' }, missingBtn, whatBtn, printBtn, topicBtn, printNote)),
    band, summary,
    h('div', { class: 'sis-mygb__layout' }, totalsHost, itemsHost));
  root.replaceChildren(page);

  // ---- painting -------------------------------------------------------------------------------------------------------------
  function paintToggles() {
    missingBtn.setAttribute('aria-pressed', String(onlyMissing));
    whatBtn.setAttribute('aria-pressed', String(on));
    printBtn.disabled = on;
    topicBtn.disabled = on;
    printBtn.title = on ? G.printOff : '';
    if (on) printBtn.setAttribute('aria-describedby', 'sis-gb-print-note'); else printBtn.removeAttribute('aria-describedby');
    band.hidden = !on;
    page.dataset.whatif = String(on);
  }

  let cache = null; // the engine result for the current changes; cleared whenever a change is made
  const current = () => cache || (cache = on ? wi.compute() : model.result);

  function deltaText(res) {
    return res.delta && res.delta.text ? res.delta.text : 'no change';
  }
  function resultText(res) {
    const base = model.result;
    if (!res || res.empty) return '';
    if (base.empty) return W.resultFirst(res.display, res.letter);
    return W.result(base.display, base.letter, res.display, res.letter, deltaText(res));
  }

  function paintResult() {
    const res = current();
    const wiRes = on && !res.unchanged ? res : null;
    summaryGrade.replaceChildren(gradeEl(model.result, 'lg'));
    scale.update(model.result, wiRes);
    const text = wiRes ? resultText(res) : '';
    resultLine.hidden = !text;
    resultLine.textContent = text;
    totalsHost.replaceChildren(totalsTable(wiRes ? res : model.result, { changed: wiRes ? wi.changedCategories() : new Set(), testid: 'sis-totals' }));
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { if (!disposed) live.textContent = text; }, 500); // announce after typing pauses
    if (!on) live.textContent = '';
  }

  const catChip = (r) => (r.categorized
    ? h('span', { class: 'cs-tag sis-mychip sis-mychip--category' }, r.categoryName)
    : h('span', { class: 'cs-tag sis-mychip sis-mychip--uncounted', dataset: { testid: 'sis-not-counted' } }, STUDENT.dashboard.notCounted));

  function statusCell(r, key) {
    return h('span', { class: ['sis-mystatus', `sis-mystatus--${key}`], dataset: { testid: 'sis-item-status', status: key } }, icon(STATUS_ICON[key], { size: 16 }), h('span', {}, G.status[key]));
  }

  function bandClass(r, engineRow) {
    if (!r.categorized || !engineRow || !engineRow.counts || engineRow.percent == null) return '';
    return `sis-mysc--${bandFamily(letterFor(engineRow.percent))}`;
  }

  function scoreCell(r, engineRow) {
    const { v, max } = scoreText(r);
    const cell = h('td', { class: ['sis-myitems__num', 'sis-mysc', bandClass(r, engineRow)], dataset: { label: G.cols.score, testid: 'sis-item-score' } });
    if (on && r.categorized && r.status !== 'excused') {
      const base = r.score && r.score.status === 'scored' ? String(r.score.points) : '';
      const err = h('span', { class: 'sis-wi-err', id: `sis-wi-err-${r.item.id}`, hidden: true }, W.invalid);
      const input = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'cs-input sis-wi-input', placeholder: W.inputHint, value: wi.hasScore(r.item.id) ? String(wi.scoreOf(r.item.id)) : base,
        'aria-label': W.inputLabel(r.item.title, max), 'aria-describedby': err.id, disabled: wi.isDropped(r.item.id), dataset: { testid: 'sis-wi-input', itemId: r.item.id },
        on: { input: () => {
          const t = input.value.trim();
          if (t === '' || t === base) { wi.setScore(r.item.id, null); err.hidden = true; input.removeAttribute('aria-invalid'); } else {
            const n = parseScore(t);
            if (n == null) { err.hidden = false; input.setAttribute('aria-invalid', 'true'); return; }
            err.hidden = true; input.removeAttribute('aria-invalid');
            wi.setScore(r.item.id, n);
          }
          afterEdit(r.item.id);
        } } });
      cell.append(h('span', { class: 'sis-wi-cell' }, input, h('span', { class: 'sis-myitems__max' }, ` / ${max}`)), err, h('span', { class: 'sis-wi-was', dataset: { testid: 'sis-wi-was' } }));
    } else {
      cell.append(h('span', { class: 'sis-myitems__v' }, v), h('span', { class: 'sis-myitems__max' }, ` / ${max}`));
    }
    return cell;
  }

  // The engine row has points and possible; the shared formatter truncates (never rounds).
  function rowPercent(engineRow, r) {
    if (!engineRow || !r.categorized || !engineRow.counts || !(engineRow.possible > 0)) return '—';
    return formatPercent(engineRow.points / engineRow.possible * 100);
  }

  function wasText(r) {
    if (r.score && r.score.status === 'scored') return W.was(String(r.score.points));
    return r.status === 'missing' ? W.wasMissing : W.wasNotTurnedIn;
  }

  function buildRow(r) {
    const id = r.item.id;
    const res = current();
    const er = res.items.find((x) => x.id === id) || r.row;
    const dropped = on && wi.isDropped(id);
    const edited = on && wi.hasScore(id);
    const key = r.status;
    const cost = !on && r.cost ? h('p', { class: 'sis-myitems__cost', dataset: { testid: 'sis-missing-cost' } }, r.cost.text) : null;
    const tr = h('tr', { class: ['sis-myitems__row', dropped && 'sis-myitems__row--out'], dataset: { testid: 'sis-item-row', itemId: id, status: key, counted: r.categorized ? 'true' : 'false' } });
    const title = h('th', { scope: 'row', class: 'sis-myitems__title', dataset: { label: G.cols.item } },
      h('span', { class: 'sis-myitems__name' }, r.item.title), h('span', { class: 'sis-myitems__chips' }, catChip(r), dropped ? h('span', { class: 'cs-tag sis-mychip sis-mychip--whatif' }, icon('flask', { size: 12 }), W.leftOut) : null), cost);
    const sc = scoreCell(r, er);
    const pct = h('td', { class: 'sis-myitems__num', dataset: { label: G.cols.percent, testid: 'sis-item-percent' } }, rowPercent(er, r));
    const statusTd = h('td', { dataset: { label: G.cols.status } }, statusCell(r, key));
    const due = ymd(r.item.dueAt);
    const dueTd = h('td', { class: 'sis-myitems__due', dataset: { label: G.cols.due } }, due ? shortDay(due) : G.noDue);
    const comment = h('td', { class: 'sis-myitems__comment', dataset: { label: G.cols.comment } }, r.score && r.score.comment ? r.score.comment : G.noComment);
    if (on && r.categorized && r.status !== 'excused') {
      statusTd.append(h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm sis-wi-leave', 'aria-pressed': String(dropped), dataset: { testid: 'sis-wi-leave' },
        'aria-label': `${dropped ? W.putBack : W.leaveOut}: ${r.item.title}`,
        on: { click: () => { wi.toggleDrop(id); paintRows(); paintResult(); } } }, icon('minus', { size: 14 }), dropped ? W.putBack : W.leaveOut));
    }
    tr.append(title, sc, pct, statusTd, dueTd, comment);
    if (edited) markEdited(tr, r);
    return tr;
  }

  function markEdited(tr, r) {
    const was = tr.querySelector('[data-testid="sis-wi-was"]');
    if (was) was.replaceChildren(h('span', { class: 'cs-tag sis-mychip sis-mychip--whatif', dataset: { testid: 'sis-wi-chip' } }, icon('flask', { size: 12 }), W.chip), h('span', { class: 'sis-wi-was__text' }, wasText(r)));
  }

  function buildPracticeRow(p) {
    const res = current();
    const er = res.items.find((x) => x.id === p.id);
    const cat = model.catName.get(p.categoryId) || '';
    const pct = er && er.counts && er.possible > 0 ? formatPercent(er.points / er.possible * 100) : '—';
    const tr = h('tr', { class: 'sis-myitems__row sis-myitems__row--practice', dataset: { testid: 'sis-practice-row', itemId: p.id } },
      h('th', { scope: 'row', class: 'sis-myitems__title', dataset: { label: G.cols.item } }, h('span', { class: 'sis-myitems__name' }, icon('flask', { size: 14 }), ' ', W.practice),
        h('span', { class: 'sis-myitems__chips' }, h('span', { class: 'cs-tag sis-mychip sis-mychip--category' }, cat), h('span', { class: 'cs-tag sis-mychip sis-mychip--whatif' }, icon('flask', { size: 12 }), W.chip))),
      h('td', { class: 'sis-myitems__num sis-mysc', dataset: { label: G.cols.score } }, h('span', { class: 'sis-myitems__v' }, String(p.points)), h('span', { class: 'sis-myitems__max' }, ` / ${p.pointsPossible}`)),
      h('td', { class: 'sis-myitems__num', dataset: { label: G.cols.percent } }, pct),
      h('td', { dataset: { label: G.cols.status } }, h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', dataset: { testid: 'sis-practice-remove' }, 'aria-label': `${W.remove} ${W.practice}`,
        on: { click: () => { wi.removePractice(p.id); paintRows(); paintResult(); } } }, icon('trash', { size: 14 }), W.remove)),
      h('td', { dataset: { label: G.cols.due } }, '—'), h('td', { dataset: { label: G.cols.comment } }, '—'));
    return tr;
  }

  function paintRows() {
    cache = null;
    let rows = sortRows(model.rows, sortDir);
    if (onlyMissing) rows = rows.filter((r) => r.status === 'missing');
    dueTh.setAttribute('aria-sort', sortDir === 'desc' ? 'descending' : 'ascending');
    dueBtn.setAttribute('aria-label', G.sortDue(sortDir));
    table.querySelector('caption').textContent = G.itemsCaption(model.cls.class.name);
    const trs = rows.map(buildRow);
    rowsByItem = new Map(trs.map((tr) => [tr.dataset.itemId, tr]));
    const practice = on && !onlyMissing ? wi.practice().map(buildPracticeRow) : [];
    tbody.replaceChildren(...trs, ...practice);
    const none = rows.length === 0;
    table.hidden = none;
    emptyRows.hidden = !none;
    emptyRows.textContent = onlyMissing ? G.nothingMissing : G.noItems;
    note.textContent = model.notCounted > 0 ? G.unCounted(model.notCounted) : '';
    note.hidden = model.notCounted === 0;
  }

  /** One score changed: repaint just that row's marks, the percent cell, the summary and the Totals. The input keeps focus. */
  function afterEdit(itemId) {
    cache = null;
    const tr = rowsByItem.get(itemId);
    const r = model.rows.find((x) => x.item.id === itemId);
    if (tr && r) {
      const res = current();
      const er = res.items.find((x) => x.id === itemId);
      tr.querySelector('[data-testid="sis-item-percent"]').textContent = rowPercent(er, r);
      const cell = tr.querySelector('[data-testid="sis-item-score"]');
      cell.className = ['sis-myitems__num', 'sis-mysc', bandClass(r, er)].filter(Boolean).join(' ');
      const was = tr.querySelector('[data-testid="sis-wi-was"]');
      if (wi.hasScore(itemId)) markEdited(tr, r); else if (was) was.replaceChildren();
    }
    paintResult();
  }

  // ---- what-if ----------------------------------------------------------------------------------------------------------------
  function setWhatIf(next, focusToggle = false) {
    on = next;
    if (!on) wi.reset();
    paintToggles();
    paintRows();
    paintResult();
    if (focusToggle) whatBtn.focus();
  }

  function openAdd() {
    const cats = [...model.catName.entries()];
    const err = h('p', { class: 'sis-wi-err', role: 'alert', hidden: true, dataset: { testid: 'sis-wi-add-error' } });
    const cat = h('select', { class: 'cs-select', id: 'sis-wi-cat', dataset: { testid: 'sis-wi-add-category' } }, h('option', { value: '' }, '—'), ...cats.map(([id, name]) => h('option', { value: id }, name)));
    const possible = h('input', { class: 'cs-input', id: 'sis-wi-possible', type: 'text', inputmode: 'decimal', autocomplete: 'off', dataset: { testid: 'sis-wi-add-possible' } });
    const score = h('input', { class: 'cs-input', id: 'sis-wi-score', type: 'text', inputmode: 'decimal', autocomplete: 'off', dataset: { testid: 'sis-wi-add-score' } });
    const field = (label, id, control) => h('div', { class: 'sis-wi-field' }, h('label', { for: id }, label), control);
    const body = h('div', { class: 'sis-wi-form' }, field(W.dialog.category, 'sis-wi-cat', cat), field(W.dialog.possible, 'sis-wi-possible', possible), field(W.dialog.score, 'sis-wi-score', score), err);
    const fail = (t) => { err.textContent = t; err.hidden = false; };
    openModal({ title: W.dialog.title, body, testid: 'sis-wi-add-dialog', actions: [
      { label: W.dialog.cancel, variant: 'ghost', testid: 'sis-wi-add-cancel' },
      { label: W.dialog.add, variant: 'primary', testid: 'sis-wi-add-confirm', onClick: (close) => {
        const pp = parseScore(possible.value), pts = parseScore(score.value);
        if (!cat.value) return fail(W.dialog.needCategory);
        if (pp == null || pp <= 0) return fail(W.dialog.needPossible);
        if (pts == null) return fail(W.dialog.needScore);
        wi.addPractice({ categoryId: cat.value, pointsPossible: pp, points: pts, title: W.practice });
        close();
        paintRows();
        paintResult();
      } },
    ] });
  }

  // ---- load a class -------------------------------------------------------------------------------------------------------------
  function load() {
    model = env.models.get(classId);
    wi = createWhatIf(model.input);
    on = false;
    updated.textContent = model.update ? COPY.staleGrade(formatRelative(model.update.at), `${model.update.title} scored`) : '';
    updated.hidden = !model.update;
    paintToggles();
    paintRows();
    paintResult();
  }
  load();

  return () => { disposed = true; clearTimeout(liveTimer); };
}
