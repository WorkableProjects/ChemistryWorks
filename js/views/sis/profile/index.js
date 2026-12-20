// ChemSIS Student profile, staff view (docs/old/v9-sis-ui-plan.md section 8.6). Rendered by pages/students.js when ctx.params.student is set.
// Data: sisGetStudent { email } -> one merged record per class. Notes and accommodations ride on the student row (staff only).
import { h, icon } from '../../../ui.js';
import { HOME, STUDENTS } from '../copy.js';
import { avatar, gradeNode, scaleNode } from '../parts/people.js';
import { totalsTable } from '../parts/totals.js';
import { shortDay } from '../route.js';
import { PROFILE } from './copy.js';
import { buildProfile } from './model.js';
import { notesCard } from './notes.js';
import { EC, ecHeadline, ecItemsTable, ruleText } from '../parts/ec.js';

const NS = 'http://www.w3.org/2000/svg';
const q2 = (x) => Math.floor(x * 100) / 100; // layout only; never a displayed number

/** 120 x 32 polyline of the running overall; the last point is a dot. `trend` comes from model.trendModel. */
export function spark(trend) {
  if (!trend.shown) return h('span', { class: 'cs-meta sis-spark__none', dataset: { testid: 'sis-spark-none' } }, trend.label);
  const vals = trend.points, n = vals.length, lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const pts = vals.map((v, i) => [q2(4 + (i / (n - 1)) * 112), q2(28 - ((v - lo) / span) * 24)]);
  const last = pts[n - 1];
  return h('svg', { xmlns: NS, class: 'sis-spark', width: '120', height: '32', viewBox: '0 0 120 32', role: 'img', 'aria-label': trend.label, dataset: { testid: 'sis-spark' } },
    h('polyline', { xmlns: NS, points: pts.map((p) => p.join(',')).join(' '), fill: 'none', 'stroke-width': '1.5', 'stroke-linejoin': 'round', 'stroke-linecap': 'round', class: 'sis-spark__line' }),
    h('circle', { xmlns: NS, cx: String(last[0]), cy: String(last[1]), r: '2', class: 'sis-spark__dot' }));
}

const STATUS_ICON = { present: 'check', late: 'clock', absent: 'x', cancelled: 'minus', unmarked: null };

/** Last 5 tutoring sessions, oldest left. Display only: attendance is never part of the grade. */
export function strip(tiles, { compact = false } = {}) {
  return h('ol', { class: ['sis-strip', compact && 'sis-strip--compact'], 'aria-label': PROFILE.tutoring.stripLabel, dataset: { testid: 'sis-strip' } },
    ...tiles.map((t) => (t
      ? h('li', { class: 'sis-strip__tile', dataset: { status: t.status } }, h('span', { class: 'sis-strip__date' }, shortDay(t.start)),
        h('span', { class: 'sis-strip__status' }, STATUS_ICON[t.status] ? icon(STATUS_ICON[t.status], { size: 12 }) : null, t.text))
      : h('li', { class: 'sis-strip__tile sis-strip__tile--empty' }, h('span', { 'aria-hidden': 'true' }, PROFILE.tutoring.empty), h('span', { class: 'sr-only' }, PROFILE.tutoring.none)))));
}

