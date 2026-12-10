// The "?" shortcut map: global shortcuts plus the ones of the page you are on, in one modal.
//   openShortcutsOverlay({ pages: [{ title, rows }], onClose }) -> { close }
// Rows are { keys: ['G', 'then', 'L'], text }. Used by app.js ("?" anywhere) and by the test runner.

import { h, openModal } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { overlayModel, PALETTE_ROWS } from '../../lib/shortcuts.js';

const row = (r) => h('div', { class: 'kbd-row' },
  h('span', { class: 'kbd-keys' }, r.keys.map((k) => (k === 'then' || k === 'or' || k === '–' ? h('span', { class: 'kbd-then' }, k) : h('kbd', {}, k)))),
  h('span', {}, r.text));

const section = (title, rows) => h('section', { class: 'kbd-section' }, h('h3', { class: 'kbd-title' }, title), ...rows.map(row));

let open = null;

export function openShortcutsOverlay({ pages = [], global = true, onClose } = {}) {
  if (open) return open;
  ensureCss('palette');
  const model = overlayModel(pages);
  const modal = openModal({
    title: 'Keyboard shortcuts',
    testid: 'shortcuts-modal',
    onClose: () => { open = null; onClose?.(); },
    body: h('div', { class: 'kbd-list' },
      ...model.pages.map((p) => section(p.title || 'This page', p.rows)),
      ...(global ? [section('Everywhere', model.global), section('In the command palette', PALETTE_ROWS)] : [])),
    actions: [{ label: 'Got it', variant: 'primary', onClick: (close) => close() }],
  });
  open = modal;
  return modal;
}

/** True while the overlay is showing (the global "?" does nothing then). */
export const shortcutsOverlayOpen = () => !!open;
