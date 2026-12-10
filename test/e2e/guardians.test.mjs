// Guardian updates (#77): a teacher adds a guardian, imports a CSV, previews the email and turns updates on; a guardian opens the
// read-only page from a link with no sign-in, and can stop the emails.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startEnv, withSession, withAdminKey, unlockAdmin, tid, waitText } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const CLASS = { id: 'c1', name: 'Period 1', period: '1', emails: ['sam@school.org', 'ana@school.org'], updated_at: '', updated_by: '' };
const SUMMARY = {
  studentName: 'Sam Student', className: 'Period 1', language: 'en', sections: { grades: true, missing: true, upcoming: true, tutoring: true, skills: true },
  grades: [{ title: 'Ionic quiz', percent: 85, day: '2026-11-13' }], missing: [], upcoming: [{ title: 'Gas laws test', day: '2026-11-21' }],
  sessions: [{ day: '2026-11-16' }], skills: { improving: ['Ionic formulas'], needsWork: ['Naming'] },
};

/** A tiny stateful stand-in for the Guardians.gs actions the teacher screen uses. */
function teacherBackend() {
  const st = { guardians: [], settings: { enabled: false, frequency: 'weekly', weekday: 1, previewed: false, sections: { grades: true, missing: true, upcoming: true, tutoring: true, skills: true }, appUrl: '' }, calls: [] };
  const onGas = (b) => {
    if (!b || !b.action) return null;
    if (/^guardian/.test(b.action)) st.calls.push(b);
    switch (b.action) {
      case 'listClasses': return { result: 'success', classes: [CLASS] };
      case 'guardianList': return { result: 'success', guardians: st.guardians, settings: st.settings, log: [] };
      case 'guardianSave': st.guardians.push({ classId: 'c1', active: true, unsubscribed: false, ...b.guardian }); return { result: 'success', added: true };
      case 'guardianRemove': st.guardians = st.guardians.filter((g) => !(g.studentEmail === b.studentEmail && g.guardianEmail === b.guardianEmail)); return { result: 'success' };
      case 'guardianImport': {
        const lines = b.csv.split('\n');
        const errors = [];
        let added = 0;
        lines.forEach((l, i) => {
          if (!l || /^studentEmail/.test(l)) return;
          const [s, g, n] = l.split(',');
          if (!/@/.test(g || '')) errors.push({ line: i + 1, error: 'bad_guardian_email' });
          else (st.guardians.push({ classId: 'c1', active: true, unsubscribed: false, language: 'en', studentEmail: s, guardianEmail: g, name: n || '' }), added++);
        });
        return { result: 'success', added, updated: 0, skipped: errors.length, errors };
      }
      case 'guardianPreview':
        st.settings.previewed = true;
        return { result: 'success', summary: { ...SUMMARY, language: b.language || 'en', links: { view: 'https://x.test/?view=guardian&t=example', unsubscribe: 'https://x.test/?view=guardian&t=example&unsubscribe=1' } },
          subject: 'Progress update for Sam: Period 1', text: '', html: '', noAppUrl: false };
      case 'guardianSaveSettings':
        if (b.settings.enabled && !st.settings.previewed) return { result: 'error', error: 'preview_required' };
        st.settings = { ...st.settings, ...b.settings };
        return { result: 'success', settings: st.settings };
      case 'guardianSendTest': return { result: 'success', to: 'teacher@school.org' };
      default: return null;
    }
  };
  return { st, onGas };
}

