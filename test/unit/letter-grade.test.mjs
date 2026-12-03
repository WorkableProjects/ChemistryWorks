import { test } from 'node:test';
import assert from 'node:assert/strict';
import { letterGrade, gradeClass } from '../../js/views/admin/stats.js';

test('letter grades follow the teacher grading scale', () => {
  const cases = [[105, 'A+'], [100, 'A+'], [99.99, 'A'], [93, 'A'], [92.99, 'A-'], [90, 'A-'], [89.99, 'B+'], [87, 'B+'], [86.99, 'B'], [83, 'B'],
    [82.99, 'B-'], [80, 'B-'], [79.99, 'C+'], [77, 'C+'], [76.99, 'C'], [73, 'C'], [72.99, 'C-'], [70, 'C-'], [69.99, 'D+'], [67, 'D+'],
    [66.99, 'D'], [63, 'D'], [62.99, 'D-'], [60, 'D-'], [59.99, 'F'], [0, 'F']];
  for (const [pct, want] of cases) assert.equal(letterGrade(pct), want, String(pct));
  assert.equal(letterGrade(null), null);
  assert.equal(letterGrade(''), null);
});

test('grade classes', () => {
  assert.equal(gradeClass('A+'), 'a-plus');
  assert.equal(gradeClass('B'), 'b');
  assert.equal(gradeClass('C-'), 'c-minus');
  assert.equal(gradeClass('F'), 'f');
});
