// ChemSIS student pages (Phase 9): the pure model against the real backend harness. For every seeded student the client-side grade
// must equal the backend's own result; unreleased work never appears; uncategorized work is "Not counted yet"; the cost line is the engine's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { makeSisGas, F } from './helpers/sis-seed.mjs';
import { classModel, engineInput, sortRows, sessionsOf, attendanceTotal, nextSession, accommodationsOf, statusKey } from '../../js/views/sis/student/model.js';
import { STUDENT } from '../../js/views/sis/student/copy.js';
import { NEVER, VOCAB } from '../../js/views/sis/copy.js';

const g = makeSisGas();
const CLASS_IDS = Object.keys(F.staff);
const record = (email) => g.as(email, { action: 'sisMyRecord' });
const NOW = Date.parse(F.meta.asOf);

test('the client grade equals the backend grade for every seeded student and class', () => {
  let n = 0;
  for (const id of CLASS_IDS) {
    for (const s of F.staff[id].students) {
      const rec = record(s.email);
      assert.equal(rec.result, 'success');
      for (const c of rec.classes) {
        const m = classModel(c), want = rec.results[c.class.id];
        assert.equal(m.result.empty ? '—' : m.result.display, want.overall.display, `${s.email} ${c.class.id} overall`);
        assert.equal(m.result.letter, want.overall.letter, `${s.email} letter`);
        assert.equal(m.missing, want.missing, `${s.email} missing`);
        m.result.categories.forEach((cat, i) => assert.equal(cat.display, want.categories[i].display, `${s.email} ${cat.id}`));
        n++;
      }
    }
  }
  assert.ok(n >= 72);
});

const first = F.staff[CLASS_IDS[0]].students[0].email; // has a missing item and two uncategorized ones
const model = () => classModel(record(first).classes[0]);

test('items without a category are "Not counted yet": shown, never counted, never called missing', () => {
  const m = model();
  const unc = m.rows.filter((r) => !r.categorized);
  assert.ok(unc.length >= 2, 'the fixture has uncategorized work');
  for (const r of unc) {
    assert.equal(r.row.counts, false);
    assert.equal(r.row.status, 'uncategorized');
    assert.notEqual(r.status, 'missing');
    assert.equal(r.cost, null, 'no cost line for work that does not count');
  }
  assert.equal(m.notCounted, unc.length);
  assert.equal(m.uncategorizedScored, unc.filter((r) => r.status === 'graded').length);
});

test('a missing item carries the engine cost line; the others do not', () => {
  const m = model();
  const miss = m.rows.filter((r) => r.status === 'missing');
  assert.equal(miss.length, m.missing);
  assert.ok(miss.length >= 1);
  for (const r of miss) assert.match(r.cost.text, /^Turning this in would (raise you to \d+\.\d\d% \([A-F][+-]?\)(, still an? [A-F][+-]?)?|leave you at \d+\.\d\d% \([A-F][+-]?\))\.$/);
  assert.ok(m.rows.filter((r) => r.status !== 'missing').every((r) => r.cost === null));
});

test('only released work is in the record: no unreleased item, no staff-only fields', () => {
  const json = JSON.stringify(record(first));
  for (const bad of ['notReleased', 'isOverride', 'cwPoints', 'cwStatus', 'cwKey', 'reason', 'createdBy', 'updatedBy', '"notes"', 'tutorEmail', 'responses']) assert.ok(!json.includes(bad), bad);
  const others = new Set(CLASS_IDS.flatMap((id) => F.staff[id].students.map((s) => s.email)));
  others.delete(first);
  for (const e of others) assert.ok(!json.includes(e), `no other student: ${e}`);
});

