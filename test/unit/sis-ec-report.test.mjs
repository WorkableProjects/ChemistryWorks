// The Extra credit report's Minimum (9.2): EC under it counts as 0 in the report, with a note; the steps it offers follow Setup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSisGas, CLASS_IDS } from './helpers/sis-seed.mjs';
import { EC_DEFAULTS } from '../../js/lib/sis/ec.js';
import { buildExtra, ecRows, ecMinOptions, extraTable, extraHtml } from '../../js/views/sis/report/extra.js';

const ON = { ...JSON.parse(JSON.stringify(EC_DEFAULTS)), enabled: true };
const record = () => { const g = makeSisGas(); g.staff({ action: 'sisSaveEc', ec: ON }); return g.staff({ action: 'sisGetClass', classId: CLASS_IDS[0] }); };

test('Minimum choices: 0 up to the cap in the Setup steps', () => {
  assert.deepEqual(ecMinOptions(ON), [0, 1, 2], 'whole points by default');
  assert.deepEqual(ecMinOptions({ ...ON, step: 0.5 }), [0, 0.5, 1, 1.5, 2]);
  assert.deepEqual(ecMinOptions({ ...ON, step: 0.25, max: 1 }), [0, 0.25, 0.5, 0.75, 1]);
  assert.deepEqual(ecMinOptions({ ...ON, step: 0 }), [0, 0.5, 1, 1.5, 2], 'no rounding: offered in 0.5s');
});

test('every EC is a multiple of 0.5', () => {
  for (const r of ecRows(record())) if (r.ec !== null) assert.equal(r.ec * 2, Math.round(r.ec * 2), `${r.email}: ${r.ec}`);
});

test('with Minimum 1, EC under 1 counts as 0 and says so; at or above it is unchanged', () => {
  const rec = record();
  const all = ecRows(rec), min1 = ecRows(rec, { min: 1 });
  let below = 0;
  all.forEach((r, i) => {
    const m = min1[i];
    if (r.ec !== null && r.ec < 1) { below++; assert.equal(m.ec, 0); assert.equal(m.ecText, '0.00%'); assert.match(m.note, /Below the 1\.00% minimum/); assert.equal(m.below, true);
      assert.equal(m.finalPercent, m.coursePercent, 'nothing added to the course grade'); }
    else { assert.equal(m.ec, r.ec); assert.equal(m.below, false); }
  });
  assert.ok(below > 0, 'the fixture has students under 1');
  const report = buildExtra('ec', [rec], { ecMode: 'final', ecMin: 1 });
  assert.equal(report.sections[0].below, below);
  assert.match(extraHtml({ ...report, printedText: '' }), new RegExp(`Minimum 1\\.00%: ${below} students? under it`));
  const csv = extraTable(report);
  assert.ok(csv.slice(1).some((row) => /Below the 1\.00% minimum/.test(row.at(-1))));
});
