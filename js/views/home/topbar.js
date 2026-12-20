// Student home top bar: Profile, My skills and Study hub as quiet buttons; Portfolio, Explorer, Join a live session and
// Teacher behind a "More" button below 1024 px (the same links sit inline at 1024 px and wider, so there is one set of
// links and one set of test ids). Then the bell, the app switcher and the appearance menu.
// More: Enter / Space (or Arrow Down) opens, Arrow keys / Home / End move, Escape closes and returns focus, Tab leaves it.

import { h, icon, themeControl, appSwitcher } from '../../ui.js';

const route = (ctx, view) => (e) => { e.preventDefault(); ctx.navigate(view); };

export function homeTopbar(ctx, { bell = null } = {}) {
  const link = (href, testid, iconName, label, view, extra = {}) => h('a', { href, class: 'btn btn--subtle btn--sm', dataset: { testid }, ...extra,
    ...(view ? { on: { click: route(ctx, view) } } : {}) }, icon(iconName, { size: 16 }), h('span', {}, label));

  const menu = h('div', { class: 'home-bar__menu', id: 'home-more-menu', dataset: { testid: 'home-more-menu' } },
    link('?view=portfolio', 'portfolio-link', 'layers', 'Portfolio', 'portfolio'),
    link('?view=explorer', 'explorer-link', 'flask', 'Explorer', 'explorer', { title: 'Molecule and periodic table explorer' }),
    link('?view=join', 'join-live-link', 'monitor', 'Join a live session', 'join'),
    link('?admin=true', 'admin-link', 'home', 'Teacher', null));

  const more = h('button', { type: 'button', class: 'btn btn--subtle btn--sm home-bar__more', 'aria-expanded': 'false', 'aria-controls': 'home-more-menu', dataset: { testid: 'home-more' } },
    icon('menu', { size: 16 }), h('span', {}, 'More'));
  const wrap = h('div', { class: 'home-bar__moreWrap' }, more, menu);

  const popover = () => getComputedStyle(more).display !== 'none'; // false at 1024 px and wider, where the links are inline
  const items = () => [...menu.querySelectorAll('a')];
  const isOpen = () => wrap.classList.contains('is-open');
  function setOpen(open, focus = null) {
    wrap.classList.toggle('is-open', open);
    more.setAttribute('aria-expanded', String(open));
    if (open && focus) { const list = items(); (focus === 'last' ? list[list.length - 1] : list[0])?.focus(); }
  }
  more.addEventListener('click', () => setOpen(!isOpen(), 'first'));
  more.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true, 'first'); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setOpen(true, 'last'); }
  });
  wrap.addEventListener('keydown', (e) => {
    if (!popover() || !isOpen()) return;
    const list = items(); const i = list.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); more.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
    else if (e.key === 'Home') { e.preventDefault(); list[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); list[list.length - 1].focus(); }
  });
  wrap.addEventListener('focusout', (e) => { if (isOpen() && !wrap.contains(e.relatedTarget)) setOpen(false); });
  menu.addEventListener('click', () => setOpen(false));
  const outside = (e) => { if (isOpen() && !wrap.contains(e.target)) setOpen(false); };
  document.addEventListener('pointerdown', outside);

  const nav = h('nav', { class: 'home-bar__nav', 'aria-label': 'Student pages' },
    link('?view=profile', 'profile-link', 'user', 'Profile', 'profile'),
    link('?view=skills', 'skills-link', 'chart', 'My skills', 'skills'),
    link('?view=study', 'study-link', 'book', 'Study hub', 'study'),
    wrap);
  const tools = h('div', { class: 'home-bar__tools' }, bell, appSwitcher({ current: 'cw', role: 'student', navigate: ctx.navigate }), themeControl());
  const el = h('div', { class: 'home-bar home-topbar' }, nav, tools);
  return { el, destroy: () => document.removeEventListener('pointerdown', outside) };
}
