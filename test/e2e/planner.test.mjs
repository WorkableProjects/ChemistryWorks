// Unit planner: place items by form, drag and keyboard, publish the unit to the Class Hub, copy a unit to another class
// across holidays, and keep working (in this browser) on a backend that has no planner yet. Dashboard to-do cards.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, tid, poll, unlockAdmin, withAdminKey, createMockBackend } from './helpers.mjs';
import { shiftItems, blockedSet, localIso, isWeekend, addDays } from '../../js/lib/unit-planner.js';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const pad = (n) => String(n).padStart(2, '0');
const nowD = new Date();
const MONTH = `${nowD.getFullYear()}-${pad(nowD.getMonth() + 1)}`;
const day = (n) => `${MONTH}-${pad(n)}`;

function backend({ plans = {}, events = [], oldBackend = false } = {}) {
  const be = createMockBackend({
    classes: [{ id: 'c1', name: 'Period 3 Chemistry', period: '3', emails: ['ada@example.org'] }, { id: 'c2', name: 'Period 5 Chemistry', period: '5', emails: ['ben@example.org'] }],
    tests: [{ code: 'Q1', title: 'Moles quiz' }, { code: 'T1', title: 'Unit test' }],
  });
  const store = { plans: { ...plans }, saves: [] };
  const handle = (b) => {
    if (oldBackend && (b.action === 'getPlanner' || b.action === 'savePlanner' || b.action === 'plannerHolidays')) return { result: 'error', error: 'unknown_action' };
    switch (b.action) {
      case 'getPlanner': return { result: 'success', plan: store.plans[b.classId] || { items: [], holidays: [] }, saved: !!store.plans[b.classId] };
      case 'savePlanner': store.plans[b.classId] = b.plan; store.saves.push(b); return { result: 'success', plan: b.plan };
      case 'plannerHolidays': return { result: 'success', events };
      default: return be.handle(b);
    }
  };
  return { be, store, handle };
}

async function openPlanner(s) {
  await withAdminKey(s);
  await unlockAdmin(s.page, s.url, { dashboard: true });
  await s.page.locator(tid('tab-planner')).click();
  await s.page.locator(tid('pl-grid')).waitFor();
}
const lastPlan = (store, classId = 'c1') => store.saves.filter((b) => b.classId === classId).at(-1)?.plan;
const itemEl = (page, title) => page.locator('.pl-item', { hasText: title });
const dateOf = (store, title, classId = 'c1') => (lastPlan(store, classId)?.items || []).find((i) => i.title === title)?.date;

async function addItem(page, ymd, { kind, title, test = '' }) {
  await page.locator(tid(`pl-add-${ymd}`)).click();
  await page.locator(tid('pl-item-modal')).waitFor();
  await page.locator(tid('pl-item-kind')).selectOption(kind);
  await page.locator(tid('pl-item-title')).fill(title);
  if (test) await page.locator(tid('pl-item-test')).selectOption(test);
  await page.locator(tid('pl-item-save')).click();
  await itemEl(page, title).waitFor();
}

