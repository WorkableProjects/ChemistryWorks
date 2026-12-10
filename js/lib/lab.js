// Virtual lab notebooks (#74). Pure logic, no DOM: the lab schema, normalising and validating it, the data table checks
// (units, decimals, significant figures), the calculation check that recomputes each step from the student's own data
// (consistent-error credit), the best-fit line for the graph, seeded simulated data, groups, progress and rubric totals.
//
// A lab is its own published object:
//   { code, title, description, classIds: [], groups: bool, maxGroupSize, simulatedData: { enabled, noisePct },
//     sections: [ { id, kind, title, ... } ], rubric: [ { id, label, points } ] }
// Section kinds and their fields:
//   purpose       text
//   prelab        questions: [question]                       (any question type; individual)
//   safety        questions: [question]                       (all must be correct before data entry unlocks; individual)
//   procedure     steps: [text]                               (shared in a group; students tick steps off)
//   data          columns: [{ id, label, unit, type: 'number'|'text', decimals?, sigFigs?, sim?: { base, step?, noisePct? } }],
//                 trials, rowLabel, photos                    (shared in a group)
//   calculations  steps: [{ id, label, formula, unit, sigFigs?, tolerance, perTrial, reference?, hint? }]   (individual)
//   graph         xColumn, yColumn, bestFit, text             (drawn from the data; shared)
//   conclusion    prompts: [{ id, text }]                     (open responses; individual)
//
// A calculation formula uses the data column ids as variables (the mean of the filled trials, or one trial's value when the step
// is `perTrial`), `<column>_<n>` for trial n, and earlier step ids. It is evaluated with evalFormula (js/lib/algorithmic.js), so
// nothing is ever run as code. The student's answer counts when it matches the formula on their own data. When an earlier step of
// theirs was wrong, the step is also compared with the formula run on their own earlier answers: a match is "consistent" and
// earns the same credit (flagged, so a teacher can see where the slip was).

import { normalizeTest, validateTest } from './schema.js';
import { gradeQuestion, parseNumber } from './grading.js';
import { evalFormula, parseExpression, astVariables, seededRand } from './algorithmic.js';
import { CHEM_FUNCS, CHEM_CONSTANTS } from './chemfuncs.js';
import { countSigFigs } from './qtypes/sigfigs.js';

export const SECTION_KINDS = ['purpose', 'prelab', 'safety', 'procedure', 'data', 'calculations', 'graph', 'conclusion'];
export const SECTION_LABELS = {
  purpose: 'Purpose', prelab: 'Pre-lab questions', safety: 'Safety check', procedure: 'Procedure', data: 'Data',
  calculations: 'Calculations', graph: 'Graph', conclusion: 'Conclusion and error analysis',
};
/** Kinds one group shares (a student works alone on the rest). Only applies when the lab has groups. */
export const SHARED_KINDS = ['procedure', 'data', 'graph'];
export const QUESTION_KINDS = ['prelab', 'safety'];
export const MAX_TRIALS = 12;
export const MAX_PHOTOS = 4;
export const DEFAULT_TOLERANCE = 2;
export const DEFAULT_GROUP_SIZE = 4;
export const NOTEBOOK_CELL_BUDGET = 45000; // characters one stored section may use (a Sheets cell holds 50,000)

const ID_RE = /^[A-Za-z][A-Za-z0-9_]{0,30}$/;
const CODE_RE = /^[A-Z0-9_-]{2,32}$/;
const RESERVED = new Set([...Object.keys(CHEM_FUNCS), ...Object.keys(CHEM_CONSTANTS)]);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, d = '') => (v === undefined || v === null ? d : String(v));
const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const clone = (v) => JSON.parse(JSON.stringify(v));
const round = (x, p = 6) => Number(Number(x).toPrecision(p));

/* ------------------------------------------------------------------ schema */

export function blankSection(kind, id) {
  const base = { id, kind, title: SECTION_LABELS[kind] };
  switch (kind) {
    case 'purpose': return { ...base, text: '' };
    case 'prelab': case 'safety': return { ...base, questions: [] };
    case 'procedure': return { ...base, steps: [''] };
    case 'data': return { ...base, trials: 3, rowLabel: 'Trial', photos: true, columns: [{ id: 'mass', label: 'Mass', unit: 'g', type: 'number', decimals: 2 }] };
    case 'calculations': return { ...base, steps: [{ id: 'result', label: 'Result', formula: 'mass', unit: 'g', tolerance: DEFAULT_TOLERANCE, perTrial: false }] };
    case 'graph': return { ...base, xColumn: '', yColumn: '', bestFit: true, text: '' };
    case 'conclusion': return { ...base, prompts: [{ id: 'c1', text: '' }] };
    default: throw new RangeError(`Unknown lab section: ${kind}`);
  }
}

