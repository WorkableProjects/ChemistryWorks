// sis-frame: the five page states every ChemSIS page implements (docs/old/v9-sis-ui-plan.md section 6.4).
//   loading  skeleton blocks in the page's shape, shown only after 150 ms; stale content stays put on a refresh
//   empty    one line what, one line why, one action
//   error    notice--error with a Try again button; stale content stays visible under it with "Showing data from 3:40 PM"
//   offline  notice--warning, content stays
//   denied   a short "that page is for staff" frame (the shell also sends the person to their own view)
//   ready    content only
// pageFrame() returns { el, content, setState(state, msg), hasContent }. The page renders into `content`; `msg` is a string or
// { title?, body?, action?: { label, onClick }, retry?: Function }.
import { h, icon } from '../../../ui.js';
import { SHELL, COPY } from '../copy.js';

export const STATES = Object.freeze(['loading', 'empty', 'error', 'offline', 'denied', 'ready']);
const SKEL_DELAY = 150;
const SHAPES = { table: [56, 52, 52, 52, 52], cards: [96, 96, 96], grid: [48, 40, 40, 40, 40, 40, 40], list: [64, 64, 64, 64] };

/** "3:40 PM" in the viewer's locale. */
const clock = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function skeleton(shape = 'table') {
  const rows = SHAPES[shape] || SHAPES.table;
  return h('div', { class: ['sis-skel', `sis-skel--${shape}`], 'aria-hidden': 'true', dataset: { testid: 'sis-skeleton' } },
    ...rows.map((px) => h('span', { class: 'skel sis-skel__row', style: { height: `${px}px` } })));
}

export function pageFrame({ shape = 'table', testid = 'sis-frame' } = {}) {
  const stateHost = h('div', { class: 'sis-frame__state', dataset: { testid: 'sis-state' } });
  const content = h('div', { class: 'sis-frame__content', dataset: { testid: 'sis-content' } });
  const el = h('div', { class: 'sis-frame', dataset: { testid, state: 'loading' } }, stateHost, content);
  let readyAt = null; // when the content was last good (the stale line)
  let timer = 0;
  let state = 'loading';
  content.hidden = true;

  const clearTimer = () => { if (timer) { clearTimeout(timer); timer = 0; } };
  const norm = (msg) => (typeof msg === 'string' ? { body: msg } : msg || {});

  const empty = (m, ic = 'inbox', testid2 = 'sis-empty') => h('div', { class: 'cs-empty sis-empty', dataset: { testid: testid2 } },
    h('span', { class: 'sis-empty__icon', 'aria-hidden': 'true' }, icon(ic, { size: 24 })),
    m.title ? h('p', { class: 'sis-empty__title' }, m.title) : null,
    m.body ? h('p', { class: 'cs-meta sis-empty__body' }, m.body) : null,
    m.action ? h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', dataset: { testid: 'sis-empty-action' }, on: { click: m.action.onClick } }, m.action.label) : null);

  const notice = (kind, m) => {
    const isErr = kind === 'error';
    const stale = readyAt && !content.hidden ? h('span', { class: 'sis-notice__stale' }, SHELL.showingDataFrom(clock(readyAt))) : null;
    return h('div', { class: ['notice', isErr ? 'notice--error' : 'notice--warning', 'sis-notice'], role: isErr ? 'alert' : 'status', dataset: { testid: `sis-${kind}` } },
      icon(isErr ? 'alert' : 'info', { size: 18 }),
      h('div', { class: 'sis-notice__text' },
        m.title ? h('strong', {}, m.title) : null,
        m.body ? h('span', {}, ` ${m.body}`) : null,
        stale ? [' ', stale] : null),
      (m.retry || m.action) ? h('button', { type: 'button', class: 'cs-btn cs-btn--secondary cs-btn--sm', dataset: { testid: 'sis-retry' },
        on: { click: (m.action || { onClick: m.retry }).onClick } }, (m.action && m.action.label) || SHELL.tryAgain) : null);
  };

  function setState(next, msg) {
    if (!STATES.includes(next)) return;
    clearTimer();
    const m = norm(msg);
    state = next;
    el.dataset.state = next;
    if (next === 'ready') {
      readyAt = new Date();
      stateHost.replaceChildren();
      content.hidden = false;
      return;
    }
    if (next === 'loading') {
      if (readyAt) { stateHost.replaceChildren(); return; } // refreshing: keep what is on screen
      content.hidden = true;
      stateHost.replaceChildren();
      timer = setTimeout(() => { if (state === 'loading') stateHost.replaceChildren(skeleton(shape)); }, SKEL_DELAY);
      return;
    }
    if (next === 'empty') {
      content.hidden = true;
      stateHost.replaceChildren(empty(m));
      return;
    }
    if (next === 'denied') {
      content.hidden = true;
      stateHost.replaceChildren(empty({ title: m.title || SHELL.denied.title, body: m.body || SHELL.denied.body, action: m.action }, 'lock', 'sis-denied'));
      return;
    }
    // error / offline: a notice above the content; the content stays only when it has been good before.
    if (!readyAt) content.hidden = true;
    const text = m.title || m.body ? {} : next === 'error' ? { title: SHELL.loadFailed, body: SHELL.loadFailedBody } : { body: COPY.offline };
    stateHost.replaceChildren(notice(next, { ...m, ...text }));
  }

  function reset() {
    clearTimer();
    readyAt = null;
    state = 'loading';
    el.dataset.state = 'loading';
    content.replaceChildren();
    content.hidden = true;
    stateHost.replaceChildren();
  }

  return { el, content, setState, reset, get state() { return state; }, get hasContent() { return !!readyAt; }, dispose: clearTimer };
}
