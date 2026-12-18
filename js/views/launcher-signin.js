// Settings > Workable Launcher (issue #129). Google sign-in does not work inside the Workable Launcher (macOS app),
// so the Launcher signs in with a one-time code instead:
//  - signed in with Google: make a code here and type it into the Launcher (its Settings, or this site's sign-in card
//    when it is open in the Launcher). Also lists the devices signed in this way, each with Sign out.
//  - signed out (e.g. inside the Launcher): type a code made on another device to sign in here.
//  - signed in with a code (inside the Launcher): the devices list and Sign out.
// Testids: launcher-modal, launcher-make-code, launcher-code, launcher-copy, launcher-devices, launcher-code-input,
// launcher-redeem, launcher-error.

import { h, icon, openModal, toast } from '../ui.js';
import { getUser } from '../lib/auth.js';
import { createCode, redeemCode, listDevices, signOutDevice, launcherErrorText } from '../lib/launcher.js';

const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/** The "enter a code" form. onDone() runs after a successful sign-in. */
export function codeEntryForm({ onDone, compact = false } = {}) {
  const err = h('p', { class: 'field-error', role: 'alert', dataset: { testid: 'launcher-error' } });
  const input = h('input', { class: 'input launcher-code-input', name: 'launcher-code', placeholder: 'ABCD-EFGH', autocomplete: 'one-time-code', autocapitalize: 'characters', spellcheck: 'false',
    maxlength: '12', 'aria-label': 'Sign-in code', dataset: { testid: 'launcher-code-input' } });
  const go = h('button', { class: compact ? 'site-btn site-btn--block' : 'btn btn--primary', type: 'submit', dataset: { testid: 'launcher-redeem' } }, 'Sign in with code');
  return h('form', { class: 'stack launcher-form', on: { submit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    const code = input.value.replace(/[^A-Za-z0-9]/g, '');
    if (code.length !== 8) { err.textContent = 'Codes have 8 letters and numbers, like ABCD-EFGH.'; input.focus(); return; }
    go.disabled = true;
    const r = await redeemCode(code);
    go.disabled = false;
    if (!r.ok) { err.textContent = launcherErrorText(r.error); input.focus(); return; }
    toast(`Signed in as ${r.data.user.email}`, { type: 'success' });
    onDone?.(r.data.user);
  } } },
  h('label', { class: 'stack launcher-form__field' }, h('span', { class: 'muted' }, 'Sign-in code'), input), go, err);
}

function devicesList(user) {
  const box = h('div', { class: 'stack launcher-devices', dataset: { testid: 'launcher-devices' } }, h('p', { class: 'muted' }, 'Loading signed-in devices…'));
  const load = async () => {
    const r = await listDevices();
    if (!r.ok) { box.replaceChildren(h('p', { class: 'muted' }, launcherErrorText(r.error))); return; }
    const list = r.data.devices || [];
    if (!list.length) { box.replaceChildren(h('p', { class: 'muted' }, 'No devices are signed in with a code.')); return; }
    box.replaceChildren(h('h3', { class: 'launcher-devices__title' }, 'Signed in with a code'),
      h('ul', { class: 'launcher-devices__list' }, list.map((d) => h('li', { class: 'launcher-device' },
        icon('monitor', { size: 16 }),
        h('span', { class: 'launcher-device__text' }, h('strong', {}, d.device + (d.current ? ' (this device)' : '')),
          h('span', { class: 'muted' }, `Signed in ${when(d.createdAt)} · last used ${when(d.lastUsedAt)}`)),
        h('button', { type: 'button', class: 'btn btn--ghost btn--sm', on: { click: async (e) => {
          e.currentTarget.disabled = true;
          if (d.current && user.launcher) { const { signOut } = await import('../lib/auth.js'); signOut(); location.reload(); return; }
          const s = await signOutDevice({ id: d.id });
          if (!s.ok) toast(launcherErrorText(s.error), { type: 'error' });
          load();
        } } }, 'Sign out')))));
  };
  load();
  return box;
}

function makeCodePane() {
  const out = h('div', { class: 'launcher-code', 'aria-live': 'polite' });
  const err = h('p', { class: 'field-error', role: 'alert', dataset: { testid: 'launcher-error' } });
  let timer = null;
  const btn = h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'launcher-make-code' }, on: { click: async () => {
    err.textContent = '';
    btn.disabled = true;
    const r = await createCode();
    btn.disabled = false;
    if (!r.ok) { err.textContent = launcherErrorText(r.error); return; }
    const { code } = r.data;
    const end = Date.now() + (Number(r.data.expiresIn) || 600) * 1000;
    const left = h('span', { class: 'muted' });
    clearInterval(timer);
    const tick = () => {
      const s = Math.max(0, Math.round((end - Date.now()) / 1000));
      left.textContent = s ? `Works once. Expires in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.` : 'This code expired. Make a new one.';
      if (!s || !out.isConnected) clearInterval(timer);
    };
    timer = setInterval(tick, 1000);
    tick();
    out.replaceChildren(
      h('div', { class: 'launcher-code__row' },
        h('output', { class: 'launcher-code__value', dataset: { testid: 'launcher-code' } }, code),
        h('button', { type: 'button', class: 'btn btn--ghost btn--sm', dataset: { testid: 'launcher-copy' },
          on: { click: async () => toast(await copy(code) ? 'Code copied' : 'Could not copy. Type the code instead.', { type: 'info' }) } }, icon('copy', { size: 16 }), 'Copy')),
      left);
    btn.textContent = 'Make a new code';
  } } }, icon('key', { size: 16 }), 'Make a sign-in code');
  return h('div', { class: 'stack' }, btn, out, err);
}

export function openLauncherSignIn() {
  const user = getUser();
  const google = user && user.provider === 'google';
  let body;
  if (google && !user.launcher) {
    body = h('div', { class: 'stack launcher-modal' },
      h('p', {}, 'Google sign-in does not work in the Workable Launcher app. Make a one-time code here, then type it into the Launcher (Settings, or the sign-in card) to sign in as ', h('strong', {}, user.email), '.'),
      h('p', { class: 'muted' }, 'The Launcher stays signed in until you sign it out here or do not use it for 90 days. Never share a code.'),
      makeCodePane(),
      devicesList(user));
  } else if (google) {
    body = h('div', { class: 'stack launcher-modal' },
      h('p', {}, 'This device is signed in as ', h('strong', {}, user.email), ' with a sign-in code.'),
      devicesList(user));
  } else {
    let close = () => {};
    body = h('div', { class: 'stack launcher-modal' },
      h('p', {}, 'Using the Workable Launcher? Sign in on the ChemistryWorks website with Google, open Settings > Workable Launcher, make a code and type it here.'),
      codeEntryForm({ onDone: () => { close(); location.reload(); } }));
    const m = openModal({ title: 'Workable Launcher', body, testid: 'launcher-modal', actions: [{ label: 'Close' }] });
    close = m && m.close ? m.close : close;
    return m;
  }
  return openModal({ title: 'Workable Launcher', body, testid: 'launcher-modal', actions: [{ label: 'Close', variant: 'primary', autofocus: true }] });
}