export function blankLab(code = '') {
  return normalizeLab({
    code, title: '', description: '', groups: false, simulatedData: { enabled: false },
    sections: [blankSection('purpose', 'purpose'), blankSection('safety', 'safety'), blankSection('data', 'data'), blankSection('conclusion', 'conclusion')],
    rubric: [{ id: 'data', label: 'Data and units', points: 4 }, { id: 'calc', label: 'Calculations', points: 4 }, { id: 'concl', label: 'Conclusion', points: 4 }],
  });
}

function normalizeColumn(c) {
  const src = isObj(c) ? c : {};
  const col = { id: str(src.id).trim(), label: str(src.label).trim(), unit: str(src.unit).trim(), type: src.type === 'text' ? 'text' : 'number' };
  const d = num(src.decimals); if (col.type === 'number' && d !== null && Number.isInteger(d) && d >= 0) col.decimals = Math.min(8, d);
  const s = num(src.sigFigs); if (col.type === 'number' && s !== null && Number.isInteger(s) && s >= 1) col.sigFigs = Math.min(10, s);
  if (src.optional === true) col.optional = true;
  if (isObj(src.sim) && num(src.sim.base) !== null && Number.isFinite(Number(src.sim.base))) {
    col.sim = { base: Number(src.sim.base) };
    if (num(src.sim.step) !== null && Number.isFinite(Number(src.sim.step))) col.sim.step = Number(src.sim.step);
    if (num(src.sim.noisePct) !== null && Number(src.sim.noisePct) >= 0) col.sim.noisePct = Number(src.sim.noisePct);
  }
  return col;
}

function normalizeStep(s) {
  const src = isObj(s) ? s : {};
  const step = { id: str(src.id).trim(), label: str(src.label).trim(), formula: str(src.formula).trim(), unit: str(src.unit).trim(),
    tolerance: num(src.tolerance) !== null && Number(src.tolerance) >= 0 ? Number(src.tolerance) : DEFAULT_TOLERANCE, perTrial: src.perTrial === true };
  const sf = num(src.sigFigs); if (sf !== null && Number.isInteger(sf) && sf >= 1) step.sigFigs = Math.min(10, sf);
  const ref = num(src.reference); if (ref !== null && Number.isFinite(ref)) step.reference = ref;
  if (str(src.hint).trim()) step.hint = str(src.hint).trim();
  return step;
}

function normalizeSection(raw, i) {
  const src = isObj(raw) ? raw : {};
  const kind = SECTION_KINDS.includes(src.kind) ? src.kind : 'purpose';
  const sec = { id: str(src.id).trim() || `${kind}${i + 1}`, kind, title: str(src.title).trim() || SECTION_LABELS[kind] };
  if (str(src.intro).trim()) sec.intro = str(src.intro);
  if (kind === 'purpose') sec.text = str(src.text);
  if (QUESTION_KINDS.includes(kind)) {
    const t = normalizeTest({ code: 'LAB', title: 'lab', questions: (Array.isArray(src.questions) ? src.questions : []).filter(isObj) });
    sec.questions = t.questions;
  }
  if (kind === 'procedure') sec.steps = (Array.isArray(src.steps) ? src.steps : []).map((x) => str(x)).filter((x, k, a) => x.trim() || k < a.length);
  if (kind === 'data') {
    sec.columns = (Array.isArray(src.columns) ? src.columns : []).map(normalizeColumn);
    sec.trials = int(src.trials, 1, MAX_TRIALS, 3);
    sec.rowLabel = str(src.rowLabel).trim() || 'Trial';
    sec.photos = src.photos !== false;
  }
  if (kind === 'calculations') sec.steps = (Array.isArray(src.steps) ? src.steps : []).map(normalizeStep);
  if (kind === 'graph') { sec.xColumn = str(src.xColumn).trim(); sec.yColumn = str(src.yColumn).trim(); sec.bestFit = src.bestFit !== false; sec.text = str(src.text); }
  if (kind === 'conclusion') sec.prompts = (Array.isArray(src.prompts) ? src.prompts : []).map((p) => ({ id: str(isObj(p) ? p.id : '').trim(), text: str(isObj(p) ? p.text : p) }));
  return sec;
}

