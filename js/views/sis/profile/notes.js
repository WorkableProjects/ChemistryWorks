// Tutor-only notes card: list (newest first), add, edit, delete. Backend: sisSaveNote { email, note, id? } / { id, delete: true } -> { notes }.
// Students never receive notes (the backend leaves them out of sisMyRecord); this card is staff only.
import { h, icon, toast, openModal } from '../../../ui.js';
import { PROFILE } from './copy.js';

const N = PROFILE.notes;

/** "teacher@school.org" -> "Teacher"; a name stays as it is. */
export function authorLabel(by) {
  const s = String(by || '').trim();
  if (!s) return '';
  if (s === 'ADMIN_KEY') return 'Admin';
  const local = s.includes('@') ? s.split('@')[0] : s;
  const first = local.replace(/[._-]+/g, ' ').trim().split(/\s+/)[0] || local;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

const whenText = (iso) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
};

/** @param {{ email: string, notes: Array, api: Function }} o  @returns {{ node: HTMLElement }} */
export function notesCard({ email, notes, api }) {
  let list = notes.slice();
  let editing = '';
  const card = h('section', { class: 'cs-card sis-notes', 'aria-labelledby': 'sis-notes-title', dataset: { testid: 'sis-notes' } });
  const listEl = h('ul', { class: 'sis-notes__list', dataset: { testid: 'sis-notes-list' } });
  const live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const ta = h('textarea', { class: 'cs-textarea', id: 'sis-note-text', maxlength: String(N.max), rows: '3', dataset: { testid: 'sis-note-input' }, 'aria-describedby': 'sis-note-help sis-note-count' });
  const counter = h('span', { id: 'sis-note-count', class: 'cs-meta sis-notes__count' });
  const saveBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--primary', dataset: { testid: 'sis-note-save' } }, N.save);
  const error = h('p', { class: 'sis-notes__error', role: 'alert', hidden: true, dataset: { testid: 'sis-note-error' } });

  const sorted = () => [...list].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const fail = (msg) => { error.textContent = msg; error.hidden = !msg; };
  const setCount = () => { counter.textContent = N.count(ta.value.length, N.max); };
  ta.addEventListener('input', () => { setCount(); fail(''); });

  async function send(body, failMsg) {
    const r = await api('sisSaveNote', body);
    if (r.result !== 'success') { fail(failMsg); return null; }
    api.forget?.();
    list = r.notes || [];
    return r;
  }

  function row(n) {
    const when = whenText(n.at);
    if (editing === n.id) {
      const eta = h('textarea', { class: 'cs-textarea', maxlength: String(N.max), rows: '3', 'aria-label': N.editFor(when), dataset: { testid: 'sis-note-edit-input' } }, n.note);
      eta.value = n.note;
      const save = h('button', { type: 'button', class: 'cs-btn cs-btn--primary cs-btn--sm', dataset: { testid: 'sis-note-edit-save' }, on: { click: async () => {
        const text = eta.value.trim();
        if (!text) { fail(N.empty); return; }
        save.disabled = true;
        const r = await send({ id: n.id, email, note: text }, N.failed);
        if (r) { editing = ''; live.textContent = N.saved; }
        paint();
      } } }, N.saveEdit);
      return h('li', { class: 'sis-notes__item sis-notes__item--editing' }, eta, h('div', { class: 'sis-notes__actions' }, save,
        h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', on: { click: () => { editing = ''; fail(''); paint(); } } }, N.cancel)));
    }
    return h('li', { class: 'sis-notes__item', dataset: { testid: 'sis-note', noteId: n.id } },
      h('p', { class: 'sis-notes__meta cs-meta' }, h('span', { class: 'sis-notes__by' }, authorLabel(n.by)), ' · ', h('span', {}, when)),
      h('p', { class: 'sis-notes__text', dataset: { testid: 'sis-note-text' } }, n.note),
      h('div', { class: 'sis-notes__actions' },
        h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', 'aria-label': N.editFor(when), dataset: { testid: 'sis-note-edit' }, on: { click: () => { editing = n.id; fail(''); paint(); } } }, icon('pencil', { size: 14 }), N.edit),
        h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', 'aria-label': N.delFor(when), dataset: { testid: 'sis-note-delete' }, on: { click: () => confirmDelete(n) } }, icon('trash', { size: 14 }), N.del)));
  }

  function confirmDelete(n) {
    openModal({ title: N.del, testid: 'sis-note-delete-modal', body: h('p', {}, N.confirmDelete), actions: [
      { label: N.cancel, variant: 'ghost', testid: 'sis-note-delete-cancel' },
      { label: N.confirmYes, variant: 'danger', testid: 'sis-note-delete-confirm', autofocus: true, onClick: async (close) => {
        const r = await send({ id: n.id, delete: true }, N.failedDelete);
        close();
        if (r) { live.textContent = N.deleted; toast(N.deleted, { type: 'info' }); }
        paint();
      } }] });
  }

  function paint() {
    const rows = sorted();
    listEl.replaceChildren(...(rows.length ? rows.map(row) : [h('li', { class: 'cs-meta sis-notes__none', dataset: { testid: 'sis-notes-none' } }, N.none)]));
  }

  saveBtn.addEventListener('click', async () => {
    const text = ta.value.trim();
    if (!text) { fail(N.empty); ta.focus(); return; }
    saveBtn.disabled = true; saveBtn.textContent = N.saving;
    const r = await send({ email, note: text }, N.failed);
    saveBtn.disabled = false; saveBtn.textContent = N.save;
    if (r) { ta.value = ''; setCount(); fail(''); live.textContent = N.saved; }
    paint();
  });

  card.append(
    h('h2', { class: 'sis-section-title', id: 'sis-notes-title' }, icon('lock', { size: 16 }), ' ', N.title),
    h('p', { class: 'cs-meta' }, N.helper), listEl,
    h('label', { class: 'sis-notes__label', for: 'sis-note-text' }, N.add), ta,
    h('div', { class: 'sis-notes__foot' }, counter, saveBtn), error, live);
  setCount();
  paint();
  return { node: card };
}
