// My skills (?view=skills): the student's mastery of each skill (a question tag), what to work on next, a Practise button
// that starts adaptive practice on that skill, and a Book tutoring link for skills that stay Developing.
// Every level is text plus an icon plus a border/pattern shape (css/skills.css), and every score also prints its percentage:
// colour is never the only signal (#110 8.6). Reads what this device holds (js/lib/mastery-api.js). Contract testids: skills, skills-empty, skills-next, skill-<tag>,
// skill-practise-<tag>, skills-practise-all, skill-tutoring-<tag>, skills-streak.

import { h, mount, icon, toast } from '../ui.js';
import { getUser } from '../lib/auth.js';
import { LEVELS, LEVEL_LABELS, isDue, DAY_MS } from '../lib/mastery.js';
import { refreshStudentMastery, studentSnapshot, buildAdaptiveTest, skillName, purgeAdaptiveRecords } from '../lib/mastery-api.js';

/** Stylesheets this view needs; app.js loads them before the first render (js/lib/css-loader.js). */
export const styles = ['home', 'skills'];

const LEVEL_ICON = { none: 'minus', developing: 'chart', proficient: 'check', mastered: 'award' };

/** A level as text plus an icon, never colour alone. */
export function levelChip(level, { size = 16 } = {}) {
  const l = LEVELS.includes(level) ? level : 'none';
  return h('span', { class: ['level-chip', `level-chip--${l}`], dataset: { level: l } }, icon(LEVEL_ICON[l], { size }), h('span', {}, LEVEL_LABELS[l]));
}

const ago = (ms, now) => {
  const d = Math.floor((now - ms) / DAY_MS);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
};
const inDays = (ms, now) => {
  const d = Math.ceil((ms - now) / DAY_MS);
  return d <= 0 ? 'due now' : d === 1 ? 'due tomorrow' : `due in ${d} days`;
};

