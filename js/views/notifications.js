// Student bell: unread count and a panel with read/unread state. Clicking an item, or Mark all read, marks them read.
import { h, icon } from '../ui.js';
import { CONFIG } from '../config.js';
import { markNotificationsRead } from '../lib/api.js';
import { toMs } from './home/upnext.js';
import { formatRelative } from '../lib/dates.js';
import { ensureCss } from '../lib/css-loader.js';

const LABEL = { assignment: 'New assignment', due_soon: 'Due soon', feedback: 'Feedback released', reminder: 'Reminder' };

/** Bell button + dropdown panel. `getHub()` returns the current hub; call `bell.update()` after a profile refresh. */
export function bell(ctx, getHub) {
  ensureCss('hub');
  const readIds = new Set();
  let open = false;
  const count = h('span', { class: 'bell__count mono', dataset: { testid: 'bell-count' } });
  const btn = h('button', { type: 'button', class: 'btn btn--subtle btn--sm bell__btn', 'aria-label': 'Notifications', 'aria-expanded': 'false', dataset: { testid: 'bell' } },
    icon('bell', { size: 16 }), count);
  const panel = h('div', { class: 'bell__panel hub-student', hidden: true, role: 'region', 'aria-label': 'Notifications', dataset: { testid: 'bell-panel' } });
  const wrap = h('div', { class: 'bell' }, btn, panel);
  const items = () => { const hub = getHub(); return hub && Array.isArray(hub.notifications) ? hub.notifications : []; };
  const unread = () => items().filter((n) => !n.read && !readIds.has(n.id));
  const setOpen = (v) => { open = v; panel.hidden = !v; btn.setAttribute('aria-expanded', String(v)); };

  function markRead(ids) {
    ids = ids.filter((id) => !readIds.has(id));
    if (!ids.length) return;
    ids.forEach((id) => readIds.add(id));
    markNotificationsRead({ gasUrl: CONFIG.GAS_WEB_APP_URL, ids }).catch(() => {});
    paint();
  }
  function paint() {
    const u = unread().length;
    count.textContent = u > 0 ? String(u) : '';
    count.hidden = u === 0;
    btn.setAttribute('aria-label', u > 0 ? `Notifications, ${u} unread` : 'Notifications');
    const list = items().slice().sort((a, b) => (toMs(b.createdAt) || 0) - (toMs(a.createdAt) || 0)).slice(0, 20);
    panel.replaceChildren(
      h('div', { class: 'bell__head' }, h('strong', {}, 'Notifications'),
        u ? h('button', { type: 'button', class: 'link-btn bell__markall', dataset: { testid: 'bell-mark-all' }, on: { click: () => markRead(unread().map((n) => n.id)) } }, 'Mark all read') : null),
      list.length
        ? h('ul', { class: 'bell__list' }, list.map((n) => {
          const isUnread = !n.read && !readIds.has(n.id);
          return h('li', { class: ['bell__item', isUnread ? 'is-unread' : ''], dataset: { testid: `notification-${n.id}` } },
            h('button', { type: 'button', class: 'bell__itembtn', 'aria-label': `${isUnread ? 'Unread: ' : ''}${n.title || LABEL[n.type] || 'Notification'}`, on: { click: () => markRead([n.id]) } },
              h('span', { class: 'bell__dot', 'aria-hidden': 'true' }),
              h('span', { class: 'bell__text' },
                h('span', { class: 'bell__title' }, n.title || LABEL[n.type] || 'Notification'),
                h('span', { class: 'bell__meta' }, [LABEL[n.type], formatRelative(n.createdAt)].filter(Boolean).join(' · ')))));
        }))
        : h('p', { class: 'empty' }, "You're all caught up."));
  }

  function toggle() {
    setOpen(!open);
    if (open) paint();
  }
  btn.addEventListener('click', toggle);
  document.addEventListener('click', (e) => { if (open && !wrap.contains(e.target)) setOpen(false); });
  wrap.update = paint;
  paint();
  return wrap;
}
