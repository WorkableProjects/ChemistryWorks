// Landing for signed-out visitors, in the Night Lab system (docs/design-system/chemistryworks-site.md): an X-style split with the
// claim and the sign-in card (Google, or demo sign-in) on the left and the hollow-line flask on the right. Follows light/dark.
// Signed-in students get the home screen.

import { h, mount, icon, toast, renderMath, themeControl, brandLogo } from '../ui.js';
import { getUser, renderGoogleButton, googleConfigured, demoAllowed, demoSignIn } from '../lib/auth.js';
import { SITE_VERSION } from '../version.js';
import { load, save } from '../lib/storage.js';
import * as home from './home/index.js';
import { flaskOutline } from './parts/flask-outline.js';

function signInCard(ctx, params) {
  const { config } = ctx;
  const err = h('p', { class: 'field-error', id: 'signin-error', role: 'alert', dataset: { testid: 'signin-error' } });
  const showError = (m) => { err.textContent = m; };
  const body = [];

  if (googleConfigured(config)) {
    const slot = h('div', { class: 'gsi-slot', dataset: { testid: 'google-signin' } });
    body.push(slot);
    renderGoogleButton(slot, config, { onError: showError });
  } else if (demoAllowed(config)) {
    const name = h('input', { class: 'input', name: 'name', placeholder: 'Full name', autocomplete: 'name', dataset: { testid: 'demo-name' } });
    const email = h('input', { class: 'input', name: 'email', type: 'email', placeholder: 'Email address', autocomplete: 'email', dataset: { testid: 'demo-email' } });
    body.push(
      h('form', { class: 'stack', on: { submit: (e) => {
        e.preventDefault();
        name.removeAttribute('aria-invalid'); email.removeAttribute('aria-invalid');
        try { demoSignIn(name.value, email.value); } catch (ex) {
          const bad = /name/i.test(ex.message) ? name : email;
          bad.setAttribute('aria-invalid', 'true'); bad.setAttribute('aria-describedby', 'signin-error'); bad.focus();
          showError(ex.message);
        }
      } } },
        h('div', { class: 'notice notice--info' }, icon('info'), h('span', {}, 'Demo sign-in: Google Sign-In is not configured on this site yet.')),
        name, email,
        h('button', { class: 'site-btn site-btn--lg site-btn--block', type: 'submit', dataset: { testid: 'demo-signin' } }, 'Continue'),
      ),
    );
  } else {
    body.push(h('div', { class: 'notice notice--error' }, icon('alert'), h('span', {}, 'Sign-in is not configured. Ask your teacher for help.')));
  }

  // Role entry: students sign in here; admins (teachers and tutors) go to the admin panel.
  // Workable Launcher (issue #129): Google sign-in does not work in the Launcher app, so it signs in with a one-time code
  // made in Settings > Workable Launcher on the website. Loaded on open so the sign-in screen stays light.
  let launcherBox = null;
  if (googleConfigured(config) && config.GAS_WEB_APP_URL) {
    const slot = h('div');
    // Teachers (Admin tab) go on to the admin panel once signed in; students get their home.
    const done = () => { if (load('signinRole', 'student') === 'admin') location.href = '?admin=true'; else location.reload(); };
    const box = h('details', { class: 'signin-launcher', dataset: { testid: 'signin-launcher' }, on: { toggle: () => {
      if (!box.open || slot.childElementCount) return;
      import('./launcher-signin.js').then((m) => slot.replaceChildren(m.codeEntryForm({ compact: true, onDone: done })));
    } } }, h('summary', {}, 'Using the Workable Launcher? Sign in with a code'), slot);
    launcherBox = box;
  }
  const studentPane = h('div', { class: 'stack signin-pane', id: 'signin-pane-student', role: 'tabpanel', 'aria-labelledby': 'role-student' },
    h('p', { class: 'muted' }, 'Students sign in here. Your name and email are attached to your work automatically.'), ...body, err);
  const otherPane = (id, text, href, label) => h('div', { class: 'stack signin-pane', id: `signin-pane-${id}`, role: 'tabpanel', 'aria-labelledby': `role-${id}`, hidden: true },
    h('p', { class: 'muted' }, text), h('a', { class: 'site-btn site-btn--lg site-btn--block', href, dataset: { testid: `role-go-${id}` } }, label, icon('right', { size: 18 })));
  const panes = [studentPane,
    otherPane('admin', 'Teachers and tutors sign in here. Teachers build tests, grade and open Chem Scheduler. Tutors go straight to Chem Scheduler.', '?admin=true', 'Open the admin panel')];
  const roles = [['student', 'Student'], ['admin', 'Admin']];
  const lastRole = load('signinRole', 'student') === 'admin' ? 'admin' : 'student'; // the tab used last time
  const startAt = params.code ? 0 : roles.findIndex(([id]) => id === lastRole);
  const roleTabs = h('div', { class: 'seg signin-roles', role: 'tablist', 'aria-label': 'I am a' }, ...roles.map(([id, label], i) => h('button', {
    type: 'button', class: 'seg__btn', role: 'tab', id: `role-${id}`, 'aria-selected': String(i === startAt), 'aria-controls': `signin-pane-${id}`, tabindex: i === startAt ? '0' : '-1', dataset: { testid: `role-${id}` },
    on: {
      click: (e) => pick(e.currentTarget),
      keydown: (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; e.preventDefault(); const tabs = [...roleTabs.children]; const n = tabs[(tabs.indexOf(e.currentTarget) + d + tabs.length) % tabs.length]; pick(n); n.focus(); },
    } }, label)));
  function pick(tab) {
    [...roleTabs.children].forEach((t) => { const on = t === tab; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; });
    panes.forEach((p) => { p.hidden = p.id !== tab.getAttribute('aria-controls'); });
    save('signinRole', tab.id === 'role-admin' ? 'admin' : 'student');
  }
  panes.forEach((p, i) => { p.hidden = i !== startAt; });
  const whatsNew = h('button', { type: 'button', class: 'link-btn', dataset: { testid: 'landing-whatsnew' },
    on: { click: () => import('./changelog.js').then((m) => m.openChangelog()) } }, "What's new");
  return h('section', { class: 'card signin-card', dataset: { testid: 'signin-card' } },
    h('h2', { class: 'card__title' }, params.code ? `Sign in to begin ${params.code}` : 'Sign in'),
    params.code ? null : roleTabs,
    ...panes,
    launcherBox,
    h('p', { class: 'site-version' }, h('span', { dataset: { testid: 'site-version' } }, `v${SITE_VERSION}`), ' · ', whatsNew),
  );
}

