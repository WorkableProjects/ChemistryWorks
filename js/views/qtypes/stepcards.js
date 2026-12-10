// Step cards shared by the stoich and empirical widgets: one numbered card per step with its label, input and unit.
// `specs` come from the type's stepSpecs(q): { id, label, unit, kind: 'number' | 'formula' | 'species' | 'coefs', options?, formulas?, nReactants? }.
// The answer value is a plain object: step id -> text (coefficients: array of text). See js/lib/qtypes/stoich.js.
import { h } from '../../ui.js';
import { formulaToHTML } from '../../lib/formula.js';
import { ensureCss } from '../../lib/css-loader.js';

const str = (v) => (v === undefined || v === null ? '' : String(v));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (s) => JSON.parse(JSON.stringify(s));

const formulaEl = (f) => h('span', { class: 'qs-formula formula', html: formulaToHTML(f) });

function toState(specs, a) {
  const x = isObj(a) ? a : {};
  const out = {};
  for (const s of specs) {
    if (s.kind === 'coefs') out[s.id] = Array.from({ length: s.formulas.length }, (_, i) => (Array.isArray(x[s.id]) ? str(x[s.id][i]) : ''));
    else out[s.id] = str(x[s.id]);
  }
  return out;
}

/** The widget: { el, refresh(answer), focus() }. `intro` is a node shown above the steps (the equation, the given data). */
export function stepCards({ q, api, specs, type, intro, readOnly = false }) {
  ensureCss('qt-stoich');
  let state = toState(specs, api.get(q.id));
  const inputs = [];  // [{ el, apply(state) }]
  const commit = () => {
    const out = {};
    for (const s of specs) {
      const v = state[s.id];
      if (s.kind === 'coefs') { if (v.some((x) => x.trim())) out[s.id] = v.map((x) => x.trim()); } else if (v.trim()) out[s.id] = v.trim();
    }
    api.set(q.id, Object.keys(out).length ? clone(out) : undefined, { debounce: true });
  };
  const next = (el) => {
    const all = inputs.map((i) => i.el);
    const at = all.indexOf(el);
    if (at >= 0 && all[at + 1]) all[at + 1].focus();
  };
  const onEnter = (e) => { if (e.key === 'Enter') { e.preventDefault(); next(e.currentTarget); } };
  const bind = (el, apply) => { inputs.push({ el, apply }); return el; };

  const control = (s, labelId) => {
    if (s.kind === 'coefs') {
      const term = (f, i) => {
        const el = bind(h('input', { class: 'input qs-coef', type: 'text', inputmode: 'numeric', maxlength: '3', autocomplete: 'off', spellcheck: 'false', placeholder: '_', disabled: readOnly,
          'aria-label': `Coefficient for ${f}`, dataset: { testid: `${type}-coef-${i}` },
          on: { input: () => { el.value = el.value.replace(/\D/g, ''); state[s.id][i] = el.value; commit(); }, keydown: onEnter } }),
        () => { el.value = state[s.id][i]; });
        return h('span', { class: 'qs-term' }, el, formulaEl(f));
      };
      const side = (list, off) => list.flatMap((f, k) => (k ? [h('span', { class: 'qs-plus', 'aria-hidden': 'true' }, '+'), term(f, off + k)] : [term(f, off + k)]));
      const nr = s.nReactants;
      return h('div', { class: 'qs-equation', role: 'group', 'aria-labelledby': labelId },
        side(s.formulas.slice(0, nr), 0), h('span', { class: 'qs-arrow', 'aria-hidden': 'true' }, '→'), side(s.formulas.slice(nr), nr));
    }
    if (s.kind === 'species') {
      const sel = bind(h('select', { class: 'select qs-select', disabled: readOnly, 'aria-labelledby': labelId, dataset: { testid: `${type}-${s.id}` },
        on: { change: () => { state[s.id] = sel.value; commit(); } }, },
      h('option', { value: '' }, 'Choose'), s.options.map((o) => h('option', { value: o }, o))), () => { sel.value = state[s.id]; });
      return sel;
    }
    const el = bind(h('input', { class: `input qs-input${s.kind === 'formula' ? ' qs-input--formula' : ''}`, type: 'text', autocomplete: 'off', spellcheck: 'false', disabled: readOnly,
      inputmode: s.kind === 'formula' ? 'text' : 'decimal', placeholder: s.kind === 'formula' ? 'e.g. C2H6' : '', 'aria-labelledby': labelId, dataset: { testid: `${type}-${s.id}` },
      on: { input: () => { state[s.id] = el.value; commit(); }, keydown: onEnter } }), () => { el.value = state[s.id]; });
    return h('div', { class: 'qs-answer' }, el, s.unit ? h('span', { class: 'qs-unit' }, s.unit) : null);
  };

  const steps = specs.map((s, i) => {
    const labelId = `qs-${q.id}-${s.id}`;
    return h('li', { class: `qs-step${s.final ? ' qs-step--final' : ''}`, dataset: { testid: `${type}-step-${s.id}` } },
      h('div', { class: 'qs-step__head' },
        h('span', { class: 'qs-step__num', 'aria-hidden': 'true' }, specs.length > 1 ? String(i + 1) : ''),
        h('span', { class: 'qs-step__label', id: labelId }, specs.length > 1 ? `Step ${i + 1} of ${specs.length}: ${s.label}` : s.label)),
      s.kind === 'coefs' ? h('p', { class: 'qs-hint' }, 'Type a whole number in front of each formula. Use 1 where none is needed.') : null,
      control(s, labelId));
  });

  const sync = () => inputs.forEach((i) => i.apply());
  sync();
  return {
    el: h('div', { class: 'qs-root', dataset: { testid: `${type}-widget` } }, intro || null, h('ol', { class: 'qs-steps' }, steps)),
    refresh(answer) {
      const nextState = toState(specs, answer);
      if (JSON.stringify(nextState) === JSON.stringify(state)) return;
      if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.qs-root')) return;
      state = nextState;
      sync();
    },
    focus: () => inputs[0] && inputs[0].el.focus(),
  };
}

/** Student-facing review: the answer as text and one line for each step that went wrong (comments name the step); `key` shows the key. */
export function stepReview({ def, q, answer, key, feedback, type }) {
  if (key) return h('span', { class: 'qs-review', dataset: { testid: `${type}-review` } }, h('span', { class: 'qs-review__text' }, def.keyText(q)));
  if (!def.isAnswered(q, answer)) return null;
  const notes = feedback(q, answer);
  return h('span', { class: 'qs-review', dataset: { testid: `${type}-review` } },
    h('span', { class: 'qs-review__text' }, def.format(q, answer)),
    notes.length ? h('ul', { class: 'qs-notes', 'aria-label': 'Step comments', dataset: { testid: `${type}-feedback` } },
      notes.map((n) => h('li', { class: `qs-note${n.ok ? ' qs-note--ok' : ' qs-note--bad'}`, dataset: { stepId: n.id } }, n.message))) : null);
}
