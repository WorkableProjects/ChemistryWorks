// Student lab notebook (?view=lab&code=<CODE>): purpose, pre-lab, safety check, procedure, data table, calculations that are
// checked against the student's own data, a graph drawn from the data, and a conclusion. In a lab with groups the procedure, data
// and graph are one shared notebook per group (every edit is logged with who and when) and the rest is individual.
// Work is kept on this device first and saved to the backend a moment after each edit; the screen says which.
//
// Section values (what is saved):
//   prelab, safety   { answers: { questionId: answer }, passed?: bool (safety), attempts?: n }
//   procedure        { done: [bool] }
//   data             { cells: { rowIndex: { columnId: 'typed text' } }, simulated?: bool }
//   data~p1..p4      { url: 'data:image/...', caption }
//   calculations     { answers: { stepId: { all: 'text' } | { rowIndex: 'text' } } }
//   conclusion       { answers: { promptId: 'text' } }
// Contract testids: lab, lab-title, lab-save-status, lab-progress, lab-section-<id>, lab-safety-check, lab-safety-result,
// lab-prelab-check, lab-prelab-result, lab-data-locked, lab-cell-<row>-<column>, lab-data-status, lab-simulate, lab-photo-add,
// lab-photo-<n>, lab-calc-<step>-<key>, lab-calc-result-<step>-<key>, lab-calc-summary, lab-graph, lab-graph-fit,
// lab-concl-<prompt>, lab-submit, lab-blockers, lab-submitted, lab-grade, lab-group, lab-group-code, lab-group-input, lab-group-join,
// lab-needs-group, lab-conflict, lab-log, lab-code-input, lab-code-submit, lab-list-<code>, lab-error.

import { h, mount, icon, toast, appHeader, userBadge, richText, renderMath, openModal } from '../ui.js';
import { ensureCss } from '../lib/css-loader.js';
import { getUser } from '../lib/auth.js';
import { preloadQuestionTypes } from './qtypes/registry.js';
import { buildWidget } from './runner/widgets.js';
import { chartSvg, chartRange, toPx } from '../lib/qtypes/graph.js';
import { gradeQuestion } from '../lib/grading.js';
import * as L from '../lib/lab.js';
import * as api from '../lib/lab-api.js';

/** Stylesheets this view needs; app.js loads them before the first render (js/lib/css-loader.js). */
export const styles = ['qtypes', 'lab'];

const POLL_MS = 10000;
const SAVE_DELAY = 900;
const PHOTO_BUDGET = 30000;
const clock = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * A picture as a small inline data URL under `budget` characters. image-upload.js reads the file through a blob: URL, which the page's
 * CSP (img-src 'self' data: https:) blocks, so the file is read as a data URL here instead.
 */
async function photoDataUrl(file, budget = PHOTO_BUDGET) {
  if (!file || !/^image\//.test(file.type || '')) throw new Error('Choose a picture file (PNG, JPG, GIF or WebP).');
  const src = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(new Error('That file could not be read.')); r.readAsDataURL(file); });
  const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('That file is not a picture this browser can open.')); i.src = src; });
  let scale = Math.min(1, 1200 / Math.max(img.naturalWidth || 800, img.naturalHeight || 600));
  const canvas = document.createElement('canvas');
  const c2d = canvas.getContext('2d');
  for (let pass = 0; pass < 8; pass++) {
    canvas.width = Math.max(1, Math.round((img.naturalWidth || 800) * scale)); canvas.height = Math.max(1, Math.round((img.naturalHeight || 600) * scale));
    c2d.fillStyle = 'white'; c2d.fillRect(0, 0, canvas.width, canvas.height); c2d.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const q of [0.82, 0.68, 0.54, 0.42]) {
      const url = canvas.toDataURL('image/jpeg', q);
      if (url.length <= budget) return url;
    }
    scale *= 0.75;
  }
  throw new Error('This picture is too detailed to store. Use a smaller picture.');
}

/** The graph as SVG text (graph.js escapes every label) with the best-fit line drawn over the points. */
export function chartSvgWithFit(chart, points, fit) {
  let svg = chartSvg(chart, { series: false, points, label: `Graph of ${chart.yLabel} against ${chart.xLabel}` });
  if (fit) {
    const r = chartRange(chart);
    const [x1, y1] = toPx(r, r.xMin, fit.slope * r.xMin + fit.intercept);
    const [x2, y2] = toPx(r, r.xMax, fit.slope * r.xMax + fit.intercept);
    svg = svg.replace('</svg>', `<line class="lab-fitline" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/></svg>`);
  }
  return svg;
}

async function bundledLab(code) {
  try {
    const r = await fetch(`data/templates/labs/${encodeURIComponent(code)}.json`);
    return r.ok ? L.normalizeLab(await r.json()) : null;
  } catch { return null; }
}

