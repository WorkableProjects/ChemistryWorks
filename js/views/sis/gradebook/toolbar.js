// Editing toolbar under the filter bar (docs/old/v9-sis-ui-plan.md 9.4, 11.2): Undo, Redo, Score details, the save status, and the
// short messages the keyboard actions give back ("Filled 5 blank cells"). `sis-save-status` is a polite live region; the error line
// is an alert so a rejected entry is heard at once.
import { h, icon } from '../../../ui.js';
import { GB } from './copy.js';

const S = GB.edit.status;

export function createToolbar({ editor, onUndo, onRedo, onDetails, onRetry, onReview }) {
  const undo = h('button', { type: 'button', class: 'btn btn--ghost btn--sm sis-edit__btn', dataset: { testid: 'sis-undo' }, on: { click: () => onUndo() } }, icon('undo', { size: 16 }), h('span', {}, GB.edit.undo));
  const redo = h('button', { type: 'button', class: 'btn btn--ghost btn--sm sis-edit__btn', dataset: { testid: 'sis-redo' }, on: { click: () => onRedo() } }, icon('redo', { size: 16 }), h('span', {}, GB.edit.redo));
  const details = h('button', { type: 'button', class: 'btn btn--ghost btn--sm sis-edit__btn sis-edit__details', dataset: { testid: 'sis-details' }, on: { click: () => onDetails() } }, icon('info', { size: 16 }), h('span', {}, GB.edit.details));
  const text = h('span', { class: 'sis-save__text', dataset: { testid: 'sis-save-text' } });
  const action = h('button', { type: 'button', class: 'btn btn--ghost btn--sm sis-save__act', hidden: true, dataset: { testid: 'sis-save-action' } });
  const status = h('p', { class: 'sis-save', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sis-save-status', state: 'saved' } }, text, action);
  const sayEl = h('p', { class: 'sis-edit__say cs-meta', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sis-say' } });
  const errEl = h('p', { class: 'sis-edit__err', id: 'sis-gb-err', role: 'alert', dataset: { testid: 'sis-say-error' } });
  const el = h('div', { class: 'sis-edit', role: 'toolbar', 'aria-label': GB.edit.toolbar, dataset: { testid: 'sis-edit-toolbar' } },
    h('div', { class: 'sis-edit__btns' }, undo, redo, details), status, sayEl, errEl);
  let timer = null;
  let actionFn = null;
  action.addEventListener('click', () => actionFn && actionFn());

  function sync() {
    const s = editor ? editor.status() : { state: 'saved' };
    const n = s.waiting + s.saving;
    let msg = S.saved, act = null;
    switch (s.state) {
      case 'saving': msg = S.saving; break;
      case 'waiting': msg = S.waiting(s.waiting); break;
      case 'failed': msg = S.failed(s.failed); act = [S.retry, onRetry]; break;
      case 'offline': msg = `${S.offline} ${S.waiting(s.failed + n)}.`; act = [S.retry, onRetry]; break;
      case 'conflict': msg = S.conflict(s.conflict); act = [S.review, onReview]; break;
      default: break;
    }
    if (text.textContent !== msg) text.textContent = msg;
    status.dataset.state = s.state;
    action.hidden = !act;
    if (act) { action.textContent = act[0]; actionFn = act[1]; } else actionFn = null;
    undo.disabled = !editor || !editor.canUndo();
    redo.disabled = !editor || !editor.canRedo();
    const ul = editor && editor.nextUndoLabel(), rl = editor && editor.nextRedoLabel();
    undo.title = ul ? `${GB.edit.undo}: ${ul}` : GB.edit.undo;
    redo.title = rl ? `${GB.edit.redo}: ${rl}` : GB.edit.redo;
  }
  const clearLater = () => { clearTimeout(timer); timer = setTimeout(() => { sayEl.textContent = ''; errEl.textContent = ''; }, 8000); };
  return {
    el, sync,
    say(msg) { errEl.textContent = ''; sayEl.textContent = ''; setTimeout(() => { sayEl.textContent = msg; }, 20); clearLater(); },
    sayError(msg) { sayEl.textContent = ''; errEl.textContent = ''; setTimeout(() => { errEl.textContent = msg; }, 20); clearLater(); },
    destroy() { clearTimeout(timer); },
  };
}
