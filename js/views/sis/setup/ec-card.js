// Gradebook setup: the Extra credit card. Its own Save button (sisSaveEc), apart from the categories footer, because it changes nothing
// about weights. One config for every class, like the categories: turn EC on, set R, the effort threshold and the cap, choose which
// assignments are EC-eligible, and choose whether reports end with each student's EC status.
import { h } from '../../../ui.js';
import { EC_DEFAULTS, normalizeEc } from '../../../lib/sis/ec.js';
import { shortDay } from '../route.js';
import { maxText, thresholdText } from '../parts/ec-copy.js';

export const EC_SETUP = Object.freeze({
  title: 'Extra credit',
  body: 'ChemSIS can work out effort-based extra credit for each student and add it on top of the course grade.',
  enable: 'Calculate extra credit',
  enableHelp: 'When this is off, nothing about extra credit shows anywhere.',
  required: 'Required assignments (R)',
  requiredHelp: 'Only the first R eligible assignments, by due date, count.',
  threshold: 'Effort threshold (%)',
  thresholdHelp: 'Both Completion % and Correct % must reach this.',
  max: 'Most extra credit (percentage points)',
  onReports: 'Show extra credit status at the bottom of reports',
  onReportsHelp: 'Adds each student\'s extra credit to Assignments by topic, Missing work, Grade distribution and Tutoring vs. grade.',
  eligible: 'EC-eligible assignments',
  eligibleCount: (n, r) => `${n} chosen. ${n > r ? `Only the first ${r} by due date count.` : n < r ? `Choose at least ${r} so students can earn the full amount.` : ''}`,
  noItems: 'No assignments yet.',
  noDue: 'No due date',
  save: 'Save extra credit',
  saving: 'Saving…',
  saved: 'Extra credit saved.',
  unsaved: 'Unsaved extra credit changes.',
  failed: "Couldn't save. Check the numbers and try again.",
  defaults: (r, t, m) => `Defaults: R ${r}, ${t}, up to ${m} points.`,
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

  function toDraft(c) { return { enabled: c.enabled, required: String(c.required), threshold: thresholdText(c.threshold).replace(/%$/, ''), max: String(c.max), onReports: c.onReports, eligible: [...c.eligible] }; }
  const payload = () => ({ enabled: draft.enabled, required: Number(draft.required), threshold: Number(draft.threshold) / 100, max: Number(draft.max), onReports: draft.onReports, eligible: draft.eligible });
  const valid = () => { const p = payload(); return Number.isInteger(p.required) && p.required >= 1 && p.required <= 50 && p.threshold > 0 && p.threshold <= 1 && p.max > 0 && p.max <= 10; };

  const status = h('p', { class: 'cs-meta sis-setup__status', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sis-ec-status' } });
  const save = h('button', { type: 'button', class: 'cs-btn cs-btn--primary', dataset: { testid: 'sis-ec-save' }, on: { click: onSave } }, S.save);
  const count = h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-count' } });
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
  function itemList() {
    const list = [...(items || [])].sort((a, b) => String(a.dueAt || '9').localeCompare(String(b.dueAt || '9')) || String(a.title).localeCompare(String(b.title)));
    if (!list.length) return h('p', { class: 'cs-meta' }, S.noItems);
    return h('ul', { class: 'sis-ec__items', dataset: { testid: 'sis-ec-eligible' } }, ...list.map((it) => {
      const i = id('item');
      const box = h('input', { type: 'checkbox', id: i, checked: draft.eligible.includes(it.id), dataset: { testid: 'sis-ec-eligible-item', itemId: it.id },
        on: { change: () => { draft.eligible = box.checked ? [...draft.eligible, it.id] : draft.eligible.filter((x) => x !== it.id); msg = ''; paintFoot(); } } });
      return h('li', {}, box, h('label', { for: i }, it.title, h('span', { class: 'cs-meta' }, ` · ${it.dueAt ? shortDay(it.dueAt) : S.noDue}`)));
    }));
  }
  function paintFoot() {
    const dirty = snap(draft) !== snap(toDraft(saved));
    save.disabled = busy || !dirty || !valid();
    const r = Number(draft.required) || EC_DEFAULTS.required;
    count.textContent = S.eligibleCount(draft.eligible.length, r);
    status.textContent = busy ? S.saving : msg || (dirty ? S.unsaved : '');
  }
  function paint() {
    const parts = [sw('enabled', S.enable, S.enableHelp, 'sis-ec-enabled')];
    if (draft.enabled) {
      parts.push(
        h('p', { class: 'cs-meta' }, S.defaults(EC_DEFAULTS.required, thresholdText(EC_DEFAULTS.threshold), maxText(EC_DEFAULTS.max))),
        h('div', { class: 'sis-ec__fields' },
          numField('required', S.required, S.requiredHelp, { min: '1', max: '50', step: '1', inputmode: 'numeric' }, 'sis-ec-required'),
          numField('threshold', S.threshold, S.thresholdHelp, { min: '1', max: '100', step: '0.5', inputmode: 'decimal' }, 'sis-ec-threshold'),
          numField('max', S.max, '', { min: '0.25', max: '10', step: '0.25', inputmode: 'decimal' }, 'sis-ec-max')),
        sw('onReports', S.onReports, S.onReportsHelp, 'sis-ec-on-reports'),
        h('fieldset', { class: 'sis-ec__eligible' }, h('legend', { class: 'sis-setup__switchlabel' }, S.eligible), count, itemList()));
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

