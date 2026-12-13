// ChemSIS Students (docs/v9-sis-ui-plan.md section 8.5): find a student fast, across classes.
// Data: sisGetClass for each class in scope (backend-cached) plus sisHome's attention list, so "Needs attention" means the same here and on Home.
// The class comes from the command bar ("All classes" by default). Rows are a table above 720 px and cards below.
import { h, icon } from '../../../ui.js';
import { HOME, STUDENTS } from '../copy.js';
import { avatar, gradeNode } from '../parts/people.js';
import { buildSearch } from '../route.js';

const MAX_CHIPS = 3;

export async function mount(root, ctx) {
  let alive = true;
  let people = []; // [{ email, name, picture, classes: [{ classId, period, name, percent, missing, absent }], lowest, missing, absent, attention }]
  const ui = { q: '', attention: false, sort: 'name' };
  const open = ctx.params.student || '';
  const wrap = h('div', { class: 'sis-students', dataset: { testid: 'sis-students' } });
  root.replaceChildren(wrap);

  const href = (email) => buildSearch({ page: 'students', classId: ctx.classId, quarter: ctx.quarter, extra: { student: email } });
  const goStudent = (email) => ctx.go('students', { student: email });

  async function load() {
    ctx.setStatus('loading');
    const home = await ctx.api('sisHome', { quarter: ctx.quarter });
    if (!alive) return;
    if (home.result !== 'success') return fail(home);
    const scope = (home.classes || []).filter((c) => !ctx.classId || c.id === ctx.classId);
    const recs = await Promise.all(scope.map((c) => ctx.api('sisGetClass', { classId: c.id, quarter: ctx.quarter })));
    if (!alive) return;
    const bad = recs.find((r) => r.result !== 'success');
    if (bad) return fail(bad);
    const flagged = new Set((home.attention || []).map((a) => `${a.classId}|${a.email}`));
    const byEmail = new Map();
    recs.forEach((rec, i) => {
      for (const s of rec.students || []) {
        const r = rec.results?.[s.email];
        const p = byEmail.get(s.email) || { email: s.email, name: s.name || s.email, picture: s.picture || '', classes: [], missing: 0, absent: 0, attention: false };
        p.classes.push({ classId: scope[i].id, period: scope[i].period, name: scope[i].name, percent: r?.overall?.percent ?? null });
        p.missing += r?.missing || 0;
        p.absent += rec.attendanceTotals?.[s.email]?.absent || 0;
        if (flagged.has(`${scope[i].id}|${s.email}`)) p.attention = true;
        byEmail.set(s.email, p);
      }
    });
    people = [...byEmail.values()].map((p) => {
      const pcts = p.classes.map((c) => c.percent).filter((x) => x != null);
      return { ...p, lowest: pcts.length ? Math.min(...pcts) : null };
    });
    if (!paint()) ctx.setStatus('ready');
  }

  function fail(r) {
    if (r.error === 'forbidden') return ctx.setStatus('denied');
    ctx.setStatus(r.offline ? 'offline' : 'error', { retry: load });
  }

  const matches = (p) => (!ui.attention || p.attention) && (!ui.q || `${p.name} ${p.email}`.toLowerCase().includes(ui.q.toLowerCase()));
  const sorters = {
    name: (a, b) => a.name.localeCompare(b.name),
    lowest: (a, b) => (a.lowest ?? Infinity) - (b.lowest ?? Infinity) || a.name.localeCompare(b.name),
    missing: (a, b) => b.missing - a.missing || a.name.localeCompare(b.name),
  };

  const chips = (p) => {
    const shown = p.classes.slice(0, MAX_CHIPS);
    return h('span', { class: 'sis-chips' }, ...shown.map((c) => h('span', { class: 'cs-tag sis-chip', title: c.name }, HOME.periodLabel(c.period))),
      p.classes.length > MAX_CHIPS ? h('span', { class: 'cs-tag sis-chip', title: p.classes.slice(MAX_CHIPS).map((c) => c.name).join(', ') }, STUDENTS.moreClasses(p.classes.length - MAX_CHIPS)) : null);
  };
  const nameCell = (p) => h('span', { class: 'sis-person' }, avatar(p, 32),
    h('span', { class: 'sis-person__text' },
      h('a', { class: 'sis-link', href: href(p.email), 'aria-label': STUDENTS.openStudent(p.name), dataset: { testid: 'sis-student-link' }, on: { click: (e) => { e.preventDefault(); e.stopPropagation(); goStudent(p.email); } } }, p.name),
      h('span', { class: 'cs-meta sis-person__email' }, p.email)));
  const missingCell = (n) => (n > 0 ? h('span', { class: 'sis-missing sis-missing--has' }, icon('alert', { size: 16 }), h('span', { class: 'cs-num', 'aria-hidden': 'true' }, String(n)), h('span', { class: 'sr-only' }, HOME.missingCount(n))) : h('span', { class: 'sis-missing' }, HOME.none));

  const list = h('div', { class: 'sis-students__list', dataset: { testid: 'sis-students-list' } });
  const count = h('p', { class: 'cs-meta sis-filterbar__count', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sis-students-count' } });
  const search = h('input', { class: 'cs-input sis-filterbar__search', type: 'search', 'aria-label': STUDENTS.search, placeholder: STUDENTS.search, dataset: { testid: 'sis-students-search' },
    on: { input: () => { ui.q = search.value.trim(); paintList(); } } });
  const toggle = h('button', { type: 'button', class: 'toggle-pill', 'aria-pressed': 'false', dataset: { testid: 'sis-students-attention' },
    on: { click: () => { ui.attention = !ui.attention; toggle.setAttribute('aria-pressed', String(ui.attention)); paintList(); } } }, h('span', { class: 'toggle-pill__dot', 'aria-hidden': 'true' }), STUDENTS.attentionOnly);
  const sort = h('select', { class: 'cs-select sis-filterbar__sort', 'aria-label': STUDENTS.sort, dataset: { testid: 'sis-students-sort' }, on: { change: () => { ui.sort = sort.value; paintList(); } } },
    h('option', { value: 'name' }, STUDENTS.sortName), h('option', { value: 'lowest' }, STUDENTS.sortLowest), h('option', { value: 'missing' }, STUDENTS.sortMissing));

  function paintList() {
    const rows = people.filter(matches).sort(sorters[ui.sort]);
    count.textContent = STUDENTS.count(rows.length, people.length);
    if (!rows.length) {
      list.replaceChildren(h('div', { class: 'cs-empty sis-empty', dataset: { testid: 'sis-students-none' } }, h('p', { class: 'sis-empty__title' }, STUDENTS.none), h('p', { class: 'cs-meta' }, STUDENTS.noneHint)));
      return;
    }
    const table = h('table', { class: 'cs-table sis-table sis-students__table', dataset: { testid: 'sis-students-table' } },
      h('caption', { class: 'sr-only' }, STUDENTS.title),
      h('thead', {}, h('tr', {}, ...['student', 'classes', 'lowest', 'missing', 'tutoring'].map((k) => h('th', { scope: 'col' }, STUDENTS.cols[k])))),
      h('tbody', {}, ...rows.map((p) => h('tr', { class: 'sis-row', dataset: { testid: 'sis-student-row', email: p.email }, on: { click: () => goStudent(p.email) } },
        h('td', {}, nameCell(p)), h('td', {}, chips(p)), h('td', {}, gradeNode(p.lowest, 'sm')), h('td', {}, missingCell(p.missing)),
        h('td', { class: 'sis-tutoring' }, STUDENTS.noShows(p.absent))))));
    const cards = h('ul', { class: 'sis-cards sis-students__cards', dataset: { testid: 'sis-students-cards' } }, ...rows.map((p) => h('li', { class: 'cs-card sis-studentcard', on: { click: () => goStudent(p.email) } },
      nameCell(p), chips(p), h('div', { class: 'sis-studentcard__grid' }, gradeNode(p.lowest, 'sm'), missingCell(p.missing), h('span', { class: 'cs-meta' }, STUDENTS.noShows(p.absent))))));
    list.replaceChildren(table, cards);
  }

  function paint() {
    if (open) {
      wrap.replaceChildren();
      ctx.setHeader({ title: people.find((p) => p.email === open)?.name || STUDENTS.title, meta: '' });
      ctx.setStatus('empty', { title: STUDENTS.profileSoon, action: { label: STUDENTS.profileBack, onClick: () => ctx.go('students', {}) } });
      return true;
    }
    wrap.replaceChildren(h('div', { class: 'sis-filterbar', role: 'search', dataset: { testid: 'sis-students-filters' } }, search, toggle, sort, count), list);
    paintList();
    return false;
  }

  ctx.onChange(() => { load(); });
  await load();
  return () => { alive = false; };
}
