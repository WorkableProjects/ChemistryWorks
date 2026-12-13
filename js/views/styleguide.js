// Admin-only style guide (?view=styleguide): every shared component, token and icon, with a theme switch (light, dark) and
// an accent switcher so each can be checked on every combination. Contract testids: styleguide, sg-theme-*, sg-accent-*,
// sg-section-<id>. Documented in docs/design-system/README.md.

import { h, mount, icon, toast, openModal, emptyState, appHeader, ICON_NAMES } from '../ui.js';
import { hasAdminAuth, demoAdminAllowed } from '../lib/admin-session.js';
import { sisGrade } from './sis/parts/grade.js';
import { sisScale } from './sis/parts/scale.js';
import { ACCENTS, getAccent, setAccent, getThemePref, setThemePref } from '../lib/theme.js';

export const styles = ['styleguide', 'sis'];

const SIS_LETTERS = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F'];
const SIS_SCALES = [
  { position: 0, percentText: '45.00%', ariaLabel: '45 percent. F is under 60. 15 points below a D minus', belowNote: 'Below 50' },
  { position: 45, percentText: '72.50%', ariaLabel: '72.5 percent. C minus is 70 to under 73. 0.5 points below a C' },
  { position: 76.82, percentText: '88.41%', ariaLabel: '88.41 percent. B plus is 87 to under 90. 1.59 points below an A minus' },
  { position: 90, percentText: '95.00%', ariaLabel: '95 percent. A is 93 to under 97. 2 points below an A plus' },
];

const ACCENT_NAMES = Object.keys(ACCENTS);

const TOKEN_GROUPS = {
  Surfaces: ['--bg', '--bg-elev', '--bg-sunken', '--border', '--border-strong', '--border-control'],
  Text: ['--text', '--text-muted', '--text-faint', '--brand-teal-ink'],
  Accent: ['--primary', '--primary-hover', '--primary-soft', '--primary-line', '--primary-ink', '--accent-2', '--on-primary'],
  Status: ['--success', '--success-soft', '--danger', '--danger-soft', '--warning', '--warning-soft'],
  Grades: ['--grade-a', '--grade-b', '--grade-c', '--grade-d', '--grade-f'],
  Tags: ['--tag-blue-bg', '--tag-violet-bg', '--tag-teal-bg', '--tag-green-bg', '--tag-orange-bg', '--tag-rose-bg', '--tag-gray-bg'],
  'Confetti and print': ['--confetti-0', '--confetti-1', '--confetti-2', '--confetti-3', '--confetti-4', '--confetti-5', '--print-ink', '--print-paper'],
};
const TYPE_SCALE = ['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl'];
const SPACE = [1, 2, 3, 4, 5, 6, 7, 8];
const RADII = ['xs', 'sm', 'control', '', 'lg', 'xl'];
const SHADOWS = ['sm', '1', '2', '3'];
const DURATIONS = ['fast', 'base', 'slow'];

function section(id, title, note, ...children) {
  return h('section', { class: 'card sg-section', 'aria-labelledby': `sg-h-${id}`, dataset: { testid: `sg-section-${id}` } },
    h('h2', { class: 'card__title', id: `sg-h-${id}` }, title),
    note ? h('p', { class: 'muted' }, note) : null,
    ...children);
}
const row = (...c) => h('div', { class: 'row row--wrap sg-row' }, ...c);
const code = (t) => h('code', { class: 'sg-code' }, t);

function swatches() {
  return Object.entries(TOKEN_GROUPS).map(([group, tokens]) => h('div', { class: 'stack sg-group' },
    h('h3', { class: 'sg-h3' }, group),
    h('div', { class: 'sg-swatches' }, tokens.map((t) => h('div', { class: 'sg-swatch', dataset: { token: t } },
      h('span', { class: 'sg-swatch__chip', style: `background: var(${t})` }), code(t))))));
}

