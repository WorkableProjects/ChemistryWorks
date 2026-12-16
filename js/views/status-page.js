// Shared status page ("Not open yet", "This test is closed", "Not on the class list", "Already submitted"), in the Night Lab
// system (docs/design-system/chemistryworks-site.md). The shell carries `site site--follow-theme`, so it is ink in dark mode
// and paper in light mode.
// statusPage({ icon, tone, title, lines, note, actions, testid, art }) -> <main class="status-page">
// The heading carries tabindex=-1 and class .status-page__title; callers focus it after render.

import { h, icon as iconEl } from '../ui.js';

const SVG = 'http://www.w3.org/2000/svg';
/** The hollow-ring badge: two hairline rings (the X-style band) that draw themselves, with the icon in the middle. */
function ring(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 120 120');
  svg.setAttribute('class', 'status-page__ring');
  svg.setAttribute('aria-hidden', 'true');
  for (const [r, cls] of [[58, 'status-page__ring-outer'], [50, 'status-page__ring-inner']]) {
    const c = document.createElementNS(SVG, 'circle');
    c.setAttribute('cx', '60'); c.setAttribute('cy', '60'); c.setAttribute('r', String(r));
    c.setAttribute('pathLength', '100'); c.setAttribute('class', cls);
    svg.append(c);
  }
  return h('div', { class: 'status-page__art', 'aria-hidden': 'true' }, svg, h('span', { class: 'status-page__icon' }, iconEl(name, { size: 32 })));
}

export function statusPage({ icon = 'check', tone = 'info', title = '', lines = [], note = null, actions = [], testid, art = 'badge' } = {}) {
  return h('main', { class: `status-page status-page--${tone}`, dataset: testid ? { testid } : undefined },
    art === 'none' ? null : ring(icon),
    h('h1', { class: 'status-page__title', tabindex: '-1' }, title),
    h('div', { class: 'status-page__lines', role: 'status' }, lines.map((l) => (typeof l === 'string' ? h('p', {}, l) : l))),
    note ? (typeof note === 'string' ? h('p', { class: 'status-page__note' }, note) : note) : null,
    h('div', { class: 'status-page__actions' }, actions),
    h('div', { class: 'site-ruler status-page__ruler', 'aria-hidden': 'true' }));
}
