// Join a live session (?view=join&code=ABCDE). A student enters the code their teacher shows, waits in the lobby, answers
// each question as the teacher shows it, and sees whether they were right once the teacher reveals the results.
// Polls the backend about every 2 s (js/lib/live-session.js). A reload rejoins with the same signed-in identity.
// Contract testids: join, join-code, join-submit, join-error, join-lobby, join-team-<n>, join-question, join-sent, join-locked,
// join-result, join-ended, join-offline, join-leave, join-status.

import { h, mount, icon, richText, renderMath } from '../ui.js';
import { getUser } from '../lib/auth.js';
import { isAnswered, correctAnswerText } from '../lib/grading.js';
import { TYPE_LABELS } from '../lib/schema.js';
import {
  normalizeJoinCode, CODE_LENGTH, MODE_LABELS, PHASE_LABELS, teamName, pollDelay, liveErrorText, isNetworkFailure,
  joinLiveSession, getLiveState, sendLiveAnswer, recordLiveResult, readLiveRecord, recordTotals,
} from '../lib/live-session.js';
import { buildWidget } from './runner/widgets.js';
import { withQuestionImage } from './question-image.js';
import { preloadQuestionTypes } from './qtypes/registry.js';

/** Stylesheets this view needs; app.js loads them before the first render (js/lib/css-loader.js). */
export const styles = ['home', 'live-session'];

const FINAL = new Set(['session_ended', 'not_found']);

