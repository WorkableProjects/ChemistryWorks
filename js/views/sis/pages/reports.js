// ChemSIS Reports (docs/old/v9-sis-ui-plan.md section 8.7, #113, #123): a grouped picker on the left and the chosen report on the right.
//   Class reports: Missing work, Grade distribution, Assignment completion, Final grade summary, Standings, Assignments by topic,
//   Tutoring vs. grade, Extra credit (Progress / Final).  Student reports: one page per student for one student, a class, several classes or all.
// URL: &report=<id> (default topic) plus the report's options (&period=2&sort=grade&…, see report/options.js), so a reload comes back the same.
// Every report has Print and Download CSV (report/suite-page.js); Assignments by topic has its own page (report/topic-page.js).
import { h } from '../../../ui.js';
import { SUITE } from '../report/suite-copy.js';
import { REPORT_IDS } from '../report/options.js';
import { mount as mountTopic } from '../report/topic-page.js';
import { mountSuite } from '../report/suite-page.js';

const SHELL_KEYS = new Set(['admin', 'app', 'page', 'class', 'quarter']); // the shell owns these; a report only sees the extras

/** The extras of the address bar, as the shell would hand them to a page. */
const urlParams = () => { const o = {}; for (const [k, v] of new URL(location.href).searchParams) if (!SHELL_KEYS.has(k) && v !== '') o[k] = v; return o; };

export async function mount(root, ctx) {
  let kind = REPORT_IDS.includes(ctx.params.report) ? ctx.params.report : 'topic';
  let stop = null, seq = 0, alive = true;
  const panel = h('div', { class: 'sis-rpt-panel', dataset: { testid: 'sis-rpt-panel' } });
  const btns = new Map();
  const group = (id, title, list) => {
    const labelId = `sis-rpt-group-${id}`;
    const items = list.map((r) => {
      const b = h('button', { type: 'button', class: 'sis-rpt-pick__btn', dataset: { testid: `sis-rpt-pick-${r.id}` }, on: { click: () => pick(r.id, true) } }, r.label);
      btns.set(r.id, b);
      return b;
    });
    return h('div', { class: 'sis-rpt-pick__group', role: 'group', 'aria-labelledby': labelId, dataset: { testid: `sis-rpt-group-${id}` } },
      h('h2', { class: 'sis-rpt-pick__head', id: labelId }, title), ...items);
  };
  const nav = h('nav', { class: 'sis-rpt-pick', 'aria-label': SUITE.pickerLabel, dataset: { testid: 'sis-rpt-pick' } },
    group('class', SUITE.groups.class, SUITE.classList), group('student', SUITE.groups.student, SUITE.studentList));
  root.replaceChildren(h('div', { class: 'sis-rpt-shell' }, nav, panel));

  function paintPick() {
    for (const [id, b] of btns) { if (id === kind) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }
  }
  async function pick(id, focus) {
    if (focus && id === kind && stop) return;
    kind = id;
    paintPick();
    if (focus) { const u = new URL(location.href); u.searchParams.set('report', id); history.replaceState(history.state, '', u); }
    const mine = ++seq;
    try { stop?.(); } catch (e) { console.error(e); }
    stop = null;
    panel.replaceChildren();
    // A report that leaves the page must stop reacting to class changes; it reads its options from the address bar as they are now.
    const child = Object.create(ctx, {
      onChange: { value: (fn) => ctx.onChange(() => { if (alive && mine === seq) fn(); }) },
      params: { value: focus ? urlParams() : ctx.params },
    }); // inherits the live classId
    const done = kind === 'topic' ? await mountTopic(panel, child) : await mountSuite(panel, child, kind);
    if (!alive || mine !== seq) { try { done?.(); } catch (e) { console.error(e); } return; }
    stop = done || null;
  }
  paintPick();
  await pick(kind, false);
  return () => { alive = false; seq++; try { stop?.(); } catch (e) { console.error(e); } };
}
