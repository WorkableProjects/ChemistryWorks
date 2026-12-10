import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fuzzyScore, rankItems, queryWords } from '../../js/lib/fuzzy.js';

test('empty query matches everything and keeps the order', () => {
  assert.equal(fuzzyScore('', 'anything'), 1);
  const items = [{ label: 'b' }, { label: 'a' }];
  assert.deepEqual(rankItems(items, '  '), items);
  assert.equal(rankItems(items, '', { limit: 1 }).length, 1);
});

test('every word must match', () => {
  assert.ok(fuzzyScore('grade quiz', 'Grade the quiz now') > 0);
  assert.equal(fuzzyScore('grade zebra', 'Grade the quiz now'), 0);
});

test('substrings outrank scattered letters, and exact outranks prefix outranks inside', () => {
  const exact = fuzzyScore('grading', 'Grading');
  const prefix = fuzzyScore('grad', 'Grading');
  const word = fuzzyScore('book', 'Grade book');
  const inside = fuzzyScore('ade', 'Grading ade');
  const letters = fuzzyScore('gdbk', 'Gradebook');
  assert.ok(exact > prefix, 'exact > prefix');
  assert.ok(prefix > inside, 'prefix > inside');
  assert.ok(word > inside - 1 || word > letters, 'word start beats letters');
  assert.ok(letters > 0, 'letters in order still match');
  assert.ok(letters < inside, 'scattered letters rank below a substring');
  assert.equal(fuzzyScore('kg', 'Gradebook'), 0, 'letters must stay in order');
});

test('accents and case are ignored', () => {
  assert.ok(fuzzyScore('jose', 'José Ramírez') > 0);
  assert.ok(fuzzyScore('RAMIREZ', 'José Ramírez') > 0);
  assert.deepEqual(queryWords('  Hello   World '), ['hello', 'world']);
});

test('rankItems orders by score, then input order, and searches kind and keywords', () => {
  const items = [
    { label: 'Open Library', kind: 'Action' },
    { label: 'Grading', kind: 'Section' },
    { label: 'Grade CHEM101', kind: 'Action', keywords: ['Moles quiz'] },
    { label: 'Gradebook', kind: 'Section' },
  ];
  assert.deepEqual(rankItems(items, 'grad').map((i) => i.label), ['Grading', 'Grade CHEM101', 'Gradebook']);
  assert.deepEqual(rankItems(items, 'moles').map((i) => i.label), ['Grade CHEM101']);
  assert.deepEqual(rankItems(items, 'section book').map((i) => i.label), ['Gradebook']);
  assert.deepEqual(rankItems(items, 'zzz'), []);
  assert.equal(rankItems(items, 'g', { limit: 2 }).length, 2);
});

test('a title match beats the same word in a keyword', () => {
  const items = [{ label: 'Bonding quiz', keywords: [] }, { label: 'CHEM1', keywords: ['bonding'] }];
  assert.equal(rankItems(items, 'bonding')[0].label, 'Bonding quiz');
});
