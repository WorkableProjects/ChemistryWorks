// Student home. Paints from local data at once, then updates when the server answers.
// Order: top bar -> header band (avatar, greeting, level ring, code field) -> compact app row -> two columns from 960 px:
//   main: Today strip + Up next + calendar -> In progress -> Results (or Welcome steps for a new student)
//   rail: Grade and extra credit (with the extra-credit button) -> Practice (suggestion, mistakes, bests, topic insights, badges).
// On a phone the blocks stack in this order: Today, Grade and extra credit, In progress, Results, Practice.
// Contract testids: home, home-header, home-code-input, home-code-submit, up-next, today-strip, continue-btn, in-progress, in-progress-<CODE>,
// remove-attempt-<CODE>, results-list, practice-shelf, sync-chip, home-grade, home-ec-link.

import { h, mount, icon, emptyState, stagger } from '../../ui.js';
import { getUser } from '../../lib/auth.js';
import { load, remove } from '../../lib/storage.js';
import { loadProfile, subscribeProfile } from '../../lib/profile.js';
import { getSyncState, onSyncState } from '../../lib/sync.js';
import { firstNameOf } from '../../lib/greetings.js';
import { progressKey } from '../../lib/attempt.js';
import { purgeAdaptiveRecords } from '../../lib/mastery-api.js';
import { modeById as getGame } from '../../lib/modes/index.js';
import { upNextList, upcomingAssignments, reminderBanner } from './upnext.js';
import { calendarStrip } from './calendar.js';
import { bell } from '../notifications.js';
import { killed, CONFIG } from '../../config.js';
import { networkBanner } from '../tools/banner.js';
import { studentSnapshot } from '../../lib/mastery-api.js';
import { elementTile, symbolOf, levelRing, trendLine, syncChip, resultRow, modeLabel } from './parts.js';
import { homeTopbar } from './topbar.js';
import { todayStrip } from './today.js';
import { gradeCard, suggestionBlock, insightsBlock, badgesBlock } from './rail.js';
import { readSis, refreshSis, canReach, todayInputs, STALE_MS } from './data.js';

const section = (title, testid, ...body) => h('section', { class: 'home-section', 'aria-label': title, dataset: { testid } },
  h('h2', { class: 'home-section__title' }, title), ...body);

function attemptRow(ctx, user, a, i, repaint) {
  const answered = a.answered || 0;
  const meta = [a.total > 0 ? `${answered} of ${a.total} answered` : `${answered} answered`, modeLabel(a.lastMode)].join(' · ');
  const open = () => ctx.openTest(a.code);
  return h('li', { class: 'row', dataset: { testid: `in-progress-${a.code}`, code: a.code } },
    elementTile(symbolOf(a.code), i + 1),
    h('div', { class: 'row__main' },
      h('span', { class: 'row__title' }, a.title || a.code),
      h('span', { class: 'row__meta' }, meta),
      a.newerOnServer ? h('span', { class: 'chip chip--info', dataset: { testid: `newer-${a.code}` } }, 'Newer work on another device') : null,
      h('span', { class: 'bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': a.percent || 0, 'aria-label': `${a.title || a.code} progress` },
        h('span', { class: 'bar__fill', style: { width: `${Math.max(0, Math.min(100, a.percent || 0))}%` } }))),
    h('div', { class: 'row__actions' },
      answered === 0 && !a.newerOnServer ? h('button', { type: 'button', class: 'btn btn--ghost btn--sm', 'aria-label': `Remove ${a.title || a.code}`, dataset: { testid: `remove-attempt-${a.code}` },
        on: { click: () => { remove(progressKey(user.email, a.code)); repaint(); } } }, 'Remove') : null,
      h('button', { type: 'button', class: 'btn btn--ghost btn--sm', dataset: { testid: `open-${a.code}` }, on: { click: open } }, answered > 0 || a.newerOnServer ? 'Continue' : 'Open')));
}

/** Tests with wrong answers saved on this device (feeds Mistake Review across tests). */
function mistakeRows(user, attempts) {
  return attempts.map((a) => ({ a, n: (load(progressKey(user.email, a.code), {}).wrong || []).length })).filter((x) => x.n > 0);
}

/** Stylesheets this view needs; app.js loads them before the first render (js/lib/css-loader.js). */
export const styles = ['home', 'hub', 'tools', 'game', 'scheduler'];