/** Fill defaults, coerce types, keep unknown extras off. Never throws. */
export function normalizeLab(raw) {
  const src = isObj(raw) ? clone(raw) : {};
  const sim = isObj(src.simulatedData) ? src.simulatedData : {};
  return {
    code: str(src.code).trim().toUpperCase(),
    title: str(src.title).trim(),
    description: str(src.description),
    classIds: [...new Set((Array.isArray(src.classIds) ? src.classIds : []).map((x) => str(x).trim()).filter(Boolean))],
    groups: src.groups === true,
    maxGroupSize: int(src.maxGroupSize, 2, 8, DEFAULT_GROUP_SIZE),
    simulatedData: { enabled: sim.enabled === true, noisePct: num(sim.noisePct) !== null && Number(sim.noisePct) >= 0 ? Number(sim.noisePct) : 2 },
    sections: (Array.isArray(src.sections) ? src.sections : []).map(normalizeSection),
    rubric: (Array.isArray(src.rubric) ? src.rubric : []).map((r) => {
      const o = isObj(r) ? r : {};
      return { id: str(o.id).trim(), label: str(o.label).trim(), points: num(o.points) !== null && Number(o.points) >= 0 ? Number(o.points) : 0 };
    }),
  };
}

/** -> { valid, errors } with plain sentences a teacher can act on. */
export function validateLab(lab) {
  const errors = [];
  if (!isObj(lab)) return { valid: false, errors: ['Lab: must be an object.'] };
  if (!lab.code) errors.push('Lab: add a code.');
  else if (!CODE_RE.test(lab.code)) errors.push('Lab: the code must be 2 to 32 characters: A to Z, 0 to 9, "_" or "-".');
  if (!lab.title) errors.push('Lab: add a title.');
  if (!lab.sections.length) errors.push('Lab: add at least one section.');
  const ids = new Set();
  const questionIds = new Set();
  const dataCols = new Set();
  const stepIds = new Set();
  for (const sec of lab.sections) {
    const where = `${sec.title || SECTION_LABELS[sec.kind]}`;
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,38}$/.test(sec.id)) errors.push(`${where}: the id may use letters, digits, "_" or "-" and must start with a letter.`);
    else if (ids.has(sec.id)) errors.push(`${where}: another section already uses the id "${sec.id}".`);
    ids.add(sec.id);
    if (sec.kind === 'purpose' && !sec.text.trim()) errors.push(`${where}: write the purpose.`);
    if (QUESTION_KINDS.includes(sec.kind)) {
      if (sec.kind === 'safety' && !sec.questions.length) errors.push(`${where}: add at least one safety question, or remove the section.`);
      const v = validateTest({ code: 'LAB', title: 'lab', questions: sec.questions });
      for (const e of v.errors) errors.push(`${where}: ${e.replace(/^Question (\d+) \([^)]*\)/, 'Question $1')}`);
      for (const q of sec.questions) { if (questionIds.has(q.id)) errors.push(`${where}: the question id "${q.id}" is used twice in this lab.`); questionIds.add(q.id); }
    }
    if (sec.kind === 'procedure' && !sec.steps.some((s) => s.trim())) errors.push(`${where}: add at least one step.`);
    if (sec.kind === 'data') {
      if (!sec.columns.length) errors.push(`${where}: add at least one column.`);
      sec.columns.forEach((c, k) => {
        if (!ID_RE.test(c.id)) errors.push(`${where}: column ${k + 1} needs an id of letters, digits and "_" that starts with a letter.`);
        else if (RESERVED.has(c.id)) errors.push(`${where}: "${c.id}" is a function or constant name. Use another column id.`);
        else if (dataCols.has(c.id)) errors.push(`${where}: two columns use the id "${c.id}".`);
        dataCols.add(c.id);
        if (!c.label) errors.push(`${where}: column ${k + 1} needs a heading.`);
      });
    }
    if (sec.kind === 'calculations') {
      if (!sec.steps.length) errors.push(`${where}: add at least one step.`);
      const known = new Set();
      sec.steps.forEach((s, k) => {
        const w = `${where}, step ${k + 1}`;
        if (!ID_RE.test(s.id)) errors.push(`${w}: needs an id of letters, digits and "_" that starts with a letter.`);
        else if (RESERVED.has(s.id) || dataCols.has(s.id) || stepIds.has(s.id)) errors.push(`${w}: the id "${s.id}" is already taken. Use a different one.`);
        stepIds.add(s.id);
        if (!s.label) errors.push(`${w}: add a label students will see.`);
        try {
          const vars = astVariables(parseExpression(s.formula));
          for (const v of vars) {
            const base = v.replace(/_\d+$/, '');
            if (!dataCols.has(v) && !dataCols.has(base) && !known.has(v) && v !== 'n') errors.push(`${w}: the formula uses "${v}", which is not a data column or an earlier step.`);
          }
        } catch (e) { errors.push(`${w}: the formula does not work (${e.message}).`); }
        known.add(s.id);
      });
    }
    if (sec.kind === 'graph') {
      if (!dataCols.has(sec.xColumn)) errors.push(`${where}: choose the data column for the x axis.`);
      if (!dataCols.has(sec.yColumn)) errors.push(`${where}: choose the data column for the y axis.`);
    }
    if (sec.kind === 'conclusion') {
      if (!sec.prompts.length) errors.push(`${where}: add at least one prompt.`);
      const pids = new Set();
      sec.prompts.forEach((p, k) => {
        if (!ID_RE.test(p.id) || pids.has(p.id)) errors.push(`${where}: prompt ${k + 1} needs its own id.`);
        pids.add(p.id);
        if (!p.text.trim()) errors.push(`${where}: prompt ${k + 1} is empty.`);
      });
    }
  }
  const rids = new Set();
  lab.rubric.forEach((r, k) => {
    if (!ID_RE.test(r.id) || rids.has(r.id)) errors.push(`Rubric: row ${k + 1} needs its own id.`);
    rids.add(r.id);
    if (!r.label) errors.push(`Rubric: row ${k + 1} needs a label.`);
  });
  return { valid: errors.length === 0, errors };
}

