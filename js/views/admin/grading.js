// Admin "Grading" tab: review every submission from the Google Sheet, grade open-ended answers,
// override auto-graded points, and export final scores for a gradebook (Aeries, Google Classroom).
import { h, mount, icon, richText, renderMath, toast, openModal, formatDurationLong } from '../../ui.js';
import { CONFIG } from '../../config.js';
import { load, save as saveLocal } from '../../lib/storage.js';
import { adminKey, hasAdminAuth } from '../../lib/admin-session.js';
import { saveGrade, releaseAll, allowRetake, batchCall } from '../../lib/api.js';
import { resultsResource, patchResultRow } from './data.js';
import { TYPE_LABELS, MANUAL_TYPES } from '../../lib/schema.js';
import { loadTest } from '../../lib/tests.js';
import { groupQuestions } from '../../lib/sections.js';
import { cleanComments, MAX_COMMENT_CHARS } from '../../lib/comments.js';
import { commentBody, commentBankPicker } from '../comment-view.js';
import { withQuestionImage } from '../question-image.js';
import { renderGradeByQuestion, answerDiagram, multipartReview } from './grade-by-question.js';
import { skeleton, emptyState, downloadFile, fmtDate, round2, debounce, gradeBadge } from './common.js';
import { normalizeRow, filterRows, sortRows, toGradebookCsv, toClassroomCsv, formatPercent, applyGrades, validatePoints, isOverride, planBulk, summarizeBulk, BULK, STATUS, FILTER_RELEASED } from './stats.js';
import { regradeRow } from '../../lib/regrade.js';
import { adminCall } from '../../lib/api.js';
import { openAccommodationEditor } from './accommodations.js';
import { studentHref } from './hub/data.js';
import { unverifiedMark } from './identity-mark.js';
import { adminTagOptions, adminTagStats, hasTag } from '../../lib/tag-stats.js';
import { sheetTagsResource } from '../../lib/tags.js';
import { tagSummary } from '../tag-summary.js';
import { renderItemAnalysis } from './item-analysis.js';
import { typeUI, preloadQuestionTypes } from '../qtypes/registry.js';
import { sketchImage } from '../widgets/sketch-canvas.js';
import { readAnnotation, annotationEntries } from '../../lib/sketch-strokes.js';
import { registerLeaveGuard } from '../../lib/app-nav.js';

// Module state: remembered while switching tabs in the session.
const BATCH = 50;
const G = { testCode: 'all', status: STATUS.NEEDS_GRADING, query: '', error: '', selectedId: null, mode: 'student', selected: new Set(), perQuestion: false, openFirst: false, tag: '', analysis: '' };

/** Dashboard "Grade next": filter to what needs grading (optionally one test) and open the oldest submission once rows load. */
export function setGradingFocus({ code = 'all', openFirst = true } = {}) {
  G.testCode = code || 'all';
  G.status = STATUS.NEEDS_GRADING;
  G.query = '';
  G.mode = 'student';
  G.selectedId = null;
  G.analysis = '';
  G.openFirst = !!openFirst;
}

// Test definitions (for sections + answer diagrams), cached per code. A failed lookup is cached as null.
const testCache = new Map();
async function ensureTest(code) {
  if (!code || testCache.has(code)) return;
  try {
    const { test } = await loadTest(code, { config: CONFIG, includeDrafts: true });
    await preloadQuestionTypes(test.questions); // drawing viewers and other type views used while grading
    testCache.set(code, test);
  } catch { testCache.set(code, null); }
}
// Manual (teacher-graded) answer: use the flag from the grader; old rows fall back to the type.
const isManual = (res) => (typeof res.manual === 'boolean' ? res.manual : MANUAL_TYPES.includes(res.type));

const statusPill = (status) => h('span', {
  class: ['pill', status === STATUS.NEEDS_GRADING ? 'pill--warning' : status === STATUS.GRADED ? 'pill--success' : status === STATUS.EXTRA ? 'pill--danger' : 'pill--primary'],
  dataset: { testid: 'grade-status' },
}, status);

