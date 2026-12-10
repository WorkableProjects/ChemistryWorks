// Teacher side of the portfolio: the per-test corrections setting (builder), the corrections and reflections panel in the
// student overview, and the "growth stalled" list under At-risk students.
// Contract testids: corrections-setting, corrections-enabled, corrections-credit, student-corrections, corr-<id>, corr-credit-<id>,
// corr-approve-<id>, corr-reject-<id>, corr-note-<id>, student-reflections, growth-stalled, stalled-<email>.

import { h, mount, icon, toast } from '../../ui.js';
import { CONFIG } from '../../config.js';
import { adminKey } from '../../lib/admin-session.js';
import { ensureCss } from '../../lib/css-loader.js';
import { adminCorrections, adminReviewCorrection, adminReflections } from '../../lib/portfolio-api.js';
import { stalledStudents, creditFor, DEFAULT_PASSING } from '../../lib/portfolio.js';
import { field, switchEl, fmtDate } from './common.js';
import { resultsResource } from './data.js';
import { normalizeRow, STATUS } from './stats.js';
import { studentHref } from './hub/data.js';

const creds = () => ({ gasUrl: CONFIG.GAS_WEB_APP_URL, adminKey: adminKey() });
const REVIEW_ERRORS = { credit_too_high: 'That is more than this test allows.', not_found: 'This correction no longer exists. Reload.', invalid_credit: 'Enter a number of points, 0 or more.', unknown_action: 'Update the Apps Script backend (Portfolio.gs) to review corrections.' };

/** Builder control for `test.corrections = { enabled, maxCreditBack }`. `changed()` marks the test as edited. */
export function correctionsSetting(test, changed) {
  const c = () => { if (!test.corrections || typeof test.corrections !== 'object') test.corrections = { enabled: false, maxCreditBack: 50 }; return test.corrections; };
  const credit = h('input', { class: 'input', type: 'number', min: '0', max: '100', step: '5', value: c().maxCreditBack ?? 50, 'aria-label': 'Percent of missed points students can earn back',
    dataset: { testid: 'corrections-credit' }, on: { input: () => { const v = Number(credit.value); c().maxCreditBack = Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : 50; changed(); } } });
  const wrap = h('div', { class: 'stack', dataset: { testid: 'corrections-setting' } },
    switchEl({ label: 'Allow test corrections', hint: 'After you release a result, students explain each missed question and you give back part of the points.', checked: c().enabled === true, testid: 'corrections-enabled',
      onChange: (v) => { c().enabled = v; credit.disabled = !v; changed(); } }),
    field('Points students can earn back (%)', credit, 'Of the points missed on each corrected question. Needs the published test.'));
  credit.disabled = c().enabled !== true;
  return wrap;
}