export const sectionsOf = (lab, kind) => (lab.sections || []).filter((s) => s.kind === kind);
export const allQuestions = (lab, kinds = QUESTION_KINDS) => (lab.sections || []).filter((s) => kinds.includes(s.kind)).flatMap((s) => s.questions || []);
export const dataSection = (lab) => sectionsOf(lab, 'data')[0] || null;

/* ------------------------------------------------------------------ notebook shape and sharing */

/** 'group' when the lab has groups and the section is a shared kind, else 'self'. */
export const scopeOf = (lab, section) => (lab.groups && SHARED_KINDS.includes(section.kind) ? 'group' : 'self');

/** Slot id for one photo of a data section (each photo is stored on its own so a section stays under the cell limit). */
export const photoSlot = (sectionId, n) => `${sectionId}~p${n}`;
export const parsePhotoSlot = (id) => { const m = /^(.+)~p([1-4])$/.exec(String(id || '')); return m ? { sectionId: m[1], n: Number(m[2]) } : null; };

/** Short text for the contribution log. `before` and `after` are section values. */
export function summarizeChange(kind, before, after) {
  const b = isObj(before) ? before : {};
  const a = isObj(after) ? after : {};
  if (kind === 'data') {
    const cells = (v) => { const o = {}; for (const [r, row] of Object.entries(isObj(v.cells) ? v.cells : {})) for (const [c, t] of Object.entries(isObj(row) ? row : {})) o[`${r}.${c}`] = str(t); return o; };
    const x = cells(b); const y = cells(a);
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
    let n = 0; for (const k of keys) if ((x[k] || '') !== (y[k] || '')) n++;
    return n ? `changed ${n} data cell${n === 1 ? '' : 's'}` : 'edited the data table';
  }
  if (kind === 'procedure') {
    const ticks = (v) => (Array.isArray(v.done) ? v.done.filter(Boolean).length : 0);
    return `${ticks(a)} of the procedure steps ticked off`;
  }
  if (kind === 'photo') return a.url ? 'added a photo' : 'removed a photo';
  if (kind === 'conclusion') return 'edited the conclusion';
  if (kind === 'calculations') return 'edited the calculations';
  return `edited ${SECTION_LABELS[kind] ? SECTION_LABELS[kind].toLowerCase() : 'a section'}`;
}

/* ------------------------------------------------------------------ safety and questions */

