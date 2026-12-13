#!/usr/bin/env node
// ChemSIS seed fixture generator. Deterministic (seeded PRNG, no dependencies, no clock).
// Writes test/fixtures/sis/seed.json: fake data shaped like the merged-record contract in docs/ARCHITECTURE.md ("ChemSIS").
//   node scripts/build-sis-fixture.mjs
// Every name, email and note is fake (addresses end in @example.test). Change SEED only on purpose: tests count on the shape, not the values.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SEED = 20261210;
const AS_OF = '2026-12-12T12:00:00-08:00';
const OUT = fileURLToPath(new URL('../test/fixtures/sis/seed.json', import.meta.url));

function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = prng(SEED);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const half = (n) => Math.round(n * 2) / 2;
const pad = (n, w = 2) => String(n).padStart(w, '0');

// Pacific time: PDT until Nov 1 2026, PST after.
const at = (date, hm = '23:59') => `${date}T${hm}:00${date < '2026-11-01' ? '-07:00' : '-08:00'}`;

// ---------- settings (BUSD 2026-27, plan section 1) ----------
const settings = {
  categories: [
    { id: 'cat_tests', group: 'Assessments', name: 'Unit Tests', weight: 35, order: 1 },
    { id: 'cat_quizzes', group: 'Assessments', name: 'Quizzes', weight: 20, order: 2 },
    { id: 'cat_cers', group: 'Labs', name: 'CERs/Projects', weight: 20, order: 3 },
    { id: 'cat_labs', group: 'Labs', name: 'Labs/Activities', weight: 10, order: 4 },
    { id: 'cat_notebook', group: '', name: 'Notebook/Engagement/Practice', weight: 15, order: 5 },
  ],
  quarters: [
    { id: 'q1', name: 'Q1', start: '2026-08-06', end: '2026-10-08' },
    { id: 'q2', name: 'Q2', start: '2026-10-13', end: '2026-12-18' },
    { id: 'q3', name: 'Q3', start: '2027-01-11', end: '2027-03-19' },
    { id: 'q4', name: 'Q4', start: '2027-03-22', end: '2027-06-03' },
  ],
  missingZero: true,
  updatedBy: 'teacher@example.test',
  updatedAt: at('2026-08-01', '09:00'),
};
const quarterOf = (iso) => { const d = iso.slice(0, 10); const q = settings.quarters.find((x) => d >= x.start && d <= x.end); return q ? q.id : ''; };

// ---------- tags and tests ----------
const tags = [
  { id: 'tg_atomic', ownerEmail: 'teacher@example.test', name: 'Atomic structure', color: 'blue', description: 'Protons, neutrons, electrons, isotopes', firstTestCode: 'FX-QZ-ATOMS', createdAt: at('2026-08-10', '10:00'), updatedAt: at('2026-08-10', '10:00'), deletedAt: '', mergedInto: '' },
  { id: 'tg_units1', ownerEmail: 'teacher@example.test', name: 'Units', color: 'gray', description: '', firstTestCode: 'FX-QZ-ATOMS', createdAt: at('2026-08-10', '10:00'), updatedAt: at('2026-08-10', '10:00'), deletedAt: '', mergedInto: '' },
  { id: 'tg_bondng', ownerEmail: 'teacher@example.test', name: 'Bonding', color: 'violet', description: 'Ionic, covalent, metallic', firstTestCode: 'FX-UNIT1', createdAt: at('2026-09-01', '10:00'), updatedAt: at('2026-09-01', '10:00'), deletedAt: '', mergedInto: '' },
  { id: 'tg_lewis1', ownerEmail: 'teacher@example.test', name: 'Lewis structures', color: 'teal', description: '', firstTestCode: 'FX-UNIT1', createdAt: at('2026-09-01', '10:00'), updatedAt: at('2026-09-01', '10:00'), deletedAt: '', mergedInto: '' },
  { id: 'tg_molmas', ownerEmail: 'teacher@example.test', name: 'Molar mass', color: 'green', description: '', firstTestCode: 'FX-QZ-MOLAR', createdAt: at('2026-10-14', '10:00'), updatedAt: at('2026-10-14', '10:00'), deletedAt: '', mergedInto: '' },
  { id: 'tg_moles1', ownerEmail: 'teacher@example.test', name: 'Moles', color: 'orange', description: 'Mole conversions and Avogadro', firstTestCode: 'FX-QZ-MOLAR', createdAt: at('2026-10-14', '10:00'), updatedAt: at('2026-10-14', '10:00'), deletedAt: '', mergedInto: '' },
  { id: 'tg_molold', ownerEmail: 'teacher@example.test', name: 'Mole concept (old)', color: 'orange', description: '', firstTestCode: 'FX-QZ-MOLES', createdAt: at('2026-10-30', '10:00'), updatedAt: at('2026-11-02', '10:00'), deletedAt: at('2026-11-02', '10:00'), mergedInto: 'tg_moles1' },
  { id: 'tg_stoich', ownerEmail: 'teacher@example.test', name: 'Stoichiometry', color: 'rose', description: 'Mole ratios and limiting reactants', firstTestCode: 'FX-QZ-MOLES', createdAt: at('2026-10-30', '10:00'), updatedAt: at('2026-10-30', '10:00'), deletedAt: '', mergedInto: '' },
  { id: 'tg_gaslaw', ownerEmail: 'teacher@example.test', name: 'Gas laws', color: 'blue', description: '', firstTestCode: 'FX-UNIT2', createdAt: at('2026-11-10', '10:00'), updatedAt: at('2026-11-10', '10:00'), deletedAt: '', mergedInto: '' },
];

