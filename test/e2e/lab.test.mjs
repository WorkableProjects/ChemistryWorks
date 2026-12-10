// Lab notebooks (#74): a student works through a group lab (pre-lab, fails then passes the safety check, enters data, calculations are
// checked against their own numbers, photo, hand in); a student without the backend uses the bundled lab with simulated data;
// a teacher builds from a template, publishes, previews, and grades with the rubric.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startEnv, withSession, withAdminKey, unlockAdmin, signInStudentAs, tid, waitText, poll, STUDENT } from './helpers.mjs';

let env;
before(async () => { env = await startEnv(); });
after(async () => { await env.close(); });

const tpl = (code) => JSON.parse(fs.readFileSync(new URL(`../../data/templates/labs/${code}.json`, import.meta.url), 'utf8'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** A small stateful stand-in for Labs.gs, enough for one student and one teacher. */
function labBackend({ lab = tpl('LAB-HYDRATE'), conflictNext = false } = {}) {
  const st = { lab, sections: {}, version: {}, submission: null, grades: null, calls: [], conflictNext, group: { id: 'g1', name: 'Bench 1', emails: [STUDENT.email, 'bob@example.org'], joinCode: 'AB12C' } };
  const onGas = (b) => {
    if (!b || !/^lab/.test(String(b.action || ''))) return null;
    st.calls.push(b);
    switch (b.action) {
      case 'labGet': return { result: 'success', lab: st.lab, status: 'open', group: st.group, sections: st.sections, submission: st.submission, log: [], now: new Date().toISOString() };
      case 'labMyList': return { result: 'success', labs: [{ code: st.lab.code, title: st.lab.title, status: 'open' }] };
      case 'labPoll': return { result: 'success', sections: {}, group: st.group, log: [], status: 'open', now: new Date().toISOString() };
      case 'labSave': {
        const v = (st.version[b.sectionId] || 0) + 1;
        st.version[b.sectionId] = v;
        st.sections[b.sectionId] = { value: b.value, version: v, by: STUDENT.email, byName: 'Ada', at: new Date().toISOString() };
        if (st.conflictNext && b.sectionId === 'procedure') { st.conflictNext = false; return { result: 'success', version: v, at: new Date().toISOString(), conflict: true, previous: { by: 'bob@example.org', name: 'Bob', at: new Date().toISOString(), version: v } }; }
        return { result: 'success', version: v, at: new Date().toISOString() };
      }
      case 'labSubmit': st.submission = { status: 'submitted', submittedAt: new Date().toISOString(), released: false }; return { result: 'success', submission: st.submission };
      case 'labAdminList': return { result: 'success', labs: [{ code: st.lab.code, title: st.lab.title, status: 'open', updatedAt: '', submitted: st.submission ? 1 : 0, graded: st.grades ? 1 : 0 }] };
      case 'labResults': return { result: 'success', groups: [st.group], rubric: st.lab.rubric,
        students: [{ email: STUDENT.email, name: 'Ada Lovelace', groupId: 'g1', status: st.submission ? 'submitted' : 'working', submittedAt: st.submission?.submittedAt, auto: { earned: 6, possible: 7 }, graded: !!st.grades, total: st.grades?.total, possible: 15, released: !!st.grades?.released }] };
      case 'labNotebook': return { result: 'success', lab: st.lab, group: st.group, sections: st.sections, submission: { ...(st.submission || { status: 'submitted', submittedAt: new Date().toISOString() }), grades: {}, feedback: '' }, log: [] };
      case 'labGrade': st.grades = { grades: b.grades, total: Object.values(b.grades).reduce((a, x) => a + Number(x), 0), released: b.release === true, feedback: b.feedback }; return { result: 'success', submission: {} };
      case 'labPublish': st.published = b.lab; return { result: 'success', code: b.lab.code, status: b.status || 'open' };
      case 'labAdminGet': return { result: 'success', lab: st.lab, status: 'open', groups: [st.group] };
      case 'labSaveGroups': return { result: 'success', groups: b.groups.map((g) => ({ joinCode: 'ZZ99Z', ...g })) };
      default: return null;
    }
  };
  return { st, onGas };
}

const q = (page, id) => page.locator(tid(`lab-q-${id}`));
const type = (page, id, value) => page.locator(tid(id)).fill(value);

async function answerSafety(page, right) {
  await q(page, 'saf1').locator(tid(right ? 'option-a' : 'option-b')).click();
  await q(page, 'saf2').locator(tid(right ? 'tf-false' : 'tf-true')).click();
  await q(page, 'saf3').locator(tid('option-b')).click();
  await q(page, 'saf4').locator(tid('option-a')).click();
}

test('a student completes a group lab: safety gate, data, own-data calculation check, photo, hand in', () => withSession(env, {}, async (s) => {
  const { page } = s;
  const be = labBackend({ conflictNext: true });
  s.onGas = be.onGas;
  await signInStudentAs(s);
  await page.goto(`${s.url}/?view=lab&code=LAB-HYDRATE`);
  await page.locator(tid('lab-title')).waitFor();
  await waitText(page.locator(tid('lab-title')), /Percent composition of a hydrate/);
  await page.locator(tid('lab-group-code')).waitFor();
  await waitText(page.locator(tid('lab-group-code')), /AB12C/);
  await page.locator(tid('lab-data-locked')).waitFor(); // data entry is locked until the safety check passes

  // pre-lab
  await q(page, 'pre1').locator(tid('numeric-input')).fill('18.02');
  await q(page, 'pre2').locator(tid('option-a')).click();
  await page.locator(tid('lab-prelab-check')).click();
  await waitText(page.locator(tid('lab-prelab-result')), /2 of 2 correct/);

  // safety: wrong first, then right (retry is allowed)
  await answerSafety(page, false);
  await page.locator(tid('lab-safety-check')).click();
  await waitText(page.locator(tid('lab-safety-result')), /Fix the marked questions/);
  assert.equal(await page.locator(tid('lab-data-locked')).count(), 1);
  assert.equal(await page.locator(tid('lab-cell-0-m_crucible')).count(), 0);
  await answerSafety(page, true);
  await page.locator(tid('lab-safety-check')).click();
  await waitText(page.locator(tid('lab-safety-result')), /Safety check passed/);
  await page.locator(tid('lab-cell-0-m_crucible')).waitFor();
  assert.equal(await page.locator(tid('lab-data-locked')).count(), 0);
  await poll(() => be.st.calls.some((c) => c.action === 'labSave' && c.sectionId === 'safety' && c.value.passed === true), { message: 'safety pass saved' });

  // procedure, with a conflict notice from the group
  const steps = await page.locator('[data-testid^="lab-step-"][type="checkbox"]').count();
  assert.equal(steps, 5);
  for (let i = 0; i < steps; i++) await page.locator(tid(`lab-step-${i}`)).check();
  await page.locator(tid('lab-conflict')).waitFor({ state: 'visible' });
  await waitText(page.locator(tid('lab-conflict')), /Bob also changed Procedure/);

  // data, with a precision hint (the balance reads to 0.01 g)
  const cell = (r, c, v) => type(page, `lab-cell-${r}-${c}`, v);
  await cell(0, 'm_crucible', '18.50'); await cell(0, 'm_before', '20.00'); await cell(0, 'm_after', '19.5');
  await cell(1, 'm_crucible', '18.60'); await cell(1, 'm_before', '20.20'); await cell(1, 'm_after', '19.62');
  await page.locator(tid('lab-cell-0-m_after')).blur();
  await waitText(page.locator('#lab-msg-0-m_after'), /2 decimal places/);
  await cell(0, 'm_after', '19.46');
  await waitText(page.locator(tid('lab-data-status')), /6 of 6/);

  // calculations are checked against this student's own data: a slip in trial 2 is carried forward consistently
  const calc = (step, key, v) => type(page, `lab-calc-${step}-${key}`, v);
  const res = (step, key) => page.locator(tid(`lab-calc-result-${step}-${key}`));
  await calc('m_hydrate', 0, '1.50'); await waitText(res('m_hydrate', 0), /Matches your data/);
  await calc('m_hydrate', 1, '1.80'); await waitText(res('m_hydrate', 1), /Does not match your data/);
  await calc('m_water', 0, '0.54'); await calc('m_water', 1, '0.58');
  await calc('pct_water', 0, '36.0'); await waitText(res('pct_water', 0), /Matches your data/);
  await calc('pct_water', 1, '32.2'); await waitText(res('pct_water', 1), /Consistent with your earlier answer/);
  await waitText(res('pct_water', 0), /Percent error against 36.08/);
  await calc('avg_pct', 'all', '36.1'); await waitText(res('avg_pct', 'all'), /Matches your data/);
  await waitText(page.locator(tid('lab-calc-summary')), /6 of 7 answers match your data/);

  // a photo of the setup is stored on its own
  await page.locator(tid('lab-photo-file')).setInputFiles({ name: 'setup.png', mimeType: 'image/png', buffer: PNG });
  await page.locator(tid('lab-photo-1')).waitFor();
  await poll(() => be.st.calls.some((c) => c.action === 'labSave' && c.sectionId === 'data~p1' && /^data:image\//.test(c.value.url)), { message: 'photo saved' });

  // not ready until the conclusion is written
  assert.equal(await page.locator(tid('lab-submit')).isDisabled(), true);
  await waitText(page.locator(tid('lab-blockers')), /Conclusion and error analysis/);
  await type(page, 'lab-concl-c1', 'Our average was 36.1 percent, close to 36.08, so the percent error is 0.06 percent.');
  await type(page, 'lab-concl-c2', 'Heating too briefly leaves water in the sample and makes the result too low.');
  await poll(async () => !(await page.locator(tid('lab-submit')).isDisabled()), { message: 'submit enabled' });
  await waitText(page.locator(tid('lab-save-status')), /^Saved$/);
  await page.locator(tid('lab-submit')).click();
  await page.locator(tid('lab-submitted')).waitFor();
  const sub = be.st.calls.find((c) => c.action === 'labSubmit');
  assert.deepEqual(sub.auto, { earned: 6, possible: 7 });
  assert.ok(be.st.calls.some((c) => c.action === 'labSave' && c.sectionId === 'data' && c.value.cells[0].m_before === '20.00'));
  assert.equal(await page.locator(tid('lab-cell-0-m_crucible')).isDisabled(), true); // handed in: read only
}));

test('without a backend the bundled lab opens; simulated data fills the table, the graph and fit line appear and the checks run', () => withSession(env, { config: { GAS_WEB_APP_URL: '' } }, async (s) => {
  const { page } = s;
  await s.context.addInitScript(() => sessionStorage.setItem('cw:user', JSON.stringify({ name: 'Demo Student', email: 'demo@example.org', picture: null, provider: 'demo' })));
  await page.goto(`${s.url}/?view=lab&code=LAB-DENSITY`);
  await page.locator(tid('lab-offline')).waitFor();
  await waitText(page.locator(tid('lab-title')), /Density of metals/);
  assert.equal(await page.locator(tid('lab-group')).isVisible(), false); // groups need the backend, so this notebook is worked alone
  await page.locator(tid('lab-data-locked')).waitFor();
  await answerSafety(page, true);
  await page.locator(tid('lab-safety-check')).click();
  await page.locator(tid('lab-simulate')).waitFor();
  await page.locator(tid('lab-simulate')).click();
  await page.locator(tid('lab-simulate-confirm')).click();
  await waitText(page.locator(tid('lab-data-status')), /10 of 10/);
  await page.locator(tid('lab-simulated-note')).waitFor({ state: 'visible' });
  await page.locator(tid('lab-graph')).locator('svg').waitFor();
  await waitText(page.locator(tid('lab-graph-fit')), /Best-fit line: slope 2\.\d/);
  // the calculation check works on the simulated numbers
  const m = Number(await page.locator(tid('lab-cell-0-mass')).inputValue());
  const v = Number(await page.locator(tid('lab-cell-0-volume')).inputValue());
  await type(page, 'lab-calc-density-0', (m / v).toPrecision(3));
  await waitText(page.locator(tid('lab-calc-result-density-0')), /Matches your data/);
  await type(page, 'lab-calc-density-1', '99');
  await waitText(page.locator(tid('lab-calc-result-density-1')), /Does not match your data/);
  // kept on this device
  await page.reload();
  await page.locator(tid('lab-cell-0-mass')).waitFor();
  assert.equal(Number(await page.locator(tid('lab-cell-0-mass')).inputValue()), m);
}));

test('a teacher builds from a template, previews and publishes, then grades a hand-in with the rubric', () => withSession(env, {}, async (s) => {
  const { page } = s;
  const be = labBackend({});
  be.st.sections = {
    safety: { value: { answers: {}, passed: true, attempts: 2 }, version: 1 },
    data: { value: { cells: { 0: { m_crucible: '18.50', m_before: '20.00', m_after: '19.46' }, 1: { m_crucible: '18.60', m_before: '20.20', m_after: '19.62' } } }, version: 1 },
    calculations: { value: { answers: { m_hydrate: { 0: '1.50', 1: '1.80' }, m_water: { 0: '0.54', 1: '0.58' }, pct_water: { 0: '36.0', 1: '32.2' }, avg_pct: { all: '36.1' } } }, version: 1 },
    conclusion: { value: { answers: { c1: 'Close to the accepted value.', c2: 'Water left in the sample.' } }, version: 1 },
  };
  be.st.submission = { status: 'submitted', submittedAt: new Date().toISOString(), released: false };
  const inner = be.onGas;
  s.onGas = (b) => inner(b) || (b && b.action === 'listClasses' ? { result: 'success', classes: [{ id: 'c1', name: 'Period 1', period: '1', emails: ['a@x.org', 'b@x.org', 'c@x.org', 'd@x.org', 'e@x.org'] }] } : null);
  await withAdminKey(s);
  await unlockAdmin(s.page, s.url, { dashboard: true });
  await page.locator(tid('tab-labs')).click();
  await page.locator(tid('labs')).waitFor();
  await page.locator(tid('lab-row-LAB-HYDRATE')).waitFor();

  // build from a template: it validates, previews as a student, and publishes
  await page.locator(tid('lab-template-LAB-DENSITY')).click();
  await waitText(page.locator(tid('lab-code')).first().locator('xpath=ancestor::label'), /Lab code/);
  assert.equal(await page.locator(tid('lab-code')).inputValue(), 'LAB-DENSITY');
  await page.locator(tid('lab-code')).fill('');
  await page.locator(tid('lab-validate')).click();
  await waitText(page.locator(tid('lab-errors')), /add a code/);
  await page.locator(tid('lab-code')).fill('lab-density-2');
  await page.locator(tid('lab-publish')).click();
  await poll(() => be.st.published, { message: 'published' });
  assert.equal(be.st.published.code, 'LAB-DENSITY-2');
  assert.equal(be.st.published.sections.find((x) => x.kind === 'graph').xColumn, 'volume');
  await waitText(page.locator(tid('lab-publish-status')), /view=lab&code=LAB-DENSITY-2/);
  await page.locator(tid('lab-preview')).click();
  await page.locator(tid('lab-preview')).waitFor(); // the student view shows the preview note
  await waitText(page.locator(tid('lab-title')), /Density of metals/);
  await page.locator(tid('lab-preview-back')).click();
  await page.locator(tid('lab-code')).waitFor(); // the draft is still open in the builder

  // groups: split a class
  await page.locator(tid('lab-groups-open')).click();
  await page.locator(tid('lab-groups-class')).selectOption('c1');
  await page.locator(tid('lab-groups-size')).fill('3');
  await page.locator(tid('lab-groups-auto')).click();
  await page.locator(tid('lab-group-row-g1')).waitFor();
  await page.locator(tid('lab-group-row-g2')).waitFor();
  await page.locator(tid('lab-groups-save')).click();
  await poll(() => be.st.calls.find((c) => c.action === 'labSaveGroups'), { message: 'groups saved' });
  const saved = be.st.calls.find((c) => c.action === 'labSaveGroups');
  assert.deepEqual(saved.groups.map((g) => g.emails.length).sort(), [2, 3]);

  // grading
  await page.goto(`${s.url}/?admin=true&app=cw&section=labs`);
  await page.locator(tid('lab-row-LAB-HYDRATE')).waitFor();
  await page.locator(tid('lab-results-LAB-HYDRATE')).click();
  await page.locator(tid(`lab-student-${STUDENT.email}`)).click();
  await page.locator(tid('lab-notebook')).waitFor();
  await waitText(page.locator(tid('lab-grade-calc-summary')), /6 of 7 answers match/);
  await waitText(page.locator(tid('lab-grade-calc-summary')), /after an earlier slip/);
  await waitText(page.locator(tid('lab-view-safety')), /Passed after 2 attempts/);
  await waitText(page.locator(tid('lab-view-concl-c1')), /Close to the accepted value/);
  await page.locator(tid('lab-rubric-data')).fill('4');
  await page.locator(tid('lab-rubric-calc')).fill('3');
  await page.locator(tid('lab-rubric-error')).fill('3.5');
  await page.locator(tid('lab-rubric-concl')).fill('2');
  await waitText(page.locator(tid('lab-grade-total')), /12.5 of 15/);
  await page.locator(tid('lab-feedback')).fill('Good data. Show the percent error work.');
  await page.locator(tid('lab-grade-release')).click();
  await waitText(page.locator(tid('lab-grade-status')), /released to the student/);
  const g = be.st.calls.find((c) => c.action === 'labGrade');
  assert.deepEqual(g.grades, { data: 4, calc: 3, error: 3.5, concl: 2 });
  assert.equal(g.release, true);
  assert.equal(g.feedback, 'Good data. Show the percent error work.');
}));
