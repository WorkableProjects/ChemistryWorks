// Admin > Gradebook: students x assignments for one class, with categories, weights, drop lowest, late policy, letter scale
// and a standards-based mode. Math lives in js/lib/gradebook.js; storage in js/lib/gradebook-api.js.
import { h, mount, icon, toast, openModal } from '../../ui.js';
import { adminCall, fetchResults } from '../../lib/api.js';
import { hasAdminAuth } from '../../lib/admin-session.js';
import { ensureCss } from '../../lib/css-loader.js';
import { load, save } from '../../lib/storage.js';
import { loadTest } from '../../lib/tests.js';
import { adminTagOptions } from '../../lib/tag-stats.js';
import { normalizeRow, formatPercent, gradeClass } from './stats.js';
import { field, emptyState, skeleton, downloadFile } from './common.js';
import { studentHref } from './hub/data.js';
import { getGradebook, saveGradebookSettings, saveGradebookCell } from '../../lib/gradebook-api.js';
import {
  computeGradebook, classSummary, toGradebookCsv, toClassroomTotalsCsv, normalizeSettings, latePolicyText, standardLevel, LEVEL_NAMES, DEFAULT_SCALE, LIMITS,
} from '../../lib/gradebook.js';

const LAST_CLASS = 'gradebook-last-class';
const fmt = (n) => (n === null || n === undefined ? '' : `${Math.round(n * 10) / 10}%`);
const nameOf = (st) => st.name || st.email;

/** Marker (text, not just color) for a cell state. */
function marker(c) {
  if (c.state === 'excused') return { text: 'Excused', icon: 'minus', mod: 'excused' };
  if (c.state === 'missing') return { text: 'Missing', icon: 'alert', mod: 'missing' };
  if (c.state === 'pending') return { text: 'Needs grading', icon: 'hourglass', mod: 'pending' };
  if (c.late && c.penalty > 0) return { text: `Late, ${c.penalty}% off`, icon: 'clock', mod: 'late' };
  if (c.late) return { text: 'Late', icon: 'clock', mod: 'late' };
  return null;
}

function parseScale(text) {
  return String(text || '').split(/\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = /^(\S{1,3})\s+(-?\d+(?:\.\d+)?)%?$/.exec(l);
    return m ? { letter: m[1], min: Number(m[2]) } : null;
  });
}

