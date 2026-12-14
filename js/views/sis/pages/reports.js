// ChemSIS Reports (docs/v9-sis-ui-plan.md section 8.7): the printable Assignments by topic report.
// Pick Student × topic or Class × topic, a class, a student and topics; the preview is the page that prints. Print and CSV.
// Data: sisTopicReport (staff). The topic list is every ChemistryWorks tag that has rows in this class this semester
// (listTags, then a one-student probe per 10 tags); assignments that carry no topic are counted for the note under the picker.
import { h, icon, toast } from '../../../ui.js';
import { COPY } from '../copy.js';
import { REPORT } from '../report/copy.js';
import { buildReport } from '../report/model.js';
import { reportHtml } from '../report/markup.js';
import { csvTable, toCsv, csvFilename } from '../report/csv.js';
import { printReport, downloadText } from '../report/output.js';

const MAX_TOPICS = 10; // SIS_MAX_TOPICS in apps-script/Sis.gs
const T = REPORT.page;

export async function mount(root, ctx) {
  let alive = true, loadSeq = 0, buildSeq = 0;
  const classes = ctx.classes || [];
  const ui = {
    scope: ctx.params.scope === 'class' ? 'class' : 'student',
    classId: ctx.classId || (classes.find((c) => c.id === ctx.params.class) || classes[0] || {}).id || '',
    student: ctx.params.student || '',
    topics: new Set(String(ctx.params.topics || '').split(',').filter(Boolean)),
    sort: { key: 'name', dir: 'asc' },
  };
  let info = null; // { students, topics: [{ tagId, name, color, description }], untagged: { missing, total } }
  let current = null; // { reply, report }

  // ----- builder -----
  const scopeBtn = (id, label) => h('button', { type: 'button', class: 'seg__btn', 'aria-pressed': String(ui.scope === id), dataset: { testid: `sis-rpt-scope-${id}` },
    on: { click: () => { ui.scope = id; paintScope(); build(); } } }, label);
  const scopeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': T.scope });
  const classSel = h('select', { class: 'cs-select', id: 'sis-rpt-class', dataset: { testid: 'sis-rpt-class' }, on: { change: () => { ui.classId = classSel.value; ui.student = ''; ui.topics.clear(); loadClass(); } } },
    ...classes.map((c) => h('option', { value: c.id }, `${c.name} · ${c.period ? REPORT.period(c.period) : REPORT.noPeriod}`)));
  const studentSel = h('select', { class: 'cs-select', id: 'sis-rpt-student', dataset: { testid: 'sis-rpt-student' }, on: { change: () => { ui.student = studentSel.value; build(); } } });
  const studentField = h('div', { class: 'sis-rpt__field' }, h('label', { class: 'sis-rpt__label', for: 'sis-rpt-student' }, T.studentLabel), studentSel);
  const topicBox = h('div', { class: 'sis-rpt__topics', dataset: { testid: 'sis-rpt-topics' } });
  const topicHint = h('p', { class: 'cs-meta sis-rpt__hint', id: 'sis-rpt-hint', 'aria-live': 'polite' });
  const topicSet = h('fieldset', { class: 'sis-rpt__fieldset' }, h('legend', { class: 'sis-rpt__label' }, T.topicsLegend), topicBox, topicHint);
  const infoLine = h('p', { class: 'cs-meta sis-rpt__info', dataset: { testid: 'sis-rpt-info' } });
  const reason = h('p', { class: 'cs-meta sis-rpt__reason', id: 'sis-rpt-reason', dataset: { testid: 'sis-rpt-reason' } }, T.previewEmpty);
  const printBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--primary', 'aria-describedby': 'sis-rpt-reason', dataset: { testid: 'sis-rpt-print' }, on: { click: onPrint } }, icon('printer', { size: 16 }), T.print);
  const csvBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', 'aria-describedby': 'sis-rpt-reason', dataset: { testid: 'sis-rpt-csv' }, on: { click: onCsv } }, icon('download', { size: 16 }), T.csv);
  const builder = h('section', { class: 'cs-card sis-rpt__builder', 'aria-labelledby': 'sis-rpt-h' },
    h('h2', { class: 'sis-rpt__title', id: 'sis-rpt-h' }, REPORT.name),
    h('p', { class: 'cs-meta' }, T.help),
    h('div', { class: 'sis-rpt__field' }, h('span', { class: 'sis-rpt__label', id: 'sis-rpt-scope-l' }, T.scope), scopeSeg),
    h('div', { class: 'sis-rpt__field' }, h('label', { class: 'sis-rpt__label', for: 'sis-rpt-class' }, T.classLabel), classSel),
    studentField, topicSet, infoLine,
    h('div', { class: 'sis-rpt__actions' }, printBtn, csvBtn), reason);

  // ----- preview -----
  const summaryLine = h('p', { class: 'cs-meta sis-rpt__summary', role: 'status', dataset: { testid: 'sis-rpt-summary' } });
  const paper = h('div', { class: 'sis-rpt__paper', tabindex: '0', role: 'region', 'aria-label': T.pagesLabel, dataset: { testid: 'sis-rpt-preview' }, on: { click: onPaperClick } });
  const preview = h('section', { class: 'sis-rpt__preview', 'aria-labelledby': 'sis-rpt-ph' }, h('h2', { class: 'sr-only', id: 'sis-rpt-ph' }, T.previewTitle), summaryLine, paper);
  const wrap = h('div', { class: 'sis-reports', dataset: { testid: 'sis-reports' } }, builder, preview);
  root.replaceChildren(wrap);

  ctx.setHeader({ meta: T.metaFor(classes.find((c) => c.id === ui.classId)?.name || '', ctx.term?.label || '') });
  ctx.onChange(() => {
    const next = ctx.classId || ui.classId;
    if (next && next !== ui.classId) { ui.classId = next; ui.student = ''; ui.topics.clear(); loadClass(); }
  });

  function fail(r) {
    if (r && r.error === 'forbidden') return ctx.setStatus('denied');
    ctx.setStatus(r && r.offline ? 'offline' : 'error', { retry: loadClass });
  }

  // ----- data -----
  async function loadClass() {
    const mine = ++loadSeq;
    classSel.value = ui.classId;
    ctx.setHeader({ meta: T.metaFor(classes.find((c) => c.id === ui.classId)?.name || '', ctx.term?.label || '') });
    info = null; current = null; buildSeq++;
    paintScope();
    paintTopics('loading');
    paintPreview('empty');
    ctx.setStatus('loading');
    const [rec, tagReply] = await Promise.all([ctx.api('sisGetClass', { classId: ui.classId }), ctx.api('listTags')]);
    if (!alive || mine !== loadSeq) return;
    if (rec.result !== 'success') return fail(rec);
    const students = (rec.students || []).map((s) => ({ email: s.email, name: s.name || s.email })).sort((a, b) => a.name.localeCompare(b.name));
    if (!ui.student || !students.some((s) => s.email === ui.student)) ui.student = students[0]?.email || '';
    mount0(studentSel, students.map((s) => h('option', { value: s.email }, `${s.name} (${s.email})`)));
    studentSel.value = ui.student;
    // The tags to look at: published tags that tests use (a merged tag resolves to its target, so only live ones are probed).
    const ids = tagReply.result === 'success' ? (tagReply.tags || []).filter((t) => !t.mergedInto && (!t.usage || t.usage.tests > 0)).map((t) => t.id) : null;
    let topics = [], tagged = new Set();
    if (ids && ids.length && students.length) {
      const chunks = [];
      for (let i = 0; i < ids.length; i += MAX_TOPICS) chunks.push(ids.slice(i, i + MAX_TOPICS));
      const probes = await Promise.all(chunks.map((c) => ctx.api('sisTopicReport', { classId: ui.classId, tagIds: c, email: students[0].email })));
      if (!alive || mine !== loadSeq) return;
      const bad = probes.find((p) => p.result !== 'success');
      if (bad) return fail(bad);
      for (const p of probes) {
        const rows = (p.students[0] && p.students[0].rows) || [];
        const used = new Set(rows.map((r) => r.tagId));
        rows.forEach((r) => tagged.add(r.itemId));
        topics.push(...(p.topics || []).filter((t) => used.has(t.tagId)));
      }
      topics.sort((a, b) => a.name.localeCompare(b.name));
    }
    info = { students, topics, topicsFailed: !ids, untagged: { missing: Math.max(0, (rec.items || []).length - tagged.size), total: (rec.items || []).length } };
    ui.topics = new Set([...ui.topics].filter((id) => topics.some((t) => t.tagId === id)));
    paintTopics();
    paintInfo();
    ctx.setStatus('ready');
    build();
  }
  const mount0 = (el, kids) => el.replaceChildren(...kids);

  async function build() {
    const mine = ++buildSeq;
    current = null;
    const chosen = (info?.topics || []).filter((t) => ui.topics.has(t.tagId)).map((t) => t.tagId);
    paintButtons();
    if (!info || !chosen.length || (ui.scope === 'student' && !ui.student)) return paintPreview('empty');
    paintPreview('loading');
    const reply = await ctx.api('sisTopicReport', { classId: ui.classId, tagIds: chosen, ...(ui.scope === 'student' ? { email: ui.student } : {}) });
    if (!alive || mine !== buildSeq) return;
    if (reply.result !== 'success') return paintPreview('failed', reply);
    current = { reply, report: buildReport(reply, { scope: ui.scope, categories: ctx.settings?.categories || [], audience: 'staff' }) };
    paintPreview('ready');
    paintButtons();
  }

  // ----- paint -----
  function paintScope() {
    scopeSeg.replaceChildren(scopeBtn('student', T.scopeStudent), scopeBtn('class', T.scopeClass));
    studentField.hidden = ui.scope !== 'student';
  }
  function paintTopics(state) {
    if (state === 'loading') { topicBox.replaceChildren(h('p', { class: 'cs-meta' }, T.topicsLoading)); topicHint.textContent = ''; return; }
    if (info.topicsFailed) { topicBox.replaceChildren(h('p', { class: 'cs-meta', role: 'alert' }, `${T.topicsFailed} ${T.topicsFailedBody}`, ' ', h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', on: { click: loadClass } }, T.retry))); return; }
    if (!info.topics.length) { topicBox.replaceChildren(h('p', { class: 'cs-meta', dataset: { testid: 'sis-rpt-topics-empty' } }, T.topicsEmpty)); topicHint.textContent = ''; return; }
    const full = ui.topics.size >= MAX_TOPICS;
    topicBox.replaceChildren(...info.topics.map((t) => {
      const on = ui.topics.has(t.tagId);
      const box = h('input', { type: 'checkbox', checked: on, disabled: full && !on, dataset: { testid: `sis-rpt-topic-${t.tagId}` },
        on: { change: () => { if (box.checked) ui.topics.add(t.tagId); else ui.topics.delete(t.tagId); paintTopics(); build(); } } });
      return h('label', { class: 'check sis-rpt__topic' }, box, h('span', { class: 'sis-rpt__dot', 'data-color': t.color || 'gray', 'aria-hidden': 'true' }), h('span', {}, t.name));
    }));
    topicHint.textContent = T.topicsHint(ui.topics.size, MAX_TOPICS);
  }
  function paintInfo() {
    const u = info.untagged;
    infoLine.textContent = u.total === 0 ? '' : u.missing > 0 ? T.untagged(u.missing, u.total) : T.allTagged;
  }
  function paintButtons() {
    const ready = !!current;
    printBtn.disabled = csvBtn.disabled = !ready;
    const none = !info || !ui.topics.size;
    reason.textContent = none ? COPY.reportDisabledReason : ready ? (ui.scope === 'class' ? T.classPrintHint : T.printHint) : '';
  }
  function paintPreview(state, reply) {
    if (state === 'ready') {
      const n = current.report.pages.length;
      summaryLine.textContent = T.summary(n, current.report.topics.length);
      paper.innerHTML = reportHtml(current.report, { sortable: ui.scope === 'class', sort: ui.sort });
      paper.setAttribute('aria-busy', 'false');
      return;
    }
    paper.setAttribute('aria-busy', String(state === 'loading'));
    summaryLine.textContent = '';
    if (state === 'loading') paper.replaceChildren(h('p', { class: 'cs-meta sis-rpt__note' }, T.previewLoading));
    else if (state === 'failed') paper.replaceChildren(h('div', { class: 'cs-empty sis-empty', role: 'alert' }, h('p', { class: 'sis-empty__title' }, T.previewFailed),
      h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: build } }, T.retry)));
    else paper.replaceChildren(h('p', { class: 'cs-meta sis-rpt__note', dataset: { testid: 'sis-rpt-placeholder' } }, !info ? T.previewLoading : info.topics.length ? T.previewEmpty : T.topicsEmpty));
  }

  // ----- actions -----
  function onPaperClick(e) {
    const b = e.target.closest('[data-sort]');
    if (!b || !current) return;
    const key = b.getAttribute('data-sort');
    ui.sort = { key, dir: ui.sort.key === key && ui.sort.dir === 'asc' ? 'desc' : 'asc' };
    paintPreview('ready');
    paper.querySelector(`[data-sort="${key}"]`)?.focus();
  }
  function onPrint() {
    if (!current) return;
    printReport(current.report, { title: csvFilename(current.report).replace(/\.csv$/, '') });
  }
  function onCsv() {
    if (!current) return;
    downloadText(toCsv(csvTable(current.report, current.reply)), csvFilename(current.report));
    toast(T.csvDone, { type: 'info' });
  }

  paintScope();
  paintButtons();
  if (!classes.length || !ui.classId) { ctx.setStatus('empty', { title: 'No classes yet.', body: "Add classes in ChemWorks, then they'll show up here." }); return () => { alive = false; }; }
  await loadClass();
  return () => { alive = false; loadSeq++; buildSeq++; };
}
