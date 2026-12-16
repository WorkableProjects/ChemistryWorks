// ChemSIS Home (docs/old/v9-sis-ui-plan.md section 8.1): the "needs a category" banner, the Needs attention strip, the Class summary table.
// Data: sisHome for the table, banner count and attention reasons; sisGetClass (cached by the backend) for the student names in the strip.
// Refetches when the tab regains focus and every 60 s while visible, but only when the data version moved (sisVersion).
import { h, icon, openModal } from '../../../ui.js';
import { COPY, HOME, SHELL } from '../copy.js';
import { avatar, gradeNode, scaleNode, shortName } from '../parts/people.js';
import { buildSearch, shortDay, dayRange } from '../route.js';

const SEVERITY = { missing_work: 3, no_shows: 2, low_grade: 1 };
const TOP = 4;

/** Attention rows, most serious first (more reasons, then the heavier reason), then by name. */
export function rankAttention(items) {
  const score = (a) => a.reasons.length * 10 + Math.max(0, ...a.reasons.map((r) => SEVERITY[r] || 0));
  return items.slice().sort((a, b) => score(b) - score(a) || String(a.name).localeCompare(String(b.name)) || String(a.email).localeCompare(String(b.email)));
}

export async function mount(root, ctx) {
  let alive = true, version = null, busy = false, timer = 0, seq = 0;
  const wrap = h('div', { class: 'sis-home', dataset: { testid: 'sis-home' } });
  root.replaceChildren(wrap);

  const nextTerm = () => {
    const list = (ctx.settings?.terms || []).filter((t) => ctx.term && t.start > ctx.term.start).sort((a, b) => (a.start < b.start ? -1 : 1));
    return list[0] || null;
  };
  const classHref = (id) => buildSearch({ page: 'gradebook', classId: id });
  const studentHref = (email, classId) => buildSearch({ page: 'students', classId, extra: { student: email } });

  // Every load supersedes the one before it: a class change while a load is still running (for example right after Try again) must
  // load the new class, not be dropped, and the older load's late reply must not paint over it.
  async function load({ quiet = false } = {}) {
    const mine = ++seq;
    const current = () => alive && mine === seq;
    busy = true;
    if (!quiet) ctx.setStatus('loading');
    const home = await ctx.api('sisHome');
    if (!current()) return;
    if (home.result !== 'success') { busy = false; return fail(home); }
    version = home.version;
    ctx.setNeedsCategory(Number(home.needsCategoryCount) || 0);
    const classes = (home.classes || []).filter((c) => !ctx.classId || c.id === ctx.classId);
    const attn = (home.attention || []).filter((a) => !ctx.classId || a.classId === ctx.classId);
    const ids = [...new Set(attn.map((a) => a.classId))];
    const recs = await Promise.all(ids.map((id) => ctx.api('sisGetClass', { classId: id })));
    if (!current()) return;
    busy = false;
    const byClass = new Map();
    ids.forEach((id, i) => { if (recs[i].result === 'success') byClass.set(id, recs[i]); });
    const names = (a) => (byClass.get(a.classId)?.students || []).find((s) => s.email === a.email) || { email: a.email, name: a.email.split('@')[0], picture: '' };
    const rows = rankAttention(attn.map((a) => {
      const rec = byClass.get(a.classId);
      const st = names(a);
      return { ...a, name: st.name, student: st, cls: (home.classes || []).find((c) => c.id === a.classId), missing: rec?.results?.[a.email]?.missing ?? 0, absent: rec?.attendanceTotals?.[a.email]?.absent ?? 0 };
    }));
    paint(home, classes, rows);
  }

  function fail(r) {
    if (r.error === 'forbidden') return ctx.setStatus('denied');
    ctx.setStatus(r.offline ? 'offline' : 'error', { retry: () => load() });
  }

  const sentence = (a) => {
    const who = shortName(a.student.name);
    const cls = a.cls ? a.cls.name : '';
    const top = a.reasons.slice().sort((x, y) => (SEVERITY[y] || 0) - (SEVERITY[x] || 0))[0];
    return top === 'missing_work' ? HOME.attentionMissing(who, a.missing, cls) : top === 'no_shows' ? HOME.attentionNoShows(who, a.absent) : HOME.attentionLow(who, cls);
  };
  const alsoLine = (a) => {
    const top = a.reasons.slice().sort((x, y) => (SEVERITY[y] || 0) - (SEVERITY[x] || 0))[0];
    const rest = a.reasons.filter((r) => r !== top).map((r) => HOME.reasonLabel[r]).filter(Boolean);
    return [a.cls ? HOME.periodLabel(a.cls.period) : '', rest.length ? HOME.attentionAlso(rest.join(', ')) : ''].filter(Boolean).join(' · ');
  };
  const attnRow = (a, after) => h('li', { class: 'sis-attn__item' },
    h('a', { class: 'sis-attn__row', href: studentHref(a.email, a.classId), dataset: { testid: 'sis-attention-item' },
      on: { click: (e) => { e.preventDefault(); after?.(); ctx.go('students', { student: a.email, class: a.classId }); } } },
    avatar(a.student, 24),
    h('span', { class: 'sis-attn__text' }, h('span', { class: 'sis-attn__sentence' }, sentence(a)), h('span', { class: 'cs-meta' }, alsoLine(a))),
    icon('right', { size: 18, className: 'sis-attn__go' })));

  function attentionSection(rows, started) {
    if (!started) return null;
    if (!rows.length) {
      return h('p', { class: 'sis-attn sis-attn--none', dataset: { testid: 'sis-attention-none' } }, icon('check', { size: 18 }), COPY.attentionNone);
    }
    const shown = rows.slice(0, TOP);
    const all = () => {
      const m = openModal({ title: HOME.attentionDialogTitle, testid: 'sis-attention-dialog', wide: true,
        body: h('ul', { class: 'sis-attn__list sis-attn__list--all' }, ...rows.map((a) => attnRow(a, () => m.close()))),
        actions: [{ label: HOME.attentionClose, variant: 'ghost' }] });
    };
    return h('section', { class: 'cs-card sis-attn', 'aria-labelledby': 'sis-attn-title', dataset: { testid: 'sis-attention' } },
      h('div', { class: 'sis-attn__head' },
        h('h2', { class: 'sis-section-title', id: 'sis-attn-title' }, HOME.attentionTitle),
        rows.length > TOP ? h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', dataset: { testid: 'sis-attention-all' }, on: { click: all } }, HOME.attentionSeeAll(rows.length)) : null),
      h('ul', { class: 'sis-attn__list' }, ...shown.map(attnRow)));
  }

  function banner({ icon: ic, lead, body, action, testid, onAction }) {
    return h('div', { class: 'cs-banner sis-banner', dataset: { testid } },
      h('span', { class: 'cs-banner__icon', 'aria-hidden': 'true' }, icon(ic, { size: 20 })),
      h('div', { class: 'cs-banner__text' }, h('strong', { class: 'sis-banner__lead' }, lead), ' ', h('span', { class: 'cs-meta' }, body)),
      action ? h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', dataset: { testid: `${testid}-action` }, on: { click: onAction } }, action) : null);
  }

  const missingCell = (n) => (n > 0
    ? h('span', { class: 'sis-missing sis-missing--has' }, icon('alert', { size: 16 }), h('span', { class: 'cs-num', 'aria-hidden': 'true' }, String(n)), h('span', { class: 'sr-only' }, HOME.missingCount(n)))
    : h('span', { class: 'sis-missing' }, HOME.none));

  function paint(home, classes, rows) {
    const t = ctx.term;
    const started = !t || t.status !== 'upcoming';
    ctx.setHeader({ meta: t ? HOME.meta(t.label, dayRange(t)) : '' });
    const n = Number(home.needsCategoryCount) || 0;
    const parts = [];
    if (n > 0) {
      const t = COPY.needsCategoryBanner(n);
      parts.push(banner({ icon: 'tag', lead: t.lead, body: t.body, action: t.action, testid: 'sis-banner-needs-category', onAction: () => ctx.go('assignments', { filter: 'needs-category' }) }));
    }
    if (t && t.status === 'upcoming') {
      const c = COPY.termNotStarted(t.label, shortDay(t.start));
      parts.push(banner({ icon: 'calendar', lead: c.lead, body: c.body, testid: 'sis-banner-not-started' }));
    }
    if (t && t.status === 'ended') {
      const nx = nextTerm();
      const c = COPY.termEnded(t.label, nx ? nx.label : '');
      parts.push(banner({ icon: 'calendar', lead: c.lead, body: c.body, testid: 'sis-banner-ended' }));
    }
    parts.push(attentionSection(rows, started));

    const gradeCell = (c) => (started && c.average.percent != null ? h('div', { class: 'sis-avg' }, gradeNode(c.average.percent, 'sm'), scaleNode(c.average.percent, 'sm')) : h('span', { class: 'sis-dash', 'aria-label': HOME.noAverage }, '—'));
    const gbBtn = (c) => h('a', { class: 'cs-btn cs-btn--ghost cs-btn--sm', href: classHref(c.id), 'aria-label': HOME.openGradebookFor(c.name), dataset: { testid: 'sis-open-gradebook' },
      on: { click: (e) => { e.preventDefault(); ctx.go('gradebook', { class: c.id }); } } }, HOME.openGradebook, icon('right', { size: 16 }));
    const nameLink = (c) => h('a', { class: 'sis-link', href: classHref(c.id), on: { click: (e) => { e.preventDefault(); ctx.go('gradebook', { class: c.id }); } } }, c.name);
    const table = h('table', { class: 'cs-table sis-table sis-summary__table', dataset: { testid: 'sis-summary-table' } },
      h('caption', { class: 'sr-only' }, HOME.summaryTitle),
      h('thead', {}, h('tr', {}, ...['period', 'cls', 'students', 'average', 'missing', 'tutoring'].map((k) => h('th', { scope: 'col', class: k === 'students' || k === 'tutoring' ? 'num' : '' }, HOME.cols[k])),
        h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, HOME.cols.action)))),
      h('tbody', {}, ...classes.map((c) => h('tr', { dataset: { testid: 'sis-summary-row', classId: c.id } },
        h('td', { class: 'cs-num' }, String(c.period || '')), h('td', {}, nameLink(c)), h('td', { class: 'num' }, String(c.students)),
        h('td', {}, gradeCell(c)), h('td', {}, started ? missingCell(c.missing) : h('span', { class: 'sis-dash' }, '—')),
        h('td', { class: 'num' }, started ? String(c.tutoringThisWeek) : '—'), h('td', { class: 'sis-actions' }, gbBtn(c))))));
    const cards = h('ul', { class: 'sis-cards sis-summary__cards', dataset: { testid: 'sis-summary-cards' } }, ...classes.map((c) => h('li', { class: 'cs-card sis-classcard' },
      h('div', { class: 'sis-classcard__head' }, h('strong', {}, nameLink(c)), h('span', { class: 'cs-meta' }, `${HOME.periodLabel(c.period)} · ${HOME.studentsCount(c.students)}`)),
      gradeCell(c),
      started ? h('div', { class: 'sis-classcard__meta' }, missingCell(c.missing), h('span', { class: 'cs-meta' }, `${HOME.cols.tutoring}: ${c.tutoringThisWeek}`)) : null,
      gbBtn(c))));
    parts.push(h('section', { class: 'sis-summary', 'aria-labelledby': 'sis-summary-title' },
      h('h2', { class: 'sis-section-title', id: 'sis-summary-title' }, HOME.summaryTitle), table, cards));

    wrap.replaceChildren(...parts.filter(Boolean));
    if (!classes.length) ctx.setStatus('empty', { body: SHELL.noClasses.body, action: { label: SHELL.noClasses.action, onClick: () => window.location.assign('?admin=true&app=cw') } });
    else ctx.setStatus('ready');
  }

  // Refresh: when the tab comes back and once a minute while it is visible, but only if the data moved.
  async function maybeRefresh() {
    if (!alive || busy || document.hidden) return;
    const v = await ctx.api('sisVersion');
    if (alive && v.result === 'success' && v.version !== version) load({ quiet: true });
  }
  const onVis = () => { if (!document.hidden) maybeRefresh(); };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('focus', onVis);
  timer = setInterval(maybeRefresh, 60000);
  ctx.onChange(() => load());

  await load();
  return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', onVis); };
}
