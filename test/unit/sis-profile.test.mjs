// ChemSIS staff student profile (Phase 8): the pure model behind js/views/sis/profile, plus the privacy rule that notes never reach students.
// Data comes from the real Apps Script code in the vm harness (sisGetStudent / sisMyRecord), "now" 2026-12-12.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSisGas, F } from './helpers/sis-seed.mjs';
import { buildProfile, trendModel, engineInput, TREND_MIN, RECENT_MAX, agoText, daysLate } from '../../js/views/sis/profile/model.js';
import { authorLabel } from '../../js/views/sis/profile/notes.js';

const SP = F.meta.special;
const NOW = Date.parse(F.meta.asOf);
const profileOf = (g, email) => buildProfile(g.staff({ action: 'sisGetStudent', email }), NOW);

test('profile: student, classes with period, grade parity with the backend, accommodations and notes', () => {
  const g = makeSisGas();
  const reply = g.staff({ action: 'sisGetStudent', email: SP.threeAccommodations });
  const p = buildProfile(reply, NOW);
  assert.equal(p.student.email, SP.threeAccommodations);
  assert.ok(p.classes.length >= 1 && p.classes[0].period);
  reply.classes.forEach((rec, i) => {
    const r = rec.results[SP.threeAccommodations];
    assert.equal(p.classes[i].overall.display, r.overall.display);
    assert.equal(p.classes[i].overall.letter, r.overall.letter);
    assert.equal(p.classes[i].missing.length, r.missing);
  });
  assert.equal(p.accommodations.length, 3);
  assert.deepEqual(p.accommodations.map((a) => a.scope), ['All tests', 'FX-UNIT1', 'FX-UNIT2']);
  assert.ok(p.accommodations[0].parts.includes('Extra time 1.5×'));
  assert.equal(p.notes.length, 1);
});

test('profile: unknown student is not_found', () => {
  assert.equal(makeSisGas().staff({ action: 'sisGetStudent', email: 'nobody@example.test' }).error, 'not_found');
});

test('trend is hidden under 10 graded items and shown from 10, with a sentence for screen readers', () => {
  const g = makeSisGas();
  const rec = g.staff({ action: 'sisGetStudent', email: 'student01.p2@example.test' }).classes[0];
  const full = engineInput(rec, 'student01.p2@example.test');
  const counted = (inp) => trendModel(inp);
  const few = { ...full, items: full.items.slice(0, TREND_MIN - 1) };
  const t9 = counted(few);
  assert.equal(t9.shown, false);
  assert.equal(t9.label, 'Needs 10 graded items');
  // Ten counted items: synthesize 10 manual items, all scored.
  const items = Array.from({ length: 10 }, (_, i) => ({ id: `x${i}`, title: `X${i}`, categoryId: full.categories[0].id, pointsPossible: 10, dueAt: `2026-09-${String(i + 1).padStart(2, '0')}T12:00:00-07:00`, released: true }));
  const scores = Object.fromEntries(items.map((it, i) => [it.id, { points: i % 2 ? 7 : 9, code: '' }]));
  const t10 = trendModel({ categories: full.categories, items, scores, today: '2026-12-12T12:00:00-08:00' });
  assert.equal(t10.shown, true);
  assert.equal(t10.n, 10);
  assert.match(t10.label, /^Overall went from \d+\.\d\d% to \d+\.\d\d% over 10 graded items$/);
});

test('missing work: each missing item has a cost line naming the class and new grade; days late is counted', () => {
  const g = makeSisGas();
  const p = profileOf(g, SP.manyMissing);
  const all = p.classes.flatMap((c) => c.missing);
  assert.ok(all.length >= 3);
  for (const m of all) {
    assert.match(m.cost.text, /^Turning in .+ would (raise|leave) .+ (to|at) \d+\.\d\d% \([A-F][+-]?\)$/);
    assert.ok(m.late >= 0);
  }
  assert.equal(daysLate('2026-12-09T23:59:00-08:00', '2026-12-12T12:00:00-08:00'), 3);
  assert.equal(daysLate('2026-12-12T23:59:00-08:00', '2026-12-12T12:00:00-08:00'), 0);
});

