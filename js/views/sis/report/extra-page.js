// One of the class reports (Missing work, Grade distribution, Tutoring vs. grade) on the Reports page: builder card with Print and CSV,
// and the preview that is the page that prints. The class comes from the shell's class bar; "All classes" gives one page per class.
// Data: sisGetClass per class (staff). Nothing is written.
import { h, icon, toast } from '../../../ui.js';
import { REPORT, REPORTS } from './copy.js';
import { buildExtra, extraTable, extraFilename, EC_MODES, ecMinOptions } from './extra.js';
import { formatEc } from '../../../lib/sis/ec.js';
import { reportHtml } from './markup.js';
import { toCsv } from './csv.js';
import { printReport, downloadText } from './output.js';

export async function mountExtra(root, ctx, kind) {
  let alive = true, seq = 0;
  const T = REPORT.page;
  const C = REPORTS[kind];
  const classes = ctx.classes || [];
  let current = null; // { report }
  let ecMode = EC_MODES.includes(ctx.params && ctx.params.ecmode) ? ctx.params.ecmode : 'progress'; // Extra credit: Progress or Final report
  const minChoices = ecMinOptions(ctx.settings && ctx.settings.ec);
  let ecMin = minChoices.includes(Number(ctx.params && ctx.params.ecmin)) ? Number(ctx.params.ecmin) : 0; // Extra credit: EC under this counts as 0

  const scope = h('p', { class: 'cs-meta', dataset: { testid: 'sis-rpt-scope' } });
  const reason = h('p', { class: 'cs-meta sis-rpt__reason', id: 'sis-rpt-reason', dataset: { testid: 'sis-rpt-reason' } });
  const printBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--primary', 'aria-describedby': 'sis-rpt-reason', disabled: true, dataset: { testid: 'sis-rpt-print' }, on: { click: onPrint } }, icon('printer', { size: 16 }), T.print);
  const csvBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', 'aria-describedby': 'sis-rpt-reason', disabled: true, dataset: { testid: 'sis-rpt-csv' }, on: { click: onCsv } }, icon('download', { size: 16 }), T.csv);
  const builder = h('section', { class: 'cs-card sis-rpt__builder', 'aria-labelledby': 'sis-rpt-h' },
    h('h2', { class: 'sis-rpt__title', id: 'sis-rpt-h' }, C.name), h('p', { class: 'cs-meta' }, C.help), scope, kind === 'ec' ? modePicker() : null, kind === 'ec' ? minPicker() : null,
    h('div', { class: 'sis-rpt__actions' }, printBtn, csvBtn), reason);
  const summary = h('p', { class: 'cs-meta sis-rpt__summary', role: 'status', dataset: { testid: 'sis-rpt-summary' } });
  const paper = h('div', { class: 'sis-rpt__paper', tabindex: '0', role: 'region', 'aria-label': T.pagesLabel, dataset: { testid: 'sis-rpt-preview' } });
  const preview = h('section', { class: 'sis-rpt__preview', 'aria-labelledby': 'sis-rpt-ph' }, h('h2', { class: 'sr-only', id: 'sis-rpt-ph' }, T.previewTitle), summary, paper);
  root.replaceChildren(h('div', { class: 'sis-reports', dataset: { testid: 'sis-reports', report: kind } }, builder, preview));

  function modePicker() {
    const name = 'sis-rpt-ecmode';
    return h('fieldset', { class: 'sis-rpt__mode', dataset: { testid: 'sis-rpt-ecmode' } }, h('legend', { class: 'sis-rpt__legend' }, C.modeLegend),
      h('div', { class: 'sis-setup__radios' }, ...EC_MODES.map((m) => {
        const id = `${name}-${m}`;
        const input = h('input', { type: 'radio', name, id, value: m, checked: ecMode === m, dataset: { testid: `sis-rpt-ecmode-${m}` },
          on: { change: () => { ecMode = m; const u = new URL(location.href); u.searchParams.set('ecmode', m); history.replaceState(history.state, '', u); load(); } } });
        return h('label', { class: 'sis-setup__radio', for: id }, input, h('span', {}, C.modes[m]));
      })));
  }

  function minPicker() {
    const id = 'sis-rpt-ecmin';
    const sel = h('select', { class: 'cs-select', id, 'aria-describedby': `${id}-help`, dataset: { testid: 'sis-rpt-ecmin' },
      on: { change: () => { ecMin = Number(sel.value) || 0; const u = new URL(location.href); if (ecMin) u.searchParams.set('ecmin', String(ecMin)); else u.searchParams.delete('ecmin'); history.replaceState(history.state, '', u); load(); } } },
    ...minChoices.map((v) => h('option', { value: String(v), selected: v === ecMin }, v ? formatEc(v) : C.minNone)));
    return h('div', { class: 'sis-rpt__field' }, h('label', { class: 'sis-rpt__label', for: id }, C.minLegend), sel, h('p', { class: 'cs-meta', id: `${id}-help` }, C.minHelp));
  }

  const ids = () => (ctx.classId ? [ctx.classId] : classes.map((c) => c.id));
  const nameOf = () => (ctx.classId ? (classes.find((c) => c.id === ctx.classId) || {}).name || '' : REPORTS.allClasses);

  async function load() {
    const mine = ++seq;
    current = null;
    printBtn.disabled = csvBtn.disabled = true;
    scope.textContent = REPORTS.scope(nameOf());
    reason.textContent = '';
    summary.textContent = '';
    paper.setAttribute('aria-busy', 'true');
    paper.replaceChildren(h('p', { class: 'cs-meta sis-rpt__note' }, T.previewLoading));
    ctx.setHeader({ meta: T.metaFor(nameOf(), ctx.term?.label || '') });
    ctx.setStatus('loading');
    const replies = await Promise.all(ids().map((id) => ctx.api('sisGetClass', { classId: id })));
    if (!alive || mine !== seq) return;
    const bad = replies.find((r) => !r || r.result !== 'success');
    if (bad) {
      paper.setAttribute('aria-busy', 'false');
      paper.replaceChildren(h('div', { class: 'cs-empty sis-empty', role: 'alert' }, h('p', { class: 'sis-empty__title' }, T.previewFailed),
        h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: load } }, T.retry)));
      if (bad && bad.error === 'forbidden') return ctx.setStatus('denied');
      return ctx.setStatus(bad && bad.offline ? 'offline' : 'error', { retry: load });
    }
    const report = buildExtra(kind, replies, { allClasses: !ctx.classId, ecMode, ecMin });
    current = { report };
    paper.innerHTML = reportHtml(report);
    paper.setAttribute('aria-busy', 'false');
    const n = report.sections.length;
    summary.textContent = REPORTS.summary(n);
    printBtn.disabled = csvBtn.disabled = n === 0;
    reason.textContent = n ? REPORTS.printHint : REPORTS.empty.body;
    ctx.setStatus('ready');
  }

  function onPrint() {
    if (!current) return;
    printReport(current.report, { title: extraFilename(current.report).replace(/\.csv$/, '') });
  }
  function onCsv() {
    if (!current) return;
    downloadText(toCsv(extraTable(current.report)), extraFilename(current.report));
    toast(T.csvDone, { type: 'info' });
  }

  ctx.onChange(() => { if (alive) load(); });
  if (!classes.length) { ctx.setStatus('empty', REPORTS.noClasses); return () => { alive = false; }; }
  await load();
  return () => { alive = false; seq++; };
}
