// Classify changed paths so CI can skip browser-only work for documentation changes.
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function isDocsOnly(paths) {
  return paths.length > 0 && paths.every((p) => p.startsWith('docs/') || p.endsWith('.md'));
}

function changedFiles() {
  const event = process.env.GITHUB_EVENT_NAME;
  let r;
  if (event === 'pull_request') {
    const base = process.env.PR_BASE_SHA;
    const head = process.env.PR_HEAD_SHA;
    r = base && head
      ? spawnSync('git', ['diff', '--name-only', `${base}...${head}`], { encoding: 'utf8' })
      : spawnSync('git', ['diff', '--name-only', 'HEAD^', 'HEAD'], { encoding: 'utf8' });
  } else {
    const before = process.env.BEFORE_SHA;
    r = before && !/^0+$/.test(before)
      ? spawnSync('git', ['diff', '--name-only', before, process.env.GITHUB_SHA || 'HEAD'], { encoding: 'utf8' })
      : spawnSync('git', ['diff', '--name-only', 'HEAD^', 'HEAD'], { encoding: 'utf8' });
  }
  if (r.status !== 0) throw new Error(r.stderr || 'Unable to list changed files');
  return r.stdout.split('\n').map((p) => p.trim()).filter(Boolean);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const paths = changedFiles();
  const output = isDocsOnly(paths) ? 'true' : 'false';
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `docs_only=${output}\n`);
  console.log(paths.length ? paths.join('\n') : '(no changed files)');
  console.log(`docs_only=${output}`);
}