export function render(root, ctx, params = {}) {
  const user = getUser();
  if (!user) { ctx.navigate('landing'); return undefined; }
  let alive = true;
  let busy = false;
  const live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const body = h('div', { class: 'skills-body' }, h('p', { class: 'skills-note', 'aria-busy': 'true' }, 'Reading your work'));
  const main = h('main', { class: 'home skills', dataset: { testid: 'skills' } },
    h('div', { class: 'home-topbar' },
      h('button', { type: 'button', class: 'btn btn--subtle btn--sm', dataset: { testid: 'skills-back' }, on: { click: () => ctx.navigate('landing') } }, icon('left', { size: 16 }), 'Home')),
    h('header', { class: 'skills-head' },
      h('h1', { class: 'skills-title' }, 'My skills'),
      h('p', { class: 'skills-lead' }, 'Each skill is a topic from your tests. It moves up as you answer questions right, and recent work counts the most.')),
    practiceBanner(), body, live);
  mount(root, main);
  purgeAdaptiveRecords(user.email);

  /** A tutor's quick practice link (?view=skills&practice=<topic>): offer practice on that topic (the student taps Start). */
  function practiceBanner() {
    const topic = String(params.practice || '').trim().slice(0, 80);
    if (!topic) return null;
    const snap = studentSnapshot(user.email);
    const tag = Object.keys(snap.mastery).find((t) => skillName(t, snap.names).toLowerCase() === topic.toLowerCase() || t === topic) || '';
    const start = h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'skills-quick-practice' }, on: { click: () => practise(tag, start) } }, icon('sparkle', { size: 16 }), 'Start practice');
    return h('section', { class: 'home-section', 'aria-label': 'Practice from your tutor', dataset: { testid: 'skills-quick' } },
      h('h2', { class: 'home-section__title' }, `Practice: ${topic}`),
      h('p', { class: 'skills-note' }, tag ? 'A short set of questions on this topic.' : 'You have no skill with this name yet, so this practises your weakest skills.'), start);
  }

  async function practise(tag, btn) {
    if (busy) return;
    busy = true;
    btn?.setAttribute('aria-busy', 'true');
    if (btn) btn.disabled = true;
    live.textContent = 'Building your practice set';
    const r = await buildAdaptiveTest(user, { tag, config: ctx.config });
    busy = false;
    if (!alive) return;
    if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
    if (!r.test) { live.textContent = r.reason; toast(r.reason, { type: 'warning' }); return; }
    ctx.navigate('game', { test: r.test, source: 'adaptive', gameId: 'adaptive', cleared: true });
  }

  const practiseBtn = (tag, label, testid, cls = 'btn btn--primary btn--sm') => {
    const b = h('button', { type: 'button', class: cls, dataset: { testid }, on: { click: () => practise(tag, b) } }, icon('sparkle', { size: 16 }), label);
    return b;
  };

  function paint(snap, now = Date.now()) {
    const entries = Object.entries(snap.mastery).map(([tag, e]) => ({ tag, ...e, name: skillName(tag, snap.names) })).sort((a, b) => a.name.localeCompare(b.name));
    if (!entries.length) {
      mount(body, h('section', { class: 'skills-empty', dataset: { testid: 'skills-empty' } },
        h('h2', { class: 'skills-h' }, 'No skills yet'),
        h('p', {}, 'Skills show up after you finish a test with tagged questions, or answer some in a practice mode.'),
        h('button', { type: 'button', class: 'btn btn--primary', on: { click: () => ctx.navigate('landing') } }, 'Back to home')));
      return;
    }
    const counts = Object.fromEntries(LEVELS.map((l) => [l, entries.filter((e) => e.level === l).length]));
    const stuck = new Set(snap.stuck);
    const next = snap.next.map((e) => ({ ...e, name: skillName(e.tag, snap.names) }));

    const summary = h('ul', { class: 'skills-counts', 'aria-label': 'Skills by level' },
      LEVELS.filter((l) => l !== 'none').map((l) => h('li', { class: 'skills-count', dataset: { testid: `skills-count-${l}` } }, levelChip(l), h('span', { class: 'skills-count__n' }, String(counts[l])))));

    const nextList = next.length
      ? h('ol', { class: 'skills-list', dataset: { testid: 'skills-next' } }, next.map((e) => h('li', { class: 'skill-row', dataset: { testid: `skills-next-${e.tag}`, tag: e.tag } },
        h('div', { class: 'skill-row__main' },
          h('span', { class: 'skill-row__name' }, e.name),
          h('span', { class: 'skill-row__meta' }, e.level === 'developing' ? 'Needs more practice' : `Review ${inDays(e.due, now)}`)),
        h('span', { class: 'skill-row__pct', dataset: { testid: `skills-next-pct-${e.tag}` } }, `${Math.round(e.score * 100)}%`),
        levelChip(e.level),
        practiseBtn(e.tag, 'Practise', `skill-practise-${e.tag}`))))
      : h('p', { class: 'skills-note', dataset: { testid: 'skills-next' } }, 'Nothing is due. Come back after a few days to review.');

    const card = (e) => {
      const pct = Math.round(e.score * 100);
      return h('li', { class: 'skill-card', dataset: { testid: `skill-${e.tag}`, tag: e.tag, level: e.level } },
        h('div', { class: 'skill-card__top' }, h('span', { class: 'skill-card__name' }, e.name), h('span', { class: 'skill-card__level' }, h('span', { class: 'skill-card__pct' }, `${pct}%`), levelChip(e.level))),
        h('span', { class: 'skill-meter', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct, 'aria-label': `${e.name} score` },
          h('span', { class: 'skill-meter__fill', style: { width: `${pct}%` } })),
        h('p', { class: 'skill-card__meta' }, `${pct}% from ${e.n} ${e.n === 1 ? 'question' : 'questions'}, last ${ago(e.last, now)}`,
          e.level !== 'developing' && isDue(e, now) ? ' · Due for review' : ''),
        h('div', { class: 'skill-card__actions' },
          practiseBtn(e.tag, 'Practise', `skill-practise-all-${e.tag}`, 'btn btn--ghost btn--sm'),
          stuck.has(e.tag) ? h('a', { href: '?view=scheduler', class: 'btn btn--subtle btn--sm', dataset: { testid: `skill-tutoring-${e.tag}` },
            on: { click: (ev) => { ev.preventDefault(); ctx.navigate('scheduler'); } } }, icon('calendar', { size: 16 }), 'Book tutoring') : null));
    };

    const all = h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'skills-practise-all' }, on: { click: () => practise('', all) } }, icon('sparkle', { size: 16 }), 'Practise my weakest skills');
    mount(body,
      h('div', { class: 'skills-bar' }, summary, snap.streak > 0 ? h('span', { class: 'pill', dataset: { testid: 'skills-streak' } }, `${snap.streak}-day practice streak`) : null, all),
      h('section', { class: 'home-section', 'aria-label': 'Work on next' }, h('h2', { class: 'home-section__title' }, 'Work on next'), nextList),
      h('section', { class: 'home-section', 'aria-label': 'All skills' }, h('h2', { class: 'home-section__title' }, 'All skills'),
        h('ul', { class: 'skills-grid', dataset: { testid: 'skills-all' } }, entries.map(card))));
  }

  const first = studentSnapshot(user.email);
  if (Object.keys(first.mastery).length) paint(first);
  refreshStudentMastery(user, { config: ctx.config }).then((r) => { if (alive) paint(r.snapshot); }).catch(() => { if (alive) paint(first); });
  return () => { alive = false; };
}
