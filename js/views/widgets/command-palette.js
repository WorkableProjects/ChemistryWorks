// Command palette component shared by the teacher palette, the student palette and Chem Scheduler.
//
//   const p = openCommandPalette({ label, placeholder, getItems, ... })   -> { close, isOpen, refresh, el }
//
// An item is { id?, label, kind?, sub?, icon?, hint?, keywords?, run, confirm? }. `getItems(query)` returns the items; with
// `filter: true` (default) the palette ranks them with the fuzzy matcher, with `filter: false` the caller has done the matching.
// With `storageKey`, pins and the last 8 items used are kept in localStorage and shown first before anything is typed.
//
// Accessibility: a modal <dialog> (focus stays inside, Escape closes, focus returns to where it was), the combobox and
// listbox pattern with aria-activedescendant, and a status line that announces the number of results.

import { h, icon, openModal, prefersReducedMotion } from '../../ui.js';
import { load, save } from '../../lib/storage.js';
import { ensureCss } from '../../lib/css-loader.js';
import { rankItems } from '../../lib/fuzzy.js';
import { addRecent, togglePin, arrangeDefault, markPinned, MAX_RECENT } from '../../lib/palette-index.js';
import { MOD_LABEL } from '../../lib/shortcuts.js';

const cls = (...c) => c.flat().filter(Boolean);
let seq = 0;

/** Pins and recents for one palette: { pins, recents } read from storage. */
export const readPrefs = (key) => {
  const v = load(key, null);
  return { pins: Array.isArray(v && v.pins) ? v.pins.filter((x) => typeof x === 'string') : [], recents: Array.isArray(v && v.recents) ? v.recents.filter((x) => typeof x === 'string').slice(0, MAX_RECENT) : [] };
};

