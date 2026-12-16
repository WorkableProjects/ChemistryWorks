// ChemSIS Reports (docs/old/v9-sis-ui-plan.md section 8.7): a report picker on the left and the chosen report on the right.
//   Assignments by topic (report/topic-page.js), Missing work, Grade distribution, Tutoring vs. grade (report/extra-page.js).
// URL: &report=<topic|missing|distribution|tutoring> (default topic). Each report has Print and Download CSV.
import { h } from '../../../ui.js';
import { REPORTS } from '../report/copy.js';
import { mount as mountTopic } from '../report/topic-page.js';
import { mountExtra } from '../report/extra-page.js';

const IDS = REPORTS.list.map((r) => r.id);

export async function mount(root, ctx) {
  let kind = IDS.includes(ctx.params.report) ? ctx.params.report : 'topic';
  let stop = null, seq = 0, alive = true;
  const panel = h('div', { class: 'sis-rpt-panel', dataset: { testid: 'sis-rpt-panel' } });
  const btns = REPORTS.list.map((r) => h('button', { type: 'button', class: 'sis-rpt-pick__btn', dataset: { testid: `sis-rpt-pick-${r.id}` }, on: { click: () => pick(r.id, true) } }, r.label));
  const nav = h('nav', { class: 'sis-rpt-pick', 'aria-label': REPORTS.pickerLabel, dataset: { testid: 'sis-rpt-pick' } }, ...btns);
  root.replaceChildren(h('div', { class: 'sis-rpt-shell' }, nav, panel));

  function paintPick() {
    btns.forEach((b, i) => { if (REPORTS.list[i].id === kind) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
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
    // A report that leaves the page must stop reacting to class changes.
    const child = Object.create(ctx, { onChange: { value: (fn) => ctx.onChange(() => { if (alive && mine === seq) fn(); }) } }); // inherits the live classId
    const done = kind === 'topic' ? await mountTopic(panel, child) : await mountExtra(panel, child, kind);
    if (!alive || mine !== seq) { try { done?.(); } catch (e) { console.error(e); } return; }
    stop = done || null;
  }
  paintPick();
  await pick(kind, false);
  return () => { alive = false; seq++; try { stop?.(); } catch (e) { console.error(e); } };
}