test('recent scores: at most 8, newest due first', () => {
  const p = profileOf(makeSisGas(), 'student01.p2@example.test');
  const r = p.classes[0].recent;
  assert.ok(r.length > 0 && r.length <= RECENT_MAX);
  for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].dueAt >= r[i].dueAt);
});

test('tutoring strip: five slots oldest first, attendance is display only', () => {
  const p = profileOf(makeSisGas(), 'student01.p2@example.test');
  const c = p.classes[0];
  assert.equal(c.strip.length, 5);
  const real = c.strip.filter(Boolean);
  assert.ok(real.length >= 1);
  assert.deepEqual(real.map((t) => t.start), [...real.map((t) => t.start)].sort());
  assert.ok(c.strip.slice(real.length).every((t) => t === null), 'empty slots come last');
  // Changing attendance never changes the grade.
  const reply = makeSisGas().staff({ action: 'sisGetStudent', email: 'student01.p2@example.test' });
  const before = buildProfile(reply, NOW).classes[0].overall.display;
  reply.classes[0].bookings.forEach((b) => { b.attendance = 'absent'; });
  assert.equal(buildProfile(reply, NOW).classes[0].overall.display, before);
});

test('relative time and author labels', () => {
  assert.equal(agoText(NOW - 30000, NOW), 'just now');
  assert.equal(agoText(NOW - 5 * 60000, NOW), '5 min ago');
  assert.equal(agoText(NOW - 2 * 3600000, NOW), '2 h ago');
  assert.equal(agoText(NOW - 3 * 86400000, NOW), '3 days ago');
  assert.equal(authorLabel('teacher@example.test'), 'Teacher');
  assert.equal(authorLabel('ADMIN_KEY'), 'Admin');
});

test('notes never appear in student responses (sisMyRecord and topic report), but staff see them', () => {
  const g = makeSisGas();
  const email = 'student01.p2@example.test';
  const secret = 'ZZ-PRIVATE-NOTE-7731';
  const saved = g.staff({ action: 'sisSaveNote', email, note: secret });
  assert.equal(saved.result, 'success');
  assert.ok(saved.notes.some((n) => n.note === secret));
  assert.ok(JSON.stringify(g.staff({ action: 'sisGetStudent', email })).includes(secret), 'staff see it');
  const mine = g.as(email, { action: 'sisMyRecord' });
  assert.equal(mine.result, 'success');
  const text = JSON.stringify(mine);
  assert.ok(!text.includes(secret), 'note text');
  assert.ok(!text.includes('Fixture note'), 'fixture note text');
  assert.ok(!/"notes"/.test(text), 'no notes key');
});

test('notes: edit and delete round trip', () => {
  const g = makeSisGas();
  const email = 'student01.p2@example.test';
  const first = g.staff({ action: 'sisGetStudent', email }).classes[0].students[0].notes[0];
  const edited = g.staff({ action: 'sisSaveNote', id: first.id, email, note: 'Edited text' });
  assert.equal(edited.notes.find((n) => n.id === first.id).note, 'Edited text');
  const gone = g.staff({ action: 'sisSaveNote', id: first.id, delete: true });
  assert.ok(!gone.notes.some((n) => n.id === first.id));
});

test('client grade equals the backend result for every student in both classes (overall, per category, missing count)', () => {
  const g = makeSisGas();
  for (const classId of Object.keys(F.staff)) {
    const rec = g.staff({ action: 'sisGetClass', classId });
    for (const s of rec.students) {
      const p = buildProfile(g.staff({ action: 'sisGetStudent', email: s.email, classId }), NOW).classes[0];
      const r = rec.results[s.email];
      assert.equal(p.overall.display, r.overall.display, s.email);
      assert.equal(p.missing.length, r.missing, s.email);
      r.categories.forEach((c) => assert.equal(p.result.categories.find((x) => x.id === c.id).display, c.display, `${s.email} ${c.id}`));
    }
  }
});

test('trend runs in due-date order from the first graded item to the current overall', () => {
  const p = profileOf(makeSisGas(), 'student01.p2@example.test').classes[0];
  assert.equal(p.trend.shown, true);
  assert.equal(p.trend.label, `Overall went from 100.00% to ${p.overall.display} over ${p.trend.n} graded items`);
});
