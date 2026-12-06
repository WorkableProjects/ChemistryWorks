// Repeated-failure pop-up (plan §11): shown on the student home once per new at-risk result, dismissible.
import { h } from '../../ui.js';
import { load, save } from '../../lib/storage.js';
import { csStudentCall } from '../../lib/api.js';

export async function maybePromptTutoring(root, ctx) {
  if (!ctx.config.GAS_WEB_APP_URL) return;
  const r = await csStudentCall('csMyAtRisk', {}, { gasUrl: ctx.config.GAS_WEB_APP_URL });
  if (!r.ok || !r.data.atRisk || !root.isConnected || load('cs:atRiskSeen', '') === r.data.latestId) return;
  const seen = () => save('cs:atRiskSeen', r.data.latestId);
  const dlg = h('dialog', { class: 'cs cs-dialog', 'aria-labelledby': 'cs-risk-title', dataset: { testid: 'atrisk-prompt' } },
    h('div', { class: 'cs-dialog__body' },
      h('h2', { class: 'cs-dialog__title', id: 'cs-risk-title' }, 'A tutoring session could help'),
      h('p', {}, 'You\'ve struggled on a few assignments. A peer tutor can go over them with you this week.')),
    h('div', { class: 'cs-dialog__foot' },
      h('button', { type: 'button', class: 'cs-btn cs-btn--ghost', on: { click: () => { seen(); dlg.close(); } } }, 'Not now'),
      h('button', { type: 'button', class: 'cs-btn cs-btn--primary', dataset: { testid: 'atrisk-book' }, on: { click: () => { seen(); dlg.close(); ctx.navigate('scheduler'); } } }, 'Book tutoring')));
  // Saved on click as well as on close: the close event runs a task later, after a quick reload could have started.
  dlg.addEventListener('cancel', seen);
  dlg.addEventListener('close', () => { seen(); dlg.remove(); });
  root.append(dlg);
  dlg.showModal();
}
