// Pieces the measurement editors share (instrument, density, percenterror, precision).
import { h } from '../../../ui.js';
import { field } from '../common.js';

/**
 * A labelled text or number box bound to q[key]. `parse` turns the typed text into the stored value (default: the text).
 * `after` runs after every change, then the question's `changed` callback.
 */
export function boundInput(q, key, { label, hint, testid, type = 'text', parse, placeholder, min, max, step, after, changed, inputmode } = {}) {
  const input = h('input', {
    class: 'input', type, value: q[key] ?? '', placeholder, 'aria-label': label, autocomplete: 'off', spellcheck: 'false', min, max, step, inputmode,
    dataset: { testid },
    on: { input: () => { q[key] = parse ? parse(input.value) : input.value; if (after) after(); if (changed) changed(); } },
  });
  return field(label, input, hint);
}

/** "Change the values for each student" box: variables as JSON, same format as the gas-law question. */
export function varyField(q, { normalize, changed, after, example, testid }) {
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const box = h('textarea', {
    class: 'input', rows: 3, spellcheck: 'false', 'aria-label': 'Variables for each student', dataset: { testid },
    on: { change: (e) => {
      const t = e.target.value.trim();
      if (!t) delete q.vary;
      else { try { q.vary = JSON.parse(t); } catch { q.vary = 'invalid'; } }
      normalize(q);
      if (after) after();
      changed();
    } },
  });
  box.value = isObj(q.vary) ? JSON.stringify(q.vary) : '';
  return field('Change the values for each student (optional)', box, `Variables as JSON, such as ${example}. Use {name} in the text and in the number boxes.`);
}
