// Gradebook setup: the Extra credit card (formula v2, docs/ec-formula-v2.md). Its own Save button (sisSaveEc), apart from the
// categories footer. One config for every class: turn EC on, set the cap, the three weights (Quality, Participation, Effort, adding
// up to 100%), the ramp, the late multiplier, the tutoring target, an optional minimum participation and the rounding. Assignments
// count when they are ticked "Counts toward extra credit" (new and imported ones are ticked by default).
import { h } from '../../../ui.js';
import { normalizeEc } from '../../../lib/sis/ec.js';
import { ruleText } from '../parts/ec-copy.js';

export const EC_SETUP = Object.freeze({
  title: 'Extra credit',
  body: 'ChemSIS works out extra credit from how well students did the extra credit assignments and how many they turned in, and adds it on top of the course grade. Give extra for effort (tutoring, for example) with a student\'s +/- adjustment.',
  enable: 'Calculate extra credit',
  enableHelp: 'When this is off, nothing about extra credit shows anywhere.',
  max: 'Most extra credit (percentage points)',
  weights: 'Formula weights',
  quality: 'Quality %',
  qualityHelp: 'How well the turned-in extra credit assignments went.',
  participation: 'Participation %',
  participationHelp: 'How many of the semester\'s extra credit assignments were turned in.',
  sum: (n) => `Quality + Participation = ${n}% (must be 100%).`,
  inside: 'Inside each assignment',
  completionWeight: 'Completion %',
  completionHelp: 'Share of an assignment\'s Quality from how much of it was finished.',
  scoreWeight: 'Score %',
  scoreHelp: 'The rest: share from the points earned. Completion + Score = 100%.',
  minCompletion: 'Counts as 0 below (% complete)',
  minCompletionHelp: 'An assignment less complete than this counts as 0 for its own Quality. It still counts as one assignment in the average.',
  rampStart: 'Starts earning at (%)',
  rampFull: 'Full credit at (%)',
  rampHelp: 'Completion and score earn evenly between these, instead of a single pass mark.',
  minParticipation: 'Minimum participation (%)',
  minHelp: 'Below this share turned in, the formula gives 0. Use 0 for no minimum.',
  step: 'Round to the nearest',
  stepHelp: 'Normal rounding. With 0.5: 1.24 counts as 1.0 and 1.25 as 1.5. Use 0 for no rounding.',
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
/** 0.3 -> "30" (a 0..1 share as a percent string for the inputs). */
const pc = (x) => String(Number((x * 100).toPrecision(10)));
// Two weights that always add up to 100%: typing one fills in the other.
const PAIRS = { quality: 'participation', participation: 'quality', completionWeight: 'scoreWeight', scoreWeight: 'completionWeight' };
const snap = (d) => JSON.stringify(d);

/** @param {{ settings: object, items: object[], api: Function, onSaved?: Function }} opts  @returns {HTMLElement} */
export function ecCard({ settings, items, api, onSaved }) {
  let saved = normalizeEc(settings && settings.ec);
  let draft = toDraft(saved);
  let busy = false, msg = '';
  const S = EC_SETUP;
  const id = (k) => `sis-ec-${k}-${++uid}`;

  function toDraft(c) {
    return { enabled: c.enabled, max: String(c.max), quality: pc(c.weights.quality), participation: pc(c.weights.participation),
      completionWeight: pc(c.completionWeight), scoreWeight: pc(1 - c.completionWeight), minCompletion: pc(c.minCompletion),
      rampStart: pc(c.rampStart), rampFull: pc(c.rampFull), minParticipation: pc(c.minParticipation), step: String(c.step), onReports: c.onReports };
  }
  const n = (k) => Number(draft[k]);
  const payload = () => ({ version: 2, enabled: draft.enabled, max: n('max'),
    weights: { quality: n('quality') / 100, participation: n('participation') / 100 },
    completionWeight: n('completionWeight') / 100, minCompletion: n('minCompletion') / 100,
    rampStart: n('rampStart') / 100, rampFull: n('rampFull') / 100, minParticipation: n('minParticipation') / 100, step: n('step'), onReports: draft.onReports });
  const sum = () => n('quality') + n('participation');
  const valid = () => {
    const p = payload(), w = p.weights;
    const in01 = (x) => Number.isFinite(x) && x >= 0 && x <= 1;
    return p.max > 0 && p.max <= 10 && in01(w.quality) && in01(w.participation) && Math.abs(sum() - 100) < 0.1
      && Math.abs(n('completionWeight') + n('scoreWeight') - 100) < 0.1
      && in01(p.completionWeight) && in01(p.minCompletion) && in01(p.rampStart) && in01(p.rampFull) && p.rampFull > p.rampStart && in01(p.minParticipation)
      && (p.step === 0 || (p.step >= 0.01 && p.step <= 10));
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
    const input = h('input', { class: 'cs-input cs-num sis-ec__num-input', type: 'number', id: i, value: draft[key], ...attrs, dataset: { testid, key },
      on: { input: () => { draft[key] = input.value; const pair = PAIRS[key]; if (pair && input.value !== '') { draft[pair] = String(Number((100 - Number(input.value)).toPrecision(10))); const o = body.querySelector(`[data-key="${pair}"]`); if (o) o.value = draft[pair]; } msg = ''; paintFoot(); } } });
    return h('div', { class: 'sis-ec__field' }, h('label', { for: i, class: 'sis-setup__switchlabel' }, label), input, h('span', { class: 'cs-meta' }, help || ''));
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
          numField('max', S.max, '', { min: '0.25', max: '10', step: '0.25', inputmode: 'decimal' }, 'sis-ec-max'),
          numField('step', S.step, S.stepHelp, { min: '0', max: '10', step: '0.25', inputmode: 'decimal' }, 'sis-ec-step')),
        h('h3', { class: 'sis-setup__switchlabel' }, S.weights),
        h('div', { class: 'sis-ec__fields' },
          numField('quality', S.quality, S.qualityHelp, pctAttrs, 'sis-ec-w-quality'),
          numField('participation', S.participation, S.participationHelp, pctAttrs, 'sis-ec-w-participation')),
        sumLine,
        h('h3', { class: 'sis-setup__switchlabel' }, S.inside),
        h('div', { class: 'sis-ec__fields' },
          numField('completionWeight', S.completionWeight, S.completionHelp, pctAttrs, 'sis-ec-completion'),
          numField('scoreWeight', S.scoreWeight, S.scoreHelp, pctAttrs, 'sis-ec-score'),
          numField('minCompletion', S.minCompletion, S.minCompletionHelp, pctAttrs, 'sis-ec-min-completion'),
          numField('rampStart', S.rampStart, S.rampHelp, pctAttrs, 'sis-ec-ramp-start'),
          numField('rampFull', S.rampFull, '', pctAttrs, 'sis-ec-ramp-full'),
          numField('minParticipation', S.minParticipation, S.minHelp, pctAttrs, 'sis-ec-min')),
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

