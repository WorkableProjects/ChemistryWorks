// Admin > Labs: build a lab notebook (sections, questions, data columns, calculation formulas, rubric), start from a shipped template,
// preview it as a student, publish it, set groups (by hand, or split a class), and open the grading view.
// Contract testids: labs, labs-list, lab-row-<code>, lab-new, lab-templates, lab-template-<code>, lab-edit-<code>, lab-results-<code>,
// lab-code, lab-title-input, lab-desc, lab-groups-on, lab-sim-on, lab-add-section, lab-add-section-<kind>, lab-section-edit-<id>,
// lab-validate, lab-errors, lab-preview, lab-publish, lab-publish-status, lab-groups-open, lab-groups-class, lab-groups-size, lab-groups-auto,
// lab-groups-save, lab-group-row-<id>, lab-rubric-add.

import { h, mount, icon, toast } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { adminCall } from '../../lib/api.js';
import { hasAdminAuth } from '../../lib/admin-session.js';
import { field } from './common.js';
import { typeEditor } from './editors/core.js';
import { typeDef, registeredTypes, preloadQuestionTypes } from '../../lib/qtypes/registry.js';
import { blankQuestion, TYPE_LABELS } from '../../lib/schema.js';
import * as L from '../../lib/lab.js';
import * as api from '../../lib/lab-api.js';
import { renderLabResults } from './lab-grading.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const DRAFT = { lab: null, status: 'open', published: false };

const QUESTION_TYPES = () => registeredTypes().filter((t) => typeDef(t)?.blank).sort((a, b) => (TYPE_LABELS[a] || a).localeCompare(TYPE_LABELS[b] || b));