export function render(root, ctx, params = {}) {
  const user = getUser();
  if (!user) return undefined;
  const first = firstNameOf(user);
  // The greetings.js pool is written for teachers ("Grading by lamplight"); students get a plain time-of-day line.
  const hr = new Date().getHours();
  const greeting = `Good ${hr < 12 ? 'morning' : hr < 18 ? 'afternoon' : 'evening'}${first ? `, ${first}` : ''}`;
  let profile = null;
  purgeAdaptiveRecords(user.email); // unfinished mixed practice sets are not tests to continue

  // ----- header (code field is created once so typing survives repaints) -----
  const input = h('input', { class: 'input home-code', name: 'code', placeholder: 'Test code', value: params.code || '', autocomplete: 'off', autocapitalize: 'characters',
    spellcheck: 'false', 'aria-label': 'Test code', dataset: { testid: 'home-code-input' } });
  const err = h('p', { class: 'field-error home-code-error', role: 'alert', dataset: { testid: 'code-error' } }, params.error || '');
  const btn = h('button', { class: 'btn btn--primary', type: 'submit', dataset: { testid: 'home-code-submit' } }, 'Open');
  const form = h('form', { class: 'home-codeform', on: { submit: async (e) => {
    e.preventDefault();
    if (!input.value.trim()) { err.textContent = 'Enter the test code from your teacher'; input.focus(); return; }
    err.textContent = ''; btn.disabled = true;
    try { await ctx.openTest(input.value); } finally { btn.disabled = false; }
  } } }, input, btn);

  const chip = syncChip(getSyncState());
  const avatarSlot = h('div', { class: 'home-avatar' });
  const metaEl = h('p', { class: 'home-meta' });
  const ringSlot = h('div', { class: 'home-ring' });
  const labBtn = h('button', { class: 'btn btn--subtle btn--sm', type: 'button', dataset: { testid: 'home-open-lab' }, on: { click: () => ctx.navigate('lab', {}) } }, icon('flask', { size: 16 }), 'Open a lab notebook');
  const header = h('header', { class: 'home-header', dataset: { testid: 'home-header' } },
    avatarSlot,
    h('div', { class: 'home-header__text' },
      h('h1', { class: 'home-greeting' }, greeting),
      h('div', { class: 'home-meta-row' }, metaEl, chip),
      h('div', { class: 'home-header__code' }, h('div', { class: 'home-codeline' }, form, labBtn), err)),
    ringSlot);

  const hubOn = !killed('classHub');
  const bellEl = hubOn ? bell(ctx, () => (profile && profile.hub) || null) : null;
  const today = todayStrip(ctx);
  const upnext = h('div', { id: 'home-upnext', class: 'home-upnext-slot stagger-item', dataset: { testid: 'up-next' } });
  const inprog = h('div', { class: 'home-slot stagger-item' });
  const results = h('div', { class: 'home-slot stagger-item' });
  const gradeSlot = h('div', { class: 'home-slot home-slot--grade stagger-item' });
  const practice = h('div', { class: 'home-slot stagger-item' });

  const topbar = homeTopbar(ctx, { bell: hubOn ? bellEl : null });

  // Offline / "a submission is waiting to be sent" banner, with Send now.
  const banner = networkBanner({ config: ctx.config });

  // Chem Scheduler has its own page; ChemWorks work is already on this screen (In progress, Results).
  const apps = h('nav', { class: 'cs cs-apps cs-home-apps', 'aria-label': 'Apps', dataset: { testid: 'home-apps' } },
    h('a', { class: 'cs-app', href: '?view=scheduler', dataset: { testid: 'app-cs' },
      on: { click: (e) => { e.preventDefault(); ctx.navigate('scheduler'); } } },
    h('img', { src: 'assets/brand/cs/cs-mark.svg', alt: '', width: 40, height: 56 }),
    h('span', { class: 'cs-app__text' }, h('strong', {}, 'Chem Scheduler'), h('span', { class: 'cs-meta' }, 'Book a peer tutoring session')),
    icon('right', { size: 18, className: 'cs-app__go' })),
    h('a', { class: 'cs-app', href: '?view=sis', dataset: { testid: 'app-sis' },
      on: { click: (e) => { e.preventDefault(); ctx.navigate('sisstudent'); } } },
    h('img', { class: 'cs-lockup-light', src: 'assets/brand/sis/sis-mark.svg', alt: '', width: 40, height: 56 }),
    h('img', { class: 'cs-lockup-dark', src: 'assets/brand/sis/sis-mark-dark.svg', alt: '', width: 40, height: 56 }),
    h('span', { class: 'cs-app__text' }, h('strong', {}, 'ChemSIS'), h('span', { class: 'cs-meta' }, 'Your grades and tutoring')),
    icon('right', { size: 18, className: 'cs-app__go' })));

  const homeMain = h('div', { class: 'home-main' }, upnext, inprog, results);
  const homeSide = h('aside', { class: 'home-side', 'aria-label': 'Grade and practice' }, gradeSlot, practice);
  const main = h('main', { class: 'home', dataset: { testid: 'home' } }, topbar.el, banner ? banner.el : null, header, apps,
    h('div', { class: 'home-grid' }, homeMain, homeSide));
  mount(root, main);
  stagger(homeMain); stagger(homeSide);
  import('../scheduler/atrisk-prompt.js').then((m) => m.maybePromptTutoring(main, ctx)).catch(() => {});

  // ----- painting -----
  function paintHeader(p) {
    avatarSlot.replaceChildren(p.picture
      ? h('img', { class: 'home-avatar__img', src: p.picture, alt: '', referrerpolicy: 'no-referrer' })
      : elementTile(symbolOf(p.name || p.email), null, { className: 'el-tile--lg' }));
    const names = p.classes.map((c) => c.name).join(', ');
    const streak = p.streakDays > 0 ? `${p.streakDays}-day streak` : '';
    if (hubOn && p.classes.length) {
      metaEl.replaceChildren(...p.classes.flatMap((c, i) => [i ? ', ' : '', h('a', { href: `?view=class&id=${encodeURIComponent(c.id)}`, dataset: { testid: `class-link-${c.id}` },
        on: { click: (e) => { e.preventDefault(); ctx.navigate('class', { id: c.id }); } } }, c.name)]), streak ? ` · ${streak}` : '');
    } else metaEl.textContent = [names, streak].filter(Boolean).join(' · ') || 'No classes yet';
    ringSlot.replaceChildren(levelRing(p));
  }

  // ChemSIS facts (grade, extra credit, today's tutoring): cached summary first, then a background refresh.
  const gasUrl = CONFIG.GAS_WEB_APP_URL;
  const sis = { source: canReach(user, gasUrl) ? 'loading' : 'unavailable', summary: null, inflight: false, started: false };
  const sisStale = () => !!sis.summary && (sis.source === 'offline' || sis.source === 'error' || (!sis.inflight && Date.now() - sis.summary.fetchedAt > STALE_MS));

  async function loadSis() {
    if (!canReach(user, gasUrl)) { sis.source = 'unavailable'; return; }
    sis.started = true;
    const cached = readSis(user.email);
    if (cached && !sis.summary) { sis.summary = cached; sis.source = 'ready'; } else if (!sis.summary) sis.source = 'loading';
    sis.inflight = true;
    if (profile) { paintUpNext(profile); paintGrade(profile); }
    const r = await refreshSis(user, { gasUrl });
    if (!root.contains(main)) return;
    sis.inflight = false;
    if (r.ok) { sis.summary = r.summary; sis.source = 'ready'; } else sis.source = r.reason; // a failed refresh keeps what was cached
    if (profile) { paintUpNext(profile); paintGrade(profile); }
  }

  function paintUpNext(p) {
    const now = Date.now();
    const hub = hubOn && p.hub ? p.hub : null;
    const inp = todayInputs(sis.summary);
    const stale = sisStale();
    const skip = today.update({
      upNext: hub && Array.isArray(hub.assignments) ? hub.assignments : [], tutoring: inp.tutoring, ec: inp.ec, now, source: sis.source,
      stale: { upNext: !!hub && !p.synced && (p.state === 'offline' || p.state === 'error'), tutoring: stale, ec: stale },
      onRetry: () => { loadSis(); },
    });
    const parts = [today.el];
    if (hub && upcomingAssignments(hub).length) {
      const reminder = reminderBanner(ctx, p);
      if (reminder) parts.push(reminder);
      parts.push(upNextList(ctx, p, { skip, now }), calendarStrip(hub));
    } else {
      const a = p.inProgress.find((x) => x.answered > 0);
      if (a) parts.push(h('section', { class: 'home-section', 'aria-label': 'Up next' }, h('h2', { class: 'home-section__title' }, 'Up next'),
        h('div', { class: 'row row--lead' },
          elementTile(symbolOf(a.code), null),
          h('div', { class: 'row__main' },
            h('span', { class: 'row__title' }, a.title || a.code),
            h('span', { class: 'row__meta' }, `${a.answered} of ${a.total || '?'} answered`)),
          h('button', { type: 'button', class: 'btn btn--primary btn--sm', dataset: { testid: 'continue-btn' }, on: { click: () => ctx.openTest(a.code) } }, 'Continue', icon('right', { size: 14 })))));
    }
    upnext.replaceChildren(...parts.filter(Boolean));
  }

  function paintGrade(p) {
    gradeSlot.replaceChildren(gradeCard(ctx, { source: sis.source, summary: sis.summary, stale: sisStale(), hasClasses: (p.classes || []).length > 0, onRetry: () => { loadSis(); } }));
  }

  function paintInProgress(p) {
    if (!p.inProgress.length) { inprog.replaceChildren(); return; }
    inprog.replaceChildren(section('In progress', 'in-progress',
      h('ul', { class: 'rows' }, p.inProgress.map((a, i) => attemptRow(ctx, user, a, i, () => { paintAll(profile); })))));
  }

  function paintResults(p) {
    const shown = p.results.slice(0, 8);
    const released = p.results.filter((r) => r.released && r.percentage != null).slice(0, 10).reverse().map((r) => r.percentage);
    if (!shown.length) {
      // First run: a short welcome with the three things to do, instead of an empty list.
      if (!p.inProgress.length && !(p.classes || []).length) {
        const step = (n, title, text, action) => h('li', { class: 'welcome__step' }, h('span', { class: 'welcome__n', 'aria-hidden': 'true' }, String(n)),
          h('div', {}, h('strong', {}, title), h('p', { class: 'muted' }, text), action));
        results.replaceChildren(section('Welcome', 'results', h('div', { class: 'welcome', dataset: { testid: 'home-welcome' } },
          h('p', {}, 'New here? Three ways to get started:'),
          h('ol', { class: 'welcome__steps' },
            step(1, 'Open a test', 'Type the code your teacher gave you in the box above.', h('button', { type: 'button', class: 'btn btn--subtle btn--sm', on: { click: () => input.focus() } }, 'Enter a code')),
            step(2, 'Practice with games', 'Once a test is open, switch to Flashcards, Lightning or Boss mode.', null),
            step(3, 'Book tutoring', 'Stuck? Pick a time with a peer tutor in Chem Scheduler.', h('a', { href: '?view=scheduler', class: 'btn btn--subtle btn--sm' }, 'Book a session'))))));
        return;
      }
      results.replaceChildren(section('Results', 'results', emptyState({ icon: 'list', title: 'Your results will show here after your first test', action: { label: 'Enter a test code', onClick: () => input.focus() } })));
      return;
    }
    results.replaceChildren(section('Results', 'results', trendLine(released),
      h('ul', { class: 'rows', dataset: { testid: 'results-list' } }, shown.map((r, i) => resultRow(ctx, r, i))),
      p.results.length > shown.length ? h('a', { href: '?view=profile', class: 'home-more', on: { click: (e) => { e.preventDefault(); ctx.navigate('profile'); } } }, `All ${p.results.length} results`) : null));
  }

  function paintPractice(p) {
    const mistakes = mistakeRows(user, p.inProgress);
    const shelf = [];
    if (mistakes.length) {
      shelf.push(h('h3', { class: 'home-sub' }, 'Mistake review'),
        h('ul', { class: 'rows rows--tight' }, mistakes.map(({ a, n }) => h('li', { class: 'row row--small', dataset: { testid: `mistakes-${a.code}` } },
          h('div', { class: 'row__main' }, h('span', { class: 'row__title' }, a.title || a.code), h('span', { class: 'row__meta' }, `${n} to review`)),
          h('button', { type: 'button', class: 'btn btn--ghost btn--sm', on: { click: () => ctx.openTest(a.code) } }, 'Review')))));
    }
    if (p.bests.length) {
      shelf.push(h('h3', { class: 'home-sub' }, 'Game bests'),
        h('ul', { class: 'bests' }, p.bests.map((b) => h('li', { class: 'bests__row', dataset: { testid: `best-${b.code}-${b.game}` } },
          h('span', {}, `${(getGame(b.game) && getGame(b.game).title) || b.game || 'Game'} on ${b.code}`),
          h('span', { class: 'mono' }, b.score.toLocaleString())))));
    }
    let snap = null;
    try { snap = studentSnapshot(user.email); } catch { snap = null; }
    const pick = snap ? suggestionBlock(ctx, user, snap) : null;
    if (pick) shelf.unshift(pick);
    const insights = snap ? insightsBlock(ctx, snap) : null;
    if (insights) shelf.push(insights);
    shelf.push(badgesBlock(p.badges));
    practice.replaceChildren(section('Practice', 'practice-shelf', ...shelf));
  }

  function paintAll(p) {
    profile = p;
    if (bellEl) bellEl.update();
    paintHeader(p); paintUpNext(p); paintGrade(p); paintInProgress(p); paintResults(p); paintPractice(p);
    if (!sis.started && (p.classes || []).length) loadSis();
  }

  const { profile: first0, done } = loadProfile(user, { onUpdate: (p) => { if (root.contains(main)) paintAll(p); } });
  paintAll(first0);
  done.then((p) => { if (p && root.contains(main)) paintAll(p); });
  const offSync = onSyncState((s) => chip.update(s));
  const offProfile = subscribeProfile(user, (p) => { if (root.contains(main)) paintAll(p); });

  if (params.error) err.textContent = params.error;
  setTimeout(() => {
    const idle = !document.activeElement || document.activeElement === document.body;
    if (idle && !document.querySelector('#modal-root .modal-overlay')) input.focus();
  }, 60);
  return () => { offSync(); offProfile(); banner?.destroy(); topbar.destroy(); };
}