function fields() {
  const id = (n) => `sg-f-${n}`;
  return h('div', { class: 'sg-grid' },
    h('div', { class: 'field' }, h('label', { class: 'field__label', for: id('text') }, 'Text field'), h('input', { class: 'input', id: id('text'), value: 'Sodium chloride' }), h('p', { class: 'field__hint' }, 'A hint under the field.')),
    h('div', { class: 'field' }, h('label', { class: 'field__label', for: id('select') }, 'Select'),
      h('select', { class: 'select', id: id('select') }, h('option', {}, 'Ionic'), h('option', {}, 'Covalent'), h('option', {}, 'Metallic'))),
    h('div', { class: 'field' }, h('label', { class: 'field__label', for: id('bad') }, 'Invalid field'),
      h('input', { class: 'input is-invalid', id: id('bad'), 'aria-invalid': 'true', 'aria-describedby': id('err'), value: 'abc' }), h('p', { class: 'field-error', id: id('err') }, 'Enter a number.')),
    h('div', { class: 'field' }, h('label', { class: 'field__label', for: id('ta') }, 'Text area'), h('textarea', { class: 'textarea', id: id('ta') }, 'Write your reasoning here.')),
    h('div', { class: 'stack' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: true }), 'Show hints'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox' }), 'Shuffle questions'),
      h('label', { class: 'switch' }, h('input', { type: 'checkbox', role: 'switch', checked: true }), 'Timer on'),
      h('label', { class: 'switch' }, h('input', { type: 'checkbox', role: 'switch', disabled: true }), 'Disabled switch')));
}

function dialogSpecimen(cls, title) {
  return h('div', { class: ['modal', cls, 'sg-static'] }, h('h3', { class: 'modal__title' }, title),
    h('div', { class: 'modal__body' }, h('p', {}, 'Dialogs hold one decision. Sheets hold a longer task.')),
    h('div', { class: 'modal__actions' }, h('button', { type: 'button', class: 'btn btn--ghost' }, 'Cancel'), h('button', { type: 'button', class: 'btn btn--primary' }, 'Save')));
}

