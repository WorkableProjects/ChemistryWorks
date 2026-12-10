// Admin > Live session: run one question at a time for the whole class. The teacher starts a session from a test or from
// question bank questions, students join with a short code (js/views/join.js), and the teacher paces it:
// show the question, collect answers, lock, reveal the chart, discuss, next. Projector mode makes it fullscreen friendly.
// Polls the backend every 2 s (js/lib/live-session.js); nothing here needs an outside service.
//
// Contract testids: ls-no-auth, ls-setup, ls-source-test, ls-source-bank, ls-test, ls-bank-topic, ls-q-<n>, ls-mode-<mode>, ls-teams,
// ls-board, ls-create, ls-resume-<code>, ls-run, ls-phase, ls-code, ls-join-link, ls-copy-link, ls-joined, ls-joined-count, ls-team-<n>,
// ls-begin, ls-stem, ls-answered, ls-lock, ls-reopen, ls-reveal, ls-next, ls-end, ls-projector, ls-board-toggle, ls-chart, ls-bar-<key>,
// ls-common, ls-correct-text, ls-leaderboard, ls-team-scores, ls-summary, ls-new, ls-offline, ls-status.

import { h, mount, icon, toast, richText, renderMath, openModal } from '../../ui.js';
import { ensureCss } from '../../lib/css-loader.js';
import { hasAdminAuth } from '../../lib/admin-session.js';
import { listPublishedTests, adminCall } from '../../lib/api.js';
import { loadCatalog, loadTest, getDrafts } from '../../lib/tests.js';
import { instantiateTest } from '../../lib/instantiate.js';
import { TYPE_LABELS } from '../../lib/schema.js';
import { correctAnswerText } from '../../lib/grading.js';
import { resolve as resolveTag } from '../../lib/tags.js';
import { isManual } from '../../lib/modes/common.js';
import {
  MODES, MODE_LABELS, MODE_HINTS, PHASE_LABELS, teamName, spacedCode, joinUrl, pollDelay, liveErrorText, isNetworkFailure,
  createLiveSession, controlLiveSession, getLiveResults, getLiveQuestions, myLiveSessions,
  sessionQuestion, distribution, playerScores, teamScores, teamCounts, sessionSummary, normalizeJoinCode,
} from '../../lib/live-session.js';
import { buildWidget } from '../runner/widgets.js';
import { withQuestionImage } from '../question-image.js';
import { preloadQuestionTypes } from '../qtypes/registry.js';
import { emptyState, copyText } from './common.js';

const snippet = (q, n = 90) => {
  const t = String(q.text || '').replace(/\s+/g, ' ').replace(/[{}$\\]/g, '').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t || '(no text)';
};