export function renderGrading(root, ctx, { goSettings, openInBuilder }) {
  let alive = true;
  const cleanups = [];
  const gasUrl = CONFIG.GAS_WEB_APP_URL;

  if (!gasUrl || !hasAdminAuth()) {
    mount(root, h('div', { class: 'card' },
      emptyState('pen', 'Connect your Google Sheet to grade', 'Grading reads every student submission from the Google Sheet. Set the Apps Script URL and your admin key first.', 'grading-unconfigured'),
      h('p', { class: 'adm-center' }, h('button', { class: 'btn btn--primary', type: 'button', on: { click: goSettings } }, icon('key', { size: 16 }), 'Open Settings'))));
    return () => { alive = false; };
  }

  let rows = [];
  const content = h('div', { class: 'stack' });
  mount(root, h('div', { class: 'stack adm-grading', dataset: { testid: 'grading' } }, content));

  // Submissions live in the store: one full load, then only rows changed since the last load.
  const resultsRes = resultsResource();
  const syncRows = () => { const d = resultsRes.peek(); rows = d ? d.rows.map(normalizeRow) : []; };
  let busy = false;
  const unsub = resultsRes.subscribe(() => {
    if (!alive) return;
    syncRows();
    if (!busy && !G.selectedId && !G.analysis && G.mode === 'student' && resultsRes.peek()) drawList();
  });
  cleanups.push(unsub);
  cleanups.push(registerLeaveGuard(() => (G.selectedId && typeof G.isDirty === 'function' && G.isDirty() ? 'You have an unsaved grade.' : '')));
  // Tag names come from the tags resource; the list redraws when they arrive.
  const tagsRes = sheetTagsResource(gasUrl);
  cleanups.push(tagsRes.subscribe(() => { if (alive && !busy && !G.selectedId && !G.analysis && resultsRes.peek()) { if (G.mode === 'student') drawList(); else draw(); } }));
  tagsRes.get().catch(() => { /* local tag names still show */ });

  async function loadRows(force = false) {
    if (resultsRes.peek() === undefined) mount(content, skeleton(5));
    try {
      await resultsRes.get({ force: force || undefined });
      G.error = '';
    } catch (e) {
      G.error = e.message || 'Request failed';
      toast(`Could not load submissions: ${G.error}`, { type: 'error', timeout: 5000 });
    }
    if (!alive) return;
    syncRows();
    if (G.openFirst) {
      G.openFirst = false;
      const first = visibleRows()[0];
      if (first) G.selectedId = first.submission_id;
    }
    draw();
  }

  let gbqCleanup = null;
  const stopGbq = () => { try { gbqCleanup?.(); } catch (e) { console.error(e); } gbqCleanup = null; };
  // Split view: J/K and number keys live on the document while one submission is open.
  let keysOff = null;
  const stopKeys = () => { try { keysOff?.(); } catch (e) { console.error(e); } keysOff = null; };

  // "By student | By question" switch shown above both list views.
  const modeToggle = () => h('div', { class: 'adm-seg', role: 'tablist', 'aria-label': 'Grade by', dataset: { testid: 'grading-mode' } },
    [['student', 'By student'], ['question', 'By question']].map(([m, label]) => h('button', {
      class: 'adm-seg__btn', type: 'button', role: 'tab', 'aria-selected': String(G.mode === m), dataset: { testid: `grading-mode-${m}` },
      on: { click: () => { if (G.mode !== m) { G.mode = m; draw(); } } },
    }, label)));

  function drawByQuestion() {
    gbqCleanup = renderGradeByQuestion(content, {
      gasUrl, adminKey, getRows: () => rows, modeToggle: modeToggle(), onRefresh: () => loadRows(true),
      getTest: async (code) => { await ensureTest(code); return testCache.get(code) || null; },
      onSaved: (id, patch) => { patchResultRow(id, patch); syncRows(); },
    });
  }

  function draw() {
    if (!alive) return;
    stopGbq();
    stopKeys();
    const selected = G.selectedId && rows.find((r) => r.submission_id === G.selectedId);
    if (G.analysis && !selected) { drawAnalysis(); return; }
    if (selected) {
      if (testCache.has(selected.test_code)) drawGrader(selected);
      else ensureTest(selected.test_code).then(() => { if (alive && G.selectedId === selected.submission_id) drawGrader(selected); });
    } else { G.selectedId = null; if (G.mode === 'question') drawByQuestion(); else drawList(); }
  }

  // Item analysis report for one test (js/views/admin/item-analysis.js); reuses the cleanup slot of the by-question view.
  function drawAnalysis() {
    const code = G.analysis;
    mount(content, skeleton(3));
    loadTest(code, { config: ctx.config || CONFIG, includeDrafts: true }).then(({ test }) => {
      if (!alive || G.analysis !== code) return;
      testCache.set(code, test);
      gbqCleanup = renderItemAnalysis(content, {
        test, rows: rows.filter((r) => r.test_code === code), gasUrl,
        onBack: () => { G.analysis = ''; draw(); },
        onEditQuestion: (questionId) => { if (openInBuilder) openInBuilder(test, { questionId }); else toast('Open the test in the builder to fix the key.', { type: 'info' }); },
        onChanged: () => loadRows(true),
      });
    }).catch((e) => { if (alive && G.analysis === code) { mount(content, h('div', { class: 'card' }, emptyState('alert', 'Could not load the test', e.message || 'Request failed', 'grading-error'))); } });
  }

  /* ---------------------------------------------------------------- list */
  function visibleRows() {
    // Oldest first, so students are graded in submission order.
    const list = filterRows(rows, { testCode: G.testCode, status: G.status, query: G.query });
    const tagged = G.tag ? list.filter((r) => hasTag({ responses: r.auto_responses, grades: r.grades }, testCache.get(r.test_code), G.tag)) : list;
    return sortRows(tagged, 'timestamp', 'asc');
  }

  function drawList() {
    const codes = [...new Set(rows.map((r) => r.test_code).filter(Boolean))].sort();
    if (G.testCode !== 'all' && !codes.includes(G.testCode)) G.testCode = 'all';
    const byTest = filterRows(rows, { testCode: G.testCode });
    const missingTests = codes.filter((c) => !testCache.has(c));
    if (missingTests.length) Promise.all(missingTests.map(ensureTest)).then(() => { if (alive && !G.selectedId && G.mode === 'student') drawList(); });
    const tagOptions = adminTagOptions(byTest.map((r) => testCache.get(r.test_code)).filter(Boolean).filter((t, i, a) => a.indexOf(t) === i));
    if (G.tag && !tagOptions.some((o) => o.id === G.tag) && !missingTests.length) G.tag = '';
    const count = (s) => byTest.filter((r) => r.status === s).length;

    const testSel = h('select', { class: 'select adm-select-sm', 'aria-label': 'Filter by test', dataset: { testid: 'grading-test-filter' },
      on: { change: () => { G.testCode = testSel.value; drawList(); } } },
    h('option', { value: 'all' }, 'All tests'), codes.map((c) => h('option', { value: c }, c)));
    testSel.value = G.testCode;
    const statusSel = h('select', { class: 'select adm-select-sm', 'aria-label': 'Filter by status', dataset: { testid: 'grading-status-filter' },
      on: { change: () => { G.status = statusSel.value; drawList(); } } },
    h('option', { value: STATUS.NEEDS_GRADING }, `Needs grading (${count(STATUS.NEEDS_GRADING)})`),
    h('option', { value: STATUS.GRADED }, `Graded (${count(STATUS.GRADED)})`),
    h('option', { value: STATUS.AUTO }, `Auto-graded (${count(STATUS.AUTO)})`),
    h('option', { value: FILTER_RELEASED }, `Released (${byTest.filter((r) => r.released_at && r.status !== STATUS.EXTRA).length})`),
    h('option', { value: STATUS.EXTRA }, `Extra attempts (${count(STATUS.EXTRA)})`),
    h('option', { value: 'all' }, `All (${byTest.filter((r) => r.status !== STATUS.EXTRA).length})`));
    statusSel.value = G.status;
    const tagSel = tagOptions.length ? h('select', { class: 'select adm-select-sm', 'aria-label': 'Filter by tag', dataset: { testid: 'grading-tag-filter' },
      on: { change: () => { G.tag = tagSel.value; drawList(); } } },
    h('option', { value: '' }, 'All tags'), tagOptions.map((o) => h('option', { value: o.id }, o.name))) : null;
    if (tagSel) tagSel.value = G.tag;
    const tagHost = h('div', { dataset: { testid: 'grading-tag-stats-host' } });
    const search = h('input', { class: 'input adm-search', type: 'search', placeholder: 'Search name or email', 'aria-label': 'Search submissions', value: G.query, dataset: { testid: 'grading-search' } });
    const tableHost = h('div', { class: 'adm-tablewrap', tabindex: '0', role: 'region', 'aria-label': 'Submissions', dataset: { testid: 'grading-table' } });
    const refreshBtn = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'grading-refresh' }, on: { click: () => loadRows(true) } }, icon('refresh', { size: 16 }), 'Refresh');
    // Release every graded / auto-graded submission of the selected test.
    // Re-run auto-grading on every submission of this test with the current answer key (overrides kept).
    const regradeBtn = G.testCode === 'all' ? null : h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'regrade' }, on: { click: () => {
      openModal({ title: `Regrade ${G.testCode}?`, testid: 'regrade-modal',
        body: 'Every submission of this test is auto-graded again with the current answer key. Teacher-graded questions and your point overrides are kept.',
        actions: [{ label: 'Cancel', variant: 'ghost' }, { label: 'Regrade', variant: 'primary', testid: 'confirm-regrade', onClick: async (close) => {
          close();
          let test;
          try { test = (await loadTest(G.testCode, { config: ctx.config, includeDrafts: true })).test; } catch (e) { toast(e.message, { type: 'error' }); return; }
          const updates = rows.filter((r) => r.test_code === G.testCode).map((r) => ({ r, res: regradeRow(test, r) })).filter((x) => x.res && x.res.changed)
            .map(({ r, res }) => ({ submissionId: r.submission_id, responses: res.responses, scoreAchieved: res.scoreAchieved, scoreTotal: res.scoreTotal, percentage: res.percentage }));
          if (!updates.length) { toast('Nothing changed: every score already matches the current key.', { type: 'info' }); return; }
          const res = await adminCall('applyRegrade', { testCode: G.testCode, updates }, { gasUrl });
          toast(res.ok ? `Regraded ${res.data.regraded} submission(s)` : `Could not regrade: ${res.error}`, { type: res.ok ? 'success' : 'error', timeout: 5000 });
          if (res.ok) loadRows(true);
        } }] });
    } } }, icon('refresh', { size: 16 }), 'Regrade');
    const analysisBtn = G.testCode === 'all' ? null : h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'item-analysis' }, on: { click: () => { G.analysis = G.testCode; draw(); } } }, icon('chart', { size: 16 }), 'Item analysis');
    const releaseAllBtn = G.testCode === 'all' ? null : h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'release-all' }, on: { click: () => {
      const code = G.testCode;
      const ready = byTest.filter((r) => (r.status === STATUS.GRADED || r.status === STATUS.AUTO) && !r.released_at).length;
      openModal({
        title: `Release all graded submissions for ${code}?`,
        testid: 'release-all-modal',
        body: ready
          ? `${ready} graded submission${ready === 1 ? '' : 's'} will be released. Students then see their score, answers and your comments by opening the test link. Submissions that still need grading are not released.`
          : 'There are no graded, unreleased submissions for this test right now. Release anyway to catch any new ones?',
        actions: [
          { label: 'Cancel', variant: 'ghost', onClick: (close) => close() },
          { label: 'Release all', variant: 'primary', testid: 'confirm-release-all', onClick: async (close) => {
            const res = await releaseAll({ gasUrl, adminKey: adminKey(), testCode: code });
            close();
            if (!res.ok) { toast(`Could not release: ${res.error}`, { type: 'error', timeout: 5000 }); return; }
            toast(`Released ${res.released} submission${res.released === 1 ? '' : 's'}`, { type: 'success' });
            loadRows(true);
          } },
        ],
      });
    } } }, icon('check', { size: 16 }), 'Release all graded');
    const perQuestionBox = h('input', { type: 'checkbox', checked: !!G.perQuestion, dataset: { testid: 'export-per-question' }, on: { change: () => { G.perQuestion = perQuestionBox.checked; } } });
    const exportBtn = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'export-grades' }, on: { click: () => {
      const list = visibleRows();
      if (!list.length) return toast('Nothing to export', { type: 'warning' });
      downloadFile(`chemistryworks-grades${G.testCode !== 'all' ? `-${G.testCode}` : ''}.csv`, toGradebookCsv(list, { perQuestion: !!G.perQuestion }), 'text/csv');
      const pending = list.filter((r) => r.status === STATUS.NEEDS_GRADING).length;
      toast(pending ? `Exported ${list.length} rows (${pending} still need grading)` : `Exported ${list.length} rows`, { type: pending ? 'warning' : 'success' });
    } } }, icon('download', { size: 16 }), 'Export grades');

    const classroomCsvBtn = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'export-classroom-csv' }, on: { click: () => {
      const list = visibleRows();
      if (!list.length) return toast('Nothing to export', { type: 'warning' });
      downloadFile(`classroom-grades${G.testCode !== 'all' ? `-${G.testCode}` : ''}.csv`, toClassroomCsv(list), 'text/csv');
      toast(`Exported ${list.length} rows for Google Classroom`, { type: 'success' });
    } } }, icon('download', { size: 16 }), 'Classroom CSV');

    // Bulk tools: checkboxes + a bar that loops the single-row actions with progress. Selection only ever counts visible rows.
    const bulkHost = h('div', { class: 'adm-bulk-host', dataset: { testid: 'bulk-host' } });
    const selectedRows = () => visibleRows().filter((r) => G.selected.has(r.submission_id));

    function drawBulk() {
      const sel = selectedRows();
      if (!sel.length) { mount(bulkHost); return; }
      const btn = (action, label, testid, iconName) => h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid }, on: { click: () => confirmBulk(action, label) } }, icon(iconName, { size: 14 }), label);
      mount(bulkHost, h('div', { class: 'adm-bulk', role: 'region', 'aria-label': 'Bulk actions', dataset: { testid: 'bulk-bar' } },
        h('strong', { dataset: { testid: 'bulk-count' } }, `${sel.length} selected`),
        btn(BULK.RELEASE, 'Release', 'bulk-release', 'check'),
        btn(BULK.UNRELEASE, 'Un-release', 'bulk-unrelease', 'x'),
        btn(BULK.RETAKE, 'Allow retake', 'bulk-retake', 'refresh'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn btn--subtle btn--sm', type: 'button', dataset: { testid: 'bulk-clear' }, on: { click: () => { G.selected.clear(); drawTable(); } } }, 'Clear')));
    }

    function confirmBulk(action, label) {
      const { eligible, skipped } = planBulk(selectedRows(), action);
      const note = {
        [BULK.RELEASE]: 'Students then see their score, answers and your comments. Submissions that still need grading, and ones already released, are skipped.',
        [BULK.UNRELEASE]: 'Students lose access to their review. Their grades are kept as they are.',
        [BULK.RETAKE]: 'Each student can submit once more. Rows that already have a retake allowed are skipped.',
      }[action];
      openModal({
        title: `${label} ${eligible.length} submission${eligible.length === 1 ? '' : 's'}?`, testid: 'bulk-modal',
        body: h('div', {}, h('p', {}, note), skipped.length ? h('p', { class: 'faint' }, `${skipped.length} selected row${skipped.length === 1 ? ' does' : 's do'} not apply and will be skipped.`) : null),
        actions: [
          { label: 'Cancel', variant: 'ghost', autofocus: true },
          { label: label, variant: 'primary', testid: 'bulk-confirm', onClick: (close) => { close(); if (eligible.length) runBulk(action, eligible, skipped.length); else toast('Nothing to do for this selection.', { type: 'info' }); } },
        ],
      });
    }

    async function runBulk(action, targets, skippedCount) {
      const bar = h('div', { class: 'adm-bulk', role: 'status', dataset: { testid: 'bulk-progress' } },
        h('progress', { max: String(targets.length), value: '0', 'aria-label': 'Bulk progress' }), h('span', {}, `0 / ${targets.length}`));
      mount(bulkHost, bar);
      let done = 0;
      let failed = 0;
      busy = true;
      const now = new Date().toISOString();
      // One batch request per 50 rows instead of one request per row.
      for (let i = 0; i < targets.length; i += BATCH) {
        const chunk = targets.slice(i, i + BATCH);
        const requests = chunk.map((r) => (action === BULK.RETAKE
          ? { action: 'allowRetake', submissionId: r.submission_id, allow: true }
          : { action: 'saveGrade', submissionId: r.submission_id, grades: r.grades || {}, note: r.teacher_note || '', release: action === BULK.RELEASE }));
        let results = [];
        try {
          const res = await batchCall({ gasUrl, adminKey: adminKey(), requests });
          results = res.ok && Array.isArray(res.data.results) ? res.data.results : [];
        } catch { results = []; }
        if (!alive) return;
        chunk.forEach((r, k) => {
          const out = results[k];
          if (!out || out.result !== 'success') { failed++; return; }
          done++;
          if (out.row) { patchResultRow(r.submission_id, out.row); return; }
          if (action === BULK.RETAKE) { patchResultRow(r.submission_id, { retake_allowed_at: out.retake_allowed_at || now }); return; }
          const gr = out.grade || {};
          patchResultRow(r.submission_id, (old) => ({ ...old, status: STATUS.GRADED, grades: gr.grades || r.grades || {}, final_score: gr.final_score ?? old.final_score ?? null, final_percentage: gr.final_percentage ?? old.final_percentage ?? null,
            graded_at: gr.graded_at || now, released_at: gr.released_at !== undefined ? gr.released_at : (action === BULK.RELEASE ? now : '') }));
        });
        bar.firstChild.value = String(Math.min(i + BATCH, targets.length));
        bar.lastChild.textContent = `${Math.min(i + BATCH, targets.length)} / ${targets.length}`;
      }
      busy = false;
      syncRows();
      G.selected.clear();
      toast(summarizeBulk(action, { done, skipped: skippedCount, failed }), { type: failed ? 'warning' : 'success', timeout: 6000 });
      drawList();
    }

    function drawTable() {
      const list = visibleRows();
      const visibleIds = new Set(list.map((r) => r.submission_id));
      for (const id of [...G.selected]) if (!visibleIds.has(id)) G.selected.delete(id);
      const allBox = h('input', { type: 'checkbox', 'aria-label': 'Select all visible submissions', checked: list.length > 0 && list.every((r) => G.selected.has(r.submission_id)), disabled: !list.length, dataset: { testid: 'bulk-select-all' },
        on: { change: () => { if (allBox.checked) list.forEach((r) => G.selected.add(r.submission_id)); else G.selected.clear(); drawTable(); } } });
      const body = list.map((r) => {
        const open = () => { G.selectedId = r.submission_id; draw(); };
        const pick = h('input', { type: 'checkbox', 'aria-label': `Select ${r.student_name || r.student_email}`, checked: G.selected.has(r.submission_id), dataset: { testid: 'bulk-select' },
          on: { change: () => { if (pick.checked) G.selected.add(r.submission_id); else G.selected.delete(r.submission_id); allBox.checked = list.every((x) => G.selected.has(x.submission_id)); drawBulk(); } } });
        const stop = (e) => e.stopPropagation();
        return h('tr', { class: 'adm-row', tabindex: '0', 'aria-label': `Grade ${r.student_name || r.student_email}`, dataset: { testid: 'grading-row' },
          on: { click: open, keydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } } } },
        h('td', { class: 'adm-td-check', on: { click: stop, keydown: stop } }, pick),
        h('td', {}, r.student_email ? h('a', { class: 'hub-link', href: studentHref(r.student_email), dataset: { testid: 'grading-student-link' }, on: { click: stop } }, r.student_name || r.student_email) : (r.student_name || '—')),
        h('td', { class: 'adm-td-email' }, r.student_email || '—', unverifiedMark(r)),
        h('td', {}, h('span', { class: 'adm-item__code adm-item__code--sm' }, r.test_code)),
        h('td', { class: 'adm-td-nowrap' }, fmtDate(r.timestamp)),
        h('td', { class: 'adm-td-nowrap' }, r.status === STATUS.NEEDS_GRADING ? h('span', { class: 'faint' }, 'Pending') : [`${round2(r.score_achieved)} / ${round2(r.score_total)} `, gradeBadge(r.percentage, formatPercent(r.percentage))]),
        h('td', {}, statusPill(r.status), r.late ? h('span', { class: 'pill pill--warning', dataset: { testid: 'grading-late' } }, 'Late') : null,
          r.assignmentId && r.dueAt ? h('div', { class: 'faint', dataset: { testid: 'grading-due' } }, `Due ${fmtDate(r.dueAt)}`) : null),
        h('td', { dataset: { testid: 'grading-released' } }, r.released_at ? 'Yes' : '—',
          r.retake_allowed_at ? h('span', { class: 'pill pill--primary adm-retake-pill', dataset: { testid: 'retake-allowed' } }, 'Retake allowed') : null));
      });
      mount(tableHost, h('table', { class: 'adm-table adm-table--results' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col', class: 'adm-td-check' }, allBox), ['Student', 'Email', 'Test', 'Submitted', 'Score', 'Status', 'Released'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, body.length ? body : h('tr', {}, h('td', { colspan: 8, class: 'muted adm-center' },
          G.status === STATUS.NEEDS_GRADING ? 'Nothing left to grade.' : 'No matching submissions.')))));
      drawBulk();
      const stats = adminTagStats(list, (r) => testCache.get(r.test_code));
      mount(tagHost, tagSummary(stats, { title: 'By tag', testid: 'grading-tag-stats', tag: 'h4', hint: 'Average points per tag across the submissions shown, graded answers only.' }));
    }
    const onSearch = debounce(() => { G.query = search.value; drawTable(); }, 120);
    cleanups.push(() => onSearch.cancel());
    search.addEventListener('input', onSearch);

    mount(content,
      h('div', { class: 'adm-toolbar adm-toolbar--wrap' },
        modeToggle(),
        h('label', { class: 'adm-inline' }, h('span', { class: 'field__label' }, 'Test'), testSel),
        h('label', { class: 'adm-inline' }, h('span', { class: 'field__label' }, 'Status'), statusSel),
        tagSel ? h('label', { class: 'adm-inline' }, h('span', { class: 'field__label' }, 'Tag'), tagSel) : null,
        h('span', { class: 'spacer' }), analysisBtn, releaseAllBtn, regradeBtn, refreshBtn),
      G.error
        ? h('div', { class: 'card' }, emptyState('alert', 'Could not load submissions', G.error, 'grading-error'))
        : h('section', { class: 'card adm-card-results', 'aria-label': 'Submissions to grade' },
          h('div', { class: 'adm-toolbar adm-toolbar--wrap' }, h('h3', { class: 'adm-h3' }, 'Submissions'), h('span', { class: 'spacer' }), search,
            h('label', { class: 'adm-inline adm-inline--sm', title: 'Add one points column per question to the CSV' }, perQuestionBox, h('span', {}, 'Per-question columns')), exportBtn, classroomCsvBtn),
          bulkHost,
          tagHost,
          tableHost,
          h('p', { class: 'field__hint' }, 'Export grades downloads a CSV of final scores (name, email, score, percent) to copy into Aeries or Google Classroom. Classroom CSV is laid out for Classroom\'s Import grades.')));
    drawTable();
  }

  /* ---------------------------------------------------------------- grader */
  function drawGrader(row) {
    const responses = row.auto_responses || [];
    const saved = row.grades || {};
    const test = testCache.get(row.test_code) || null;
    const qById = new Map((test?.questions || []).map((q) => [q.id, q]));
    const inputs = new Map();   // questionId -> { input, res, possible, errorEl, overrideEl }
    // Multi-part questions graded part by part: questionId -> [{ key, input, max }]. Part points are saved as extra
    // grade keys "<questionId>::<partId>" (the backend scores only the question totals, which the parts add up to).
    const partInputs = new Map();
    const comments = new Map(); // questionId -> textarea
    const annotations = new Map(); // questionId -> the teacher's red marks on a drawing (text), kept in the comments as "<qid>::ink<n>"
    for (const res of responses) annotations.set(res.questionId, readAnnotation(row.comments, res.questionId));
    let currentQid = null;      // last question the teacher touched (number keys set its points)
    const totalEl = h('strong', { dataset: { testid: 'grade-total' } });
    const warnEl = h('span', { class: 'field-error', role: 'alert' });
    const savedEl = h('span', { class: 'grd2-saved', hidden: true, role: 'status', dataset: { testid: 'grade-saved' } }, icon('check', { size: 16 }), 'Saved');

    const check = (qid) => {
      const { input, possible } = inputs.get(qid);
      return validatePoints(input.value, possible);
    };
    const currentGrades = () => {
      const out = {};
      for (const [qid, { res }] of inputs) {
        const v = check(qid);
        if (!v.ok || v.value == null) continue;
        // Store a grade only for manual answers or real overrides of the auto score.
        if (isManual(res) || res.needsGrading || isOverride(res, v.value) || Object.prototype.hasOwnProperty.call(saved, qid)) out[qid] = v.value;
      }
      for (const [qid, parts] of partInputs) {
        if (out[qid] === undefined) continue;
        for (const pt of parts) { const v = validatePoints(pt.input.value, pt.max); if (v.ok && v.value != null) out[pt.key] = v.value; }
      }
      return out;
    };
    const currentComments = () => {
      const map = {};
      for (const [qid, ta] of comments) map[qid] = ta.value;
      const out = cleanComments(map);
      for (const [qid, ink] of annotations) Object.assign(out, annotationEntries(qid, ink));
      return out;
    };
    const missing = () => [...inputs.entries()].filter(([qid, { input, res }]) => res.needsGrading && input.value.trim() === '').length;
    // Per-section score breakdown (header summary + each section heading), updated live as points change.
    const sectionScores = []; // { title, rs, el, heads: [{ scoreEl | box, pendingEl, maxEl?, blocks?, qRows? }] }
    const sumTotalEl = h('strong', { dataset: { testid: 'section-breakdown-total' } });
    const sumMaxEl = h('span', { class: 'adm-secsum__max' });
    const qNum = new Map(); // response -> displayed question number
    const updateSections = (grades) => {
      for (const s of sectionScores) {
        const t = applyGrades(s.rs, grades);
        const pending = s.rs.filter((r) => r.needsGrading && inputs.get(r.questionId)?.input.value.trim() === '').length;
        for (const hd of s.heads) {
          if (hd.scoreEl) hd.scoreEl.textContent = `${t.scoreAchieved} / ${t.scoreTotal}`;
          if (hd.box) {
            hd.box.dataset.cur = String(t.scoreAchieved);
            if (document.activeElement !== hd.box) { hd.box.value = String(t.scoreAchieved); hd.box.removeAttribute('aria-invalid'); }
          }
          if (hd.maxEl) hd.maxEl.textContent = `/${t.scoreTotal}`;
          hd.qRows?.forEach((q, k) => {
            const r = t.responses[k];
            const open = r.needsGrading && inputs.get(r.questionId)?.input.value.trim() === '';
            q.pts.textContent = open ? `–/${round2(r.pointsPossible)}` : `${round2(r.pointsEarned)}/${round2(r.pointsPossible)}`;
          });
          hd.pendingEl.hidden = !pending;
          hd.pendingEl.textContent = `${pending} to grade`;
          hd.blocks?.forEach((b, k) => {
            const r = t.responses[k];
            const open = r.needsGrading && inputs.get(r.questionId)?.input.value.trim() === '';
            const max = Number(r.pointsPossible) || 0;
            const got = Number(r.pointsEarned) || 0;
            b.className = `adm-secsum__blk${open ? ' is-open' : max > 0 && got >= max ? ' is-full' : got > 0 ? ' is-part' : ''}`;
          });
        }
      }
    };
    // Typing a section score sets its questions' points to add up to it: the change goes to ungraded answers
    // first, then the rest in order (raising fills up to each question's max; lowering takes from the last ones).
    // Ungraded answers in the section get points (possibly 0), since the teacher has scored the whole section.
    const setSectionScore = (s, target) => {
      const items = s.rs.map((r) => {
        const e = inputs.get(r.questionId);
        const v = validatePoints(e.input.value, e.possible);
        const open = e.input.value.trim() === '';
        return { e, open, cur: v.ok && v.value != null ? v.value : 0, next: v.ok && v.value != null ? v.value : 0 };
      });
      let delta = round2(target - items.reduce((sum, it) => sum + it.cur, 0));
      if (delta > 0) {
        for (const it of [...items.filter((x) => x.open), ...items.filter((x) => !x.open)]) {
          const add = Math.min(delta, round2(it.e.possible - it.next));
          if (add > 0) { it.next = round2(it.next + add); delta = round2(delta - add); }
        }
      } else if (delta < 0) {
        for (const it of [...items].reverse()) {
          const take = Math.min(-delta, it.next);
          if (take > 0) { it.next = round2(it.next - take); delta = round2(delta + take); }
        }
      }
      for (const it of items) if (it.open || it.next !== it.cur) it.e.set(it.next);
      updateTotal();
    };
    const updateTotal = () => {
      updateSections(currentGrades());
      const t = applyGrades(responses, currentGrades());
      totalEl.replaceChildren(`${t.scoreAchieved} / ${t.scoreTotal} `, gradeBadge(t.percentage, formatPercent(t.percentage)));
      sumTotalEl.textContent = `${t.scoreAchieved}`;
      sumMaxEl.textContent = `/${t.scoreTotal}`;
      const m = missing();
      warnEl.textContent = m ? `${m} open-ended ${m === 1 ? 'answer needs' : 'answers need'} points.` : '';
    };

    function buildCard(res, i) {
      qNum.set(res, i + 1);
      const q = qById.get(res.questionId) || null;
      const possible = Number(res.pointsPossible) || 0;
      const manual = isManual(res);
      const has = Object.prototype.hasOwnProperty.call(saved, res.questionId);
      const initial = has ? saved[res.questionId] : res.needsGrading ? '' : res.pointsEarned;
      const errorEl = h('span', { class: 'adm-points__error', role: 'alert', dataset: { testid: `points-error-${res.questionId}` } });
      const overrideEl = h('span', { class: 'pill pill--warning adm-override', hidden: true, dataset: { testid: `override-${res.questionId}` } },
        icon('pen', { size: 14 }), h('span', {}));
      const input = h('input', { class: 'input adm-points', type: 'text', inputmode: 'decimal', autocomplete: 'off', value: initial === '' ? '' : String(initial),
        'aria-label': `Points for question ${i + 1} (out of ${possible})`, 'aria-describedby': `points-error-${res.questionId}`, dataset: { testid: `points-${res.questionId}` },
        on: { input: () => refreshPoints() } });
      errorEl.id = `points-error-${res.questionId}`;
      inputs.set(res.questionId, { input, res, possible, errorEl, overrideEl, set: (v) => set(v) });
      const refreshPoints = () => {
        const v = validatePoints(input.value, possible);
        if (v.ok) { input.removeAttribute('aria-invalid'); input.classList.remove('is-invalid'); errorEl.textContent = ''; } else {
          input.setAttribute('aria-invalid', 'true'); input.classList.add('is-invalid'); errorEl.textContent = v.error;
        }
        const over = v.ok && isOverride(res, v.value);
        overrideEl.hidden = !over;
        if (over) overrideEl.lastChild.textContent = `Override · auto ${round2(res.pointsEarned)}`;
        checkParts?.();
        updateTotal();
      };
      const set = (v) => { input.value = String(round2(v)); refreshPoints(); };
      // Open responses: rubric checkboxes fill in the points box (the teacher can still type any value).
      const rubric = Array.isArray(res.rubric) && res.rubric.length ? res.rubric : null;
      const rubricBoxes = rubric ? rubric.map((r, k) => h('input', { type: 'checkbox', dataset: { testid: `rubric-${res.questionId}-${k}` },
        on: { change: () => set(rubricBoxes.reduce((sum, b, j) => sum + (b.checked ? Number(rubric[j].points) || 0 : 0), 0)) } })) : [];
      const rubricEl = rubric ? h('div', { class: 'adm-rubric' }, h('span', { class: 'field__label' }, 'Rubric'),
        h('ul', {}, rubric.map((r, k) => h('li', {}, h('label', { class: 'adm-rubric__item' }, rubricBoxes[k], richText(r.text, 'span'), h('span', { class: 'pill' }, `${r.points} pt${Number(r.points) === 1 ? '' : 's'}`)))))) : null;
      const label = res.needsGrading ? 'Needs grading' : manual && !res.answered ? 'Not answered'
        : res.isCorrect ? 'Auto: correct' : res.answered ? (res.pointsEarned > 0 ? 'Auto: partial' : 'Auto: incorrect') : 'Not answered';
      const tone = res.needsGrading ? 'pill--warning' : res.isCorrect ? 'pill--success' : res.answered && !manual ? 'pill--danger' : '';

      // Multi-part: show every part (question, student answer, key, points) with its own points box; the parts add
      // up to the question's points. Starts from saved part points, else each part's auto score.
      const parts = [];
      const partNote = h('p', { class: 'faint adm-mp__sum', hidden: true, dataset: { testid: `parts-sum-${res.questionId}` } });
      const syncFromParts = () => {
        let sum = 0;
        let ok = true;
        for (const pt of parts) {
          const v = validatePoints(pt.input.value, pt.max);
          pt.input.toggleAttribute('aria-invalid', !v.ok);
          pt.input.classList.toggle('is-invalid', !v.ok);
          if (!v.ok || v.value == null) ok = false; else sum += v.value;
        }
        if (ok) set(round2(sum));
      };
      const checkParts = () => {
        if (!parts.length) return;
        const vals = parts.map((pt) => validatePoints(pt.input.value, pt.max));
        if (vals.some((v) => !v.ok || v.value == null)) { partNote.hidden = true; return; }
        const sum = round2(vals.reduce((a, v) => a + v.value, 0));
        const total = validatePoints(input.value, possible);
        partNote.hidden = !total.ok || total.value == null || total.value === sum;
        partNote.textContent = `The parts add up to ${sum}, but the question is set to ${total.value}.`;
      };
      const partControl = (p, label, auto) => {
        const key = `${res.questionId}::${p.id}`;
        const max = round2(Number(p.points) || 0);
        const init = Object.prototype.hasOwnProperty.call(saved, key) ? saved[key] : auto;
        const pin = h('input', { class: 'input adm-points adm-points--part', type: 'text', inputmode: 'decimal', autocomplete: 'off', value: init == null ? '' : String(round2(init)),
          'aria-label': `Points for part (${label}) of question ${i + 1} (out of ${max})`, dataset: { testid: `part-points-${res.questionId}-${p.id}` },
          on: { input: () => syncFromParts(), focus: () => { currentQid = res.questionId; } } });
        parts.push({ key, input: pin, max });
        return h('label', { class: 'adm-inline adm-mp__pts' }, h('span', { class: 'field__label' }, 'Points'), pin, h('span', { class: 'muted' }, `/ ${max}`));
      };
      const mpView = multipartReview(q, res, { partControl });
      if (mpView && parts.length) { partInputs.set(res.questionId, parts); mpView.append(partNote); }
      // Diagram of the student's answer (orbital / Lewis structure / Lewis dots) above the text.
      // Drawing answers open full size with a red layer to mark on (the type's `annotate` view); the marks are saved with the comments.
      const marker = !mpView && res.answered && typeUI(res.type)?.annotate
        ? typeUI(res.type).annotate(q || {}, res.givenAnswer, { annotation: annotations.get(res.questionId) || '', onChange: (text) => { annotations.set(res.questionId, text); updateTotal(); } }) : null;
      const diagram = mpView || marker ? null : answerDiagram(q, res, 'sm');
      const answerCell = res.answered
        ? [marker ? h('div', { class: 'sk-grade', dataset: { testid: 'grade-annotator' } }, h('span', { class: 'sk-grade__title' }, 'Mark on the drawing in red. Your marks are saved with the grade.'), marker.el) : null,
          diagram ? h('div', { class: 'adm-grade__diagram' }, diagram) : null, h('div', { class: manual ? 'adm-pre' : '' }, res.givenAnswerText || '—')]
        : h('span', { class: 'faint' }, 'Not answered');
      // "Show your work": the student's optional working, never graded.
      const workEl = res.work ? h('div', { class: 'sk-work', dataset: { testid: 'grade-work' } }, h('span', { class: 'field__label' }, 'Student’s work (not graded)'),
        sketchImage(res.work, { background: 'grid' }, { label: 'Student work', maxWidth: 640 })) : null;

      // Comment for the student, with a live formatted preview.
      const cInit = row.comments && typeof row.comments[res.questionId] === 'string' ? row.comments[res.questionId] : '';
      const preview = h('div', { class: 'adm-comment__preview', hidden: true, dataset: { testid: `comment-preview-${res.questionId}` } });
      const ta = h('textarea', { class: 'textarea', rows: 2, maxlength: String(MAX_COMMENT_CHARS), placeholder: 'Optional comment the student will see after you release the grade',
        'aria-label': `Comment for student on question ${i + 1}`, dataset: { testid: `comment-${res.questionId}` },
        on: { input: () => renderPreview() } });
      ta.value = cInit;
      const renderPreview = () => {
        const t = ta.value.trim();
        preview.hidden = !t;
        if (!t) { preview.replaceChildren(); return; }
        preview.replaceChildren(h('span', { class: 'field__label' }, 'Preview'), commentBody(ta.value));
      };
      comments.set(res.questionId, ta);
      renderPreview();

      // Full / Zero also fill every part; Half sets the question only.
      const quick = (name, val, text) => h('button', { class: 'btn btn--subtle btn--sm', type: 'button', dataset: { testid: `grade-${name}-${res.questionId}` }, on: { click: () => {
        if (parts.length && (name === 'full' || name === 'zero')) { for (const pt of parts) pt.input.value = String(name === 'full' ? pt.max : 0); syncFromParts(); } else set(val);
      } } }, text);
      const card = h('li', { class: ['adm-resp', 'adm-grade', res.needsGrading && 'is-pending'], dataset: { testid: 'grade-item', question: res.questionId }, on: { focusin: () => { currentQid = res.questionId; } } },
        h('div', { class: 'adm-resp__head' },
          h('strong', {}, `Q${i + 1}`),
          h('span', { class: 'faint' }, TYPE_LABELS[res.type] || res.type || ''),
          h('span', { class: ['pill', tone] }, label)),
        withQuestionImage(qById.get(res.questionId), richText(res.questionText, 'div', 'adm-resp__q')),
        mpView || h('dl', { class: 'adm-resp__ans' },
          h('dt', {}, 'Student'), h('dd', {}, answerCell),
          (res.correctAnswerText && res.correctAnswerText !== '—' && !(rubric && /^Rubric:/.test(res.correctAnswerText))) ? [h('dt', {}, manual ? 'Sample' : 'Correct'), h('dd', { class: manual ? 'adm-pre' : '' }, rubric ? res.correctAnswerText.replace(/\n*Rubric:[\s\S]*$/, '') : res.correctAnswerText)] : null),
        workEl,
        rubricEl,
        h('div', { class: 'adm-grade__pts' },
          h('label', { class: 'adm-inline' }, h('span', { class: 'field__label' }, 'Points'), input, h('span', { class: 'muted' }, `/ ${possible}`)),
          quick('full', possible, 'Full'), quick('half', round2(possible / 2), 'Half'), quick('zero', 0, 'Zero'),
          !manual && !res.needsGrading ? h('span', { class: 'faint' }, `Auto: ${round2(res.pointsEarned)}`) : null,
          overrideEl),
        errorEl,
        h('div', { class: 'adm-comment' },
          h('label', { class: 'field__label', for: `comment-${res.questionId}` }, 'Comment for student'),
          ta,
          h('span', { class: 'field__hint' }, '**bold**, *italic*, - lists, links'),
          commentBankPicker({ testCode: row.test_code, questionId: res.questionId, getText: () => ta.value, setText: (t) => { ta.value = t; renderPreview(); }, onRubricPoints: (n) => set(Math.min(possible, n)) }),
          preview));
      ta.id = `comment-${res.questionId}`;
      refreshPoints();
      return card;
    }

    // Order + group: with the test definition, canonical section order; otherwise as stored.
    let body;
    let n = 0;
    if (test && responses.length) {
      const byQ = new Map(responses.map((r) => [r.questionId, r]));
      const used = new Set();
      const groups = groupQuestions(test, { skipEmpty: true }).map((g) => {
        const rs = g.questions.map((q) => byQ.get(q.id)).filter(Boolean);
        rs.forEach((r) => used.add(r));
        return { section: g.section, points: g.points, rs };
      }).filter((g) => g.rs.length);
      const extra = responses.filter((r) => !used.has(r));
      if (extra.length) groups.push({ section: null, points: null, rs: extra });
      body = h('div', { class: 'adm-grade__sections' }, groups.map((g, gi) => {
        if (!g.section) return h('section', { class: 'adm-grade__section' }, h('ol', { class: 'adm-resps' }, g.rs.map((r) => buildCard(r, n++))));
        const title = g.section.title || 'Section';
        const scoreEl = h('strong', { dataset: { testid: 'grade-section-score' } });
        const pendingEl = h('span', { class: 'pill pill--warning', hidden: true });
        const el = h('section', { class: 'adm-grade__section', id: `grade-sec-${gi}`, tabindex: '-1', 'aria-label': title },
          h('div', { class: 'adm-grade__sectionhead', dataset: { testid: 'grade-section' } },
            h('h4', {}, title),
            h('span', { class: 'adm-grade__sectionscore' }, 'Section score ', scoreEl, ' pts', pendingEl)),
          h('ol', { class: 'adm-resps' }, g.rs.map((r) => buildCard(r, n++))));
        sectionScores.push({ title, rs: g.rs, el, heads: [{ scoreEl, pendingEl }] });
        return el;
      }));
    } else {
      body = responses.length ? h('ol', { class: 'adm-resps' }, responses.map((r, i) => buildCard(r, i))) : null;
    }

    // Section breakdown (like a Classroom rubric), shown in the left column under the student list.
    // Each section: name (jumps to it), an editable score box, one block per question (filled = full points,
    // half = partial, outlined = still needs points) and a chevron that lists its questions.
    const jumpTo = (el) => { if (!el) return; el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.focus({ preventScroll: true }); };
    const cardOf = (qid) => content.querySelector(`[data-testid="grade-item"][data-question="${CSS.escape(String(qid))}"]`);
    const toggles = [];
    const setOpen = (t, open) => { t.item.classList.toggle('is-open', open); t.btn.setAttribute('aria-expanded', String(open)); t.list.hidden = !open; };
    const allBtn = h('button', { class: 'adm-secsum__chev adm-secsum__chev--all', type: 'button', 'aria-label': 'Expand all sections', title: 'Expand all', dataset: { testid: 'section-breakdown-all' },
      on: { click: () => {
        const open = !toggles.every((t) => t.list.hidden === false);
        toggles.forEach((t) => setOpen(t, open));
        syncAll();
      } } }, icon('up', { size: 14 }), icon('down', { size: 14 }));
    const syncAll = () => {
      const allOpen = toggles.length && toggles.every((t) => !t.list.hidden);
      allBtn.setAttribute('aria-label', allOpen ? 'Collapse all sections' : 'Expand all sections');
      allBtn.title = allOpen ? 'Collapse all' : 'Expand all';
    };
    const breakdown = sectionScores.length ? h('section', { class: 'grd2__panel adm-secsum', 'aria-label': 'Score by section', dataset: { testid: 'section-breakdown' } },
      h('div', { class: 'adm-secsum__head' }, h('span', { class: 'adm-secsum__label' }, 'Sections'),
        h('span', { class: 'adm-secsum__total' }, sumTotalEl, sumMaxEl), allBtn),
      h('ul', { class: 'adm-secsum__list' }, sectionScores.map((s, si) => {
        const box = h('input', { class: 'adm-secsum__input', type: 'text', inputmode: 'decimal', autocomplete: 'off',
          'aria-label': `Score for ${s.title}`, dataset: { testid: 'section-score-input' },
          on: {
            change: () => commit(),
            keydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); box.select(); } else if (e.key === 'Escape') { box.value = box.dataset.cur || ''; box.blur(); } },
            focus: () => box.select(),
          } });
        const maxEl = h('span', { class: 'adm-secsum__max' });
        const errEl = h('span', { class: 'adm-secsum__err', role: 'alert' });
        const commit = () => {
          const total = s.rs.reduce((sum, r) => sum + (Number(r.pointsPossible) || 0), 0);
          const v = validatePoints(box.value, round2(total));
          if (!v.ok || v.value == null) {
            box.setAttribute('aria-invalid', 'true'); errEl.textContent = v.ok ? 'Enter a score.' : v.error; return;
          }
          box.removeAttribute('aria-invalid'); errEl.textContent = '';
          setSectionScore(s, v.value);
        };
        const pendingEl = h('span', { class: 'pill pill--warning', hidden: true });
        const blocks = s.rs.map((r) => h('button', { class: 'adm-secsum__blk', type: 'button', tabindex: '-1', title: `Q${qNum.get(r)}`, 'aria-label': `Go to question ${qNum.get(r)}`,
          on: { click: () => jumpTo(cardOf(r.questionId)) } }));
        const qRows = s.rs.map((r) => {
          const pts = h('span', { class: 'adm-secsum__qpts' });
          return { r, pts, el: h('li', {}, h('button', { class: 'adm-secsum__q', type: 'button', on: { click: () => jumpTo(cardOf(r.questionId)) } },
            h('span', {}, `Q${qNum.get(r)}`, h('span', { class: 'faint' }, ` · ${TYPE_LABELS[r.type] || r.type || ''}`)), pts)) };
        });
        const list = h('ul', { class: 'adm-secsum__qs', id: `secsum-qs-${si}`, hidden: true }, qRows.map((q) => q.el));
        const btn = h('button', { class: 'adm-secsum__chev', type: 'button', 'aria-expanded': 'false', 'aria-controls': `secsum-qs-${si}`, 'aria-label': `Show questions in ${s.title}`,
          on: { click: () => { setOpen(t, list.hidden); syncAll(); } } }, icon('down', { size: 16 }));
        const item = h('li', { class: 'adm-secsum__item', dataset: { testid: 'section-breakdown-row' } },
          h('div', { class: 'adm-secsum__top' },
            h('button', { class: 'adm-secsum__title', type: 'button', on: { click: () => jumpTo(s.el) } }, s.title),
            h('label', { class: 'adm-secsum__box' }, box, maxEl), btn),
          h('div', { class: 'adm-secsum__blocks' }, blocks),
          pendingEl, errEl, list);
        const t = { item, btn, list };
        toggles.push(t);
        s.heads.push({ box, maxEl, pendingEl, blocks, qRows });
        return item;
      }))) : null;

    const note = h('textarea', { class: 'textarea', rows: 2, placeholder: 'Private note (only teachers see this)', dataset: { testid: 'grade-note' } });
    note.value = row.teacher_note || '';

    // Who graded: saved with the grade; defaults to the name last used on this device.
    const gradedBy = h('input', { class: 'input', type: 'text', id: 'graded-by', maxlength: '200', autocomplete: 'name', placeholder: 'e.g. Ms. Rivera', dataset: { testid: 'graded-by' } });
    gradedBy.value = row.graded_by || load('gradedBy', '') || '';

    const releaseBox = h('input', { type: 'checkbox', id: 'release-grade', dataset: { testid: 'release-grade' } });
    releaseBox.checked = !!row.released_at;
    const releaseStatus = h('span', { class: 'faint', dataset: { testid: 'released-status' } },
      row.released_at ? `Released ${fmtDate(row.released_at)}` : 'Not released. Once released, the student sees this review by opening the test link.');

    const snapshot = () => JSON.stringify([currentGrades(), currentComments(), note.value, releaseBox.checked, gradedBy.value.trim()]);
    let baseline = '';
    const isDirty = () => snapshot() !== baseline;
    G.isDirty = isDirty; // read by the leave guard (issue #110: the app switcher asks before dropping an unsaved grade)

    const list = visibleRows();
    const pos = list.findIndex((r) => r.submission_id === row.submission_id);
    const neighbor = (d) => (pos >= 0 ? list[pos + d] : null);
    const go = (r) => { G.selectedId = r ? r.submission_id : null; draw(); window.scrollTo({ top: 0 }); };

    const saveBtn = h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'save-grade' }, on: { click: () => saveGradeAndMaybeNext(false) } }, icon('check', { size: 16 }), 'Save grade');
    const saveNextBtn = h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'save-grade-next' }, on: { click: () => saveGradeAndMaybeNext(true) } }, 'Save & next', icon('right', { size: 16 }));

    async function saveGradeAndMaybeNext(next) {
      const bad = [...inputs.keys()].find((qid) => !check(qid).ok);
      if (bad) {
        toast('Fix the highlighted points first.', { type: 'warning' });
        inputs.get(bad).input.focus();
        return;
      }
      if (missing()) { toast('Enter points for every open-ended answer first.', { type: 'warning' }); return; }
      // Pick the next submission before saving: once graded, this one may drop out of the filtered list.
      const following = next ? neighbor(1) : null;
      const grades = currentGrades();
      const comments = currentComments();
      const gradedByName = gradedBy.value.trim();
      const noteText = note.value;
      const release = releaseBox.checked;
      // Remember the grader's name on this device (storage save, not this function: calling that re-saved forever).
      if (gradedByName) saveLocal('gradedBy', gradedByName);
      const before = resultsRes.peek()?.rows.find((r) => r.submission_id === row.submission_id);
      const localPatch = (old) => ({ ...old, status: STATUS.GRADED, grades, teacher_note: noteText, comments, graded_by: gradedByName,
        graded_at: new Date().toISOString(), released_at: release ? (old.released_at || new Date().toISOString()) : '' });
      const request = () => saveGrade({ gasUrl, adminKey: adminKey(), submissionId: row.submission_id, grades, note: noteText, comments, release, gradedBy: gradedByName });
      const settle = (res) => {
        if (res.warning) toast(res.warning, { type: 'warning', timeout: 12000 });
        patchResultRow(row.submission_id, (old) => {
          if (res.row) return { ...old, ...res.row };
          const gr = res.grade || {};
          return { ...localPatch(old), grades: gr.grades || grades, final_score: gr.final_score ?? null, final_percentage: gr.final_percentage ?? null,
            graded_at: gr.graded_at || old.graded_at, comments: gr.comments && typeof gr.comments === 'object' ? gr.comments : comments,
            graded_by: gr.graded_by !== undefined ? gr.graded_by : gradedByName, released_at: gr.released_at !== undefined ? gr.released_at : localPatch(old).released_at };
        });
        syncRows();
      };
      const label = row.student_name || row.student_email;
      if (next) {
        // Save & next: show the next student at once; the write finishes in the background and rolls back if it fails.
        patchResultRow(row.submission_id, localPatch);
        syncRows();
        toast(`Saved grade for ${label}`, { type: 'success' });
        if (following) go(following);
        else { toast('That was the last one in this list.', { type: 'info' }); go(null); }
        request().then((res) => {
          if (res.ok) { settle(res); return; }
          toast(`Could not save grade for ${label}: ${res.error}`, { type: 'error', timeout: 8000 });
          if (before) patchResultRow(row.submission_id, () => before);
          if (alive) { syncRows(); if (!G.selectedId) draw(); }
        });
        return;
      }
      for (const btn of [saveBtn, saveNextBtn]) btn.disabled = true;
      saveBtn.classList.add('is-loading');
      const res = await request();
      if (!alive) return;
      for (const btn of [saveBtn, saveNextBtn]) { btn.disabled = false; btn.classList.remove('is-loading'); }
      if (!res.ok) { toast(`Could not save grade: ${res.error}`, { type: 'error', timeout: 5000 }); return; }
      settle(res);
      toast(`Saved grade for ${label}`, { type: 'success' });
      G.justSaved = row.submission_id;
      draw();
    }

    // J / K = next / previous student; a digit sets the points of the question you last touched (clamped to its maximum).
    function bindGradingKeys() {
      const onKey = (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
        const t = e.target;
        const k = e.key.toLowerCase();
        // J/K also work from a points box (letters mean nothing there; the view focuses it after moving).
        const inNumber = t && t.tagName === 'INPUT' && (t.type === 'number' || t.inputMode === 'decimal') && (k === 'j' || k === 'k');
        if (!inNumber && t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
        if (document.querySelector('.modal')) return;
        if (k === 'j' || k === 'k') {
          const target = neighbor(k === 'j' ? 1 : -1);
          if (target) { e.preventDefault(); go(target); }
        } else if (/^[0-9]$/.test(e.key)) {
          const qid = currentQid || [...inputs.entries()].find(([, v]) => v.res.needsGrading && v.input.value === '')?.[0] || [...inputs.keys()][0];
          const entry = qid && inputs.get(qid);
          if (!entry) return;
          e.preventDefault();
          entry.set(Math.min(entry.possible, Number(e.key)));
          currentQid = qid;
        }
      };
      document.addEventListener('keydown', onKey);
      return () => document.removeEventListener('keydown', onKey);
    }

    const exportBtn = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'export-pdf' }, on: { click: async () => {
      if (isDirty()) { toast('Save the grade first', { type: 'warning' }); return; }
      try {
        const { printSubmission } = await import('./export-view.js');
        // Use the comments on screen: `row` is captured when the grader opens and goes stale after a save.
        const latest = resultsRes.peek()?.rows.find((r) => r.submission_id === row.submission_id);
        const comments = { ...(latest && typeof latest.comments === 'object' ? latest.comments : {}), ...row.comments, ...currentComments() };
        await printSubmission({ row: { ...row, comments, graded_by: gradedBy.value.trim() }, test, includeComments: true });
      } catch (e) { toast('Could not export: ' + (e && e.message ? e.message : 'unavailable'), { type: 'error' }); }
    } } }, icon('download', { size: 16 }), 'Export PDF');

    // Allow this student one more submission (single-submission tests).
    const retakeBtn = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'allow-retake' }, 'aria-pressed': String(!!row.retake_allowed_at),
      on: { click: async () => {
        const allow = !row.retake_allowed_at;
        retakeBtn.disabled = true;
        const res = await allowRetake({ gasUrl, adminKey: adminKey(), submissionId: row.submission_id, allow });
        retakeBtn.disabled = false;
        if (!res.ok) { toast(`Could not update retake: ${res.error}`, { type: 'error', timeout: 5000 }); return; }
        row.retake_allowed_at = allow ? (res.retake_allowed_at || new Date().toISOString()) : '';
        patchResultRow(row.submission_id, res.row ? res.row : { retake_allowed_at: row.retake_allowed_at });
        retakeBtn.setAttribute('aria-pressed', String(allow));
        retakeBtn.lastChild.textContent = allow ? 'Retake allowed (undo)' : 'Allow retake';
        toast(allow ? 'This student can submit once more.' : 'Retake removed.', { type: 'success' });
      } } }, icon('refresh', { size: 16 }), h('span', {}, row.retake_allowed_at ? 'Retake allowed (undo)' : 'Allow retake'));
    const prevBtn = h('button', { class: 'btn btn--subtle btn--sm', type: 'button', disabled: !neighbor(-1), on: { click: () => go(neighbor(-1)) } }, icon('left', { size: 16 }), 'Previous');
    const nextBtn = h('button', { class: 'btn btn--subtle btn--sm', type: 'button', disabled: !neighbor(1), on: { click: () => go(neighbor(1)) } }, 'Next', icon('right', { size: 16 }));

    const detail = [
      h('div', { class: 'adm-toolbar adm-toolbar--wrap' },
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'grading-back' }, on: { click: () => go(null) } }, icon('left', { size: 16 }), 'All submissions'),
        h('span', { class: 'spacer' }),
        pos >= 0 ? h('span', { class: 'faint' }, `${pos + 1} of ${list.length}`) : null, exportBtn, prevBtn, nextBtn),
      h('section', { class: 'card stack', 'aria-label': 'Submission details' },
        h('div', { class: 'adm-toolbar adm-toolbar--wrap' },
          h('h3', { class: 'adm-h3' }, row.student_email
            ? h('a', { class: 'hub-link', href: studentHref(row.student_email), title: 'Open student overview', dataset: { testid: 'grader-student-link' } }, row.student_name || row.student_email)
            : (row.student_name || 'Student')),
          statusPill(row.status), unverifiedMark(row), h('span', { class: 'spacer' }), retakeBtn,
          h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'extend-window' }, on: { click: () => openAccommodationEditor(ctx, { email: row.student_email, testCode: row.test_code }) } }, icon('clock', { size: 16 }), 'Extend / accommodations')),
        row.flags && row.flags.questions && Object.keys(row.flags.questions).length ? h('div', { class: 'notice notice--warning', dataset: { testid: 'student-flags' } }, icon('flag'),
          h('span', {}, 'Flagged by the student: ', Object.entries(row.flags.questions).map(([qid, note]) => `${qid}${note ? ` — “${note}”` : ''}`).join('; '))) : null,
        row.status === STATUS.EXTRA ? h('p', { class: 'notice notice--warning' }, icon('alert'), h('span', {}, 'Extra attempt: this student had already submitted this one-submission test. It is stored for your records but not counted and not shown to the student.')) : null,
        h('p', { class: 'muted' }, [row.student_email, `${row.test_code}${row.test_title ? ` · ${row.test_title}` : ''}`, fmtDate(row.timestamp), formatDurationLong(row.duration_seconds),
          row.tab_switches ? `${row.tab_switches} tab switch${row.tab_switches === 1 ? '' : 'es'}` : null].filter(Boolean).join(' · ')),
        row.status === STATUS.GRADED ? h('p', { class: 'faint' }, `Graded ${fmtDate(row.graded_at)}${row.graded_by ? ` by ${row.graded_by}` : ''} · auto score was ${round2(row.auto_score)} / ${round2(row.score_total)}`) : null),
      body || h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No per-question responses were stored for this submission.')),
      h('section', { class: 'card stack' },
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Graded by'), gradedBy),
        note),
      h('div', { class: 'adm-grade__bar card' },
        h('span', {}, 'Final score: ', totalEl), warnEl, savedEl, h('span', { class: 'spacer' }),
        h('label', { class: 'adm-inline adm-release', for: 'release-grade' }, releaseBox, 'Release grade & comments to student'),
        releaseStatus, saveNextBtn, saveBtn)];
    // Split view: student list on the left, the open submission on the right (list hidden on phones).
    const shown = pos >= 0 ? list : [row, ...list];
    const listPane = h('aside', { class: 'grd2__list', 'aria-label': 'Students', dataset: { testid: 'grading-split-list' } },
      h('p', { class: 'grd2__listhead' }, G.testCode === 'all' ? 'Students' : `Students · ${G.testCode}`, h('span', { class: 'faint' }, ` (${shown.length})`)),
      h('ul', { class: 'grd2__rows' }, shown.map((r) => h('li', {}, h('button', {
        class: 'grd2__row', type: 'button', 'aria-current': r.submission_id === row.submission_id ? 'true' : null, dataset: { testid: 'grading-split-row', id: r.submission_id },
        on: { click: () => { if (r.submission_id !== row.submission_id) go(r); } },
      }, h('span', { class: 'grd2__name' }, r.student_name || r.student_email || 'Student'),
      r.status === STATUS.NEEDS_GRADING ? h('span', { class: 'pill pill--warning' }, 'To grade') : gradeBadge(r.percentage, formatPercent(r.percentage)))))));
    mount(content, h('div', { class: 'grd2', dataset: { testid: 'grading-split' } }, h('div', { class: 'grd2__side' }, listPane, breakdown), h('div', { class: ['grd2__detail', 'stack'], dataset: { testid: 'grading-detail' } }, ...detail)));
    listPane.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
    if (G.justSaved === row.submission_id) { G.justSaved = null; savedEl.hidden = false; setTimeout(() => { savedEl.hidden = true; }, 2200); }
    keysOff = bindGradingKeys();
    updateTotal();
    baseline = snapshot();
    renderMath(content);
    const firstPending = responses.length ? [...inputs.values()].find(({ input, res }) => res.needsGrading && input.value === '') : null;
    firstPending?.input.focus({ preventScroll: true });
  }

  loadRows();
  return () => { alive = false; stopGbq(); stopKeys(); cleanups.forEach((fn) => fn()); };
}
