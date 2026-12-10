// Tag names for bundled tests: a bundled test file may carry tagIndex / tagDefs, and loadTest remembers them so students
// see the name instead of "Unknown tag".
import { test } from 'node:test';
import assert from 'node:assert/strict';

function memory() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; },
  };
}
globalThis.localStorage = memory();
globalThis.sessionStorage = memory();

const { loadTest, bundledTagIndex } = await import('../../js/lib/tests.js');
const { recalledTagIndex, studentTag } = await import('../../js/lib/tag-stats.js');

const base = (code, extra = {}) => ({ code, title: 'Bundled', questions: [{ id: 'q1', type: 'truefalse', text: 'x', correctAnswer: true, tags: ['tg_aaaaaa', 'tg_bbbbbb'] }], ...extra });
const serve = (raw) => async () => ({ ok: true, json: async () => raw });

test('bundledTagIndex reads tagIndex and tagDefs and ignores junk', () => {
  assert.deepEqual(bundledTagIndex({ tagIndex: { tg_aaaaaa: { name: ' Moles ', color: 'blue' }, bad: { name: '' }, x: null } }), { tg_aaaaaa: { name: 'Moles', color: 'blue' } });
  assert.deepEqual(bundledTagIndex({ tagDefs: [{ id: 'tg_bbbbbb', name: 'Bonding' }, { id: 5, name: 'no' }, null] }), { tg_bbbbbb: { name: 'Bonding', color: 'gray' } });
  assert.deepEqual(bundledTagIndex({ tagIndex: [1, 2] }), {});
  assert.deepEqual(bundledTagIndex(null), {});
});

test('loading a bundled test names its tags for students', async () => {
  const raw = base('BTAG1', { tagIndex: { tg_aaaaaa: { name: 'Moles', color: 'blue' } }, tagDefs: [{ id: 'tg_bbbbbb', name: 'Bonding', color: 'teal' }] });
  const { source } = await loadTest('BTAG1', { fetchImpl: serve(raw) });
  assert.equal(source, 'bundled');
  const idx = recalledTagIndex('BTAG1');
  assert.equal(studentTag('tg_aaaaaa', idx).name, 'Moles');
  assert.equal(studentTag('tg_bbbbbb', idx).name, 'Bonding');
  assert.equal(studentTag('tg_bbbbbb', idx).color, 'teal');
});

test('a bundled test with no tag data still shows "Unknown tag", never the id', async () => {
  await loadTest('BTAG2', { fetchImpl: serve(base('BTAG2')) });
  assert.equal(studentTag('tg_aaaaaa', recalledTagIndex('BTAG2')).name, 'Unknown tag');
});
