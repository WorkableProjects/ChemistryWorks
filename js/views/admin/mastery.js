// Admin > Skills heat map: pick a class, see every student's level on every skill (a question tag), click a cell for the
// wrong answers behind it and assign targeted practice. Computed in the browser from the submissions the Sheet returns.
// Contract testids: mastery-class, mastery-grid, mastery-cell-<email>-<tag>, mastery-drawer, mastery-assign, mastery-wrong.

import { h, mount, icon, toast, openModal } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { adminCall } from '../../lib/api.js';
import { hasAdminAuth, adminKey } from '../../lib/admin-session.js';
import { resource } from '../../lib/store.js';
import { loadTest } from '../../lib/tests.js';
import { LEVELS, LEVEL_LABELS } from '../../lib/mastery.js';
import { classHeatmap, wrongAnswers, createPracticeAssignment } from '../../lib/mastery-api.js';
import { sheetTagsResource } from '../../lib/tags.js';
import { levelChip } from '../skills.js';
import { emptyState, skeleton } from './common.js';
import { resultsResource } from './data.js';
import { normalizeRow } from './stats.js';

const LEVEL_ICON = { none: 'minus', developing: 'chart', proficient: 'check', mastered: 'award' };

export function renderMastery(root, ctx, { goSettings } = {}) {
  ensureCss('skills');
  const gasUrl = ctx.config.GAS_WEB_APP_URL;
  if (!gasUrl || !hasAdminAuth()) {
    mount(root, emptyState('key', 'Connect the backend first', 'The skills heat map reads your students’ results from the Google Sheet.', 'mastery-no-auth'),
      goSettings ? h('button', { class: 'btn btn--primary', type: 'button', on: { click: goSettings } }, 'Open Settings') : null);
    return undefined;
  }
  let alive = true;
  let classes = [];
  let rows = [];
  let classId = '';
  const tests = new Map(); // code -> test | null
  const testFor = (code) => tests.get(String(code)) || null;

  const classesRes = resource('classes', { fetch: async () => {
    const r = await adminCall('listClasses', {}, { gasUrl });
    if (!r.ok) throw new Error(r.error || 'Request failed');
    return r.data.classes || [];
  } });

  const select = h('select', { class: 'select', 'aria-label': 'Class', dataset: { testid: 'mastery-class' }, on: { change: () => { classId = select.value; paint(); } } });
  const status = h('p', { class: 'faint', role: 'status', 'aria-live': 'polite' }, 'Loading results');
  const grid = h('div', { class: 'heat-wrap', tabindex: '0', role: 'region', 'aria-label': 'Skills by student', dataset: { testid: 'mastery-grid' } }, skeleton(3));
  const legend = h('ul', { class: 'heat-legend', 'aria-label': 'Levels' }, LEVELS.map((l) => h('li', {}, levelChip(l))));
  mount(root, h('section', { class: 'heat', dataset: { testid: 'mastery' } },
    h('div', {}, h('h1', { class: 'adm-h2', 'data-view-title': '' }, 'Skills heat map'),
      h('p', { class: 'muted' }, 'Each cell is a student’s level on a skill, from graded work with recent answers counting the most. Select a cell to see the wrong answers and assign practice.')),
    h('div', { class: 'heat-bar' }, h('label', { class: 'adm-inline' }, h('span', { class: 'field__label' }, 'Class'), select),
      h('button', { class: 'btn btn--subtle btn--sm', type: 'button', dataset: { testid: 'mastery-refresh' }, on: { click: () => { status.textContent = 'Refreshing'; refresh(); } } }, icon('refresh', { size: 16 }), 'Refresh'), legend),
    status, grid));

  function paint() {
    if (!alive) return;
    const cls = classes.find((c) => c.id === classId);
    const students = cls ? cls.emails.map((e) => ({ email: e, name: '' })) : [];
    const data = classHeatmap(rows, testFor, students);
    if (!data.skills.length) {
      status.textContent = '';
      mount(grid, emptyState('chart', 'No skills to show yet', 'Skills come from questions that have tags. Tag questions in the builder, then grade some submissions.', 'mastery-empty'));
      return;
    }
    status.textContent = `${data.students.length} ${data.students.length === 1 ? 'student' : 'students'}, ${data.skills.length} ${data.skills.length === 1 ? 'skill' : 'skills'}`;
    const head = h('tr', {}, h('th', { scope: 'col' }, 'Student'),
      data.skills.map((s) => h('th', { scope: 'col', dataset: { testid: `mastery-skill-${s.tag}` } }, s.name)));
    const body = data.students.map((st) => h('tr', { dataset: { testid: `mastery-row-${st.email}` } },
      h('th', { scope: 'row' }, st.name || st.email),
      data.skills.map((s) => {
        const e = st.cells[s.tag];
        const level = e ? e.level : 'none';
        const label = `${st.name || st.email}, ${s.name}: ${LEVEL_LABELS[level]}`;
        return h('td', {}, h('button', { type: 'button', class: ['heat-cell', `heat-cell--${level}`], 'aria-label': `${label}. Open details`,
          dataset: { testid: `mastery-cell-${st.email}-${s.tag}`, level }, on: { click: () => openDrawer(data, s, st) } },
        icon(LEVEL_ICON[level], { size: 14 }), h('span', { class: 'heat-cell__t' }, LEVEL_LABELS[level])));
      })));
    mount(grid, h('table', { class: 'heat-table' }, h('caption', { class: 'sr-only' }, 'Skills by student. Each cell shows a level.'), h('thead', {}, head), h('tbody', {}, body)));
  }

  function openDrawer(data, skill, student) {
    const picks = data.students.filter((s) => s.cells[skill.tag]).map((s) => ({ ...s, level: s.cells[skill.tag].level }));
    const chosen = new Set(picks.filter((s) => s.level === 'developing' || s.email === student.email).map((s) => s.email));
    const wrongHost = h('ul', { class: 'heat-wrong', dataset: { testid: 'mastery-wrong' } });
    const msg = h('p', { class: 'faint', role: 'status', 'aria-live': 'polite' });
    const drawWrong = () => {
      const list = wrongAnswers(rows, testFor, skill.tag, [...chosen]);
      wrongHost.replaceChildren(...(list.length ? list.map((w) => h('li', { dataset: { testid: 'mastery-wrong-item' } },
        h('span', { class: 'heat-wrong__who' }, w.name),
        h('span', { class: 'heat-wrong__q' }, w.text),
        h('span', { class: 'heat-wrong__a' }, `Answered: ${w.given || 'no answer'}. Correct: ${w.correct || 'not shown'}.`))) : [h('li', {}, 'No wrong answers on this skill for the chosen students.')]));
    };
    const list = h('ul', { class: 'heat-students', dataset: { testid: 'mastery-students' } }, picks.map((s) => {
      const box = h('input', { type: 'checkbox', checked: chosen.has(s.email), dataset: { testid: `mastery-pick-${s.email}` }, on: { change: () => { if (box.checked) chosen.add(s.email); else chosen.delete(s.email); drawWrong(); } } });
      return h('li', {}, h('label', {}, box, h('span', {}, s.name || s.email), levelChip(s.level, { size: 14 })));
    }));
    drawWrong();
    const body = h('div', { class: 'heat-drawer', dataset: { testid: 'mastery-drawer' } },
      h('p', { class: 'muted' }, classId ? 'Choose who to assign practice to. Wrong answers are from their graded work.' : 'Pick a class above to assign practice. Wrong answers are from graded work.'),
      h('fieldset', { class: 'hub-fieldset' }, h('legend', { class: 'field__label' }, 'Students'), list),
      h('h3', { class: 'adm-h3' }, 'Recent wrong answers'), wrongHost, msg);
    openModal({ title: skill.name, body, drawer: true, testid: 'mastery-drawer-modal', actions: [
      { label: 'Close', variant: 'ghost' },
      { label: 'Assign practice', variant: 'primary', testid: 'mastery-assign', onClick: async (close) => {
        if (!classId) { msg.textContent = 'Choose a class above first.'; return; }
        if (!chosen.size) { msg.textContent = 'Choose at least one student.'; return; }
        msg.textContent = 'Building the practice set';
        const r = await createPracticeAssignment({
          gasUrl, adminKey: adminKey(), classId, tag: skill.tag, name: skill.name, students: picks.filter((s) => chosen.has(s.email)),
          tests: [...tests.values()].filter(Boolean),
        });
        if (!r.ok) { msg.textContent = r.error; return; }
        close();
        toast(`Practice assigned: ${r.count} questions on ${skill.name}`, { type: 'success' });
      } }] });
  }

  async function absorb(res) {
    rows = (res && res.rows ? res.rows : []).map(normalizeRow);
    const codes = [...new Set(rows.map((r) => r.test_code).filter(Boolean))].filter((c) => !tests.has(c));
    if (codes.length) status.textContent = `Reading ${codes.length} ${codes.length === 1 ? 'test' : 'tests'}`;
    await Promise.all(codes.map(async (c) => { try { tests.set(c, (await loadTest(c, { config: ctx.config, includeDrafts: true })).test); } catch { tests.set(c, null); } }));
    if (alive) paint();
  }

  async function load() {
    try {
      const [cl, res] = await Promise.all([classesRes.get().catch(() => []), resultsResource().get()]);
      if (!alive) return;
      classes = cl || [];
      select.replaceChildren(h('option', { value: '' }, 'Everyone with results'), ...classes.map((c) => h('option', { value: c.id }, `${c.name}${c.period ? ` \u00b7 Period ${c.period}` : ''}`)));
      select.value = classId;
      await absorb(res);
      await refresh(); // cached results show first, then the latest ones
    } catch (e) {
      if (alive) { status.textContent = ''; mount(grid, emptyState('alert', 'Could not load results', e.message || 'Try again later.', 'mastery-error')); }
    }
  }

  async function refresh() {
    const res = await resultsResource().refresh();
    if (alive && res) await absorb(res);
  }

  // Tag names come from the Sheet; the grid repaints when they arrive.
  const tagsRes = sheetTagsResource(gasUrl);
  const offTags = tagsRes.subscribe(() => paint());
  tagsRes.get().catch(() => { /* local names still show */ });
  load();
  return () => { alive = false; offTags?.(); };
}
