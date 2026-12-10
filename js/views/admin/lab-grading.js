// Admin > Labs > Results: who handed in, then one student's notebook (their group's shared sections and their own) with the calculation
// checks recomputed from the student's own data, the contribution log, a rubric to score, feedback, and release to the student.
// Contract testids: lab-results, lab-students, lab-student-<email>, lab-notebook, lab-grade-calc-summary, lab-rubric-<id>, lab-feedback,
// lab-grade-total, lab-grade-save, lab-grade-release, lab-grade-return, lab-grade-status, lab-view-simulated.

import { h, mount, icon, toast, richText, renderMath } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { gradeQuestion, formatAnswer } from '../../lib/grading.js';
import { preloadQuestionTypes } from '../../lib/qtypes/registry.js';
import { chartSvgWithFit } from '../lab.js';
import * as L from '../../lib/lab.js';
import * as api from '../../lib/lab-api.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
const STATE = { working: 'Working', submitted: 'Handed in', returned: 'Returned' };

export function renderLabResults(host, ctx, { code, onBack, isAlive = () => true }) {
  ensureCss('lab'); ensureCss('qtypes');
  const opts = { gasUrl: ctx.config.GAS_WEB_APP_URL };
  const say = (m, type = 'info') => toast(m, { type });
  const back = (fn, label) => h('div', { class: 'lb-bar' }, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', on: { click: fn } }, icon('left', { size: 14 }), ` ${label}`));
  mount(host, back(onBack, 'All labs'), h('p', { class: 'muted', role: 'status' }, 'Loading results'));
  load();

  async function load() {
    const r = await api.labResults({ code }, opts);
    if (!isAlive()) return;
    if (!r.ok) { mount(host, back(onBack, 'All labs'), h('p', { class: 'gd-warn', role: 'alert' }, api.friendlyError(r.error))); return; }
    const { students, rubric } = r.data;
    const rows = students.map((s) => h('tr', { dataset: { testid: `lab-student-row-${s.email}` } },
      h('td', {}, s.name || s.email, s.name ? h('div', { class: 'muted' }, s.email) : null), h('td', {}, s.groupId || ''), h('td', {}, STATE[s.status] || s.status),
      h('td', {}, s.submittedAt ? when(s.submittedAt) : ''), h('td', {}, s.auto && s.auto.possible ? `${s.auto.earned} of ${s.auto.possible}` : ''),
      h('td', {}, s.graded ? `${s.total} of ${s.possible}${s.released ? ' (released)' : ''}` : ''),
      h('td', {}, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: `lab-student-${s.email}` }, on: { click: () => openStudent(s) } }, s.status === 'working' ? 'View notebook' : 'Open and grade'))));
    mount(host, back(onBack, 'All labs'), h('section', { class: 'lb', dataset: { testid: 'lab-results' } }, h('h1', { class: 'adm-h2', 'data-view-title': '', tabindex: '-1' }, `Results for ${code}`),
      students.length ? h('div', { class: 'lb-card lb-wrap', dataset: { testid: 'lab-students' } }, h('table', { class: 'lb-table' },
        h('thead', {}, h('tr', {}, ['Student', 'Group', 'Status', 'Handed in', 'Calculations (auto)', 'Grade', ''].map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows)))
        : h('p', { class: 'muted' }, 'No students have started this lab yet.'),
      rubric.length ? null : h('p', { class: 'lab-note' }, 'This lab has no rubric, so there is nothing to score.')));
  }

  async function openStudent(s) {
    mount(host, back(load, 'All students'), h('p', { class: 'muted', role: 'status' }, 'Loading notebook'));
    const r = await api.labNotebook({ code, email: s.email }, opts);
    if (!isAlive()) return;
    if (!r.ok) { mount(host, back(load, 'All students'), h('p', { class: 'gd-warn', role: 'alert' }, api.friendlyError(r.error))); return; }
    const lab = L.normalizeLab(r.data.lab);
    await Promise.resolve(preloadQuestionTypes(L.allQuestions(lab))).catch(() => {});
    if (!isAlive()) return;
    paintStudent(s, lab, r.data);
  }

  function paintStudent(s, lab, nb) {
    const val = (id) => (isObj(nb.sections[id]?.value) ? nb.sections[id].value : {});
    const data = L.dataSection(lab);
    const cells = data && isObj(val(data.id).cells) ? val(data.id).cells : {};
    const card = (title, ...kids) => h('section', { class: 'lab-card' }, h('h2', { class: 'lab-h2' }, title), ...kids);
    const parts = [];
    let calcCheck = null;
    for (const sec of lab.sections) {
      const v = val(sec.id);
      if (sec.kind === 'purpose') parts.push(card(sec.title, richText(sec.text, 'p', 'lab-purpose')));
      if (sec.kind === 'prelab' || sec.kind === 'safety') {
        const a = isObj(v.answers) ? v.answers : {};
        parts.push(card(sec.title, sec.kind === 'safety' ? h('p', { class: 'lab-result', dataset: { testid: 'lab-view-safety' } }, v.passed ? `Passed after ${v.attempts || 1} attempt${(v.attempts || 1) === 1 ? '' : 's'}.` : 'Not passed yet.') : null,
          h('ul', { class: 'lab-loglist' }, sec.questions.map((q) => h('li', {}, `${q.text} Answer: ${formatAnswer(q, a[q.id])} ${gradeQuestion(q, a[q.id]).isCorrect ? '(correct)' : '(not correct)'}`)))));
      }
      if (sec.kind === 'procedure') parts.push(card(sec.title, h('p', {}, `${(Array.isArray(v.done) ? v.done.filter(Boolean).length : 0)} of ${sec.steps.length} steps ticked off.`)));
      if (sec.kind === 'data') {
        const check = L.checkData(sec, cells);
        const photos = [1, 2, 3, 4].map((n) => val(L.photoSlot(sec.id, n))).filter((p) => p.url);
        parts.push(card(sec.title, v.simulated ? h('p', { class: 'lab-note', dataset: { testid: 'lab-view-simulated' } }, 'This table was filled with simulated data.') : null,
          h('div', { class: 'lab-tablewrap' }, h('table', { class: 'lab-table' }, h('thead', {}, h('tr', {}, h('th', {}, sec.rowLabel), sec.columns.map((c) => h('th', {}, `${c.label}${c.unit ? ` (${c.unit})` : ''}`)))),
            h('tbody', {}, Array.from({ length: sec.trials }, (_, r) => h('tr', {}, h('th', { scope: 'row' }, `${sec.rowLabel} ${r + 1}`), sec.columns.map((c) => h('td', {}, String(cells[r]?.[c.id] ?? '')))))))),
          h('p', { class: 'muted' }, `${check.filled} of ${check.total} readings filled in. ${check.warnings.length ? `${check.warnings.length} with the wrong number of decimals or significant figures.` : 'Precision is consistent.'}`),
          photos.length ? h('div', { class: 'lab-photolist' }, photos.map((p, i) => h('figure', { class: 'lab-photo' }, h('img', { src: p.url, alt: p.caption || `Photo ${i + 1}` }), p.caption ? h('figcaption', {}, p.caption) : null))) : null));
      }
      if (sec.kind === 'calculations' && data) {
        calcCheck = L.checkCalculations(sec, data, cells, v.answers);
        parts.push(card(sec.title, h('p', { class: 'lab-result', dataset: { testid: 'lab-grade-calc-summary' } }, `${calcCheck.earned} of ${calcCheck.possible} answers match this student's own data${calcCheck.steps.some((x) => x.rows.some((r) => r.status === 'consistent')) ? ' (some only after an earlier slip)' : ''}.`),
          h('div', { class: 'lab-tablewrap' }, h('table', { class: 'lab-table' }, h('thead', {}, h('tr', {}, ['Step', 'Answer', 'Check', 'From their data', 'From their earlier answers'].map((t) => h('th', {}, t)))),
            h('tbody', {}, calcCheck.steps.flatMap((st) => st.rows.map((r) => h('tr', { dataset: { status: r.status } }, h('td', {}, `${st.label}${r.trial ? `, ${data.rowLabel.toLowerCase()} ${r.trial}` : ''}`),
              h('td', {}, r.value === null ? '' : `${r.value}${st.unit ? ` ${st.unit}` : ''}`), h('td', {}, L.statusText(r.status)), h('td', {}, r.expected ?? ''), h('td', {}, r.status === 'consistent' ? (r.expectedCarried ?? '') : '')))))))));
      }
      if (sec.kind === 'graph' && data) {
        const pts = L.graphPoints(sec, data, cells);
        const frame = h('div', { class: 'q-graph__frame lab-graph' });
        if (pts.length >= 2) {
          const chart = L.graphChart(sec, data, pts);
          const f = sec.bestFit ? L.bestFit(pts) : null;
          frame.innerHTML = chartSvgWithFit(chart, pts, f);
          parts.push(card(sec.title, frame, f ? h('p', {}, `Slope ${f.slope}, intercept ${f.intercept}, R squared ${f.r2}.`) : null));
        } else parts.push(card(sec.title, h('p', { class: 'muted' }, 'Not enough data to graph.')));
      }
      if (sec.kind === 'conclusion') {
        const a = isObj(v.answers) ? v.answers : {};
        parts.push(card(sec.title, ...sec.prompts.map((p) => h('div', {}, richText(p.text, 'p', 'lab-qtext'), h('p', { class: 'lab-answer', dataset: { testid: `lab-view-concl-${p.id}` } }, String(a[p.id] || 'No answer'))))));
      }
    }
    const log = nb.log || [];
    if (log.length) parts.push(h('details', { class: 'lab-card lab-log' }, h('summary', {}, 'Who changed what in the group notebook'), h('ul', { class: 'lab-loglist' }, log.map((e) => h('li', {}, `${when(e.at)} ${e.name || e.email}: ${e.summary}`)))));

    /* grading form */
    const sub = nb.submission;
    const inputs = {};
    const total = h('strong', { dataset: { testid: 'lab-grade-total' } });
    const sum = () => { const g = L.normalizeGrades(lab, Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value]))); total.textContent = `${g.total} of ${g.possible} (${g.percent}%)`; return g; };
    const feedback = h('textarea', { class: 'textarea', rows: 3, 'aria-label': 'Feedback for the student', dataset: { testid: 'lab-feedback' } });
    feedback.value = sub?.feedback || '';
    const statusEl = h('p', { class: 'muted', role: 'status', dataset: { testid: 'lab-grade-status' } }, sub?.gradedAt ? `Graded${sub.released ? ' and released' : ', not released yet'}.` : '');
    const save = async (release) => {
      const g = sum();
      const r = await api.labGrade({ code, email: s.email, grades: g.grades, feedback: feedback.value, release }, opts);
      if (!r.ok) { say(api.friendlyError(r.error), 'error'); return; }
      statusEl.textContent = release ? 'Graded and released to the student.' : 'Grade saved. The student cannot see it until you release it.';
      say(release ? 'Grade released' : 'Grade saved', 'success');
    };
    const form = sub ? h('section', { class: 'lab-card', dataset: { testid: 'lab-grading' } }, h('h2', { class: 'lab-h2' }, 'Grade'),
      calcCheck ? h('p', { class: 'muted' }, `Calculation check: ${calcCheck.earned} of ${calcCheck.possible} match the student's data. Use it when you score the rubric.`) : null,
      ...lab.rubric.map((r) => h('div', { class: 'lb-score' }, h('label', { for: `lab-rb-${r.id}` }, `${r.label} (out of ${r.points})`),
        (() => { const el = h('input', { class: 'input', id: `lab-rb-${r.id}`, type: 'number', min: 0, max: r.points, step: 0.5, dataset: { testid: `lab-rubric-${r.id}` }, on: { input: sum } }); el.value = sub.grades?.[r.id] ?? ''; inputs[r.id] = el; return el; })())),
      h('p', {}, 'Total: ', total), h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Feedback'), feedback),
      h('div', { class: 'lb-bar' }, h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'lab-grade-save' }, on: { click: () => save(false) } }, 'Save grade'),
        h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'lab-grade-release' }, on: { click: () => save(true) } }, 'Save and release'),
        sub.status === 'submitted' ? h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'lab-grade-return' }, on: { click: async () => { const r = await api.labReturn({ code, email: s.email }, opts); if (r.ok) { say('Returned to the student', 'success'); load(); } else say(api.friendlyError(r.error), 'error'); } } }, 'Return for changes') : null),
      statusEl) : h('p', { class: 'lab-note' }, 'This student has not handed the notebook in, so it cannot be graded yet.');
    mount(host, back(load, 'All students'), h('div', { class: 'lb-notebook', dataset: { testid: 'lab-notebook' } }, h('h1', { class: 'adm-h2', 'data-view-title': '', tabindex: '-1' }, `${s.name || s.email}${nb.group ? `, ${nb.group.name}` : ''}`), form, ...parts));
    if (sub) sum();
    renderMath(host);
  }
}
