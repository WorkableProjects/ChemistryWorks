// Extra credit on the backend (apps-script/Sis.gs + SisGrade.gs) against the seeded harness: settings, per-student flags, the merged
// record, the student projection, topic reports, and parity with js/lib/sis/ec.js for every seeded student.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSisGas, F, CLASS_IDS, TUTOR } from './helpers/sis-seed.mjs';
import { plain } from './helpers/gas.mjs';
import { ecForStudent, ecPlain, finalWithEc, calcEC, formatEc, normalizeEc, roundEc, EC_DEFAULTS } from '../../js/lib/sis/ec.js';
import { computeGrade } from '../../js/lib/sis/grade.js';
import { engineInput } from '../../js/views/sis/profile/model.js';

const P2 = CLASS_IDS[0];
const ON = { ...JSON.parse(JSON.stringify(EC_DEFAULTS)), enabled: true };
const enable = (g, ec = ON) => g.staff({ action: 'sisSaveEc', ec });

test('EC is off by default and adds nothing to the record', () => {
  const g = makeSisGas();
  const r = g.staff({ action: 'sisGetClass', classId: P2 });
  assert.equal(r.settings.ec.enabled, false);
  for (const s of r.students) assert.equal(r.results[s.email].ec, undefined);
});

test('sisSaveEc validates and stores the config; tutors may save, viewers may not', () => {
  const g = makeSisGas();
  assert.equal(enable(g, { ...ON, weights: { quality: 0.6, participation: 0.3, effort: 0.3 } }).error, 'bad_ec', 'weights must add up to 100%');
  assert.equal(enable(g, { ...ON, rampStart: 0.9, rampFull: 0.5 }).error, 'bad_ec');
  assert.equal(enable(g, { ...ON, max: 0 }).error, 'bad_ec');
  assert.equal(enable(g, { ...ON, step: -1 }).error, 'bad_ec');
  assert.equal(enable(g, { ...ON, step: 0 }).result, 'success', '0 turns rounding off');
  assert.equal(g.staff({ action: 'sisSaveEc' }).error, 'bad_request');
  const r = enable(g);
  assert.equal(r.result, 'success');
  assert.deepEqual(r.settings.ec, ON);
  assert.equal(g.as(TUTOR, { action: 'sisSaveEc', ec: ON }).result, 'success');
  assert.equal(g.as('viewer@example.test', { action: 'sisSaveEc', ec: ON }).error, 'forbidden');
  // saving the gradebook keeps the EC config
  const st = g.staff({ action: 'sisGetSettings' }).settings;
  assert.equal(g.staff({ action: 'sisSaveGradebook', categories: st.categories, missingZero: true }).result, 'success');
  assert.equal(g.staff({ action: 'sisGetSettings' }).settings.ec.enabled, true);
});

test('every seeded student: backend EC and final grade equal js/lib/sis/ec.js on the same record', () => {
  const g = makeSisGas();
  enable(g);
  let n = 0, some = 0;
  for (const id of CLASS_IDS) {
    const rec = g.staff({ action: 'sisGetClass', classId: id });
    for (const s of rec.students) {
      const js = ecForStudent(rec, s.email);
      assert.deepEqual(plain(rec.results[s.email].ec), plain(ecPlain(js)), s.email);
      const fin = finalWithEc(computeGrade(engineInput(rec, s.email)).exact, js);
      const gs = rec.results[s.email].final;
      assert.deepEqual(gs ? { display: gs.display, letter: gs.letter } : null, fin ? { display: fin.display, letter: fin.letter } : null, `${s.email} final`);
      if (js.earned > 0 && js.earned < 2) some++;
      n++;
    }
  }
  assert.equal(n, 72);
  assert.ok(some > 10, 'the fixture gives a spread of partial EC');
});

