// Run one CI shard of the e2e suite, file by file, with one retry of failed files and a job summary.
// Usage: node scripts/ci-e2e.mjs [<n>/<total>] [file ...]
//   no files: the files of shard n of total from scripts/ci-shard.mjs (default 1/1 = all files)
// Exit code 1 if any file still fails after its retry. A file that failed and then passed is "flaky": it does not fail
// the job, but it is listed loudly in the log and in $GITHUB_STEP_SUMMARY.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assignShards, listE2eFiles, loadDurations } from './ci-shard.mjs';

/**
 * Combine the first run and the retry of each file.
 * first: [{ file, ok, seconds }]   retry: [{ file, ok, seconds }] (only files that failed first)
 * Returns rows { file, status: 'passed' | 'flaky' | 'failed', seconds, attempts }.
 */
export function classify(first, retry = []) {
  const retried = new Map(retry.map((r) => [r.file, r]));
  return first.map((r) => {
    if (r.ok) return { file: r.file, status: 'passed', seconds: r.seconds, attempts: 1 };
    const again = retried.get(r.file);
    if (!again) return { file: r.file, status: 'failed', seconds: r.seconds, attempts: 1 };
    return {
      file: r.file,
      status: again.ok ? 'flaky' : 'failed',
      seconds: Math.round((r.seconds + again.seconds) * 10) / 10,
      attempts: 2,
    };
  });
}

/** Markdown for the job summary: headline, loud flaky/failed lists, then a per-file table (slowest first). */
export function renderSummary(rows, { title = 'End-to-end tests' } = {}) {
  const count = (s) => rows.filter((r) => r.status === s).length;
  const failed = rows.filter((r) => r.status === 'failed');
  const flaky = rows.filter((r) => r.status === 'flaky');
  const total = rows.reduce((n, r) => n + r.seconds, 0);
  const out = [`### ${title}`, ''];
  out.push(`${rows.length} files: ${count('passed')} passed, ${flaky.length} flaky, ${failed.length} failed. Total ${total.toFixed(1)} s.`, '');
  if (failed.length) out.push(`**Failed:** ${failed.map((r) => `\`${r.file}\``).join(', ')}`, '');
  if (flaky.length) {
    out.push(`**Flaky (failed, then passed on retry):** ${flaky.map((r) => `\`${r.file}\``).join(', ')}. These need fixing.`, '');
  }
  out.push('| File | Seconds | Result |', '|---|---:|---|');
  for (const r of [...rows].sort((a, b) => b.seconds - a.seconds || a.file.localeCompare(b.file))) {
    const label = r.status === 'passed' ? 'passed' : r.status === 'flaky' ? '**flaky**' : '**failed**';
    out.push(`| ${r.file} | ${r.seconds.toFixed(1)} | ${label} |`);
  }
  return out.join('\n') + '\n';
}

/** Process exit code for a classified run: only real failures fail the job. */
export const exitCodeFor = (rows) => (rows.some((r) => r.status === 'failed') ? 1 : 0);

function runFile(file, quiet) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const chunks = [];
    const p = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=spec', `test/e2e/${file}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', (d) => chunks.push(d));
    p.on('close', (code) => {
      const seconds = Math.round((Date.now() - t0) / 100) / 10;
      const ok = code === 0;
      // One block per file, printed when it finishes so parallel files do not interleave.
      console.log(`::group::${ok ? 'PASS' : 'FAIL'} ${file} (${seconds.toFixed(1)} s)`);
      if (!ok || !quiet) process.stdout.write(Buffer.concat(chunks));
      console.log('::endgroup::');
      if (!ok) console.log(`::error::${file} failed`);
      resolve({ file, ok, seconds });
    });
  });
}

async function runAll(files, concurrency) {
  const results = [];
  const queue = [...files];
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length) results.push(await runFile(queue.shift(), true));
  }));
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  const shardArg = args.find((a) => /^\d+\/\d+$/.test(a));
  const explicit = args.filter((a) => a !== shardArg);
  const [n, total] = (shardArg || '1/1').split('/').map(Number);
  const files = explicit.length ? explicit.map((f) => f.replace(/^.*\//, '')) : assignShards(listE2eFiles(), loadDurations(), total)[n - 1];
  const concurrency = Number(process.env.CI_E2E_JOBS || 2);
  console.log(`Shard ${n}/${total}: ${files.length} files, ${concurrency} at a time`);

  const first = await runAll(files, concurrency);
  const failedFiles = first.filter((r) => !r.ok).map((r) => r.file);
  let retry = [];
  if (failedFiles.length) {
    console.log(`::warning::Re-running ${failedFiles.length} failed file(s) once: ${failedFiles.join(', ')}`);
    retry = await runAll(failedFiles, 1);
  }
  const rows = classify(first, retry);
  const summary = renderSummary(rows, { title: `End-to-end tests, shard ${n}/${total}` });
  console.log('\n' + summary);
  for (const r of rows.filter((x) => x.status === 'flaky')) console.log(`::warning::FLAKY: ${r.file} failed, then passed on retry`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
  process.exit(exitCodeFor(rows));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
