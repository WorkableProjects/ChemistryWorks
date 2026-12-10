// Comfort options on the test page (#94): the Comfort panel (focus mode, reading options, speech speed), the line reader,
// breaks that stop the clock, and the per-question clock. The pure rules are in comfort-model.js.
//
// createComfort(rt) -> { setAccommodation(acc), toggleFocus(), applyAll(), destroy() }
// It needs rt.runnerEl (mounted), rt.comfortSlot (header slot), rt.state, rt.tools, rt.cards, rt.setMode, rt.announcer.

import { h, icon, toast } from '../../ui.js';
import { getAppearance, setAppearance, getComfortPrefs, setComfortPrefs} from '../../lib/theme.js';
import { savePrefs } from '../../lib/profile.js';
import { getMyComfortAccommodation } from '../../lib/comfort-api.js';
import {
  comfortToolsFor, effectiveComfort, normalizeComfort, comfortVars, FORMULA_SCALES, breakLimits, canStartBreak, breaksLeft, startBreak, endBreak,
  breakElapsedSec, breakRemainingSec, normalizeBreaks, createQuestionClock,
} from './comfort-model.js';

const FORMULA_LABELS = { 1: 'Normal', 1.25: 'Large', 1.5: 'Larger', 2: 'Largest' };
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** Time on each question: starts with the card on screen, stops while the tab is hidden or a break is on. */
export function installQuestionClock(rt) {
  const { state, ordered } = rt;
  const clock = createQuestionClock(state.qtimes);
  const paused = () => document.visibilityState === 'hidden' || !!normalizeBreaks(state.breaks).pausedAt;
  rt.qclock = clock;
  rt.flushTimes = () => { Object.assign(state.qtimes, clock.snapshot()); };
  rt.trackQuestion = (i) => { rt.flushTimes(); clock.start(ordered[i]?.id); if (paused()) clock.pause(); };
  const onVis = () => { if (document.visibilityState === 'hidden') { clock.pause(); rt.flushTimes(); } else if (!paused()) clock.resume(); };
  document.addEventListener('visibilitychange', onVis);
  const basePersist = rt.persist;
  rt.persist = (debounce) => { rt.flushTimes(); basePersist(debounce); };
  return () => { document.removeEventListener('visibilitychange', onVis); clock.stop(); rt.flushTimes(); };
}