/** Whether every safety question has a fully correct answer. `answers` = { questionId: answer }. */
export function safetyResult(lab, answers) {
  const qs = allQuestions(lab, ['safety']);
  const a = isObj(answers) ? answers : {};
  const wrong = qs.filter((q) => !gradeQuestion(q, a[q.id]).isCorrect).map((q) => q.id);
  return { total: qs.length, correct: qs.length - wrong.length, wrong, passed: wrong.length === 0 };
}

/** Pre-lab: how many are answered and, for auto-graded types, how many are right. */
export function prelabResult(lab, answers) {
  const qs = allQuestions(lab, ['prelab']);
  const a = isObj(answers) ? answers : {};
  let answered = 0; let correct = 0; let points = 0; let possible = 0;
  for (const q of qs) {
    const g = gradeQuestion(q, a[q.id]);
    if (g.answered) answered++;
    if (g.isCorrect) correct++;
    points += g.pointsEarned; possible += g.pointsPossible;
  }
  return { total: qs.length, answered, correct, points: round(points, 8), possible: round(possible, 8) };
}

/* ------------------------------------------------------------------ data table */

const typedDecimals = (t) => { const m = /^[^eE×x*]*?\.(\d*)/.exec(String(t).trim()); return m ? m[1].length : 0; };

/** One typed value: { status: 'empty'|'ok'|'notnumber'|'decimals'|'sigfigs', value?, message? }. */
export function checkCell(col, text) {
  const t = str(text).trim();
  if (!t) return { status: 'empty' };
  if (col.type !== 'number') return { status: 'ok' };
  const value = parseNumber(t, { unit: col.unit });
  if (Number.isNaN(value)) return { status: 'notnumber', message: `Enter ${col.label.toLowerCase()} as a number${col.unit ? `, without the unit (${col.unit})` : ''}.` };
  if (Number.isInteger(col.decimals) && typedDecimals(t) !== col.decimals) {
    return { status: 'decimals', value, message: `Record ${col.label.toLowerCase()} to ${col.decimals} decimal place${col.decimals === 1 ? '' : 's'}, as the instrument reads.` };
  }
  if (Number.isInteger(col.sigFigs) && countSigFigs(t) !== col.sigFigs) {
    return { status: 'sigfigs', value, message: `Use ${col.sigFigs} significant figure${col.sigFigs === 1 ? '' : 's'} for ${col.label.toLowerCase()}.` };
  }
  return { status: 'ok', value };
}

const cellText = (cells, r, c) => (isObj(cells) && isObj(cells[r]) ? str(cells[r][c]) : '');

/** Check the whole table. complete = every needed cell filled with a readable value. Decimal and sig fig slips are warnings. */
export function checkData(section, cells) {
  const issues = [];
  let filled = 0; let total = 0;
  for (let r = 0; r < section.trials; r++) {
    for (const col of section.columns) {
      if (col.optional) continue;
      total++;
      const res = checkCell(col, cellText(cells, r, col.id));
      if (res.status === 'empty') { issues.push({ row: r, col: col.id, status: 'empty', message: `Fill in ${col.label.toLowerCase()} for ${section.rowLabel.toLowerCase()} ${r + 1}.` }); continue; }
      filled++;
      if (res.status !== 'ok') issues.push({ row: r, col: col.id, status: res.status, message: res.message });
    }
  }
  const blocking = issues.filter((i) => i.status === 'empty' || i.status === 'notnumber');
  return { total, filled, complete: blocking.length === 0 && total > 0, issues, warnings: issues.filter((i) => i.status === 'decimals' || i.status === 'sigfigs') };
}

/** Variables for a formula: this trial's values, `<col>_<n>` for every trial, and (aggregate) the mean of each numeric column. */
export function dataScope(section, cells, row = null) {
  const scope = {};
  const sums = {};
  let trialsUsed = 0;
  for (let r = 0; r < section.trials; r++) {
    let any = false;
    for (const col of section.columns) {
      if (col.type !== 'number') continue;
      const v = parseNumber(cellText(cells, r, col.id), { unit: col.unit });
      if (Number.isNaN(v)) continue;
      any = true;
      scope[`${col.id}_${r + 1}`] = v;
      (sums[col.id] = sums[col.id] || []).push(v);
      if (row === r) scope[col.id] = v;
    }
    if (any) trialsUsed++;
  }
  if (row === null) for (const [id, list] of Object.entries(sums)) scope[id] = list.reduce((a, b) => a + b, 0) / list.length;
  scope.n = trialsUsed;
  return scope;
}