// code, title, questions, points each, tag pool, pool draw (a section that draws a subset)
const testDefs = [
  { code: 'FX-QZ-ATOMS', title: 'Quiz 1: Atoms (fixture)', n: 5, pts: 2, pool: ['tg_atomic', 'tg_units1', 'tg_molmas', 'tg_bondng'] },
  { code: 'FX-UNIT1', title: 'Unit 1 test (fixture)', n: 10, pts: 3, pool: ['tg_atomic', 'tg_bondng', 'tg_lewis1', 'tg_units1', 'tg_molmas'] },
  { code: 'FX-QZ-MOLAR', title: 'Quiz 2: Molar mass (fixture)', n: 5, pts: 2, pool: ['tg_molmas', 'tg_units1', 'tg_moles1', 'tg_atomic'] },
  { code: 'FX-QZ-MOLES', title: 'Quiz 3: Moles (fixture)', n: 5, pts: 2, pool: ['tg_moles1', 'tg_molold', 'tg_molmas', 'tg_stoich', 'tg_units1'], forceFirst: ['tg_molold', 'tg_stoich', 'tg_units1'] },
  { code: 'FX-UNIT2', title: 'Unit 2 test, draws 12 of 16 (fixture)', n: 16, pts: 2, draw: 12, pool: ['tg_moles1', 'tg_stoich', 'tg_molmas', 'tg_units1', 'tg_gaslaw', 'tg_bondng'] },
  { code: 'FX-QZ-GAS', title: 'Quiz 4: Gases (fixture)', n: 5, pts: 2, pool: ['tg_gaslaw', 'tg_units1', 'tg_moles1', 'tg_stoich'] },
  { code: 'FX-PRAC-MOLES', title: 'Moles practice set (fixture)', n: 8, pts: 2, pool: ['tg_moles1', 'tg_stoich', 'tg_units1', 'tg_molmas'] },
  { code: 'FX-QZ-BOND', title: 'Quiz 5: Bonding (fixture)', n: 5, pts: 2, pool: ['tg_bondng', 'tg_lewis1', 'tg_atomic', 'tg_units1'] },
];
const tests = testDefs.map((d) => {
  const questions = [];
  for (let i = 1; i <= d.n; i++) {
    let ids;
    if (i === 1 && d.forceFirst) ids = d.forceFirst.slice();
    else { ids = shuffle(d.pool).slice(0, 3 + (rnd() < 0.35 ? 1 : 0)); }
    questions.push({ id: `q${i}`, type: 'mcq', points: d.pts, tags: ids });
  }
  const section = { id: 's1', title: 'Questions', questions };
  if (d.draw) section.pool = { draw: d.draw };
  return { code: d.code, title: d.title, sections: [section] };
});
const testByCode = Object.fromEntries(tests.map((t) => [t.code, t]));
const possibleOf = (code) => { const d = testDefs.find((x) => x.code === code); return (d.draw || d.n) * d.pts; };

