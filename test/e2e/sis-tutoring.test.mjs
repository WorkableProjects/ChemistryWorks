// ChemSIS staff Tutoring (Phase 7): the attendance matrix from the class record, read-only, with a link out to Chem Scheduler.
// The backend is the real Apps Script code in the vm harness, seeded from test/fixtures/sis/seed.json, "now" 2026-12-12.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startEnv, newSession, tid } from './helpers.mjs';
import { makeSisGas } from '../unit/helpers/sis-seed.mjs';
import { buildMatrix, tutorLabel } from '../../js/views/sis/tutoring/model.js';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const NOW = new Date('2026-12-12T12:00:00-08:00');
const P2 = 'cl_fx0002';
const URL_ = `/?admin=true&app=sis&page=tutoring&class=${P2}`;

async function session(opts = {}, prep = null) {
  const s = await newSession(env, opts);
  const g = makeSisGas();
  if (prep) prep(g);
  s.sis = { g, calls: [] };
  s.onGas = (b) => {
    if (!/^sis/.test(String(b.action))) return null;
    s.sis.calls.push(b);
    return g.staff(b);
  };
  await s.context.clock.setFixedTime(NOW);
  return s;
}
const classRec = (g) => g.staff({ action: 'sisGetClass', classId: P2 });
async function open(s) {
  await s.page.goto(s.url + URL_);
  await s.page.locator(tid('sis-tutoring-table')).waitFor({ state: 'attached' });
}
async function axe(page, label) {
  await page.evaluate(AXE);
  const v = await page.evaluate(async () => (await window.axe.run({ include: [['[data-testid="sis-tutoring"]']] },
    { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations
    .map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`));
  return v.map((x) => `${label}: ${x}`);
}

test('matrix: one column per session (oldest left), a row per student, cells and totals match the class record', async () => {
  const s = await session();
  try {
    const { page } = s;
    await open(s);
    const rec = classRec(s.sis.g);
    const m = buildMatrix(rec);
    assert.equal(await page.locator(tid('sis-tutoring-session')).count(), m.sessions.length);
    assert.equal(await page.locator(tid('sis-tutoring-row')).count(), 36);
    assert.equal(await page.locator(tid('sis-title')).textContent(), 'Tutoring');
    assert.match(await page.locator(tid('sis-meta')).textContent(), /Period 2 · Semester 1/);
    const slotOrder = await page.locator(tid('sis-tutoring-session')).evaluateAll((els) => els.map((e) => e.dataset.slotId));
    assert.deepEqual(slotOrder, m.sessions.map((x) => x.id));
    // Session header: date + time, tutor short name, location
    const head = page.locator(tid('sis-tutoring-session')).first();
    const first = m.sessions[0];
    assert.match(await head.textContent(), new RegExp(tutorLabel(first.tutorEmail)));
    assert.match(await head.textContent(), /Oct 20/);
    assert.match(await head.textContent(), /\d{1,2}:30 [AP]M/, 'the time is shown in the viewer\'s timezone');
    assert.match(await head.textContent(), /Room 214/);
    // A student with a late and a booked cell
    const stu = m.students.find((x) => Object.values(x.cells).includes('late'));
    const row = page.locator(`${tid('sis-tutoring-row')}[data-email="${stu.email}"]`);
    for (const sess of m.sessions) {
      const want = stu.cells[sess.id] || 'none';
      const cell = row.locator(`${tid('sis-tutoring-cell')}[data-slot-id="${sess.id}"]`);
      assert.equal(await cell.getAttribute('data-kind'), want);
      const text = (await cell.textContent()).trim();
      assert.equal(text, want === 'none' ? '—Not booked' : { present: 'Present', late: 'Late', absent: 'No-show', cancelled: 'Cancelled', booked: 'Booked' }[want]);
    }
    assert.equal((await row.locator(tid('sis-tutoring-totals')).textContent()).includes(`Present ${stu.totals.present} · Late ${stu.totals.late} · No-show ${stu.totals.absent}`), true);
    // Overall grade chip shows next to the name
    assert.ok(await row.locator('.sis-grade').count() === 1);
    // Legend, note, link out
    assert.equal(await page.locator(`${tid('sis-tutoring-legend')} li`).count(), 5);
    assert.equal(await page.locator(tid('sis-tutoring-note')).textContent(), "Attendance isn't part of the grade. Mark it in Chem Scheduler.");
    const link = page.locator(tid('sis-tutoring-scheduler'));
    assert.equal(await link.getAttribute('href'), '?admin=true&app=cs');
    assert.equal(await link.textContent(), 'Mark in Chem Scheduler');
    // Read-only: nothing here writes, and there are no controls inside the matrix
    assert.equal(await page.locator(`${tid('sis-tutoring-table')} button, ${tid('sis-tutoring-table')} select, ${tid('sis-tutoring-table')} input`).count(), 0);
    assert.deepEqual(s.sis.calls.filter((c) => !/^sis(GetSettings|Home|GetClass|Version)$/.test(c.action)), []);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('frozen columns: Student and Overall stay left, Totals stays right, while the sessions scroll', async () => {
  const s = await session({ viewport: { width: 900, height: 700 } });
  try {
    const { page } = s;
    await open(s);
    const box = async (sel) => (await page.locator(sel).first().boundingBox());
    const stuX0 = (await box('.sis-tut__table tbody .sis-tut__stu')).x;
    const totX0 = (await box('.sis-tut__table tbody .sis-tut__tot')).x;
    await page.locator('.sis-tut__scroll').evaluate((e) => { e.scrollLeft = 400; });
    assert.equal((await box('.sis-tut__table tbody .sis-tut__stu')).x, stuX0);
    assert.equal((await box('.sis-tut__table tbody .sis-tut__tot')).x, totX0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'no page scroll');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('empty: no bookings this semester shows the empty state with a way to Chem Scheduler', async () => {
  const s = await session({}, (g) => { const sh = g.sheets.get('Bookings'); sh.rows.length = 1; g.run('sisBump_()'); });
  try {
    const { page } = s;
    await page.goto(s.url + URL_);
    await page.locator(tid('sis-empty')).waitFor();
    assert.match(await page.locator(tid('sis-empty')).textContent(), /No tutoring sessions booked this semester/);
    assert.match(await page.locator(tid('sis-empty')).textContent(), /Open Chem Scheduler/);
    assert.equal(await page.locator(tid('sis-tutoring-table')).count(), 0);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('phones show one card per student; no page scroll', async () => {
  const s = await session({ viewport: { width: 360, height: 740 } });
  try {
    const { page } = s;
    await page.goto(s.url + URL_);
    await page.locator(tid('sis-tutoring-cards')).waitFor();
    assert.equal(await page.locator(`${tid('sis-tutoring-cards')} > li`).count(), 36);
    assert.equal(await page.locator(tid('sis-tutoring-table')).isVisible(), false);
    const stu = buildMatrix(classRec(s.sis.g)).students.find((x) => Object.values(x.cells).includes('late'));
    const card = page.locator(`${tid('sis-tutoring-cards')} > li[data-email="${stu.email}"]`);
    assert.match(await card.textContent(), /Late/);
    assert.match(await card.textContent(), new RegExp(`Present ${stu.totals.present} · Late ${stu.totals.late}`));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('axe: light at 1366 and dark at 360', async () => {
  for (const [theme, viewport] of [['light', { width: 1366, height: 800 }], ['dark', { width: 360, height: 740 }]]) {
    const s = await session({ viewport });
    try {
      await s.context.addInitScript((th) => localStorage.setItem('cw:theme', JSON.stringify(th)), theme);
      await s.page.goto(s.url + URL_);
      await s.page.locator(tid(viewport.width > 720 ? 'sis-tutoring-table' : 'sis-tutoring-cards')).waitFor();
      assert.equal(await s.page.evaluate(() => document.documentElement.dataset.theme), theme);
      assert.deepEqual(await axe(s.page, theme), []);
      assert.deepEqual(s.errors.filter((e) => !/Content Security Policy/.test(e)), []);
    } finally { await s.close(); }
  }
});