/** Row indexes with at least one readable number. */
export function filledRows(section, cells) {
  const out = [];
  for (let r = 0; r < section.trials; r++) {
    if (section.columns.some((c) => c.type === 'number' && !Number.isNaN(parseNumber(cellText(cells, r, c.id), { unit: c.unit })))) out.push(r);
  }
  return out;
}

/* ------------------------------------------------------------------ calculations (consistent-error check) */

const within = (value, expected, tolPct) => {
  if (!isNum(value) || !isNum(expected)) return false;
  const diff = Math.abs(value - expected);
  if (expected === 0) return diff <= 1e-9;
  return diff <= Math.abs(expected) * (Math.max(0, tolPct) / 100) + 1e-12;
};

const evalSafe = (formula, scope) => { try { return evalFormula(formula, scope); } catch { return null; } };

/** Percent error against an accepted value, or null. */
export const percentError = (value, accepted) => (isNum(value) && isNum(accepted) && accepted !== 0 ? round((Math.abs(value - accepted) / Math.abs(accepted)) * 100, 4) : null);

/**
 * Check a calculations section against the student's own data.
 *   answers: { stepId: { all: 'text' } | { '0': 'text', '1': 'text' } }   (keys are trial indexes for a perTrial step)
 * -> { steps: [{ id, label, rows: [{ key, trial?, status, expected, expectedCarried, value, sigFigsOk, percentError? }] }],
 *      earned, possible, pct }   status: 'correct' | 'consistent' | 'wrong' | 'empty' | 'nodata'
 */
export function checkCalculations(section, data, cells, answers) {
  const ans = isObj(answers) ? answers : {};
  const rows = filledRows(data, cells);
  const idealByStep = {}; // stepId -> { key: value }
  const out = [];
  let earned = 0; let possible = 0;
  for (const step of section.steps) {
    const keys = step.perTrial ? rows.map(String) : ['all'];
    const stepRows = [];
    idealByStep[step.id] = {};
    for (const key of keys) {
      const row = key === 'all' ? null : Number(key);
      const base = dataScope(data, cells, row);
      const priorIdeal = {}; const priorOwn = {};
      const mean = (list) => { const v = list.filter(isNum); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : undefined; };
      for (const prev of section.steps) {
        if (prev.id === step.id) break;
        const ideals = idealByStep[prev.id] || {};
        const mine = isObj(ans[prev.id]) ? ans[prev.id] : {};
        const own = (k) => { const t = str(mine[k]).trim(); const x = t ? parseNumber(t, { unit: prev.unit }) : NaN; return Number.isNaN(x) ? undefined : x; };
        let ideal; let typed;
        if (!prev.perTrial) { ideal = ideals.all; typed = own('all'); }
        else if (key === 'all') { ideal = mean(Object.values(ideals)); typed = mean(Object.keys(ideals).map(own)); }
        else { ideal = ideals[key]; typed = own(key); }
        if (isNum(ideal)) priorIdeal[prev.id] = ideal;
        const carry = isNum(typed) ? typed : ideal;
        if (isNum(carry)) priorOwn[prev.id] = carry;
      }
      const expected = evalSafe(step.formula, { ...base, ...priorIdeal });
      if (isNum(expected)) idealByStep[step.id][key] = expected;
      const carried = evalSafe(step.formula, { ...base, ...priorOwn });
      const text = str(isObj(ans[step.id]) ? ans[step.id][key] : '').trim();
      const value = text ? parseNumber(text, { unit: step.unit }) : NaN;
      let status;
      if (!isNum(expected)) status = 'nodata';
      else if (!text) status = 'empty';
      else if (Number.isNaN(value)) status = 'wrong';
      else if (within(value, expected, step.tolerance)) status = 'correct';
      else if (isNum(carried) && within(value, carried, step.tolerance)) status = 'consistent';
      else status = 'wrong';
      const res = { key, status, expected: isNum(expected) ? round(expected, 6) : null, expectedCarried: isNum(carried) ? round(carried, 6) : null, value: Number.isNaN(value) ? null : value,
        sigFigsOk: step.sigFigs && text && !Number.isNaN(value) ? countSigFigs(text) === step.sigFigs : null };
      if (row !== null) res.trial = row + 1;
      if (step.reference !== undefined && res.value !== null) res.percentError = percentError(res.value, step.reference);
      stepRows.push(res);
      if (status !== 'nodata') { possible++; if (status === 'correct' || status === 'consistent') earned++; }
    }
    out.push({ id: step.id, label: step.label, unit: step.unit, rows: stepRows });
  }
  return { steps: out, earned, possible, pct: possible ? Math.round((earned / possible) * 100) : 0 };
}

