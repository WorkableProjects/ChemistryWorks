// CI helpers: shard balancing and the flaky/failed classification + job summary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignShards, listE2eFiles } from '../../scripts/ci-shard.mjs';
import { classify, renderSummary, exitCodeFor } from '../../scripts/ci-e2e.mjs';

test('assignShards: every file exactly once, balanced by duration, unknown files get the median', () => {
  const files = ['a.test.mjs', 'b.test.mjs', 'c.test.mjs', 'd.test.mjs', 'new.test.mjs'];
  const durations = { 'a.test.mjs': 60, 'b.test.mjs': 30, 'c.test.mjs': 30, 'd.test.mjs': 20 };
  const shards = assignShards(files, durations, 2);
  assert.deepEqual(shards.flat().sort(), [...files].sort());
  // 60 + 30 (unknown file = median) against 30 + 30 + 20: loads 90 and 80
  assert.deepEqual(shards, [['a.test.mjs', 'new.test.mjs'], ['b.test.mjs', 'c.test.mjs', 'd.test.mjs']]);
  assert.deepEqual(assignShards(files, durations, 2), shards, 'deterministic');
  assert.deepEqual(assignShards(files, {}, 3).flat().sort(), [...files].sort(), 'works with no table');
});

test('durations.json covers the real e2e files, and the shards cover them exactly once', () => {
  const durations = JSON.parse(readFileSync(new URL('../e2e/durations.json', import.meta.url), 'utf8'));
  const files = listE2eFiles();
  assert.ok(files.includes('smoke.test.mjs'));
  for (const f of Object.keys(durations)) assert.ok(files.includes(f), `durations.json lists a missing file: ${f}`);
  const shards = assignShards(files, durations, 4);
  assert.deepEqual(shards.flat().sort(), files);
});

test('classify: passed, flaky (failed then passed) and failed', () => {
  const first = [
    { file: 'a.test.mjs', ok: true, seconds: 10 },
    { file: 'b.test.mjs', ok: false, seconds: 5 },
    { file: 'c.test.mjs', ok: false, seconds: 7 },
  ];
  const retry = [{ file: 'b.test.mjs', ok: true, seconds: 4 }, { file: 'c.test.mjs', ok: false, seconds: 6 }];
  const rows = classify(first, retry);
  assert.deepEqual(rows.map((r) => [r.file, r.status, r.attempts]), [
    ['a.test.mjs', 'passed', 1], ['b.test.mjs', 'flaky', 2], ['c.test.mjs', 'failed', 2],
  ]);
  assert.equal(rows[1].seconds, 9);
  assert.equal(exitCodeFor(rows), 1);
  assert.equal(exitCodeFor(classify(first.slice(0, 2), retry.slice(0, 1))), 0, 'flaky passes do not fail the job');
  assert.equal(classify([{ file: 'x', ok: false, seconds: 1 }])[0].status, 'failed', 'no retry result means failed');
});

test('renderSummary: lists flaky and failed loudly, with a per-file table', () => {
  const md = renderSummary(classify(
    [{ file: 'a.test.mjs', ok: true, seconds: 3 }, { file: 'b.test.mjs', ok: false, seconds: 5 }],
    [{ file: 'b.test.mjs', ok: true, seconds: 4 }],
  ), { title: 'Shard 1/4' });
  assert.match(md, /^### Shard 1\/4/);
  assert.match(md, /2 files: 1 passed, 1 flaky, 0 failed\. Total 12\.0 s\./);
  assert.match(md, /\*\*Flaky .*`b\.test\.mjs`/);
  assert.match(md, /\| b\.test\.mjs \| 9\.0 \| \*\*flaky\*\* \|/);
  assert.match(md, /\| a\.test\.mjs \| 3\.0 \| passed \|/);
  assert.ok(!md.includes('**Failed:**'));
});