export function createComfort(rt) {
  const { state, user, preview } = rt;
  const test = rt.test;
  const gasUrl = rt.ctx?.config?.GAS_WEB_APP_URL;
  let acc = { ...(test.instance?.comfortAcc || {}), ...(user?.accommodations?.comfort || {}) };
  let prefs = normalizeComfort(getComfortPrefs());
  let tools = comfortToolsFor(test, acc);
  let eff = effectiveComfort(prefs, tools);
  let limits = breakLimits(acc);
  let calmFrom = null; // layout to go back to when focus mode ends
  let panel = null;
  let breakEl = null; let breakTimer = null;
  let ruler = null;
  let saveT = null;
  const stops = [];

  const root = rt.runnerEl;

  // ---- header buttons
  const comfortBtn = h('button', {
    type: 'button', class: 'btn btn--ghost btn--sm runner-hbtn', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', dataset: { testid: 'comfort-btn' },
    on: { click: () => (panel ? closePanel() : openPanel()) },
  }, icon('type', { size: 16 }));
  // Icon-only: the header is full (the clock is centred), so the name is in the label and tooltip.
  comfortBtn.setAttribute('aria-label', 'Comfort options');
  comfortBtn.title = 'Comfort options: focus mode, reading options';
  const breakBtn = h('button', { type: 'button', class: 'btn btn--ghost btn--sm runner-hbtn', dataset: { testid: 'break-btn' }, on: { click: () => beginBreak() } },
    icon('hourglass', { size: 16 }));
  rt.comfortSlot.append(comfortBtn, breakBtn);

  // ---- calm (focus) mode
  const exitCalm = h('button', { type: 'button', class: 'btn btn--subtle btn--sm cw-calm-exit', hidden: true, dataset: { testid: 'focus-exit' }, on: { click: () => setPref({ focusMode: false }, true) } },
    icon('eye', { size: 16 }), 'Exit focus mode');
  root.append(exitCalm);

  function say(msg) { if (rt.announcer) rt.announcer.textContent = rt.announcer.textContent === msg ? `${msg} ` : msg; }

  // ---- applying settings
  function applyAll() {
    tools = comfortToolsFor(test, acc);
    limits = breakLimits(acc);
    eff = effectiveComfort(prefs, tools);
    // Share the tool flags the cards and chrome read.
    Object.assign(rt.tools, { highlighter: tools.highlighter, eliminator: tools.eliminator, readAloud: tools.tts, explorer: tools.explorer, focus: tools.focus, reading: tools.reading, breaks: tools.breaks });
    rt.speechRate = eff.speechRate;
    for (const [k, v] of Object.entries(comfortVars(eff))) { if (v) root.style.setProperty(k, v); else root.style.removeProperty(k); }
    root.classList.toggle('runner--contrast', eff.paperContrast);
    const wasCalm = root.classList.contains('runner--calm');
    root.classList.toggle('runner--calm', eff.focusMode);
    exitCalm.hidden = !eff.focusMode;
    if (eff.focusMode && !wasCalm) { calmFrom = state.mode; if (state.mode !== 'focus') rt.setMode('focus'); }
    if (!eff.focusMode && wasCalm && calmFrom && calmFrom !== state.mode && rt.test.allowModeToggle !== false) rt.setMode(calmFrom);
    if (!eff.focusMode) calmFrom = null;
    comfortBtn.hidden = !(tools.reading || tools.focus || tools.tts);
    breakBtn.hidden = !tools.breaks;
    drawBreakBtn();
    applyRuler();
    rt.cards.forEach((c) => c.refresh());
    if (panel) drawPanel();
  }

  function setPref(part, announce = false) {
    const before = eff.focusMode;
    prefs = normalizeComfort({ ...prefs, ...part });
    setComfortPrefs(prefs);
    applyAll();
    if (announce && before !== eff.focusMode) say(eff.focusMode ? 'Focus mode on. Only the question and Back and Next are shown.' : 'Focus mode off');
    if (!preview && user) {
      clearTimeout(saveT);
      saveT = setTimeout(() => { savePrefs(user, { ...prefs, dyslexia: getAppearance().dyslexia }, { gasUrl }); }, 700);
    }
  }

  function toggleFocus() {
    if (!tools.focus) return false;
    setPref({ focusMode: !prefs.focusMode }, true);
    return true;
  }

  // ---- panel
  function openPanel() {
    if (panel) return;
    panel = h('div', { class: 'cw-panel', role: 'dialog', 'aria-label': 'Comfort options', dataset: { testid: 'comfort-panel' }, tabindex: '-1',
      on: { keydown: (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePanel(true); } } } });
    root.append(panel);
    comfortBtn.setAttribute('aria-expanded', 'true');
    drawPanel();
    panel.querySelector('input, select, button')?.focus();
  }
  function closePanel(refocus = false) {
    if (!panel) return;
    panel.remove(); panel = null;
    comfortBtn.setAttribute('aria-expanded', 'false');
    if (refocus) comfortBtn.focus();
  }
  function drawPanel() {
    const active = document.activeElement && panel.contains(document.activeElement) ? document.activeElement.dataset?.testid : null;
    const row = (label, control, hint) => h('div', { class: 'cw-row' }, h('label', { class: 'cw-row__label' }, label, control), hint ? h('p', { class: 'cw-row__hint' }, hint) : null);
    const check = (id, label, checked, onChange, hint) => h('div', { class: 'cw-row' },
      h('label', { class: 'cw-check' }, h('input', { type: 'checkbox', checked, dataset: { testid: id }, on: { change: (e) => onChange(e.target.checked) } }), h('span', {}, label)),
      hint ? h('p', { class: 'cw-row__hint' }, hint) : null);
    const range = (id, label, value, min, max, step, onInput, fmt) => {
      const out = h('output', { class: 'cw-range__out' }, fmt(value));
      const input = h('input', { type: 'range', min, max, step, value, dataset: { testid: id }, 'aria-valuetext': fmt(value),
        on: { input: (e) => { const v = Number(e.target.value); out.textContent = fmt(v); e.target.setAttribute('aria-valuetext', fmt(v)); onInput(v); } } });
      return h('div', { class: 'cw-row' }, h('label', { class: 'cw-row__label' }, label, h('span', { class: 'cw-range' }, input, out)));
    };
    const kids = [h('div', { class: 'cw-panel__head' }, h('h2', { class: 'cw-panel__title' }, 'Comfort options'),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close comfort options', dataset: { testid: 'comfort-close' }, on: { click: () => closePanel(true) } }, icon('x', { size: 16 })))];
    if (tools.focus) kids.push(check('comfort-focus', 'Focus mode', prefs.focusMode, (v) => setPref({ focusMode: v }, true), 'Shows only the question and Back and Next. Press Shift and F to switch it on or off.'));
    if (tools.reading) {
      kids.push(check('comfort-dyslexia', 'Dyslexia-friendly font', getAppearance().dyslexia, (v) => { setAppearance({ dyslexia: v }); setPref({}); },
        'Uses Comic Sans or Verdana with wider spacing, if your device has them. OpenDyslexic is not included.'));
      kids.push(range('comfort-letter', 'Letter spacing', prefs.letterSpacing, 0, 5, 1, (v) => setPref({ letterSpacing: v }), (v) => (v ? `+${v}` : 'Normal')));
      kids.push(range('comfort-line', 'Line spacing', prefs.lineSpacing, 0, 5, 1, (v) => setPref({ lineSpacing: v }), (v) => (v ? `+${v}` : 'Normal')));
      kids.push(row('Formula size', h('select', { class: 'select', dataset: { testid: 'comfort-formula' }, on: { change: (e) => setPref({ formulaScale: Number(e.target.value) }) } },
        FORMULA_SCALES.map((s) => h('option', { value: String(s), selected: s === prefs.formulaScale }, FORMULA_LABELS[s])))));
      kids.push(check('comfort-ruler', 'Line reader', prefs.lineReader, (v) => setPref({ lineReader: v }), 'A bar that follows your pointer. Use the Up and Down arrow keys on the bar to move it.'));
      kids.push(check('comfort-paper', 'High-contrast paper', prefs.paperContrast, (v) => setPref({ paperContrast: v }), 'Plain background with strong text colour.'));
    }
    if (tools.tts) kids.push(range('comfort-rate', 'Speech speed', prefs.speechRate, 0.6, 1.5, 0.1, (v) => setPref({ speechRate: v }), (v) => `${v.toFixed(1)}x`));
    kids.push(h('button', { type: 'button', class: 'btn btn--ghost btn--sm', dataset: { testid: 'comfort-reset' }, on: { click: () => { setAppearance({ dyslexia: false }); setPref(normalizeComfort({})); } } }, 'Reset to defaults'));
    panel.replaceChildren(...kids);
    if (active) panel.querySelector(`[data-testid="${active}"]`)?.focus();
  }

  // ---- line reader
  function applyRuler() {
    if (!eff.lineReader) { ruler?.destroy(); ruler = null; return; }
    if (!ruler) ruler = buildRuler(root);
  }

  // ---- breaks
  function drawBreakBtn() {
    if (!tools.breaks) return;
    const left = breaksLeft(state.breaks, limits);
    breakBtn.title = left ? `Take a break (${left} left)` : 'No breaks left';
    breakBtn.classList.toggle('is-spent', !left);
    breakBtn.disabled = !canStartBreak(state.breaks, limits);
    breakBtn.setAttribute('aria-label', left ? `Take a break. ${left} ${left === 1 ? 'break' : 'breaks'} left. The clock stops.` : 'No breaks left');
  }
  function beginBreak() {
    if (!tools.breaks || !canStartBreak(state.breaks, limits) || state.done || state.submitting) return;
    state.breaks = startBreak(state.breaks, Date.now());
    rt.qclock?.pause();
    rt.persist();
    rt.tick?.(true);
    drawBreakBtn();
    showBreak();
  }
  function showBreak() {
    if (breakEl) return;
    closePanel();
    const left = h('p', { class: 'cw-break__time', role: 'timer', dataset: { testid: 'break-time' } });
    const used = h('p', { class: 'cw-break__note' });
    breakEl = h('div', { class: 'cw-break', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'cw-break-title', dataset: { testid: 'break-overlay' } },
      h('div', { class: 'cw-break__card' },
        h('h2', { id: 'cw-break-title', class: 'cw-break__title' }, 'Break'),
        h('p', {}, 'The clock is stopped and the question is hidden. Your answers are saved.'),
        left, used,
        h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'break-resume' }, on: { click: () => endBreakNow() } }, 'Resume test')));
    document.body.append(breakEl);
    root.inert = true;
    const tick = () => {
      const rem = breakRemainingSec(state.breaks, limits, Date.now());
      left.textContent = `${mmss(rem)} left in this break`;
      used.textContent = `Break ${normalizeBreaks(state.breaks).count} of ${limits.limit}. Each break can last up to ${limits.minutes} ${limits.minutes === 1 ? 'minute' : 'minutes'}.`;
      if (rem <= 0) endBreakNow(true);
    };
    tick();
    breakTimer = setInterval(tick, 1000);
    breakEl.querySelector('button').focus();
  }
  function endBreakNow(auto = false) {
    if (!breakEl) return;
    const r = endBreak(state.breaks, state.startedAt, limits, Date.now());
    state.breaks = r.breaks; state.startedAt = r.startedAt;
    clearInterval(breakTimer); breakTimer = null;
    breakEl.remove(); breakEl = null;
    root.inert = false;
    rt.qclock?.resume();
    rt.persist();
    rt.tick?.(true);
    drawBreakBtn();
    say('Break over. The clock is running again.');
    if (auto) toast('Break over. The clock is running again.', { type: 'info' });
    breakBtn.focus();
  }

  // ---- the student's accommodation from the backend
  async function loadAccommodation() {
    if (preview || !gasUrl || user?.provider === 'demo') return;
    const r = await getMyComfortAccommodation(test.code, { gasUrl });
    if (r.ok && Object.keys(r.data.comfort).length) setAccommodation(r.data.comfort);
  }
  function setAccommodation(next) { acc = { ...acc, ...(next || {}) }; applyAll(); }

  applyAll();
  if (normalizeBreaks(state.breaks).pausedAt) { if (tools.breaks) showBreak(); else { state.breaks = { ...normalizeBreaks(state.breaks), pausedAt: 0 }; } }
  loadAccommodation().then(() => { if (normalizeBreaks(state.breaks).pausedAt && tools.breaks) showBreak(); });

  return {
    setAccommodation, toggleFocus, applyAll,
    get tools() { return tools; },
    destroy() {
      clearTimeout(saveT); clearInterval(breakTimer);
      breakEl?.remove(); breakEl = null; root.inert = false;
      ruler?.destroy(); panel?.remove(); exitCalm.remove();
      stops.forEach((s) => s());
    },
  };
}

