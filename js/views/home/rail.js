// Student home, right-hand column: Grade and extra credit (with the extra-credit button, #122), the practice suggestion (#110 8.3),
// topic insights (#110 8.4) and badges. The rules are in js/lib/today.js; this file draws them. Tokens only (css/home.css).
// Contract testids: home-grade, home-ec-link, practice-suggestion, practice-suggestion-start, topic-insights, badges.

import { h, icon, skeleton, toast } from '../../ui.js';
import { practiceSuggestion, topicsFromEvents, insightsFrom, insightItemsFromEvents, NOT_ENOUGH, INSIGHT_THRESHOLD } from '../../lib/today.js';
import { buildAdaptiveTest, skillName } from '../../lib/mastery-api.js';
import { badgeShelf } from './parts.js';
import { BADGES } from '../../lib/xp.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const staleChip = () => h('span', { class: 'chip chip--stale', dataset: { testid: 'grade-stale' } }, icon('clock', { size: 12 }), 'May be out of date');

/* ------------------------------------------------------------------ grade and extra credit */

function classBlock(c) {
  const ec = c.ec || {};
  let ecLine = null;
  if (ec.enabled && ec.excluded) ecLine = h('p', { class: 'grade__ec' }, 'Extra credit does not apply to you in this class.');
  else if (ec.enabled) {
    ecLine = ec.value == null
      ? h('p', { class: 'grade__ec', dataset: { testid: 'home-ec-value' } }, 'Extra credit: not available yet')
      : h('p', { class: 'grade__ec', dataset: { testid: 'home-ec-value' } }, 'Extra credit ', h('strong', { class: 'grade__ecnum' }, `+${ec.display}`),
        ec.missingCount ? h('span', { class: 'grade__ecnote' }, ` · ${plural(ec.missingCount, 'assignment', 'assignments')} not turned in`) : null);
  }
  return h('li', { class: 'grade', dataset: { testid: `home-grade-${c.id}` } },
    h('span', { class: 'grade__class' }, c.name),
    c.empty
      ? h('span', { class: 'grade__none' }, 'No grades yet')
      : h('span', { class: 'grade__main' }, h('strong', { class: 'grade__pct' }, c.display), c.letter ? h('span', { class: 'grade__letter' }, c.letter) : null),
    ecLine);
}

/**
 * Grade and extra credit card. `state` { source: 'loading' | 'ready' | 'unavailable' | 'offline' | 'error', summary, stale, hasClasses, onRetry }.
 * The extra-credit button is always there: the ChemSIS page it opens loads its own data.
 */
export function gradeCard(ctx, state = {}) {
  const { source = 'loading', summary = null } = state;
  const classes = summary ? summary.classes : [];
  let content;
  if (classes.length) content = h('ul', { class: 'grades' }, classes.map(classBlock));
  else if (source === 'loading') content = h('div', { class: 'grade__loading', 'aria-busy': 'true' }, skeleton(1));
  else if (source === 'unavailable') content = h('p', { class: 'grade__msg' }, state.hasClasses ? 'Sign in with your school account to see your grade here.' : 'Your grade shows here once you are in a class.');
  else if (summary) content = h('p', { class: 'grade__msg' }, 'No grades yet.');
  else content = h('p', { class: 'grade__msg', role: 'status' }, source === 'offline' ? 'You are offline, so your grade is not loaded.' : 'Your grade could not be loaded.',
    state.onRetry ? h('button', { type: 'button', class: 'btn btn--subtle btn--sm', dataset: { testid: 'grade-retry' }, on: { click: state.onRetry } }, 'Retry') : null);
  const ec = h('a', { href: '?view=sis&tab=profile#extra-credit', class: 'btn btn--primary home-ec', dataset: { testid: 'home-ec-link' },
    on: { click: (e) => { if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); ctx.navigate('sisstudent', { tab: 'profile', focus: 'ec' }); } } }, // the ChemSIS profile scrolls to its extra-credit block
  icon('award', { size: 16 }), 'See my extra credit');
  return h('section', { class: 'home-card home-gradecard', 'aria-labelledby': 'home-grade-title', dataset: { testid: 'home-grade' } },
    h('div', { class: 'home-card__head' }, h('h2', { class: 'home-section__title', id: 'home-grade-title' }, 'Grade and extra credit'), state.stale && classes.length ? staleChip() : null),
    content, ec);
}

/* ------------------------------------------------------------------ practice */

