// ChemistryWorks admin > At-risk students: students with repeated low scores (Tutoring policies decide how many, within how many
// assignments), their recent low tests, whether they have booked, and a Copy tutoring link button.
// Contract testids: atrisk-list, atrisk-copy.

import { h, mount, icon, toast } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { adminCall } from '../../lib/api.js';
import { adminKey } from '../../lib/admin-session.js';
import { fmtWhen } from '../../lib/cs-time.js';
import { stalledPanel } from '../admin/portfolio-admin.js';

export const schedulerLink = () => new URL('?view=scheduler', location.origin + location.pathname.replace(/[^/]*$/, '')).href;

export function renderAtRisk(host, ctx) {
  ensureCss('scheduler');
  ensureCss('portfolio');
  const body = h('div', {}, h('div', { class: 'cs-empty', 'aria-busy': 'true' }, 'Loading…'));
  mount(host, h('section', { class: 'cs csa' }, h('div', { class: 'csa-inner' },
    h('div', {}, h('h1', { 'data-view-title': '' }, 'At-risk students'),
      h('p', { class: 'cs-meta' }, 'Students with repeated F to D+ scores (or below the pass mark) in their recent assignments.')), body),
    stalledPanel(ctx)));
  adminCall('csAtRiskList', {}, { gasUrl: ctx.config.GAS_WEB_APP_URL, adminKey: adminKey() }).then((r) => {
    if (!host.isConnected) return;
    if (!r.ok) { mount(body, h('div', { class: 'cs-empty cs-panel' }, r.error === 'unknown_action' ? 'Update the Apps Script backend to see this list.' : 'Could not load the list. Try again later.')); return; }
    const list = r.data.students || [];
    if (!list.length) { mount(body, h('div', { class: 'cs-empty cs-panel', dataset: { testid: 'atrisk-list' } }, 'No at-risk students right now.')); return; }
    const copy = async () => {
      try { await navigator.clipboard.writeText(schedulerLink()); toast('Tutoring link copied', { type: 'success' }); } catch { toast(schedulerLink()); }
    };
    mount(body, h('div', { class: 'cs-panel csa-tablewrap' }, h('table', { class: 'cs-table', dataset: { testid: 'atrisk-list' } },
      h('thead', {}, h('tr', {}, ...['Student', 'Recent low scores', 'Tutoring', ''].map((x) => h('th', { scope: 'col' }, x || h('span', { class: 'sr-only' }, 'Actions'))))),
      h('tbody', {}, ...list.map((s) => h('tr', {},
        h('td', {}, s.name || s.email, h('div', { class: 'cs-meta' }, s.email)),
        h('td', {}, ...s.failed.map((f) => h('div', { class: 'cs-num' }, `${f.code} `, h('span', { class: 'cs-time' }, `${f.pct}%`)))),
        h('td', {}, s.bookedFor ? h('span', { class: 'cs-tag cs-tag--booked' }, `Booked ${fmtWhen(s.bookedFor)}`) : h('span', { class: 'cs-tag cs-tag--atrisk' }, 'Not booked')),
        h('td', { class: 'csa-actions' }, h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', dataset: { testid: 'atrisk-copy' }, on: { click: copy } },
          icon('copy', { size: 16 }), 'Copy tutoring link'))))))));
  });
}
