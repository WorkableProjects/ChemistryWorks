// Legend under the grid (docs/old/v9-sis-ui-plan.md 7.3): the five tints with their ranges and the status words and icons.
import { h, icon } from '../../../ui.js';
import { GB } from './copy.js';

const ICONS = { missing: 'alert', excused: 'minus-circle', notreleased: 'eye-off', override: 'pen' };

export function legendNode() {
  const L = GB.legend;
  return h('div', { class: 'sis-legend cs-meta', role: 'group', 'aria-label': L.label, dataset: { testid: 'sis-legend' } },
    h('ul', { class: 'sis-legend__list' },
      L.bands.map(([band, text]) => h('li', { class: 'sis-legend__item' }, h('span', { class: `sis-legend__swatch sis-cell--${band}`, 'aria-hidden': 'true' }), text)),
      L.states.map(([kind, text]) => h('li', { class: 'sis-legend__item' },
        kind === 'none' ? h('span', { class: 'sis-legend__dash', 'aria-hidden': 'true' }, '—')
          : h('span', { class: `sis-legend__swatch sis-legend__swatch--${kind}`, 'aria-hidden': 'true' }, ICONS[kind] ? icon(ICONS[kind], { size: 12 }) : null), text))),
    h('p', { class: 'sis-legend__note' }, L.note));
}