export function renderLiveSession(root, ctx, { goSettings } = {}) {
  ensureCss('live-session');
  const gasUrl = ctx.config.GAS_WEB_APP_URL;
  if (!gasUrl || !hasAdminAuth()) {
    mount(root, emptyState('key', 'Connect the backend first', 'Live sessions use the class backend so students can join from their own devices.', 'ls-no-auth'),
      goSettings ? h('button', { class: 'btn btn--primary', type: 'button', on: { click: goSettings } }, 'Open Settings') : null);
    return undefined;
  }
  let alive = true;
  let run = null; // the active session: { session, questions, joined, answersByIndex, failures, timer, fetchedAllFor }
  let fsHandler = null;
  const wrap = h('div', { class: 'ls', dataset: { testid: 'ls' } });
  mount(root, wrap);

  /* ================================================================== setup */
  function paintSetup() {
    stopPolling();
    run = null;
    wrap.classList.remove('is-projector');
    let source = 'test';
    let tests = [];
    let loaded = null; // { code, title, questions }
    let bankItems = null;
    let mode = 'practice';
    let teamCount = 2;
    let board = false;
    const picked = new Set();

    const status = h('p', { class: 'faint', role: 'status', 'aria-live': 'polite', dataset: { testid: 'ls-status' } });
    const sourceHost = h('div', { class: 'ls-source' });
    const listHost = h('div', { class: 'ls-qlist', dataset: { testid: 'ls-qlist' } });
    const createBtn = h('button', { class: 'btn btn--primary btn--lg', type: 'button', disabled: true, dataset: { testid: 'ls-create' }, on: { click: () => create() } }, icon('play', { size: 18 }), 'Open the lobby');
    const resumeHost = h('div', { class: 'ls-resume', dataset: { testid: 'ls-resume' } });

    const seg = (name, items, current, onPick, testidPrefix) => h('div', { class: 'seg', role: 'radiogroup', 'aria-label': name },
      items.map(([val, label]) => {
        const input = h('input', { type: 'radio', name: `ls-${name}`, value: val, checked: current === val, class: 'seg__input', dataset: { testid: `${testidPrefix}-${val}` }, on: { change: () => onPick(val) } });
        return h('label', { class: 'seg__item' }, input, h('span', {}, label));
      }));

    function refreshCreate() {
      createBtn.disabled = picked.size === 0;
      status.textContent = picked.size ? `${picked.size} ${picked.size === 1 ? 'question' : 'questions'} selected` : 'Pick the questions to ask.';
    }

    function paintQuestions(items) {
      // items: [{ q, label }]
      if (!items.length) { mount(listHost, h('p', { class: 'muted' }, 'No questions to show.')); refreshCreate(); return; }
      const all = h('button', { class: 'btn btn--subtle btn--sm', type: 'button', dataset: { testid: 'ls-select-all' }, on: { click: () => { const on = picked.size < items.filter((x) => !isManual(x.q)).length; items.forEach((x, i) => { if (!isManual(x.q) && on) picked.add(i); else picked.delete(i); }); paintQuestions(items); } } },
        picked.size ? 'Clear selection' : 'Select all');
      mount(listHost, h('div', { class: 'row row--wrap' }, h('h3', { class: 'adm-h3' }, 'Questions'), all),
        h('ul', { class: 'ls-qs', role: 'list' }, items.map((x, i) => {
          const manual = isManual(x.q);
          const cb = h('input', { type: 'checkbox', checked: picked.has(i), disabled: manual, dataset: { testid: `ls-q-${i}` },
            on: { change: () => { if (cb.checked) picked.add(i); else picked.delete(i); refreshCreate(); all.textContent = picked.size ? 'Clear selection' : 'Select all'; } } });
          return h('li', {}, h('label', { class: 'ls-q' }, cb,
            h('span', { class: 'ls-q__n' }, String(i + 1)),
            h('span', { class: 'ls-q__text' }, snippet(x.q)),
            h('span', { class: 'pill' }, TYPE_LABELS[x.q.type] || x.q.type),
            manual ? h('span', { class: 'faint' }, 'Teacher graded, not available live') : null));
        })));
      refreshCreate();
    }

    async function chooseTest(code) {
      picked.clear(); loaded = null;
      if (!code) { mount(listHost); refreshCreate(); return; }
      status.textContent = 'Loading questions';
      try {
        const res = await loadTest(code, { config: ctx.config, includeDrafts: true });
        const inst = instantiateTest(res.test, { email: `live-${code}` });
        loaded = { code: inst.code || code, title: inst.title || code, items: (inst.questions || []).map((q) => ({ q })) };
        loaded.items.forEach((x, i) => { if (!isManual(x.q)) picked.add(i); });
        paintQuestions(loaded.items);
      } catch (e) {
        mount(listHost, h('p', { class: 'notice notice--error', role: 'alert' }, icon('alert'), h('span', {}, e.message || 'Could not load that test.')));
        status.textContent = '';
      }
    }

    function paintSource() {
      picked.clear(); loaded = null; mount(listHost);
      if (source === 'test') {
        const sel = h('select', { class: 'select', 'aria-label': 'Test', dataset: { testid: 'ls-test' }, on: { change: () => chooseTest(sel.value) } },
          h('option', { value: '' }, tests.length ? 'Choose a test' : 'Loading tests'),
          tests.map((t) => h('option', { value: t.code }, `${t.title || t.code} (${t.code})`)));
        mount(sourceHost, h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Test'), sel));
      } else {
        const topics = bankItems ? [...new Set(bankItems.flatMap((i) => ['topic', 'unit'].map((k) => (i.tags && i.tags[k] ? `${k}: ${i.tags[k]}` : '')).filter(Boolean)))].sort() : [];
        const sel = h('select', { class: 'select', 'aria-label': 'Bank topic or unit', dataset: { testid: 'ls-bank-topic' }, on: { change: () => chooseBank(sel.value) } },
          h('option', { value: '' }, bankItems ? 'Choose a topic or unit' : 'Loading the bank'),
          topics.map((t) => h('option', { value: t }, t)));
        mount(sourceHost, h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Question bank'), sel));
        if (!bankItems) loadBank().then(paintSource);
      }
      refreshCreate();
    }

    async function loadBank() {
      const r = await adminCall('listBank', {}, { gasUrl });
      bankItems = r.ok ? (r.data.items || []).filter((i) => i.question) : [];
      if (!r.ok) toast('Could not load the question bank.', { type: 'error' });
    }

    function chooseBank(topic) {
      picked.clear(); loaded = null;
      if (!topic) { mount(listHost); refreshCreate(); return; }
      const [k, ...rest] = topic.split(': ');
      const v = rest.join(': ');
      const hits = bankItems.filter((i) => i.tags && String(i.tags[k] || '') === v).slice(0, 60);
      loaded = { code: '', title: `Bank: ${v}`, items: hits.map((i, n) => ({ q: { ...JSON.parse(JSON.stringify(i.question)), id: `b${n + 1}` } })) };
      loaded.items.forEach((x, i) => { if (!isManual(x.q)) picked.add(i); });
      paintQuestions(loaded.items);
    }

    const teamSel = h('select', { class: 'select adm-select-sm', 'aria-label': 'Number of teams', dataset: { testid: 'ls-teams' }, on: { change: () => { teamCount = Number(teamSel.value); } } },
      [2, 3, 4, 5, 6].map((n) => h('option', { value: n, selected: n === teamCount }, `${n} teams`)));
    const teamField = h('label', { class: 'field', hidden: true }, h('span', { class: 'field__label' }, 'Teams'), teamSel);
    const modeHint = h('p', { class: 'field__hint' }, MODE_HINTS[mode]);
    const boardCb = h('input', { type: 'checkbox', dataset: { testid: 'ls-board' }, on: { change: () => { board = boardCb.checked; } } });

    async function create() {
      if (!loaded || !picked.size) return;
      createBtn.disabled = true;
      const chosen = [...picked].sort((a, b) => a - b).map((i) => loaded.items[i].q);
      const tagIds = [...new Set(chosen.flatMap((q) => (Array.isArray(q.tags) ? q.tags : [])))];
      let names = {};
      try { for (const t of resolveTag(tagIds)) if (!t.unknown) names[t.id] = { name: t.name, color: t.color }; } catch { names = {}; }
      const questions = chosen.map((q) => sessionQuestion(q, names));
      const r = await createLiveSession({ title: loaded.title, mode, teamCount: mode === 'team' ? teamCount : 0, leaderboard: board, questions, source: loaded.code }, { gasUrl });
      if (!alive) return;
      if (!r.ok) { toast(r.notice || liveErrorText(r.error), { type: 'error' }); createBtn.disabled = false; return; }
      await enterRun(r.data.session, questions);
    }

    mount(wrap, h('section', { class: 'ls-setup stack', dataset: { testid: 'ls-setup' } },
      h('div', {}, h('h1', { class: 'adm-h2', 'data-view-title': '' }, 'Live session'),
        h('p', { class: 'muted' }, 'Ask the whole class one question at a time. Students join with a short code on their own devices, and you decide when to lock answers, show the results and move on.')),
      resumeHost,
      h('div', { class: 'card ls-card stack' },
        h('div', { class: 'ls-grid' },
          h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Questions from'),
            seg('Source', [['test', 'A test'], ['bank', 'Question bank']], source, (v) => { source = v; paintSource(); }, 'ls-source')),
          h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Mode'),
            seg('Mode', MODES.map((m) => [m, MODE_LABELS[m]]), mode, (v) => { mode = v; teamField.hidden = v !== 'team'; modeHint.textContent = MODE_HINTS[v]; }, 'ls-mode'), modeHint),
          teamField),
        sourceHost, listHost,
        h('label', { class: 'ls-check' }, boardCb, h('span', {}, 'Show a leaderboard on the projector'), h('span', { class: 'field__hint' }, 'Off by default. Shows names and points after each question.')),
        h('div', { class: 'row row--wrap' }, createBtn, status))));
    paintSource();

    // Everything the teacher can resume, and the list of tests.
    myLiveSessions({ gasUrl }).then((r) => {
      if (!alive || !r.ok) { if (alive && r.notice) mount(resumeHost, h('p', { class: 'notice notice--warning', role: 'alert' }, icon('alert'), h('span', {}, r.notice))); return; }
      const list = r.data.sessions || [];
      if (!list.length) return;
      mount(resumeHost, h('div', { class: 'card ls-card stack' }, h('h3', { class: 'adm-h3' }, 'Open sessions'),
        h('ul', { class: 'ls-resume__list', role: 'list' }, list.map((s) => h('li', { class: 'row row--wrap' },
          h('strong', {}, s.title), h('span', { class: 'pill' }, `Code ${s.code}`), h('span', { class: 'pill pill--primary' }, PHASE_LABELS[s.phase] || s.phase),
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn btn--subtle btn--sm', type: 'button', dataset: { testid: `ls-resume-${s.code}` }, on: { click: () => resume(s) } }, 'Resume'))))));
    });
    (async () => {
      const [cat, pub] = await Promise.all([loadCatalog(), listPublishedTests({ gasUrl })]);
      const byCode = new Map();
      for (const t of cat) byCode.set(String(t.code).toUpperCase(), { code: t.code, title: t.title });
      for (const t of pub.tests || []) byCode.set(String(t.code).toUpperCase(), { code: t.code, title: t.title });
      for (const [c, d] of Object.entries(getDrafts())) byCode.set(String(c).toUpperCase(), { code: c, title: d.title });
      tests = [...byCode.values()].sort((a, b) => String(a.title).localeCompare(String(b.title)));
      if (alive && source === 'test') paintSource();
    })();
  }

  async function resume(s) {
    const [qs, res] = await Promise.all([getLiveQuestions(s.sessionId, { gasUrl }), getLiveResults(s.sessionId, { all: true }, { gasUrl })]);
    if (!alive) return;
    if (!qs.ok) { toast(qs.notice || liveErrorText(qs.error), { type: 'error' }); return; }
    await enterRun(qs.data.session, qs.data.questions, res.ok ? res.data : null);
  }

  /* ================================================================== run */
  async function enterRun(session, questions, all = null) {
    await preloadQuestionTypes(questions);
    run = { session, questions, joined: all ? all.joined || [] : [], answersByIndex: {}, failures: 0, timer: null, fetchedFor: -1, busy: false };
    if (all && all.answersByIndex) for (const [k, list] of Object.entries(all.answersByIndex)) run.answersByIndex[k] = list;
    paintRun();
    poll();
  }

  function stopPolling() { if (run && run.timer) { clearTimeout(run.timer); run.timer = null; } }

  function schedule() {
    if (!alive || !run || run.session.status === 'ended' && run.session.phase === 'ended' && run.fetchedFor === run.session.rev) return;
    const idle = run.session.phase === 'revealed' || run.session.phase === 'ended'; // nothing changes until the teacher acts
    run.timer = setTimeout(poll, pollDelay({ hidden: document.visibilityState === 'hidden', idle, failures: run.failures }));
  }

  async function poll() {
    if (!alive || !run) return;
    const mine = run;
    const sid = mine.session.sessionId;
    const phaseBefore = mine.session.phase;
    const r = await getLiveResults(sid, { index: mine.session.index }, { gasUrl });
    if (!alive || run !== mine) return;
    if (!r.ok) {
      mine.failures += 1;
      setOffline(true, isNetworkFailure(r) ? 'Connection lost. Trying again.' : liveErrorText(r.error));
      if (r.error === 'not_found') { toast('That session is gone.', { type: 'error' }); paintSetup(); return; }
    } else {
      mine.failures = 0;
      setOffline(false);
      const d = r.data;
      if (d.session.rev < mine.session.rev) { schedule(); return; } // an older answer that crossed a control call
      const changedPhase = d.session.rev !== mine.session.rev;
      mine.session = d.session;
      mine.joined = d.joined || [];
      mine.answersByIndex[d.index] = d.answers || [];
      // Scores need every question: fetch them once per change of state that shows scores.
      if ((mine.session.phase === 'revealed' || mine.session.phase === 'ended') && mine.fetchedFor !== mine.session.rev) {
        const all = await getLiveResults(sid, { all: true }, { gasUrl });
        if (!alive || run !== mine) return;
        if (all.ok) { mine.answersByIndex = { ...all.data.answersByIndex }; mine.joined = all.data.joined || mine.joined; mine.fetchedFor = mine.session.rev; }
      }
      if (changedPhase || mine.session.phase !== phaseBefore) paintRun(); else updateLive();
    }
    schedule();
  }

  function setOffline(on, text) {
    const el = wrap.querySelector('[data-testid="ls-offline"]');
    if (!el) return;
    el.hidden = !on;
    if (on && text) el.querySelector('span').textContent = text;
  }

  async function act(op, extra = {}) {
    if (!run || run.busy) return;
    run.busy = true;
    const mine = run;
    const r = await controlLiveSession(mine.session.sessionId, op, extra, { gasUrl });
    mine.busy = false;
    if (!alive || run !== mine) return;
    if (!r.ok) { toast(r.notice || liveErrorText(r.error), { type: 'error' }); return; }
    stopPolling();
    mine.session = r.data.session;
    mine.fetchedFor = -1;
    paintRun();
    poll();
  }

  const answersOf = () => run.answersByIndex[run.session.index] || [];

  // Light updates between phase changes: answer counts and the joined list.
  function updateLive() {
    if (!run) return;
    const s = run.session;
    const joined = run.joined.length;
    const set = (id, text) => { const el = wrap.querySelector(`[data-testid="${id}"]`); if (el && el.textContent !== text) el.textContent = text; };
    if (s.phase === 'lobby') { paintLobbyList(); return; }
    const n = answersOf().length;
    set('ls-answered', `${n} of ${joined} answered`);
    const bar = wrap.querySelector('.ls-progress__fill');
    if (bar) bar.style.transform = `scaleX(${joined ? Math.min(1, n / joined) : 0})`;
    const prog = wrap.querySelector('[role="progressbar"]');
    if (prog) { prog.setAttribute('aria-valuemax', String(joined)); prog.setAttribute('aria-valuenow', String(n)); }
    if (s.phase === 'revealed') paintChart();
  }

  /* ---------------------------------------------------------------- run: pieces */
  const btn = (label, testid, onClick, { variant = 'subtle', iconName, size = 'lg' } = {}) => h('button', { class: ['btn', `btn--${variant}`, size ? `btn--${size}` : ''], type: 'button', dataset: { testid }, on: { click: onClick } },
    iconName ? icon(iconName, { size: 18 }) : null, label);

  function paintLobbyList() {
    const host = wrap.querySelector('[data-testid="ls-joined"]');
    if (!host) return;
    const s = run.session;
    const count = wrap.querySelector('[data-testid="ls-joined-count"]');
    if (count) count.textContent = `${run.joined.length} ${run.joined.length === 1 ? 'student' : 'students'} joined`;
    if (!run.joined.length) { mount(host, h('p', { class: 'muted' }, 'Waiting for students to join.')); return; }
    if (s.teamCount > 0) {
      const counts = teamCounts(run.joined, s.teamCount);
      mount(host, h('div', { class: 'ls-teams' }, counts.map((c, t) => h('section', { class: 'ls-team', dataset: { testid: `ls-team-${t}` } },
        h('h3', {}, teamName(t), ' ', h('span', { class: 'pill' }, String(c))),
        h('ul', { class: 'ls-names', role: 'list' }, run.joined.filter((j) => j.team === t).map((j) => h('li', {}, j.name)))))));
    } else {
      mount(host, h('ul', { class: 'ls-names', role: 'list' }, run.joined.map((j) => h('li', {}, j.name))));
    }
  }

  function leaderboardEl() {
    const s = run.session;
    if (!s.leaderboard && s.mode !== 'team') return null;
    const upTo = s.phase === 'revealed' || s.phase === 'ended' ? s.index : s.index - 1;
    const players = playerScores(run.questions, run.answersByIndex, run.joined, { upTo: s.phase === 'ended' ? Infinity : upTo });
    if (s.mode === 'team') {
      const teams = teamScores(players, s.teamCount);
      return h('section', { class: 'ls-board card', dataset: { testid: 'ls-team-scores' } }, h('h3', {}, 'Team scores'),
        h('ol', { class: 'ls-rank' }, teams.map((t) => h('li', {}, h('strong', {}, t.name), h('span', { class: 'ls-rank__pts' }, `${t.average} average`), h('span', { class: 'faint' }, `${t.points} points, ${t.members} ${t.members === 1 ? 'student' : 'students'}`)))),
        s.leaderboard ? playersList(players) : null);
    }
    return h('section', { class: 'ls-board card', dataset: { testid: 'ls-leaderboard' } }, h('h3', {}, 'Leaderboard'), playersList(players));
  }
  function playersList(players) {
    const top = players.filter((p) => p.answered > 0).slice(0, 5);
    if (!top.length) return h('p', { class: 'muted' }, 'No scores yet.');
    return h('ol', { class: 'ls-rank' }, top.map((p) => h('li', {}, h('strong', {}, p.name), h('span', { class: 'ls-rank__pts' }, `${p.points} ${p.points === 1 ? 'point' : 'points'}`),
      run.session.mode === 'team' && p.team >= 0 ? h('span', { class: 'faint' }, teamName(p.team)) : null)));
  }

  function chartEl() {
    const q = run.questions[run.session.index];
    const d = distribution(q, answersOf(), run.joined.length);
    const rows = d.buckets.map((b) => h('li', { class: ['ls-bar', b.correct ? 'is-correct' : ''], dataset: { testid: `ls-bar-${b.key}`, count: String(b.count), correct: b.correct ? 'true' : 'false' } },
      h('span', { class: 'ls-bar__label' }, b.correct ? icon('check', { size: 16 }) : null, h('span', {}, b.label), b.correct ? h('span', { class: 'ls-bar__tag' }, 'Correct') : null),
      h('span', { class: 'ls-bar__track', 'aria-hidden': 'true' }, h('span', { class: 'ls-bar__fill', style: { transform: `scaleX(${b.share})` } })),
      h('span', { class: 'ls-bar__n' }, `${b.count} ${b.count === 1 ? 'student' : 'students'}, ${Math.round(b.share * 100)}%`)));
    return h('div', { class: 'ls-chart', dataset: { testid: 'ls-chart' } },
      h('p', { class: 'ls-chart__sum' }, `${Math.round(d.correctShare * 100)}% correct`, h('span', { class: 'faint' }, ` of ${d.answered} ${d.answered === 1 ? 'answer' : 'answers'}${d.unanswered ? `, ${d.unanswered} did not answer` : ''}`)),
      h('ul', { class: 'ls-bars', role: 'list', 'aria-label': 'Answers' }, rows),
      d.common.length ? h('div', { class: 'ls-common', dataset: { testid: 'ls-common' } }, h('h3', {}, 'Common wrong answers'),
        h('ul', { role: 'list' }, d.common.map((b) => h('li', {}, h('span', { class: 'ls-common__ans' }, b.label), h('span', { class: 'faint' }, ` ${b.count}`))))) : null);
  }
  function paintChart() {
    const host = wrap.querySelector('[data-testid="ls-chart-host"]');
    if (host) mount(host, chartEl());
    const lb = wrap.querySelector('[data-testid="ls-board-host"]');
    if (lb) mount(lb, leaderboardEl());
  }

  function stemEl(q, n, total) {
    const api = { get: () => undefined, set: () => {} };
    let w;
    try { w = buildWidget(q, api); } catch { w = { el: h('p', { class: 'muted' }, 'Could not draw this question.'), refresh() {} }; }
    const card = h('section', { class: 'ls-stem card', dataset: { testid: 'ls-stem' } },
      h('p', { class: 'ls-stem__meta' }, `Question ${n} of ${total}`, h('span', { class: 'pill' }, TYPE_LABELS[q.type] || q.type)),
      withQuestionImage(q.type === 'hotspot' ? { ...q, image: undefined } : q, w.textEl || richText(q.text, 'div', 'q-text ls-stem__text')),
      h('div', { class: 'ls-stem__answers', inert: true }, w.el));
    try { w.refresh(undefined); } catch { /* ignore */ }
    queueMicrotask(() => renderMath(card));
    return card;
  }

  function confirmEnd() {
    openModal({ title: 'End this session?', body: 'Students will see that the session has ended. You cannot reopen it.', testid: 'ls-end-dialog',
      actions: [{ label: 'Keep going', variant: 'ghost', testid: 'ls-end-cancel' }, { label: 'End session', variant: 'primary', testid: 'ls-end-confirm', onClick: (close) => { close(); act('end'); } }] });
  }

  function paintRun() {
    if (!alive || !run) return;
    const s = run.session;
    const q = run.questions[s.index];
    const total = run.questions.length;
    const inProj = wrap.classList.contains('is-projector');
    const fsBtn = h('button', { class: 'btn btn--subtle btn--sm', type: 'button', 'aria-pressed': String(inProj), dataset: { testid: 'ls-projector' }, on: { click: toggleProjector } }, icon('monitor', { size: 16 }), 'Projector view');
    const head = h('header', { class: 'ls-head' },
      h('div', { class: 'ls-head__title' }, h('h1', { class: 'adm-h2', 'data-view-title': '' }, s.title), h('p', { class: 'faint' }, `${MODE_LABELS[s.mode]}${s.teamCount ? `, ${s.teamCount} teams` : ''}`)),
      h('span', { class: 'pill pill--primary', dataset: { testid: 'ls-phase', phase: s.phase } }, PHASE_LABELS[s.phase]),
      h('span', { class: 'pill', title: 'Students join with this code' }, `Code ${s.code}`),
      fsBtn);
    const offline = h('p', { class: 'notice notice--warning ls-offline', role: 'alert', hidden: true, dataset: { testid: 'ls-offline' } }, icon('alert'), h('span', {}, 'Connection lost. Trying again.'));
    const live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite', dataset: { testid: 'ls-status' } },
      s.phase === 'ended' ? 'Session ended' : s.phase === 'lobby' ? 'Lobby open' : `Question ${s.index + 1} of ${total}, ${PHASE_LABELS[s.phase].toLowerCase()}`);
    const endBtn = btn('End session', 'ls-end', confirmEnd, { variant: 'ghost', size: 'sm' });
    let body;
    let controls;

    if (s.phase === 'lobby') {
      const link = joinUrl(s.code);
      body = h('div', { class: 'ls-lobby' },
        h('section', { class: 'ls-code-card card' },
          h('p', { class: 'ls-code-card__lead' }, 'Join at ', h('strong', {}, location.host || 'this site'), ' with the code'),
          h('p', { class: 'ls-code', 'aria-label': `Join code ${s.code.split('').join(' ')}`, dataset: { testid: 'ls-code', code: s.code } }, spacedCode(s.code)),
          h('p', { class: 'faint ls-code-card__link' }, h('span', { dataset: { testid: 'ls-join-link' } }, link),
            h('button', { class: 'btn btn--subtle btn--sm', type: 'button', dataset: { testid: 'ls-copy-link' }, on: { click: async () => toast((await copyText(link)) ? 'Link copied' : 'Could not copy the link', { type: 'info' }) } }, icon('copy', { size: 14 }), 'Copy link'))),
        h('section', { class: 'ls-joined' }, h('h2', { class: 'ls-joined__h', dataset: { testid: 'ls-joined-count' } }, `${run.joined.length} students joined`), h('div', { dataset: { testid: 'ls-joined' } })));
      controls = [btn(`Start question 1 of ${total}`, 'ls-begin', () => act('start'), { variant: 'primary', iconName: 'play' }), endBtn];
    } else if (s.phase === 'ended') {
      const sum = sessionSummary(run.questions, run.answersByIndex, run.joined);
      body = h('div', { class: 'ls-ended', dataset: { testid: 'ls-summary' } },
        h('p', { class: 'ls-ended__lead' }, `${sum.students} ${sum.students === 1 ? 'student' : 'students'} took part. Average correct: ${Math.round(sum.averageCorrect * 100)}%.`),
        sum.hardest ? h('p', {}, 'Toughest question: ', h('strong', {}, `${sum.hardest.index + 1}. ${sum.hardest.text}`), ` (${Math.round(sum.hardest.correctShare * 100)}% correct)`) : null,
        h('ol', { class: 'ls-sumlist' }, sum.rows.map((r) => h('li', { dataset: { testid: `ls-sum-${r.index}` } }, h('span', { class: 'ls-sumlist__text' }, r.text),
          h('span', { class: 'ls-sumlist__pct' }, r.answered ? `${Math.round(r.correctShare * 100)}% correct` : 'No answers')))),
        h('div', { dataset: { testid: 'ls-board-host' } }, leaderboardEl()),
        s.mode === 'cfu' ? h('p', { class: 'faint' }, 'Answers were saved and count toward each student’s skills.') : s.mode === 'practice' ? h('p', { class: 'faint' }, 'Practice session: nothing was saved.') : null);
      controls = [btn('Start another session', 'ls-new', () => paintSetup(), { variant: 'primary' })];
    } else {
      const n = answersOf().length;
      const joined = run.joined.length;
      const last = s.index + 1 >= total;
      const answered = h('div', { class: 'ls-answered' },
        h('span', { class: 'ls-answered__n', dataset: { testid: 'ls-answered' } }, `${n} of ${joined} answered`),
        h('span', { class: 'ls-progress', role: 'progressbar', 'aria-label': 'Students who answered', 'aria-valuemin': '0', 'aria-valuemax': String(joined), 'aria-valuenow': String(n) },
          h('span', { class: 'ls-progress__fill', style: { transform: `scaleX(${joined ? Math.min(1, n / joined) : 0})` } })));
      const parts = [stemEl(q, s.index + 1, total)];
      if (s.phase === 'question' || s.phase === 'locked') parts.push(answered);
      if (s.phase === 'revealed') {
        parts.push(h('div', { class: 'ls-reveal' },
          h('p', { class: 'ls-correct', dataset: { testid: 'ls-correct-text' } }, h('span', { class: 'ls-correct__label' }, 'Correct answer'), richText(correctAnswerText(q), 'strong')),
          q.explanation ? richText(q.explanation, 'p', 'ls-explain') : null,
          h('div', { dataset: { testid: 'ls-chart-host' } }, chartEl())),
        h('div', { dataset: { testid: 'ls-board-host' } }, leaderboardEl()));
      }
      body = h('div', { class: 'ls-question' }, parts);
      const board = h('label', { class: 'ls-check ls-check--sm' }, h('input', { type: 'checkbox', checked: s.leaderboard, dataset: { testid: 'ls-board-toggle' }, on: { change: (e) => act('board', { leaderboard: e.target.checked }) } }), h('span', {}, 'Leaderboard'));
      controls = s.phase === 'question'
        ? [btn('Lock answers', 'ls-lock', () => act('lock'), { variant: 'primary', iconName: 'lock' }), btn('Show results', 'ls-reveal', () => act('reveal'), { iconName: 'chart' })]
        : s.phase === 'locked'
          ? [btn('Show results', 'ls-reveal', () => act('reveal'), { variant: 'primary', iconName: 'chart' }), btn('Reopen answers', 'ls-reopen', () => act('reopen'))]
          : [btn(last ? 'Finish session' : 'Next question', 'ls-next', () => act('next'), { variant: 'primary', iconName: last ? 'check' : 'right' })];
      if (s.phase !== 'revealed') controls.push(btn(last ? 'Finish session' : 'Skip to next', 'ls-next', () => act('next'), { variant: 'ghost', size: 'sm' }));
      controls.push(board, endBtn);
    }

    mount(wrap, h('section', { class: 'ls-run', dataset: { testid: 'ls-run', phase: s.phase } }, head, offline, live, body, h('div', { class: 'ls-controls', role: 'group', 'aria-label': 'Session controls' }, controls)));
    if (s.phase === 'lobby') paintLobbyList();
    const primary = wrap.querySelector('.ls-controls .btn--primary');
    if (primary) primary.focus({ preventScroll: true });
  }

  function toggleProjector() {
    const on = !wrap.classList.contains('is-projector');
    wrap.classList.toggle('is-projector', on);
    const b = wrap.querySelector('[data-testid="ls-projector"]');
    if (b) b.setAttribute('aria-pressed', String(on));
    if (on) wrap.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }
  fsHandler = () => {
    if (!document.fullscreenElement && wrap.classList.contains('is-projector')) {
      wrap.classList.remove('is-projector');
      const b = wrap.querySelector('[data-testid="ls-projector"]');
      if (b) b.setAttribute('aria-pressed', 'false');
    }
  };
  document.addEventListener('fullscreenchange', fsHandler);

  paintSetup();
  return () => {
    alive = false;
    stopPolling();
    document.removeEventListener('fullscreenchange', fsHandler);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  };
}

export { normalizeJoinCode };
