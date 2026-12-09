// Number box that understands scientific notation and shows how it read the number as you type.
//   6.02e23, 6.02E23, 6.02 x 10^23, 6.02×10^23, 6.02*10^23 and 6.02 × 10²³ all read as 6.02 × 10²³.
//   const box = sciInput({ label: 'Density', testid: 'density-value', value: '', onInput: (text) => {...} });
//   box.el (put it in the page), box.input, box.get(), box.set(text), box.focus()
import { h } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { parseSci, formatSci } from '../../lib/scinotation.js';
import { insertBar } from '../qtypes/shared.js';

const KEYS = [['×10^', 'x10^', 0, 'Insert ×10^ (times ten to the power)'], ['−', '-', 0, 'Insert minus sign']];

/** The sentence under the box: how the number was read, or a hint while it is empty. */
export function sciReadout(text) {
  const t = String(text ?? '').trim().replace(/\s*%$/, '');
  if (!t) return { text: 'Scientific notation works: 6.02e23 or 6.02 × 10^23', error: false };
  const p = parseSci(t);
  if (!p) return { text: 'Not a number yet', error: true };
  const n = p.sigFigs;
  return { text: `Read as ${formatSci(t)} (${n} significant ${n === 1 ? 'figure' : 'figures'})`, error: false };
}

export function sciInput({ label = 'Your answer', testid = 'sci-input', value = '', placeholder = 'Enter a number', onInput, readOnly = false, keys = true } = {}) {
  ensureCss('sci-input');
  const previewId = `sci-${Math.random().toString(36).slice(2, 8)}`;
  const preview = h('p', { class: 'sci-in__preview', id: previewId, 'aria-live': 'polite', dataset: { testid: `${testid}-preview` } });
  const input = h('input', {
    class: 'input q-input sci-in__input', type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off',
    placeholder, 'aria-label': label, 'aria-describedby': previewId, disabled: readOnly || undefined, value, dataset: { testid },
    on: { input: () => { update(); if (onInput) onInput(input.value); } },
  });
  function update() {
    const r = sciReadout(input.value);
    preview.textContent = r.text;
    preview.classList.toggle('is-error', r.error);
  }
  update();
  const el = h('div', { class: 'sci-in' }, input, keys && !readOnly ? insertBar(input, KEYS) : null, preview);
  return {
    el, input,
    get: () => input.value,
    set(v) { if (document.activeElement !== input) { input.value = v == null ? '' : String(v); update(); } },
    focus: () => input.focus(),
  };
}