// ---------- items (one set for every class) ----------
// kind cw = linked to a ChemistryWorks test; cat '' = needs a category.
const itemDefs = [
  { key: 'atoms', kind: 'cw', test: 'FX-QZ-ATOMS', title: 'Quiz 1: Atoms', cat: 'cat_quizzes', assigned: '2026-09-14', due: '2026-09-17', release: 'all' },
  { key: 'unit1', kind: 'cw', test: 'FX-UNIT1', title: 'Unit 1 test', cat: 'cat_tests', assigned: '2026-10-01', due: '2026-10-06', release: 'all' },
  { key: 'molar', kind: 'cw', test: 'FX-QZ-MOLAR', title: 'Quiz 2: Molar mass', cat: 'cat_quizzes', assigned: '2026-10-19', due: '2026-10-22', release: 'all' },
  { key: 'lab1', kind: 'manual', title: 'Mole lab check-in', cat: 'cat_labs', possible: 10, assigned: '2026-10-20', due: '2026-10-23' },
  { key: 'cer1', kind: 'manual', title: 'CER 1: Mass in a reaction', cat: 'cat_cers', possible: 20, assigned: '2026-10-22', due: '2026-10-29' },
  { key: 'nb1', kind: 'manual', title: 'Notebook check 1', cat: 'cat_notebook', possible: 10, assigned: '2026-10-26', due: '2026-10-30' },
  { key: 'moles', kind: 'cw', test: 'FX-QZ-MOLES', title: 'Quiz 3: Moles', cat: 'cat_quizzes', assigned: '2026-11-02', due: '2026-11-05', release: 'all' },
  { key: 'lab2', kind: 'manual', title: 'Stoichiometry lab', cat: 'cat_labs', possible: 25, assigned: '2026-11-09', due: '2026-11-12' },
  { key: 'unit2', kind: 'cw', test: 'FX-UNIT2', title: 'Unit 2 test', cat: 'cat_tests', assigned: '2026-11-16', due: '2026-11-19', release: 'most' },
  { key: 'prac', kind: 'cw', test: 'FX-PRAC-MOLES', title: 'Moles practice set', cat: '', assigned: '2026-11-23', due: '2026-11-30', release: 'all' },
  { key: 'sheet', kind: 'manual', title: 'Paper worksheet: gas laws', cat: '', possible: 10, assigned: '2026-11-24', due: '2026-12-01' },
  { key: 'cer2', kind: 'manual', title: 'CER 2: Limiting reactant', cat: 'cat_cers', possible: 20, assigned: '2026-11-25', due: '2026-12-03' },
  { key: 'nb2', kind: 'manual', title: 'Notebook check 2', cat: 'cat_notebook', possible: 10, assigned: '2026-11-30', due: '2026-12-04', released: false },
  { key: 'gas', kind: 'cw', test: 'FX-QZ-GAS', title: 'Quiz 4: Gases', cat: 'cat_quizzes', assigned: '2026-12-07', due: '2026-12-10', release: 'none' },
  { key: 'ec', kind: 'manual', title: 'Extra credit: element poster', cat: 'cat_notebook', possible: 0, assigned: '2026-12-01', due: '2026-12-11' },
  { key: 'bond', kind: 'cw', test: 'FX-QZ-BOND', title: 'Quiz 5: Bonding', cat: 'cat_quizzes', assigned: '2026-12-11', due: '2026-12-16', release: 'none' },
  { key: 'cer3', kind: 'manual', title: 'CER 3: Gas pressure', cat: 'cat_cers', possible: 20, assigned: '2026-12-08', due: '2026-12-17' },
];
const items = itemDefs.map((d) => ({
  id: `it_${d.key}`,
  title: d.title,
  categoryId: d.cat,
  pointsPossible: d.kind === 'cw' ? possibleOf(d.test) : d.possible,
  assignedAt: at(d.assigned, '08:00'),
  dueAt: at(d.due),
  source: d.kind,
  cwKey: d.kind === 'cw' ? d.test : '',
  released: d.released !== false,
  quarter: quarterOf(d.due),
  createdBy: d.kind === 'cw' ? 'system' : 'tutor.a@example.test',
  createdAt: at(d.assigned, '08:00'),
}));