export function render(root, ctx, params = {}) {
  const user = getUser();
  if (!user) { ctx.navigate('landing'); return undefined; }
  const gasUrl = ctx.config.GAS_WEB_APP_URL;
  let alive = true;
  let code = normalizeJoinCode(params.code);
  let state = null;       // the last full state from the backend
  let timer = null;
  let failures = 0;
  let shown = '';         // `${index}:${phase}` of what is on screen, so a poll does not rebuild a widget being used
  let answer;             // the student's answer to the question on screen
  let sendTimer = null;
  let sending = false;
  const recorded = new Set(); // question indexes already graded on this device
  let current = null; // { index, q, s }: the question on screen, recorded when the session moves on even if this device missed its reveal
  // Polling every few seconds can skip a short "revealed" phase. Record the question being left (or the last one at the end) so the
  // student's score and skills never miss an answered question.
  function recordLeaving(nextIndex) {
    if (!current || recorded.has(current.index) || nextIndex === current.index) return;
    recorded.add(current.index);
    try { recordLiveResult({ email: user.email, sessionId: current.s.id || current.s.code, mode: current.s.mode, index: current.index, question: current.q, answer, at: Date.now() }); } catch { /* ignore */ }
  }

  const live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite', dataset: { testid: 'join-status' } });
  const offline = h('p', { class: 'notice notice--warning ls-offline', role: 'alert', hidden: true, dataset: { testid: 'join-offline' } }, icon('alert'), h('span', {}, 'Connection lost. Trying again.'));
  const body = h('div', { class: 'join-body' });
  const main = h('main', { class: 'home join ls-join', dataset: { testid: 'join' } },
    h('div', { class: 'home-topbar' },
      h('button', { type: 'button', class: 'btn btn--subtle btn--sm', dataset: { testid: 'join-leave' }, on: { click: () => ctx.navigate('landing') } }, icon('left', { size: 16 }), 'Home')),
    h('header', { class: 'skills-head' }, h('h1', { class: 'skills-title' }, 'Live session')),
    offline, body, live);
  mount(root, main);

  const announce = (t) => { live.textContent = ''; setTimeout(() => { if (alive) live.textContent = t; }, 30); };

  /* ---------------------------------------------------------------- enter a code */
  function paintEnter(message = '') {
    stop();
    state = null; shown = '';
    const input = h('input', { class: 'input ls-codeinput', type: 'text', inputmode: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: String(CODE_LENGTH), 'aria-label': 'Join code', 'aria-describedby': 'join-code-hint', placeholder: 'ABCDE', value: code, dataset: { testid: 'join-code' },
      on: { input: () => { input.value = normalizeJoinCode(input.value); } } });
    const err = h('p', { class: 'field-error', role: 'alert', dataset: { testid: 'join-error' } }, message);
    const form = h('form', { class: 'card ls-enter stack', on: { submit: (e) => { e.preventDefault(); code = normalizeJoinCode(input.value); if (code.length !== CODE_LENGTH) { err.textContent = `The code has ${CODE_LENGTH} letters.`; return; } join(); } } },
      h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Code from your teacher'), input, h('span', { class: 'field__hint', id: 'join-code-hint' }, 'Five letters, shown on the board.')),
      err, h('button', { class: 'btn btn--primary btn--lg', type: 'submit', dataset: { testid: 'join-submit' } }, 'Join'));
    mount(body, form);
    input.focus();
  }

  async function join(team) {
    if (!state) mount(body, h('p', { class: 'skills-note', 'aria-busy': 'true' }, 'Joining'));
    const r = await joinLiveSession(user, team === undefined ? { code } : { code, team }, { gasUrl });
    if (!alive) return;
    if (!r.ok) {
      if (r.error === 'no_backend_url' || isNetworkFailure(r) && !r.notice) { paintEnter(r.error === 'no_backend_url' ? liveErrorText('no_backend_url') : 'Could not reach the class backend. Check your connection and try again.'); return; }
      paintEnter(r.notice || liveErrorText(r.error));
      return;
    }
    failures = 0;
    apply(r.data);
    schedule();
  }

  /* ---------------------------------------------------------------- polling */
  function stop() { if (timer) { clearTimeout(timer); timer = null; } clearTimeout(sendTimer); }

  function schedule() {
    clearTimeout(timer);
    if (!alive || !state || state.session.status === 'ended' && state.session.phase === 'ended') return;
    const idle = state.session.phase === 'revealed' || state.session.phase === 'locked'; // waiting on the teacher
    timer = setTimeout(poll, pollDelay({ hidden: document.visibilityState === 'hidden', idle, failures }));
  }

  function setOffline(on, text) {
    offline.hidden = !on;
    if (on && text) offline.querySelector('span').textContent = text;
  }

  async function poll() {
    if (!alive || !state) return;
    const r = await getLiveState(user, { code, rev: state.session.rev }, { gasUrl });
    if (!alive) return;
    if (!r.ok) {
      if (r.error === 'not_joined') { await join(); return; } // the backend lost us (cache cleared): quietly rejoin
      if (r.error === 'session_ended') { recordLeaving(-1); state = { ...state, session: { ...state.session, phase: 'ended', status: 'ended' } }; setOffline(false); paintEnded(); return; }
      if (FINAL.has(r.error)) { paintEnter(liveErrorText(r.error)); return; }
      failures += 1;
      setOffline(true, isNetworkFailure(r) ? 'Connection lost. Trying again.' : liveErrorText(r.error));
    } else {
      failures = 0;
      setOffline(false);
      if (r.data.unchanged) { state = { ...state, session: { ...state.session, ...r.data.session }, joined: r.data.joined }; if (state.session.phase === 'lobby') updateLobbyCount(); }
      else apply(r.data);
    }
    schedule();
  }

  /* ---------------------------------------------------------------- state -> screen */
  function apply(data) {
    const s = data.session;
    recordLeaving(s.phase === 'ended' || s.status === 'ended' ? -1 : s.index);
    state = data;
    if (s.phase === 'ended' || s.status === 'ended') { paintEnded(); return; }
    if (s.phase === 'lobby') {
      if (shown !== `lobby:${s.rev}`) { shown = `lobby:${s.rev}`; paintLobby(); }
      return;
    }
    const key = `${s.index}:${s.phase}`;
    if (shown === key) return;
    const sameQuestion = shown.startsWith(`${s.index}:`);
    shown = key;
    paintQuestion(sameQuestion);
  }

  function updateLobbyCount() {
    const el = body.querySelector('[data-testid="join-count"]');
    if (el && state.joined != null) el.textContent = `${state.joined} ${state.joined === 1 ? 'student' : 'students'} here`;
  }

  function paintLobby() {
    const s = state.session;
    const teams = s.teamCount > 0 ? h('fieldset', { class: 'ls-teampick' }, h('legend', {}, 'Your team'),
      Array.from({ length: s.teamCount }, (_, t) => {
        const input = h('input', { type: 'radio', name: 'join-team', value: String(t), checked: state.team === t, dataset: { testid: `join-team-${t}` }, on: { change: () => join(t) } });
        return h('label', { class: 'ls-teampick__item' }, input, h('span', {}, teamName(t)));
      })) : null;
    mount(body, h('section', { class: 'card ls-lobby-card stack', dataset: { testid: 'join-lobby' } },
      h('h2', { class: 'ls-lobby-card__h' }, 'You are in'),
      h('p', {}, h('strong', {}, state.name || user.name), ` joined ${s.title}.`),
      h('p', { class: 'row row--wrap' }, h('span', { class: 'pill pill--primary' }, MODE_LABELS[s.mode]), h('span', { class: 'pill', dataset: { testid: 'join-count' } }, `${state.joined || 1} ${state.joined === 1 ? 'student' : 'students'} here`)),
      teams,
      h('p', { class: 'muted' }, 'Waiting for your teacher to start. This page updates by itself.')));
    announce('You joined. Waiting for the teacher to start.');
  }

  async function paintQuestion(keepAnswer) {
    const s = state.session;
    const q = state.question;
    if (!q) { mount(body, h('p', { class: 'muted' }, 'Loading the question')); return; }
    const pre = preloadQuestionTypes([q]);
    if (pre) await pre;
    if (!alive || shown !== `${s.index}:${s.phase}`) return;
    if (!keepAnswer) answer = state.myAnswer === null || state.myAnswer === undefined ? undefined : state.myAnswer;
    else if (state.myAnswer !== null && state.myAnswer !== undefined && answer === undefined) answer = state.myAnswer;
    const open = s.phase === 'question';
    current = { index: s.index, q, s };
    let widget;
    const api = {
      get: () => answer,
      set: (_id, v) => { answer = v; widget?.refresh(v); if (open) queueSend(s.index, q); },
    };
    try { widget = buildWidget(q, api); } catch { widget = { el: h('p', { class: 'muted' }, 'Could not draw this question.'), refresh() {} }; }
    const sent = h('p', { class: 'ls-sent', role: 'status', 'aria-live': 'polite', dataset: { testid: 'join-sent' } }, answer !== undefined && isAnswered(q, answer) ? 'Answer sent' : '');
    sentEl = sent;
    const card = h('section', { class: 'card ls-qcard stack', dataset: { testid: 'join-question', index: String(s.index), phase: s.phase } },
      h('p', { class: 'ls-stem__meta' }, `Question ${s.index + 1} of ${s.total}`, h('span', { class: 'pill' }, TYPE_LABELS[q.type] || q.type), team(s)),
      withQuestionImage(q.type === 'hotspot' ? { ...q, image: undefined } : q, widget.textEl || richText(q.text, 'div', 'q-text')),
      h('div', { class: 'ls-qcard__answer', inert: !open }, widget.el),
      open ? sent : null);
    const extra = [];
    if (s.phase === 'locked') {
      extra.push(h('p', { class: 'notice notice--info', role: 'status', dataset: { testid: 'join-locked' } }, icon('lock'), h('span', {}, 'Answers are locked. Your teacher will show the results soon.')));
    }
    if (s.phase === 'revealed') extra.push(resultEl(q, s));
    mount(body, card, ...extra);
    try { widget.refresh(answer); } catch { /* ignore */ }
    renderMath(body);
    announce(`Question ${s.index + 1} of ${s.total}, ${PHASE_LABELS[s.phase].toLowerCase()}`);
  }
  let sentEl = null;
  const team = (s) => (s.teamCount > 0 && state.team >= 0 ? h('span', { class: 'pill pill--primary' }, teamName(state.team)) : null);

  function resultEl(q, s) {
    const g = recordLiveResult({ email: user.email, sessionId: s.id || s.code, mode: s.mode, index: s.index, question: q, answer, at: Date.now() });
    recorded.add(s.index); // recordLiveResult overwrites by index, so a later reveal repaint is safe
    const answered = !!(g && g.answered);
    const outcome = !answered ? 'blank' : g.correct ? 'correct' : g.fraction > 0 ? 'partial' : 'wrong';
    const text = outcome === 'blank' ? 'You did not answer this one' : outcome === 'correct' ? 'Correct' : outcome === 'partial' ? 'Partly right' : 'Not quite';
    return h('section', { class: ['notice', outcome === 'correct' ? 'notice--success' : 'notice--warning', 'ls-result'], role: 'status', dataset: { testid: 'join-result', outcome } },
      icon(outcome === 'correct' ? 'check' : outcome === 'blank' ? 'minus' : 'x'),
      h('div', { class: 'stack' },
        h('strong', {}, text, g && g.answered && !g.needsGrading ? ` (${g.points} of ${g.possible} ${g.possible === 1 ? 'point' : 'points'})` : ''),
        outcome !== 'correct' ? h('p', { class: 'ls-result__key' }, 'Correct answer: ', richText(correctAnswerText(q), 'strong')) : null,
        q.explanation ? richText(q.explanation, 'p', 'results-explanation') : null,
        h('p', { class: 'faint' }, 'Waiting for your teacher to move on.')));
  }

  function paintEnded() {
    stop();
    const s = state.session;
    const totals = recordTotals(readLiveRecord(user.email, s.id || s.code));
    mount(body, h('section', { class: 'card ls-lobby-card stack', dataset: { testid: 'join-ended' } },
      h('h2', { class: 'ls-lobby-card__h' }, 'Session over'),
      totals.questions ? h('p', {}, `You got ${totals.correct} of ${s.total || totals.questions} ${s.total === 1 ? 'question' : 'questions'} right${totals.possible ? `, ${Math.round(totals.points * 100) / 100} of ${Math.round(totals.possible * 100) / 100} points` : ''}.`)
        : h('p', {}, 'Thanks for joining.'),
      s.mode === 'cfu' ? h('p', { class: 'faint' }, 'These answers count toward your skills.') : s.mode === 'practice' ? h('p', { class: 'faint' }, 'This was practice, so nothing was saved.') : null,
      h('div', { class: 'row row--wrap' }, h('button', { class: 'btn btn--primary', type: 'button', dataset: { testid: 'join-done' }, on: { click: () => ctx.navigate('landing') } }, 'Back to home'),
        h('button', { class: 'btn btn--subtle', type: 'button', on: { click: () => { code = ''; paintEnter(); } } }, 'Join another session'))));
    announce('The session has ended.');
  }

  /* ---------------------------------------------------------------- sending answers */
  function queueSend(index, q) {
    clearTimeout(sendTimer);
    if (!isAnswered(q, answer)) return;
    if (sentEl) sentEl.textContent = 'Sending';
    sendTimer = setTimeout(() => send(index, q), 300);
  }

  async function send(index, q) {
    if (!alive || sending) { if (alive) sendTimer = setTimeout(() => send(index, q), 300); return; }
    sending = true;
    const value = answer;
    const r = await sendLiveAnswer(user, { code, index, answer: value }, { gasUrl });
    sending = false;
    if (!alive) return;
    if (r.ok) {
      failures = 0;
      setOffline(false);
      if (sentEl) sentEl.textContent = answer === value ? 'Answer sent' : 'Sending';
      if (answer !== value) queueSend(index, q);
      return;
    }
    if (r.error === 'locked' || r.error === 'wrong_question') { if (sentEl) sentEl.textContent = liveErrorText(r.error); poll(); return; }
    if (r.error === 'not_joined') { await join(); return; }
    if (sentEl) sentEl.textContent = isNetworkFailure(r) ? 'Not sent yet. Trying again.' : liveErrorText(r.error);
    if (isNetworkFailure(r)) { setOffline(true, 'Connection lost. Your answer will be sent when it is back.'); sendTimer = setTimeout(() => send(index, q), 3000); }
  }

  if (code.length === CODE_LENGTH) join(); else paintEnter();
  return () => { alive = false; stop(); };
}