test('statusKey uses the student vocabulary', () => {
  assert.equal(statusKey({ status: 'scored' }, true), 'graded');
  assert.equal(statusKey({ status: 'excused' }, true), 'excused');
  assert.equal(statusKey({ status: 'missing' }, true), 'missing');
  assert.equal(statusKey({ status: 'missing' }, false), 'notTurnedIn');
  assert.equal(statusKey({ status: 'notTurnedIn', submittedAt: '2026-12-01T10:00:00-08:00' }, true), 'notGradedYet');
  assert.equal(statusKey({ status: 'notTurnedIn', submittedAt: '' }, true), 'notTurnedIn');
  const labels = Object.values(STUDENT.gradebook.status);
  for (const l of [VOCAB.graded, VOCAB.notGradedYet, VOCAB.missing, VOCAB.notTurnedIn, VOCAB.excused]) assert.ok(labels.includes(l), l);
  assert.ok(!labels.includes(VOCAB.notReleased) && !labels.includes(VOCAB.override));
});

test('engine input mirrors the backend: missing rows get a past due date, others none; missingZero false leaves missing out', () => {
  const cls = record(first).classes[0];
  const inp = engineInput(cls);
  for (const it of inp.items) {
    const s = cls.scores.find((x) => x.itemId === it.id);
    assert.equal(it.dueAt, s.status === 'missing' ? '1970-01-01' : '');
  }
  const off = engineInput({ ...cls, settings: { ...cls.settings, missingZero: false } });
  assert.equal(Object.values(off.scores).filter((s) => s.code === 'na').length, cls.scores.filter((s) => s.status === 'missing').length);
});

test('sortRows: due date newest first by default, oldest first on request, undated last', () => {
  const rows = [{ item: { id: 'a', title: 'A', dueAt: '2026-11-01T23:59:00-07:00' } }, { item: { id: 'b', title: 'B', dueAt: '' } }, { item: { id: 'c', title: 'C', dueAt: '2026-12-01T23:59:00-08:00' } }];
  assert.deepEqual(sortRows(rows).map((r) => r.item.id), ['c', 'a', 'b']);
  assert.deepEqual(sortRows(rows, 'asc').map((r) => r.item.id), ['a', 'c', 'b']);
});

test('sessions: upcoming = booked and in the future; the rest are past; totals and the next session agree with the backend', () => {
  const rec = record(first);
  const { upcoming, past } = sessionsOf(rec, NOW);
  assert.ok(upcoming.every((s) => s.status === 'booked' && Date.parse(s.start) > NOW));
  assert.ok(past.every((s) => s.status !== 'booked' || Date.parse(s.start) <= NOW));
  assert.equal(upcoming.length + past.length, rec.classes[0].bookings.length);
  const ns = nextSession(rec, NOW);
  assert.equal(ns && ns.start, rec.classes[0].nextSession && rec.classes[0].nextSession.start);
  assert.deepEqual(attendanceTotal(rec), rec.classes[0].attendanceTotals);
});

test('accommodations: plain lines, no notes anywhere', () => {
  const lines = accommodationsOf(record(first));
  assert.ok(lines.length >= 1);
  const text = JSON.stringify(lines);
  assert.match(text, /Extra time \(1\.5×\)/);
  assert.match(text, /Read aloud/);
  assert.ok(!/note/i.test(text));
  assert.deepEqual(accommodationsOf({ classes: [{ accommodations: [{ testCode: '*', extraTime: 0, extraAttempts: 0, reducedChoices: false, readAloud: false, extensionUntil: '' }] }] }), []);
});

test('student copy never uses a banned word or staff-only vocabulary', () => {
  const all = JSON.stringify(STUDENT, (k, v) => (typeof v === 'function' ? v('1', 'B+', '2', 'A-', 'up 1.00 points') : v));
  for (const w of NEVER) assert.ok(!all.includes(w), w);
  assert.ok(!/Needs category|Not released|Override/.test(all));
  assert.ok(!/!/.test(all), 'no exclamation marks');
});

test('student pages never format numbers by hand and never keep what-if anywhere', () => {
  const dir = new URL('../../js/views/sis/student/', import.meta.url);
  for (const f of readdirSync(dir)) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    assert.ok(!/toFixed\(|Math\.round\(/.test(src), `${f}: use the shared formatters`);
    if (f === 'whatif.js' || f === 'gradebook.js') assert.ok(!/localStorage|sessionStorage|indexedDB|\bfetch\(|XMLHttpRequest|sendBeacon|publicCall|adminCall|document\.cookie/.test(src), `${f}: what-if is memory only`);
  }
});
