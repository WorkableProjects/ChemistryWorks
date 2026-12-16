// Puts ?v=<SITE_VERSION> on every local stylesheet and script URL in index.html, so a release is never served from a
// stale browser cache. Run it after bumping js/version.js; a unit test fails while index.html is out of step.
//   node scripts/stamp-version.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_VERSION } from '../js/version.js';

const INDEX = fileURLToPath(new URL('../index.html', import.meta.url));

/** Local css/js URLs in href and src attributes (not http(s) ones). */
const LOCAL_URL = /((?:href|src)=")((?!https?:|\/\/)[^"?#]+\.(?:css|js))(\?v=[^"]*)?(")/g;

/** index.html with every local css/js URL carrying ?v=<version>. */
export function stampHtml(html, version = SITE_VERSION) {
  return html.replace(LOCAL_URL, (_m, pre, url, _old, post) => `${pre}${url}?v=${version}${post}`);
}

/** The local css/js URLs in an html string, as [url, version|null]. */
export function localUrls(html) {
  return [...html.matchAll(LOCAL_URL)].map((m) => [m[2], m[3] ? m[3].slice(3) : null]);
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const STATIC_IMPORT = /(?:^|[;\n])\s*(?:import|export)\s[^'"`;]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|(?:^|[;\n])\s*import\s*['"](\.{1,2}\/[^'"]+)['"]/g;

/**
 * Speed: every module the entry (js/app.js) reaches through static imports, in load order, as repo-relative paths.
 * Without these hints the browser finds them one layer of imports at a time (one network round trip per layer).
 */
export function staticGraph(entry = 'js/app.js') {
  const seen = new Set();
  const walk = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    const src = readFileSync(join(ROOT, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of src.matchAll(STATIC_IMPORT)) {
      const spec = m[1] || m[2];
      const next = relative(ROOT, join(ROOT, dirname(rel), spec.split('?')[0])).split('\\').join('/');
      if (existsSync(join(ROOT, next))) walk(next);
    }
  };
  walk(entry);
  seen.delete(entry);
  return [...seen];
}

const PRELOAD_START = '  <!-- modulepreload:start (scripts/stamp-version.mjs) -->\n';
const PRELOAD_END = '  <!-- modulepreload:end -->\n';
/** index.html with the modulepreload block (between its markers, or right before the app.js script tag) up to date. */
export function preloadHtml(html, files = staticGraph()) {
  const block = PRELOAD_START + files.map((f) => `  <link rel="modulepreload" href="${f}" />\n`).join('') + PRELOAD_END;
  if (html.includes(PRELOAD_START)) return html.replace(new RegExp(`${PRELOAD_START}[\\s\\S]*?${PRELOAD_END}`), block);
  return html.replace(/(  <script type="module" src="js\/app\.js)/, `${block}$1`);
}

/** Scheduler/index.html: the same app shell served at /Scheduler/, with <base href="../">, its own title and favicon. */
export function schedulerHtml(html) {
  return html
    .replace('<head>\n', '<head>\n  <!-- Generated from index.html by scripts/stamp-version.mjs; do not edit. Chem Scheduler direct link (/Scheduler/). -->\n  <base href="../" />\n')
    .replace('<title>ChemistryWorks</title>', '<title>Chem Scheduler</title>')
    .replace(/<link rel="icon"[^>]*>/, '<link rel="icon" type="image/svg+xml" href="assets/brand/cs/cs-favicon.svg" />')
    .replace(/<link rel="apple-touch-icon"[^>]*>/, '<link rel="apple-touch-icon" href="assets/brand/cs/cs-app-icon-180.png" />')
    .replace('Loading ChemistryWorks…', 'Loading Chem Scheduler…');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = preloadHtml(stampHtml(await readFile(INDEX, 'utf8')));
  await writeFile(INDEX, html);
  await writeFile(fileURLToPath(new URL('../Scheduler/index.html', import.meta.url)), schedulerHtml(html));
  console.log(`index.html and Scheduler/index.html stamped with ?v=${SITE_VERSION} and ${staticGraph().length} module preloads`);
}
