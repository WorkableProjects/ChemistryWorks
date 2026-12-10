// Library bulk actions: multi-select (checkbox, shift-click range, select all), retag, move to folder, archive, duplicate,
// assign to class with a differentiated version.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, newSession, tid, poll, unlockAdmin, withAdminKey, createMockBackend, adhocTest } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const ADA = 'ada@example.org';
const BEN = 'ben@example.org';

const drafts = () => ({
  DRAFT1: { ...adhocTest('DRAFT1', { title: 'Draft one' }), updatedAt: '2026-01-03T00:00:00.000Z' },
  DRAFT2: { ...adhocTest('DRAFT2', { title: 'Draft two' }), updatedAt: '2026-01-02T00:00:00.000Z' },
  DRAFT3: { ...adhocTest('DRAFT3', { title: 'Draft three' }), updatedAt: '2026-01-01T00:00:00.000Z' },
});

/** Mock backend with TestMeta and accommodations on top of the Class Hub mock. */
function backend() {
  const be = createMockBackend({
    classes: [{ id: 'c1', name: 'Period 3 Chemistry', period: '3', emails: [ADA, BEN] }],
    tests: [{ code: 'PUB1', title: 'Published one' }, { code: 'PUB2', title: 'Published two' }],
    students: { [ADA]: 'Ada Lovelace', [BEN]: 'Ben Okafor' },
  });
  const store = { meta: {}, acc: [{ email: ADA, testCode: 'PUB1', extraTime: 2, extraAttempts: 0, reducedChoices: false, readAloud: true }], metaCalls: [] };
  const handle = (b) => {
    switch (b.action) {
      case 'getTestMeta': return { result: 'success', meta: store.meta, folders: [] };
      case 'saveTestMeta': {
        store.metaCalls.push(b);
        for (const code of b.codes) {
          const cur = store.meta[code] || { folder: '', archived: false };
          store.meta[code] = { folder: b.folder !== undefined ? b.folder : cur.folder, archived: b.archived !== undefined ? b.archived : cur.archived };
          if (!store.meta[code].folder && !store.meta[code].archived) delete store.meta[code];
        }
        return { result: 'success', updated: b.codes.length, meta: store.meta };
      }
      case 'getAccommodations': return { result: 'success', accommodations: store.acc };
      default: return be.handle(b);
    }
  };
  return { be, store, handle };
}

async function open(s, { seedDrafts = true } = {}) {
  if (seedDrafts) await s.context.addInitScript((d) => { try { if (!localStorage.getItem('cw:drafts')) localStorage.setItem('cw:drafts', JSON.stringify(d)); } catch { /* ignore */ } }, drafts());
  await withAdminKey(s);
  await unlockAdmin(s.page, s.url);
  await s.page.locator(tid('library-item-DRAFT1')).waitFor();
  await s.page.locator(tid('library-item-PUB1')).waitFor();
}
const pick = (page, code) => page.locator(tid(`lib-select-${code}`)).click();
const selectedCount = async (page) => (await page.locator(tid('lib-bulk-count')).textContent()).trim();
const items = (page) => page.locator('[data-testid^="library-item-"]');

test('select with checkboxes, shift-click a range, select all and clear', async () => {
  const { handle } = backend();
  const s = await newSession(env);
  try {
    s.onGas = handle;
    await open(s);
    const { page } = s;
    assert.equal(await page.locator(tid('lib-bulk')).count(), 0, 'no bulk bar until something is selected');
    await pick(page, 'DRAFT1');
    assert.equal(await selectedCount(page), '1 selected');
    assert.ok(await page.locator(tid('library-item-DRAFT1')).evaluate((el) => el.classList.contains('is-selected')));
    await page.locator(tid('lib-select-DRAFT3')).click({ modifiers: ['Shift'] });
    assert.equal(await selectedCount(page), '3 selected', 'the range DRAFT1 to DRAFT3 includes DRAFT2');
    assert.ok(await page.locator(tid('lib-select-DRAFT2')).isChecked());
    await page.locator(tid('lib-select-DRAFT2')).click();
    assert.equal(await selectedCount(page), '2 selected');
    assert.equal(await page.locator(tid('lib-select-all')).evaluate((el) => el.indeterminate), true);
    await page.locator(tid('lib-select-all')).click();
    const total = await items(page).count();
    assert.equal(await selectedCount(page), `${total} selected`);
    await page.locator(tid('lib-select-all')).click();
    assert.equal(await page.locator(tid('lib-bulk')).count(), 0);
    await pick(page, 'DRAFT2');
    await page.locator(tid('lib-bulk-clear')).click();
    assert.equal(await page.locator(tid('lib-bulk')).count(), 0);
  } finally { await s.close(); }
});