export function renderLabs(root, ctx, { goSettings } = {}) {
  ensureCss('lab'); ensureCss('qtypes');
  const gasUrl = ctx.config.GAS_WEB_APP_URL;
  const backend = !!gasUrl && hasAdminAuth();
  const opts = { gasUrl };
  let alive = true;
  const host = h('section', { class: 'lb', dataset: { testid: 'labs' } });
  mount(root, host);

  const say = (m, type = 'info') => toast(m, { type });
  const fail = (r) => say(api.friendlyError(r.error) || 'Something went wrong. Try again in a moment.', 'error');
  const heading = (text, sub) => h('div', {}, h('h1', { class: 'adm-h2', 'data-view-title': '', tabindex: '-1' }, text), sub ? h('p', { class: 'muted' }, sub) : null);

  /* ---------------------------------------------------------------- list */
  async function showList() {
    const listEl = h('div', { class: 'lb-card', dataset: { testid: 'labs-list' } }, h('p', { class: 'muted', role: 'status' }, backend ? 'Loading labs' : ''));
    const tpl = h('div', { class: 'lb-grid', dataset: { testid: 'lab-templates' } });
    mount(host, heading('Labs', 'Virtual lab notebooks: pre-lab, safety check, data, calculations checked against each student\'s own numbers, graph and conclusion.'),
      h('div', { class: 'lb-bar' }, h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'lab-new' }, on: { click: () => { DRAFT.lab = L.blankLab(''); DRAFT.published = false; DRAFT.status = 'open'; showEditor(); } } }, icon('plus', { size: 16 }), ' New lab')),
      !backend ? h('p', { class: 'lab-note' }, 'Connect the backend in Settings to publish labs and grade them. You can still build and preview one here.') : null,
      listEl, h('h2', { class: 'adm-h3' }, 'Start from a template'), tpl);
    fetch('data/templates/labs/index.json').then((r) => r.json()).then((list) => {
      if (!alive) return;
      mount(tpl, ...list.map((t) => h('button', { class: 'card adm-template', type: 'button', dataset: { testid: `lab-template-${t.code}` }, on: { click: async () => {
        const raw = await fetch(`data/templates/labs/${t.code}.json`).then((r) => r.json());
        DRAFT.lab = L.normalizeLab(raw); DRAFT.published = false; DRAFT.status = 'open'; showEditor();
      } } }, h('strong', {}, t.title), h('span', { class: 'muted' }, t.summary))));
    }).catch(() => mount(tpl, h('p', { class: 'muted' }, 'Templates are not available.')));
    if (!backend) { listEl.hidden = true; return; }
    const r = await api.labAdminList({}, opts);
    if (!alive) return;
    if (!r.ok) { mount(listEl, h('p', { class: 'gd-warn', role: 'alert' }, api.friendlyError(r.error))); return; }
    if (!r.data.labs.length) { mount(listEl, h('p', { class: 'muted' }, 'No published labs yet.')); return; }
    mount(listEl, h('div', { class: 'lb-wrap' }, h('table', { class: 'lb-table' }, h('thead', {}, h('tr', {}, ['Lab', 'Code', 'Status', 'Handed in', 'Graded', ''].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, r.data.labs.map((l) => h('tr', { dataset: { testid: `lab-row-${l.code}` } }, h('td', {}, l.title), h('td', {}, h('code', {}, l.code)), h('td', {}, l.status), h('td', {}, String(l.submitted)), h('td', {}, String(l.graded)),
        h('td', { class: 'lb-bar' },
          h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: `lab-edit-${l.code}` }, on: { click: () => edit(l.code) } }, 'Edit'),
          h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: `lab-results-${l.code}` }, on: { click: () => showResults(l.code) } }, 'Results and grading'),
          h('button', { class: 'btn btn--ghost btn--sm', type: 'button', on: { click: async () => { const s = await api.labSetStatus({ code: l.code, status: l.status === 'open' ? 'closed' : 'open' }, opts); if (s.ok) showList(); else fail(s); } } }, l.status === 'open' ? 'Close' : 'Open'),
          h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'aria-label': `Delete ${l.title}`, on: { click: async () => { if (!window.confirm(`Delete "${l.title}"? Students can no longer open it. Their notebooks stay in the Sheet.`)) return; const s = await api.labDelete({ code: l.code }, opts); if (s.ok) showList(); else fail(s); } } }, 'Delete'))))))));
  }

  async function edit(code) {
    const r = await api.labAdminGet({ code }, opts);
    if (!r.ok) { fail(r); return; }
    DRAFT.lab = L.normalizeLab(r.data.lab); DRAFT.published = true; DRAFT.status = r.data.status;
    showEditor(r.data.groups);
  }

  function showResults(code) {
    renderLabResults(host, ctx, { code, onBack: showList, isAlive: () => alive });
  }

  /* ---------------------------------------------------------------- editor */
  function showEditor(groups = []) {
    const lab = DRAFT.lab;
    const errBox = h('ul', { class: 'lb-errors', role: 'alert', dataset: { testid: 'lab-errors' }, hidden: true });
    const statusEl = h('p', { class: 'muted', role: 'status', dataset: { testid: 'lab-publish-status' } });
    const sectionsEl = h('div', { class: 'lb-notebook' });
    const rubricEl = h('div', { class: 'lb-card' });
    const text = (label, obj, key, o = {}) => {
      const el = h(o.area ? 'textarea' : 'input', { class: o.area ? 'textarea' : 'input', type: o.area ? undefined : (o.type || 'text'), rows: o.area ? 3 : undefined, value: obj[key] ?? '', dataset: { testid: o.testid }, placeholder: o.placeholder });
      el.addEventListener('input', () => { const v = o.num ? (el.value === '' ? undefined : Number(el.value)) : el.value; if (v === undefined) delete obj[key]; else obj[key] = v; o.onInput?.(); });
      return field(label, el, o.hint, { className: o.className });
    };
    const check = (label, obj, key, o = {}) => {
      const cb = h('input', { type: 'checkbox', checked: !!obj[key], dataset: { testid: o.testid }, on: { change: () => { obj[key] = cb.checked; o.onChange?.(); } } });
      return h('label', { class: 'lb-check' }, cb, h('span', {}, label));
    };
    const iconBtn = (name, label, fn, testid) => h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'aria-label': label, title: label, dataset: { testid }, on: { click: fn } }, icon(name, { size: 14 }));
    const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; paintSections(); };
    const dataCols = () => (L.dataSection(lab)?.columns || []).map((c) => c.id).filter(Boolean);

    function questionEditor(sec) {
      const wrap = h('div', { class: 'stack' });
      const usedIds = () => new Set(lab.sections.flatMap((s) => (s.questions || []).map((q) => q.id)));
      const typeSel = h('select', { class: 'select', 'aria-label': 'Question type', dataset: { testid: `lab-qtype-${sec.id}` } }, QUESTION_TYPES().map((t) => h('option', { value: t }, TYPE_LABELS[t] || typeDef(t).label || t)));
      const paint = () => {
        mount(wrap, ...sec.questions.map((q, i) => {
          const body = h('div', { class: 'stack' });
          Promise.resolve(preloadQuestionTypes([q])).catch(() => {}).then(() => body.replaceChildren(typeEditor(q, paint, () => {}, `${sec.id}-${q.id}`)));
          return h('div', { class: 'lb-sub', style: { display: 'block' }, dataset: { testid: `lab-q-${q.id}` } },
            h('div', { class: 'lb-sec__head' }, h('strong', {}, `${i + 1}. ${TYPE_LABELS[q.type] || q.type}`), iconBtn('up', 'Move up', () => { move(sec.questions, i, -1); }), iconBtn('down', 'Move down', () => { move(sec.questions, i, 1); }),
              iconBtn('trash', 'Remove question', () => { sec.questions.splice(i, 1); paint(); })),
            text('Question', q, 'text', { area: true }), text('Points', q, 'points', { type: 'number', num: true }), body);
        }));
      };
      paint();
      const add = h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: `lab-add-q-${sec.id}` }, on: { click: async () => {
        const ids = usedIds(); let n = 1; while (ids.has(`${sec.kind === 'safety' ? 'saf' : 'pre'}${n}`)) n++;
        const q = blankQuestion(typeSel.value, `${sec.kind === 'safety' ? 'saf' : 'pre'}${n}`);
        sec.questions.push(q); paint();
      } } }, icon('plus', { size: 14 }), ' Add question');
      return h('div', { class: 'stack' }, sec.kind === 'safety' ? h('p', { class: 'muted' }, 'Students must answer every safety question correctly before the data table opens. They can try again.') : null, wrap, h('div', { class: 'lb-bar' }, typeSel, add));
    }

    function listEditor(sec, key, label, o = {}) {
      const wrap = h('div', { class: 'stack' });
      const paint = () => mount(wrap, ...sec[key].map((item, i) => h('div', { class: 'lb-bar' },
        text(`${label} ${i + 1}`, sec[key], i, { area: true, className: 'grow' }), iconBtn('trash', `Remove ${label.toLowerCase()} ${i + 1}`, () => { sec[key].splice(i, 1); paint(); })))
        .concat([h('button', { class: 'btn btn--ghost btn--sm', type: 'button', on: { click: () => { sec[key].push(''); paint(); } } }, icon('plus', { size: 14 }), ` Add ${label.toLowerCase()}`)]));
      paint();
      return wrap;
    }

    function dataEditor(sec) {
      const wrap = h('div', { class: 'stack' });
      const paint = () => {
        mount(wrap, h('div', { class: 'lb-grid' }, text('Rows (trials)', sec, 'trials', { type: 'number', num: true }), text('Row name', sec, 'rowLabel', { placeholder: 'Trial' }), check('Students can add photos', sec, 'photos')),
          h('p', { class: 'muted' }, 'Column ids are the variable names calculation formulas use. Decimals sets how many decimal places the instrument reads; students get a hint when they differ. Simulated base and step make seeded readings for absent students.'),
          ...sec.columns.map((c, i) => h('div', { class: 'lb-sub', dataset: { testid: `lab-col-${c.id || i}` } },
            text('Id', c, 'id'), text('Heading', c, 'label'), text('Unit', c, 'unit'),
            field('Type', (() => { const s = h('select', { class: 'select', on: { change: () => { c.type = s.value; } } }, ['number', 'text'].map((t) => h('option', { value: t, selected: c.type === t }, t))); return s; })()),
            text('Decimals', c, 'decimals', { type: 'number', num: true }), text('Sig figs', c, 'sigFigs', { type: 'number', num: true }),
            text('Simulated base', (c.sim = c.sim || {}), 'base', { type: 'number', num: true }), text('Simulated step', c.sim, 'step', { type: 'number', num: true }), text('Noise %', c.sim, 'noisePct', { type: 'number', num: true }),
            iconBtn('trash', `Remove column ${i + 1}`, () => { sec.columns.splice(i, 1); paint(); }))),
          h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'lab-add-column' }, on: { click: () => { sec.columns.push({ id: `col${sec.columns.length + 1}`, label: '', unit: '', type: 'number', decimals: 2 }); paint(); } } }, icon('plus', { size: 14 }), ' Add column'));
      };
      paint();
      return wrap;
    }

    function calcEditor(sec) {
      const wrap = h('div', { class: 'stack' });
      const paint = () => {
        mount(wrap, h('p', { class: 'muted' }, `Formulas can use: ${dataCols().join(', ') || 'data column ids'} (the average of the filled trials, or one trial's value when "per trial" is on), column_1, column_2 for a specific trial, earlier step ids, and functions like sqrt, ln, round. Students' answers are checked against their own data, and a step built on their own earlier mistake still earns credit.`),
          ...sec.steps.map((s, i) => h('div', { class: 'lb-sub', dataset: { testid: `lab-step-edit-${s.id || i}` } },
            text('Id', s, 'id'), text('Label', s, 'label'), text('Formula', s, 'formula', { placeholder: 'm_before - m_after' }), text('Unit', s, 'unit'),
            text('Tolerance %', s, 'tolerance', { type: 'number', num: true }), text('Sig figs', s, 'sigFigs', { type: 'number', num: true }), text('Accepted value', s, 'reference', { type: 'number', num: true }), text('Hint', s, 'hint'),
            check('One answer per trial', s, 'perTrial'), iconBtn('up', 'Move up', () => { move(sec.steps, i, -1); }), iconBtn('trash', `Remove step ${i + 1}`, () => { sec.steps.splice(i, 1); paint(); }))),
          h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'lab-add-step' }, on: { click: () => { sec.steps.push({ id: `step${sec.steps.length + 1}`, label: '', formula: '', unit: '', tolerance: L.DEFAULT_TOLERANCE, perTrial: false }); paint(); } } }, icon('plus', { size: 14 }), ' Add step'));
      };
      paint();
      return wrap;
    }

    function graphEditor(sec) {
      const sel = (label, key) => { const s = h('select', { class: 'select', dataset: { testid: `lab-graph-${key}` }, on: { change: () => { sec[key] = s.value; } } }, h('option', { value: '' }, 'Choose a column'), dataCols().map((c) => h('option', { value: c, selected: sec[key] === c }, c))); return field(label, s); };
      return h('div', { class: 'stack' }, h('div', { class: 'lb-grid' }, sel('x axis', 'xColumn'), sel('y axis', 'yColumn'), check('Draw a best-fit line', sec, 'bestFit')), text('Instructions for students', sec, 'text', { area: true }));
    }

    function conclusionEditor(sec) {
      const wrap = h('div', { class: 'stack' });
      const paint = () => mount(wrap, ...sec.prompts.map((p, i) => h('div', { class: 'lb-bar' }, text('Id', p, 'id'), text(`Prompt ${i + 1}`, p, 'text', { area: true, className: 'grow' }), iconBtn('trash', `Remove prompt ${i + 1}`, () => { sec.prompts.splice(i, 1); paint(); })))
        .concat([h('button', { class: 'btn btn--ghost btn--sm', type: 'button', on: { click: () => { sec.prompts.push({ id: `c${sec.prompts.length + 1}`, text: '' }); paint(); } } }, icon('plus', { size: 14 }), ' Add prompt')]));
      paint();
      return wrap;
    }

    const EDITORS = {
      purpose: (s) => text('Purpose', s, 'text', { area: true, testid: `lab-purpose-${s.id}` }),
      prelab: questionEditor, safety: questionEditor,
      procedure: (s) => listEditor(s, 'steps', 'Step'), data: dataEditor, calculations: calcEditor, graph: graphEditor, conclusion: conclusionEditor,
    };

    function paintSections() {
      mount(sectionsEl, ...lab.sections.map((sec, i) => h('div', { class: 'lb-sec', dataset: { testid: `lab-section-edit-${sec.id}` } },
        h('div', { class: 'lb-sec__head' }, h('h3', {}, L.SECTION_LABELS[sec.kind]), h('span', { class: 'pill' }, L.scopeOf({ groups: true }, sec) === 'group' ? 'shared in a group' : 'individual'),
          iconBtn('up', 'Move section up', () => move(lab.sections, i, -1)), iconBtn('down', 'Move section down', () => move(lab.sections, i, 1)),
          iconBtn('trash', `Remove ${L.SECTION_LABELS[sec.kind]}`, () => { lab.sections.splice(i, 1); paintSections(); })),
        h('div', { class: 'lb-grid' }, text('Section id', sec, 'id'), text('Title', sec, 'title')),
        EDITORS[sec.kind](sec))));
    }

    function paintRubric() {
      mount(rubricEl, h('h2', {}, 'Rubric'), h('p', { class: 'muted' }, 'Teachers score each row when grading. The calculation checks are shown next to it.'),
        ...lab.rubric.map((r, i) => h('div', { class: 'lb-bar' }, text('Id', r, 'id'), text('Row', r, 'label', { className: 'grow' }), text('Points', r, 'points', { type: 'number', num: true }), iconBtn('trash', `Remove rubric row ${i + 1}`, () => { lab.rubric.splice(i, 1); paintRubric(); }))),
        h('div', { class: 'lb-bar' }, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'lab-rubric-add' }, on: { click: () => { lab.rubric.push({ id: `r${lab.rubric.length + 1}`, label: '', points: 4 }); paintRubric(); } } }, icon('plus', { size: 14 }), ' Add row')));
    }

    const addMenu = h('div', { class: 'lb-bar', role: 'group', 'aria-label': 'Add a section' }, L.SECTION_KINDS.map((k) => h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: `lab-add-section-${k}` }, on: { click: () => {
      let id = k; let n = 2; while (lab.sections.some((s) => s.id === id)) id = `${k}${n++}`;
      lab.sections.push(L.blankSection(k, id)); paintSections();
    } } }, icon('plus', { size: 14 }), ` ${L.SECTION_LABELS[k]}`)));

    function validate() {
      const norm = L.normalizeLab(clone(lab));
      const v = L.validateLab(norm);
      errBox.hidden = v.valid;
      mount(errBox, ...v.errors.map((e) => h('li', {}, e)));
      if (v.valid) say('The lab looks good.', 'success');
      return { norm, valid: v.valid };
    }

    mount(host,
      h('div', { class: 'lb-bar' }, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', on: { click: () => { DRAFT.lab = null; showList(); } } }, icon('left', { size: 14 }), ' All labs')),
      heading(DRAFT.published ? `Edit ${lab.title || lab.code}` : 'New lab'),
      h('div', { class: 'lb-card' }, h('h2', {}, 'Settings'),
        h('div', { class: 'lb-grid' }, text('Lab code', lab, 'code', { testid: 'lab-code', hint: 'Students open the lab with this code.' }), text('Title', lab, 'title', { testid: 'lab-title-input' })),
        text('Description', lab, 'description', { area: true, testid: 'lab-desc' }),
        h('div', { class: 'lb-grid' }, check('Lab groups: one shared notebook per group', lab, 'groups', { testid: 'lab-groups-on' }), text('Largest group', lab, 'maxGroupSize', { type: 'number', num: true }),
          check('Let students fill the table with simulated data', lab.simulatedData, 'enabled', { testid: 'lab-sim-on' }), text('Default noise %', lab.simulatedData, 'noisePct', { type: 'number', num: true }))),
      sectionsEl, h('div', { class: 'lb-card' }, h('h2', {}, 'Add a section'), addMenu), rubricEl, errBox,
      h('div', { class: 'lb-bar' },
        h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'lab-validate' }, on: { click: validate } }, 'Check the lab'),
        h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'lab-preview' }, on: { click: () => { const r = validate(); if (r.valid) ctx.navigate('lab', { lab: r.norm }); } } }, icon('eye', { size: 16 }), ' Preview as a student'),
        h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'lab-publish' }, disabled: !backend, on: { click: publish } }, icon('send', { size: 16 }), DRAFT.published ? ' Publish changes' : ' Publish'),
        DRAFT.published ? h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'lab-groups-open' }, on: { click: () => showGroups(groups) } }, icon('user', { size: 16 }), ' Groups') : null,
        DRAFT.published ? h('button', { class: 'btn btn--ghost', type: 'button', on: { click: () => showResults(lab.code) } }, 'Results and grading') : null),
      statusEl, !backend ? h('p', { class: 'lab-note' }, goSettings ? 'Connect the backend in Settings to publish.' : 'Connect the backend to publish.') : null);
    paintSections(); paintRubric();

    async function publish() {
      const { norm, valid } = validate();
      if (!valid) return;
      statusEl.textContent = 'Publishing';
      const r = await api.labPublish({ lab: norm, status: DRAFT.status }, opts);
      if (!alive) return;
      if (!r.ok) { statusEl.textContent = ''; fail(r); return; }
      DRAFT.published = true; DRAFT.lab = norm;
      statusEl.textContent = `Published. Students open it at ?view=lab&code=${r.data.code}`;
      say('Lab published', 'success');
    }
  }

  /* ---------------------------------------------------------------- groups */
  async function showGroups(groups0) {
    const lab = DRAFT.lab;
    let groups = clone(groups0 || []);
    const list = h('div', { class: 'stack' });
    const classSel = h('select', { class: 'select', 'aria-label': 'Class', dataset: { testid: 'lab-groups-class' } });
    const size = h('input', { class: 'input', type: 'number', min: 2, max: 8, value: lab.maxGroupSize, 'aria-label': 'Students per group', dataset: { testid: 'lab-groups-size' } });
    let classes = [];
    adminCall('listClasses', {}, opts).then((r) => { if (!alive || !r.ok) return; classes = r.data.classes || []; classSel.replaceChildren(...classes.map((c) => h('option', { value: c.id }, `${c.name}${c.period ? `, period ${c.period}` : ''}`))); });
    const paint = () => mount(list, ...groups.map((g, i) => h('div', { class: 'lb-sub', style: { display: 'block' }, dataset: { testid: `lab-group-row-${g.id}` } },
      h('div', { class: 'lb-sec__head' }, h('strong', {}, g.name), g.joinCode ? h('span', { class: 'pill' }, `Join code ${g.joinCode}`) : h('span', { class: 'muted' }, 'A join code is made when you save'),
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'aria-label': `Remove ${g.name}`, on: { click: () => { groups.splice(i, 1); paint(); } } }, icon('trash', { size: 14 }))),
      field(`Members of ${g.name} (one email per line)`, (() => { const ta = h('textarea', { class: 'textarea', rows: 3, 'aria-label': `Members of ${g.name}`, on: { input: () => { g.emails = ta.value.split(/[\s,;]+/).filter(Boolean); } } }); ta.value = (g.emails || []).join('\n'); return ta; })()))));
    paint();
    mount(host, h('div', { class: 'lb-bar' }, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', on: { click: () => showEditor(groups) } }, icon('left', { size: 14 }), ' Back to the lab')),
      heading(`Groups for ${lab.title || lab.code}`, 'Put students in groups by hand, split a class, or let students join with a group code. Each student can be in one group.'),
      h('div', { class: 'lb-card' }, h('h2', {}, 'Split a class'), h('div', { class: 'lb-bar' }, classSel, field('Students per group', size),
        h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'lab-groups-auto' }, on: { click: () => {
          const cls = classes.find((c) => c.id === classSel.value);
          if (!cls) { say('Choose a class first.', 'warning'); return; }
          groups = L.autoGroups(cls.emails, Number(size.value) || lab.maxGroupSize, `${lab.code}|${cls.id}`); paint();
        } } }, 'Make groups'))),
      h('div', { class: 'lb-card' }, h('h2', {}, 'Groups'), list,
        h('div', { class: 'lb-bar' }, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', on: { click: () => { groups.push({ id: `g${groups.length + 1}`, name: `Group ${groups.length + 1}`, emails: [] }); paint(); } } }, icon('plus', { size: 14 }), ' Add group'),
          h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'lab-groups-save' }, on: { click: async () => {
            const r = await api.labSaveGroups({ code: lab.code, groups }, opts);
            if (!r.ok) { fail(r); return; }
            groups = r.data.groups; paint(); say('Groups saved', 'success');
          } } }, 'Save groups'))));
  }

  if (DRAFT.lab) showEditor(); else showList(); // back from a student preview: the draft is still open
  return () => { alive = false; };
}