export function render(root, ctx, params = {}) {
  ensureCss('qtypes'); ensureCss('lab');
  const user = getUser() || (params.lab ? { name: 'Preview', email: 'preview@local' } : null); // a teacher's preview needs no student sign-in
  let alive = true;
  const cleanups = [];
  const header = appHeader({ title: 'Lab notebook', onHome: () => ctx.navigate('landing'), right: user && getUser() ? [userBadge(user)] : null });
  const body = h('main', { class: 'lab', dataset: { testid: 'lab' } });
  mount(root, header, body);
  const code = L.normalizeLab({ code: params.code || new URLSearchParams(location.search).get('code') || '' }).code;
  if (!user) { body.append(h('p', { class: 'lab-note', role: 'alert' }, 'Sign in to open a lab notebook.')); return () => {}; }
  if (!code && !params.lab) { pickLab(); } else { open(); }
  return () => { alive = false; cleanups.forEach((f) => f()); };

  /* ---------------------------------------------------------------- no code: enter one, or pick from the list */
  async function pickLab() {
    const input = h('input', { class: 'input', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', 'aria-label': 'Lab code', placeholder: 'Lab code', dataset: { testid: 'lab-code-input' } });
    const err = h('p', { class: 'field-error', role: 'alert' });
    const go = () => { const c = input.value.trim(); if (!c) { err.textContent = 'Enter the lab code from your teacher.'; input.focus(); return; } ctx.navigate('lab', { code: c }); };
    const list = h('ul', { class: 'lab-list', dataset: { testid: 'lab-list' } });
    mount(body, h('h1', { class: 'lab-title', 'data-view-title': '', tabindex: '-1' }, 'Lab notebooks'),
      h('form', { class: 'lab-codeform', on: { submit: (e) => { e.preventDefault(); go(); } } }, input,
        h('button', { class: 'btn btn--primary', type: 'submit', dataset: { testid: 'lab-code-submit' } }, 'Open'), err), list);
    const r = await api.labMyList({}, { gasUrl: ctx.config.GAS_WEB_APP_URL });
    if (!alive || !r.ok || !r.data.labs.length) return;
    mount(list, ...r.data.labs.map((l) => h('li', {}, h('button', { class: 'btn btn--ghost lab-list__btn', type: 'button', dataset: { testid: `lab-list-${l.code}` }, on: { click: () => ctx.navigate('lab', { code: l.code }) } },
      h('strong', {}, l.title), h('span', { class: 'muted' }, l.submission ? (l.submission.released ? ' Graded' : ' Handed in') : l.status === 'closed' ? ' Closed' : '')))));
  }

  /* ---------------------------------------------------------------- load */
  async function open() {
    mount(body, h('p', { role: 'status', 'aria-busy': 'true' }, 'Opening the lab'));
    const gasUrl = ctx.config.GAS_WEB_APP_URL;
    let lab = null; let mode = 'backend'; let server = null;
    if (params.lab) { lab = L.normalizeLab(params.lab); mode = 'preview'; }
    else {
      const r = gasUrl ? await api.labGet({ code }, { gasUrl }) : { ok: false, unavailable: true, error: 'no_backend_url' };
      if (!alive) return;
      if (r.ok) { lab = L.normalizeLab(r.data.lab); server = r.data; }
      else if (r.unavailable || r.error === 'unknown_action' || r.error === 'no_backend_url') {
        lab = await bundledLab(code);
        mode = 'offline';
        if (!lab) { fail(r.error === 'unknown_action' ? 'unknown_action' : 'not_found'); return; }
      } else { fail(r.error); return; }
    }
    if (!alive) return;
    await Promise.resolve(preloadQuestionTypes(L.allQuestions(lab, [...L.QUESTION_KINDS]))).catch(() => {});
    if (!alive) return;
    notebook(lab, mode, server);
  }

  function fail(code2) {
    mount(body, h('div', { class: 'lab-card', dataset: { testid: 'lab-error' } }, h('h1', { class: 'lab-title', 'data-view-title': '', tabindex: '-1' }, 'This lab cannot open'),
      h('p', {}, api.friendlyError(code2) || 'Something went wrong. Try again in a moment.'),
      h('button', { class: 'btn btn--ghost', type: 'button', on: { click: () => ctx.navigate('lab', {}) } }, 'Enter another code')));
  }

  /* ---------------------------------------------------------------- the notebook */
  function notebook(lab0, mode, server) {
    // Groups need the backend: a preview or an offline notebook is worked alone, on this device.
    const lab = mode === 'backend' ? lab0 : { ...lab0, groups: false };
    const gasUrl = ctx.config.GAS_WEB_APP_URL;
    const email = user.email;
    const canSync = mode === 'backend';
    const data = L.dataSection(lab);
    const local = mode === 'preview' ? { sections: {}, pending: {} } : api.loadLocal(email, lab.code);
    const sections = {}; // id -> { value, version, by, byName, at }
    for (const [id, s] of Object.entries(local.sections)) if (isObj(s) && isObj(s.value)) sections[id] = { value: s.value, version: s.version || 0 };
    for (const [id, s] of Object.entries(server?.sections || {})) if (!local.pending[id]) sections[id] = s;
    const pending = { ...local.pending };
    const timers = {};
    const saved = {}; // id -> value last saved, for the contribution summary
    for (const [id, s] of Object.entries(sections)) saved[id] = JSON.parse(JSON.stringify(s.value));
    let group = server?.group || null;
    let log = server?.log || [];
    let submission = server?.submission || null;
    let closed = server?.status === 'closed';
    let lastSeen = server?.now || '';
    let syncState = canSync ? 'saved' : mode === 'preview' ? 'preview' : 'device';
    const refreshers = [];
    const locked = () => !!(submission && submission.status === 'submitted');
    const value = (id) => (isObj(sections[id]?.value) ? sections[id].value : {});
    const valuesMap = () => Object.fromEntries(lab.sections.map((s) => [s.id, value(s.id)]));
    const sharedHere = (s) => L.scopeOf(lab, s) === 'group';
    const progress = () => L.labProgress(lab, valuesMap());
    const safetyOk = () => !L.sectionsOf(lab, 'safety').length || progress().safetyPassed;
    const needsGroup = (s) => sharedHere(s) && !group;

    /* ---- saving */
    const status = h('span', { class: 'lab-status', role: 'status', 'aria-live': 'polite', dataset: { testid: 'lab-save-status' } });
    const paintStatus = () => {
      status.textContent = { saved: 'Saved', saving: 'Saving', device: 'Saved on this device only', retry: 'Saved on this device. Will retry', preview: 'Preview: nothing is saved' }[syncState] || '';
      status.dataset.state = syncState;
    };
    const keepLocal = () => { if (mode !== 'preview') api.saveLocal(email, lab.code, { sections: Object.fromEntries(Object.entries(sections).map(([id, s]) => [id, { value: s.value, version: s.version }])), pending }); };
    const conflictBox = h('div', { class: 'lab-conflict', hidden: true, role: 'status', dataset: { testid: 'lab-conflict' } });

    async function flush(id, summary) {
      clearTimeout(timers[id]); delete timers[id];
      if (!pending[id] || !canSync || locked()) { if (!canSync) syncState = mode === 'preview' ? 'preview' : 'device'; paintStatus(); return; }
      syncState = 'saving'; paintStatus();
      const sec = lab.sections.find((s) => s.id === id || id.startsWith(`${s.id}~`));
      const before = saved[id];
      const res = await api.labSave({ code: lab.code, sectionId: id, value: sections[id].value, baseVersion: sections[id].version || 0,
        summary: summary || L.summarizeChange(L.parsePhotoSlot(id) ? 'photo' : sec?.kind, before, sections[id].value) }, { gasUrl });
      if (!alive) return;
      if (res.ok) {
        sections[id].version = res.data.version; saved[id] = JSON.parse(JSON.stringify(sections[id].value));
        delete pending[id];
        if (res.data.conflict) {
          const p = res.data.previous || {};
          conflictBox.hidden = false;
          conflictBox.textContent = `${p.name || p.by || 'Someone in your group'} also changed ${sec?.title || 'this section'} at ${clock(p.at)}. Your version was saved over theirs. Check the table before you go on.`;
        }
        syncState = Object.keys(pending).length ? 'saving' : 'saved';
      } else if (res.error === 'already_submitted' || res.error === 'closed' || res.error === 'safety_required' || res.error === 'no_group') {
        delete pending[id]; syncState = 'saved'; toast(api.friendlyError(res.error), { type: 'warning' });
        if (res.error === 'closed') { closed = true; repaintAll(); }
      } else syncState = 'retry';
      keepLocal(); paintStatus();
    }
    const edit = (id, next, { summary, now = false } = {}) => {
      sections[id] = { ...(sections[id] || {}), value: next };
      pending[id] = true; keepLocal();
      if (!canSync) { syncState = mode === 'preview' ? 'preview' : 'device'; paintStatus(); }
      else { syncState = 'saving'; paintStatus(); clearTimeout(timers[id]); timers[id] = setTimeout(() => flush(id, summary), now ? 0 : SAVE_DELAY); }
      paintProgress();
    };

    /* ---- header, group, progress */
    const progressEl = h('p', { class: 'lab-progress', dataset: { testid: 'lab-progress' } });
    const paintProgress = () => { const p = progress(); progressEl.textContent = `${p.doneCount} of ${p.total} sections complete`; paintSubmit(); refreshers.forEach((f) => f.onProgress?.()); };
    const groupBox = h('section', { class: 'lab-card lab-group', hidden: !lab.groups, 'aria-label': 'Lab group', dataset: { testid: 'lab-group' } });
    function paintGroup() {
      if (!lab.groups) return;
      if (group) {
        mount(groupBox, h('h2', { class: 'lab-h2' }, icon('user', { size: 18 }), ` ${group.name}`),
          h('p', {}, `Members: ${group.emails.join(', ')}`),
          h('p', { class: 'muted' }, 'Share this code so a classmate can join: ', h('strong', { class: 'lab-code', dataset: { testid: 'lab-group-code' } }, group.joinCode)),
          h('p', { class: 'muted' }, 'The procedure, data and graph are shared by your group. Pre-lab, safety, calculations and the conclusion are yours alone.'));
        return;
      }
      const input = h('input', { class: 'input', type: 'text', autocomplete: 'off', autocapitalize: 'characters', 'aria-label': 'Group code', placeholder: 'Group code', dataset: { testid: 'lab-group-input' } });
      const msg = h('p', { class: 'field-error', role: 'alert' });
      const join = h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'lab-group-join' }, on: { click: async () => {
        join.disabled = true; msg.textContent = '';
        const r = await api.labJoinGroup({ code: lab.code, groupCode: input.value }, { gasUrl });
        join.disabled = false;
        if (!alive) return;
        if (!r.ok) { msg.textContent = api.friendlyError(r.error) || 'Could not join. Try again.'; return; }
        group = r.data.group; paintGroup(); poll(true); repaintAll();
      } } }, 'Join group');
      mount(groupBox, h('h2', { class: 'lab-h2' }, icon('user', { size: 18 }), ' Join your lab group'),
        h('p', {}, 'Your teacher gave your group a code. Enter it to share the data table with your group.'), h('div', { class: 'lab-row' }, input, join), msg);
    }
    const logBox = h('details', { class: 'lab-card lab-log', hidden: true, dataset: { testid: 'lab-log' } });
    function paintLog() {
      logBox.hidden = !group || !log.length;
      if (logBox.hidden) return;
      mount(logBox, h('summary', {}, 'Who changed what'), h('ul', { class: 'lab-loglist' }, log.map((e) => h('li', {}, `${clock(e.at)} ${e.name || e.email}: ${e.summary}`))));
    }

    /* ---- section cards */
    const cards = {};
    function card(sec, content, { lockedMsg, testid } = {}) {
      const done = progress().sections[sec.id]?.done;
      const badge = h('span', { class: ['pill', done ? 'pill--success' : 'pill--muted'], dataset: { testid: `lab-done-${sec.id}` } }, done ? 'Done' : 'To do');
      const el = h('section', { class: 'lab-card', 'aria-labelledby': `lab-h-${sec.id}`, dataset: { testid: testid || `lab-section-${sec.id}`, kind: sec.kind } },
        h('div', { class: 'lab-card__head' }, h('h2', { class: 'lab-h2', id: `lab-h-${sec.id}` }, sec.title), sec.kind === 'purpose' ? null : badge),
        sec.intro ? richText(sec.intro, 'p', 'lab-intro') : null, lockedMsg ? lockedMsg : content);
      cards[sec.id] = { el, badge };
      return el;
    }
    const lockNote = (text, testid) => h('p', { class: 'lab-locked', dataset: { testid } }, icon('lock', { size: 16 }), ` ${text}`);

    function widgetList(sec, answerBox) {
      const answers = () => (isObj(value(sec.id).answers) ? value(sec.id).answers : {});
      const list = h('div', { class: 'lab-questions' });
      sec.questions.forEach((q, i) => {
        let w = null;
        const qa = {
          get: (qid) => answers()[qid],
          set: (qid, v) => {
            const next = { ...value(sec.id), answers: { ...answers(), [qid]: v } };
            if (sec.kind === 'safety') next.passed = false;
            edit(sec.id, next); w?.refresh(answers()[qid]);
          },
        };
        w = buildWidget(q, qa);
        const mark = h('p', { class: 'lab-qmark', role: 'status', dataset: { testid: `lab-mark-${q.id}` } });
        list.append(h('div', { class: 'lab-question', dataset: { testid: `lab-q-${q.id}` } }, h('p', { class: 'lab-qtext' }, h('span', { class: 'tnum' }, `${i + 1}. `), richText(q.text, 'span')), w.el, mark));
        queueMicrotask(() => { w.refresh(answers()[q.id]); renderMath(list); });
        refreshers.push({ mark: (txt, ok) => { /* set by the check buttons */ }, q, markEl: mark });
      });
      return list;
    }
    const markFor = (qid) => refreshers.find((r) => r.q?.id === qid)?.markEl;

    function buildSafety(sec) {
      const result = h('p', { class: 'lab-result', role: 'status', dataset: { testid: 'lab-safety-result' } });
      const check = h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'lab-safety-check' }, on: { click: () => {
        const r = L.safetyResult({ sections: [sec] }, value(sec.id).answers);
        for (const q of sec.questions) { const m = markFor(q.id); if (m) m.textContent = r.wrong.includes(q.id) ? 'Not quite. Change your answer and check again.' : 'Correct'; }
        edit(sec.id, { ...value(sec.id), passed: r.passed, attempts: (value(sec.id).attempts || 0) + 1 }, { now: true, summary: r.passed ? 'passed the safety check' : 'tried the safety check' });
        result.textContent = r.passed ? 'Safety check passed. The data table is open.' : `${r.correct} of ${r.total} correct. Fix the marked questions and check again.`;
        result.dataset.passed = String(r.passed);
        repaintLocks();
      } } }, 'Check my answers');
      if (value(sec.id).passed) { result.textContent = 'Safety check passed. The data table is open.'; result.dataset.passed = 'true'; }
      return [widgetList(sec), h('div', { class: 'lab-row' }, check), result];
    }
    function buildPrelab(sec) {
      const result = h('p', { class: 'lab-result', role: 'status', dataset: { testid: 'lab-prelab-result' } });
      const check = h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'lab-prelab-check' }, on: { click: () => {
        const answers = value(sec.id).answers || {};
        const r = L.prelabResult({ sections: [sec] }, answers);
        for (const q of sec.questions) {
          const m = markFor(q.id);
          if (!m) continue;
          const ok = gradeQuestion(q, answers[q.id]).isCorrect;
          m.textContent = answers[q.id] === undefined ? 'Not answered' : ok ? 'Correct' : `Not quite. ${q.explanation || ''}`.trim();
        }
        result.textContent = `${r.correct} of ${r.total} correct`;
      } } }, 'Check my answers');
      return [widgetList(sec), h('div', { class: 'lab-row' }, check), result];
    }

    function buildProcedure(sec) {
      const done = () => (Array.isArray(value(sec.id).done) ? value(sec.id).done : []);
      const boxes = sec.steps.map((text, i) => {
        const cb = h('input', { type: 'checkbox', class: 'lab-check', 'aria-label': `Step ${i + 1} done`, dataset: { testid: `lab-step-${i}` }, on: { change: () => {
          const d = sec.steps.map((_, k) => (k === i ? cb.checked : !!done()[k]));
          edit(sec.id, { ...value(sec.id), done: d });
        } } });
        return { cb, row: h('li', { class: 'lab-step' }, h('label', { class: 'lab-step__label' }, cb, richText(text, 'span'))) };
      });
      const refresh = () => boxes.forEach((b, i) => { b.cb.checked = !!done()[i]; b.cb.disabled = locked() || needsGroup(sec); });
      refreshers.push({ id: sec.id, refresh }); refresh();
      return h('ol', { class: 'lab-steps' }, boxes.map((b) => b.row));
    }

    function buildData(sec) {
      const cellsOf = () => (isObj(value(sec.id).cells) ? value(sec.id).cells : {});
      const inputs = {};
      const hint = {};
      const statusLine = h('p', { class: 'lab-datastatus', role: 'status', dataset: { testid: 'lab-data-status' } });
      const warn = h('ul', { class: 'lab-warns' });
      const head = h('tr', {}, h('th', { scope: 'col' }, sec.rowLabel), sec.columns.map((c) => h('th', { scope: 'col' }, c.label, c.unit ? h('span', { class: 'lab-unit' }, ` (${c.unit})`) : null)));
      const rows = [];
      for (let r = 0; r < sec.trials; r++) {
        const tds = sec.columns.map((c) => {
          const msg = h('span', { class: 'lab-cellmsg', id: `lab-msg-${r}-${c.id}` });
          const inp = h('input', { class: 'input lab-cell', type: 'text', inputmode: c.type === 'number' ? 'decimal' : 'text', autocomplete: 'off', spellcheck: 'false',
            'aria-label': `${c.label}${c.unit ? ` in ${c.unit}` : ''}, ${sec.rowLabel.toLowerCase()} ${r + 1}`, 'aria-describedby': msg.id, dataset: { testid: `lab-cell-${r}-${c.id}` },
            on: { input: () => {
              const cells = JSON.parse(JSON.stringify(cellsOf()));
              cells[r] = { ...(cells[r] || {}), [c.id]: inp.value };
              edit(sec.id, { ...value(sec.id), cells }); paintCheck();
            }, blur: () => paintCheck(true) } });
          inputs[`${r}.${c.id}`] = inp; hint[`${r}.${c.id}`] = msg;
          return h('td', {}, inp, msg);
        });
        rows.push(h('tr', {}, h('th', { scope: 'row' }, `${sec.rowLabel} ${r + 1}`), tds));
      }
      function paintCheck(showHints) {
        const res = L.checkData(sec, cellsOf());
        statusLine.textContent = `${res.filled} of ${res.total} readings filled in`;
        mount(warn, ...res.warnings.map((w) => h('li', {}, `${sec.rowLabel} ${w.row + 1}: ${w.message}`)));
        for (const [k, el] of Object.entries(hint)) {
          const [r, cid] = [Number(k.split('.')[0]), k.split('.').slice(1).join('.')];
          const col = sec.columns.find((c) => c.id === cid);
          const t = String(cellsOf()[r]?.[cid] ?? '');
          const c = L.checkCell(col, t);
          el.textContent = showHints || document.activeElement !== inputs[k] ? (c.message || '') : '';
          inputs[k].setAttribute('aria-invalid', c.status === 'notnumber' ? 'true' : 'false');
          inputs[k].dataset.status = c.status;
        }
      }
      const refresh = () => {
        for (const [k, inp] of Object.entries(inputs)) {
          const [r, cid] = [Number(k.split('.')[0]), k.split('.').slice(1).join('.')];
          const t = String(cellsOf()[r]?.[cid] ?? '');
          if (document.activeElement !== inp && inp.value !== t) inp.value = t;
          inp.disabled = locked() || needsGroup(sec);
        }
        paintCheck();
        photos.refresh?.();
        simNote.hidden = !value(sec.id).simulated;
      };
      const simulate = L.canSimulate(lab) ? h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'lab-simulate' }, on: { click: () => {
        const m = openModal({ title: 'Use simulated data?', testid: 'lab-simulate-dialog',
          body: h('p', {}, 'Only use this if you missed the lab or are working remotely. The numbers are made up from typical results for this lab, and your teacher will see that the table is simulated. It replaces anything typed in the table.'),
          actions: [{ label: 'Cancel', variant: 'ghost', onClick: (close) => close() },
            { label: 'Fill the table', variant: 'primary', testid: 'lab-simulate-confirm', onClick: (close) => {
              edit(sec.id, { ...value(sec.id), cells: L.simulateData(lab, sec, email), simulated: true }, { now: true, summary: 'filled the table with simulated data' });
              refresh(); close();
            } }] });
        return m;
      } } }, icon('refresh', { size: 16 }), ' Use simulated data') : null;
      const photos = buildPhotos(sec);
      const simNote = h('p', { class: 'lab-note', dataset: { testid: 'lab-simulated-note' }, hidden: true }, 'This table was filled with simulated data.');
      refreshers.push({ id: sec.id, refresh: () => { refresh(); simNote.hidden = !value(sec.id).simulated; } });
      refresh(); simNote.hidden = !value(sec.id).simulated;
      return [h('div', { class: 'lab-tablewrap' }, h('table', { class: 'lab-table', dataset: { testid: 'lab-table' } }, h('caption', { class: 'sr-only' }, `${sec.title}: enter each reading with its units`),
        h('thead', {}, head), h('tbody', {}, rows))), statusLine, warn, simNote, simulate ? h('div', { class: 'lab-row' }, simulate) : null, photos.el];
    }

    function buildPhotos(sec) {
      const wrap = h('div', { class: 'lab-photos', hidden: sec.photos === false, dataset: { testid: 'lab-photos' } });
      const input = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', 'aria-label': 'Choose a photo', tabindex: '-1', dataset: { testid: 'lab-photo-file' } });
      const err = h('p', { class: 'field-error', role: 'alert' });
      const slots = [1, 2, 3, 4].map((n) => L.photoSlot(sec.id, n));
      const free = () => slots.findIndex((id) => !value(id).url);
      const add = h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'lab-photo-add' }, on: { click: () => input.click() } }, icon('upload', { size: 16 }), ' Add a photo of your setup or results');
      input.addEventListener('change', async () => {
        const f = input.files && input.files[0]; input.value = '';
        if (!f) return;
        err.textContent = '';
        try {
          const url = await photoDataUrl(f);
          const k = free();
          if (k < 0) { err.textContent = `You can add up to ${L.MAX_PHOTOS} photos.`; return; }
          edit(slots[k], { url, caption: '' }, { now: true, summary: 'added a photo' }); paint();
        } catch (e) { err.textContent = e.message || 'That picture could not be used.'; }
      });
      function paint() {
        const items = slots.map((id, i) => ({ id, i, v: value(id) })).filter((x) => x.v.url);
        add.disabled = locked() || needsGroup(sec) || items.length >= L.MAX_PHOTOS;
        mount(wrap, h('h3', { class: 'lab-h3' }, 'Photos'), h('div', { class: 'lab-photolist' }, items.map((x) => {
          const cap = h('input', { class: 'input', type: 'text', value: x.v.caption || '', 'aria-label': `Caption for photo ${x.i + 1}`, placeholder: 'Caption', disabled: locked(), dataset: { testid: `lab-photo-caption-${x.i + 1}` },
            on: { input: () => edit(x.id, { ...value(x.id), caption: cap.value }, { summary: 'edited a photo caption' }) } });
          return h('figure', { class: 'lab-photo', dataset: { testid: `lab-photo-${x.i + 1}` } }, h('img', { src: x.v.url, alt: x.v.caption || `Photo ${x.i + 1} of the lab setup or results` }), cap,
            h('button', { class: 'btn btn--ghost btn--sm', type: 'button', disabled: locked(), 'aria-label': `Remove photo ${x.i + 1}`, on: { click: () => { edit(x.id, {}, { now: true, summary: 'removed a photo' }); paint(); } } }, icon('trash', { size: 14 }), ' Remove'));
        })), add, input, err);
      }
      paint();
      return { el: wrap, refresh: paint };
    }

    function buildCalcs(sec) {
      const answers = () => (isObj(value(sec.id).answers) ? value(sec.id).answers : {});
      const dataCells = () => (data && isObj(value(data.id).cells) ? value(data.id).cells : {});
      const wrap = h('div', { class: 'lab-calcs' });
      const summary = h('p', { class: 'lab-result', role: 'status', dataset: { testid: 'lab-calc-summary' } });
      const inputs = {}; const results = {};
      const build = () => {
        const rows = data ? L.filledRows(data, dataCells()) : [];
        wrap.replaceChildren();
        if (!rows.length) { wrap.append(lockNote('Fill in the data table first. Each step is checked against your own numbers.', 'lab-calc-locked')); summary.textContent = ''; return; }
        sec.steps.forEach((step) => {
          const keys = step.perTrial ? rows.map(String) : ['all'];
          const list = keys.map((key) => {
            const label = key === 'all' ? step.label : `${data.rowLabel} ${Number(key) + 1}`;
            const out = h('span', { class: 'lab-calcres', role: 'status', dataset: { testid: `lab-calc-result-${step.id}-${key}` } });
            const inp = h('input', { class: 'input lab-cell', type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', disabled: locked(),
              'aria-label': `${step.label}${key === 'all' ? '' : `, ${label}`}${step.unit ? ` in ${step.unit}` : ''}`, dataset: { testid: `lab-calc-${step.id}-${key}` },
              value: String(answers()[step.id]?.[key] ?? ''),
              on: { input: () => {
                const a = JSON.parse(JSON.stringify(answers()));
                a[step.id] = { ...(a[step.id] || {}), [key]: inp.value };
                edit(sec.id, { ...value(sec.id), answers: a }); paintResults();
              } } });
            inputs[`${step.id}.${key}`] = inp; results[`${step.id}.${key}`] = out;
            return h('li', { class: 'lab-calcrow' }, h('label', { class: 'lab-calclabel' }, key === 'all' ? null : h('span', {}, label)), h('span', { class: 'lab-calcfield' }, inp, step.unit ? h('span', { class: 'lab-unit' }, step.unit) : null), out);
          });
          wrap.append(h('div', { class: 'lab-step-calc', dataset: { testid: `lab-step-${step.id}` } }, h('h3', { class: 'lab-h3' }, step.label), step.hint ? h('p', { class: 'muted' }, step.hint) : null,
            step.sigFigs ? h('p', { class: 'muted' }, `Give ${step.sigFigs} significant figures.`) : null, h('ul', { class: 'lab-calclist' }, list)));
        });
        paintResults();
      };
      function paintResults() {
        if (!data) return;
        const res = L.checkCalculations(sec, data, dataCells(), answers());
        for (const s of res.steps) {
          const step = sec.steps.find((x) => x.id === s.id);
          for (const r of s.rows) {
            const el = results[`${s.id}.${r.key}`];
            if (!el) continue;
            const extra = [];
            if (r.sigFigsOk === false) extra.push(`Use ${step.sigFigs} significant figures.`);
            if (step.reference !== undefined && r.percentError !== undefined && r.percentError !== null) extra.push(`Percent error against ${step.reference}${step.unit ? ` ${step.unit}` : ''}: ${r.percentError}%.`);
            el.dataset.status = r.status;
            el.textContent = r.status === 'empty' || r.status === 'nodata' ? '' : [L.statusText(r.status), ...extra].join(' ');
          }
        }
        summary.textContent = res.possible ? `${res.earned} of ${res.possible} answers match your data` : '';
      }
      refreshers.push({ id: sec.id, refresh: build, onProgress: () => { const rows = data ? L.filledRows(data, dataCells()).length : 0; if (wrap.dataset.rows !== String(rows)) { wrap.dataset.rows = String(rows); if (!wrap.contains(document.activeElement)) build(); } } });
      wrap.dataset.rows = String(data ? L.filledRows(data, dataCells()).length : 0);
      build();
      return [wrap, summary];
    }

    function buildGraph(sec) {
      const frame = h('div', { class: 'q-graph__frame lab-graph', dataset: { testid: 'lab-graph' } });
      const fit = h('p', { class: 'lab-result', role: 'status', dataset: { testid: 'lab-graph-fit' } });
      const pts = h('p', { class: 'sr-only' });
      const paint = () => {
        const cells = data && isObj(value(data.id).cells) ? value(data.id).cells : {};
        const points = data ? L.graphPoints(sec, data, cells) : [];
        if (points.length < 2) { frame.replaceChildren(h('p', { class: 'muted' }, 'Fill in the data table. Your points appear here.')); fit.textContent = ''; pts.textContent = ''; return; }
        const chart = L.graphChart(sec, data, points);
        const f = sec.bestFit ? L.bestFit(points) : null;
        frame.innerHTML = chartSvgWithFit(chart, points, f);
        fit.textContent = f ? `Best-fit line: slope ${f.slope}, intercept ${f.intercept}, R squared ${f.r2}.` : '';
        pts.textContent = `Points: ${points.map((p) => `(${p[0]}, ${p[1]})`).join(', ')}.`;
      };
      refreshers.push({ id: sec.id, refresh: paint, onProgress: paint });
      paint();
      return [sec.text ? richText(sec.text, 'p', 'lab-intro') : null, frame, fit, pts];
    }

    function buildConclusion(sec) {
      const answers = () => (isObj(value(sec.id).answers) ? value(sec.id).answers : {});
      const areas = sec.prompts.map((p) => {
        const ta = h('textarea', { class: 'textarea lab-text', rows: 4, 'aria-label': p.text, disabled: locked(), dataset: { testid: `lab-concl-${p.id}` },
          on: { input: () => edit(sec.id, { ...value(sec.id), answers: { ...answers(), [p.id]: ta.value } }) } });
        ta.value = String(answers()[p.id] ?? '');
        return h('div', { class: 'lab-prompt' }, richText(p.text, 'p', 'lab-qtext'), ta);
      });
      return areas;
    }

    const builders = { purpose: (s) => richText(s.text, 'p', 'lab-purpose'), prelab: buildPrelab, safety: buildSafety, procedure: buildProcedure, data: buildData, calculations: buildCalcs, graph: buildGraph, conclusion: buildConclusion };
    const page = h('div', { class: 'lab-sections' });

    function paintSections() {
      refreshers.length = 0;
      page.replaceChildren();
      for (const sec of lab.sections) {
        let lockedMsg = null;
        if (sharedHere(sec) && !group) lockedMsg = lockNote('Join your lab group to work on this part.', 'lab-needs-group');
        else if (['data', 'calculations', 'graph'].includes(sec.kind) && !safetyOk()) lockedMsg = lockNote('Pass the safety check to open this part.', sec.kind === 'data' ? 'lab-data-locked' : `lab-locked-${sec.id}`);
        const content = lockedMsg ? null : builders[sec.kind](sec);
        page.append(card(sec, content, { lockedMsg }));
      }
      renderMath(page);
    }
    const repaintLocks = () => {
      // Only rebuild a card when its locked state changed, so typing in other cards is never interrupted.
      for (const sec of lab.sections) {
        const should = (sharedHere(sec) && !group) || (['data', 'calculations', 'graph'].includes(sec.kind) && !safetyOk());
        const was = !!cards[sec.id].el.querySelector('.lab-locked');
        if (should !== was) { paintSections(); return; }
      }
    };
    function repaintAll() { paintSections(); paintGroup(); paintLog(); paintSubmit(); }

    /* ---- grade and submit */
    const submitBox = h('section', { class: 'lab-card lab-submit', 'aria-label': 'Hand in', dataset: { testid: 'lab-submit-box' } });
    function paintSubmit() {
      const blockers = L.submitBlockers(lab, valuesMap()).concat(lab.groups && !group ? [{ id: 'group', title: 'Group', reason: 'Join your lab group.' }] : []);
      const kids = [];
      if (closed && !submission) kids.push(h('p', { class: 'lab-note' }, 'This lab is closed. You can read it, but not hand it in.'));
      if (submission && submission.status === 'submitted') {
        kids.push(h('p', { class: 'lab-submitted', dataset: { testid: 'lab-submitted' } }, icon('check', { size: 18 }), ` Handed in${submission.submittedAt ? ` at ${clock(submission.submittedAt)}` : ''}. Your teacher will grade it.`));
        if (submission.released && submission.grades) {
          kids.push(h('div', { class: 'lab-grade', dataset: { testid: 'lab-grade' } }, h('h3', { class: 'lab-h3' }, `Your grade: ${submission.total} of ${submission.possible}`),
            h('ul', { class: 'lab-rubric' }, lab.rubric.map((r) => h('li', {}, `${r.label}: ${submission.grades[r.id] ?? 0} of ${r.points}`))),
            submission.feedback ? h('p', {}, h('strong', {}, 'Feedback: '), submission.feedback) : null));
        }
      } else {
        if (submission && submission.status === 'returned') kids.push(h('p', { class: 'lab-note' }, 'Your teacher returned this notebook. Make your changes and hand it in again.'));
        if (blockers.length) kids.push(h('ul', { class: 'lab-blockers', dataset: { testid: 'lab-blockers' } }, blockers.map((b) => h('li', {}, `${b.title}: ${b.reason}`))));
        const btn = h('button', { class: 'btn btn--primary btn--lg', type: 'button', disabled: blockers.length > 0 || closed || mode === 'preview', dataset: { testid: 'lab-submit' }, on: { click: async () => {
          btn.disabled = true;
          const dataCells = data ? value(data.id).cells : {};
          const calc = L.sectionsOf(lab, 'calculations')[0];
          const auto = calc && data ? L.checkCalculations(calc, data, dataCells, value(calc.id).answers) : null;
          await Promise.all(Object.keys(pending).map((id) => flush(id)));
          if (canSync) {
            const r = await api.labSubmit({ code: lab.code, auto: auto ? { earned: auto.earned, possible: auto.possible } : undefined }, { gasUrl });
            if (!alive) return;
            if (!r.ok) { btn.disabled = false; toast(api.friendlyError(r.error) || 'Could not hand in. Try again.', { type: 'error' }); return; }
            submission = r.data.submission;
          } else submission = { status: 'submitted', submittedAt: new Date().toISOString(), released: false };
          toast('Notebook handed in', { type: 'success' });
          repaintAll();
        } } }, 'Hand in notebook');
        kids.push(btn);
        if (mode === 'offline') kids.push(h('p', { class: 'lab-note' }, 'The backend is not reachable, so this notebook is only saved on this device. Open it again when you are online to hand it in.'));
      }
      mount(submitBox, ...kids);
      if (submission && submission.status === 'submitted') page.querySelectorAll('input:not([type=file]), textarea').forEach((el) => { el.disabled = true; });
    }

    /* ---- polling (groups) and retry */
    let polling = false;
    async function poll(force) {
      if (!canSync || polling || (document.hidden && !force)) return;
      polling = true;
      try {
        for (const id of Object.keys(pending)) await flush(id);
        if (!lab.groups && !force) return;
        const r = await api.labPoll({ code: lab.code, since: lastSeen }, { gasUrl });
        if (!alive || !r.ok) return;
        lastSeen = r.data.now || lastSeen;
        closed = r.data.status === 'closed';
        if (r.data.group && (!group || group.emails.join() !== r.data.group.emails.join())) { group = r.data.group; paintGroup(); }
        log = r.data.log || log; paintLog();
        let changed = false;
        for (const [id, s] of Object.entries(r.data.sections || {})) {
          if (pending[id] || (sections[id] && sections[id].version >= s.version)) continue;
          sections[id] = s; saved[id] = JSON.parse(JSON.stringify(s.value)); changed = true;
        }
        if (changed) { keepLocal(); refreshers.forEach((f) => f.refresh?.()); paintProgress(); }
      } finally { polling = false; }
    }
    if (canSync) {
      const t = setInterval(() => poll(false), POLL_MS);
      const onOnline = () => poll(true);
      window.addEventListener('online', onOnline);
      cleanups.push(() => { clearInterval(t); window.removeEventListener('online', onOnline); Object.values(timers).forEach(clearTimeout); });
    }
    cleanups.push(() => { for (const id of Object.keys(timers)) { clearTimeout(timers[id]); } });

    /* ---- first paint */
    mount(body,
      h('div', { class: 'lab-top' }, h('div', {}, h('h1', { class: 'lab-title', 'data-view-title': '', tabindex: '-1', dataset: { testid: 'lab-title' } }, lab.title),
        lab.description ? richText(lab.description, 'p', 'lab-intro') : null), h('div', { class: 'lab-top__side' }, progressEl, status)),
      mode === 'offline' ? h('p', { class: 'lab-note', dataset: { testid: 'lab-offline' } }, 'Working without the backend: this notebook is saved on this device only.') : null,
      mode === 'preview' ? h('p', { class: 'lab-note', dataset: { testid: 'lab-preview' } }, 'Preview: this is how students see the lab. Nothing is saved. ',
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'lab-preview-back' }, on: { click: () => ctx.navigate('admin', { tab: 'labs' }) } }, 'Back to the builder')) : null,
      conflictBox, groupBox, page, logBox, submitBox);
    paintSections(); paintGroup(); paintLog(); paintProgress(); paintStatus();
    // work typed on this device before the page closed goes up now
    Object.keys(pending).forEach((id) => { if (canSync) flush(id); });
    if (canSync && lab.groups) poll(true);
  }
}
