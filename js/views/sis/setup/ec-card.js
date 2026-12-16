// Gradebook setup: the Extra credit card (formula v2, docs/ec-formula-v2.md). Its own Save button (sisSaveEc), apart from the
// categories footer. One config for every class: turn EC on, set the cap, the three weights (Quality, Participation, Effort, adding
// up to 100%), the ramp, the late multiplier, the tutoring target, an optional minimum participation and the rounding. Assignments
// count when they are ticked "Counts toward extra credit" (new and imported ones are ticked by default).
import { h } from '../../../ui.js';
import { normalizeEc } from '../../../lib/sis/ec.js';
import { ruleText } from '../parts/ec-copy.js';

export const EC_SETUP = Object.freeze({
  title: 'Extra credit',
  body: 'ChemSIS works out extra credit from how well students did the extra credit assignments, how many they turned in and their effort, and adds it on top of the course grade.',
  enable: 'Calculate extra credit',
  enableHelp: 'When this is off, nothing about extra credit shows anywhere.',
  max: 'Most extra credit (percentage points)',
  weights: 'Weights (must add up to 100%)',
  quality: 'Quality %',
  qualityHelp: 'How well the turned-in extra credit assignments went.',
  participation: 'Participation %',
  participationHelp: 'How many of the semester\'s extra credit assignments were turned in. From the 7th one due, part of this moves to Effort.',
  effort: 'Effort %',
  effortHelp: 'Tutoring attended (more effort factors are on the way).',
  sum: (n) => `Weights add up to ${n}%.`,
  rampStart: 'Starts earning at (%)',
  rampFull: 'Full credit at (%)',
  rampHelp: 'Completion and score earn evenly between these, instead of a single pass mark.',
  completionWeight: 'Completion share of Quality (%)',
  completionHelp: 'The rest is the score.',
  lateFactor: 'Late work counts (%)',
  lateHelp: '75 means a late assignment\'s Quality is multiplied by 0.75.',
  tutoringTarget: 'Tutoring sessions for full Effort credit',
  minParticipation: 'Minimum participation (%)',
  minHelp: 'Below this share turned in, the formula gives 0. Use 0 for no minimum.',
  step: 'Count in steps of',
  roundUpFrom: 'Round up from',
  stepHelp: 'With steps of 1 and round up from 0.8, 1.79 counts as 1 and 1.80 as 2. Use step 0 for no rounding.',
  onReports: 'Show extra credit status at the bottom of reports',
  onReportsHelp: 'Adds each student\'s extra credit to Assignments by topic, Missing work, Grade distribution and Tutoring vs. grade.',
  which: (n) => `Assignments ticked Counts toward extra credit count. New and imported assignments are ticked automatically${n ? ` (${n} unticked)` : ''}; change it when editing an assignment on the Assignments page.`,
  save: 'Save extra credit',
  saving: 'Saving…',
  saved: 'Extra credit saved.',
  unsaved: 'Unsaved extra credit changes.',
  failed: "Couldn't save. Check the numbers and try again.",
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

  const pc = (x) => String(Number((x * 100).toPrecision(10)));
  function toDraft(c) {
    return { enabled: c.enabled, max: String(c.max), quality: pc(c.weights.quality), participation: pc(c.weights.participation), effort: pc(c.weights.effort),
      rampStart: pc(c.rampStart), rampFull: pc(c.rampFull), completionWeight: pc(c.completionWeight), lateFactor: pc(c.lateFactor),
      tutoringTarget: String(c.tutoringTarget), minParticipation: pc(c.minParticipation), step: String(c.step), roundUpFrom: String(c.roundUpFrom), onReports: c.onReports };
  }
  const n = (k) => Number(draft[k]);
  const payload = () => ({ ...saved, version: 2, enabled: draft.enabled, max: n('max'),
    weights: { quality: n('quality') / 100, participation: n('participation') / 100, effort: n('effort') / 100 },
    rampStart: n('rampStart') / 100, rampFull: n('rampFull') / 100, completionWeight: n('completionWeight') / 100, lateFactor: n('lateFactor') / 100,
    tutoringTarget: n('tutoringTarget'), minParticipation: n('minParticipation') / 100, step: n('step'), roundUpFrom: n('roundUpFrom'), onReports: draft.onReports });
  const sum = () => n('quality') + n('participation') + n('effort');
  const valid = () => {
    const p = payload(), w = p.weights;
    const in01 = (x) => Number.isFinite(x) && x >= 0 && x <= 1;
    return p.max > 0 && p.max <= 10 && in01(w.quality) && in01(w.participation) && in01(w.effort) && Math.abs(sum() - 100) < 0.1
      && in01(p.rampStart) && in01(p.rampFull) && p.rampFull > p.rampStart && in01(p.completionWeight) && in01(p.lateFactor) && in01(p.minParticipation)
      && Number.isInteger(p.tutoringTarget) && p.tutoringTarget >= 1 && p.tutoringTarget <= 100
      && (p.step === 0 || (p.step >= 0.01 && p.step <= 10)) && p.roundUpFrom > 0 && p.roundUpFrom <= 1;
  };

  const status = h('p', { class: 'cs-meta sis-setup__status', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sis-ec-status' } });
  const save = h('button', { type: 'button', class: 'cs-btn cs-btn--primary', dataset: { testid: 'sis-ec-save' }, on: { click: onSave } }, S.save);
  const count = h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-which' } });
  const sumLine = h('p', { class: 'cs-meta', role: 'status', dataset: { testid: 'sis-ec-sum' } });
  const rule = h('p', { class: 'cs-meta sis-ec__rule', dataset: { testid: 'sis-ec-rule' } });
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
    sumLine.textContent = S.sum(Number(sum().toPrecision(10)));
    rule.textContent = valid() ? ruleText(normalizeEc(payload())) : '';
    status.textContent = busy ? S.saving : msg || (dirty ? S.unsaved : '');
  }
  function paint() {
    const parts = [sw('enabled', S.enable, S.enableHelp, 'sis-ec-enabled')];
    if (draft.enabled) {
      const pctAttrs = { min: '0', max: '100', step: '1', inputmode: 'decimal' };
      parts.push(
        h('div', { class: 'sis-ec__fields' },
          numField('max', S.max, '', { min: '0.25', max: '10', step: '0.25', inputmode: 'decimal' }, 'sis-ec-max')),
        h('h3', { class: 'sis-setup__switchlabel' }, S.weights),
        h('div', { class: 'sis-ec__fields' },
          numField('quality', S.quality, S.qualityHelp, pctAttrs, 'sis-ec-w-quality'),
          numField('participation', S.participation, S.participationHelp, pctAttrs, 'sis-ec-w-participation'),
          numField('effort', S.effort, S.effortHelp, pctAttrs, 'sis-ec-w-effort')),
        sumLine,
        h('div', { class: 'sis-ec__fields' },
          numField('rampStart', S.rampStart, S.rampHelp, pctAttrs, 'sis-ec-ramp-start'),
          numField('rampFull', S.rampFull, '', pctAttrs, 'sis-ec-ramp-full'),
          numField('completionWeight', S.completionWeight, S.completionHelp, pctAttrs, 'sis-ec-completion'),
          numField('lateFactor', S.lateFactor, S.lateHelp, pctAttrs, 'sis-ec-late'),
          numField('tutoringTarget', S.tutoringTarget, '', { min: '1', max: '100', step: '1', inputmode: 'numeric' }, 'sis-ec-tutoring'),
          numField('minParticipation', S.minParticipation, S.minHelp, pctAttrs, 'sis-ec-min'),
          numField('step', S.step, S.stepHelp, { min: '0', max: '10', step: '0.25', inputmode: 'decimal' }, 'sis-ec-step'),
          numField('roundUpFrom', S.roundUpFrom, '', { min: '0.05', max: '1', step: '0.05', inputmode: 'decimal' }, 'sis-ec-roundup')),
        rule,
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