/* ------------------------------------------------------------------ graph */

/** [[x, y], …] from two numeric data columns. */
export function graphPoints(graph, data, cells) {
  const xc = data.columns.find((c) => c.id === graph.xColumn);
  const yc = data.columns.find((c) => c.id === graph.yColumn);
  if (!xc || !yc) return [];
  const pts = [];
  for (let r = 0; r < data.trials; r++) {
    const x = parseNumber(cellText(cells, r, xc.id), { unit: xc.unit });
    const y = parseNumber(cellText(cells, r, yc.id), { unit: yc.unit });
    if (!Number.isNaN(x) && !Number.isNaN(y)) pts.push([x, y]);
  }
  return pts;
}

/** Least squares line: { slope, intercept, r2 } or null with fewer than two different x values. */
export function bestFit(points) {
  const p = (Array.isArray(points) ? points : []).filter((q) => isNum(q[0]) && isNum(q[1]));
  const n = p.length;
  if (n < 2) return null;
  const mx = p.reduce((a, q) => a + q[0], 0) / n;
  const my = p.reduce((a, q) => a + q[1], 0) / n;
  const sxx = p.reduce((a, q) => a + (q[0] - mx) ** 2, 0);
  if (sxx === 0) return null;
  const sxy = p.reduce((a, q) => a + (q[0] - mx) * (q[1] - my), 0);
  const syy = p.reduce((a, q) => a + (q[1] - my) ** 2, 0);
  const slope = sxy / sxx;
  return { slope: round(slope, 6), intercept: round(my - slope * mx, 6), r2: syy === 0 ? 1 : round((sxy * sxy) / (sxx * syy), 6) };
}

/** Axis ranges with a little room; an axis that starts near zero starts at zero. */
export function graphChart(graph, data, points) {
  const xc = data.columns.find((c) => c.id === graph.xColumn) || {};
  const yc = data.columns.find((c) => c.id === graph.yColumn) || {};
  const axis = (vals) => {
    if (!vals.length) return [0, 10];
    let lo = Math.min(...vals); let hi = Math.max(...vals);
    if (hi === lo) { hi = lo + 1; lo -= 1; }
    const pad = (hi - lo) * 0.1;
    lo -= pad; hi += pad;
    if (lo >= 0 && lo < (hi - lo) * 0.5) lo = 0;
    return [Number(lo.toPrecision(3)), Number(hi.toPrecision(3))];
  };
  const [xMin, xMax] = axis(points.map((p) => p[0]));
  const [yMin, yMax] = axis(points.map((p) => p[1]));
  const label = (c) => `${c.label || ''}${c.unit ? ` (${c.unit})` : ''}`.trim();
  return { xMin, xMax, yMin, yMax, xLabel: label(xc), yLabel: label(yc) };
}

/* ------------------------------------------------------------------ simulated data */

/** Realistic readings for a student who missed the lab: seeded by the student, so the same student always gets the same numbers. */
export function simulateData(lab, section, seed) {
  const noise = lab.simulatedData && isNum(lab.simulatedData.noisePct) ? lab.simulatedData.noisePct : 2;
  const cells = {};
  for (let r = 0; r < section.trials; r++) {
    cells[r] = {};
    for (const col of section.columns) {
      if (col.type !== 'number' || !col.sim) { cells[r][col.id] = ''; continue; }
      const rand = seededRand(`${seed}|${lab.code}|${section.id}|${col.id}|${r}`);
      const pct = isNum(col.sim.noisePct) ? col.sim.noisePct : noise;
      const value = (col.sim.base + (col.sim.step || 0) * r) * (1 + ((rand() * 2 - 1) * pct) / 100);
      const decimals = Number.isInteger(col.decimals) ? col.decimals : 2;
      cells[r][col.id] = col.sigFigs ? Number(value.toPrecision(col.sigFigs)).toPrecision(col.sigFigs) : value.toFixed(decimals);
    }
  }
  return cells;
}

export const canSimulate = (lab) => !!(lab.simulatedData && lab.simulatedData.enabled && dataSection(lab) && dataSection(lab).columns.some((c) => c.sim));

/* ------------------------------------------------------------------ groups */

