// Gradebook setup: the Extra credit card. Its own Save button (sisSaveEc), apart from the categories footer, because it changes nothing
// about weights. One config for every class, like the categories: turn EC on, set R, the effort threshold and the cap, choose which
// whether reports end with each student's EC status. Every assignment worth points counts automatically; a teacher leaves one out by
// unchecking "Counts toward extra credit" when editing that assignment (Assignments page).
import { h } from '../../../ui.js';
import { EC_DEFAULTS, normalizeEc } from '../../../lib/sis/ec.js';
import { maxText, thresholdText } from '../parts/ec-copy.js';

export const EC_SETUP = Object.freeze({
  title: 'Extra credit',
  body: 'ChemSIS can work out effort-based extra credit for each student and add it on top of the course grade.',
  enable: 'Calculate extra credit',
  enableHelp: 'When this is off, nothing about extra credit shows anywhere.',
  required: 'Required assignments (R)',
  requiredHelp: 'Only the first R assignments, by due date, count.',
  threshold: 'Effort threshold (%)',
  thresholdHelp: 'Both Completion % and Correct % must reach this.',
  max: 'Most extra credit (percentage points)',
  step: 'Count in steps of',
  stepHelp: 'The total is rounded down to a step, so with 0.5 it is 0, 0.5, 1.0, 1.5 or 2.0. Use 0 for no rounding.',
  onReports: 'Show extra credit status at the bottom of reports',
  onReportsHelp: 'Adds each student\'s extra credit to Assignments by topic, Missing work, Grade distribution and Tutoring vs. grade.',
  which: (n) => `Every assignment worth points counts automatically${n ? ` (${n} left out)` : ''}. To leave one out, edit it on the Assignments page and uncheck Counts toward extra credit.`,
  save: 'Save extra credit',
  saving: 'Saving…',
  saved: 'Extra credit saved.',
  unsaved: 'Unsaved extra credit changes.',
  failed: "Couldn't save. Check the numbers and try again.",
  defaults: (r, t, m, s) => `Defaults: R ${r}, ${t}, up to ${m} points, in steps of ${s}.`,
});

let uid = 0;
const snap = (d) => JSON.stringify(d);

/** @param {{ settings: object, items: object[], api: Function, onSaved?: Function }} opts  @returns {HTMLElement} */
export function ecCard({ settings, items, api, onSaved }) {
  let saved = normalizeEc(settings && settings.ec);
  let draft = toDraft(saved);
  let busy = false, msg = '';
  const S = EC_SETUP;
  const id = (k) => `sis-ec-${k}-${++uid}`;

  function toDraft(c) { return { enabled: c.enabled, required: String(c.required), threshold: thresholdText(c.threshold).replace(/%$/, ''), max: String(c.max), step: String(c.step), onReports: c.onReports }; }
  const payload = () => ({ enabled: draft.enabled, required: Number(draft.required), threshold: Number(draft.threshold) / 100, max: Number(draft.max), step: Number(draft.step), onReports: draft.onReports });
  const valid = () => { const p = payload(); return Number.isInteger(p.required) && p.required >= 1 && p.required <= 50 && p.threshold > 0 && p.threshold <= 1 && p.max > 0 && p.max <= 10 && (p.step === 0 || (p.step >= 0.01 && p.step <= 10)); };

  const status = h('p', { class: 'cs-meta sis-setup__status', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sis-ec-status' } });
  const save = h('button', { type: 'button', class: 'cs-btn cs-btn--primary', dataset: { testid: 'sis-ec-save' }, on: { click: onSave } }, S.save);
  const count = h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-which' } });
  const body = h('div', { class: 'sis-ec__setup' });

  function sw(key, label, help, testid) {
    const i = id(key);
    const input = h('input', { type: 'checkbox', id: i, role: 'switch', checked: draft[key], dataset: { testid }, on: { change: () => { draft[key] = input.checked; msg = ''; if (key === 'enabled') paint(); else paintFoot(); } } });
    return h('div', { class: 'sis-setup__switch' }, input, h('label', { for: i }, h('span', { class: 'sis-setup__switchlabel' }, label), h('span', { class: 'cs-meta' }, help)));
  }
  function numField(key, label, help, attrs, testid) {
    const i = id(key);
    const input = h('input', { class: 'cs-input cs-num sis-ec__num-input', type: 'number', id: i, value: draft[key], ...attrs, dataset: { testid },
      on: { input: () => { draft[key] = input.value; msg = ''; paintFoot(); } } });
    return h('div', { class: 'sis-ec__field' }, h('label', { for: i, class: 'sis-setup__switchlabel' }, label), input, help ? h('span', { class: 'cs-meta' }, help) : null);
  }
  function paintFoot() {
    const dirty = snap(draft) !== snap(toDraft(saved));
    save.disabled = busy || !dirty || !valid();
    count.textContent = S.which((items || []).filter((it) => it.ecSkip === true).length);
    status.textContent = busy ? S.saving : msg || (dirty ? S.unsaved : '');
  }
  function paint() {
    const parts = [sw('enabled', S.enable, S.enableHelp, 'sis-ec-enabled')];
    if (draft.enabled) {
      parts.push(
        h('p', { class: 'cs-meta' }, S.defaults(EC_DEFAULTS.required, thresholdText(EC_DEFAULTS.threshold), maxText(EC_DEFAULTS.max), String(EC_DEFAULTS.step))),
        h('div', { class: 'sis-ec__fields' },
          numField('required', S.required, S.requiredHelp, { min: '1', max: '50', step: '1', inputmode: 'numeric' }, 'sis-ec-required'),
          numField('threshold', S.threshold, S.thresholdHelp, { min: '1', max: '100', step: '0.5', inputmode: 'decimal' }, 'sis-ec-threshold'),
          numField('max', S.max, '', { min: '0.25', max: '10', step: '0.25', inputmode: 'decimal' }, 'sis-ec-max'),
          numField('step', S.step, S.stepHelp, { min: '0', max: '10', step: '0.25', inputmode: 'decimal' }, 'sis-ec-step')),
        sw('onReports', S.onReports, S.onReportsHelp, 'sis-ec-on-reports'),
        count);
    }
    body.replaceChildren(...parts);
    paintFoot();
  }
  async function onSave() {
    if (busy || save.disabled) return;
    busy = true; msg = ''; paintFoot();
    const r = await api('sisSaveEc', { ec: payload() });
    busy = false;
    if (r && r.result === 'success') {
      api.forget?.();
      saved = normalizeEc(r.settings && r.settings.ec);
      draft = toDraft(saved);
      msg = S.saved;
      paint();
      onSaved?.(r.settings);
      return;
    }
    msg = S.failed;
    paintFoot();
  }
  paint();
  const hid = id('h');
  return h('section', { class: 'cs-card sis-setup__card', 'aria-labelledby': hid, dataset: { testid: 'sis-setup-ec' } },
    h('div', { class: 'sis-setup__cardhead' }, h('h2', { class: 'sis-setup__title', id: hid }, S.title), h('p', { class: 'cs-meta' }, S.body)),
    body,
    h('div', { class: 'sis-ec__foot' }, status, save));
}