export function openCommandPalette(opts = {}) {
  const {
    host = document.body, label = 'Command palette', placeholder = 'Search', hint = null, getItems = () => [], filter = true, limit = 50,
    storageKey = '', emptyText = 'Nothing matches', onClose, idPrefix = `cmdk${++seq}`,
  } = opts;
  const c = { dialog: 'cmdk', input: 'cmdk__input', list: 'cmdk__list', item: 'cmdk__item', kind: 'cmdk__kind', none: 'cmdk__empty', hint: 'cmdk__hint', ...(opts.classes || {}) };
  const t = { dialog: 'command-palette', input: 'command-palette-input', item: 'command-palette-item', empty: 'command-palette-empty', pin: 'command-palette-pin', ...(opts.testids || {}) };

  ensureCss('palette');
  const old = host.querySelector(`dialog[data-palette="${idPrefix}"]`);
  if (old && old.open) return null;
  old?.remove(); // closed a moment ago: its own close event has not run yet

  let prefs = storageKey ? readPrefs(storageKey) : { pins: [], recents: [] };
  let shown = [];
  let sel = 0;
  const savePrefs = () => { if (storageKey) save(storageKey, prefs); };

  const input = h('input', { class: c.input, type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': `${idPrefix}-list`, 'aria-autocomplete': 'list',
    'aria-label': label, placeholder, autocomplete: 'off', spellcheck: 'false', dataset: { testid: t.input } });
  const list = h('ul', { class: c.list, id: `${idPrefix}-list`, role: 'listbox', 'aria-label': 'Results' });
  const live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const pinBtn = storageKey ? h('button', { class: 'btn btn--subtle btn--sm cmdk__pin', type: 'button', dataset: { testid: t.pin }, on: { click: () => { pinSelected(); input.focus(); } } }, icon('flag', { size: 14 }), 'Pin') : null;
  const footer = hint !== null || pinBtn ? h('div', { class: c.footer || 'cmdk__footer' }, hint !== null ? h('p', { class: c.hint }, hint) : null, pinBtn) : null;
  const dlg = h('dialog', { class: cls(c.dialog), 'aria-label': label, dataset: { testid: t.dialog, palette: idPrefix } }, input, list, live, footer);

  function compute() {
    const q = input.value.trim();
    const items = (getItems(q) || []).filter(Boolean);
    if (!filter) return items.slice(0, limit);
    if (!q) return (storageKey ? arrangeDefault(items, prefs) : items).slice(0, limit);
    const ranked = rankItems(items, q, { limit });
    return storageKey ? markPinned(ranked, prefs.pins) : ranked;
  }

  function draw() {
    shown = compute();
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    const rows = shown.map((it, i) => {
      const meta = [it.pinned ? 'Pinned' : it.group === 'Recent' ? 'Recent' : '', it.kind].filter(Boolean).join(' · ');
      return h('li', { class: c.item, role: 'option', id: `${idPrefix}-${i}`, 'aria-selected': String(i === sel), dataset: { testid: t.item, id: it.id || '' },
        on: { click: () => choose(i), pointermove: () => { if (sel !== i) pick(i); } } },
      icon(it.icon || 'right', { size: 16 }),
      h('span', { class: 'cmdk__label' }, it.label, it.sub ? h('span', { class: 'cmdk__sub' }, ` ${it.sub}`) : null),
      it.hint ? h('kbd', {}, it.hint) : null,
      meta ? h('span', { class: c.kind }, meta) : null);
    });
    list.replaceChildren(...(rows.length ? rows : [h('li', { class: c.none, role: 'presentation', dataset: { testid: t.empty } }, emptyText)]));
    input.setAttribute('aria-activedescendant', shown.length ? `${idPrefix}-${sel}` : '');
    live.textContent = shown.length ? `${shown.length} result${shown.length === 1 ? '' : 's'}` : 'No results';
    syncPin();
  }

  function pick(i) {
    sel = i;
    list.querySelectorAll('[role="option"]').forEach((el, j) => el.setAttribute('aria-selected', String(j === i)));
    input.setAttribute('aria-activedescendant', `${idPrefix}-${i}`);
    syncPin();
  }
  function syncPin() {
    if (!pinBtn) return;
    const it = shown[sel];
    pinBtn.disabled = !it || !it.id;
    const pinned = !!(it && prefs.pins.includes(it.id));
    pinBtn.lastChild.textContent = pinned ? 'Unpin' : 'Pin';
    pinBtn.setAttribute('aria-label', `${pinned ? 'Unpin' : 'Pin'} the selected result (${MOD_LABEL}+P)`);
  }
  function scrollSel() { list.children[sel]?.scrollIntoView?.({ block: 'nearest' }); }

  function pinSelected() {
    const it = shown[sel];
    if (!storageKey || !it || !it.id) return;
    prefs = { ...prefs, pins: togglePin(prefs.pins, it.id) };
    savePrefs();
    const keepId = it.id;
    draw();
    const at = shown.findIndex((x) => x.id === keepId);
    if (at >= 0) { pick(at); scrollSel(); }
    live.textContent = prefs.pins.includes(keepId) ? 'Pinned' : 'Unpinned';
  }

  function choose(i) {
    const it = shown[i];
    if (!it) return;
    if (storageKey && it.id) { prefs = { ...prefs, recents: addRecent(prefs.recents, it.id) }; savePrefs(); }
    close();
    const go = () => { try { const r = it.run && it.run(); if (r && typeof r.catch === 'function') r.catch((e) => console.error(e)); } catch (e) { console.error(e); } };
    if (it.confirm) {
      openModal({ title: it.confirm.title, body: it.confirm.body, testid: 'palette-confirm', actions: [
        { label: 'Cancel', variant: 'ghost', onClick: (done) => done() },
        { label: it.confirm.label || 'Confirm', variant: 'primary', testid: 'palette-confirm-ok', onClick: (done) => { done(); go(); } }] });
    } else go();
  }

  function close() {
    if (dlg.open) dlg.close();
    else dlg.remove();
  }

  input.addEventListener('input', () => { sel = 0; draw(); scrollSel(); });
  input.addEventListener('keydown', (e) => {
    const n = shown.length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); pick((sel + 1) % n); scrollSel(); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); pick((sel - 1 + n) % n); scrollSel(); }
    else if (e.key === 'Home' && n && !input.value) { e.preventDefault(); pick(0); scrollSel(); }
    else if (e.key === 'End' && n && !input.value) { e.preventDefault(); pick(n - 1); scrollSel(); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
    else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') { e.preventDefault(); pinSelected(); }
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  dlg.addEventListener('close', () => { dlg.remove(); try { onClose?.(); } catch (err) { console.error(err); } });
  dlg.dataset.motion = prefersReducedMotion() ? 'reduce' : '';

  host.append(dlg);
  draw();
  dlg.showModal();
  input.focus();
  return { close, isOpen: () => dlg.open, refresh: () => { if (dlg.isConnected) draw(); }, el: dlg };
}
