// Assign dialog: library test, one or more classes, opens / due, late, instructions, modes, required, publish later.
import { h, openModal, toast } from '../../../ui.js';
import { field, switchEl } from '../common.js';
import { classroomErrorText } from '../classroom-sync.js';
import { loadTest } from '../../../lib/tests.js';
import { modesForTest } from '../../../lib/modes/index.js';
import { saveAssignment, adminCall } from '../../../lib/api.js';
import { ensureCss } from '../../../lib/css-loader.js';
import { EXTRA_TIME_CHOICES, isEmptyVariant, accommodationBody, describeVariant } from '../../../lib/differentiate.js';
import { publishedTestsResource } from '../data.js';
import { assignmentsRes, creds, toLocalInput, fromLocalInput } from './data.js';

/**
 * `assignment` edits one; `copyFrom` pre-fills a new one ("Copy to class"); `classId` pre-selects a class.
 * `classes` is the class list ([{ id, name, period, emails }]). `testCodes` pre-selects tests from the library; more than one
 * assigns each of them to every chosen class with the same dates (modes stay "every mode the test offers").
 */
export function openAssignDialog(ctx, { classes, classId = '', assignment = null, copyFrom = null, testCodes = [], onSaved } = {}) {
  ensureCss('planner');
  const multi = testCodes.length > 1;
  const src = assignment || copyFrom || (testCodes.length === 1 ? { testCode: testCodes[0] } : {});
  const editing = !!assignment;
  const fresh = !assignment && !copyFrom;
  const tests = publishedTestsResource();
  const test = h('select', { class: 'select', 'aria-label': 'Test', dataset: { testid: 'assign-test' } }, h('option', { value: '' }, 'Loading tests'));
  const fillTests = (list) => {
    const cur = test.value || src.testCode || '';
    test.replaceChildren(h('option', { value: '' }, 'Choose a test'), ...list.map((t) => h('option', { value: t.code, selected: t.code === cur }, `${t.code} · ${t.title}`)));
    if (cur && !list.some((t) => t.code === cur)) test.append(h('option', { value: cur, selected: true }, cur));
    if (cur) test.value = cur;
  };
  if (tests.peek()) fillTests(tests.peek());
  tests.get().then(fillTests).catch(() => { test.replaceChildren(h('option', { value: src.testCode || '' }, src.testCode || 'Could not load tests')); });

  const picked = new Set(editing ? [src.classId] : (fresh && classId ? [classId] : []));
  const classBoxes = (classes || []).map((c) => {
    const box = h('input', { type: 'checkbox', checked: picked.has(c.id), disabled: editing, dataset: { testid: `assign-class-${c.id}` },
      on: { change: () => { if (box.checked) picked.add(c.id); else picked.delete(c.id); showClassroom(); if (typeof drawDiffStudents === 'function') drawDiffStudents(); } } });
    return h('label', { class: 'row' }, box, h('span', {}, c.name, c.period ? ` · Period ${c.period}` : ''));
  });

  // "Post to Google Classroom" only appears when a chosen class is linked.
  const linkedIds = new Set((classes || []).filter((c) => c.classroomCourseId).map((c) => c.id));
  let postOn = !!src.classroomCourseWorkId;
  const classroomHost = h('div', { dataset: { testid: 'assign-classroom-host' } });
  const classroomSwitch = switchEl({ label: 'Post to Google Classroom', hint: 'Creates the assignment in Classroom so grades can sync back.', checked: postOn, testid: 'assign-classroom', onChange: (v) => { postOn = v; } });
  function showClassroom() {
    const any = [...picked].some((id) => linkedIds.has(id));
    classroomHost.replaceChildren(...(any ? [classroomSwitch] : []));
  }
  showClassroom();

  const opens = h('input', { class: 'input', type: 'datetime-local', value: toLocalInput(src.opensAt), dataset: { testid: 'assign-opens' } });
  const due = h('input', { class: 'input', type: 'datetime-local', value: toLocalInput(src.dueAt), dataset: { testid: 'assign-due' } });
  const publish = h('input', { class: 'input', type: 'datetime-local', value: toLocalInput(src.publishAt), dataset: { testid: 'assign-publish' } });
  const late = h('input', { type: 'checkbox', checked: src.lateAllowed !== false, dataset: { testid: 'assign-late' } });
  const required = h('input', { type: 'checkbox', checked: fresh ? true : !!src.required, dataset: { testid: 'assign-required' } });
  const instructions = h('textarea', { class: 'textarea', rows: 3, maxlength: '2000', dataset: { testid: 'assign-instructions' } });
  instructions.value = src.instructions || '';

  // Allowed modes come from the chosen test; every box ticked (or none) = every mode the test offers.
  const modeHost = h('div', { class: 'hub-modes', dataset: { testid: 'assign-modes' } });
  let modeBoxes = [];
  const wantedModes = new Set(src.modes || []);
  async function drawModes() {
    const code = test.value;
    modeBoxes = [];
    if (!code) { modeHost.replaceChildren(h('p', { class: 'faint' }, 'Choose a test to see its modes')); return; }
    modeHost.replaceChildren(h('p', { class: 'faint' }, 'Loading modes'));
    try {
      const { test: t } = await loadTest(code, { config: ctx.config });
      if (test.value !== code) return;
      const rows = modesForTest(t).filter((m) => m.available);
      modeBoxes = rows.map((m) => ({ id: m.mode.id, box: h('input', { type: 'checkbox', checked: !wantedModes.size || wantedModes.has(m.mode.id) }) }));
      modeHost.replaceChildren(...rows.map((m, i) => h('label', { class: 'row' }, modeBoxes[i].box, h('span', {}, m.mode.label || m.mode.id))));
    } catch { modeHost.replaceChildren(h('p', { class: 'faint' }, 'Modes are not available for this test. Students can use any mode it offers.')); }
  }
  test.addEventListener('change', drawModes);
  drawModes();

  // Differentiated version: one variant for chosen students, applied as accommodations for this test.
  const diffHost = h('fieldset', { class: 'hub-fieldset', dataset: { testid: 'assign-diff' } });
  const diffPicked = new Set();
  const diffTime = h('select', { class: 'select', 'aria-label': 'Extra time', dataset: { testid: 'assign-diff-time' } }, EXTRA_TIME_CHOICES.map((n) => h('option', { value: String(n) }, n ? `+${n}%` : 'No extra time')));
  const diffFewer = h('input', { type: 'checkbox', dataset: { testid: 'assign-diff-fewer' } });
  const diffAloud = h('input', { type: 'checkbox', dataset: { testid: 'assign-diff-readaloud' } });
  const diffList = h('div', { class: 'diff-students', dataset: { testid: 'assign-diff-students' } });
  const rosterEmails = () => [...new Set((classes || []).filter((c) => picked.has(c.id)).flatMap((c) => c.emails || []).map((e) => String(e).toLowerCase()))].sort();
  function drawDiffStudents() {
    const all = rosterEmails();
    [...diffPicked].forEach((e) => { if (!all.includes(e)) diffPicked.delete(e); });
    diffList.replaceChildren(...(all.length ? all.map((e) => h('label', { class: 'row' },
      h('input', { type: 'checkbox', checked: diffPicked.has(e), 'aria-label': `Give ${e} the differentiated version`, dataset: { testid: `assign-diff-student-${e}` }, on: { change: (ev) => { if (ev.target.checked) diffPicked.add(e); else diffPicked.delete(e); } } }),
      h('span', {}, e))) : [h('p', { class: 'faint' }, 'Choose a class to see its students')]));
  }
  if (!editing) {
    diffHost.append(h('legend', { class: 'field__label' }, 'Differentiated version (optional)'),
      h('div', { class: 'diff-box' },
        h('p', { class: 'faint' }, 'Give some students extra time, fewer answer choices or read-aloud on this test. It is saved as an accommodation for each student and stays until you remove it under Accommodations.'),
        diffList,
        h('div', { class: 'hub-grid' }, field('Extra time', diffTime),
          h('div', { class: 'stack' },
            h('label', { class: 'row' }, diffFewer, h('span', {}, 'Fewer choices (one wrong option removed in multiple choice)')),
            h('label', { class: 'row' }, diffAloud, h('span', {}, 'Read-aloud on')))),
        h('div', { class: 'row' }, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'assign-diff-all' }, on: { click: () => { rosterEmails().forEach((e) => diffPicked.add(e)); drawDiffStudents(); } } }, 'Select all students'),
          h('button', { class: 'btn btn--ghost btn--sm', type: 'button', on: { click: () => { diffPicked.clear(); drawDiffStudents(); } } }, 'Clear'))));
    drawDiffStudents();
  }
  const variant = () => ({ extraTimePercent: Number(diffTime.value) || 0, fewerChoices: diffFewer.checked, readAloud: diffAloud.checked });

  const err = h('p', { class: 'field-error', role: 'alert' });
  return openModal({
    title: editing ? 'Edit assignment' : copyFrom ? 'Copy to class' : 'Assign a test', testid: 'assignment-form', wide: true,
    body: h('div', { class: 'stack hub-admin' },
      multi ? h('div', { class: 'field', dataset: { testid: 'assign-tests' } }, h('span', { class: 'field__label' }, 'Tests'), h('p', {}, testCodes.join(', ')), h('span', { class: 'field__hint' }, 'Each test is assigned to every class you choose, with the same dates. Students can use every mode a test offers.')) : field('Test', test),
      h('fieldset', { class: 'hub-fieldset' }, h('legend', { class: 'field__label' }, 'Classes'), ...(classBoxes.length ? classBoxes : [h('p', { class: 'faint' }, 'Create a class first')])),
      h('div', { class: 'hub-grid' }, field('Opens', opens, 'Leave empty to open now'), field('Due', due)),
      h('label', { class: 'row' }, late, h('span', {}, 'Allow late work')),
      h('label', { class: 'row' }, required, h('span', {}, 'Required (otherwise optional practice)')),
      field('Instructions', instructions),
      multi ? null : h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Allowed modes'), modeHost),
      classroomHost,
      field('Publish later', publish, 'Students see it from this time. Leave empty to publish now'),
      editing ? null : diffHost,
      err),
    actions: [{ label: 'Cancel', variant: 'ghost' }, { label: editing ? 'Save' : 'Assign', variant: 'primary', testid: 'assign-save', onClick: async (close) => {
      err.textContent = '';
      if (!multi && !test.value) { err.textContent = 'Choose a test'; return; }
      if (!picked.size) { err.textContent = 'Choose at least one class'; return; }
      const v = variant();
      if (!editing && !isEmptyVariant(v) && !diffPicked.size) { err.textContent = 'Choose the students who get the differentiated version, or clear its options.'; return; }
      if (!editing && isEmptyVariant(v) && diffPicked.size) { err.textContent = 'Choose extra time, fewer choices or read-aloud for the selected students, or clear the selection.'; return; }
      const chosen = multi ? [] : modeBoxes.filter((x) => x.box.checked).map((x) => x.id);
      const modes = multi || chosen.length === modeBoxes.length ? [] : chosen;
      const codes = multi ? testCodes : [test.value];
      const base = { testCode: test.value, instructions: instructions.value.trim(), opensAt: fromLocalInput(opens.value), dueAt: fromLocalInput(due.value),
        lateAllowed: late.checked, required: required.checked, modes, publishAt: fromLocalInput(publish.value) };
      const targets = editing ? [src.classId] : [...picked];
      const jobs = targets.flatMap((cid) => codes.map((code) => ({ cid, code })));
      const issues = [];
      const out = await assignmentsRes().optimistic((d) => d, async () => {
        const rs = await Promise.all(jobs.map(({ cid, code }) => saveAssignment({ ...creds(), assignment: { ...base, testCode: code, classId: cid, ...(editing ? { id: src.id } : {}) }, postToClassroom: postOn && linkedIds.has(cid) })));
        rs.forEach((r) => { if (r.ok && r.data.classroomError) issues.push(classroomErrorText(r.data.classroomError, r.data.classroomDetail)); });
        const bad = rs.find((r) => !r.ok);
        if (bad) throw new Error(bad.error || 'Request failed');
        return { ok: true, rows: rs.map((r) => r.data.assignment).filter(Boolean) };
      }, { message: 'Could not save the assignment', retry: false,
        onSuccess: (d, r) => { const ids = new Set(r.rows.map((x) => x.id)); return [...(d || []).filter((x) => !ids.has(x.id)), ...r.rows]; } });
      if (!out.ok) { err.textContent = out.error && out.error.message ? out.error.message : 'Could not save'; return; }
      close();
      toast(editing ? 'Assignment saved' : multi ? `Assigned ${codes.length} tests to ${targets.length} class${targets.length === 1 ? '' : 'es'}` : `Assigned to ${targets.length} class${targets.length === 1 ? '' : 'es'}`, { type: 'success' });
      if (!editing && !isEmptyVariant(v) && diffPicked.size) {
        const failed = await applyVariant([...diffPicked], codes, v);
        toast(failed ? `Assigned, but ${failed} accommodation${failed === 1 ? '' : 's'} could not be saved. Add them under Accommodations.` : `Applied ${describeVariant(v)} for ${diffPicked.size} student${diffPicked.size === 1 ? '' : 's'}`,
          { type: failed ? 'warning' : 'success', timeout: failed ? 10000 : 4000 });
      }
      if (issues.length) toast(`Saved, but not posted to Classroom. ${issues[0]}`, { type: 'warning', timeout: 10000 });
      onSaved?.(out.result.rows);
    } }],
  });
}

/** Saves the variant as an accommodation for each student and test (stronger existing settings stay). Returns how many failed. */
async function applyVariant(emails, codes, variant) {
  const listed = await adminCall('getAccommodations', {}, creds());
  const existing = listed.ok && Array.isArray(listed.data.accommodations) ? listed.data.accommodations : [];
  let failed = 0;
  for (const email of emails) {
    for (const code of codes) {
      const cur = existing.find((a) => String(a.email).toLowerCase() === email && String(a.testCode).toUpperCase() === String(code).toUpperCase()) || null;
      const r = await adminCall('saveAccommodation', accommodationBody(email, code, variant, cur), creds());
      if (!r.ok) failed++;
    }
  }
  return failed;
}