test('add items, drag one to another day, move by keyboard and by the date field', async () => {
  const { store, handle } = backend();
  const s = await newSession(env);
  try {
    s.onGas = handle;
    await openPlanner(s);
    const { page } = s;
    await page.locator(tid('pl-empty')).waitFor();
    await addItem(page, day(10), { kind: 'lesson', title: 'Intro to moles' });
    await addItem(page, day(12), { kind: 'quiz', title: 'Moles quiz', test: 'Q1' });
    await poll(() => dateOf(store, 'Moles quiz') === day(12), { message: 'plan saved with the quiz' });
    assert.equal(await page.locator(tid('pl-empty')).count(), 0);
    // drag and drop
    await itemEl(page, 'Moles quiz').dragTo(page.locator(tid(`pl-day-${day(14)}`)));
    await poll(() => dateOf(store, 'Moles quiz') === day(14), { message: 'dragged to the 14th' });
    assert.ok(await page.locator(`${tid(`pl-day-${day(14)}`)} .pl-item`, { hasText: 'Moles quiz' }).count());
    // keyboard: arrows move a day / a week, the move is announced
    await itemEl(page, 'Intro to moles').focus();
    await page.keyboard.press('ArrowRight');
    await poll(() => dateOf(store, 'Intro to moles') === day(11), { message: 'moved a day' });
    assert.match(await page.locator(tid('planner-live')).textContent(), /Intro to moles moved to/);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.includes('Intro to moles')), true, 'focus stays on the item');
    await page.keyboard.press('ArrowDown');
    await poll(() => dateOf(store, 'Intro to moles') === day(18), { message: 'moved a week' });
    await page.keyboard.press('ArrowLeft');
    await poll(() => dateOf(store, 'Intro to moles') === day(17), { message: 'moved back a day' });
    // date field
    await page.keyboard.press('Enter');
    await page.locator(tid('pl-item-modal')).waitFor();
    await page.locator(tid('pl-item-date')).fill(day(20));
    await page.locator(tid('pl-item-save')).click();
    await poll(() => dateOf(store, 'Intro to moles') === day(20), { message: 'moved with the date field' });
    // week view shows the same item
    await page.locator(tid('pl-view-week')).click();
    assert.equal(await page.locator(tid('pl-grid')).getAttribute('data-view'), 'week');
    await page.locator(tid('pl-view-month')).click();
    // remove
    await itemEl(page, 'Intro to moles').click();
    await page.locator(tid('pl-item-delete')).click();
    await poll(() => (lastPlan(store).items || []).length === 1, { message: 'item removed' });
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('publish unit creates Class Hub assignments with due dates and skips what is already published', async () => {
  const { be, store, handle } = backend();
  const s = await newSession(env);
  try {
    s.onGas = handle;
    await openPlanner(s);
    const { page } = s;
    await addItem(page, day(20), { kind: 'lesson', title: 'Lab prep' });
    await addItem(page, day(22), { kind: 'quiz', title: 'Moles quiz', test: 'Q1' });
    await addItem(page, day(25), { kind: 'test', title: 'Unit test', test: 'T1' });
    await addItem(page, day(26), { kind: 'lab', title: 'Titration lab' }); // no test: stays on the calendar only
    assert.match(await page.locator(tid('pl-publish')).textContent(), /Publish unit \(2\)/);
    await page.locator(tid('pl-publish')).click();
    const list = await page.locator(tid('pl-publish-list')).textContent();
    assert.match(list, /Moles quiz/);
    assert.match(list, /Unit test/);
    assert.doesNotMatch(list, /Lab prep|Titration/);
    await page.locator(tid('pl-publish-confirm')).click();
    await page.locator(tid('toast')).filter({ hasText: 'Published 2 assignments' }).waitFor();
    assert.equal(be.state.assignments.length, 2);
    const q = be.state.assignments.find((a) => a.testCode === 'Q1');
    assert.equal(q.classId, 'c1');
    assert.equal(q.dueAt, localIso(day(22), '23:59'));
    assert.equal(q.title, 'Moles quiz');
    // published items are marked and locked
    await poll(() => (lastPlan(store).items || []).filter((i) => i.assignmentId).length === 2, { message: 'assignment ids saved in the plan' });
    assert.match(await itemEl(page, 'Moles quiz').textContent(), /Published/);
    assert.equal(await itemEl(page, 'Moles quiz').getAttribute('draggable'), 'false');
    await itemEl(page, 'Moles quiz').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(dateOf(store, 'Moles quiz'), day(22), 'a published item does not move');
    // publishing again skips them; a new item is published alone
    await page.locator(tid('pl-publish')).click();
    await page.locator(tid('pl-publish-none')).waitFor();
    assert.match(await page.locator(tid('pl-publish-skipped')).textContent(), /2 already published items are skipped/);
    await page.locator(`${tid('pl-publish-modal')} button`, { hasText: 'Cancel' }).click();
    await addItem(page, day(27), { kind: 'practice', title: 'Extra practice', test: 'Q1' });
    await page.locator(tid('pl-publish')).click();
    await page.locator(tid('pl-publish-confirm')).click();
    await page.locator(tid('toast')).filter({ hasText: 'Published 1 assignment' }).waitFor();
    assert.equal(be.state.assignments.length, 3);
    assert.equal(be.state.assignments.filter((a) => a.testCode === 'Q1' && a.title === 'Moles quiz').length, 1, 'no duplicate assignment');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('copy a unit to another class: school days, weekends and Chem Scheduler holidays are skipped', async () => {
  const srcStart = '2030-09-02'; // Monday
  const items = [
    { id: 'a', kind: 'lesson', title: 'Day one', date: '2030-09-02' },
    { id: 'b', kind: 'lab', title: 'Lab', date: '2030-09-04' },
    { id: 'c', kind: 'quiz', title: 'Quiz', date: '2030-09-06', testCode: 'Q1', assignmentId: 'asg-old' },
    { id: 'd', kind: 'lesson', title: 'Next week', date: '2030-09-09' },
    { id: 'e', kind: 'test', title: 'Unit test', date: '2030-09-13', testCode: 'T1' },
    { id: 'f', kind: 'lesson', title: 'Out of range', date: '2030-10-01' },
  ];
  const events = [{ type: 'holiday', title: 'Fall break', start_date: '2031-09-03', end_date: '2031-09-05' }, { type: 'dayoff', title: 'Staff day', start_date: '2031-09-10', end_date: '2031-09-10' }];
  const { store, handle } = backend({ plans: { c1: { items, holidays: [] } }, events });
  const s = await newSession(env);
  try {
    s.onGas = handle;
    await openPlanner(s);
    const { page } = s;
    assert.equal(await page.locator(tid('pl-label')).textContent(), 'September 2030', 'the calendar opens on the month of the first item');
    await page.locator(tid('pl-copy')).click();
    await page.locator(tid('pl-copy-modal')).waitFor();
    await page.locator(tid('pl-copy-target')).selectOption('c2');
    await page.locator(tid('pl-copy-from')).fill('2030-09-02');
    await page.locator(tid('pl-copy-to')).fill('2030-09-30');
    await page.locator(tid('pl-copy-start')).fill('2031-09-01');
    await poll(async () => /5 items will be added/.test(await page.locator(tid('pl-copy-count')).textContent().catch(() => '')), { message: 'preview shows five items' });
    await page.locator(tid('pl-copy-confirm')).click();
    await page.locator(tid('toast')).filter({ hasText: 'Copied 5 items' }).waitFor();
    const saved = lastPlan(store, 'c2');
    assert.equal(saved.items.length, 5);
    const blocked = blockedSet(events);
    const want = shiftItems(items, { sourceStart: srcStart, targetStart: '2031-09-01', rangeFrom: '2030-09-02', rangeTo: '2030-09-30', targetBlocked: blocked }).map((i) => i.date);
    assert.deepEqual(saved.items.map((i) => i.date), want);
    for (const i of saved.items) {
      assert.equal(isWeekend(i.date), false, `${i.title} is on a weekend`);
      assert.equal(blocked.has(i.date), false, `${i.title} is on a holiday`);
      assert.equal(i.assignmentId, undefined, 'copies start unpublished');
    }
    // Wed-Fri 2031-09-03..05 is a break: the third school day (Wed last year) lands on the next Monday
    assert.equal(saved.items[1].date, '2031-09-08');
    // The stored plan, not the last save: whether the planner happens to re-save the source class depends on timing.
    assert.equal(store.plans.c1.items.length, 6, 'the source class keeps all its items');
    // the planner switched to the target class and its first month
    assert.equal(await page.locator(tid('pl-class')).inputValue(), 'c2');
    assert.equal(await page.locator(tid('pl-label')).textContent(), 'September 2031');
    assert.equal(addDays('2031-09-01', 0), '2031-09-01');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('holidays dialog: shows the Chem Scheduler source and saves pasted days; a bad line is reported', async () => {
  const { store, handle } = backend({ events: [{ type: 'holiday', title: 'Break', start_date: '2031-01-02', end_date: '2031-01-03' }] });
  const s = await newSession(env);
  try {
    s.onGas = handle;
    await openPlanner(s);
    const { page } = s;
    await page.locator(tid('pl-holidays')).click();
    assert.match(await page.locator(tid('pl-holiday-source')).textContent(), /1 holiday and days off are read from the Chem Scheduler calendar/);
    await page.locator(tid('pl-holiday-text')).fill('2031-02-10\nnot a date');
    await page.locator(tid('pl-holiday-save')).click();
    await page.locator('[role="alert"]', { hasText: 'Could not read: not a date' }).waitFor();
    await page.locator(tid('pl-holiday-text')).fill('2031-02-10\n2031-03-03 to 2031-03-05');
    await page.locator(tid('pl-holiday-save')).click();
    await poll(() => (lastPlan(store)?.holidays || []).length === 4, { message: 'holidays saved' });
    assert.deepEqual(lastPlan(store).holidays, ['2031-02-10', '2031-03-03', '2031-03-04', '2031-03-05']);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('an older backend: the planner still works and says it saves in this browser', async () => {
  const { handle } = backend({ oldBackend: true });
  const s = await newSession(env);
  try {
    s.onGas = handle;
    await openPlanner(s);
    const { page } = s;
    await addItem(page, day(15), { kind: 'lesson', title: 'Local lesson' });
    await page.locator(tid('pl-notice')).waitFor();
    await poll(async () => /Saved in this browser/.test(await page.locator(tid('planner-status')).textContent()), { message: 'status says browser only' });
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('cw:planner:c1')));
    assert.equal(stored.items[0].title, 'Local lesson');
    await page.locator(tid('pl-holidays')).click();
    assert.match(await page.locator(tid('pl-holiday-source')).textContent(), /could not be read from the backend, so type the dates here/);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('at 390px the calendar scrolls inside its box and the page does not', async () => {
  const { handle } = backend();
  const s = await newSession(env, { viewport: { width: 390, height: 800 } });
  try {
    s.onGas = handle;
    await withAdminKey(s);
    await unlockAdmin(s.page, s.url, { dashboard: true });
    await s.page.locator(tid('admin-nav-toggle')).click();
    await s.page.waitForFunction(() => document.querySelector('[data-testid="admin-sidebar"]')?.inert === false);
    await new Promise((r) => setTimeout(r, 500));
    await s.page.locator(tid('tab-planner')).click({ force: true });
    await s.page.locator(tid('pl-grid')).waitFor();
    const over = await s.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    const wide = over ? await s.page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.pl-grid')).slice(0, 5).map((e) => `${e.tagName}.${e.className}`)) : [];
    assert.equal(over, false, `wide elements: ${wide.join(', ')}`);
  } finally { await s.close(); }
});

test('dashboard to-do cards: to grade, at risk; each opens the right view; no retake card', async () => {
  const row = (id, status) => ({
    submission_id: id, timestamp: new Date(Date.now() - 3600e3).toISOString(), student_name: id, student_email: `${id}@example.org`, test_code: 'OPEN1', test_title: 'Open ended',
    score_achieved: 1, score_total: 5, percentage: 20, duration_seconds: 120, status, needs_grading: status === 'Needs grading',
    responses: [{ questionId: 'q2', type: 'short', questionText: 'Explain', givenAnswerText: 'x', correctAnswerText: '-', answered: true, isCorrect: false, needsGrading: true, manual: true, pointsEarned: 0, pointsPossible: 4 }],
  });
  const s = await newSession(env);
  try {
    s.onGas = (b) => {
      if (b.action === 'getResults') return { result: 'success', rows: [row('s1', 'Needs grading'), row('s2', 'Needs grading'), row('s3', 'Needs grading')] };
      if (b.action === 'csAtRiskList') return { result: 'success', students: [{ email: 'a@x.org', name: 'A', failed: [] }, { email: 'b@x.org', name: 'B', failed: [] }] };
      return null;
    };
    await withAdminKey(s);
    await unlockAdmin(s.page, s.url, { dashboard: true });
    const { page } = s;
    await page.locator(tid('todo-card-grade')).waitFor();
    assert.equal((await page.locator(tid('todo-n-grade')).textContent()).trim(), '3');
    await page.locator(tid('todo-card-risk')).waitFor();
    assert.equal((await page.locator(tid('todo-n-risk')).textContent()).trim(), '2');
    assert.equal(await page.locator(tid('todo-card-retakes')).count(), 0);
    await page.locator(tid('todo-card-risk')).click();
    await page.locator(`${tid('tab-atrisk')}[aria-current="page"]`).waitFor();
    await page.locator(tid('tab-dashboard')).click();
    await page.locator(tid('todo-card-grade')).click();
    await page.locator(`${tid('tab-grading')}[aria-current="page"]`).waitFor();
  } finally { await s.close(); }
});