export function render(root, ctx) {
  const adminOk = hasAdminAuth() || demoAdminAllowed(ctx?.config || {});
  const header = appHeader({ title: 'Style guide', onHome: () => ctx.navigate('landing') });
  if (!adminOk) {
    mount(root, header, h('main', { class: 'sg sg--locked', dataset: { testid: 'styleguide-locked' } },
      emptyState({ icon: 'key', title: 'The style guide is for admins. Sign in through Admin first.' })));
    return () => {};
  }

  const themeBtns = {}; const accentBtns = {};
  const syncPressed = () => {
    const pref = getThemePref();
    for (const [k, b] of Object.entries(themeBtns)) b.setAttribute('aria-pressed', String(k === pref));
    for (const [k, b] of Object.entries(accentBtns)) b.setAttribute('aria-pressed', String(k === getAccent()));
  };
  const controls = h('div', { class: 'card sg-controls', role: 'group', 'aria-label': 'Preview settings' },
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Theme' }, ['light', 'dark'].map((t) => {
      themeBtns[t] = h('button', { type: 'button', class: 'seg__btn', 'aria-pressed': 'false', dataset: { testid: `sg-theme-${t}` }, on: { click: () => { setThemePref(t); setTimeout(syncPressed, 0); } } }, t === 'light' ? 'Light' : 'Dark');
      return themeBtns[t];
    })),
    h('div', { class: 'seg sg-accents', role: 'group', 'aria-label': 'Accent' }, ACCENT_NAMES.map((a) => {
      accentBtns[a] = h('button', { type: 'button', class: 'seg__btn', 'aria-pressed': 'false', dataset: { testid: `sg-accent-${a}` }, on: { click: () => { setAccent(a); setTimeout(syncPressed, 0); } } }, a[0].toUpperCase() + a.slice(1));
      return accentBtns[a];
    })));

  const body = h('main', { class: 'sg stack', dataset: { testid: 'styleguide' } },
    h('h1', { class: 'sg-title' }, 'Style guide'),
    h('p', { class: 'muted' }, 'Every shared component and token, in the current theme and accent. Switch both below to check a change on all combinations.'),
    controls,

    section('buttons', 'Buttons', 'One button component: variants for importance, sizes for the space.',
      row(...['primary', 'ghost', 'subtle', 'danger', 'success'].map((v) => h('button', { type: 'button', class: `btn btn--${v}` }, v[0].toUpperCase() + v.slice(1)))),
      row(h('button', { type: 'button', class: 'btn btn--primary btn--sm' }, 'Small'), h('button', { type: 'button', class: 'btn btn--primary' }, 'Default'), h('button', { type: 'button', class: 'btn btn--primary btn--lg' }, 'Large'),
        h('button', { type: 'button', class: 'btn btn--primary', disabled: true }, 'Disabled'),
        h('button', { type: 'button', class: 'btn btn--ghost' }, icon('plus', { size: 16 }), 'With icon'),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Settings' }, icon('settings'))),
      row(h('div', { class: 'seg', role: 'group', 'aria-label': 'Example segmented control' }, ['Day', 'Week', 'Month'].map((t, i) => h('button', { type: 'button', class: 'seg__btn', 'aria-pressed': String(i === 1) }, t))),
        h('button', { type: 'button', class: 'toggle-pill', 'aria-pressed': 'true' }, h('span', { class: 'toggle-pill__dot' }), 'Filter on'),
        h('button', { type: 'button', class: 'toggle-pill', 'aria-pressed': 'false' }, h('span', { class: 'toggle-pill__dot' }), 'Filter off'),
        h('button', { type: 'button', class: 'link-btn' }, 'Text button'))),

    section('cards', 'Cards, pills and notices', null,
      h('div', { class: 'sg-grid' },
        h('div', { class: 'card' }, h('h3', { class: 'card__title' }, 'Card'), h('p', { class: 'muted' }, 'Surface with a border and padding.')),
        h('div', { class: 'stack' }, ['info', 'success', 'warning', 'error'].map((k) => h('div', { class: `notice notice--${k}` }, icon(k === 'success' ? 'check' : k === 'error' ? 'alert' : 'info'), h('span', {}, `A ${k} notice.`))))),
      row(...['', 'primary', 'success', 'warning', 'danger'].map((v) => h('span', { class: ['pill', v && `pill--${v}`] }, v || 'neutral'))),
      row(...['holiday', 'exam', '', 'event', 'done'].map((v) => h('span', { class: ['ev-chip', v && `ev-chip--${v}`] }, v || 'info')),
        ...['a', 'b', 'c', 'd', 'f'].map((g) => h('span', { class: `grade grade--${g}` }, g.toUpperCase())))),

    section('forms', 'Form fields', 'Label above, hint or error below, 44 px touch targets.', fields()),

    section('choices', 'Choice, tile and slot', 'The shared building blocks for question types.',
      h('div', { class: 'sg-grid' },
        h('div', { class: 'stack', role: 'radiogroup', 'aria-label': 'Choice example' }, ['Sodium', 'Potassium', 'Calcium'].map((t, i) => h('button', { type: 'button', class: 'choice', role: 'radio', 'aria-checked': String(i === 1) }, t))),
        row(...['H', 'He', 'Li', 'Be'].map((t, i) => h('button', { type: 'button', class: 'tile', 'aria-pressed': String(i === 2) }, t))),
        row(h('div', { class: 'slot', role: 'group', 'aria-label': 'Empty slot' }, 'Drop here'), h('div', { class: 'slot is-filled', role: 'group', 'aria-label': 'Filled slot' }, 'Na'), h('div', { class: 'slot is-over', role: 'group', 'aria-label': 'Slot being dragged over' }, 'Over')))),

    section('table', 'Table', null,
      h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('caption', { class: 'sr-only' }, 'Example table'),
        h('thead', {}, h('tr', {}, ['Element', 'Symbol', 'Mass'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, [['Hydrogen', 'H', '1.008'], ['Helium', 'He', '4.003'], ['Lithium', 'Li', '6.94']].map(([a, b, c]) => h('tr', {}, h('td', {}, a), h('td', {}, b), h('td', { class: 'tnum' }, c))))))),

    section('overlays', 'Dialog, sheet, toast and empty state', null,
      h('div', { class: 'sg-grid' }, dialogSpecimen('dialog', 'Dialog'), dialogSpecimen('sheet', 'Sheet')),
      row(h('button', { type: 'button', class: 'btn btn--ghost', dataset: { testid: 'sg-open-dialog' }, on: { click: () => openModal({ title: 'Example dialog', body: h('p', {}, 'This is the real dialog component.'), actions: [{ label: 'Close', variant: 'primary', onClick: (c) => c() }] }) } }, 'Open a dialog'),
        h('button', { type: 'button', class: 'btn btn--ghost', on: { click: () => openModal({ title: 'Example sheet', drawer: true, body: h('p', {}, 'This is the real sheet component.'), actions: [{ label: 'Close', variant: 'primary', onClick: (c) => c() }] }) } }, 'Open a sheet'),
        ...['info', 'success', 'warning', 'error'].map((t) => h('button', { type: 'button', class: 'btn btn--ghost', on: { click: () => toast(`A ${t} toast.`, { type: t }) } }, `Toast: ${t}`))),
      emptyState({ icon: 'inbox', title: 'Nothing here yet' })),

    section('sis', 'ChemSIS', 'Gradebook parts from css/sis.css: sis-grade (letter chip and percent) and sis-scale (50 to 100 ruler).',
      h('h3', { class: 'sg-h3' }, 'sis-grade'),
      row(...SIS_LETTERS.map((l) => h('span', { html: sisGrade({ letter: l, percentText: '88.41%', ariaLabel: `${l}, 88.41 percent` }) }))),
      row(...['sm', '', 'lg'].map((sz) => h('span', { html: sisGrade({ letter: 'B+', percentText: '88.41%', ariaLabel: 'B plus, 88.41 percent', size: sz }) })),
        ...['sm', '', 'lg'].map((sz) => h('span', { html: sisGrade({ empty: true, size: sz }) }))),
      h('h3', { class: 'sg-h3' }, 'sis-scale'),
      h('div', { class: 'stack' }, ...SIS_SCALES.map((s) => h('div', { html: sisScale({ ...s, size: 'lg' }) })),
        h('div', { html: sisScale({ position: 76.82, percentText: '88.41%', ariaLabel: '88.41 percent. What if 91.20 percent', whatIfPosition: 82.4, whatIfText: '91.20%' }) })),
      row(...SIS_SCALES.map((s) => h('div', { html: sisScale({ ...s, size: 'sm' }) })),
        h('div', { html: sisScale({ position: 76.82, percentText: '88.41%', ariaLabel: '88.41 percent', size: 'sm' }) }))),

    section('colors', 'Colour tokens', 'Components use these and never a colour literal (checked by test/unit/no-raw-colors.test.mjs).', ...swatches()),

    section('scale', 'Type, space, radius, shadow and motion', null,
      h('div', { class: 'stack' }, TYPE_SCALE.map((s) => h('p', { class: 'sg-type', style: `font-size: var(--fs-${s})` }, `--fs-${s} The quick brown fox`))),
      row(...SPACE.map((n) => h('span', { class: 'sg-space', style: `width: var(--space-${n}); height: var(--space-${n})`, title: `--space-${n}` }))),
      row(...RADII.map((r) => h('span', { class: 'sg-box', style: `border-radius: var(--radius${r ? `-${r}` : ''})` }, r || 'base'))),
      row(...SHADOWS.map((s) => h('span', { class: 'sg-box', style: `box-shadow: var(--shadow-${s})` }, s))),
      row(...DURATIONS.map((d) => h('span', { class: 'sg-box' }, `--dur-${d}`)))),

    section('icons', 'Icons', 'One set, drawn with one stroke width (--icon-stroke).',
      h('div', { class: 'sg-icons' }, ICON_NAMES.map((n) => h('span', { class: 'sg-icon', title: n }, icon(n, { size: 20 }), h('small', {}, n))))),
  );

  mount(root, header, body);
  syncPressed();
  return () => {};
}
