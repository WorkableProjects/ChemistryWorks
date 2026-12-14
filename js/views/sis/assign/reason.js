// "Why change the ChemWorks score?": a small dialog that resolves to the reason text, or null when cancelled.
import { h, openModal } from '../../../ui.js';
import { ASSIGN } from './copy.js';

const S = ASSIGN.scoring;

export function askReason() {
  return new Promise((resolve) => {
    let value = null;
    const uid = Math.random().toString(36).slice(2, 7);
    const err = h('p', { class: 'field-error', id: `reason-err-${uid}`, dataset: { testid: 'sis-reason-error' } });
    const input = h('input', { type: 'text', class: 'input', id: `reason-${uid}`, maxlength: '300', autocomplete: 'off', 'aria-describedby': `reason-hint-${uid} reason-err-${uid}`, dataset: { testid: 'sis-reason-input' } });
    const submit = () => {
      const v = input.value.trim();
      if (!v) { err.textContent = S.reasonError; input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
      value = v;
      modal.close();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    const body = h('div', { class: 'sis-reasondlg' },
      h('div', { class: 'field' }, h('label', { class: 'field__label', for: `reason-${uid}` }, S.reasonLabel), input, h('span', { class: 'field__hint', id: `reason-hint-${uid}` }, S.reasonHint), err));
    const modal = openModal({
      title: S.reasonTitle, body, testid: 'sis-reason-dialog', onClose: () => resolve(value),
      actions: [{ label: S.reasonCancel, variant: 'ghost', testid: 'sis-reason-cancel' }, { label: S.reasonSave, variant: 'primary', testid: 'sis-reason-save', onClick: () => submit() }],
    });
    requestAnimationFrame(() => requestAnimationFrame(() => input.focus()));
  });
}
