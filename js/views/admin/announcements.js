// Admin > Announcements (issue #110): short notices for the public homepage. Teachers (admins) only; the backend checks.
// Each one has an end date and is hidden after 11:59 pm Pacific that day. Drafts never show. No student names or data.
// Backend: apps-script/Public.gs (listAnnouncements, saveAnnouncement, deleteAnnouncement).
// Contract testids: ann-page, ann-new, ann-row, ann-edit, ann-delete, ann-modal, ann-title, ann-body, ann-link, ann-start, ann-end,
// ann-published, ann-save, ann-empty, ann-error.

import { h, mount, toast, openModal, icon } from '../../ui.js';
import { adminCall } from '../../lib/api.js';
import { field, skeleton, emptyState } from './common.js';

const ERRORS = {
  invalid_title: 'Add a title of up to 120 characters.',
  invalid_body: 'Keep the message under 600 characters.',
  invalid_end_date: 'Pick the last day it should show.',
  invalid_start_date: 'The start date is not a date.',
  invalid_dates: 'The start date must be on or before the end date.',
  invalid_link: 'Links must start with https://',
  too_many: 'There are already 20 announcements. Delete an old one first.',
  unknown_action: 'The Apps Script backend is older than this site. Redeploy it (see DEPLOYMENT.md).',
};
const errText = (e) => ERRORS[e] || 'Could not save. Try again.';

/** Where an announcement stands on `today` (YYYY-MM-DD, Pacific, from the backend). */
export function announcementState(a, today) {
  if (!a.published) return 'Draft';
  if (a.startDate && a.startDate > today) return 'Scheduled';
  if (a.endDate < today) return 'Ended';
  return 'Showing';
}

export function renderAnnouncements(host, ctx) {
  const gasUrl = ctx.config.GAS_WEB_APP_URL;
  const call = (action, payload) => adminCall(action, payload, { gasUrl });
  const list = h('div', { class: 'stack', dataset: { testid: 'ann-list' } }, skeleton(3));
  const newBtn = h('button', { class: 'btn btn--primary btn--sm', type: 'button', dataset: { testid: 'ann-new' }, on: { click: () => edit({}) } }, icon('plus', { size: 16 }), 'New announcement');
  mount(host, h('section', { class: 'adm-page stack', dataset: { testid: 'ann-page' } },
    h('div', { class: 'adm-page__head' },
      h('div', {}, h('h2', {}, 'Announcements'), h('p', { class: 'muted' }, 'Short notices on the public homepage. Each one stops showing after its end date (Pacific time). Never include student names.')),
      newBtn),
    list));
  let alive = true, today = '';

  async function load() {
    if (!gasUrl) { mount(list, emptyState('alert', 'No backend', 'Set GAS_WEB_APP_URL in js/config.js to post announcements.', 'ann-error')); return; }
    mount(list, skeleton(3));
    const r = await call('listAnnouncements');
    if (!alive) return;
    if (!r.ok) {
      mount(list, h('div', { class: 'adm-empty', role: 'alert', dataset: { testid: 'ann-error' } }, h('p', {}, errText(r.error)),
        h('button', { class: 'btn btn--subtle btn--sm', type: 'button', on: { click: load } }, 'Try again')));
      return;
    }
    today = r.data.today || '';
    const rows = r.data.list || [];
    if (!rows.length) { mount(list, emptyState('send', 'No announcements yet', 'Post one to show it on the homepage.', 'ann-empty')); return; }
    mount(list, ...rows.map((a) => h('article', { class: 'card ann-row', dataset: { testid: 'ann-row' } },
      h('div', { class: 'ann-row__text' },
        h('strong', {}, a.title),
        a.body ? h('p', { class: 'muted' }, a.body) : null,
        h('p', { class: 'ann-row__meta' }, h('span', { class: `chip ann-state ann-state--${announcementState(a, today).toLowerCase()}` }, announcementState(a, today)),
          ` ${a.startDate ? `${a.startDate} to ` : 'Until '}${a.endDate}`)),
      h('div', { class: 'ann-row__actions' },
        h('button', { class: 'btn btn--subtle btn--sm', type: 'button', dataset: { testid: 'ann-edit' }, on: { click: () => edit(a) } }, 'Edit'),
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'ann-delete' }, on: { click: () => remove(a) } }, 'Delete')))));
  }

  function edit(a) {
    const title = h('input', { class: 'input', maxlength: 120, value: a.title || '', dataset: { testid: 'ann-title' } });
    const body = h('textarea', { class: 'input', rows: 3, maxlength: 600, dataset: { testid: 'ann-body' } }, a.body || '');
    const link = h('input', { class: 'input', type: 'url', placeholder: 'https://', value: a.link || '', dataset: { testid: 'ann-link' } });
    const start = h('input', { class: 'input', type: 'date', value: a.startDate || '', dataset: { testid: 'ann-start' } });
    const end = h('input', { class: 'input', type: 'date', value: a.endDate || '', required: true, dataset: { testid: 'ann-end' } });
    const pub = h('input', { type: 'checkbox', checked: a.id ? !!a.published : true, dataset: { testid: 'ann-published' } });
    const error = h('p', { class: 'field-error', role: 'alert', hidden: true });
    openModal({
      title: a.id ? 'Edit announcement' : 'New announcement', testid: 'ann-modal',
      body: h('div', { class: 'stack' }, field('Title', title), field('Message (optional)', body), field('Link (optional)', link),
        h('div', { class: 'ann-dates' }, field('First day (optional)', start), field('Last day', end, 'Hidden after 11:59 pm Pacific on this day.')),
        h('label', { class: 'check' }, pub, h('span', {}, 'Show on the homepage (unchecked = draft)')), error),
      actions: [
        { label: 'Cancel', variant: 'ghost' },
        { label: 'Save', variant: 'primary', testid: 'ann-save', onClick: async (close) => {
          error.hidden = true;
          const r = await call('saveAnnouncement', { announcement: { id: a.id || '', title: title.value, body: body.value, link: link.value, startDate: start.value, endDate: end.value, published: pub.checked } });
          if (!r.ok) { error.textContent = errText(r.error); error.hidden = false; return; }
          close(); toast('Announcement saved', { type: 'success' }); load();
        } },
      ],
    });
  }

  async function remove(a) {
    if (!window.confirm(`Delete "${a.title}"?`)) return;
    const r = await call('deleteAnnouncement', { id: a.id });
    if (!r.ok) { toast(errText(r.error), { type: 'error' }); return; }
    toast('Announcement deleted');
    load();
  }

  load();
  return () => { alive = false; };
}
