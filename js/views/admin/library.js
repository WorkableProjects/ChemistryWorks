// Admin "Library" tab: bundled tests, local drafts, and tests published to the Google Sheet.
import { h, mount, icon, toast, openModal } from '../../ui.js';
import { CONFIG } from '../../config.js';
import { load, save } from '../../lib/storage.js';
import { adminKey, hasAdminAuth } from '../../lib/admin-session.js';
import { duplicateTest, versionTest, suggestCopyCode, validateNewCode } from '../../lib/versions.js';
import { loadCatalog, loadTest, getDrafts, deleteDraft, saveDraft } from '../../lib/tests.js';
import { resource } from '../../lib/store.js';
import { normalizeTest } from '../../lib/schema.js';
import { deletePublishedTest, fetchPublishedTest, listTestsSummary, adminCall, publishTest } from '../../lib/api.js';
import { pickerGroups, sheetTagsResource, tagDefsFor } from '../../lib/tags.js';
import { ensureCss } from '../../lib/css-loader.js';
import { getTestMeta, saveTestMeta } from '../../lib/planner-api.js';
import { rangeKeys, retagTest, copyCode, passesMeta, folderList, folderOf, isArchived } from '../../lib/library-bulk.js';
import { openAssignDialog } from './hub/assign.js';
import { skeleton, emptyState, copyText, fmtDate, round2, iconButton } from './common.js';

const points = (t) => round2((t.questions || []).reduce((s, q) => s + (Number(q.points) || 0), 0));

export function testLink(code) {
  return new URL(`?code=${encodeURIComponent(code)}`, location.href.split('#')[0].split('?')[0].replace(/[^/]*$/, '')).href;
}

// Library view state (card grid / table, search, filters); the view mode is remembered per device.
const L = { query: '', filters: new Set(), tag: '', folder: '', showArchived: false, selected: new Set(), anchor: '' };
const selKey = (item) => `${item.source}:${item.code}`;
export function setLibraryQuery(q) { L.query = String(q || ''); L.filters = new Set(); L.tag = ''; L.folder = ''; L.showArchived = !!String(q || '').trim(); }
export const LIBRARY_FILTERS = ['published', 'submissions', 'grading'];

/** Pure: does a library item pass the search text and the active filters? counts = { CODE: n }, grading = Set of codes, tagsByCode = Map CODE -> Set of tag ids (used with `tag`). */
export function matchesLibraryFilter(item, { query = '', filters = [], counts = null, grading = null, tag = '', tagsByCode = null } = {}) {
  const q = String(query || '').trim().toLowerCase();
  if (q && !`${item.code} ${item.title || ''}`.toLowerCase().includes(q)) return false;
  const f = new Set(filters);
  const code = String(item.code || '').toUpperCase();
  if (f.has('published') && item.source !== 'published') return false;
  if (f.has('submissions') && !(counts && Number(counts[code]) > 0)) return false;
  if (f.has('grading') && !(grading && grading.has(code))) return false;
  if (tag && !(tagsByCode && tagsByCode.get(code) && tagsByCode.get(code).has(tag))) return false;
  return true;
}

