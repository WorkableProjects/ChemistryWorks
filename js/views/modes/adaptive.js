// Adaptive practice view: ten questions from the weakest skills, a step harder after three right in a row, due reviews mixed in.
// Works on any test (picks from its tagged questions) and on a mixed practice set built from My skills (js/lib/mastery-api.js).
// One question at a time (the runner widget, so every answer goes through `attempt.set`), a feedback card, then a summary
// that shows how each skill moved.
import { h, mount, icon } from '../../ui.js';
import { emptyCard } from './play.js';
import { outcomeOf, isManual } from '../../lib/modes/common.js';
import { adaptive, selectNext, nextState, difficultyOf, drivingTag, SESSION_LENGTH, STEP_UP_AFTER, CORRECT_POINTS } from '../../lib/modes/adaptive.js';
import { studentSnapshot, refreshStudentMastery, recordPractice, originKey, adaptiveFocus, isAdaptiveCode, buildAdaptiveTest } from '../../lib/mastery-api.js';
import { LEVEL_LABELS, levelChange } from '../../lib/mastery.js';
import { studentTag, recalledTagIndex } from '../../lib/tag-stats.js';
import { levelChip } from '../skills.js';
import { ensureCss } from '../../lib/css-loader.js';

export function render(host, attempt, ctx) {
  ensureCss('skills');
  const test = attempt.test;
  const email = attempt.email;
  const synthetic = isAdaptiveCode(test.code);
  const focus = adaptiveFocus(test);
  const pool = attempt.questions.filter((q) => !isManual(q));
  const limit = Math.min(SESSION_LENGTH, pool.length);
  const startedAt = Date.now();
  let snap = studentSnapshot(email);
  const before = snap.mastery;
  let state = { streak: 0, tier: 0 };
  const asked = new Set();
  const events = [];
  const touched = new Set();
  let score = 0;
  let ended = false;
  let busy = false;
  let dead = false;

  const nameOf = (tag) => (snap.names[tag] && snap.names[tag].name) || studentTag(tag, recalledTagIndex(test.code)).name;
  const drawHud = () => ctx.hudSlot.replaceChildren(h('div', { class: 'mode-hud' },
    h('span', { class: 'mode-hud__item', dataset: { testid: 'mode-progress' } }, `${events.length} of ${limit} done`),
    h('span', { class: 'mode-hud__item mode-hud__fig', dataset: { testid: 'mode-score' } }, `Score ${score}`),
    h('span', { class: 'mode-hud__item', dataset: { testid: 'adaptive-level' } }, `Difficulty ${['easy', 'medium', 'hard'][state.tier]}`)));

  function intro() {
    const start = h('button', { class: 'btn btn--primary btn--lg', type: 'button', dataset: { testid: 'mode-start' }, on: { click: () => next() } }, 'Start');
    mount(host, h('section', { class: 'mode-card', dataset: { testid: 'mode-intro' } },
      h('h1', { class: 'mode-card__title', tabindex: '-1' }, adaptive.title),
      h('p', { class: 'mode-card__lead' }, focus ? `Practice on ${nameOf(focus)}` : 'Questions from the skills you still need'),
      h('p', { class: 'mode-card__note' }, `After ${STEP_UP_AFTER} right in a row the questions get harder. Skills you already know come back now and then.`),
      h('p', { class: 'mode-card__note' }, `${limit} ${limit === 1 ? 'question' : 'questions'}.${synthetic ? '' : ' Your answers are saved to this practice.'}`),
      h('div', { class: 'mode-actions' }, start)));
    drawHud();
    start.focus();
  }

  function next() {
    busy = false;
    if (ended || dead) return;
    if (asked.size >= limit) { finish(); return; }
    const pick = selectNext({
      pool, asked, mastery: snap.mastery, tier: state.tier, focus, position: asked.size,
      difficulty: (q) => difficultyOf(q, snap.history[originKey(test.code, q.id)]),
    });
    if (!pick) { finish(); return; }
    const q = attempt.question(pick.id);
    asked.add(q.id);
    const tag = drivingTag(q, snap.mastery).tag;
    let checkBtn = null;
    const widgetEl = ctx.widgetFor(q, { onChange: () => { if (checkBtn) checkBtn.disabled = !attempt.isAnswered(q.id); } });
    checkBtn = h('button', { class: 'btn btn--primary btn--lg', type: 'button', disabled: !attempt.isAnswered(q.id), dataset: { testid: 'mode-check' }, on: { click: () => resolve(q, pick.review) } }, 'Check answer');
    mount(host, h('section', { class: 'mode-card mode-q', dataset: { testid: 'mode-question', questionId: q.id } },
      h('p', { class: 'mode-q__num' }, `Question ${events.length + 1} of ${limit}`),
      tag || pick.review ? h('p', { class: 'adaptive-skill', dataset: { testid: 'adaptive-skill' } },
        tag ? h('span', { class: 'pill' }, nameOf(tag)) : null,
        pick.review ? h('span', { class: 'pill pill--primary', dataset: { testid: 'adaptive-review' } }, 'Review') : null) : null,
      widgetEl,
      h('div', { class: 'mode-actions' }, checkBtn)));
    drawHud();
  }

  function resolve(q, review) {
    if (busy || ended) return;
    busy = true;
    const outcome = outcomeOf(attempt, q);
    const correct = outcome === 'correct';
    const tags = Array.isArray(q.tags) ? q.tags : [];
    const origin = originKey(test.code, q.id);
    for (const t of tags) touched.add(t);
    // A mixed set is thrown away at the end, so its evidence is kept as events; a real test's answers are also read back from its attempt, so they share a key.
    if (tags.length) recordPractice(email, tags.map((tag) => ({ tag, correct: correct ? 1 : 0, q: origin, review, ...(synthetic ? {} : { key: `p:${origin}:${tag}` }) })));
    snap = studentSnapshot(email);
    const prevTier = state.tier;
    state = nextState(state, correct);
    const points = correct ? CORRECT_POINTS : 0;
    score += points;
    events.push({ id: q.id, outcome, points });
    drawHud();
    ctx.sound?.play?.(correct ? 'correct' : outcome === 'wrong' || outcome === 'blank' ? 'wrong' : 'tap');
    const lines = [];
    if (correct) lines.push(`+${points} points`);
    if (state.tier > prevTier) lines.push('Questions are getting harder');
    if (state.tier < prevTier) lines.push('Next one is a little easier');
    const over = events.length >= limit;
    mount(host, h('div', { class: 'mode-stack' }, ctx.feedback(q, outcome, { lines, nextLabel: over ? 'See results' : 'Next question', onNext: () => (over ? finish() : next()) })));
  }

  function skillRow(tag) {
    const a = before[tag]; const b = snap.mastery[tag];
    const ch = levelChange(a, b);
    const move = ch === 'up' ? 'Moved up' : ch === 'down' ? 'Moved down' : 'No change';
    return h('li', { class: 'adaptive-change', dataset: { testid: 'adaptive-change', tag, change: ch, level: b ? b.level : 'none' } },
      h('span', { class: 'adaptive-change__name' }, nameOf(tag)),
      h('span', { class: 'adaptive-change__levels' }, levelChip(a ? a.level : 'none', { size: 14 }), icon('right', { size: 14 }), levelChip(b ? b.level : 'none', { size: 14 })),
      h('span', { class: ['adaptive-change__move', `is-${ch}`] }, move),
      h('span', { class: 'sr-only' }, `${LEVEL_LABELS[a ? a.level : 'none']} to ${LEVEL_LABELS[b ? b.level : 'none']}`));
  }

  async function again() {
    const r = await buildAdaptiveTest(attempt.user, { tag: focus, config: ctx.config });
    if (r.test && !dead) ctx.navigate?.('game', { test: r.test, source: 'adaptive', gameId: 'adaptive', cleared: true });
    else if (!dead) mount(host, h('p', { class: 'mode-card__note' }, r.reason || 'Could not build a new set'));
  }

  function finish() {
    if (ended) return;
    ended = true;
    const correct = events.filter((e) => e.outcome === 'correct').length;
    const secs = Math.round((Date.now() - startedAt) / 1000);
    const tags = [...touched];
    ctx.hudSlot.replaceChildren();
    mount(host, h('section', { class: 'mode-card mode-end', dataset: { testid: 'adaptive-summary' } },
      h('h1', { class: 'mode-card__title', tabindex: '-1' }, 'Practice finished'),
      h('div', { class: 'mode-stats' },
        h('div', { class: 'mode-stat mode-stat--main' }, h('span', { class: 'mode-stat__v', dataset: { testid: 'adaptive-correct' } }, `${correct} of ${events.length}`), h('span', { class: 'mode-stat__l' }, 'correct')),
        h('div', { class: 'mode-stat' }, h('span', { class: 'mode-stat__v' }, String(score)), h('span', { class: 'mode-stat__l' }, 'points')),
        h('div', { class: 'mode-stat' }, h('span', { class: 'mode-stat__v' }, secs >= 60 ? `${Math.floor(secs / 60)} min ${secs % 60} s` : `${secs} s`), h('span', { class: 'mode-stat__l' }, 'time'))),
      tags.length
        ? h('section', { class: 'adaptive-changes', 'aria-label': 'Skill changes' }, h('h2', { class: 'adaptive-changes__title' }, 'Your skills'), h('ul', { class: 'adaptive-changes__list', dataset: { testid: 'adaptive-changes' } }, tags.map(skillRow)))
        : h('p', { class: 'mode-card__note' }, 'These questions have no skill tags, so no skills changed.'),
      h('div', { class: 'mode-actions' },
        synthetic ? h('button', { class: 'btn btn--primary btn--lg', type: 'button', dataset: { testid: 'adaptive-again' }, on: { click: again } }, 'Practise again') : null,
        ctx.navigate ? h('button', { class: 'btn btn--ghost btn--lg', type: 'button', dataset: { testid: 'adaptive-skills' }, on: { click: () => ctx.navigate('skills') } }, 'My skills') : null,
        synthetic && ctx.navigate ? h('button', { class: 'btn btn--ghost btn--lg', type: 'button', dataset: { testid: 'adaptive-home' }, on: { click: () => ctx.navigate('landing') } }, 'Home') : null)));
    host.querySelector('h1')?.focus();
    if (synthetic) attempt.finish(); else attempt.save(true);
  }

  if (!pool.length) {
    emptyCard(host, { title: 'Nothing to practise', text: 'This practice has no questions that mark automatically', label: 'Back', onClick: () => ctx.navigate?.('landing') });
  } else if (synthetic) intro();
  else {
    // A real test: read what this device knows first, so the questions fit the skills as they stand.
    mount(host, h('p', { class: 'mode-card__note' }, 'Finding your skills'));
    refreshStudentMastery(attempt.user, { config: ctx.config }).then((r) => { if (!dead) { snap = r.snapshot; Object.assign(before, r.snapshot.mastery); intro(); } }).catch(() => { if (!dead) intro(); });
  }

  return () => { dead = true; ended = true; ctx.hudSlot.replaceChildren(); if (synthetic) attempt.finish(); };
}
