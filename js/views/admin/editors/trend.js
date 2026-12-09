// `trend` editor: the property, the items and whether students also give a reason. The key and the reason are worked out from data.
import { h } from '../../../ui.js';
import { field, switchEl } from '../common.js';
import { PROPERTIES, PROPERTY_IDS } from '../../../lib/chemdata-trends.js';
import { def, parseItems, reasonKey, reasonLabel, ARROW_PROPERTIES, MODES, DIRECTIONS } from '../../../lib/qtypes/trend.js';

const MODE_LABELS = { rank: 'Put in order', arrows: 'Pick the arrows' };

function trendEditor(q, redraw, changed) {
  const check = h('p', { class: 'field__hint', 'aria-live': 'polite', dataset: { testid: 'trend-ed-check' } });
  const showCheck = () => {
    const errors = [];
    def.validate(q, 'This question', errors);
    check.textContent = errors.length ? errors.join(' ') : `Answer: ${def.keyText(q)}`;
  };
  const refresh = () => { def.normalize(q); showCheck(); changed(); };

  const mode = h('select', { class: 'select', 'aria-label': 'Version', dataset: { testid: 'trend-ed-mode' },
    on: { change: (e) => { q.mode = e.target.value; if (q.mode === 'arrows' && !ARROW_PROPERTIES.includes(q.property)) q.property = 'radius'; def.normalize(q); changed(); redraw(); } } },
  MODES.map((m) => h('option', { value: m, selected: q.mode === m }, MODE_LABELS[m])));
  const props = q.mode === 'arrows' ? ARROW_PROPERTIES : PROPERTY_IDS;
  const property = h('select', { class: 'select', 'aria-label': 'Property', dataset: { testid: 'trend-ed-property' },
    on: { change: (e) => { q.property = e.target.value; refresh(); } } },
  props.map((p) => h('option', { value: p, selected: q.property === p }, PROPERTIES[p].label)));
  const direction = h('select', { class: 'select', 'aria-label': 'Order', dataset: { testid: 'trend-ed-direction' },
    on: { change: (e) => { q.direction = e.target.value; refresh(); } } },
  DIRECTIONS.map((d) => h('option', { value: d, selected: q.direction === d }, d === 'increasing' ? 'Smallest to largest' : 'Largest to smallest')));
  const items = h('input', { class: 'input', type: 'text', value: (q.items || []).join(', '), autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Items to rank',
    placeholder: q.property === 'ionicRadius' ? 'Na+, Mg2+, F-' : 'Na, Mg, Cl', dataset: { testid: 'trend-ed-items' },
    on: { input: () => { q.items = parseItems(items.value); showCheck(); changed(); } } });
  showCheck();

  const rank = q.mode !== 'arrows';
  return h('div', { class: 'stack' },
    h('div', { class: 'adm-grid adm-grid--3' }, field('Version', mode), field('Property', property), rank ? field('Order', direction) : null),
    rank ? field('Items to rank', items, 'Element symbols, or ions such as Na+ and O2- for ionic radius. Separate them with commas. Students see them scrambled.') : field('Elements to mark on the table (optional)', items),
    rank ? switchEl({ label: 'Ask for a reason', hint: `The reason is decided from the items: same period, same group, or isoelectronic ions.${reasonKey(q) ? ` Right now: ${reasonLabel(reasonKey(q)).toLowerCase()}.` : ''}`, checked: q.reasons !== false, testid: 'trend-ed-reasons', onChange: (v) => { q.reasons = v; refresh(); redraw(); } }) : null,
    check);
}

export default { type: 'trend', edit: ({ q, redraw, changed }) => trendEditor(q, redraw, changed) };
