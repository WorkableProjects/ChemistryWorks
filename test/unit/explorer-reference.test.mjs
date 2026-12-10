import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTest, validateTest, blankQuestion } from '../../js/lib/schema.js';
import { REFERENCE_TYPES, REFERENCE_LABELS, referenceTitle } from '../../js/lib/sections.js';

const base = (references) => normalizeTest({ code: 'T1', title: 'T', questions: [{ ...blankQuestion('mcq', 'q1') }], references });
const errs = (references) => validateTest(base(references)).errors;

test('explorer is a reference type with a label', () => {
  assert.ok(REFERENCE_TYPES.includes('explorer'));
  assert.equal(REFERENCE_LABELS.explorer, 'Molecule explorer');
  assert.equal(referenceTitle({ type: 'explorer', title: '' }), 'Molecule explorer');
  assert.equal(referenceTitle({ type: 'explorer', title: 'Explore ammonia' }), 'Explore ammonia');
});

test('explorer reference normalizes molecule, element and prompts', () => {
  const t = base([{ id: 'e1', type: 'explorer', molecule: ' NH3 ', element: ' Fe ', prompts: [' How many lone pairs? ', '', 5] }]);
  assert.equal(t.references[0].molecule, 'NH3');
  assert.equal(t.references[0].element, 'Fe');
  assert.deepEqual(t.references[0].prompts, ['How many lone pairs?', '5']);
  const bare = base([{ id: 'e1', type: 'explorer' }]);
  assert.deepEqual(bare.references[0].prompts, []);
  assert.equal(bare.references[0].molecule, '');
});

test('explorer reference validation', () => {
  assert.deepEqual(errs([{ id: 'e1', type: 'explorer' }]), []);
  assert.deepEqual(errs([{ id: 'e1', type: 'explorer', molecule: 'AX2E2', element: 'iron', prompts: ['Why?'] }]), []);
  assert.deepEqual(errs([{ id: 'e1', type: 'explorer', molecule: 'h2o' }]), []);
  assert.ok(errs([{ id: 'e1', type: 'explorer', molecule: 'C60' }]).some((e) => /molecule "C60" is not one the explorer can show/.test(e)));
  assert.ok(errs([{ id: 'e1', type: 'explorer', element: 'Zz' }]).some((e) => /element "Zz" is not in the periodic table/.test(e)));
  // More than one explorer is allowed (for example one per topic); only the periodic table is limited to one.
  assert.deepEqual(errs([{ id: 'e1', type: 'explorer' }, { id: 'e2', type: 'explorer', molecule: 'CH4' }]), []);
});
