// ChemSIS what-if (docs/old/v9-sis-ui-plan.md 10.2): practice scores, left-out items and practice assignments over the real grade engine.
// It is purely client-side: nothing here may call fetch or write to any storage, and the real input is never mutated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSisGas, F } from './helpers/sis-seed.mjs';
import { createWhatIf, parseScore } from '../../js/views/sis/student/whatif.js';
import { classModel } from '../../js/views/sis/student/model.js';
import { computeGrade } from '../../js/lib/sis/grade.js';

const g = makeSisGas();
const email = F.staff[Object.keys(F.staff)[0]].students[0].email;
const cls = g.as(email, { action: 'sisMyRecord' }).classes[0];
const model = () => classModel(cls);

function spies() {
  const log = [];
  const store = { setItem: (...a) => log.push(['setItem', ...a]), removeItem: (...a) => log.push(['removeItem', ...a]), clear: () => log.push(['clear']), getItem: () => null };
  const saved = { fetch: globalThis.fetch, localStorage: globalThis.localStorage, sessionStorage: globalThis.sessionStorage, XMLHttpRequest: globalThis.XMLHttpRequest };
  globalThis.fetch = (...a) => { log.push(['fetch', ...a]); return Promise.reject(new Error('no network in what-if')); };
  globalThis.XMLHttpRequest = function () { log.push(['xhr']); };
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { value: store, configurable: true });
  return { log, restore() { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete globalThis[k]; else Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true }); } } };
}

test('parseScore accepts plain non-negative numbers only', () => {
  assert.equal(parseScore('18'), 18);
  assert.equal(parseScore(' 17.5 '), 17.5);
  assert.equal(parseScore('.5'), 0.5);
  assert.equal(parseScore('0'), 0);
  for (const bad of ['', 'abc', '-3', '1e3', '12.345', '1,5', null, undefined]) assert.equal(parseScore(bad), null, String(bad));
});

test('no changes: the grade is the real one and nothing is marked', () => {
  const m = model(), wi = createWhatIf(m.input);
  assert.equal(wi.dirty, false);
  const r = wi.compute();
  assert.equal(r.display, m.result.display);
  assert.equal(r.unchanged, true);
  assert.equal(wi.changedCategories().size, 0);
});

test('a practice score for a missing item raises the grade by what the engine says; Reset restores', () => {
  const m = model(), wi = createWhatIf(m.input);
  const miss = m.rows.find((r) => r.status === 'missing');
  wi.setScore(miss.item.id, miss.item.pointsPossible);
  const r = wi.compute();
  assert.ok(r.delta.hundredths > 0);
  assert.equal(r.display, miss.cost.after.display, 'same number the cost line promised');
  assert.deepEqual([...wi.changedCategories()], [miss.item.categoryId]);
  wi.reset();
  assert.equal(wi.dirty, false);
  assert.equal(wi.compute().display, m.result.display);
});

test('leave out drops an item from the math and put back restores it', () => {
  const m = model(), wi = createWhatIf(m.input);
  const miss = m.rows.find((r) => r.status === 'missing');
  assert.equal(wi.toggleDrop(miss.item.id), true);
  const r = wi.compute();
  assert.ok(r.delta.hundredths > 0, 'dropping a zero helps');
  assert.equal(r.items.find((x) => x.id === miss.item.id).status, 'dropped');
  assert.equal(wi.toggleDrop(miss.item.id), false);
  assert.equal(wi.compute().display, m.result.display);
});

test('a practice assignment counts in its category and can be removed', () => {
  const m = model(), wi = createWhatIf(m.input);
  const cat = m.input.categories[0];
  const p = wi.addPractice({ categoryId: cat.id, pointsPossible: 20, points: 20 });
  assert.match(p.id, /^practice-\d+$/);
  const r = wi.compute();
  const c = r.categories.find((x) => x.id === cat.id);
  assert.equal(c.possible, m.result.categories.find((x) => x.id === cat.id).possible + 20);
  assert.ok(wi.changedCategories().has(cat.id));
  wi.removePractice(p.id);
  assert.equal(wi.dirty, false);
});

test('the real input and the record are never changed', () => {
  const m = model();
  const before = JSON.stringify(m.input), recBefore = JSON.stringify(cls);
  const wi = createWhatIf(m.input);
  wi.setScore(m.rows[0].item.id, 3);
  wi.toggleDrop(m.rows[1].item.id);
  wi.addPractice({ categoryId: m.input.categories[0].id, pointsPossible: 10, points: 1 });
  wi.compute();
  assert.equal(JSON.stringify(m.input), before);
  assert.equal(JSON.stringify(cls), recBefore);
  assert.equal(computeGrade(m.input).display, m.result.display);
});

test('what-if never calls fetch or XHR and never writes to local or session storage', async () => {
  const s = spies();
  try {
    const m = model(), wi = createWhatIf(m.input);
    for (const r of m.rows.slice(0, 6)) wi.setScore(r.item.id, 1);
    wi.toggleDrop(m.rows[7].item.id);
    wi.addPractice({ categoryId: m.input.categories[1].id, pointsPossible: 5, points: 5 });
    wi.compute();
    wi.reset();
    await Promise.resolve();
    assert.deepEqual(s.log, []);
  } finally { s.restore(); }
});
