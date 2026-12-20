// Settings > What's new (issue #110 redesign): the current release as a highlighted card, older releases as a list that
// expands one at a time and loads its notes only when opened (once). Loading, error and Retry states. The new-release dot
// is cleared only after the current notes have loaded, so a failed load keeps the reminder.
// Contract testids: changelog-modal, changelog-list, changelog-current, changelog-older, changelog-retry, changelog-error.

import { h, openModal, flaskLoader } from '../ui.js';
import { SITE_VERSION } from '../version.js';
import { ensureCss } from '../lib/css-loader.js';
import { parseInline, fetchChangelogIndex, fetchChangelogEntry, markChangelogSeen } from '../lib/changelog.js';

const FIRST = 3; // versions loaded up front (the current one plus the two before it)
const inline = (text) => parseInline(text).map((s) => s.type === 'bold' ? h('strong', {}, s.text) : s.type === 'code' ? h('code', {}, s.text) : s.text);

function renderBlocks(blocks) {
  return blocks.map((b) => {
    if (b.type === 'heading') return h('h4', { class: 'changelog__h' }, inline(b.text));
    if (b.type === 'list') return h('ul', { class: 'changelog__list' }, b.items.map((t) => h('li', {}, inline(t))));
    return h('p', {}, inline(b.text));
  });
}

/** Older entries list: one <details> per version; the body loads on first open. */
function olderEntry(version, preload) {
  const body = h('div', { class: 'changelog__body' });
  const date = h('span', { class: 'changelog__date' });
  const det = h('details', { class: 'changelog__entry', dataset: { version } },
    h('summary', { class: 'changelog__summary' }, h('span', { class: 'changelog__ver' }, `v${version}`), date), body);
  let started = false;
  const fill = () => {
    if (started) return;
    started = true;
    body.replaceChildren(h('p', { class: 'muted', role: 'status' }, 'Loading…'));
    fetchChangelogEntry(version).then((e) => { if (e.date) date.textContent = e.date; body.replaceChildren(...renderBlocks(e.blocks)); })
      .catch(() => {
        started = false;
        body.replaceChildren(h('p', { class: 'muted' }, 'Notes could not be loaded. '),
          h('button', { type: 'button', class: 'btn btn--subtle btn--sm', on: { click: fill } }, 'Try again'));
      });
  };
  det.addEventListener('toggle', () => { if (det.open) fill(); });
  if (preload) fetchChangelogEntry(version).then((e) => { if (e.date) date.textContent = e.date; }).catch(() => {});
  return det;
}

export function renderEntries(current, olderVersions, preloadCount = FIRST - 1) {
  return h('div', { class: 'changelog', dataset: { testid: 'changelog-list' } },
    h('article', { class: 'changelog__current', dataset: { testid: 'changelog-current', version: current.version } },
      h('header', { class: 'changelog__current-head' },
        h('span', { class: 'changelog__ver' }, `v${current.version}`),
        current.version === SITE_VERSION ? h('span', { class: 'changelog__badge' }, 'Current') : null,
        current.date ? h('span', { class: 'changelog__date' }, current.date) : null),
      h('div', { class: 'changelog__body' }, renderBlocks(current.blocks))),
    olderVersions.length ? h('h3', { class: 'changelog__older-h' }, 'Earlier releases') : null,
    olderVersions.length ? h('div', { class: 'changelog__older', dataset: { testid: 'changelog-older' } }, olderVersions.map((v, i) => olderEntry(v, i < preloadCount))) : null);
}

export function openChangelog({ onSeen } = {}) {
  ensureCss('changelog');
  const body = h('div', { class: 'changelog-wrap', 'aria-live': 'polite' });
  const modal = openModal({ title: "What's new", body, wide: true, testid: 'changelog-modal', actions: [{ label: 'Close', variant: 'primary', autofocus: true }] });
  const load = async () => {
    body.replaceChildren(flaskLoader({ size: 48, label: 'Loading release notes…' }));
    try {
      const versions = await fetchChangelogIndex();
      const top = versions.includes(SITE_VERSION) ? SITE_VERSION : versions[0];
      if (!top) { body.replaceChildren(h('p', { class: 'muted' }, 'No release notes yet.')); return; }
      const current = await fetchChangelogEntry(top);
      body.replaceChildren(renderEntries(current, versions.filter((v) => v !== top)));
      markChangelogSeen();
      onSeen?.();
    } catch (e) {
      body.replaceChildren(h('div', { class: 'changelog__error', role: 'alert', dataset: { testid: 'changelog-error' } },
        h('p', {}, 'Release notes could not be loaded. Check your connection and try again.'),
        h('button', { type: 'button', class: 'btn btn--subtle btn--sm', dataset: { testid: 'changelog-retry' }, on: { click: load } }, 'Try again')));
    }
  };
  load();
  return modal;
}