/** Corrections and reflections for one student. Loads itself; returns the element. */
export function correctionsPanel(ctx, email) {
  const host = h('div', { class: 'stack' });
  const el = h('section', { class: 'as-card', dataset: { testid: 'student-corrections' } }, h('h3', { class: 'as-h' }, 'Corrections and reflections'), host);
  let alive = true;
  ensureCss('portfolio');
  const note = (t) => h('p', { class: 'muted' }, t);

  function item(c, settings, repaint) {
    const max = creditFor([{ pointsPossible: c.pointsPossible, pointsEarned: c.pointsEarned }], (settings[c.testCode] || { maxCreditBack: 50 }).maxCreditBack);
    const credit = h('input', { class: 'input', type: 'number', min: '0', max: String(max), step: '0.25', value: c.status === 'approved' ? c.creditPoints : max, 'aria-label': `Points to give back for question ${c.questionId}`, dataset: { testid: `corr-credit-${c.id}` } });
    const tnote = h('input', { class: 'input', maxlength: 500, placeholder: 'Note to the student (optional)', 'aria-label': `Note for question ${c.questionId}`, value: c.teacherNote || '', dataset: { testid: `corr-note-${c.id}` } });
    const err = h('p', { class: 'field-error', role: 'alert' });
    const decide = async (status) => {
      err.textContent = '';
      const r = await adminReviewCorrection({ ...creds(), id: c.id, status, creditPoints: status === 'approved' ? Number(credit.value) : undefined, note: tnote.value });
      if (!r.ok) { err.textContent = REVIEW_ERRORS[r.error] || (/^unknown_action/.test(r.error) ? REVIEW_ERRORS.unknown_action : 'Could not save this review.'); return; }
      toast(status === 'approved' ? 'Correction approved' : status === 'rejected' ? 'Correction not accepted' : 'Review cleared', { type: 'success' });
      repaint();
    };
    const pending = c.status === 'pending';
    return h('li', { class: 'pf-admin__item', dataset: { testid: `corr-${c.id}`, status: c.status } },
      h('div', { class: 'pf-admin__row' }, h('span', { class: 'as-tile' }, c.testCode), h('strong', {}, `Question ${c.questionId}`),
        h('span', { class: `pill ${c.status === 'approved' ? 'pill--success' : ''}`.trim() }, c.status === 'approved' ? `Approved, +${c.creditPoints}` : c.status === 'rejected' ? 'Not accepted' : 'Waiting for review'),
        h('span', { class: 'faint' }, fmtDate(c.submittedAt))),
      c.questionText ? h('p', { class: 'muted' }, c.questionText) : null,
      h('p', {}, h('span', { class: 'field__label' }, 'Student explanation'), ' ', c.explanation),
      h('p', { class: 'faint' }, `${c.pointsEarned} of ${c.pointsPossible} points earned. Up to ${max} back.`),
      h('div', { class: 'pf-admin__row' },
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Points back'), credit), h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Note'), tnote),
        h('button', { type: 'button', class: 'btn btn--primary btn--sm', dataset: { testid: `corr-approve-${c.id}` }, on: { click: () => decide('approved') } }, icon('check', { size: 14 }), c.status === 'approved' ? 'Update credit' : 'Approve'),
        h('button', { type: 'button', class: 'btn btn--ghost btn--sm', dataset: { testid: `corr-reject-${c.id}` }, on: { click: () => decide('rejected') } }, 'Do not accept'),
        !pending ? h('button', { type: 'button', class: 'btn btn--ghost btn--sm', on: { click: () => decide('pending') } }, 'Reopen') : null),
      err);
  }

  async function load() {
    const [c, r] = await Promise.all([adminCorrections({ ...creds(), email }), adminReflections({ ...creds(), email })]);
    if (!alive) return;
    if (!c.ok && !r.ok) {
      mount(host, note(/^unknown_action/.test(c.error || '') ? REVIEW_ERRORS.unknown_action : 'Could not load corrections.'));
      return;
    }
    const list = c.ok ? c.data.corrections : [];
    const settings = c.ok ? c.data.settings || {} : {};
    const refl = r.ok ? r.data.reflections : [];
    mount(host,
      list.length ? h('ul', { class: 'pf-admin', dataset: { testid: 'student-corrections-list' } }, list.map((x) => item(x, settings, load))) : note('No corrections sent.'),
      h('div', { dataset: { testid: 'student-reflections' } }, h('h4', { class: 'as-h' }, 'Reflections'),
        refl.length ? h('ul', { class: 'as-list' }, refl.map((x) => h('li', {}, h('span', { class: 'as-tile' }, x.testCode), ' ', x.text, h('span', { class: 'faint' }, ` ${fmtDate(x.updatedAt)}`)))) : note('No reflections yet.')));
  }
  mount(host, note('Loading'));
  load().catch(() => { if (alive) mount(host, note('Could not load corrections.')); });
  el.cleanup = () => { alive = false; };
  return el;
}

/**
 * "Growth stalled": students whose last four scores are flat or falling and below the pass mark. Computed in the browser
 * from the results the Sheet already returns. Returns the element; fills itself.
 */
export function stalledPanel(ctx) {
  const host = h('div', {}, h('p', { class: 'cs-meta', 'aria-busy': 'true' }, 'Loading'));
  const el = h('section', { class: 'csa-inner', dataset: { testid: 'growth-stalled' } },
    h('div', {}, h('h2', { class: 'csa-h2' }, 'Growth has stalled'),
      h('p', { class: 'cs-meta' }, `Students whose last four scores are flat or falling and below the pass mark (${DEFAULT_PASSING}% unless a test sets its own).`)), host);
  resultsResource().get().then((data) => {
    const rows = ((data && data.rows) || []).map(normalizeRow).filter((r) => r.status !== STATUS.EXTRA);
    const list = stalledStudents(rows);
    if (!el.isConnected && !host.isConnected) return;
    if (!list.length) { mount(host, h('div', { class: 'cs-empty cs-panel', dataset: { testid: 'stalled-empty' } }, 'No students with stalled growth right now.')); return; }
    mount(host, h('div', { class: 'cs-panel csa-tablewrap' }, h('table', { class: 'cs-table', dataset: { testid: 'stalled-list' } },
      h('thead', {}, h('tr', {}, ['Student', 'Last four scores', 'Trend', ''].map((x) => h('th', { scope: 'col' }, x || h('span', { class: 'sr-only' }, 'Actions'))))),
      h('tbody', {}, list.map((s) => h('tr', { dataset: { testid: `stalled-${s.email}` } },
        h('td', {}, s.name, h('div', { class: 'cs-meta' }, s.email)),
        h('td', {}, s.scores.map((x) => `${Math.round(x)}%`).join(', ')),
        h('td', {}, `${s.slope > 0 ? '+' : ''}${s.slope} points per test`),
        h('td', { class: 'csa-actions' }, h('a', { class: 'cs-btn cs-btn--secondary cs-btn--sm', href: studentHref(s.email), dataset: { studentName: s.name } }, 'Open student'))))))));
  }).catch(() => mount(host, h('div', { class: 'cs-empty cs-panel' }, 'Could not load results.')));
  return el;
}