test('every assignment counts by default; unchecking Counts toward extra credit (ecSkip) on an assignment, linked or manual, leaves it out', () => {
  const g = makeSisGas();
  enable(g);
  const before = g.staff({ action: 'sisGetClass', classId: P2 });
  const n0 = before.results[before.students[0].email].ec.eligibleCount;
  assert.equal(n0, before.items.filter((i) => i.pointsPossible > 0).length, 'every assignment worth points');
  assert.equal(g.staff({ action: 'sisSaveItem', item: { id: 'it_atoms', ecSkip: true } }).result, 'success', 'allowed on a linked item');
  assert.equal(g.staff({ action: 'sisSaveItem', item: { id: 'it_lab1', ecSkip: true } }).result, 'success');
  const after = g.staff({ action: 'sisGetClass', classId: P2 });
  const ec = after.results[after.students[0].email].ec;
  assert.equal(ec.eligibleCount, n0 - 2);
  assert.ok(!ec.items.some((i) => i.itemId === 'it_atoms' || i.itemId === 'it_lab1'));
  assert.equal(after.items.find((i) => i.id === 'it_atoms').ecSkip, true);
  assert.equal(g.staff({ action: 'sisSaveItem', item: { id: 'it_atoms', ecSkip: false } }).result, 'success');
  assert.equal(g.staff({ action: 'sisGetClass', classId: P2 }).results[after.students[0].email].ec.eligibleCount, n0 - 1);
});

test('a linked score has questionCount / answered; a pending (needs grading) score does not qualify', () => {
  const g = makeSisGas();
  enable(g);
  const rec = g.staff({ action: 'sisGetClass', classId: P2 });
  const row = rec.scores.find((r) => r.itemId === 'it_atoms' && r.cwPoints !== null);
  assert.ok(row.questionCount > 0 && row.answered <= row.questionCount);
  const manual = rec.scores.find((r) => r.itemId === 'it_lab1');
  assert.equal(manual.questionCount, null);
});

test('exclude and manual override per student; the override needs a reason and is labeled manual', () => {
  const g = makeSisGas();
  enable(g);
  const [a, b] = F.staff[P2].students.map((s) => s.email);
  assert.equal(g.staff({ action: 'sisSaveEcStudent', email: a, override: 1.25 }).error, 'reason_required');
  assert.equal(g.staff({ action: 'sisSaveEcStudent', email: a, override: 11, reason: 'x' }).error, 'bad_ec');
  assert.equal(g.staff({ action: 'sisSaveEcStudent', email: 'nobody@example.test', excluded: true }).error, 'not_in_class');
  assert.equal(g.staff({ action: 'sisSaveEcStudent', email: a, override: 1.25, reason: 'Make-up work' }).result, 'success');
  assert.equal(g.staff({ action: 'sisSaveEcStudent', email: b, excluded: true }).result, 'success');
  const rec = g.staff({ action: 'sisGetClass', classId: P2 });
  assert.deepEqual({ ...rec.students.find((s) => s.email === a).ec, updatedAt: '' }, { excluded: false, override: 1.25, adjust: 0, reason: 'Make-up work', updatedBy: 'ADMIN_KEY', updatedAt: '' });
  assert.equal(rec.results[a].ec.manual, true); assert.equal(rec.results[a].ec.display, '1.00%', 'manual 1.25 counts as 1.00 (whole points, up from .80)');
  assert.equal(rec.results[b].ec.excluded, true); assert.equal(rec.results[b].ec.ec, null); assert.equal(rec.results[b].final, null);
  // clearing
  assert.equal(g.staff({ action: 'sisSaveEcStudent', email: a, override: null }).result, 'success');
  assert.equal(g.staff({ action: 'sisGetClass', classId: P2 }).results[a].ec.manual, false);
  const audit = g.ctx.sisRead_('SisAudit', g.ctx.SIS_AUDIT_HEADERS).filter((r) => r.action === 'sisSaveEcStudent');
  assert.equal(audit.length, 3);
});

test('a +/- adjustment adds to (or takes from) the earned EC; needs a reason; never below 0; shown to the student', () => {
  const g = makeSisGas();
  enable(g);
  const rec0 = g.staff({ action: 'sisGetClass', classId: P2 });
  const email = Object.keys(F.student)[0];
  const earned = rec0.results[email].ec.earned;
  assert.equal(g.staff({ action: 'sisSaveEcStudent', email, adjust: 0.5 }).error, 'reason_required');
  assert.equal(g.staff({ action: 'sisSaveEcStudent', email, adjust: 11, reason: 'x' }).error, 'bad_ec');
  assert.equal(g.staff({ action: 'sisSaveEcStudent', email, adjust: 0.5, reason: 'Tutoring bonus' }).result, 'success');
  let r = g.staff({ action: 'sisGetClass', classId: P2 });
  assert.equal(r.results[email].ec.adjust, 0.5);
  assert.equal(r.results[email].ec.earned, earned);
  assert.ok(Math.abs(r.results[email].ec.unrounded - (earned + 0.5)) < 1e-9);
  assert.equal(r.results[email].ec.ec, roundEc(earned + 0.5, 1, 0.8), 'whole points, up from .80');
  assert.deepEqual(plain(r.results[email].ec), plain(ecPlain(ecForStudent(r, email))), 'same as the JS engine');
  const mine = g.as(email, { action: 'sisMyRecord' }).classes[0].ec;
  assert.equal(mine.adjust, 0.5); assert.equal(mine.display, r.results[email].ec.display);
  g.staff({ action: 'sisSaveEcStudent', email, adjust: -10, reason: 'Academic honesty' });
  r = g.staff({ action: 'sisGetClass', classId: P2 });
  assert.equal(r.results[email].ec.ec, 0, 'never below 0');
  // with a manual amount the adjustment goes on top of it
  g.staff({ action: 'sisSaveEcStudent', email, override: 1, adjust: 0.25, reason: 'Both' });
  r = g.staff({ action: 'sisGetClass', classId: P2 });
  assert.equal(r.results[email].ec.display, '1.00%'); assert.equal(r.results[email].ec.unroundedDisplay, '1.25%'); assert.equal(r.results[email].ec.manual, true);
});

