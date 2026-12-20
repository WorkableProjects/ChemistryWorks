// One class report (Missing work, Grade distribution, Assignment completion, Final grade summary, Standings, Tutoring vs. grade, Extra credit)
// or the Student reports (#123) on the Reports page: an options card with Print and CSV, and the preview that is the page that prints.
// Data: sisGetClass per class (staff), read once and kept while the page is open; changing an option re-renders without another request.
// The options live in the URL (&report=<id>&period=…&sort=…), so a reload comes back the same. Nothing is written to the backend.
import { h, icon, toast } from '../../../ui.js';
import { REPORT, REPORTS } from './copy.js';
import { SUITE } from './suite-copy.js';
import { ecMinOptions, extraTable, extraFilename } from './extra.js';
import { formatEc } from '../../../lib/sis/ec.js';
import { reportHtml } from './markup.js';
import { toCsv } from './csv.js';
import { printReport, downloadText } from './output.js';
import { readOptions, toParams, resetFilters, activeFilters, applies, OPTION_KEYS, SORTS, DIRS, SCOPES, STUDENT_PARTS } from './options.js';
import { buildClassReport, buildStudentReport, prepareStudentDataAsync, studentRecords, filterRecord, suiteTable, suiteFilename, withComment, PREVIEW_STUDENTS } from './suite.js';

const BIG = 300; // students: above this, a report is built in slices so typing and clicking stay responsive
const O = SUITE.opt;
const idle = () => new Promise((r) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => r(), { timeout: 60 }) : setTimeout(r, 0)));
const tick = () => new Promise((r) => setTimeout(r, 0));