export async function mountProfile(root, ctx, email) {
  let alive = true;
  let pick = ctx.classId || '';
  let prof = null;
  const wrap = h('div', { class: 'sis-profile', dataset: { testid: 'sis-profile' } });
  root.replaceChildren(wrap);
  const back = () => ctx.go('students', {});

  async function load() {
    ctx.setStatus('loading');
    const r = await ctx.api('sisGetStudent', { email });
    if (!alive) return;
    if (r.result !== 'success') {
      if (r.error === 'forbidden') return ctx.setStatus('denied');
      if (r.error === 'not_found') {
        ctx.setHeader({ title: STUDENTS.title, meta: '' });
        return ctx.setStatus('empty', { title: PROFILE.notFound.title, body: PROFILE.notFound.body, action: { label: PROFILE.back, onClick: back } });
      }
      return ctx.setStatus(r.offline ? 'offline' : 'error', { retry: load });
    }
    prof = buildProfile(r, Date.now());
    if (!prof.classes.some((c) => c.classId === pick)) pick = prof.classes[0] ? prof.classes[0].classId : '';
    ctx.setHeader({ title: prof.student.name || prof.student.email, meta: '', actions: [] });
    paint();
    ctx.setStatus('ready');
  }

  const current = () => prof.classes.find((c) => c.classId === pick) || prof.classes[0];
  const sectionTitle = (text, id) => h('h2', { class: 'sis-section-title', id }, text);

  function bandNode() {
    const classes = prof.classes;
    const chips = h('span', { class: 'sis-chips' }, ...classes.map((c) => h('span', { class: 'cs-tag sis-chip', title: c.name }, HOME.periodLabel(c.period), ' · ', c.name)));
    const print = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', title: PROFILE.printHint, dataset: { testid: 'sis-profile-print' },
      on: { click: () => ctx.go('reports', { class: pick, student: email, scope: 'student' }) } }, icon('printer', { size: 16 }), PROFILE.print);
    const picker = classes.length > 1 ? h('div', { class: 'sis-profile__picker', role: 'group', 'aria-label': PROFILE.pickClass, dataset: { testid: 'sis-profile-picker' } },
      ...classes.map((c) => h('button', { type: 'button', class: 'toggle-pill', 'aria-pressed': String(c.classId === pick), dataset: { testid: 'sis-profile-class', classId: c.classId },
        on: { click: () => { pick = c.classId; paint(); } } }, h('span', { class: 'toggle-pill__dot', 'aria-hidden': 'true' }), HOME.periodLabel(c.period), ' · ', c.name))) : null;
    return h('header', { class: 'cs-card sis-profile__band', dataset: { testid: 'sis-profile-band' } },
      h('div', { class: 'sis-profile__who' }, avatar(prof.student, 72),
        h('div', { class: 'sis-profile__id' }, h('p', { class: 'cs-meta', dataset: { testid: 'sis-profile-email' } }, prof.student.email), chips)),
      h('div', { class: 'sis-profile__actions' }, h('a', { class: 'cs-btn cs-btn--ghost', href: '#', dataset: { testid: 'sis-profile-back' }, on: { click: (e) => { e.preventDefault(); back(); } } }, icon('left', { size: 16 }), PROFILE.back), print),
      picker);
  }

  // The class summary as a row of tiles per class: Overall, Trend, Missing, Tutoring (last 5), Updated. Same facts as the old table, one glance each.
  function summaryNode() {
    const C = PROFILE.summary.cols;
    const many = prof.classes.length > 1;
    const tile = (label, body, mod = '') => h('div', { class: ['sis-tile', mod && `sis-tile--${mod}`] }, h('p', { class: 'sis-tile__k' }, label), h('div', { class: 'sis-tile__v' }, ...body));
    const missingBody = (n) => (n > 0
      ? [h('span', { class: 'sis-missing sis-missing--has sis-tile__big' }, icon('alert', { size: 18 }), h('span', {}, HOME.missingCount(n)))]
      : [h('span', { class: 'sis-missing sis-tile__big' }, icon('check', { size: 18 }), h('span', {}, HOME.none))]);
    const group = (c) => {
      const gid = `sis-prof-class-${c.classId}`;
      const overall = c.overall.percent != null
        ? [gradeNode(c.overall.percent, 'lg'), scaleNode(c.overall.percent, 'sm')]
        : [gradeNode(null, 'lg')];
      return h('div', { class: 'sis-profile__group', dataset: { testid: 'sis-profile-class-row', classId: c.classId } },
        many ? h('h3', { class: 'sis-profile__grouptitle', id: gid }, `${HOME.periodLabel(c.period)} · ${c.name}`) : null,
        h('div', { class: 'sis-tiles', role: 'group', 'aria-labelledby': many ? gid : 'sis-prof-summary' },
          tile(C.overall, overall, 'overall'),
          tile(C.trend, [spark(c.trend), c.trend.shown ? h('span', { class: 'cs-meta' }, c.trend.label) : null], 'trend'),
          tile(C.missing, missingBody(c.missing.length)),
          tile(C.tutoring, [strip(c.strip, { compact: true }), h('span', { class: 'cs-meta' }, PROFILE.tutoring.totals(c.attendance))], 'tutoring'),
          tile(C.updated, [h('span', { class: 'sis-tile__text' }, c.updated ? c.updated.text : PROFILE.updated.none)])));
    };
    return h('section', { class: 'sis-profile__summary', 'aria-labelledby': 'sis-prof-summary', dataset: { testid: 'sis-profile-summary' } },
      h('h2', { class: 'sr-only', id: 'sis-prof-summary' }, PROFILE.summary.title),
      ...prof.classes.map(group));
  }

  function missingNode() {
    const M = PROFILE.missing;
    const all = prof.classes.flatMap((c) => c.missing);
    const li = (m) => h('li', { class: 'sis-profile__miss', dataset: { testid: 'sis-missing-item', itemId: m.itemId } },
      h('div', { class: 'sis-profile__misshead' }, h('span', { class: 'sis-profile__misstitle' }, m.title), h('span', { class: 'cs-meta' }, m.className),
        h('span', { class: 'cs-meta cs-num' }, M.due(shortDay(m.dueAt))), m.late > 0 ? h('span', { class: 'sis-missing sis-missing--has' }, icon('alert', { size: 14 }), M.late(m.late)) : h('span', { class: 'cs-meta' }, M.dueToday)),
      m.cost ? h('p', { class: 'sis-profile__cost', dataset: { testid: 'sis-missing-cost' } }, m.cost.text) : null);
    return h('section', { class: 'sis-profile__sec sis-profile__sec--missing', 'aria-labelledby': 'sis-prof-missing' }, sectionTitle(M.title, 'sis-prof-missing'),
      all.length ? h('ul', { class: 'sis-profile__misslist', dataset: { testid: 'sis-missing-list' } }, ...all.map(li)) : h('p', { class: 'cs-meta', dataset: { testid: 'sis-missing-none' } }, M.none));
  }

  function totalsNode() {
    const c = current();
    return h('section', { class: 'sis-profile__sec sis-profile__sec--totals', 'aria-labelledby': 'sis-prof-totals' }, sectionTitle(PROFILE.totals.forClass(c.name), 'sis-prof-totals'),
      totalsTable(c.result, { testid: 'sis-profile-totals', caption: PROFILE.totals.forClass(c.name) }));
  }

  // Extra credit (only while EC is on): the value, the required assignments, and the teacher's exclude / manual override controls.
  function ecNode() {
    const c = current();
    if (!c.ec || !c.ec.enabled) return null;
    const F = PROFILE.ec, flags = c.ecFlags;
    const uid = `sis-ec-${c.classId}`;
    const exclude = h('input', { type: 'checkbox', id: `${uid}-ex`, checked: !!flags.excluded, dataset: { testid: 'sis-ec-exclude' } });
    const value = h('input', { class: 'cs-input cs-num sis-ec__num-input', type: 'number', id: `${uid}-ov`, min: '0', max: '10', step: '0.05', inputmode: 'decimal',
      value: flags.override === null || flags.override === undefined ? '' : String(flags.override), dataset: { testid: 'sis-ec-override' } });
    const adjust = h('input', { class: 'cs-input cs-num sis-ec__num-input', type: 'number', id: `${uid}-adj`, min: '-10', max: '10', step: '0.05', inputmode: 'decimal',
      value: flags.adjust ? String(flags.adjust) : '', dataset: { testid: 'sis-ec-adjust' } });
    const reason = h('input', { class: 'cs-input', type: 'text', id: `${uid}-why`, maxlength: '500', value: flags.reason || '', dataset: { testid: 'sis-ec-reason' } });
    const msg = h('p', { class: 'cs-meta', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sis-ec-msg' } });
    const save = async (clear) => {
      const ov = clear || value.value.trim() === '' ? null : Number(value.value);
      const adj = clear || adjust.value.trim() === '' ? 0 : Number(adjust.value);
      if ((ov !== null || adj !== 0) && !reason.value.trim()) { msg.textContent = F.needReason; reason.focus(); return; }
      msg.textContent = F.saving;
      const r = await ctx.api('sisSaveEcStudent', { email, excluded: exclude.checked, override: ov, adjust: adj, reason: ov === null && adj === 0 ? '' : reason.value.trim() });
      if (!alive) return;
      if (r.result !== 'success') { msg.textContent = r.error === 'bad_ec' ? F.badValue : F.failed; return; }
      ctx.api.forget?.();
      await load();
    };
    const form = h('form', { class: 'sis-ec__controls', dataset: { testid: 'sis-ec-controls' }, on: { submit: (e) => { e.preventDefault(); save(false); } } },
      h('div', { class: 'sis-setup__switch' }, exclude, h('label', { for: `${uid}-ex` }, h('span', { class: 'sis-setup__switchlabel' }, F.exclude), h('span', { class: 'cs-meta' }, F.excludeHelp))),
      h('div', { class: 'sis-ec__field' }, h('label', { for: `${uid}-ov`, class: 'sis-setup__switchlabel' }, F.override), value, h('span', { class: 'cs-meta' }, F.overrideHelp)),
      h('div', { class: 'sis-ec__field' }, h('label', { for: `${uid}-adj`, class: 'sis-setup__switchlabel' }, F.adjust), adjust, h('span', { class: 'cs-meta' }, F.adjustHelp)),
      h('div', { class: 'sis-ec__field' }, h('label', { for: `${uid}-why`, class: 'sis-setup__switchlabel' }, F.reason), reason),
      h('div', { class: 'sis-ec__btns' },
        h('button', { type: 'submit', class: 'cs-btn cs-btn--primary cs-btn--sm', dataset: { testid: 'sis-ec-save' } }, F.save),
        (flags.override !== null && flags.override !== undefined) || flags.adjust ? h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm', dataset: { testid: 'sis-ec-clear' }, on: { click: () => save(true) } }, F.clear) : null),
      msg);
    // Collapsed by default: most of the time the formula is right. Open when a manual value, an adjustment or an exclusion is already set.
    const open = !!(flags.excluded || (flags.override !== null && flags.override !== undefined) || flags.adjust || c.ec.manual || c.ec.adjust);
    const controls = h('details', { class: 'sis-ec__adjust', open, dataset: { testid: 'sis-ec-adjust-panel' } },
      h('summary', { dataset: { testid: 'sis-ec-adjust-toggle' } }, F.adjustTitle), form);
    return h('section', { class: 'sis-profile__sec sis-profile__sec--ec', 'aria-labelledby': 'sis-prof-ec', dataset: { testid: 'sis-profile-ec' } },
      sectionTitle(F.title(c.name), 'sis-prof-ec'),
      h('div', { class: 'sis-profile__echead' }, ecHeadline(c.ec, { course: c.overall.empty ? null : c.overall, final: c.final })),
      (c.ec.manual || c.ec.adjust) && flags.reason ? h('p', { class: 'cs-meta', dataset: { testid: 'sis-ec-why' } }, F.reasonShown(flags.reason)) : null,
      ecItemsTable(c.ec, { caption: `${EC.title}: ${c.name}` }),
      h('details', { class: 'sis-ec__adjust sis-ec__how', dataset: { testid: 'sis-ec-how' } }, h('summary', {}, F.how), h('p', { class: 'cs-meta' }, ruleText(c.ec))),
      controls);
  }

  function recentNode() {
    const R = PROFILE.recent, c = current();
    const body = c.recent.length
      ? h('div', { class: 'sis-profile__scroll' }, h('table', { class: 'cs-table sis-table sis-profile__recent', dataset: { testid: 'sis-recent' } }, h('caption', { class: 'sr-only' }, `${R.title}: ${c.name}`),
        h('thead', {}, h('tr', {}, ...['item', 'score', 'percent', 'comment'].map((k) => h('th', { scope: 'col' }, R.cols[k])))),
        h('tbody', {}, ...c.recent.map((r) => h('tr', {}, h('th', { scope: 'row' }, r.title), h('td', { class: 'cs-num' }, R.of(r.pointsText, r.possibleText)), h('td', { class: 'cs-num' }, r.percentText), h('td', { class: 'cs-meta' }, r.comment))))))
      : h('p', { class: 'cs-meta' }, R.none);
    return h('section', { class: 'sis-profile__sec sis-profile__sec--recent', 'aria-labelledby': 'sis-prof-recent' }, sectionTitle(R.title, 'sis-prof-recent'), body);
  }

  function accNode() {
    const A = PROFILE.acc;
    const list = prof.accommodations;
    return h('section', { class: 'cs-card sis-profile__side sis-profile__sec--acc', 'aria-labelledby': 'sis-prof-acc', dataset: { testid: 'sis-accommodations' } },
      h('h2', { class: 'sis-section-title', id: 'sis-prof-acc' }, A.title),
      h('p', { class: 'cs-meta sis-profile__lock' }, icon('lock', { size: 14 }), A.staffOnly),
      list.length ? h('ul', { class: 'sis-profile__acclist' }, ...list.map((a) => h('li', { dataset: { testid: 'sis-acc-item' } }, h('strong', {}, a.scope), a.parts.length ? `: ${a.parts.join(', ')}` : '',
        a.notes ? h('span', { class: 'cs-meta sis-profile__accnote' }, a.notes) : null)))
        : h('p', { class: 'cs-meta', dataset: { testid: 'sis-acc-none' } }, A.none));
  }

  let notes = null;
  function paint() {
    if (!notes) notes = notesCard({ email, notes: prof.notes, api: ctx.api });
    const sideNotes = notes.node;
    wrap.replaceChildren(bandNode(), summaryNode(),
      h('div', { class: 'sis-profile__grid' },
        h('div', { class: 'sis-profile__main' }, totalsNode(), missingNode(), ecNode(), recentNode()),
        h('div', { class: 'sis-profile__aside' }, accNode(), sideNotes)));
  }

  ctx.onChange(() => { load(); });
  await load();
  return () => { alive = false; };
}