export function renderLibrary(root, ctx, { openInBuilder, goSettings, goGrading }) {
  let needGrading = null; // Set of upper-case codes with submissions waiting to be graded (filter), null = unknown
  let alive = true;
  const unsubs = [];
  const knownCodes = new Set(); // every code in the library (bundled, drafts, published): new codes must not clash
  let counts = null; // { CODE: n } once loaded with the admin key; null = unavailable (no counts shown)
  const tagsByCode = new Map(); // CODE -> Set of tag ids, filled when a tag filter is on
  const tagsRes = sheetTagsResource(CONFIG.GAS_WEB_APP_URL);
  ensureCss('planner');
  let meta = {}; // CODE -> { folder, archived } (TestMeta: folders and archive flags)
  let currentItems = []; // every item of the last paint (bulk actions work on these)
  let shownOrder = []; // selection keys in display order (shift-click ranges)
  const checks = new Map(); // selection key -> checkbox of the last paint
  let bulkHost = null; let selectAll = null;
  const body = h('div', { class: 'stack adm-library' }, skeleton(4));
  mount(root, body);

  const stat = (iconName, text) => h('span', { class: 'adm-stat' }, icon(iconName, { size: 14 }), text);

  const countStat = (code) => {
    const n = Number(counts[String(code).toUpperCase()]) || 0;
    return h('span', { class: 'adm-stat', dataset: { testid: `submission-count-${code}` } }, icon('sheet', { size: 14 }), `${n} submission${n === 1 ? '' : 's'}`);
  };

  function buildActions(item) {
    const { code, test, source } = item;
    const actions = h('div', { class: 'adm-item__actions' });
    const add = (iconName, label, onClick, testid, extra = {}) => actions.appendChild(iconButton(iconName, label, onClick, { testid, ...extra }));
    const can = !!test || !!item.lazy;
    // Store-backed items carry only summary fields: the full test loads when an action needs it.
    const withTest = (fn) => async () => {
      const t = await resolveTest(item);
      if (t) fn(t); else toast('Could not load this test', { type: 'error' });
    };
    add('list', 'Edit in builder', withTest((t) => openInBuilder(t, { duplicate: false })), `edit-${code}`, { disabled: !can });
    add('eye', 'Preview as a student', withTest((t) => ctx.navigate('runner', { test: t, source, preview: true })), `preview-${code}`, { disabled: !can });
    // Drafts live only in this browser, so students cannot open them by link.
    if (source !== 'draft') {
      actions.appendChild(h('button', { class: 'btn btn--ghost btn--sm adm-item__link', type: 'button', title: 'Students open this link, sign in with Google, and the test starts',
        dataset: { testid: `copy-link-${code}` }, on: { click: async () => {
          const ok = await copyText(testLink(code));
          toast(ok ? `Student link copied: ${testLink(code)}` : 'Could not copy link', { type: ok ? 'success' : 'error', timeout: 5000 });
        } } }, icon('copy', { size: 14 }), 'Copy student link'));
    }
    add('copy', 'Duplicate into builder', withTest((t) => openInBuilder({ ...t, code: `${code}_COPY`.slice(0, 32) }, { duplicate: true })), `duplicate-${code}`, { disabled: !can });
    add('layers', 'Duplicate with a new code', withTest(askDuplicate), `duplicate-new-${code}`, { disabled: !can });
    add('sort', 'Make version B (shuffled questions and options)', withTest(makeVersionB), `version-b-${code}`, { disabled: !can });
    add('download', 'Print test (student copy or answer key)', withTest(askPrint), `print-${code}`, { disabled: !can });
    if (source !== 'bundled') {
      add('trash', source === 'draft' ? 'Delete draft' : 'Delete published test', () => confirmDelete(code, source), `delete-${code}`, { className: 'icon-btn--danger' });
    }
    if (goGrading && counts && Number(counts[String(code).toUpperCase()]) > 0) add('pen', 'Grade submissions', () => goGrading(code), `grade-${code}`);
    return actions;
  }

  function itemEl(item) {
    const { code, title, test, source, note } = item;
    const actions = buildActions(item);
    return h('li', { class: ['adm-item', L.selected.has(selKey(item)) && 'is-selected', isArchived(meta, code) && 'is-archived'], dataset: { testid: `library-item-${code}`, source } },
      checkEl(item),
      h('span', { class: 'adm-item__code' }, code),
      h('div', { class: 'adm-item__main' },
        h('strong', { class: 'adm-item__title' }, title || '(untitled)'), metaPills(code),
        h('div', { class: 'adm-item__stats' },
          !test && item.questionCount != null ? [stat('list', `${item.questionCount} question${item.questionCount === 1 ? '' : 's'}`), stat('check', `${round2(item.points || 0)} pts`),
            item.timeLimitMinutes ? stat('clock', `${item.timeLimitMinutes} min`) : null] : null,
          test ? [stat('list', `${test.questions.length} question${test.questions.length === 1 ? '' : 's'}`), stat('check', `${points(test)} pts`),
            stat('clock', test.timeLimitMinutes ? `${test.timeLimitMinutes} min` : 'Untimed'),
            test.singleSubmission ? h('span', { class: 'adm-stat adm-stat--tag', dataset: { testid: `test-single-submission-${code}` } }, icon('lock', { size: 14 }), '1 attempt') : null] : null,
          counts ? countStat(code) : null,
          note ? h('span', { class: 'faint' }, note) : null)),
      actions);
  }

  function askDuplicate(test) {
    const input = h('input', { class: 'input', type: 'text', maxlength: '32', value: suggestCopyCode(test.code, knownCodes), 'aria-label': 'New test code', dataset: { testid: 'duplicate-code' } });
    const err = h('span', { class: 'field-error', role: 'alert', dataset: { testid: 'duplicate-error' } });
    openModal({
      title: `Duplicate ${test.code}`, testid: 'duplicate-modal',
      body: h('div', { class: 'stack' }, h('p', {}, 'The copy opens in the builder as a draft. Choose a code that is not used yet.'), h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'New code'), input), err),
      actions: [
        { label: 'Cancel', variant: 'ghost' },
        { label: 'Duplicate', variant: 'primary', testid: 'duplicate-confirm', onClick: (close) => {
          const msg = validateNewCode(input.value, knownCodes);
          if (msg) { err.textContent = msg; input.focus(); return; }
          close();
          openInBuilder(duplicateTest(test, input.value), { duplicate: true });
        } },
      ],
    });
    setTimeout(() => input.select(), 0);
  }

  function makeVersionB(test) {
    const copy = versionTest(test, { label: 'B', existingCodes: knownCodes });
    toast(`Version B created as ${copy.code}. Review it, then save or publish.`, { type: 'success' });
    openInBuilder(copy, { duplicate: true });
  }

  function askPrint(test) {
    const version = h('select', { class: 'select adm-select-sm', 'aria-label': 'Version', dataset: { testid: 'print-version' } }, h('option', { value: 'A' }, 'Version A (as written)'), h('option', { value: 'B' }, 'Version B (shuffled)'));
    const run = async (key, close) => {
      close();
      try {
        const { printTest } = await import('./print-test.js');
        await printTest({ test, key, version: version.value });
      } catch (e) { toast(`Could not print: ${e && e.message ? e.message : 'unavailable'}`, { type: 'error' }); }
    };
    openModal({
      title: `Print ${test.code}`, testid: 'print-modal',
      body: h('div', { class: 'stack' }, h('p', {}, 'Opens your browser print dialog. The student copy has no answers; the answer key shows them. Drawing and graph questions leave an answer box.'), h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Version'), version)),
      actions: [
        { label: 'Cancel', variant: 'ghost' },
        { label: 'Answer key', variant: 'ghost', testid: 'print-key', onClick: (close) => run(true, close) },
        { label: 'Student copy', variant: 'primary', testid: 'print-student', onClick: (close) => run(false, close) },
      ],
    });
  }

  function confirmDelete(code, source) {
    openModal({
      title: `Delete ${code}?`, testid: 'confirm-delete-test',
      body: source === 'draft' ? 'This draft will be removed from this device.' : 'This removes the published test from the Google Sheet. Students will no longer be able to open it with this code.',
      actions: [
        { label: 'Cancel', variant: 'ghost', autofocus: true },
        { label: 'Delete', variant: 'danger', testid: 'confirm-action', onClick: async (close) => {
          close();
          await storeDelete(code, source);
        } },
      ],
    });
  }

  const section = (title, hint, content, testid) => h('section', { class: 'card adm-section', dataset: { testid } },
    h('div', { class: 'adm-section__head' }, h('h3', { class: 'adm-h3' }, title), hint ? h('span', { class: 'faint' }, hint) : null), content);

  /* library on the data store (one summary list, no per-test fetches, patched in place) ---- */
  const gasUrlNow = () => CONFIG.GAS_WEB_APP_URL;
  const catalogRes = resource('catalog', { ttl: 600000, fetch: async () => (await loadCatalog()) || [] });
  const testsRes = resource('tests', { fetch: async (signal) => {
    const r = await listTestsSummary({ gasUrl: gasUrlNow(), adminKey: adminKey() });
    if (signal && signal.aborted) return null;
    if (!r.ok) throw new Error(r.error || 'unknown error');
    return Array.isArray(r.data.tests) ? r.data.tests : [];
  } });
  let storeErr = '';
  const pubAvailable = () => !!(gasUrlNow() && hasAdminAuth());

  async function resolveTest(item) {
    if (item.test) return item.test;
    try {
      if (item.source === 'bundled') item.test = (await loadTest(item.code, { config: {} })).test;
      else if (item.source === 'published') { const raw = await fetchPublishedTest(item.code, { gasUrl: gasUrlNow() }); item.test = raw ? normalizeTest(raw) : null; }
    } catch { item.test = null; }
    return item.test;
  }

  function paintStore() {
    if (!alive) return;
    const catalog = catalogRes.peek() || [];
    const summary = pubAvailable() ? testsRes.peek() : null;
    catalog.forEach((c) => knownCodes.add(String(c.code).toUpperCase()));
    const bundled = catalog.map((c) => ({ code: c.code, title: c.title, source: 'bundled', lazy: true, questionCount: c.questionCount, points: c.points, timeLimitMinutes: c.timeLimitMinutes, test: null, note: '' }));
    const drafts = Object.values(getDrafts()).map((d) => {
      let test = null;
      try { test = normalizeTest(d); } catch { /* shown without stats */ }
      return { code: d.code, title: d.title, test, updatedAt: d.updatedAt, source: 'draft', note: test ? '' : 'Needs repair' };
    }).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    drafts.forEach((d) => knownCodes.add(String(d.code).toUpperCase()));
    let pubItems = null;
    let publishedContent;
    counts = null; needGrading = null;
    if (pubAvailable()) {
      if (summary) {
        counts = {}; needGrading = new Set();
        summary.forEach((t) => {
          const k = String(t.code).toUpperCase();
          knownCodes.add(k);
          counts[k] = Number(t.submissionCount) || 0;
          if (t.needsGrading) needGrading.add(k);
        });
        pubItems = summary.map((t) => ({ code: t.code, title: t.title, source: 'published', lazy: true, questionCount: t.questionCount, points: t.points, test: null, note: t.updatedAt ? `Updated ${fmtDate(t.updatedAt)}` : '' }));
        publishedContent = emptyState('sheet', 'Nothing published yet', 'Use “Publish to Sheet” in the builder.');
      } else {
        publishedContent = storeErr
          ? h('div', { class: 'notice notice--error' }, icon('alert'), h('span', {}, `Could not load published tests: ${storeErr}. Check your admin key in Settings.`))
          : skeleton(2);
      }
    } else {
      publishedContent = h('div', { class: 'notice notice--info' }, icon('info'),
        h('span', {}, 'Publishing needs an Apps Script URL and your admin key. ',
          h('a', { href: '#settings', on: { click: (e) => { e.preventDefault(); goSettings(); } } }, 'Open Settings')));
    }
    drawV2({ bundled, drafts, pubItems, publishedContent });
  }

  // Folders and archive flags: cached like the other library data, so switching sections and back makes no request.
  const metaRes = resource('testMeta', { fetch: async () => {
    const r = await getTestMeta({ gasUrl: gasForMeta() });
    if (!r.ok) throw new Error(r.error || 'unknown_error');
    return r.data.meta;
  } });
  const setMeta = (m) => { meta = m; metaRes.patch(() => m); };
  async function loadMeta() {
    const m = await metaRes.get().catch(() => null);
    if (alive && m) { meta = m; paintStore(); }
  }

  async function refresh() {
    loadMeta();
    // Cached data paints at once; the skeleton shows only on the very first load.
    if (catalogRes.peek() === undefined) mount(body, skeleton(4));
    unsubs.push(testsRes.subscribe(paintStore), catalogRes.subscribe(paintStore));
    await catalogRes.get().catch(() => {});
    paintStore();
    if (pubAvailable()) {
      try { storeErr = ''; await testsRes.get(); } catch (e) { storeErr = e && e.message ? e.message : 'unknown error'; paintStore(); }
    }
  }

  async function storeDelete(code, source) {
    const key = String(code);
    const el = [...body.querySelectorAll('[data-source]')].find((n) => n.dataset.testid === `library-item-${key}` && n.dataset.source === source);
    if (el && !matchMedia('(prefers-reduced-motion: reduce)').matches) { el.classList.add('is-leaving'); await new Promise((r) => setTimeout(r, 180)); }
    if (source === 'draft') { // local only: no network request
      deleteDraft(code);
      toast(`Draft ${code} deleted`, { type: 'success' });
      paintStore();
      return;
    }
    const out = await testsRes.optimistic((list) => (list || []).filter((t) => String(t.code).toUpperCase() !== key.toUpperCase()),
      () => deletePublishedTest(code, { gasUrl: gasUrlNow(), adminKey: adminKey() }), { message: `Could not delete ${code}` });
    if (out.ok) toast(`Deleted ${code}`, { type: 'success' });
  }

  /* card grid / table, search, filters ---- */
  function rowEl(item, i) {
    const { code, title, test, source, note } = item;
    const n = counts ? Number(counts[String(code).toUpperCase()]) || 0 : null;
    return h('tr', { class: [L.selected.has(selKey(item)) && 'is-selected', isArchived(meta, code) && 'is-archived'], dataset: { testid: `library-item-${code}`, source }, style: `--i:${Math.min(i, 12)}` },
      h('td', {}, checkEl(item)),
      h('td', {}, h('span', { class: 'adm-item__code' }, code)),
      h('td', {}, h('strong', {}, title || '(untitled)'), metaPills(code), note ? h('div', { class: 'faint' }, note) : null),
      h('td', {}, test ? `${test.questions.length} q · ${points(test)} pts` : item.questionCount != null ? `${item.questionCount} q · ${round2(item.points || 0)} pts` : '—'),
      h('td', {}, test ? (test.timeLimitMinutes ? `${test.timeLimitMinutes} min` : 'Untimed') : item.questionCount != null ? (item.timeLimitMinutes ? `${item.timeLimitMinutes} min` : 'Untimed') : '—'),
      h('td', {}, n == null ? '—' : h('span', { dataset: { testid: `submission-count-${code}` } }, String(n))),
      h('td', {}, source === 'published' ? 'Published' : source === 'draft' ? 'Draft' : 'Bundled'),
      h('td', {}, buildActions(item)));
  }

  /* selection and bulk actions ---- */
  const gasForMeta = () => (pubAvailable() ? gasUrlNow() : '');
  const classesRes = resource('classes', { fetch: async () => {
    const r = await adminCall('listClasses', {}, { gasUrl: gasUrlNow() });
    if (!r.ok) throw new Error(r.error || 'Request failed');
    return r.data.classes || [];
  } });
  const selectedItems = () => currentItems.filter((it) => L.selected.has(selKey(it)));
  const codesOf = (items) => [...new Set(items.map((i) => String(i.code).toUpperCase()))];
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function metaPills(code) {
    const f = folderOf(meta, code);
    const a = isArchived(meta, code);
    if (!f && !a) return null;
    return h('span', { class: 'lib-pills' },
      f ? h('span', { class: 'lib-folder', dataset: { testid: `library-folder-${code}` } }, icon('layers', { size: 12 }), f) : null,
      a ? h('span', { class: 'lib-folder lib-folder--archived', dataset: { testid: `library-archived-${code}` } }, icon('inbox', { size: 12 }), 'Archived') : null);
  }

  function checkEl(item) {
    const key = selKey(item);
    const box = h('input', { type: 'checkbox', checked: L.selected.has(key), 'aria-label': `Select ${item.code}`, dataset: { testid: `lib-select-${item.code}`, source: item.source },
      on: { click: (e) => {
        const keys = e.shiftKey && L.anchor ? rangeKeys(shownOrder, L.anchor, key) : [key];
        keys.forEach((k) => { if (box.checked) L.selected.add(k); else L.selected.delete(k); });
        L.anchor = key;
        syncSelection();
      } } });
    checks.set(key, box);
    return h('label', { class: 'lib-check' }, box);
  }

  function syncSelection() {
    checks.forEach((box, k) => {
      box.checked = L.selected.has(k);
      const row = box.closest('.adm-item, tr');
      if (row) row.classList.toggle('is-selected', box.checked);
    });
    if (selectAll) {
      const n = shownOrder.filter((k) => L.selected.has(k)).length;
      selectAll.checked = shownOrder.length > 0 && n === shownOrder.length;
      selectAll.indeterminate = n > 0 && n < shownOrder.length;
    }
    drawBulk();
  }

  function drawBulk() {
    if (!bulkHost) return;
    const sel = selectedItems();
    if (!sel.length) { bulkHost.replaceChildren(); return; }
    const anyArchived = sel.some((i) => isArchived(meta, i.code));
    const anyActive = sel.some((i) => !isArchived(meta, i.code));
    const btn = (iconName, label, testid, fn) => h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid }, on: { click: fn } }, icon(iconName, { size: 14 }), label);
    bulkHost.replaceChildren(h('div', { class: 'lib-bulk', role: 'region', 'aria-label': 'Actions for selected tests', dataset: { testid: 'lib-bulk' } },
      h('span', { class: 'lib-bulk__count', dataset: { testid: 'lib-bulk-count' } }, `${sel.length} selected`),
      btn('send', 'Assign to class', 'lib-bulk-assign', bulkAssign),
      btn('flag', 'Tag', 'lib-bulk-tag', bulkTag),
      btn('layers', 'Move to folder', 'lib-bulk-folder', bulkFolder),
      anyActive ? btn('inbox', 'Archive', 'lib-bulk-archive', () => bulkArchive(true)) : null,
      anyArchived ? btn('upload', 'Unarchive', 'lib-bulk-unarchive', () => bulkArchive(false)) : null,
      btn('copy', 'Duplicate', 'lib-bulk-duplicate', bulkDuplicate),
      h('span', { class: 'spacer' }),
      btn('x', 'Clear selection', 'lib-bulk-clear', () => { L.selected.clear(); syncSelection(); })));
  }

  async function bulkAssign() {
    const sel = selectedItems();
    const pub = sel.filter((i) => i.source === 'published');
    if (!pub.length) { toast('Only published tests can be assigned. Publish them from the builder first.', { type: 'warning' }); return; }
    let classes = null;
    try { classes = await classesRes.get(); } catch { classes = null; }
    if (!classes || !classes.length) { toast(classes ? 'Create a class first.' : 'Could not load your classes.', { type: classes ? 'warning' : 'error' }); return; }
    if (pub.length < sel.length) toast(`${plural(sel.length - pub.length, 'selected test is', 'selected tests are')} not published and will be left out.`, { type: 'info' });
    openAssignDialog(ctx, { classes, testCodes: codesOf(pub) });
  }

  function bulkTag() {
    const choices = (() => { const g = pickerGroups(); return [...g.mine, ...g.shared].sort((a, b) => a.name.localeCompare(b.name)); })();
    if (!choices.length) { toast('Create a tag first (Tags in the sidebar).', { type: 'warning' }); return; }
    const mode = h('select', { class: 'select', 'aria-label': 'Add or remove', dataset: { testid: 'lib-tag-mode' } }, h('option', { value: 'add' }, 'Add this tag to every question'), h('option', { value: 'remove' }, 'Remove this tag from every question'));
    const tag = h('select', { class: 'select', 'aria-label': 'Tag', dataset: { testid: 'lib-tag-pick' } }, choices.map((o) => h('option', { value: o.id }, o.name)));
    const sel = selectedItems();
    const editable = sel.filter((i) => i.source !== 'bundled');
    const err = h('p', { class: 'field-error', role: 'alert' });
    openModal({
      title: 'Retag selected tests', testid: 'lib-tag-modal',
      body: h('div', { class: 'stack' },
        h('p', {}, `Applies to ${plural(editable.length, 'test', 'tests')}. Published tests are saved to the Google Sheet again.`),
        sel.length > editable.length ? h('p', { class: 'faint' }, `${plural(sel.length - editable.length, 'bundled test is', 'bundled tests are')} part of the repository and cannot be retagged here. Duplicate them first.`) : null,
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Action'), mode),
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Tag'), tag), err),
      actions: [{ label: 'Cancel', variant: 'ghost' }, { label: 'Apply', variant: 'primary', testid: 'lib-tag-apply', onClick: async (close) => {
        if (!editable.length) { err.textContent = 'There is nothing to retag in this selection.'; return; }
        const ids = [tag.value];
        let ok = 0; let failed = 0; let capped = 0;
        for (const it of editable) {
          const t = await resolveTest(it);
          if (!t) { failed++; continue; }
          const out = retagTest(t, mode.value === 'add' ? { add: ids } : { remove: ids });
          capped += out.full;
          if (it.source === 'draft') { saveDraft(out.test); it.test = normalizeTest(out.test); ok++; } else {
            const r = await publishTest(out.test, { gasUrl: gasUrlNow(), adminKey: adminKey(), tagDefs: tagDefsFor(out.test) });
            if (r.ok) { it.test = normalizeTest(out.test); ok++; } else failed++;
          }
          tagsByCode.delete(String(it.code).toUpperCase());
        }
        close();
        toast(failed ? `Retagged ${ok}; ${failed} failed.` : `Retagged ${plural(ok, 'test', 'tests')}${capped ? `. ${plural(capped, 'question was', 'questions were')} already at the tag limit` : ''}`, { type: failed ? 'warning' : 'success' });
        if (editable.some((i) => i.source === 'published')) testsRes.refresh?.();
        paintStore();
      } }],
    });
  }

  function bulkFolder() {
    const sel = selectedItems();
    const list = h('datalist', { id: 'lib-folder-names' }, folderList(meta).map((f) => h('option', { value: f })));
    const input = h('input', { class: 'input', type: 'text', maxlength: '60', list: 'lib-folder-names', 'aria-label': 'Folder name', placeholder: 'For example, Unit 3: Moles', dataset: { testid: 'lib-folder-input' } });
    const cur = [...new Set(sel.map((i) => folderOf(meta, i.code)))];
    if (cur.length === 1) input.value = cur[0];
    openModal({
      title: `Move ${plural(sel.length, 'test', 'tests')} to a folder`, testid: 'lib-folder-modal',
      body: h('div', { class: 'stack' }, h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Folder'), input, list, h('span', { class: 'field__hint' }, 'Type a new name to make a folder. Leave it empty to take the tests out of their folder.'))),
      actions: [{ label: 'Cancel', variant: 'ghost' }, { label: 'Move', variant: 'primary', testid: 'lib-folder-save', onClick: async (close) => {
        const folder = input.value.trim();
        const r = await saveTestMeta(codesOf(sel), { folder }, { gasUrl: gasForMeta() });
        if (!r.ok) { toast(`Could not move: ${r.error}`, { type: 'error' }); return; }
        setMeta(r.data.meta); close();
        toast(folder ? `Moved ${plural(sel.length, 'test', 'tests')} to ${folder}` : `Took ${plural(sel.length, 'test', 'tests')} out of their folder`, { type: 'success' });
        paintStore();
      } }],
    });
  }

  async function bulkArchive(on) {
    const sel = selectedItems().filter((i) => isArchived(meta, i.code) !== on);
    if (!sel.length) return;
    const codes = codesOf(sel);
    const r = await saveTestMeta(codes, { archived: on }, { gasUrl: gasForMeta() });
    if (!r.ok) { toast(`Could not ${on ? 'archive' : 'unarchive'}: ${r.error}`, { type: 'error' }); return; }
    setMeta(r.data.meta);
    toast(`${on ? 'Archived' : 'Unarchived'} ${plural(codes.length, 'test', 'tests')}`, { type: 'success', timeout: 6000,
      action: { label: 'Undo', onClick: async () => { const u = await saveTestMeta(codes, { archived: !on }, { gasUrl: gasForMeta() }); if (u.ok) { setMeta(u.data.meta); paintStore(); } } } });
    paintStore();
  }

  async function bulkDuplicate() {
    const sel = selectedItems();
    const made = []; let failed = 0;
    for (const it of sel) {
      const t = await resolveTest(it);
      if (!t) { failed++; continue; }
      const code = copyCode(it.code, knownCodes);
      knownCodes.add(code);
      saveDraft(duplicateTest(t, code));
      made.push(code);
    }
    L.selected.clear();
    toast(failed ? `Created ${made.length} draft cop${made.length === 1 ? 'y' : 'ies'}; ${failed} failed.` : `Created ${plural(made.length, 'draft copy', 'draft copies')}: ${made.slice(0, 3).join(', ')}${made.length > 3 ? '...' : ''}. They are not published.`, { type: failed ? 'warning' : 'success', timeout: 6000 });
    paintStore();
  }

  function drawV2({ bundled, drafts, pubItems, publishedContent }) {
    const view = () => load('adminLibView', 'grid');
    const host = h('div', { class: 'stack', dataset: { testid: 'library-sections' } });
    const pass = (it) => matchesLibraryFilter(it, { query: L.query, filters: [...L.filters], counts, grading: needGrading, tag: L.tag, tagsByCode })
      && passesMeta(it.code, meta, { folder: L.folder, showArchived: L.showArchived });
    const allItems = [...bundled, ...drafts, ...(pubItems || [])];
    currentItems = allItems;
    // A tag filter needs each test's tags; the summary list has none, so the tests load once and are remembered.
    const warmTags = async () => {
      const todo = allItems.filter((it) => !tagsByCode.has(String(it.code).toUpperCase()));
      for (let i = 0; i < todo.length && alive; i += 6) {
        await Promise.all(todo.slice(i, i + 6).map(async (it) => {
          const t = await resolveTest(it);
          tagsByCode.set(String(it.code).toUpperCase(), new Set((t?.questions || []).flatMap((q) => (Array.isArray(q.tags) ? q.tags : []))));
        }));
      }
      if (alive) paint();
    };
    const listFor = (items, empty) => {
      if (!items.length) return empty;
      const shown = items.filter(pass);
      shown.forEach((it) => shownOrder.push(selKey(it)));
      if (!shown.length) return h('p', { class: 'lib2-empty', dataset: { testid: 'library-no-match' } }, 'No tests match your search or filters.');
      if (view() === 'table') {
        return h('div', { class: 'lib2-table-wrap' }, h('table', { class: 'lib2-table', dataset: { testid: 'library-table' } },
          h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Select')), ['Code', 'Title', 'Size', 'Time', 'Submissions', 'Where', 'Actions'].map((c) => h('th', { scope: 'col' }, c)))),
          h('tbody', {}, shown.map(rowEl))));
      }
      return h('ul', { class: 'adm-items lib2-grid', dataset: { testid: 'library-grid' } }, shown.map((it, i) => { const li = itemEl(it); li.style.setProperty('--i', String(Math.min(i, 12))); return li; }));
    };
    const paint = () => { shownOrder = []; checks.clear(); mount(host,
      section('Bundled (data/tests)', 'Committed to the repository',
        listFor(bundled, emptyState('flask', 'No bundled tests', 'Add JSON files to data/tests/ and run npm run build:catalog.')), 'library-bundled'),
      section('Drafts on this device', 'Stored in this browser only',
        listFor(drafts, emptyState('list', 'No drafts yet', 'Save a draft from the builder and it will show up here.')), 'library-drafts'),
      section('Published to Google Sheet', 'Available to students by code', pubItems ? listFor(pubItems, publishedContent) : publishedContent, 'library-published'));
      L.selected.forEach((k) => { if (!shownOrder.includes(k)) L.selected.delete(k); }); // filtered-out tests are not part of the selection
      syncSelection(); };
    const tagChoices = (() => { const g = pickerGroups(); return [...g.mine, ...g.shared].sort((a, b) => a.name.localeCompare(b.name)); })();
    const tagSel = tagChoices.length ? h('select', { class: 'select adm-select-sm', 'aria-label': 'Filter tests by tag', dataset: { testid: 'lib-tag-filter' },
      on: { change: () => { L.tag = tagSel.value; paint(); if (L.tag) warmTags(); } } },
    h('option', { value: '' }, 'All tags'), tagChoices.map((o) => h('option', { value: o.id }, o.name))) : null;
    if (tagSel) tagSel.value = tagChoices.some((o) => o.id === L.tag) ? L.tag : '';
    const search = h('input', { class: 'input adm-search', type: 'search', placeholder: 'Search tests by code or title', 'aria-label': 'Search tests', value: L.query, dataset: { testid: 'lib-search' },
      on: { input: () => { L.query = search.value; paint(); } } });
    const chipDefs = [['published', 'Published', 'sheet', true], ['submissions', 'Has submissions', 'inbox', !!counts], ['grading', 'Needs grading', 'pen', !!needGrading]];
    const chips = chipDefs.map(([id, label, ic, ok]) => h('button', { class: 'lib2-chip', type: 'button', 'aria-pressed': String(L.filters.has(id)), disabled: !ok,
      title: ok ? '' : 'Needs the Google Sheet and your admin key', dataset: { testid: `lib-filter-${id}` },
      on: { click: (e) => { if (L.filters.has(id)) L.filters.delete(id); else L.filters.add(id); e.currentTarget.setAttribute('aria-pressed', String(L.filters.has(id))); paint(); } } }, icon(ic, { size: 16 }), label));
    const viewBtns = ['grid', 'table'].map((m) => h('button', { type: 'button', title: m === 'grid' ? 'Card view' : 'Table view', 'aria-label': m === 'grid' ? 'Card view' : 'Table view', 'aria-pressed': String(view() === m),
      dataset: { testid: `lib-view-${m}` }, on: { click: () => { save('adminLibView', m); viewBtns.forEach((b, k) => b.setAttribute('aria-pressed', String(['grid', 'table'][k] === m))); paint(); } } }, icon(m === 'grid' ? 'grid' : 'list', { size: 18 })));
    const folders = folderList(meta);
    if (L.folder && L.folder !== '__none__' && !folders.includes(L.folder)) L.folder = '';
    const folderSel = folders.length ? h('select', { class: 'select adm-select-sm', 'aria-label': 'Filter tests by folder', dataset: { testid: 'lib-folder-filter' },
      on: { change: () => { L.folder = folderSel.value; paint(); } } },
    h('option', { value: '' }, 'All folders'), h('option', { value: '__none__' }, 'Not in a folder'), folders.map((f) => h('option', { value: f }, f))) : null;
    if (folderSel) folderSel.value = L.folder;
    const archivedCount = Object.values(meta).filter((m) => m.archived).length;
    const archivedChip = h('button', { class: 'lib2-chip', type: 'button', 'aria-pressed': String(L.showArchived), disabled: !archivedCount && !L.showArchived, dataset: { testid: 'lib-show-archived' },
      on: { click: (e) => { L.showArchived = !L.showArchived; e.currentTarget.setAttribute('aria-pressed', String(L.showArchived)); paint(); } } }, icon('inbox', { size: 16 }), archivedCount ? `Show archived (${archivedCount})` : 'Show archived');
    selectAll = h('input', { type: 'checkbox', 'aria-label': 'Select all tests shown', dataset: { testid: 'lib-select-all' }, on: { click: () => {
      if (selectAll.checked) shownOrder.forEach((k) => L.selected.add(k)); else L.selected.clear();
      syncSelection();
    } } });
    bulkHost = h('div', { dataset: { testid: 'lib-bulk-host' } });
    mount(body, h('div', { class: 'lib2-bar' }, search, h('div', { class: 'lib2-chips', role: 'group', 'aria-label': 'Filters' }, chips, archivedChip), tagSel, folderSel, h('label', { class: 'lib-selectall' }, selectAll, 'Select all'),
      h('div', { class: 'lib2-view', role: 'group', 'aria-label': 'View' }, viewBtns)), bulkHost, host);
    paint();
    if (L.tag) warmTags();
  }

  tagsRes.get().then(() => { if (alive) paintStore(); }).catch(() => { /* local tags still filter */ });
  refresh();
  return () => { alive = false; unsubs.forEach((u) => u()); catalogRes.cancel(); testsRes.cancel(); };
}