/** Signed-in students get the home screen, so they need its stylesheets; the sign-in screen needs the Night Lab sheets (landing.css is always loaded). */
export function styles() {
  return getUser() ? home.styles : ['site-tokens', 'site'];
}

/** The flask loops (a glint, bubbles, a swaying molecule), so it gets a pause button. */
function pauseButton() {
  const pauseIcon = icon('pause', { size: 14 }), playIcon = icon('play', { size: 14 });
  playIcon.setAttribute('hidden', '');
  const btn = h('button', { type: 'button', class: 'landing__pause', 'aria-pressed': 'false', 'aria-label': 'Pause the flask animation', dataset: { testid: 'landing-pause' },
    on: { click: () => {
      const host = btn.closest('[data-pausable]');
      const paused = !host.hasAttribute('data-paused');
      host.toggleAttribute('data-paused', paused);
      btn.setAttribute('aria-pressed', String(paused));
      btn.setAttribute('aria-label', paused ? 'Play the flask animation' : 'Pause the flask animation');
      pauseIcon.toggleAttribute('hidden', paused); playIcon.toggleAttribute('hidden', !paused);
    } } }, pauseIcon, playIcon);
  return btn;
}

export function render(root, ctx, params = {}) {
  const user = getUser();
  if (user) return home.render(root, ctx, params); // The student home replaces this screen
  const main = h('main', { class: 'landing site site--follow-theme', dataset: { pausable: '' } },
    h('div', { class: 'landing__topbar' },
      h('a', { href: '?admin=true', class: 'theme-ctl__btn', title: 'Teacher / admin', 'aria-label': 'Teacher / admin panel', dataset: { testid: 'admin-link' } }, icon('home')),
      themeControl()),
    h('div', { class: 'landing__grid' },
      h('div', { class: 'landing__copy' },
        h('div', { class: 'landing__brand', dataset: { testid: 'landing-logo' } }, brandLogo('wordmark')),
        h('h1', { class: 'landing__title' }, 'Chemistry, worked out.'),
        h('p', { class: 'landing__intro' }, 'Tests, practice games, tutoring and grades, with one school Google sign-in.'),
        h('div', { class: 'landing__panel' }, signInCard(ctx, params))),
      h('div', { class: 'landing__art', 'aria-hidden': 'true' }, flaskOutline())),
    pauseButton(),
    h('footer', { class: 'landing__footer' }, h('span', {}, '© ChemistryWorks')),
  );
  mount(root, main);
  renderMath(root);
  if (params.error) toast(params.error, { type: 'error' });
  const focusEl = root.querySelector('[data-testid="demo-name"]');
  // Autofocus only if the user hasn't already focused something (or a modal, e.g. the admin gate, is open).
  setTimeout(() => {
    const active = document.activeElement;
    const idle = !active || active === document.body || active.matches('h1, h2');
    if (idle && !document.querySelector('#modal-root .modal-overlay')) focusEl?.focus();
  }, 60);
}