// ---------- classes and students ----------
const classes = [
  { id: 'cl_fx0002', name: 'Chemistry (fixture) P2', period: '2' },
  { id: 'cl_fx0005', name: 'Chemistry (fixture) P5', period: '5' },
];
const NATO = ['Alfa', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliett', 'Kilo', 'Lima', 'Mike', 'November', 'Oscar', 'Papa', 'Quebec', 'Romeo', 'Sierra', 'Tango', 'Uniform', 'Victor', 'Whiskey', 'Xray', 'Yankee', 'Zulu'];
const LASTS = ['Testerson', 'Fixturewick', 'Mockley', 'Samplestein', 'Dummerton', 'Seedsworth', 'Fakerman', 'Placeholdt', 'Stubbs', 'Notreal', 'Pretendley', 'Synthman'];
const LONG = {
  'cl_fx0002:3': 'Bartholomew-Maximilian Fitzgerald-Montgomery Testerson-Vanderbilt-Smythe',
  'cl_fx0002:17': 'Wolfeschlegelsteinhausenbergerdorff Fakename-Placeholderington the Third',
  'cl_fx0005:9': 'Maria de los Angeles Guadalupe Fixturez y Samplez de la Mockera Segunda',
  'cl_fx0005:30': 'Q',
};
LONG['cl_fx0005:30'] = 'Alexandria-Anastasia Pretendley-Notreal-Synthman-Dummerton-Stubbs (fixture)';

const SPECIAL = { threeAcc: 'cl_fx0002:0', noCounted: 'cl_fx0002:1', overrideHigh: 'cl_fx0002:2', manyMissing: 'cl_fx0002:5', overrideLow: 'cl_fx0005:6', excusedFew: 'cl_fx0005:4' };

const students = {};
classes.forEach((c, ci) => {
  students[c.id] = [];
  for (let i = 0; i < 36; i++) {
    const key = `${c.id}:${i}`;
    const name = LONG[key] || `${NATO[(i + 13 * ci) % 26]} ${LASTS[(i + 5 * ci) % 12]}`;
    const ability = 0.5 + rnd() * 0.5;
    students[c.id].push({
      key, email: `student${pad(i + 1)}.p${c.period}@example.test`, name, picture: '',
      ability: key === SPECIAL.manyMissing ? 0.55 : ability,
      accommodations: [], notes: [],
    });
  }
});
const S = (key) => { const [cid, i] = key.split(':'); return students[cid][Number(i)]; };

S(SPECIAL.threeAcc).accommodations = [
  { testCode: '*', extraTime: 1.5, extraAttempts: 0, reducedChoices: false, readAloud: true, extensionUntil: '', notes: 'Fixture: time and a half on everything', updatedBy: 'teacher@example.test', updatedAt: at('2026-08-20', '09:00') },
  { testCode: 'FX-UNIT1', extraTime: 0, extraAttempts: 1, reducedChoices: false, readAloud: false, extensionUntil: '', notes: 'Fixture: one extra attempt', updatedBy: 'teacher@example.test', updatedAt: at('2026-09-02', '09:00') },
  { testCode: 'FX-UNIT2', extraTime: 0, extraAttempts: 0, reducedChoices: true, readAloud: false, extensionUntil: at('2026-11-21'), notes: 'Fixture: reduced choices and an extension', updatedBy: 'teacher@example.test', updatedAt: at('2026-11-10', '09:00') },
];
S('cl_fx0005:11').accommodations = [{ testCode: '*', extraTime: 2, extraAttempts: 0, reducedChoices: false, readAloud: false, extensionUntil: '', notes: 'Fixture: double time', updatedBy: 'teacher@example.test', updatedAt: at('2026-08-22', '09:00') }];
S('cl_fx0005:20').accommodations = [{ testCode: 'FX-UNIT1', extraTime: 0, extraAttempts: 0, reducedChoices: false, readAloud: true, extensionUntil: '', notes: '', updatedBy: 'teacher@example.test', updatedAt: at('2026-09-02', '09:00') }];

const NOTE_TEXTS = [
  'Fixture note: prefers working with a partner on labs.',
  'Fixture note: came to tutoring twice, asked about limiting reactants.',
  'Fixture note: parent email sent about missing CER (fake).',
  'Fixture note: strong with units, weak on balancing.',
  'Fixture note: PRIVATE tutor-only remark that must never reach a student.',
  'Fixture note: moved seats after Unit 2.',
];
[['cl_fx0002:0', 0], ['cl_fx0002:5', 1], ['cl_fx0002:5', 2], ['cl_fx0002:9', 3], ['cl_fx0005:6', 4], ['cl_fx0005:12', 5]].forEach(([key, n], i) => {
  S(key).notes.push({ id: `nt_${pad(i + 1)}`, note: NOTE_TEXTS[n], by: i % 2 ? 'tutor.b@example.test' : 'teacher@example.test', at: at(`2026-11-${pad(3 + i * 3)}`, '15:00') });
});

// ---------- tutoring slots and bookings ----------
const slotDates = ['2026-10-20', '2026-10-27', '2026-11-03', '2026-11-10', '2026-11-17', '2026-12-01', '2026-12-08', '2026-12-15', '2026-12-17'];
const slots = slotDates.map((d, i) => ({
  id: `sl_${pad(i + 1)}`,
  tutorEmail: i % 2 ? 'tutor.b@example.test' : 'tutor.a@example.test',
  start: at(d, '15:30'), end: at(d, '16:30'),
  location: 'Room 214 (fixture)', title: i % 3 === 0 ? 'Moles and stoichiometry' : '',
}));
const slotPast = (s) => s.end < AS_OF;

// ---------- scores ----------
const FUTURE = (it) => it.dueAt > AS_OF;
const scoresByClass = {};
const responses = [];
const audit = [];
let stamp = 0;
const upd = (date) => at(date, `1${stamp++ % 10}:00`);

classes.forEach((c) => {
  const rows = [];
  students[c.id].forEach((st) => {
    const isNoCounted = st.key === SPECIAL.noCounted;
    itemDefs.forEach((d, idx) => {
      const it = items[idx];
      const future = FUTURE(it);
      const row = { itemId: it.id, email: st.email, status: 'notTurnedIn', points: null, code: '', comment: '', cwStatus: '', cwPoints: null, released: true, isOverride: false, reason: '', submittedAt: '', late: false, updatedBy: '', updatedAt: '' };
      const possible = it.pointsPossible;

      if (d.kind === 'cw') {
        const test = testByCode[d.test];
        const td = testDefs.find((x) => x.code === d.test);
        const pSubmit = future ? 0.12 : st.key === SPECIAL.manyMissing ? 0.45 : 0.97 - (1 - st.ability) * 0.3;
        if (rnd() < pSubmit) {
          const qs = test.sections[0].questions;
          const drawn = td.draw ? shuffle(qs).slice(0, td.draw).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))) : qs;
          const q = drawn.map((x) => {
            const r = rnd();
            const earned = r < st.ability ? x.points : r < st.ability + 0.2 ? x.points / 2 : 0;
            return [x.id, earned, x.points];
          });
          const total = q.reduce((s, x) => s + x[1], 0);
          const release = d.release === 'all' ? true : d.release === 'none' ? false : rnd() > 0.1;
          const late = rnd() < 0.08;
          const dueDay = d.due;
          row.cwPoints = total;
          row.points = total;
          row.released = release;
          row.late = late;
          row.cwStatus = release ? 'released' : late ? 'late' : 'graded';
          row.submittedAt = late ? at(dueDay.replace(/-(\d\d)$/, (m, dd) => `-${pad(Math.min(28, Number(dd) + 1))}`), '09:15') : at(dueDay, '07:45');
          row.status = release ? 'scored' : 'notReleased';
          responses.push({ classId: c.id, itemId: it.id, email: st.email, released: release, teacherNote: rnd() < 0.05 ? 'Fixture teacher note: show your units.' : '', drawn: drawn.map((x) => x.id), q });
          row.updatedAt = row.submittedAt;
        } else {
          row.cwStatus = future ? 'not_started' : 'missing';
          row.status = future ? 'notTurnedIn' : 'missing';
          row.released = true;
        }
      } else if (it.released === false) {
        // Manual item held back as a whole: nothing counts, blanks are not "missing".
        if (rnd() < 0.8) { row.points = half(possible * Math.min(1, st.ability + rnd() * 0.1)); row.status = 'notReleased'; row.released = false; row.updatedBy = 'tutor.a@example.test'; row.updatedAt = upd('2026-12-05'); }
        else { row.status = 'notTurnedIn'; row.released = false; }
      } else if (possible === 0) {
        // Pure extra credit: blank is never missing.
        if (rnd() < 0.4) { row.points = 1 + Math.floor(rnd() * 5); row.status = 'scored'; row.updatedBy = 'tutor.b@example.test'; row.updatedAt = upd('2026-12-11'); }
      } else if (future) {
        row.status = 'notTurnedIn';
      } else if (rnd() < (st.key === SPECIAL.manyMissing ? 0.5 : 0.04)) {
        row.status = 'missing';
        if (rnd() < 0.4) { row.code = 'missing'; row.updatedBy = 'tutor.a@example.test'; row.updatedAt = upd(d.due); }
      } else {
        row.points = half(possible * Math.min(1.0, Math.max(0.3, st.ability + (rnd() - 0.5) * 0.3)));
        row.status = 'scored';
        row.updatedBy = rnd() < 0.5 ? 'tutor.a@example.test' : 'teacher@example.test';
        row.updatedAt = upd(d.due);
        if (rnd() < 0.06) row.comment = pick(['Check units on #3', 'Good reasoning, add evidence', 'Missing the claim', 'Nice work']);
      }

      // Hand edits that make the interesting cases.
      if (d.key === 'unit2' && rnd() < 0.05 && row.status === 'scored') { row.code = 'excused'; row.points = null; row.status = 'excused'; row.updatedBy = 'teacher@example.test'; row.updatedAt = upd('2026-11-22'); }
      if (isNoCounted && it.categoryId && it.released !== false) {
        // Excuse every item that could count, so this student has none.
        if (row.status === 'scored' || row.status === 'missing') { row.code = 'excused'; row.points = null; row.status = 'excused'; row.updatedBy = 'teacher@example.test'; row.updatedAt = upd('2026-12-02'); }
        else if (row.status === 'notTurnedIn' && !future && possible > 0) { row.code = 'excused'; row.status = 'excused'; row.updatedBy = 'teacher@example.test'; row.updatedAt = upd('2026-12-02'); }
      }
      if (st.key === SPECIAL.excusedFew && (d.key === 'cer1' || d.key === 'lab2') ) { row.code = 'excused'; row.points = null; row.status = 'excused'; row.comment = 'Fixture: absent with a note'; row.updatedBy = 'teacher@example.test'; row.updatedAt = upd(d.due); }
      if (st.key === SPECIAL.overrideHigh && d.key === 'moles' && row.cwPoints !== null) {
        row.isOverride = true; row.points = possible + 1; row.reason = 'Fixture regrade: bonus question credited'; row.updatedBy = 'teacher@example.test'; row.updatedAt = upd('2026-11-08'); row.status = 'scored'; row.released = true; row.cwStatus = 'released';
        audit.push({ time: row.updatedAt, by: row.updatedBy, action: 'sisSaveScores', target: `${it.id}|${st.email}`, old: String(row.cwPoints), new: String(row.points), reason: row.reason });
      }
      if (st.key === SPECIAL.overrideLow && d.key === 'molar' && row.cwPoints !== null) {
        row.isOverride = true; row.points = Math.max(0, row.cwPoints - 2); row.reason = 'Fixture: academic honesty penalty'; row.updatedBy = 'teacher@example.test'; row.updatedAt = upd('2026-10-25'); row.status = 'scored'; row.released = true; row.cwStatus = 'released';
        audit.push({ time: row.updatedAt, by: row.updatedBy, action: 'sisSaveScores', target: `${it.id}|${st.email}`, old: String(row.cwPoints), new: String(row.points), reason: row.reason });
      }
      rows.push(row);
    });
  });
  scoresByClass[c.id] = rows;
});