test('move to folder, filter by folder, archive, show archived and unarchive', async () => {
  const { store, handle } = backend();
  const s = await newSession(env);
  try {
    s.onGas = handle;
    await open(s);
    const { page } = s;
    // folder
    await pick(page, 'DRAFT1'); await pick(page, 'PUB1');
    await page.locator(tid('lib-bulk-folder')).click();
    await page.locator(tid('lib-folder-input')).fill('Unit 1: Atoms');
    await page.locator(tid('lib-folder-save')).click();
    await page.locator(tid('library-folder-DRAFT1')).waitFor();
    assert.equal((await page.locator(tid('library-folder-PUB1')).textContent()).trim(), 'Unit 1: Atoms');
    assert.deepEqual(store.metaCalls[0].codes.sort(), ['DRAFT1', 'PUB1']);
    assert.equal(store.metaCalls[0].folder, 'Unit 1: Atoms');
    assert.equal(await page.locator(tid('library-folder-DRAFT2')).count(), 0);
    // filter
    await page.locator(tid('lib-folder-filter')).selectOption('Unit 1: Atoms');
    await poll(async () => (await items(page).count()) === 2, { message: 'two tests in the folder' });
    await page.locator(tid('lib-folder-filter')).selectOption('__none__');
    await poll(async () => (await page.locator(tid('library-item-DRAFT1')).count()) === 0, { message: 'folder tests hidden' });
    assert.ok(await page.locator(tid('library-item-DRAFT2')).isVisible());
    await page.locator(tid('lib-folder-filter')).selectOption('');
    // archive
    await pick(page, 'DRAFT2');
    await page.locator(tid('lib-bulk-archive')).click();
    await poll(async () => (await page.locator(tid('library-item-DRAFT2')).count()) === 0, { message: 'archived test hidden by default' });
    assert.equal(store.metaCalls.at(-1).archived, true);
    assert.deepEqual(store.metaCalls.at(-1).codes, ['DRAFT2']);
    assert.equal((await page.locator(tid('lib-show-archived')).textContent()).trim(), 'Show archived (1)');
    await page.locator(tid('lib-show-archived')).click();
    await page.locator(tid('library-archived-DRAFT2')).waitFor();
    await pick(page, 'DRAFT2');
    await page.locator(tid('lib-bulk-unarchive')).click();
    await poll(async () => (await page.locator(tid('library-archived-DRAFT2')).count()) === 0, { message: 'archive pill gone' });
    assert.equal(store.metaCalls.at(-1).archived, false);
    assert.ok(await page.locator(tid('library-item-DRAFT2')).isVisible());
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('retag: add a tag to every question of the selected drafts, then remove it; bundled tests are skipped', async () => {
  const { handle } = backend();
  const s = await newSession(env);
  try {
    s.onGas = handle;
    await open(s);
    const { page } = s;
    const tagId = await page.evaluate(async () => { const m = await import('/js/lib/tags.js'); return m.createTag({ name: 'Moles', color: 'blue' }).tag?.id || m.listLocal()[0].id; });
    const draftTags = () => page.evaluate(() => { const d = JSON.parse(localStorage.getItem('cw:drafts')); return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.questions.map((q) => q.tags || [])])); });
    // reload so the library reads the new tag
    await page.reload(); await page.locator(tid('admin')).waitFor();
    await page.locator(tid('tab-library')).click();
    await page.locator(tid('library-item-DRAFT1')).waitFor();
    await pick(page, 'DRAFT1'); await pick(page, 'DRAFT2'); await pick(page, 'CHEM101');
    await page.locator(tid('lib-bulk-tag')).click();
    await page.locator(tid('lib-tag-modal')).waitFor();
    assert.match(await page.locator(tid('lib-tag-modal')).textContent(), /1 bundled test is part of the repository/);
    await page.locator(tid('lib-tag-pick')).selectOption(tagId);
    await page.locator(tid('lib-tag-apply')).click();
    await page.locator(tid('toast')).filter({ hasText: 'Retagged 2 tests' }).waitFor();
    const after = await draftTags();
    assert.deepEqual(after.DRAFT1, [[tagId], [tagId]]);
    assert.deepEqual(after.DRAFT2, [[tagId], [tagId]]);
    assert.deepEqual(after.DRAFT3, [[], []], 'unselected drafts are untouched');
    // remove (the selection is still there after an action; clear it and pick one draft)
    await page.locator(tid('lib-bulk-clear')).click();
    await pick(page, 'DRAFT1');
    await page.locator(tid('lib-bulk-tag')).click();
    await page.locator(tid('lib-tag-mode')).selectOption('remove');
    await page.locator(tid('lib-tag-pick')).selectOption(tagId);
    await page.locator(tid('lib-tag-apply')).click();
    await poll(async () => JSON.stringify((await draftTags()).DRAFT1) === '[[],[]]', { message: 'tag removed from DRAFT1' });
    assert.deepEqual((await draftTags()).DRAFT2, [[tagId], [tagId]]);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('duplicate makes unpublished drafts named CODE-COPY, then CODE-COPY2', async () => {
  const { handle } = backend();
  const s = await newSession(env);
  try {
    s.onGas = handle;
    await open(s);
    const { page } = s;
    await pick(page, 'CHEM101'); await pick(page, 'DRAFT1');
    await page.locator(tid('lib-bulk-duplicate')).click();
    await page.locator(`${tid('library-item-CHEM101-COPY')}[data-source="draft"]`).waitFor();
    await page.locator(`${tid('library-item-DRAFT1-COPY')}[data-source="draft"]`).waitFor();
    assert.equal(await page.locator(tid('lib-bulk')).count(), 0, 'selection clears');
    await pick(page, 'DRAFT1');
    await page.locator(tid('lib-bulk-duplicate')).click();
    await page.locator(tid('library-item-DRAFT1-COPY2')).waitFor();
    const codes = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('cw:drafts'))).sort());
    assert.ok(codes.includes('CHEM101-COPY') && codes.includes('DRAFT1-COPY') && codes.includes('DRAFT1-COPY2'), codes.join(','));
    assert.equal(s.gas.filter((b) => b.action === 'publishTest').length, 0, 'copies are not published');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('assign selected published tests to a class with a differentiated version', async () => {
  const { be, store, handle } = backend();
  const s = await newSession(env);
  try {
    s.onGas = handle;
    await open(s);
    const { page } = s;
    await pick(page, 'PUB1'); await pick(page, 'PUB2'); await pick(page, 'DRAFT1');
    await page.locator(tid('lib-bulk-assign')).click();
    await page.locator(tid('assignment-form')).waitFor();
    assert.match(await page.locator(tid('assign-tests')).textContent(), /PUB1, PUB2/, 'unpublished DRAFT1 is left out');
    await page.locator(tid('assign-class-c1')).check();
    await page.locator(tid(`assign-diff-student-${ADA}`)).check();
    await page.locator(tid('assign-diff-time')).selectOption('50');
    await page.locator(tid('assign-diff-fewer')).check();
    await page.locator(tid('assign-save')).click();
    await page.locator(tid('toast')).filter({ hasText: 'Assigned 2 tests to 1 class' }).waitFor();
    await poll(() => be.state.assignments.length === 2, { message: 'two assignments' });
    assert.deepEqual(be.state.assignments.map((a) => a.testCode).sort(), ['PUB1', 'PUB2']);
    await poll(() => s.gas.filter((b) => b.action === 'saveAccommodation').length === 2, { message: 'two accommodations' });
    const acc = Object.fromEntries(s.gas.filter((b) => b.action === 'saveAccommodation').map((b) => [b.testCode, b]));
    assert.equal(acc.PUB2.email, ADA);
    assert.equal(acc.PUB2.extraTime, 1.5);
    assert.equal(acc.PUB2.reducedChoices, true);
    assert.equal(acc.PUB2.merge, true);
    assert.equal(acc.PUB1.extraTime, 2, 'an existing, stronger extra time is kept');
    assert.equal(acc.PUB1.readAloud, true, 'existing read-aloud is kept');
    assert.equal(acc.PUB1.reducedChoices, true);
    assert.equal(store.acc.length, 1);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('a variant without students (or students without a variant) is not saved', async () => {
  const { be, handle } = backend();
  const s = await newSession(env);
  try {
    s.onGas = handle;
    await open(s);
    const { page } = s;
    await pick(page, 'PUB1');
    await page.locator(tid('lib-bulk-assign')).click();
    await page.locator(tid('assign-class-c1')).check();
    await page.locator(tid('assign-diff-readaloud')).check();
    await page.locator(tid('assign-save')).click();
    await page.locator('[role="alert"]', { hasText: 'Choose the students who get the differentiated version' }).waitFor();
    assert.equal(be.state.assignments.length, 0);
    await page.locator(tid('assign-diff-readaloud')).uncheck();
    await page.locator(tid(`assign-diff-student-${BEN}`)).check();
    await page.locator(tid('assign-save')).click();
    await page.locator('[role="alert"]', { hasText: 'Choose extra time, fewer choices or read-aloud' }).waitFor();
    assert.equal(be.state.assignments.length, 0);
  } finally { await s.close(); }
});
