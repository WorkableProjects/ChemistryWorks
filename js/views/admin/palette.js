// Teacher command palette: Ctrl/Cmd K searches tests, questions, classes, students, assignments, settings and every
// sidebar section, and runs actions (Grade <code>, New test, Open <student>'s results, Release grades for <code>).
// The data comes from the cached store resources; anything not cached is fetched once, when the palette opens.
// The list is built by js/lib/palette-index.js, matched by js/lib/fuzzy.js, drawn by js/views/widgets/command-palette.js.

import { openCommandPalette } from '../widgets/command-palette.js';
import { toast } from '../../ui.js';
import { CONFIG } from '../../config.js';
import { resource } from '../../lib/store.js';
import { adminCall, listTestsSummary, releaseAll } from '../../lib/api.js';
import { adminKey, hasAdminAuth } from '../../lib/admin-session.js';
import { loadCatalog } from '../../lib/tests.js';
import { buildAdminIndex } from '../../lib/palette-index.js';
import { MOD_LABEL } from '../../lib/shortcuts.js';
import { setLibraryQuery } from './library.js';
import { setGradingFocus } from './grading.js';
import { assignmentsRes } from './hub/data.js';
import { resultsResource } from './data.js';
import { openStudentOverview } from './student.js';

export const PALETTE_KEY = 'palette:admin';

/** Run `fn` once `selector` exists (a section draws a moment after it is selected). Gives up after about a second. */
function whenThere(selector, fn, tries = 60) {
  const el = document.querySelector(selector);
  if (el) { fn(el); return; }
  if (tries > 0) requestAnimationFrame(() => whenThere(selector, fn, tries - 1));
}

const gasUrl = () => CONFIG.GAS_WEB_APP_URL;

// Same fetchers as the sections use, so whichever opens first fills the shared cache.
const classesRes = () => resource('classes', { fetch: async () => {
  const r = await adminCall('listClasses', {}, { gasUrl: gasUrl() });
  if (!r.ok) throw new Error(r.error || 'Request failed');
  return r.data.classes || [];
} });
const testsRes = () => resource('tests', { fetch: async () => {
  const r = await listTestsSummary({ gasUrl: gasUrl(), adminKey: adminKey() });
  if (!r.ok) throw new Error(r.error || 'unknown error');
  return Array.isArray(r.data.tests) ? r.data.tests : [];
} });
const bankRes = () => resource('bank', { fetch: async () => {
  const r = await adminCall('listBank', {}, { gasUrl: gasUrl() });
  if (!r.ok) throw new Error(r.error || 'Request failed');
  return (r.data.items || []).filter((i) => i.question);
} });
const catalogRes = () => resource('catalog', { ttl: 600000, fetch: async () => (await loadCatalog()) || [] });

/** What is cached right now: { catalog, published, bank, classes, assignments, rows }. */
export function cachedData() {
  const peek = (r) => { try { return r.peek(); } catch { return undefined; } };
  const results = peek(resultsResource());
  return {
    catalog: peek(catalogRes()) || [], published: peek(testsRes()) || [], bank: peek(bankRes()) || [],
    classes: peek(classesRes()) || [], assignments: peek(assignmentsRes()) || [], rows: (results && results.rows) || [],
  };
}

/** Fetch what is missing, once (cached resources answer at once). Calls `onData()` after each piece arrives. */
async function fillCache(onData) {
  const server = !!(gasUrl() && hasAdminAuth());
  const jobs = [catalogRes(), ...(server ? [testsRes(), bankRes(), classesRes(), assignmentsRes(), resultsResource()] : [])];
  await Promise.allSettled(jobs.map((r) => (r.peek() !== undefined ? Promise.resolve() : r.get().then(onData, () => {}))));
}

/**
 * Mount the palette. `api` is what the admin view offers:
 * { ctx, navItems, isAvailable, select(id, opts), startNew(), go... }. Returns { open, close, destroy }.
 */
export function mountPalette({ ctx, navItems, isAvailable, select, startNew }) {
  let handle = null;
  let data = cachedData();

  const run = (t) => {
    switch (t.type) {
      case 'section': return () => select(t.id);
      case 'test': return () => { setLibraryQuery(t.code); select('library', { force: true }); };
      case 'newTest': return () => startNew();
      case 'grade': return () => { setGradingFocus({ code: t.code, openFirst: true }); select('grading', { force: true }); };
      case 'assignment': return () => { setGradingFocus({ code: t.code || 'all', openFirst: false }); select('grading', { force: true }); };
      case 'student': return () => openStudentOverview(ctx, t.email, { name: t.name, go: select });
      case 'class': return () => select('classes', { force: true });
      case 'bank': return () => {
        select('bank', { force: true });
        if (t.query) whenThere('[data-testid="bank-search"]', (el) => { el.value = t.query; el.dispatchEvent(new Event('input', { bubbles: true })); });
      };
      case 'settings': return () => { select('settings', { force: true }); whenThere(`[data-testid="${t.testid}"]`, (el) => el.scrollIntoView?.({ block: 'center' })); };
      case 'release': return async () => {
        const res = await releaseAll({ gasUrl: gasUrl(), adminKey: adminKey(), testCode: t.code });
        if (!res.ok) { toast(`Could not release: ${res.error}`, { type: 'error', timeout: 5000 }); return; }
        toast(`Released ${res.released} submission${res.released === 1 ? '' : 's'} for ${t.code}`, { type: 'success' });
      };
      default: return () => {};
    }
  };

  // Release needs the backend; without it the action would only fail, so it is not offered.
  const items = () => buildAdminIndex(data, { navItems, isAvailable })
    .filter((i) => i.target.type !== 'release' || (gasUrl() && hasAdminAuth()))
    .map((i) => ({ ...i, run: run(i.target) }));

  async function open() {
    if (handle && handle.isOpen()) return;
    data = cachedData();
    handle = openCommandPalette({
      label: 'Search tests, students and sections', placeholder: 'Search tests, students, questions, sections and actions',
      hint: `${MOD_LABEL}+K to open and close`, storageKey: PALETTE_KEY, idPrefix: 'cmdk',
      getItems: items, onClose: () => { if (handle === mine) handle = null; },
    });
    if (!handle) return;
    const mine = handle;
    await fillCache(() => { data = cachedData(); mine.refresh(); });
    data = cachedData();
    mine.refresh();
  }
  function close() { handle?.close(); }

  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); if (handle && handle.isOpen()) close(); else open(); }
  };
  document.addEventListener('keydown', onKey);
  return { open, close, destroy: () => { document.removeEventListener('keydown', onKey); close(); } };
}