// One extra-credit spill over 100%: a manual score above possible on a normal item.
{
  const r = scoresByClass[classes[1].id].find((x) => x.itemId === 'it_cer2' && x.email === S('cl_fx0005:2').email);
  r.points = 22; r.status = 'scored'; r.code = ''; r.comment = 'Fixture: bonus analysis'; r.updatedBy = 'teacher@example.test'; r.updatedAt = at('2026-12-04', '11:00');
}

audit.push(
  { time: at('2026-11-23', '09:00'), by: 'teacher@example.test', action: 'sisSaveItem', target: 'it_prac', old: '{"categoryId":""}', new: '{"categoryId":""}', reason: 'created from ChemistryWorks' },
  { time: at('2026-08-01', '09:00'), by: 'teacher@example.test', action: 'sisSaveGradebook', target: 'gradebook', old: '', new: 'categories, quarters', reason: 'initial setup' },
  { time: at('2026-12-06', '13:00'), by: 'tutor.a@example.test', action: 'sisSaveNote', target: S('cl_fx0002:5').email, old: '', new: 'note', reason: '' }
);
audit.sort((a, b) => (a.time < b.time ? -1 : 1));

// ---------- bookings ----------
const bookingsByClass = {};
let bk = 0;
classes.forEach((c) => {
  const list = [];
  students[c.id].forEach((st, i) => {
    const wants = i % 5 === 0 ? 0 : 1 + Math.floor(rnd() * 3);
    const mine = shuffle(slots).slice(0, wants);
    mine.forEach((s) => {
      let status = 'booked'; let attendance = '';
      if (slotPast(s)) {
        const r = rnd();
        if (r < 0.1) status = 'cancelled';
        else attendance = r < 0.6 ? 'present' : r < 0.78 ? 'late' : 'absent';
      } else if (rnd() < 0.1) status = 'cancelled';
      list.push({ id: `bk_${pad(++bk, 3)}`, slotId: s.id, email: st.email, name: st.name, classId: c.id, status, attendance, topic: status === 'booked' ? pick(['tg_moles1', 'tg_stoich', 'tg_molmas', '']) : '' });
    });
  });
  bookingsByClass[c.id] = list;
});
// Guarantee the demo cases: the 3-accommodation student is booked on the next session; a student with all three attendance values.
{
  const l = bookingsByClass[classes[0].id];
  const e = S(SPECIAL.threeAcc).email;
  const past = slots.filter(slotPast);
  const strip = (em) => { for (let i = l.length - 1; i >= 0; i--) if (l[i].email === em) l.splice(i, 1); };
  strip(e);
  ['present', 'late', 'absent'].forEach((a, i) => l.push({ id: `bk_x${i}`, slotId: past[i].id, email: e, name: S(SPECIAL.threeAcc).name, classId: classes[0].id, status: 'booked', attendance: a, topic: 'tg_moles1' }));
  l.push({ id: 'bk_x3', slotId: slots[7].id, email: e, name: S(SPECIAL.threeAcc).name, classId: classes[0].id, status: 'booked', attendance: '', topic: 'tg_stoich' });
}