/** The suggestion block, or null when no topic has 3 graded attempts yet. */
export function suggestionBlock(ctx, user, snap) {
  const topics = topicsFromEvents(snap.events, (tag) => skillName(tag, snap.names));
  const pick = practiceSuggestion(topics);
  if (!pick) return null;
  let busy = false;
  const btn = h('button', { type: 'button', class: 'btn btn--primary btn--sm', dataset: { testid: 'practice-suggestion-start' }, 'aria-label': `Practise ${pick.name}`,
    on: { click: async () => {
      if (busy) return;
      busy = true; btn.disabled = true; btn.setAttribute('aria-busy', 'true');
      const r = await buildAdaptiveTest(user, { tag: pick.id, config: ctx.config }).catch(() => ({ test: null, reason: 'Could not build a practice set. Try again.' }));
      busy = false; btn.disabled = false; btn.removeAttribute('aria-busy');
      if (!r.test) { toast(r.reason || 'Could not build a practice set. Try again.', { type: 'warning' }); return; }
      ctx.navigate('game', { test: r.test, source: 'adaptive', gameId: 'adaptive', cleared: true });
    } } }, icon('sparkle', { size: 16 }), 'Practise');
  return h('div', { class: 'pick', dataset: { testid: 'practice-suggestion' } },
    h('h3', { class: 'home-sub' }, 'Try next'),
    h('p', { class: 'pick__name' }, pick.name),
    h('p', { class: 'pick__why', dataset: { testid: 'practice-reason' } }, pick.reason), btn);
}

/* ------------------------------------------------------------------ topic insights */

const TREND = { up: ['up', 'Improving'], down: ['down', 'Slipping'], steady: ['minus', 'Steady'] };

/** Topic insights block, or null when there is no graded work at all. */
export function insightsBlock(ctx, snap, { limit = 6 } = {}) {
  const res = insightsFrom(insightItemsFromEvents(snap.events, (tag) => skillName(tag, snap.names)));
  if (!res.topics.length) return null;
  const eligible = res.topics.filter((t) => t.enough).length;
  const summary = eligible
    ? `${res.belowCount} of ${plural(eligible, 'topic', 'topics')} below ${INSIGHT_THRESHOLD}%`
    : 'Not enough work in any topic yet to compare them.';
  const row = (t) => {
    const status = !t.enough ? h('span', { class: 'topic__status topic__status--muted' }, NOT_ENOUGH)
      : h('span', { class: ['topic__status', t.below ? 'topic__status--below' : 'topic__status--ok'] }, icon(t.below ? 'alert' : 'check', { size: 14 }), t.below ? `Below ${INSIGHT_THRESHOLD}%` : `${INSIGHT_THRESHOLD}% or more`);
    const trend = t.trend ? h('span', { class: 'topic__trend' }, icon(TREND[t.trend][0], { size: 14 }), TREND[t.trend][1]) : null;
    return h('li', { class: 'topic', dataset: { testid: `topic-${t.topic}` } },
      h('span', { class: 'topic__name' }, t.topic),
      t.enough ? h('span', { class: 'topic__pct' }, `${t.shown}%`) : null, status, trend);
  };
  const shown = res.topics.slice(0, limit);
  const lead = res.mostImproved ? `Most improved: ${res.mostImproved}`
    : res.tied.length ? `Improving about equally: ${res.tied.join(', ')}` : '';
  return h('div', { class: 'insights', dataset: { testid: 'topic-insights' } },
    h('h3', { class: 'home-sub' }, 'Topics'),
    h('p', { class: 'insights__sum', dataset: { testid: 'topic-insights-summary' } }, summary),
    lead ? h('p', { class: 'insights__lead' }, lead) : null,
    h('ul', { class: 'topics' }, shown.map(row)),
    res.topics.length > shown.length ? h('a', { href: '?view=skills', class: 'home-more', on: { click: (e) => { e.preventDefault(); ctx.navigate('skills'); } } }, `All ${res.topics.length} topics in My skills`) : null);
}

/* ------------------------------------------------------------------ badges */

/**
 * Badges, collapsed to the earned ones (or the next three to earn when there are none yet) with "See all N badges" to open the whole shelf.
 */
export function badgesBlock(earned) {
  const have = new Set((earned || []).map((b) => b.id));
  const total = BADGES.length;
  const toggle = h('button', { type: 'button', class: 'btn btn--subtle btn--sm', 'aria-expanded': 'false', dataset: { testid: 'badges-toggle' } }, `See all ${total} badges`);
  const slot = h('div', { class: 'badges__slot' });
  let open = false;
  const paint = () => {
    slot.replaceChildren(open ? badgeShelf(earned) : badgeShelf(earned, { only: have.size ? (b) => have.has(b.id) : (_b, i) => i < 3 }));
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Show fewer' : `See all ${total} badges`;
  };
  toggle.addEventListener('click', () => { open = !open; paint(); });
  paint();
  return h('div', { class: 'badges' },
    h('h3', { class: 'home-sub' }, have.size ? `Badges (${have.size} of ${total})` : 'Badges to earn'), slot, toggle);
}