test('student record: own EC only, no reason, no eligible list, no other students', () => {
  const g = makeSisGas();
  enable(g);
  const email = Object.keys(F.student)[0];
  g.staff({ action: 'sisSaveEcStudent', email, override: 1, reason: 'SECRET-REASON' });
  const r = g.as(email, { action: 'sisMyRecord' });
  const c = r.classes[0];
  assert.equal(c.settings.ec.enabled, true);
  assert.equal(c.settings.ec.eligible, undefined);
  assert.equal(c.ec.manual, true); assert.equal(c.ec.display, '1.00%');
  assert.ok(r.results[c.class.id].final);
  assert.ok(!JSON.stringify(r).includes('SECRET-REASON'));
  const visible = new Set(c.items.map((i) => i.id));
  for (const it of c.ec.items) assert.ok(visible.has(it.itemId), 'only items the student can see');
});

test('topic reports carry the EC status and the onReports switch', () => {
  const g = makeSisGas();
  enable(g, { ...ON, onReports: false });
  const tag = F.tags[0].id;
  const r = g.staff({ action: 'sisTopicReport', classId: P2, tagIds: [tag] });
  assert.deepEqual(r.ec, { enabled: true, onReports: false });
  assert.ok(r.students.every((s) => s.ec && s.ec.enabled));
  const email = Object.keys(F.student)[0];
  const mine = g.as(email, { action: 'sisMyTopicReport' });
  if (mine.result === 'success') { assert.equal(mine.students[0].ec.enabled, true); assert.equal(mine.students[0].ec.reason, undefined); }
});

test('SisGrade.gs calcEC, roundEc and formatEc match the JS engine on the spec cases', () => {
  const g = makeSisGas();
  const A = (o = {}) => ({ items: 10, answered: 10, points: 10, maxPoints: 10, graded: true, turnedIn: true, due: true, ...o });
  const M = { items: 10, answered: 0, points: 0, maxPoints: 10, graded: false, turnedIn: false, due: true };
  const cases = [Array(8).fill(A()), [...Array(6).fill(A({ points: 8, late: true })), M, M], [A({ answered: 6, points: 5.5 })], [A({ graded: false })],
    [{ ...M, excused: true }], Array.from({ length: 12 }, (_, i) => A({ due: i < 9, points: 5 + (i % 5) })), [A({ answered: 20, points: 30 })], []];
  const sigs = [{}, { tutoring: { present: 2, late: 1 }, tutoringOffered: true }, { tutoring: { present: 0 }, tutoringOffered: true }];
  for (const c of cases) for (const raw of [ON, { ...ON, minParticipation: 0.6 }, { enabled: true, threshold: 0.6, max: 1.5 }]) for (const sig of sigs) {
    const cfg = normalizeEc(raw);
    assert.deepEqual(plain(g.ctx.sisNormalizeEc_(raw)), cfg);
    const js = calcEC(c, cfg, sig), gs = g.ctx.sisCalcEc_(c, cfg, sig);
    assert.deepEqual(plain(gs), plain(js));
  }
  for (const x of [0, 0.79, 0.8, 1.42, 1.8, 2.37]) for (const [st, up] of [[1, 0.8], [0.5, 0.8], [0, 0.8]]) assert.equal(g.ctx.sisRoundEc_(x, st, up), roundEc(x, st, up));
  for (const x of [0, 1, 1.495832, 2]) assert.equal(g.ctx.sisFormatEc_(x), formatEc(x));
});