const totalsOf = (list, email) => {
  const t = { present: 0, late: 0, absent: 0, cancelled: 0 };
  list.filter((b) => b.email === email).forEach((b) => { if (b.status === 'cancelled') t.cancelled++; else if (b.attendance) t[b.attendance]++; });
  return t;
};

// ---------- assemble the staff payloads (sisGetClass shape) ----------
const itemOut = (it) => ({ ...it });
const staff = {};
classes.forEach((c) => {
  const used = new Set(bookingsByClass[c.id].map((b) => b.slotId));
  staff[c.id] = {
    result: 'success',
    version: 'fx-1',
    generatedAt: AS_OF,
    quarter: 'year',
    class: c,
    settings,
    items: items.map(itemOut),
    assignments: items.filter((i) => i.source === 'cw').map((i) => ({ id: `as_${i.id.slice(3)}_${c.period}`, classId: c.id, itemId: i.id, testCode: i.cwKey, opensAt: i.assignedAt, dueAt: i.dueAt })),
    students: students[c.id].map((s) => ({ email: s.email, name: s.name, picture: s.picture, accommodations: s.accommodations, notes: s.notes })),
    scores: scoresByClass[c.id],
    slots: slots.filter((s) => used.has(s.id)),
    bookings: bookingsByClass[c.id],
    attendanceTotals: Object.fromEntries(students[c.id].map((s) => [s.email, totalsOf(bookingsByClass[c.id], s.email)])),
  };
});

