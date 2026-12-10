// Admin > Guardian updates: add guardian emails per student (by hand, roster CSV or Google Classroom), choose how often a plain-language
// progress email goes out and what it covers, preview the exact email, and send a test to yourself.
// Contract testids: guardians, guardians-class, guardians-enabled, guardians-frequency, guardians-weekday, guardians-section-<id>,
// guardians-url, guardians-save, guardian-student, guardian-email, guardian-name, guardian-language, guardian-add,
// guardian-row-<student>-<guardian>, guardian-remove-<student>-<guardian>, guardians-csv, guardians-import, guardians-classroom,
// guardians-preview-student, guardians-preview-language, guardians-preview, guardians-preview-body, guardians-test, guardians-status.

import { h, mount, icon, toast } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { adminCall } from '../../lib/api.js';
import { hasAdminAuth } from '../../lib/admin-session.js';
import { resource } from '../../lib/store.js';
import { SECTION_IDS, SECTION_LABELS, FREQUENCIES, WEEKDAYS, LANGUAGES, digestModel, parseGuardianCsv, CSV_ERRORS, isEmail } from '../../lib/guardian-digest.js';
import * as api from '../../lib/guardian-api.js';
import { digestNode } from '../guardian.js';
import { emptyState, skeleton, field } from './common.js';

const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };

export function renderGuardians(root, ctx, { goSettings } = {}) {
  ensureCss('guardians');
  const gasUrl = ctx.config.GAS_WEB_APP_URL;
  if (!gasUrl || !hasAdminAuth()) {
    mount(root, emptyState('key', 'Connect the backend first', 'Guardian updates are sent from your Google account through the backend.', 'guardians-no-auth'),
      goSettings ? h('button', { class: 'btn btn--primary', type: 'button', on: { click: goSettings } }, 'Open Settings') : null);
    return undefined;
  }
  let alive = true;
  let classes = [];
  let classId = '';
  let guardians = [];
  let settings = null;
  let log = [];
  let busy = false;
  let importNote = []; // the last import's summary, kept across repaints
  const opts = { gasUrl };
  const q = (extra = {}) => ({ classId, ...extra });
  const say = (msg, type = 'info') => toast(msg, { type });
  const fail = (r) => say(api.friendlyError(String(r.error || '').split(':')[0]) || api.friendlyError(r.error) || 'Something went wrong. Try again in a moment.', 'error');

  const classesRes = resource('classes', { fetch: async () => {
    const r = await adminCall('listClasses', {}, opts);
    if (!r.ok) throw new Error(r.error || 'Request failed');
    return r.data.classes || [];
  } });

  const select = h('select', { class: 'select', 'aria-label': 'Class', dataset: { testid: 'guardians-class' }, on: { change: () => { classId = select.value; importNote = []; load(); } } });
  const status = h('p', { class: 'faint', role: 'status', 'aria-live': 'polite', dataset: { testid: 'guardians-status' } }, 'Loading classes');
  const body = h('div', { class: 'gd-body' }, skeleton(3));
  mount(root, h('section', { class: 'gd', dataset: { testid: 'guardians' } },
    h('div', {}, h('h1', { class: 'adm-h2', 'data-view-title': '' }, 'Guardian updates'),
      h('p', { class: 'muted' }, 'Send parents and guardians a short, plain-language progress email every week or two: new grades, missing work, what is due soon, tutoring and skills. They can also open a read-only page from the email, with no sign-in.')),
    h('div', { class: 'gd-bar' }, h('label', { class: 'adm-inline' }, h('span', { class: 'field__label' }, 'Class'), select)),
    status, body));

  const rosterOf = () => (classes.find((c) => c.id === classId) || { emails: [] }).emails;

  async function boot() {
    try { classes = await classesRes.get(); } catch (e) { status.textContent = 'Could not load your classes.'; return; }
    if (!alive) return;
    select.replaceChildren(...classes.map((c) => h('option', { value: c.id }, `${c.name}${c.period ? `, period ${c.period}` : ''}`)));
    if (!classes.length) { status.textContent = ''; mount(body, emptyState('user', 'No classes yet', 'Create a class and add its students first, then add guardians here.', 'guardians-empty')); return; }
    classId = classes[0].id;
    select.value = classId;
    load();
  }

  async function load() {
    status.textContent = 'Loading guardians';
    const r = await api.guardianList(q(), opts);
    if (!alive) return;
    if (!r.ok) { status.textContent = ''; mount(body, h('p', { class: 'gd-warn', role: 'alert', dataset: { testid: 'guardians-error' } }, api.friendlyError(String(r.error).split(':')[0]) || r.error)); return; }
    guardians = r.data.guardians || [];
    settings = r.data.settings;
    log = r.data.log || [];
    status.textContent = `${guardians.length} ${guardians.length === 1 ? 'guardian' : 'guardians'} in this class`;
    paint();
  }

  async function run(fn) {
    if (busy) return;
    busy = true;
    try { await fn(); } finally { busy = false; }
  }

  /* ---------------------------------------------------------------- settings card */
  function settingsCard() {
    const enabled = h('input', { type: 'checkbox', class: 'adm-switch__input', checked: !!settings.enabled, disabled: !settings.previewed && !settings.enabled,
      dataset: { testid: 'guardians-enabled' } });
    const freq = h('select', { class: 'select', dataset: { testid: 'guardians-frequency' } }, FREQUENCIES.map((f) => h('option', { value: f.id, selected: settings.frequency === f.id }, f.label)));
    const day = h('select', { class: 'select', dataset: { testid: 'guardians-weekday' } }, WEEKDAYS.map((d, i) => h('option', { value: String(i), selected: settings.weekday === i }, d)));
    const url = h('input', { class: 'input', type: 'url', value: settings.appUrl || '', placeholder: `${location.origin}${location.pathname}`, dataset: { testid: 'guardians-url' } });
    const checks = SECTION_IDS.map((id) => h('input', { type: 'checkbox', checked: settings.sections[id] !== false, dataset: { testid: `guardians-section-${id}` } }));
    const save = h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'guardians-save' }, on: { click: () => run(async () => {
      const sections = {};
      SECTION_IDS.forEach((id, i) => { sections[id] = checks[i].checked; });
      const r = await api.guardianSaveSettings(q({ settings: { enabled: enabled.checked, frequency: freq.value, weekday: Number(day.value), sections, appUrl: url.value.trim() } }), opts);
      if (!r.ok) { fail(r); if (/preview_required/.test(r.error)) enabled.checked = false; return; }
      settings = r.data.settings;
      say(settings.enabled ? 'Updates are on for this class.' : 'Settings saved. Updates are off.', 'success');
      paint();
    }) } }, icon('check', { size: 16 }), 'Save settings');
    return h('div', { class: 'gd-card', dataset: { testid: 'guardians-settings' } },
      h('h2', {}, 'Updates for this class'),
      h('label', { class: 'adm-switch' }, enabled, h('span', { class: 'adm-switch__track', 'aria-hidden': 'true' }, h('span', { class: 'adm-switch__thumb' })),
        h('span', { class: 'adm-switch__text' }, h('span', { class: 'adm-switch__label' }, 'Send updates to guardians'),
          h('span', { class: 'field__hint' }, settings.previewed ? 'Emails go out on the day below, once guardians are added.' : 'Preview an email below first. You can turn updates on after you have looked at one.'))),
      h('div', { class: 'gd-grid' }, field('How often', freq), field('Send on', day)),
      h('fieldset', { class: 'gd-sections' }, h('legend', {}, 'Include'),
        SECTION_IDS.map((id, i) => h('label', { class: 'gd-check' }, checks[i], h('span', {}, SECTION_LABELS[id])))),
      field('Site address used in the emails', url, 'The link in each email opens the guardian page here. Leave it blank to use the address saved in the backend.'),
      h('div', { class: 'gd-actions' }, save));
  }

  /* ---------------------------------------------------------------- guardians card */
  function guardiansCard() {
    const rows = guardians.map((g) => {
      const key = `${g.studentEmail}-${g.guardianEmail}`;
      return h('tr', { dataset: { testid: `guardian-row-${key}` } },
        h('td', {}, g.studentEmail), h('td', {}, g.guardianEmail), h('td', {}, g.name || ''),
        h('td', {}, g.unsubscribed ? 'Unsubscribed' : (LANGUAGES.find((l) => l.id === g.language) || LANGUAGES[0]).label),
        h('td', {}, h('button', { class: 'btn btn--subtle btn--sm', type: 'button', 'aria-label': `Remove ${g.guardianEmail} for ${g.studentEmail}`, dataset: { testid: `guardian-remove-${key}` }, on: { click: () => run(async () => {
          const r = await api.guardianRemove(q({ studentEmail: g.studentEmail, guardianEmail: g.guardianEmail }), opts);
          if (!r.ok) return fail(r);
          await load();
        }) } }, icon('trash', { size: 16 }), 'Remove')));
    });
    const student = h('select', { class: 'select', dataset: { testid: 'guardian-student' } }, rosterOf().map((e) => h('option', { value: e }, e)));
    const gEmail = h('input', { class: 'input', type: 'email', autocomplete: 'off', dataset: { testid: 'guardian-email' } });
    const gName = h('input', { class: 'input', type: 'text', autocomplete: 'off', dataset: { testid: 'guardian-name' } });
    const gLang = h('select', { class: 'select', dataset: { testid: 'guardian-language' } }, LANGUAGES.map((l) => h('option', { value: l.id }, l.label)));
    const add = h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'guardian-add' }, on: { click: () => run(async () => {
      if (!isEmail(gEmail.value)) { gEmail.classList.add('is-invalid'); gEmail.focus(); return say(CSV_ERRORS.bad_guardian_email, 'error'); }
      gEmail.classList.remove('is-invalid');
      const r = await api.guardianSave(q({ guardian: { studentEmail: student.value, guardianEmail: gEmail.value.trim().toLowerCase(), name: gName.value.trim(), language: gLang.value } }), opts);
      if (!r.ok) return fail(r);
      say('Guardian saved.', 'success');
      await load();
    }) } }, icon('plus', { size: 16 }), 'Add guardian');

    const csv = h('textarea', { class: 'textarea textarea--code gd-csv', 'aria-label': 'Roster CSV', placeholder: 'studentEmail,guardianEmail,name\nsam@school.org,pat@example.com,Pat Parent', dataset: { testid: 'guardians-csv' } });
    const file = h('input', { type: 'file', accept: '.csv,text/csv,text/plain', 'aria-label': 'Choose a CSV file', class: 'input', on: { change: async () => { const f = file.files && file.files[0]; if (f) csv.value = await f.text(); } } });
    const result = h('div', { role: 'status', 'aria-live': 'polite', dataset: { testid: 'guardians-import-result' } });
    mount(result, importNote);
    const importBtn = h('button', { class: 'btn btn--secondary', type: 'button', dataset: { testid: 'guardians-import' }, on: { click: () => run(async () => {
      const local = parseGuardianCsv(csv.value);
      if (!local.rows.length && !local.errors.length) return say(api.friendlyError('empty_csv'), 'error');
      const r = await api.guardianImport(q({ csv: csv.value }), opts);
      if (!r.ok) return fail(r);
      const d = r.data;
      importNote = [h('p', {}, `Added ${d.added}, updated ${d.updated}, skipped ${d.skipped}.`),
        d.errors && d.errors.length ? h('ul', { class: 'gd-errors' }, d.errors.map((e) => h('li', {}, `${e.line ? `Line ${e.line}` : e.student}: ${CSV_ERRORS[e.error] || api.friendlyError(e.error)}`))) : null];
      await load();
    }) } }, icon('upload', { size: 16 }), 'Import CSV');
    const classroomBtn = h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'guardians-classroom' }, on: { click: () => run(async () => {
      const r = await api.guardianImportClassroom(q(), opts);
      if (!r.ok) { importNote = [h('p', { class: 'gd-warn', role: 'alert' }, api.friendlyError(String(r.error).split(':')[0]) || r.error)]; mount(result, importNote); return; }
      importNote = [h('p', {}, `From Google Classroom: added ${r.data.added}, updated ${r.data.updated}, skipped ${r.data.skipped}.`)];
      await load();
    }) } }, icon('refresh', { size: 16 }), 'Import from Google Classroom');

    return h('div', { class: 'gd-card', dataset: { testid: 'guardians-list' } },
      h('h2', {}, 'Guardians'),
      rows.length
        ? h('div', { class: 'gd-table-wrap' }, h('table', { class: 'gd-table' }, h('caption', { class: 'sr-only' }, 'Guardians in this class'),
          h('thead', {}, h('tr', {}, ['Student', 'Guardian', 'Name', 'Language', ''].map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows)))
        : h('p', { class: 'muted', dataset: { testid: 'guardians-none' } }, 'No guardians yet. Add one below or import a roster.'),
      h('div', { class: 'gd-grid' }, field('Student', student), field('Guardian email', gEmail), field('Guardian name', gName), field('Email language', gLang)),
      h('div', { class: 'gd-actions' }, add),
      h('h2', {}, 'Import'),
      h('p', { class: 'gd-note' }, 'Paste a roster with the columns studentEmail, guardianEmail and name (an optional language column takes en or es). Students must be on this class roster.'),
      csv, h('div', { class: 'gd-actions' }, file, importBtn, classroomBtn), result);
  }

  /* ---------------------------------------------------------------- preview card */
  function previewCard() {
    const student = h('select', { class: 'select', 'aria-label': 'Student to preview', dataset: { testid: 'guardians-preview-student' } }, rosterOf().map((e) => h('option', { value: e }, e)));
    const lang = h('select', { class: 'select', 'aria-label': 'Email language', dataset: { testid: 'guardians-preview-language' } }, LANGUAGES.map((l) => h('option', { value: l.id }, l.label)));
    const out = h('div', { dataset: { testid: 'guardians-preview-body' } }, h('p', { class: 'muted' }, 'Choose a student to see the exact email.'));
    const test = h('button', { class: 'btn btn--ghost', type: 'button', dataset: { testid: 'guardians-test' }, disabled: true, on: { click: () => run(async () => {
      const r = await api.guardianSendTest(q({ studentEmail: student.value }), opts);
      if (!r.ok) return fail(r);
      say(`Test email sent to ${r.data.to}.`, 'success');
    }) } }, icon('send', { size: 16 }), 'Send test to me');
    const button = h('button', { class: 'btn btn--secondary', type: 'button', dataset: { testid: 'guardians-preview' }, on: { click: () => run(async () => {
      if (!student.value) return say('This class has no students yet.', 'error');
      const r = await api.guardianPreview(q({ studentEmail: student.value, language: lang.value }), opts);
      if (!r.ok) return fail(r);
      const d = r.data;
      mount(out, h('div', { class: 'gd-mail' },
        h('p', { class: 'gd-mail__subject' }, 'Subject: ', h('strong', {}, d.subject)),
        digestNode(digestModel({ ...d.summary, links: d.summary.links }), { level: 3 }),
        d.noAppUrl ? h('p', { class: 'gd-warn' }, 'No site address is set, so the email will have no links. Add one above or set SITE_URL in the backend.') : null));
      test.disabled = false;
      if (!settings.previewed) { settings = { ...settings, previewed: true }; const sw = body.querySelector('[data-testid="guardians-enabled"]'); if (sw) sw.disabled = false; }
    }) } }, icon('eye', { size: 16 }), 'Preview email');
    return h('div', { class: 'gd-card', dataset: { testid: 'guardians-preview-card' } },
      h('h2', {}, 'Preview'),
      h('p', { class: 'gd-note' }, 'This is exactly what a guardian gets, using that student’s real work. The links here are placeholders.'),
      h('div', { class: 'gd-grid' }, field('Student', student), field('Language', lang)),
      h('div', { class: 'gd-actions' }, button, test), out);
  }

  function logCard() {
    return h('div', { class: 'gd-card', dataset: { testid: 'guardians-log' } }, h('h2', {}, 'Recent activity'),
      log.length ? h('ul', { class: 'gd-log' }, log.map((e) => h('li', {}, `${when(e.time)}: ${e.status === 'sent' ? `sent to ${e.guardianEmail}` : e.status === 'quota_low' ? 'paused, the daily email limit is nearly used' : e.status === 'unsubscribed' ? `${e.guardianEmail} unsubscribed` : `${e.status} ${e.guardianEmail}`.trim()}`)))
        : h('p', { class: 'muted' }, 'Nothing has been sent yet.'));
  }

  function paint() {
    if (!alive || !settings) return;
    mount(body, settingsCard(), guardiansCard(), previewCard(), logCard());
  }

  boot();
  return () => { alive = false; };
}