/** The line reader: two shades with a clear window between them, and a slider handle (Up and Down move it). */
function buildRuler(host) {
  const WINDOW = 64;
  let y = Math.round(window.innerHeight * 0.4);
  const top = h('div', { class: 'cw-ruler__shade cw-ruler__shade--top', 'aria-hidden': 'true' });
  const bottom = h('div', { class: 'cw-ruler__shade cw-ruler__shade--bottom', 'aria-hidden': 'true' });
  const handle = h('div', { class: 'cw-ruler__handle', role: 'slider', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': 'Line reader position',
    'aria-valuemin': '0', 'aria-valuemax': '100', dataset: { testid: 'line-reader' } });
  const wrap = h('div', { class: 'cw-ruler' }, top, bottom, handle);
  host.append(wrap);
  const maxY = () => Math.max(WINDOW, window.innerHeight - WINDOW);
  const draw = () => {
    y = Math.min(maxY(), Math.max(0, y));
    top.style.height = `${Math.max(0, y - WINDOW / 2)}px`;
    bottom.style.top = `${y + WINDOW / 2}px`;
    handle.style.top = `${y - WINDOW / 2}px`;
    handle.style.height = `${WINDOW}px`;
    const pct = Math.round((y / maxY()) * 100);
    handle.setAttribute('aria-valuenow', String(pct));
    handle.setAttribute('aria-valuetext', `${pct} percent down the page`);
  };
  const onMove = (e) => { if (e.pointerType === 'mouse' || e.pointerType === 'pen') { y = e.clientY; draw(); } };
  const onKey = (e) => {
    const step = e.shiftKey ? 80 : 16;
    if (e.key === 'ArrowDown') y += step; else if (e.key === 'ArrowUp') y -= step; else if (e.key === 'Home') y = 0; else if (e.key === 'End') y = maxY(); else return;
    e.preventDefault(); e.stopPropagation(); draw();
  };
  let dragging = false;
  handle.addEventListener('pointerdown', (e) => { dragging = true; handle.setPointerCapture?.(e.pointerId); });
  handle.addEventListener('pointermove', (e) => { if (dragging) { y = e.clientY; draw(); } });
  handle.addEventListener('pointerup', () => { dragging = false; });
  handle.addEventListener('keydown', onKey);
  document.addEventListener('pointermove', onMove);
  window.addEventListener('resize', draw);
  draw();
  return { destroy() { document.removeEventListener('pointermove', onMove); window.removeEventListener('resize', draw); wrap.remove(); } };
}