// ---------- student variants (sisMyRecord shape) ----------
const nextSessionOf = (list) => {
  const s = list.filter((b) => b.status === 'booked').map((b) => slots.find((x) => x.id === b.slotId)).filter((x) => x.start > AS_OF).sort((a, b) => (a.start < b.start ? -1 : 1))[0];
  return s ? { slotId: s.id, start: s.start, end: s.end, location: s.location, title: s.title, tutorName: null } : null;
};
function studentRecord(email) {
  const out = { result: 'success', version: 'fx-1', generatedAt: AS_OF, quarter: 'year', student: null, classes: [] };
  classes.forEach((c) => {
    const st = students[c.id].find((s) => s.email === email);
    if (!st) return;
    out.student = { email: st.email, name: st.name, picture: st.picture };
    const mine = scoresByClass[c.id].filter((r) => r.email === email && r.status !== 'notReleased');
    const visible = new Set(mine.map((r) => r.itemId));
    const bookings = bookingsByClass[c.id].filter((b) => b.email === email);
    out.classes.push({
      class: c,
      settings: { categories: settings.categories, quarters: settings.quarters, missingZero: settings.missingZero },
      items: items.filter((i) => visible.has(i.id) && i.released).map((i) => ({ id: i.id, title: i.title, categoryId: i.categoryId, pointsPossible: i.pointsPossible, assignedAt: i.assignedAt, dueAt: i.dueAt, source: i.source, quarter: i.quarter })),
      scores: mine.filter((r) => items.find((i) => i.id === r.itemId).released).map((r) => ({ itemId: r.itemId, status: r.status, points: r.points, code: r.code, comment: r.comment, submittedAt: r.submittedAt, late: r.late, updatedAt: r.updatedAt })),
      accommodations: st.accommodations.map(({ notes, updatedBy, updatedAt, ...rest }) => rest),
      slots: slots.filter((s) => bookings.some((b) => b.slotId === s.id)).map((s) => ({ id: s.id, start: s.start, end: s.end, location: s.location, title: s.title, tutorName: null })),
      bookings: bookings.map((b) => ({ id: b.id, slotId: b.slotId, status: b.status, attendance: b.attendance, topic: b.topic })),
      attendanceTotals: totalsOf(bookingsByClass[c.id], email),
      nextSession: nextSessionOf(bookings),
    });
  });
  return out;
}
const student = {};
[S(SPECIAL.threeAcc), S(SPECIAL.noCounted), S(SPECIAL.overrideHigh), S('cl_fx0005:9')].forEach((s) => { student[s.email] = studentRecord(s.email); });