export function renderGradebook(root, ctx) {
  ensureCss('gradebook');
  const gasUrl = ctx.config.GAS_WEB_APP_URL;
  if (!gasUrl || !hasAdminAuth()) {
    mount(root, emptyState('key', 'Connect the backend first', 'The gradebook reads results from the Google Sheet. Sign in as an admin or enter the admin key in Settings.', 'gb-no-auth'));
    return undefined;
  }
  let alive = true;
  const S = { classes: [], classId: '', assignments: [], rows: [], settings: normalizeSettings(null), overrides: {}, tests: {}, notice: '', model: null };
  const body = h('div', { class: 'stack' }, skeleton(4));
  const toolbar = h('div', { class: 'gb-toolbar' });
  const host = h('div', { class: 'stack gb', dataset: { testid: 'gradebook' } },
    h('div', { class: 'row row--wrap' }, h('h2', { class: 'adm-h2' }, 'Gradebook'), h('span', { class: 'spacer' }), toolbar), body);
  mount(root, host);

  const compute = () => {
    S.model = computeGradebook({
      students: ((S.classes.find((c) => c.id === S.classId) || {}).emails || []).map((email) => ({ email })),
      assignments: S.assignments, rows: S.rows, settings: S.settings, overrides: S.overrides, tests: S.tests, now: Date.now(),
    });
  };
  const tagNameFn = () => { const m = new Map(adminTagOptions(Object.values(S.tests).filter(Boolean)).map((t) => [t.id, t.name])); return (id) => m.get(id) || id; };

  /* ------------------------------------------------------------ cell editor */
  function editCell(st, a) {
    const c = st.cells[a.id];
    const o = c.override || {};
    const score = h('input', { class: 'input', type: 'number', min: 0, max: 100, step: 'any', value: o.score === undefined ? '' : String(o.score), dataset: { testid: 'gb-edit-score' } });
    const excused = h('input', { type: 'checkbox', checked: o.excused === true, dataset: { testid: 'gb-edit-excused' } });
    const missing = h('input', { type: 'checkbox', checked: o.missing === true, dataset: { testid: 'gb-edit-missing' } });
    const late = h('select', { class: 'select', dataset: { testid: 'gb-edit-late' } },
      [['auto', 'Automatic (from the due date)'], ['late', 'Count as late'], ['ontime', 'Count as on time']].map(([v, l]) => h('option', { value: v, selected: v === (o.late === true ? 'late' : o.late === false ? 'ontime' : 'auto') }, l)));
    const err = h('p', { class: 'field-error', role: 'alert' });
    const doSave = async (close, clear = false) => {
      const cell = {};
      if (!clear) {
        if (score.value.trim() !== '') {
          const n = Number(score.value);
          if (!Number.isFinite(n) || n < 0 || n > 100) { err.textContent = 'Enter a score from 0 to 100, or leave it empty.'; return; }
          cell.score = n;
        }
        if (excused.checked) cell.excused = true;
        if (missing.checked) cell.missing = true;
        if (late.value === 'late') cell.late = true;
        if (late.value === 'ontime') cell.late = false;
      }
      const r = await saveGradebookCell(S.classId, st.email, a.id, cell, { gasUrl });
      if (!r.ok) { err.textContent = r.error || 'Could not save.'; return; }
      S.overrides = r.data.overrides;
      if (r.local) S.notice = 'The backend does not have the gradebook yet, so edits are saved in this browser only.';
      close(); compute(); draw(); toast(clear ? 'Edits cleared' : 'Saved', { type: 'success' });
    };
    const onEnter = (e) => { if (e.key === 'Enter') { e.preventDefault(); modal.el.querySelector('[data-testid="gb-edit-save"]').click(); } };
    const m = marker(c);
    const modal = openModal({
      title: `${nameOf(st)}: ${a.title || a.testCode}`, testid: 'gb-edit',
      body: h('div', { class: 'stack' },
        h('p', { class: 'muted' }, c.raw === null ? 'No score yet.' : `Score from the test: ${fmt(c.raw)}${c.penalty ? `, after the late penalty ${fmt(c.pct)}` : ''}.${m ? ` ${m.text}.` : ''}`),
        field('Score override (%)', score, 'Replaces the score and the late penalty. Leave empty to use the test score.'),
        h('label', { class: 'row' }, excused, h('span', {}, 'Excused (left out of the grade)')),
        h('label', { class: 'row' }, missing, h('span', {}, 'Count as missing (zero)')),
        field('Late', late), err),
      actions: [
        { label: 'Cancel', variant: 'ghost', onClick: (close) => close() },
        { label: 'Clear edits', variant: 'ghost', testid: 'gb-edit-clear', onClick: (close) => doSave(close, true) },
        { label: 'Save', variant: 'primary', testid: 'gb-edit-save', onClick: (close) => doSave(close) },
      ],
    });
    [score, late, excused, missing].forEach((el) => el.addEventListener('keydown', onEnter));
    setTimeout(() => score.focus(), 30);
  }

  /* ------------------------------------------------------------ settings */
  function openSettings() {
    const cur = normalizeSettings(S.settings);
    let cats = cur.categories.map((c) => ({ ...c }));
    const link = { ...cur.assignmentCategory };
    const mode = h('select', { class: 'select', dataset: { testid: 'gb-mode' } }, [['points', 'Points and percentages'], ['standards', 'Standards (4-point scale by tag)']].map(([v, l]) => h('option', { value: v, selected: v === cur.mode }, l)));
    const per = h('input', { class: 'input', type: 'number', min: 0, max: 100, step: 'any', value: String(cur.latePolicy.percentPerDay), dataset: { testid: 'gb-late-per' } });
    const cap = h('input', { class: 'input', type: 'number', min: 0, max: 100, step: 'any', value: String(cur.latePolicy.cap), dataset: { testid: 'gb-late-cap' } });
    const grace = h('input', { class: 'input', type: 'number', min: 0, max: LIMITS.graceHours, step: 'any', value: String(cur.latePolicy.graceHours), dataset: { testid: 'gb-late-grace' } });
    const scale = h('textarea', { class: 'textarea', rows: 8, 'aria-label': 'Letter scale', dataset: { testid: 'gb-scale' } });
    scale.value = cur.scale.map((s) => `${s.letter} ${s.min}`).join('\n');
    const catBox = h('div', { class: 'stack', dataset: { testid: 'gb-cats' } });
    const linkBox = h('div', { class: 'stack' });
    const sum = h('p', { class: 'muted', role: 'status' });
    const err = h('p', { class: 'field-error', role: 'alert' });
    const drawCats = () => {
      const total = cats.reduce((a, c) => a + (Number(c.weight) || 0), 0);
      sum.textContent = cats.length ? (Math.abs(total - 100) < 0.05 ? 'Weights add up to 100%.' : `Weights add up to ${Math.round(total * 10) / 10}%. They are scaled to 100% when you save.`) : 'No categories: every assignment counts equally.';
      mount(catBox, cats.map((c, i) => h('div', { class: 'gb-cat-row', dataset: { testid: `gb-cat-${i}` } },
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Name'), h('input', { class: 'input', value: c.name, dataset: { testid: `gb-cat-name-${i}` }, on: { input: (e) => { c.name = e.target.value; drawLinks(); } } })),
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Weight (%)'), h('input', { class: 'input', type: 'number', min: 0, max: 100, step: 'any', value: String(c.weight), dataset: { testid: `gb-cat-weight-${i}` }, on: { input: (e) => { c.weight = Number(e.target.value) || 0; const t = cats.reduce((a, x) => a + (Number(x.weight) || 0), 0); sum.textContent = Math.abs(t - 100) < 0.05 ? 'Weights add up to 100%.' : `Weights add up to ${Math.round(t * 10) / 10}%. They are scaled to 100% when you save.`; } } })),
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Drop lowest'), h('input', { class: 'input', type: 'number', min: 0, max: LIMITS.dropLowest, step: 1, value: String(c.dropLowest), dataset: { testid: `gb-cat-drop-${i}` }, on: { input: (e) => { c.dropLowest = Number(e.target.value) || 0; } } })),
        h('button', { class: 'btn btn--subtle btn--sm', type: 'button', 'aria-label': `Remove category ${c.name}`, on: { click: () => { const gone = cats[i].id; cats.splice(i, 1); for (const k of Object.keys(link)) if (link[k] === gone) delete link[k]; drawCats(); drawLinks(); } } }, icon('trash', { size: 14 })))));
    };
    const drawLinks = () => {
      if (!cats.length) { mount(linkBox, h('p', { class: 'muted' }, 'Add categories to file assignments under them.')); return; }
      mount(linkBox, S.assignments.map((a) => h('label', { class: 'field' },
        h('span', { class: 'field__label' }, a.title || a.testCode),
        h('select', { class: 'select', dataset: { testid: `gb-link-${a.id}` }, on: { change: (e) => { if (e.target.value) link[a.id] = e.target.value; else delete link[a.id]; } } },
          h('option', { value: '' }, 'Not counted'), cats.map((c) => h('option', { value: c.id, selected: link[a.id] === c.id }, c.name))))));
    };
    drawCats(); drawLinks();
    const modal = openModal({
      title: 'Gradebook settings', wide: true, testid: 'gb-settings',
      body: h('div', { class: 'stack' },
        field('Grading mode', mode, 'Standards mode grades each tag on a 4-point scale from the questions that carry it.'),
        h('h3', { class: 'adm-h3' }, 'Categories and weights'), catBox, sum,
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'gb-add-cat' }, on: { click: () => { if (cats.length >= LIMITS.categories) return; cats.push({ id: `cat${Date.now().toString(36)}${cats.length}`, name: `Category ${cats.length + 1}`, weight: 0, dropLowest: 0 }); drawCats(); drawLinks(); } } }, icon('plus', { size: 16 }), 'Add category'),
        h('h3', { class: 'adm-h3' }, 'Which category each assignment counts in'), linkBox,
        h('h3', { class: 'adm-h3' }, 'Late policy'),
        h('div', { class: 'gb-cat-row' }, field('Percent off per day', per), field('Most that can be taken off (%)', cap), field('Grace period (hours)', grace)),
        h('p', { class: 'muted' }, 'Students see this before they submit late. A percent per day of 0 turns the policy off.'),
        h('h3', { class: 'adm-h3' }, 'Letter scale'),
        field('One line per letter: the letter, then the lowest percent', scale, 'Example: A 90'),
        err),
      actions: [
        { label: 'Cancel', variant: 'ghost', onClick: (close) => close() },
        { label: 'Reset scale', variant: 'ghost', onClick: () => { scale.value = DEFAULT_SCALE.map((s) => `${s.letter} ${s.min}`).join('\n'); } },
        { label: 'Save settings', variant: 'primary', testid: 'gb-settings-save', onClick: async (close) => {
          const parsed = parseScale(scale.value);
          if (parsed.some((x) => x === null)) { err.textContent = 'Each scale line needs a letter and a number, like "B 80".'; return; }
          const next = normalizeSettings({ categories: cats, assignmentCategory: link, latePolicy: { percentPerDay: per.value, cap: cap.value, graceHours: grace.value }, scale: parsed, mode: mode.value });
          const r = await saveGradebookSettings(S.classId, next, { gasUrl });
          if (!r.ok) { err.textContent = r.error || 'Could not save.'; return; }
          S.settings = r.data.settings;
          if (r.local) S.notice = 'The backend does not have the gradebook yet, so settings are saved in this browser only.';
          close(); await ensureTests(); compute(); draw(); toast('Settings saved', { type: 'success' });
        } },
      ],
    });
    return modal;
  }

  /* ------------------------------------------------------------ drawing */
  function draw() {
    const m = S.model;
    const cls = S.classes.find((c) => c.id === S.classId);
    const sel = h('select', { class: 'select', 'aria-label': 'Class', dataset: { testid: 'gb-class' }, on: { change: (e) => selectClass(e.target.value) } },
      S.classes.map((c) => h('option', { value: c.id, selected: c.id === S.classId }, `${c.name}${c.period ? ` (period ${c.period})` : ''}`)));
    const exportCsv = () => { downloadFile(`gradebook-${(cls && cls.name || 'class').replace(/[^A-Za-z0-9_-]+/g, '-')}.csv`, toGradebookCsv(m, tagNameFn()), 'text/csv'); };
    const exportClassroom = () => {
      downloadFile(`classroom-totals-${(cls && cls.name || 'class').replace(/[^A-Za-z0-9_-]+/g, '-')}.csv`, toClassroomTotalsCsv(m), 'text/csv');
      toast('Downloaded. In Classroom, use Import grades with this file.', { type: 'success' });
    };
    mount(toolbar, sel,
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'gb-settings-btn' }, on: { click: openSettings } }, icon('settings', { size: 16 }), 'Settings'),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'gb-export' }, on: { click: exportCsv } }, icon('download', { size: 16 }), 'Export CSV'),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'gb-export-classroom' }, title: 'Classroom takes grades per assignment, so totals go in as a CSV for its Import grades feature.', on: { click: exportClassroom } }, icon('upload', { size: 16 }), 'Totals for Classroom'));
    if (!m) return;
    const sum = classSummary(m);
    const parts = [];
    if (S.notice) parts.push(h('p', { class: 'notice notice--warning', dataset: { testid: 'gb-notice' } }, icon('info'), h('span', {}, S.notice)));
    if (!m.students.length) { mount(body, ...parts, emptyState('user', 'No students in this class', 'Add students to the class roster first.', 'gb-empty')); return; }
    if (!m.assignments.length) { mount(body, ...parts, emptyState('list', 'No assignments yet', 'Assign a test to this class and it will show up here.', 'gb-empty')); return; }
    const lp = latePolicyText(m.settings.latePolicy);
    parts.push(h('div', { class: 'gb-summary', dataset: { testid: 'gb-summary' } },
      h('span', { class: 'pill pill--primary' }, m.mode === 'standards' ? 'Standards mode' : 'Points mode'),
      h('span', {}, sum.mean === null ? 'No grades yet' : `Class average ${formatPercent(sum.mean)}`),
      lp ? h('span', { class: 'muted' }, lp) : h('span', { class: 'muted' }, 'No late policy'),
      m.uncategorized.length ? h('span', { class: 'pill pill--warning', dataset: { testid: 'gb-uncategorized' } }, icon('alert', { size: 14 }), `${m.uncategorized.length} not counted: no category`) : null));
    parts.push(m.mode === 'standards' ? standardsTable(m) : pointsTable(m));
    parts.push(h('p', { class: 'muted gb-legend' }, 'Select a score to edit it. Markers: Late, Missing, Excused, Needs grading, Edited. Missing work counts as zero once it is past due.'));
    mount(body, ...parts);
  }

  function pointsTable(m) {
    const showCats = m.settings.categories.length > 0;
    const head = h('tr', {}, h('th', { scope: 'col', class: 'gb-sticky gb-corner' }, 'Student'),
      m.assignments.map((a) => h('th', { scope: 'col', class: 'gb-col' }, h('span', { class: 'gb-col__t' }, a.title || a.testCode),
        h('span', { class: 'gb-col__s' }, (m.settings.categories.find((c) => c.id === m.settings.assignmentCategory[a.id]) || {}).name || (showCats ? 'Not counted' : ''), a.dueAt ? ` due ${new Date(a.dueAt).toLocaleDateString()}` : ''))),
      showCats ? m.categories.map((c) => h('th', { scope: 'col', class: 'gb-col gb-col--sum' }, h('span', { class: 'gb-col__t' }, c.name), h('span', { class: 'gb-col__s' }, `${c.weight}%${c.dropLowest ? `, drop ${c.dropLowest}` : ''}`))) : null,
      h('th', { scope: 'col', class: 'gb-col gb-col--sum' }, 'Total'), h('th', { scope: 'col', class: 'gb-col gb-col--sum' }, 'Letter'));
    const rows = m.students.map((st) => h('tr', { dataset: { testid: `gb-row-${st.email}` } },
      h('th', { scope: 'row', class: 'gb-sticky' }, h('a', { class: 'hub-link', href: studentHref(st.email) }, nameOf(st))),
      m.assignments.map((a) => {
        const c = st.cells[a.id];
        const mk = marker(c);
        const text = c.state === 'excused' ? 'EX' : c.pct === null ? '—' : fmt(c.pct);
        return h('td', { class: 'gb-td' }, h('button', {
          type: 'button', class: `gb-cell${mk ? ` gb-cell--${mk.mod}` : ''}${c.overridden ? ' is-edited' : ''}`, dataset: { testid: `gb-cell-${st.email}-${a.id}`, state: c.state },
          'aria-label': `${nameOf(st)}, ${a.title || a.testCode}: ${c.state === 'excused' ? 'excused' : c.pct === null ? 'no score' : fmt(c.pct)}${mk ? `, ${mk.text}` : ''}${c.overridden ? ', edited' : ''}. Edit`,
          on: { click: () => editCell(st, a) },
        }, h('span', { class: 'gb-cell__v' }, text),
        mk ? h('span', { class: 'gb-cell__m' }, icon(mk.icon, { size: 12 }), mk.text) : null,
        c.overridden && c.state !== 'excused' ? h('span', { class: 'gb-cell__m' }, icon('pen', { size: 12 }), 'Edited') : null));
      }),
      showCats ? m.categories.map((c) => h('td', { class: 'gb-sum' }, st.categories[c.id].avg === null ? '—' : fmt(st.categories[c.id].avg))) : null,
      h('td', { class: 'gb-sum gb-total', dataset: { testid: `gb-total-${st.email}` } }, st.total === null ? '—' : fmt(st.total)),
      h('td', { class: 'gb-sum' }, st.letter ? h('span', { class: `grade grade--${st.letter[0].toLowerCase()} grade--${gradeClass(st.letter)}`, title: `Grade ${st.letter}`, 'aria-label': `Grade ${st.letter}`, dataset: { testid: `gb-letter-${st.email}`, grade: st.letter } }) : '—')));
    return h('div', { class: 'gb-wrap', tabindex: '0', role: 'region', 'aria-label': 'Gradebook table' }, h('table', { class: 'gb-table' }, h('thead', {}, head), h('tbody', {}, rows)));
  }

  function standardsTable(m) {
    const name = tagNameFn();
    const ids = [...new Set(m.students.flatMap((s) => s.standards.map((t) => t.id)))].sort((a, b) => name(a).localeCompare(name(b)));
    if (!ids.length) return h('p', { class: 'notice notice--info', dataset: { testid: 'gb-no-standards' } }, icon('info'), h('span', {}, 'No tagged questions have been answered yet. Tag questions in the builder to grade by standard.'));
    const head = h('tr', {}, h('th', { scope: 'col', class: 'gb-sticky gb-corner' }, 'Student'), ids.map((id) => h('th', { scope: 'col', class: 'gb-col' }, h('span', { class: 'gb-col__t' }, name(id)))),
      h('th', { scope: 'col', class: 'gb-col gb-col--sum' }, 'Overall (0-4)'));
    const rows = m.students.map((st) => h('tr', { dataset: { testid: `gb-row-${st.email}` } },
      h('th', { scope: 'row', class: 'gb-sticky' }, h('a', { class: 'hub-link', href: studentHref(st.email) }, nameOf(st))),
      ids.map((id) => {
        const t = st.standards.find((x) => x.id === id);
        return h('td', { class: 'gb-td' }, t ? h('span', { class: `gb-level gb-level--${t.level}`, dataset: { testid: `gb-std-${st.email}-${id}` } }, h('strong', {}, String(t.level)), ` ${LEVEL_NAMES[t.level]}`, h('span', { class: 'gb-cell__m' }, fmt(t.percent))) : '—');
      }),
      h('td', { class: 'gb-sum gb-total', dataset: { testid: `gb-overall-${st.email}` } }, st.standardsOverall === null ? '—' : `${st.standardsOverall} ${LEVEL_NAMES[Math.round(st.standardsOverall)] || ''}`.trim())));
    return h('div', { class: 'gb-wrap', tabindex: '0', role: 'region', 'aria-label': 'Standards table' }, h('table', { class: 'gb-table' }, h('thead', {}, head), h('tbody', {}, rows)));
  }

  /* ------------------------------------------------------------ data */
  async function ensureTests() {
    if (S.settings.mode !== 'standards') return;
    for (const code of new Set(S.assignments.map((a) => a.testCode))) {
      if (S.tests[code] !== undefined) continue;
      try { S.tests[code] = (await loadTest(code, { config: ctx.config, includeDrafts: true })).test; } catch { S.tests[code] = null; }
    }
  }

  async function selectClass(id) {
    S.classId = id; S.notice = '';
    save(LAST_CLASS, id);
    mount(body, skeleton(4));
    const [asg, gb] = await Promise.all([adminCall('listAssignments', { classId: id }, { gasUrl }), getGradebook(id, { gasUrl })]);
    if (!alive || S.classId !== id) return;
    if (!asg.ok) { mount(body, h('p', { class: 'notice notice--error' }, icon('alert'), h('span', {}, asg.error))); return; }
    if (!gb.ok) { mount(body, h('p', { class: 'notice notice--error' }, icon('alert'), h('span', {}, gb.error))); return; }
    S.assignments = (asg.data.assignments || []).filter((a) => a.classId === id);
    S.settings = gb.data.settings; S.overrides = gb.data.overrides;
    if (gb.local && gb.notice) S.notice = gb.notice;
    const codes = [...new Set(S.assignments.map((a) => a.testCode))];
    const results = await Promise.all(codes.map((testCode) => fetchResults({ gasUrl, testCode })));
    if (!alive || S.classId !== id) return;
    S.rows = results.flatMap((r) => (r.ok ? r.rows : [])).map(normalizeRow);
    await ensureTests();
    compute(); draw();
  }

  (async () => {
    const r = await adminCall('listClasses', {}, { gasUrl });
    if (!alive) return;
    if (!r.ok) { mount(body, h('p', { class: 'notice notice--error' }, icon('alert'), h('span', {}, r.error))); return; }
    S.classes = r.data.classes || [];
    if (!S.classes.length) { mount(body, emptyState('user', 'No classes yet', 'Create a class and assign a test to start a gradebook.', 'gb-no-classes')); return; }
    const last = load(LAST_CLASS, '');
    await selectClass(S.classes.some((c) => c.id === last) ? last : S.classes[0].id);
  })();
  return () => { alive = false; };
}
