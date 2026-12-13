// SisGrade.gs (Apps Script mirror) must give IDENTICAL results to js/lib/sis/grade.js: same inputs, same percent / letter / category / item results.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGas, plain } from './helpers/gas.mjs';
import { F, CLASS_IDS } from './helpers/sis-seed.mjs';
import { computeGrade } from '../../js/lib/sis/grade.js';
import { letterFor, formatPercent } from '../../js/lib/sis/scale.js';

const g = makeGas();
const TODAY = F.meta.asOf.slice(0, 10);

// Same plain shape for both engines (BigInt rationals become strings).
const shape = (r) => ({
  empty: r.empty, exact: r.exact ? { n: String(r.exact.n), d: String(r.exact.d) } : null, percent: r.percent, display: r.display, letter: r.letter, activeWeight: r.activeWeight,
  categories: r.categories.map((c) => ({ id: c.id, counted: c.counted, earned: c.earned, possible: c.possible, active: c.active, percent: c.percent, display: c.display, letter: c.letter })),
  items: r.items.map((i) => ({ id: i.id, categoryId: i.categoryId, status: i.status, counts: i.counts, points: i.points, possible: i.possible, dueAt: i.dueAt, percent: i.percent, isOverride: i.isOverride })),
});
const both = (input) => ({ js: shape(computeGrade(input)), gs: plain(g.ctx.sisComputeGrade_(input)) });

// The fixture rows as grade-engine input for one student (a held-back score removes the item for that student only).
function inputFor(classId, email, extra = {}) {
  const c = F.staff[classId];
  const rows = c.scores.filter((r) => r.email === email);
  const items = rows.map((r) => {
    const it = c.items.find((i) => i.id === r.itemId);
    return { id: it.id, title: it.title, categoryId: it.categoryId, pointsPossible: it.pointsPossible, dueAt: it.dueAt, released: it.released && r.status !== 'notReleased' };
  });
  const scores = {};
  for (const r of rows) {
    if (r.status === 'scored') scores[r.itemId] = { points: r.points, code: r.code, isOverride: r.isOverride };
    else if (r.status === 'excused') scores[r.itemId] = { code: 'excused' };
    else if (r.code === 'missing') scores[r.itemId] = { code: 'missing' };
  }
  return { categories: c.settings.categories, items, scores, today: TODAY, ...extra };
}

test('every student in the seed fixture: identical percent, letter, categories and item results', () => {
  let n = 0;
  for (const id of CLASS_IDS) {
    for (const s of F.staff[id].students) {
      const { js, gs } = both(inputFor(id, s.email));
      assert.deepEqual(gs, js, `${s.email}: engines disagree`);
      n++;
    }
  }
  assert.equal(n, 72);
});

test('every student, every quarter filter', () => {
  const q = F.staff[CLASS_IDS[0]].settings.quarters;
  for (const id of CLASS_IDS) {
    for (const s of F.staff[id].students) {
      for (const quarter of q) {
        const { js, gs } = both(inputFor(id, s.email, { quarter }));
        assert.deepEqual(gs, js, `${s.email} ${quarter.id}`);
      }
    }
  }
});

test('the fixture covers the special cases the engines must agree on', () => {
  const sp = F.meta.special;
  const noCounted = both(inputFor('cl_fx0002', sp.noCountedItems));
  assert.equal(noCounted.js.empty, true);
  assert.equal(noCounted.gs.empty, true);
  assert.equal(noCounted.gs.letter, null);
  const over = both(inputFor('cl_fx0002', sp.overrideAboveMax));
  assert.deepEqual(over.gs, over.js);
  assert.ok(F.staff.cl_fx0002.scores.filter((r) => r.email === sp.manyMissing && r.status === 'missing').length >= 3);
});

test('band edges, extra credit, empty input and bad weights', () => {
  const cats = [{ id: 'a', name: 'A', group: '', weight: 60 }, { id: 'b', name: 'B', group: '', weight: 40 }];
  const mk = (pa, pb, extra = {}) => ({ categories: cats, today: '2026-11-10', items: [
    { id: 'i1', categoryId: 'a', pointsPossible: 1000, dueAt: '2026-11-01' }, { id: 'i2', categoryId: 'b', pointsPossible: 1000, dueAt: '2026-11-01' }],
  scores: { i1: { points: pa }, i2: { points: pb } }, ...extra });
  const cases = [
    mk(1000, 1000), mk(929.95, 929.95), mk(930, 930), mk(929.9999, 930), mk(899.95, 899.95), mk(900, 900), mk(0, 0), mk(1200, 1000), mk(599.99, 599.99), mk(870, 869.99),
    mk(1000, 0, { scores: { i1: { points: 1000 }, i2: { code: 'excused' } } }), mk(0, 0, { scores: {} }),
    mk(0, 0, { scores: { i1: { code: 'missing' }, i2: { points: 500 } } }), mk(0, 0, { items: [], scores: {} }),
    mk(333.33, 666.66, { dropped: ['i2'] }), mk(1, 3),
  ];
  for (const c of cases) { const { js, gs } = both(c); assert.deepEqual(gs, js, JSON.stringify(c.scores)); }
  assert.equal(both(mk(929.95, 929.95)).gs.letter, 'A-');
  assert.equal(both(mk(930, 930)).gs.letter, 'A');
  assert.throws(() => g.ctx.sisComputeGrade_({ categories: [{ id: 'a', weight: 95 }], items: [], scores: {} }), /total 100%/);
  assert.throws(() => computeGrade({ categories: [{ id: 'a', weight: 95 }], items: [], scores: {} }), /total 100%/);
});

test('scale helpers agree: letters and truncated percent text', () => {
  for (const x of [0, 59.99, 60, 66.999, 67, 69.9999, 70, 89.995, 90, 92.99999, 93, 96.999, 99.999, 100, 130, -3]) {
    assert.equal(g.ctx.sisLetterFor_(x), letterFor(x), String(x));
    assert.equal(g.ctx.sisFormatPercent_(x), formatPercent(x), String(x));
  }
  assert.equal(g.ctx.sisLetterFor_(null), null);
  assert.equal(g.ctx.sisFormatPercent_(null), '—');
});