test('a teacher adds a guardian, imports a CSV, previews the email and turns updates on', () => withSession(env, {}, async (s) => {
  const { page } = s;
  const be = teacherBackend();
  s.onGas = be.onGas;
  await withAdminKey(s);
  await unlockAdmin(page, s.url, { dashboard: true });
  await page.locator(tid('tab-guardians')).click();
  await page.locator(tid('guardians')).waitFor();
  await page.locator(tid('guardians-none')).waitFor();

  // updates cannot be switched on before a preview was opened
  assert.equal(await page.locator(tid('guardians-enabled')).isDisabled(), true);

  // 1. add one guardian by hand
  await page.locator(tid('guardian-student')).selectOption('sam@school.org');
  await page.locator(tid('guardian-email')).fill('pat@example.com');
  await page.locator(tid('guardian-name')).fill('Pat Parent');
  await page.locator(tid('guardian-language')).selectOption('es');
  await page.locator(tid('guardian-add')).click();
  const row = page.locator(tid('guardian-row-sam@school.org-pat@example.com'));
  await row.waitFor();
  await waitText(row, /Pat Parent/);
  await waitText(row, /Spanish/);
  const saved = be.st.calls.find((c) => c.action === 'guardianSave');
  assert.deepEqual([saved.classId, saved.guardian.studentEmail, saved.guardian.guardianEmail, saved.guardian.language], ['c1', 'sam@school.org', 'pat@example.com', 'es']);

  // a bad address is stopped in the browser
  await page.locator(tid('guardian-email')).fill('not-an-email');
  await page.locator(tid('guardian-add')).click();
  assert.equal(be.st.calls.filter((c) => c.action === 'guardianSave').length, 1);

  // 2. import a CSV: one good line, one bad line
  await page.locator(tid('guardians-csv')).fill('studentEmail,guardianEmail,name\nana@school.org,rosa@example.com,Rosa\nana@school.org,nope,Nobody');
  await page.locator(tid('guardians-import')).click();
  await waitText(page.locator(tid('guardians-import-result')), /Added 1, updated 0, skipped 1/);
  await waitText(page.locator(tid('guardians-import-result')), /Line 3: The guardian email is not valid/);
  await page.locator(tid('guardian-row-ana@school.org-rosa@example.com')).waitFor();

  // 3. preview the exact email for a student
  await page.locator(tid('guardians-preview-student')).selectOption('sam@school.org');
  await page.locator(tid('guardians-preview')).click();
  const body = page.locator(tid('guardians-preview-body'));
  await waitText(body, /Progress update for Sam/);
  await waitText(body, /Ionic quiz: 85% \(released Nov 13\)/);
  await waitText(body, /Gas laws test \(due Nov 21\)/);
  await waitText(body, /Getting stronger: Ionic formulas/);
  await waitText(body, /Needs more practice: Naming/);
  assert.doesNotMatch(await body.textContent(), /!/);
  await page.locator(tid('guardians-preview-language')).selectOption('es');
  await page.locator(tid('guardians-preview')).click();
  await waitText(body, /Informe de progreso de Sam/);
  await waitText(body, /Calificaciones nuevas/);

  // 4. a test email goes to the teacher
  await page.locator(tid('guardians-test')).click();
  await poll(() => be.st.calls.some((c) => c.action === 'guardianSendTest'));
  assert.equal(be.st.calls.find((c) => c.action === 'guardianSendTest').studentEmail, 'sam@school.org');

  // 5. now updates can go on: every other week on Friday, without the skills section
  assert.equal(await page.locator(tid('guardians-enabled')).isDisabled(), false);
  await page.locator('.adm-switch__track').first().click();
  assert.equal(await page.locator(tid('guardians-enabled')).isChecked(), true);
  await page.locator(tid('guardians-frequency')).selectOption('biweekly');
  await page.locator(tid('guardians-weekday')).selectOption('5');
  await page.locator(tid('guardians-section-skills')).uncheck();
  await page.locator(tid('guardians-save')).click();
  await poll(() => be.st.settings.enabled === true);
  assert.deepEqual([be.st.settings.frequency, be.st.settings.weekday, be.st.settings.sections.skills, be.st.settings.sections.grades], ['biweekly', 5, false, true]);

  // 6. remove a guardian
  await page.locator(tid('guardian-remove-ana@school.org-rosa@example.com')).click();
  await page.locator(tid('guardian-row-ana@school.org-rosa@example.com')).waitFor({ state: 'detached' });
}));

async function poll(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error('condition not met');
}

test('a guardian opens the read-only page from the emailed link with no sign-in', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.onGas = (b) => {
    if (b.action === 'guardianSummary') return b.t === 'good-token' ? { result: 'success', summary: SUMMARY, expiresAt: '2026-12-18T09:30:00.000Z' } : { result: 'error', error: 'expired_token' };
    return null;
  };
  await page.goto(`${s.url}/?view=guardian&t=good-token`);
  const sum = page.locator(tid('guardian-summary'));
  await sum.waitFor();
  assert.equal(await page.locator(tid('landing')).count(), 0, 'no sign-in screen');
  await waitText(sum, /Progress update for Sam/);
  await waitText(sum, /Ionic quiz: 85% \(released Nov 13\)/);
  await waitText(sum, /Gas laws test \(due Nov 21\)/);
  await waitText(sum, /Session on Nov 16/);
  await waitText(sum, /Nothing is missing\./);
  assert.doesNotMatch(await page.locator(tid('guardian')).textContent(), /ada@|sam@|@school/, 'no email addresses on the page');
  await waitText(page.locator(tid('guardian')), /This link works until Dec 18/);
  assert.equal(s.gas.filter((b) => b.action === 'guardianSummary').length, 1);
  assert.equal(s.gas[0].idToken, undefined, 'no sign-in token is sent');
}));

test('an expired or missing link says so plainly', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.onGas = () => ({ result: 'error', error: 'expired_token' });
  await page.goto(`${s.url}/?view=guardian&t=old`);
  await waitText(page.locator(tid('guardian-error')), /This link has expired/);
  await page.goto(`${s.url}/?view=guardian`);
  await waitText(page.locator(tid('guardian-error')), /not valid/);
}));

test('the unsubscribe link asks first, then stops the emails', () => withSession(env, {}, async (s) => {
  const { page } = s;
  s.onGas = (b) => (b.action === 'guardianUnsubscribe' ? { result: 'success' } : null);
  await page.goto(`${s.url}/?view=guardian&t=tok&unsubscribe=1`);
  await page.locator(tid('guardian-unsubscribe')).waitFor();
  assert.equal(s.gas.filter((b) => b.action === 'guardianUnsubscribe').length, 0, 'opening the link does not unsubscribe by itself');
  await page.locator(tid('guardian-unsubscribe')).click();
  await waitText(page.locator(tid('guardian-unsubscribed')), /will not get these emails any more/);
  assert.equal(s.gas.find((b) => b.action === 'guardianUnsubscribe').t, 'tok');
}));