export async function mountSuite(root, ctx, kind) {
  let alive = true, loadSeq = 0, renderSeq = 0, timer = null;
  const isStudent = kind === 'student';
  const C = isStudent ? SUITE.student : (REPORTS[kind] || SUITE[kind]);
  const classes = ctx.classes || [];
  const ecMins = ecMinOptions(ctx.settings && ctx.settings.ec);
  const cache = new Map(); // classId -> sisGetClass reply
  const memo = new Map(); // classId|from|to|cat -> filtered record (so sort, period and group never recompute grades)
  let categories = []; // [{ id, name }] from the loaded classes
  const PICK_KEY = 'cw:sis-rpt-student';
  const savedPick = () => { try { return sessionStorage.getItem(PICK_KEY) || ''; } catch { return ''; } };
  let opts = readOptions({ ...ctx.params, sstudent: savedPick() }, { classes, ecMins });
  let current = null; // { report, build(): full report for print and CSV }
  let roster = []; // [{ email, name, classes }] of the loaded classes (the student search)

  const filter = (rec, o) => {
    if (!o.from && !o.to && !o.cat) return rec;
    const key = `${rec.class.id}|${o.from}|${o.to}|${o.cat}`;
    if (!memo.has(key)) memo.set(key, filterRecord(rec, o));
    return memo.get(key);
  };
  const bctx = () => ({ classId: ctx.classId, classes, term: ctx.term, categories, minText: opts.min ? formatEc(opts.min) : '', filter });

  // ----- frame -----
  const T = REPORT.page;
  const scope = h('p', { class: 'cs-meta', dataset: { testid: 'sis-rpt-scope' } });
  const reason = h('p', { class: 'cs-meta sis-rpt__reason', id: 'sis-rpt-reason', dataset: { testid: 'sis-rpt-reason' } });
  const printBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--primary', 'aria-describedby': 'sis-rpt-reason', disabled: true, dataset: { testid: 'sis-rpt-print' }, on: { click: onPrint } }, icon('printer', { size: 16 }), T.print);
  const csvBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', 'aria-describedby': 'sis-rpt-reason', disabled: true, dataset: { testid: 'sis-rpt-csv' }, on: { click: onCsv } }, icon('download', { size: 16 }), T.csv);
  const resetBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--ghost', hidden: true, dataset: { testid: 'sis-rpt-reset' }, on: { click: onReset } }, SUITE.opt.reset);
  const optBox = h('div', { class: 'sis-rpt__opts', dataset: { testid: 'sis-rpt-options' } });
  const builder = h('section', { class: 'cs-card sis-rpt__builder', 'aria-labelledby': 'sis-rpt-h' },
    h('h2', { class: 'sis-rpt__title', id: 'sis-rpt-h' }, C.name), h('p', { class: 'cs-meta' }, C.help), scope, optBox,
    h('div', { class: 'sis-rpt__actions' }, printBtn, csvBtn, resetBtn), reason);
  const summary = h('p', { class: 'cs-meta sis-rpt__summary', role: 'status', dataset: { testid: 'sis-rpt-summary' } });
  const paper = h('div', { class: 'sis-rpt__paper', tabindex: '0', role: 'region', 'aria-label': T.pagesLabel, dataset: { testid: 'sis-rpt-preview' } });
  const preview = h('section', { class: 'sis-rpt__preview', 'aria-labelledby': 'sis-rpt-ph' }, h('h2', { class: 'sr-only', id: 'sis-rpt-ph' }, T.previewTitle), summary, paper);
  root.replaceChildren(h('div', { class: 'sis-reports', dataset: { testid: 'sis-reports', report: kind } }, builder, preview));

  // ----- options -----
  const field = (label, control, id, help) => h('div', { class: 'sis-rpt__field' }, h('label', { class: 'sis-rpt__label', for: id }, label), control, help || null);
  const select = (id, testid, choices, value, onChange) => {
    const sel = h('select', { class: 'cs-select', id, dataset: { testid }, on: { change: () => onChange(sel.value) } },
      ...choices.map(([v, l]) => h('option', { value: String(v), selected: String(v) === String(value) }, l)));
    return sel;
  };
  const check = (id, testid, label, value, onChange, help) => {
    const input = h('input', { type: 'checkbox', id, checked: !!value, dataset: { testid }, on: { change: () => onChange(input.checked) } });
    return h('div', { class: 'sis-rpt__field' }, h('label', { class: 'sis-setup__radio sis-rpt__check', for: id }, input, h('span', {}, label)), help ? h('p', { class: 'cs-meta' }, help) : null);
  };
  const periods = [...new Set(classes.map((c) => String(c.period || '')).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const set = (patch) => { opts = { ...opts, ...patch }; commit(); };

  function paintOptions() {
    const A = (k) => applies(kind, k);
    const t = ctx.term || {};
    const parts = [];
    if (isStudent) parts.push(studentScope());
    if (A('parts')) parts.push(partsPicker());
    if (A('period')) parts.push(field(O.period, select('sis-rpt-period', 'sis-rpt-period', [['', O.allPeriods], ...periods.map((p) => [p, REPORT.period(p)])], opts.period, (v) => set({ period: v })), 'sis-rpt-period'));
    if (A('range')) {
      const date = (id, label, key) => field(label, h('input', { class: 'cs-input', type: 'date', id, min: t.start || null, max: t.end || null, value: opts[key], dataset: { testid: id }, on: { change: (e) => set({ [key]: e.target.value }) } }), id);
      parts.push(h('div', { class: 'sis-rpt__pair', role: 'group', 'aria-label': O.range }, date('sis-rpt-from', O.from, 'from'), date('sis-rpt-to', O.to, 'to')));
      if (t.start) parts.push(h('p', { class: 'cs-meta sis-rpt__hint' }, O.rangeHelp(t.start, t.end)));
    }
    if (A('cat')) parts.push(field(O.category, select('sis-rpt-cat', 'sis-rpt-cat', [['', O.allCategories], ...categories.map((c) => [c.id, c.name])], opts.cat, (v) => set({ cat: v })), 'sis-rpt-cat'));
    if (A('excused')) parts.push(check('sis-rpt-excused', 'sis-rpt-excused', O.excused, opts.excused, (v) => set({ excused: v }), O.excusedHelp));
    if (kind === 'ec') parts.push(modePicker());
    if (A('min')) parts.push(minPicker());
    if (A('sort')) {
      const dirs = opts.sort === 'name' ? O.dirsName : O.dirs;
      parts.push(h('div', { class: 'sis-rpt__pair', role: 'group', 'aria-label': O.sort },
        field(O.sort, select('sis-rpt-sort', 'sis-rpt-sort', SORTS.map((s) => [s, O.sorts[s]]), opts.sort, (v) => { set({ sort: v }); relabelDir(); }), 'sis-rpt-sort'),
        field(O.direction, select('sis-rpt-dir', 'sis-rpt-dir', DIRS.map((d) => [d, dirs[d]]), opts.dir, (v) => set({ dir: v })), 'sis-rpt-dir')));
    }
    if (A('group')) parts.push(check('sis-rpt-group', 'sis-rpt-group', O.group, opts.group, (v) => set({ group: v })));
    optBox.replaceChildren(...parts.filter(Boolean));
  }

  /** "A to Z" for a name sort, "Low to high" for the rest: the order select keeps its choice and changes its words. */
  function relabelDir() {
    const sel = optBox.querySelector('#sis-rpt-dir');
    if (!sel) return;
    const words = opts.sort === 'name' ? O.dirsName : O.dirs;
    for (const op of sel.options) op.textContent = words[op.value];
  }

  function modePicker() {
    const name = 'sis-rpt-ecmode';
    return h('fieldset', { class: 'sis-rpt__mode', dataset: { testid: 'sis-rpt-ecmode' } }, h('legend', { class: 'sis-rpt__legend' }, REPORTS.ec.modeLegend),
      h('div', { class: 'sis-setup__radios' }, ...['progress', 'final'].map((m) => {
        const id = `${name}-${m}`;
        const input = h('input', { type: 'radio', name, id, value: m, checked: opts.ecmode === m, dataset: { testid: `sis-rpt-ecmode-${m}` }, on: { change: () => set({ ecmode: m }) } });
        return h('label', { class: 'sis-setup__radio', for: id }, input, h('span', {}, REPORTS.ec.modes[m]));
      })));
  }
  function minPicker() {
    const id = 'sis-rpt-ecmin';
    const sel = h('select', { class: 'cs-select', id, 'aria-describedby': `${id}-help`, dataset: { testid: 'sis-rpt-ecmin' }, on: { change: () => set({ min: Number(sel.value) || 0 }) } },
      ...ecMins.map((v) => h('option', { value: String(v), selected: v === opts.min }, v ? formatEc(v) : REPORTS.ec.minNone)));
    return h('div', { class: 'sis-rpt__field' }, h('label', { class: 'sis-rpt__label', for: id }, REPORTS.ec.minLegend), sel, h('p', { class: 'cs-meta', id: `${id}-help` }, REPORTS.ec.minHelp));
  }

  // ----- student report parts (#132): an Include checklist, all ticked by default -----
  function partsPicker() {
    const S = SUITE.student;
    const on = new Set(opts.sparts);
    const setParts = (ids) => { set({ sparts: STUDENT_PARTS.filter((id) => ids.has(id)) }); paintOptions(); };
    const boxes = STUDENT_PARTS.map((id) => {
      const fid = `sis-rpt-part-${id}`;
      const input = h('input', { type: 'checkbox', id: fid, value: id, checked: on.has(id), dataset: { testid: fid },
        on: { change: () => { const next = new Set(opts.sparts); if (input.checked) next.add(id); else next.delete(id); set({ sparts: STUDENT_PARTS.filter((x) => next.has(x)) }); } } });
      return h('label', { class: 'sis-setup__radio sis-rpt__topic', for: fid }, input, h('span', {}, S.partNames[id]));
    });
    const quick = (testid, label, aria, ids) => h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', 'aria-label': aria, dataset: { testid }, on: { click: () => setParts(new Set(ids)) } }, label);
    return h('fieldset', { class: 'sis-rpt__fieldset sis-rpt__parts', dataset: { testid: 'sis-rpt-parts' } }, h('legend', { class: 'sis-rpt__label' }, S.partsLegend),
      h('div', { class: 'sis-rpt__quick' }, quick('sis-rpt-parts-all', S.partsAll, S.partsAllLabel, STUDENT_PARTS), quick('sis-rpt-parts-none', S.partsNone, S.partsNoneLabel, [])),
      h('div', { class: 'sis-rpt__topics' }, ...boxes));
  }

  // ----- student scope (#123) -----
  const searchStatus = h('p', { class: 'cs-meta sis-rpt__hint', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sis-rpt-student-status' } });
  const matches = h('ul', { class: 'sis-rpt__matches', dataset: { testid: 'sis-rpt-student-matches' } });
  function studentScope() {
    const S = SUITE.student;
    const radios = h('fieldset', { class: 'sis-rpt__mode', dataset: { testid: 'sis-rpt-sscope' } }, h('legend', { class: 'sis-rpt__legend' }, S.scopeLegend),
      h('div', { class: 'sis-setup__radios' }, ...SCOPES.map((s) => {
        const id = `sis-rpt-sscope-${s}`;
        const input = h('input', { type: 'radio', name: 'sis-rpt-sscope', id, value: s, checked: opts.sscope === s, dataset: { testid: id }, on: { change: () => { opts = { ...opts, sscope: s }; commit(true); } } });
        return h('label', { class: 'sis-setup__radio', for: id }, input, h('span', {}, S.scopes[s]));
      })));
    const out = [radios];
    if (opts.sscope === 'one') {
      const q = h('input', { class: 'cs-input', type: 'search', id: 'sis-rpt-student-q', autocomplete: 'off', 'aria-describedby': 'sis-rpt-student-help', dataset: { testid: 'sis-rpt-student-q' }, on: { input: () => { clearTimeout(qTimer); qTimer = setTimeout(() => paintMatches(q.value), 150); } } });
      out.push(field(S.search, q, 'sis-rpt-student-q', h('p', { class: 'cs-meta', id: 'sis-rpt-student-help' }, S.searchHelp)), searchStatus, matches);
      if (opts.sstudent) {
        const who = roster.find((p) => p.email === opts.sstudent);
        out.push(h('p', { class: 'sis-rpt__picked', dataset: { testid: 'sis-rpt-student-picked' } }, who ? S.picked(who.name) : S.unknownStudent,
          ' ', h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', on: { click: () => { set({ sstudent: '' }); paintOptions(); } } }, S.clearPick)));
      }
    } else if (opts.sscope === 'class') {
      out.push(field(S.classLabel, select('sis-rpt-sclass', 'sis-rpt-sclass', classes.map((c) => [c.id, `${c.name} · ${c.period ? REPORT.period(c.period) : REPORT.noPeriod}`]), opts.sclass || defaultClass(), (v) => { opts = { ...opts, sclass: v }; commit(true); }), 'sis-rpt-sclass'));
    } else if (opts.sscope === 'several') {
      out.push(h('fieldset', { class: 'sis-rpt__fieldset', dataset: { testid: 'sis-rpt-sclasses' } }, h('legend', { class: 'sis-rpt__label' }, S.classesLegend),
        h('div', { class: 'sis-rpt__topics' }, ...classes.map((c) => {
          const id = `sis-rpt-sclasses-${c.id}`;
          const input = h('input', { type: 'checkbox', id, value: c.id, checked: opts.sclasses.includes(c.id), dataset: { testid: id },
            on: { change: () => { const next = new Set(opts.sclasses); if (input.checked) next.add(c.id); else next.delete(c.id); opts = { ...opts, sclasses: [...next] }; commit(true); } } });
          return h('label', { class: 'sis-setup__radio sis-rpt__topic', for: id }, input, h('span', {}, `${c.name} · ${c.period ? REPORT.period(c.period) : REPORT.noPeriod}`));
        }))));
    } else out.push(h('p', { class: 'cs-meta' }, S.allClassesHint));
    return h('div', { class: 'sis-rpt__group' }, ...out);
  }
  let qTimer = null;
  const defaultClass = () => (classes.find((c) => c.id === ctx.classId) || classes[0] || {}).id || '';
  function paintMatches(q) {
    const S = SUITE.student, needle = String(q || '').trim().toLowerCase();
    matches.replaceChildren();
    if (!needle) { searchStatus.textContent = ''; return; }
    const hits = roster.filter((p) => p.name.toLowerCase().includes(needle) || p.email.toLowerCase().includes(needle)).slice(0, 8);
    searchStatus.textContent = hits.length ? S.searchCount(hits.length) : S.searchNone;
    for (const p of hits) matches.append(h('li', {}, h('button', { type: 'button', class: 'sis-rpt__match', dataset: { testid: 'sis-rpt-student-match', email: p.email },
      on: { click: () => { matches.replaceChildren(); searchStatus.textContent = ''; set({ sstudent: p.email }); paintOptions(); } } },
    h('span', { class: 'sis-rpt__match-name' }, p.name), h('span', { class: 'cs-meta' }, ` ${p.classes}`))));
  }

  // ----- URL and state -----
  function writeUrl() {
    const u = new URL(location.href);
    for (const k of OPTION_KEYS) u.searchParams.delete(k);
    for (const [k, v] of Object.entries(toParams(opts))) u.searchParams.set(k, v);
    history.replaceState(history.state, '', u);
    try { if (opts.sstudent) sessionStorage.setItem(PICK_KEY, opts.sstudent); else sessionStorage.removeItem(PICK_KEY); } catch { /* storage off */ }
  }
  let pendingLoad = false;
  function commit(reload = false) {
    writeUrl();
    if (reload) pendingLoad = true;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!alive) return; const r = pendingLoad; pendingLoad = false; if (r) load(); else render(); }, 0);
  }
  function onReset() { opts = resetFilters(opts, kind); writeUrl(); paintOptions(); render(); }

  // ----- data -----
  function ids() {
    if (!isStudent) return ctx.classId ? [ctx.classId] : classes.map((c) => c.id);
    if (opts.sscope === 'class') return [opts.sclass || defaultClass()].filter(Boolean);
    if (opts.sscope === 'several') return opts.sclasses;
    return classes.map((c) => c.id);
  }
  async function load(force = false) {
    const mine = ++loadSeq;
    if (force) { cache.clear(); memo.clear(); }
    const want = ids();
    const need = want.filter((id) => !cache.has(id));
    if (need.length) { setBusy(); ctx.setStatus('loading'); }
    const replies = await Promise.all(need.map((id) => ctx.api('sisGetClass', { classId: id })));
    if (!alive || mine !== loadSeq) return;
    const bad = replies.find((r) => !r || r.result !== 'success');
    if (bad) {
      paper.setAttribute('aria-busy', 'false');
      paper.replaceChildren(h('div', { class: 'cs-empty sis-empty', role: 'alert' }, h('p', { class: 'sis-empty__title' }, SUITE.failed),
        h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', dataset: { testid: 'sis-rpt-retry' }, on: { click: () => load(true) } }, SUITE.retry)));
      printBtn.disabled = csvBtn.disabled = true;
      if (bad.error === 'forbidden') return ctx.setStatus('denied');
      return ctx.setStatus(bad.offline ? 'offline' : 'error', { retry: () => load(true) });
    }
    replies.forEach((r, i) => cache.set(need[i], r));
    const seen = new Map();
    for (const rec of cache.values()) for (const c of (rec.settings && rec.settings.categories) || []) if (!seen.has(c.id)) seen.set(c.id, c.name);
    categories = [...seen].map(([id, name]) => ({ id, name }));
    if (opts.cat && !seen.has(opts.cat)) { opts = { ...opts, cat: '' }; writeUrl(); }
    const by = new Map();
    for (const rec of cache.values()) for (const s of rec.students || []) {
      const p = by.get(s.email) || { email: s.email, name: s.name || s.email, names: [] };
      p.names.push(rec.class.name); by.set(s.email, p);
    }
    roster = [...by.values()].map((p) => ({ email: p.email, name: p.name, classes: p.names.join(', ') })).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    paintOptions();
    await render();
    ctx.setStatus('ready');
  }

  const recordsNow = () => ids().map((id) => cache.get(id)).filter(Boolean);
  const nameOf = () => (ctx.classId ? (classes.find((c) => c.id === ctx.classId) || {}).name || '' : REPORTS.allClasses);
  function setBusy() {
    current = null;
    printBtn.disabled = csvBtn.disabled = true;
    paper.setAttribute('aria-busy', 'true');
    paper.replaceChildren(h('p', { class: 'cs-meta sis-rpt__note', role: 'status' }, SUITE.busy));
  }

  async function render() {
    const mine = ++renderSeq;
    const recs = recordsNow();
    const total = recs.reduce((n, r) => n + (r.students || []).length, 0);
    scope.textContent = isStudent ? '' : REPORTS.scope(nameOf());
    ctx.setHeader({ meta: T.metaFor(isStudent ? SUITE.student.name : nameOf(), ctx.term?.label || '') });
    if (total > BIG) { setBusy(); await idle(); if (!alive || mine !== renderSeq) return; }
    let report, build = null;
    if (isStudent) {
      if (opts.sscope === 'one' && !opts.sstudent) { return showHint(SUITE.student.needStudent, mine); }
      if (opts.sscope === 'several' && !opts.sclasses.length) { return showHint(SUITE.student.needClasses, mine); }
      if (!opts.sparts.length) { return showHint(SUITE.student.needParts, mine); }
      const so = { ...opts, sclass: opts.sclass || defaultClass() };
      const data = await prepareStudentDataAsync(studentRecords(recs, so), so, bctx(), total > BIG ? idle : null);
      if (!alive || mine !== renderSeq) return;
      report = buildStudentReport(recs, so, bctx(), { count: PREVIEW_STUDENTS, data });
      build = () => buildStudentReport(recs, so, bctx(), { data });
    } else {
      report = buildClassReport(kind, recs, opts, bctx());
      build = () => report;
    }
    if (!alive || mine !== renderSeq) return;
    current = { report, build };
    paintReport(report);
  }

  function showHint(text, mine) {
    if (mine !== renderSeq) return;
    current = null;
    printBtn.disabled = csvBtn.disabled = true;
    paper.setAttribute('aria-busy', 'false');
    paper.replaceChildren(h('p', { class: 'cs-meta sis-rpt__note', dataset: { testid: 'sis-rpt-hint' } }, text));
    summary.textContent = '';
    reason.textContent = text;
    resetBtn.hidden = true;
  }

  function filtersNow() { return activeFilters(opts, kind, { categories, term: ctx.term, minText: opts.min ? formatEc(opts.min) : '' }); }

  function paintReport(report) {
    const on = filtersNow();
    resetBtn.hidden = !on.length;
    paper.setAttribute('aria-busy', 'false');
    if (report.empty) {
      const E = SUITE.empty;
      paper.replaceChildren(h('div', { class: 'cs-empty sis-empty sis-rpt__empty', role: 'status', dataset: { testid: 'sis-rpt-empty' } },
        h('p', { class: 'sis-empty__title' }, E.title), h('p', { class: 'cs-meta' }, isStudent && opts.sscope === 'one' ? SUITE.student.unknownStudent : on.length ? E.body : E.none),
        on.length ? h('ul', { class: 'sis-rpt__active', dataset: { testid: 'sis-rpt-active' } }, ...on.map((f) => h('li', {}, `${f.label}: ${f.text}`))) : null,
        on.length ? h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', dataset: { testid: 'sis-rpt-reset-empty' }, on: { click: onReset } }, E.reset) : null));
      summary.textContent = '';
      reason.textContent = E.title;
      printBtn.disabled = csvBtn.disabled = true;
      return;
    }
    paper.innerHTML = reportHtml(report);
    let pages = report.sections.length;
    if (isStudent) {
      summary.textContent = SUITE.student.summary(report.total) + (report.total > pages ? `. ${SUITE.student.previewCap(pages, report.total)}` : '');
      reason.textContent = SUITE.student.printHint;
    } else {
      summary.textContent = report.kind === 'standings' ? SUITE.pageStandings(pages) : REPORTS.summary(pages);
      reason.textContent = REPORTS.printHint;
    }
    printBtn.disabled = csvBtn.disabled = false;
  }

  // ----- output -----
  const fullReport = async () => {
    if (!current) return null;
    if (isStudent && current.report.total > PREVIEW_STUDENTS) { toast(SUITE.busy, { type: 'info' }); await idle(); }
    return current.build();
  };
  async function onPrint() {
    const report = await fullReport();
    if (!report || !alive) return;
    printReport(report, { title: titleOf(report) });
  }
  async function onCsv() {
    const report = await fullReport();
    if (!report || !alive) return;
    const rows = report.suite ? suiteTable(report) : withComment(report, extraTable(report));
    downloadText(toCsv(rows), report.suite ? suiteFilename(report, nameOf()) : extraFilename(report));
    toast(SUITE.csvDone, { type: 'info' });
  }
  const titleOf = (report) => (report.suite ? suiteFilename(report, nameOf()) : extraFilename(report)).replace(/\.csv$/, '');

  ctx.onChange(() => { if (alive) { opts = { ...opts }; load(); } });
  if (!classes.length) { ctx.setStatus('empty', REPORTS.noClasses); return () => { alive = false; }; }
  paintOptions();
  await load();
  return () => { alive = false; loadSeq++; renderSeq++; clearTimeout(timer); clearTimeout(qTimer); };
}
