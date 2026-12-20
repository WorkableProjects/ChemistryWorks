// Teacher app launcher (?admin=true). Same layout as the student home header: greeting, then one card per app.
// ChemWorks opens the teacher panel; Chem Scheduler opens the tutoring calendar; ChemSIS opens the tutoring gradebook. None is nested in another.
// Contract testids: apps, app-cw, app-cs, app-sis.

import { h, mount, icon, appBar, appBarActions } from '../ui.js';
import { getUser } from '../lib/auth.js';
import { remove } from '../lib/storage.js';
import { clearAdminConfirmed } from '../lib/admin-session.js';
import { firstNameOf } from '../lib/greetings.js';
import { elementTile, symbolOf } from './home/parts.js';
import { SHELL } from './sis/copy.js';

export const styles = ['home', 'scheduler'];

export function render(root, ctx) {
  const user = getUser();
  const first = user ? firstNameOf(user) : '';
  const hr = new Date().getHours();
  const greeting = `Good ${hr < 12 ? 'morning' : hr < 18 ? 'afternoon' : 'evening'}${first ? `, ${first}` : ''}`;
  const lock = () => { remove('adminKey', 'session'); clearAdminConfirmed(); ctx.navigate('landing'); };

  const HREFS = { cw: '?admin=true&app=cw', cs: '?admin=true&app=cs', sis: '?admin=true&app=sis' };
  // `img` may be a [light, dark] pair: the mark that suits the theme is shown (.cs-lockup-light / .cs-lockup-dark in scheduler.css).
  const card = (id, img, title, sub, go) => h('a', { class: 'cs-app', href: HREFS[id], dataset: { testid: `app-${id}` },
    on: { click: (e) => { e.preventDefault(); go(); } } },
  ...(Array.isArray(img)
    ? [h('img', { class: 'cs-lockup-light', src: img[0], alt: '', width: 40, height: 56 }), h('img', { class: 'cs-lockup-dark', src: img[1], alt: '', width: 40, height: 56 })]
    : [h('img', { src: img, alt: '', width: 40, height: 56 })]),
  h('span', { class: 'cs-app__text' }, h('strong', {}, title), h('span', { class: 'cs-meta' }, sub)),
  icon('right', { size: 18, className: 'cs-app__go' }));

  mount(root, h('main', { class: 'home apps', dataset: { testid: 'apps' } },
    appBar({ tag: 'div', className: 'home-topbar',
      actions: appBarActions({ role: 'teacher', navigate: ctx.navigate,
        tools: h('button', { type: 'button', class: 'btn btn--subtle btn--sm', dataset: { testid: 'lock-admin' }, on: { click: lock } }, icon('logout', { size: 16 }), 'Lock') }) }),
    h('header', { class: 'home-header' },
      h('div', { class: 'home-avatar' }, user?.picture
        ? h('img', { class: 'home-avatar__img', src: user.picture, alt: '', referrerpolicy: 'no-referrer' })
        : elementTile(symbolOf(user?.name || user?.email || 'Teacher'), null, { className: 'el-tile--lg' })),
      h('div', { class: 'home-header__text' },
        h('h1', { class: 'home-greeting' }, greeting),
        h('p', { class: 'home-meta' }, user?.email ? `Teacher · ${user.email}` : 'Teacher')),
      h('span')),
    h('nav', { class: 'cs cs-apps cs-home-apps', 'aria-label': 'Apps' },
      card('cw', 'assets/brand/mark.png', 'ChemWorks', 'Tests, grading, classes and the question bank', () => ctx.navigate('admin')),
      card('cs', 'assets/brand/cs/cs-mark.svg', 'Chem Scheduler', 'Tutoring calendar, slots, bookings and time off', () => ctx.navigate('csadmin', { fromApps: true })),
      card('sis', ['assets/brand/sis/sis-mark.svg', 'assets/brand/sis/sis-mark-dark.svg'], 'ChemSIS', SHELL.appCardStaff, () => ctx.navigate('sis')))));
}
