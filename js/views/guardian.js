// Guardian page (?view=guardian&t=<token>): a read-only summary for a parent or guardian, no sign-in. The signed, expiring token in
// the link is the credential; the backend returns only the one student's summary. ?unsubscribe=1 asks before stopping the emails.
// Contract testids: guardian, guardian-summary, guardian-error, guardian-unsubscribe, guardian-unsubscribed, guardian-stop.

import { h, mount, icon, brandLogo } from '../ui.js';
import { ensureCss } from '../lib/css-loader.js';
import { digestModel, formatDay } from '../lib/guardian-digest.js';
import { guardianSummary, guardianUnsubscribe, friendlyError } from '../lib/guardian-api.js';

/** Stylesheets this view needs; app.js loads them before the first render (js/lib/css-loader.js). */
export const styles = ['guardians'];

/** The digest as DOM (the guardian page and the teacher's preview use the same one). `level` is the title's heading level. */
export function digestNode(model, { level = 1, testid } = {}) {
  return h('div', { class: 'gd-digest', dataset: { testid, lang: model.language } },
    h(`h${level}`, { class: 'gd-digest__title' }, model.title),
    h('p', { class: 'gd-digest__intro' }, model.intro),
    model.sections.map((sec) => h('section', { dataset: { section: sec.id } },
      h(`h${level + 1}`, {}, sec.heading),
      sec.items.length ? h('ul', {}, sec.items.map((i) => h('li', {}, i))) : h('p', { class: 'gd-digest__empty' }, sec.empty))));
}

const CHROME = {
  en: { loading: 'Loading the summary', until: 'This link works until', stop: 'Stop these emails', back: 'See the summary', unsubTitle: 'Stop these emails?',
    unsubText: 'You will no longer get progress updates for this student. The school can still reach you in other ways.', unsubBtn: 'Stop emails', done: 'You will not get these emails any more.' },
  es: { loading: 'Cargando el resumen', until: 'Este enlace funciona hasta el', stop: 'Dejar de recibir estos correos', back: 'Ver el resumen', unsubTitle: '¿Dejar de recibir estos correos?',
    unsubText: 'Ya no recibirá informes de progreso de este estudiante. La escuela puede comunicarse con usted de otras formas.', unsubBtn: 'Dejar de recibir', done: 'Ya no recibirá estos correos.' },
};

export function render(root, ctx) {
  ensureCss('guardians');
  const sp = new URLSearchParams(location.search);
  const token = sp.get('t') || '';
  const gasUrl = ctx.config.GAS_WEB_APP_URL;
  let alive = true;
  let language = 'en';
  let asking = sp.get('unsubscribe') === '1';
  let summary = null;
  let expiresAt = '';

  const card = h('div', { class: 'gp-card', dataset: { testid: 'guardian-card' } });
  const foot = h('div', { class: 'gp-foot' });
  mount(root, h('main', { class: 'gp', dataset: { testid: 'guardian' } },
    h('div', {}, brandLogo('wordmark', { alt: 'ChemistryWorks' })), card, foot));

  const t = (k) => CHROME[language][k];
  const problem = (code) => {
    mount(card, h('div', { class: 'gp-state', dataset: { testid: 'guardian-error' } }, h('h1', {}, 'This page cannot open'), h('p', {}, friendlyError(code) || 'Something went wrong. Try again in a moment.')));
    mount(foot);
  };

  async function load() {
    if (!token) return problem('invalid_token');
    if (!gasUrl) return problem('unknown_action');
    mount(card, h('p', { role: 'status', 'aria-busy': 'true' }, t('loading')));
    const r = await guardianSummary(token, { gasUrl });
    if (!alive) return;
    if (!r.ok) return problem(r.error || r.data?.error);
    summary = r.data.summary;
    expiresAt = r.data.expiresAt || '';
    language = summary.language === 'es' ? 'es' : 'en';
    paint();
  }

  function paint() {
    if (!alive) return;
    if (asking) return paintUnsubscribe();
    if (!summary) return undefined;
    mount(card, digestNode(digestModel(summary), { level: 1, testid: 'guardian-summary' }));
    mount(foot,
      expiresAt ? h('span', {}, `${t('until')} ${formatDay(expiresAt.slice(0, 10), language)}.`) : null,
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'guardian-stop' }, on: { click: () => { asking = true; paint(); } } }, t('stop')));
    return undefined;
  }

  function paintUnsubscribe() {
    const msg = h('p', { role: 'status', 'aria-live': 'polite', dataset: { testid: 'guardian-unsubscribed' } });
    const btn = h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'guardian-unsubscribe' }, on: { click: async () => {
      btn.disabled = true;
      const r = await guardianUnsubscribe(token, { gasUrl });
      if (!alive) return;
      if (!r.ok) { btn.disabled = false; msg.textContent = friendlyError(r.error || r.data?.error) || 'Something went wrong. Try again in a moment.'; msg.dataset.testid = 'guardian-error'; return; }
      msg.textContent = t('done');
      msg.dataset.testid = 'guardian-unsubscribed';
      btn.hidden = true;
    } } }, icon('check', { size: 16 }), t('unsubBtn'));
    mount(card, h('div', { class: 'gp-state' }, h('h1', {}, t('unsubTitle')), h('p', {}, t('unsubText')),
      h('div', { class: 'gd-actions' }, btn, h('button', { class: 'btn btn--ghost', type: 'button', on: { click: () => { asking = false; if (summary) paint(); else load(); } } }, t('back'))), msg));
    mount(foot);
  }

  if (asking) paintUnsubscribe();
  else load();
  return () => { alive = false; };
}