// ---------- counts for the schema test ----------
const allScores = Object.values(scoresByClass).flat();
const allBookings = Object.values(bookingsByClass).flat();
const counts = {
  classes: classes.length,
  studentsPerClass: 36,
  items: items.length,
  cwItems: items.filter((i) => i.source === 'cw').length,
  manualItems: items.filter((i) => i.source === 'manual').length,
  needsCategoryItems: items.filter((i) => !i.categoryId).length,
  extraCreditItems: items.filter((i) => i.pointsPossible === 0).length,
  tests: tests.length,
  scoreRows: allScores.length,
  scored: allScores.filter((r) => r.status === 'scored').length,
  notReleased: allScores.filter((r) => r.status === 'notReleased').length,
  missing: allScores.filter((r) => r.status === 'missing').length,
  notTurnedIn: allScores.filter((r) => r.status === 'notTurnedIn').length,
  excused: allScores.filter((r) => r.status === 'excused').length,
  overrides: allScores.filter((r) => r.isOverride).length,
  notes: Object.values(students).flat().reduce((n, s) => n + s.notes.length, 0),
  bookings: allBookings.length,
  present: allBookings.filter((b) => b.attendance === 'present').length,
  late: allBookings.filter((b) => b.attendance === 'late').length,
  absent: allBookings.filter((b) => b.attendance === 'absent').length,
  cancelled: allBookings.filter((b) => b.status === 'cancelled').length,
  responses: responses.length,
};

const fixture = {
  meta: {
    seed: SEED, asOf: AS_OF, note: 'Generated by scripts/build-sis-fixture.mjs. Fake data only. Do not edit by hand.',
    special: { threeAccommodations: S(SPECIAL.threeAcc).email, noCountedItems: S(SPECIAL.noCounted).email, overrideAboveMax: S(SPECIAL.overrideHigh).email, manyMissing: S(SPECIAL.manyMissing).email, overrideLower: S(SPECIAL.overrideLow).email, someExcused: S(SPECIAL.excusedFew).email },
    counts,
  },
  tags,
  tests,
  audit,
  staff,
  student,
  responses,
};

// One element per line for arrays of objects, so diffs stay readable.
function fmt(v, depth) {
  if (Array.isArray(v) && depth <= 1 && v.some((x) => x && typeof x === 'object' && !Array.isArray(x))) {
    return '[\n' + v.map((x) => '  '.repeat(depth + 1) + fmt(x, depth + 1)).join(',\n') + '\n' + '  '.repeat(depth) + ']';
  }
  if (v && typeof v === 'object' && !Array.isArray(v) && depth < 3 && Object.values(v).some((x) => x && typeof x === 'object')) {
    const ks = Object.keys(v);
    return '{\n' + ks.map((k) => '  '.repeat(depth + 1) + JSON.stringify(k) + ': ' + fmt(v[k], depth + 1)).join(',\n') + '\n' + '  '.repeat(depth) + '}';
  }
  return JSON.stringify(v);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, fmt(fixture, 0) + '\n');
console.log('wrote', OUT);
console.log(JSON.stringify(counts));
