// Shared mock backend for the Chem Scheduler e2e files (not a test file: no .test.mjs suffix).
import { tid } from './helpers.mjs';

export const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Local Date at a day offset from today and a clock time. */
export const at = (offset, h, m = 0) => { const d = addDays(new Date(), offset); d.setHours(h, m, 0, 0); return d; };

export const POLICIES = { studentCancel: true, cancelCutoffHours: 12, revealHours: 24, maxPerWindow: 1, atRiskCount: 2, atRiskWindow: 5, reminderHour: 12, atRiskDiscord: false };

/**
 * A stateful Chem Scheduler backend on `s.onGas`. Options: role, slots, bookings, events, people, policies (merged over defaults),
 * me (extra fields on `me`), picture (put a photo URL on the signed-in tutor), fail: { action: error } to answer an action with an error.
 * Returns { calls, state }. csSaveSlots / csSavePolicies / csSaveEvent update the state so a reload shows the change.
 */
export function mockScheduler(s, { role = 'owner', slots, bookings = [], events = [], people, policies = {}, me = {}, fail = {} } = {}) {
  const t1 = at(1, 16), t1e = new Date(t1.getTime() + 30 * 60000);
  const st = {
    calls: [],
    slots: slots || [{ id: 'sl1', tutor_email: 'ana@x.org', start: t1.toISOString(), end: t1e.toISOString(), location: 'Rm 12', status: 'open', blocked: false, tutors: ['ana@x.org'] }],
    bookings, events, policies: { ...POLICIES, ...policies },
    people: people || [{ email: 'own@x.org', name: 'Owner', role: 'owner' }, { email: 'ana@x.org', name: 'Ana', role: 'tutor' }],
  };
  s.onGas = (b) => {
    if (!String(b.action).startsWith('cs')) return null;
    st.calls.push(b);
    if (fail[b.action]) return { result: 'error', error: fail[b.action] };
    switch (b.action) {
      case 'csListAll':
        return { result: 'success', me: { email: 'own@x.org', role, ...me }, window: { from: '', to: '' }, slots: st.slots, bookings: st.bookings, events: st.events,
          assignments: [], classes: [{ id: 'c1', name: 'Period 1', period: '1' }], people: st.people, policies: st.policies };
      case 'csSaveSlots':
        for (const x of b.slots) {
          const cur = x.id && st.slots.find((y) => y.id === x.id);
          if (cur) Object.assign(cur, x, { tutors: [x.tutor_email || cur.tutor_email, ...(x.co_tutors || [])] });
          else st.slots.push({ id: `n${st.slots.length + 1}`, status: 'open', blocked: false, tutor_email: 'own@x.org', ...x, tutors: [x.tutor_email || 'own@x.org', ...(x.co_tutors || [])] });
        }
        return { result: 'success', slots: b.slots };
      case 'csSavePolicies':
        Object.assign(st.policies, b.policies);
        return { result: 'success', policies: st.policies };
      case 'csSaveEvent':
        st.events.push({ id: `e${st.events.length + 1}`, ...b.event });
        return { result: 'success', event: b.event };
      case 'csCancelBooking': {
        const k = st.bookings.find((x) => x.id === b.bookingId);
        if (k) k.status = 'cancelled';
        return { result: 'success' };
      }
      default: return { result: 'success' };
    }
  };
  return st;
}

export const openApp = async (s, search = '/?admin=true&app=cs') => { await s.page.goto(s.url + search); await s.page.locator(tid('csa-month')).waitFor(); };

/** Open Create, with a far-future date so "that time has passed" never applies. */
export async function openSlotForm(s, date = '2030-01-07') {
  await s.page.locator(tid('csa-create')).click();
  const dlg = s.page.locator(tid('csa-create-dialog'));
  const form = dlg.locator(tid('csa-slot-form'));
  await form.waitFor();
  const d = form.locator('input[type="date"]').first();
  await d.fill(date);
  await d.dispatchEvent('change');
  return { dlg, form };
}
/** The saved slots from the nth csSaveSlots call. */
export const savedSlots = (st, n = -1) => st.calls.filter((c) => c.action === 'csSaveSlots').at(n).slots;
