// Chem Scheduler tutor workspace (#93): session prep cards, the tools for during a session (whiteboard, quick practice link,
// periodic table, calculator, resource library), my strong topics, and one-tap session notes.
// env is the object admin.js passes to the program pages (see program.js).
// Contract testids: csp-workspace, csp-session, csp-prep, csp-prep-hidden, csp-topics-input, csp-topics-save, csp-tools, csp-tool-<id>,
// csp-open-tools, csp-log-open, csp-practice-link, csp-practice-copy.

import { h, mount, icon } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { fmtWhen, fmtTime, minutesBetween } from '../../lib/cs-time.js';
import { ATTENDANCE_LABEL, parseTopics, needsLog, practiceLink } from '../../lib/cs-program.js';
import { whiteboard } from './whiteboard.js';
import { logSessionDialog, resourcesPage } from './program.js';

const TOOLS = [['whiteboard', 'Whiteboard'], ['practice', 'Quick practice'], ['table', 'Periodic table'], ['calc', 'Calculator'], ['resources', 'Resources']];

export function workspacePage(env) {
  const host = h('div', { class: 'csa-stack csa-pagepad csp-workspace', dataset: { testid: 'csp-workspace' } }, h('p', { class: 'cs-meta', 'aria-busy': 'true' }, 'Loading your sessions'));
  let ws = null;          // csGetWorkspace result
  let active = null;      // session whose topic drives the tools
  let tool = 'whiteboard';
  const toolEls = {};
  env.markDone('workspace');

  const policyTopics = () => env.data()?.policies?.topics || [];
  const topicsOf = (s) => [...new Set((s ? s.students : []).map((x) => x.topic).filter(Boolean))];

  /* ----- strong topics ----- */
  function topicsCard() {
    const prof = env.data()?.profile;
    if (!prof) return null; // an older backend has no profiles
    const area = h('textarea', { class: 'cs-textarea', rows: 3, maxlength: 2400, 'aria-label': 'Your strong topics', placeholder: 'Moles\nGas laws', dataset: { testid: 'csp-topics-input' } });
    area.value = (prof.topics || []).join('\n');
    const save = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', dataset: { testid: 'csp-topics-save' }, on: { click: async () => {
      save.disabled = true;
      const r = await env.call('csSaveProfile', { topics: parseTopics(area.value) });
      save.disabled = false;
      if (!r.ok) { env.say(env.errText(r)); return; }
      env.setProfile(r.data.profile);
      env.say('Strong topics saved');
      env.markDone('profile');
    } } }, 'Save topics');
    const known = policyTopics();
    return h('section', { class: 'cs-card csa-stack', 'aria-label': 'Your strong topics' },
      h('h2', { class: 'cs-dialog__title' }, 'Your strong topics'),
      h('p', { class: 'cs-hint' }, 'One per line. Students who pick one of these topics are matched with you first.'),
      area, known.length ? h('p', { class: 'cs-meta' }, `Topics students can pick: ${known.join(', ')}`) : null, h('div', {}, save));
  }

  /* ----- sessions ----- */
  function prepBlock(st) {
    if (!ws.sharesScores) return null;
    const p = st.prep || { recent: [], missed: [] };
    return h('div', { class: 'csp-prep', dataset: { testid: 'csp-prep' } },
      h('h4', { class: 'cs-label' }, st.topic ? `Recent work on ${st.topic}` : 'Recent work'),
      !st.topic ? h('p', { class: 'cs-meta' }, 'No topic picked, so there is nothing to show.')
        : p.recent.length ? h('ul', { class: 'csp-prep__list' }, ...p.recent.map((x) => h('li', {}, `${x.test}: ${x.pct}%`))) : h('p', { class: 'cs-meta' }, 'No scored work on this topic yet.'),
      p.missed.length ? h('div', {}, h('h4', { class: 'cs-label' }, 'Missed questions'), h('ul', { class: 'csp-prep__list' }, ...p.missed.map((x) => h('li', {}, `${x.question} (${x.test}, ${x.earned}/${x.possible})`)))) : null);
  }
  function studentRow(st) {
    return h('li', { class: 'csp-stu' },
      h('div', { class: 'csa-row' }, h('b', {}, st.name),
        st.attendance ? h('span', { class: ['cs-tag', st.attendance === 'no_show' ? 'cs-tag--cancelled' : 'cs-tag--booked'] }, ATTENDANCE_LABEL[st.attendance]) : null),
      h('p', { class: 'cs-meta' }, [st.topic ? `Topic: ${st.topic}` : 'No topic picked', st.note && st.note !== st.topic ? st.note : ''].filter(Boolean).join(' · ')),
      prepBlock(st));
  }
  function sessionCard(s) {
    const started = new Date(s.slot.start).getTime() <= Date.now();
    const past = new Date(s.slot.end).getTime() <= Date.now();
    const open = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', dataset: { testid: 'csp-open-tools' }, 'aria-label': `Open the workspace for ${fmtWhen(s.slot.start)}`,
      on: { click: () => { active = s; tool = 'whiteboard'; drawTools(); host.querySelector('[data-testid="csp-tools"]')?.scrollIntoView?.({ block: 'start' }); } } }, 'Open workspace');
    const log = started ? h('button', { type: 'button', class: 'cs-btn cs-btn--primary cs-btn--sm', dataset: { testid: 'csp-log-open' }, 'aria-label': `Log the session on ${fmtWhen(s.slot.start)}`,
      on: { click: () => logSessionDialog(env, s, load) } }, s.log ? 'Edit log' : 'Log session') : null;
    return h('article', { class: ['cs-card', 'csp-session', active && active.slot.id === s.slot.id ? 'is-active' : ''], dataset: { testid: 'csp-session' } },
      h('div', { class: 'csp-session__head' },
        h('div', {}, h('h3', { class: 'csp-session__title' }, s.slot.title || fmtWhen(s.slot.start)), h('p', { class: 'cs-meta' }, `${s.slot.title ? `${fmtWhen(s.slot.start)} · ` : ''}${minutesBetween(s.slot.start, s.slot.end)} min${s.slot.location ? ` · ${s.slot.location}` : ''}`)),
        h('div', { class: 'csa-row' }, past && !s.log && s.students.length ? h('span', { class: 'cs-tag cs-tag--holiday' }, 'Needs notes') : s.log ? h('span', { class: 'cs-tag cs-tag--booked' }, 'Logged') : null, open, log)),
      s.students.length ? h('ul', { class: 'csp-stulist' }, ...s.students.map(studentRow)) : h('p', { class: 'cs-meta' }, 'No students booked yet.'),
      s.log && (s.log.topics || s.log.teacher_note) ? h('p', { class: 'csp-note' }, h('b', {}, 'Your log: '), [s.log.topics ? `covered ${s.log.topics}` : '', s.log.teacher_note].filter(Boolean).join('. ')) : null);
  }

  /* ----- tools ----- */
  function drawTools() {
    const topic = topicsOf(active)[0] || '';
    const tabs = h('div', { class: 'cs-tabs csp-tooltabs', role: 'tablist', 'aria-label': 'Session tools' },
      ...TOOLS.map(([id, label]) => h('button', { type: 'button', role: 'tab', class: 'cs-tab', 'aria-selected': String(tool === id), id: `csp-tab-${id}`, 'aria-controls': `csp-panel-${id}`, dataset: { testid: `csp-tool-${id}` },
        on: { click: () => { tool = id; drawTools(); } } }, label)));
    const panel = h('div', { class: 'csp-toolpanel', role: 'tabpanel', id: `csp-panel-${tool}`, 'aria-labelledby': `csp-tab-${tool}` }, toolBody(tool, topic));
    mount(toolsBox,
      h('h2', { class: 'cs-dialog__title' }, 'Session tools'),
      h('p', { class: 'cs-meta' }, active ? `For ${active.students.map((x) => x.name).join(', ') || 'this session'} · ${fmtWhen(active.slot.start)}${topic ? ` · ${topic}` : ''}` : 'Open a session above to match the tools to its topic, or use them as they are.'),
      tabs, panel);
  }
  function toolBody(id, topic) {
    if (id === 'whiteboard') return toolEls.board || (toolEls.board = whiteboard());
    if (id === 'practice') return practiceTool(topic);
    if (id === 'resources') return resourcesPage(env, { topic, embedded: true });
    if (id === 'calc') return lazy('calc', async () => { await ensureCss('tools'); const m = await import('../tools/calculator.js'); return h('div', { class: 'csp-calc' }, m.calculatorPanel()); });
    return lazy('table', async () => { await ensureCss('explorer'); const m = await import('../explorer.js'); return m.explorerPanel({ tab: 'table' }); });
  }
  /** Tools that load code on first use: the element is kept so switching tabs does not reset it. */
  function lazy(key, make) {
    if (toolEls[key]) return toolEls[key];
    const box = h('div', { class: 'csp-lazy', dataset: { testid: `csp-lazy-${key}` } }, h('p', { class: 'cs-meta', 'aria-busy': 'true' }, 'Loading'));
    toolEls[key] = box;
    make().then((el) => mount(box, el)).catch(() => mount(box, h('p', { class: 'cs-error', role: 'alert' }, 'Could not load this tool. Check your connection and try again.')));
    return box;
  }
  function practiceTool(topic) {
    const topics = [...new Set([...topicsOf(active), ...policyTopics()])];
    const sel = h('select', { class: 'cs-select', 'aria-label': 'Topic for quick practice', dataset: { testid: 'csp-practice-topic' } }, ...(topics.length ? topics : ['']).map((t) => h('option', { value: t, selected: t === topic }, t || 'Weakest skills')));
    const link = h('input', { class: 'cs-input', readonly: true, 'aria-label': 'Practice link', dataset: { testid: 'csp-practice-link' }, on: { focus: (e) => e.target.select() } });
    const open = h('a', { class: 'cs-btn cs-btn--ghost cs-btn--sm', target: '_blank', rel: 'noopener noreferrer' }, 'Open here');
    const upd = () => { const u = practiceLink(new URL('./', location.href).href, sel.value); link.value = u; open.href = u; };
    sel.addEventListener('change', upd); upd();
    const copy = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', dataset: { testid: 'csp-practice-copy' }, on: { click: async () => {
      try { await navigator.clipboard.writeText(link.value); env.say('Link copied'); } catch { link.select(); env.say('Press Ctrl+C to copy'); }
    } } }, icon('copy', { size: 16 }), 'Copy link');
    return h('div', { class: 'csa-stack' },
      h('p', {}, 'Send this link to the student. It opens a short adaptive practice set on that topic on their own device, after they sign in.'),
      env.field('Topic', sel), h('div', { class: 'csa-row' }, link, copy, open),
      h('p', { class: 'cs-hint' }, 'If the student has no skill with that name yet, practice starts on their weakest skills.'));
  }
  const toolsBox = h('section', { class: 'cs-card csa-stack csp-tools', 'aria-label': 'Session tools', dataset: { testid: 'csp-tools' } });

  /* ----- page ----- */
  function draw() {
    const now = Date.now();
    const all = ws.sessions;
    const todo = needsLog(all, now);
    const upcoming = all.filter((s) => new Date(s.slot.end).getTime() > now);
    const rest = all.filter((s) => new Date(s.slot.end).getTime() <= now && !todo.includes(s)).reverse();
    const group = (title, list, testid) => list.length ? h('section', { class: 'csa-stack', 'aria-label': title, dataset: { testid } }, h('h2', { class: 'cs-dialog__title' }, title), ...list.map(sessionCard)) : null;
    mount(host,
      topicsCard(),
      h('p', { class: ['cs-hint', 'csp-prep-note'], dataset: { testid: ws.sharesScores ? 'csp-prep-shown' : 'csp-prep-hidden' } }, ws.sharesScores
        ? 'Prep cards show recent scores and missed questions on the topic each student picked, because the owner turned on score sharing.'
        : 'Prep cards show the topic and note each student wrote. Scores are hidden. The owner can change this in Policies.'),
      group('Needs notes', todo, 'csp-todo'), group('Coming up', upcoming, 'csp-upcoming'),
      !all.length ? h('div', { class: 'cs-empty cs-panel' }, h('p', {}, 'No sessions in the last week or the next two weeks.'), h('p', { class: 'cs-meta' }, 'Add a session on the calendar. The tools below still work.')) : null,
      group('Recent sessions', rest.slice(0, 8), 'csp-recent'),
      toolsBox);
    drawTools();
  }
  async function load() {
    const r = await env.call('csGetWorkspace');
    if (!r.ok) { mount(host, h('div', { class: 'cs-empty cs-panel' }, h('p', {}, env.errText(r)), h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: load } }, 'Try again'))); return; }
    ws = r.data; ws.sessions = ws.sessions || [];
    if (active) active = ws.sessions.find((s) => s.slot.id === active.slot.id) || null;
    draw();
  }
  load();
  host.destroy = () => toolEls.board?.destroy?.();
  return host;
}
