// Zero-dependency static server for local development and E2E tests.
//   node scripts/serve.mjs [port]      (default 3000; PORT env also honored; 0 = random)
// /test and / serve index.html.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8',
};

export function createServer(root = REPO_ROOT) {
  const ROOT = resolve(root);
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let path = decodeURIComponent(url.pathname);
    if (path === '/' || path === '/test') path = '/index.html';
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    try {
      let target = file;
      const st = await stat(file).catch(() => null);
      // Like GitHub Pages: a folder without a trailing slash redirects, a folder with one serves its index.html.
      if (st && st.isDirectory()) {
        if (!url.pathname.endsWith('/')) { res.writeHead(301, { Location: url.pathname + '/' + url.search }); return res.end(); }
        target = join(file, 'index.html');
      }
      if (!(await stat(target)).isFile()) throw new Error('not a file');
      const body = await readFile(target);
      const file2 = target;
      res.writeHead(200, { 'Content-Type': TYPES[extname(file2)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(body);
    } catch {
      // Pages without a file get 404.html (GitHub Pages does the same), so its redirects can be tested locally.
      if (!extname(path)) {
        try { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(await readFile(join(ROOT, '404.html'))); } catch { /* fall through */ }
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    }
  });
}

export function listen(port = 0, root = REPO_ROOT) {
  return new Promise((resolveListen) => {
    const server = createServer(root);
    server.listen(port, '127.0.0.1', () => resolveListen({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? process.env.PORT ?? 3000);
  const root = process.argv[3] ? resolve(process.argv[3]) : REPO_ROOT;
  listen(port, root).then(({ url }) => console.log(`ChemistryWorks running at ${url}`));
}