/** Split emails into groups of about `size` (the last groups are balanced, never a single leftover). Seeded shuffle. */
export function autoGroups(emails, size = DEFAULT_GROUP_SIZE, seed = 'groups') {
  const list = [...new Set((emails || []).map((e) => str(e).trim().toLowerCase()).filter(Boolean))];
  const rand = seededRand(seed);
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  const count = Math.max(1, Math.ceil(list.length / Math.max(2, size)));
  const groups = Array.from({ length: count }, (_, i) => ({ id: `g${i + 1}`, name: `Group ${i + 1}`, emails: [] }));
  list.forEach((e, i) => groups[i % count].emails.push(e));
  return groups.filter((g) => g.emails.length);
}

/* ------------------------------------------------------------------ progress, submission, rubric */

/**
 * Where a student is. `values` = { sectionId: value } as stored (see the section shapes in js/views/lab.js).
 * -> { sections: { id: { done, label } }, doneCount, total, safetyPassed }
 */
export function labProgress(lab, values) {
  const v = isObj(values) ? values : {};
  const out = {};
  const data = dataSection(lab);
  const dataValue = data && isObj(v[data.id]) ? v[data.id] : {};
  let safetyPassed = true;
  for (const sec of lab.sections) {
    const val = isObj(v[sec.id]) ? v[sec.id] : {};
    let done = false;
    switch (sec.kind) {
      case 'purpose': done = true; break;
      case 'prelab': { const r = prelabResult({ sections: [sec] }, val.answers); done = r.total > 0 && r.answered === r.total; break; }
      case 'safety': { const r = safetyResult({ sections: [sec] }, val.answers); done = r.passed && r.total > 0; if (!done) safetyPassed = false; break; }
      case 'procedure': done = !sec.steps.filter((s) => s.trim()).length || (Array.isArray(val.done) && sec.steps.every((s, i) => !s.trim() || val.done[i])); break;
      case 'data': done = checkData(sec, val.cells).complete; break;
      case 'calculations': { const r = data ? checkCalculations(sec, data, dataValue.cells, val.answers) : { steps: [] }; done = r.steps.length > 0 && r.steps.every((s) => s.rows.length > 0 && s.rows.every((x) => x.status !== 'empty')); break; }
      case 'graph': done = data ? graphPoints(sec, data, dataValue.cells).length >= 2 : false; break;
      case 'conclusion': done = sec.prompts.every((p) => str(isObj(val.answers) ? val.answers[p.id] : '').trim().length > 0); break;
      default: break;
    }
    out[sec.id] = { done };
  }
  const total = lab.sections.length;
  return { sections: out, doneCount: Object.values(out).filter((s) => s.done).length, total, safetyPassed };
}

/** What stops a student from handing the notebook in: [{ id, title, reason }]. Empty = ready. */
export function submitBlockers(lab, values) {
  const progress = labProgress(lab, values);
  const reasons = {
    prelab: 'Answer every pre-lab question.', safety: 'Answer every safety question correctly.', procedure: 'Tick off every procedure step.',
    data: 'Fill in the data table.', calculations: 'Fill in every calculation.', graph: 'The graph needs at least two points from your data.', conclusion: 'Answer every conclusion prompt.',
  };
  return lab.sections.filter((s) => reasons[s.kind] && !progress.sections[s.id].done).map((s) => ({ id: s.id, title: s.title, reason: reasons[s.kind] }));
}

export const labPoints = (lab) => (lab.rubric || []).reduce((a, r) => a + (Number(r.points) || 0), 0);

/** Keep only known rubric rows and clamp each score to 0..points. -> { grades, total, possible, percent } */
export function normalizeGrades(lab, grades) {
  const g = isObj(grades) ? grades : {};
  const out = {};
  let total = 0;
  for (const r of lab.rubric || []) {
    if (g[r.id] === undefined || g[r.id] === null || g[r.id] === '') continue;
    const n = Number(g[r.id]);
    if (!Number.isFinite(n)) continue;
    out[r.id] = Math.min(r.points, Math.max(0, Math.round(n * 100) / 100));
    total += out[r.id];
  }
  const possible = labPoints(lab);
  return { grades: out, total: Math.round(total * 100) / 100, possible, percent: possible ? Math.round((total / possible) * 100) : 0 };
}

/** Plain-text status line for a calculation row, shared by the student check and the teacher view. */
export function statusText(status) {
  return { correct: 'Matches your data', consistent: 'Consistent with your earlier answer', wrong: 'Does not match your data', empty: 'Not answered', nodata: 'Needs data first' }[status] || '';
}
