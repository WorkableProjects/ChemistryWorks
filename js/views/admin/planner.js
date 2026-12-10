// Admin > Unit planner: a calendar per class (month or week) where lessons, practice, labs, quizzes and tests are placed by
// drag and drop or by keyboard, then published to the Class Hub as assignments in one step. A unit or a whole year can be
// copied to another class and shifted by school days, skipping holidays. Pure date logic lives in js/lib/unit-planner.js;
// storage in js/lib/planner-api.js (Planner.gs, or this browser when the backend is older).
import { h, mount, icon, toast, openModal } from '../../ui.js';
import { adminCall, saveAssignment } from '../../lib/api.js';
import { hasAdminAuth } from '../../lib/admin-session.js';
import { ensureCss } from '../../lib/css-loader.js';
import { load, save } from '../../lib/storage.js';
import { resource } from '../../lib/store.js';
import { field, emptyState, skeleton } from './common.js';
import { publishedTestsResource } from './data.js';
import { assignmentsRes, creds } from './hub/data.js';
import { getPlan, savePlan, getSchoolHolidays } from '../../lib/planner-api.js';
import {
  ITEM_KINDS, ASSIGNABLE_KINDS, blockedSet, parseHolidayText, isYmd, addDays, toYmd, monthGrid, weekDays, moveByKey, shiftItems, firstDate,
  cleanItems, publishPlan, assignmentFor, MAX_ITEMS,
} from '../../lib/unit-planner.js';

const LAST_CLASS = 'planner-last-class';
const KIND_LABEL = Object.fromEntries(ITEM_KINDS.map((k) => [k.id, k.label]));
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayText = (ymd, opts = { weekday: 'long', month: 'long', day: 'numeric' }) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, opts);
};
const newId = () => `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function renderPlanner(root, ctx, { goSettings } = {}) {
  ensureCss('planner');
  const gasUrl = ctx.config.GAS_WEB_APP_URL;
  if (!gasUrl || !hasAdminAuth()) {
    mount(root, emptyState('key', 'Connect the backend first', 'The planner needs your classes and tests from the Google Sheet. Sign in as an admin or enter the admin key in Settings.', 'planner-no-auth'),
      goSettings ? h('button', { class: 'btn btn--primary', type: 'button', on: { click: goSettings } }, 'Open Settings') : null);
    return undefined;
  }
  let alive = true;
  const today = toYmd(new Date());
  const S = { classes: [], classId: '', plan: { items: [], holidays: [] }, view: load('planner-view', 'month'), cursor: today, tests: [], events: [], eventsOk: false, notice: '', busy: false };
  const toolbar = h('div', { class: 'pl-toolbar' });
  const live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite', dataset: { testid: 'planner-live' } });
  const status = h('span', { class: 'faint pl-status', role: 'status', dataset: { testid: 'planner-status' } });
  const body = h('div', { class: 'stack' }, skeleton(4));
  mount(root, h('div', { class: 'stack pl', dataset: { testid: 'planner' } },
    h('div', { class: 'row row--wrap' }, h('h2', { class: 'adm-h2' }, 'Unit planner'), h('span', { class: 'spacer' }), status), toolbar, live, body));

  const blocked = () => blockedSet([...S.events, ...S.plan.holidays]);
  const cls = () => S.classes.find((c) => c.id === S.classId) || null;
  const announce = (t) => { live.textContent = ''; setTimeout(() => { live.textContent = t; }, 30); };

  /* ------------------------------------------------------------ saving */
  let saveTimer = null; let saving = Promise.resolve();
  function persist({ now = false } = {}) {
    clearTimeout(saveTimer);
    const run = () => {
      const classId = S.classId; const plan = S.plan;
      status.textContent = 'Saving';
      saving = saving.then(async () => {
        const r = await savePlan(classId, plan, { gasUrl });
        if (!alive) return;
        status.textContent = r.ok ? (r.local ? 'Saved in this browser' : 'Saved') : 'Could not save';
        if (!r.ok) toast(`Could not save the plan: ${r.error}`, { type: 'error' });
        if (r.ok && r.notice && S.notice !== r.notice) { S.notice = r.notice; draw(); }
      });
      return saving;
    };
    if (now) return run();
    saveTimer = setTimeout(run, 350);
    return saving;
  }
  const setItems = (items) => { S.plan = { ...S.plan, items }; };
  const itemById = (id) => S.plan.items.find((i) => i.id === id);

  /* ------------------------------------------------------------ moving items */
  function moveTo(id, date) {
    const it = itemById(id);
    if (!it || !isYmd(date) || it.date === date) return;
    if (it.assignmentId) { toast('This item is already published. Change its dates in the Class Hub.', { type: 'warning' }); return; }
    setItems(S.plan.items.map((x) => (x.id === id ? { ...x, date } : x)));
    persist();
    announce(`${it.title} moved to ${dayText(date)}`);
    draw({ focusId: id });
  }

  /* ------------------------------------------------------------ item editor */
  function openItemEditor(item, { date = '' } = {}) {
    const editing = !!item;
    const cur = item || { id: newId(), kind: 'lesson', title: '', date: date || S.cursor };
    const locked = !!cur.assignmentId;
    const kind = h('select', { class: 'select', 'aria-label': 'Type', disabled: locked, dataset: { testid: 'pl-item-kind' } }, ITEM_KINDS.map((k) => h('option', { value: k.id, selected: k.id === cur.kind }, k.label)));
    const title = h('input', { class: 'input', type: 'text', maxlength: '120', value: cur.title, 'aria-label': 'Title', disabled: locked, placeholder: 'For example, Moles quiz', dataset: { testid: 'pl-item-title' } });
    const dateIn = h('input', { class: 'input', type: 'date', value: cur.date, 'aria-label': 'Date', disabled: locked, dataset: { testid: 'pl-item-date' } });
    const time = h('input', { class: 'input', type: 'time', value: cur.time || '23:59', 'aria-label': 'Due time', disabled: locked, dataset: { testid: 'pl-item-time' } });
    const vis = h('input', { class: 'input', type: 'date', value: cur.publishDate || '', 'aria-label': 'Visible to students from', disabled: locked, dataset: { testid: 'pl-item-publish' } });
    const test = h('select', { class: 'select', 'aria-label': 'Test', disabled: locked, dataset: { testid: 'pl-item-test' } });
    const fillTests = () => {
      test.replaceChildren(h('option', { value: '' }, 'No test yet'), ...S.tests.map((t) => h('option', { value: t.code, selected: t.code === cur.testCode }, `${t.code} · ${t.title}`)));
      if (cur.testCode && !S.tests.some((t) => t.code === cur.testCode)) test.append(h('option', { value: cur.testCode, selected: true }, cur.testCode));
      test.value = cur.testCode || '';
    };
    fillTests();
    const testFields = h('div', { class: 'stack', dataset: { testid: 'pl-item-testfields' } },
      field('Test', test, 'Pick a published test from the library. Items with a test become assignments when you publish the unit.'),
      h('div', { class: 'hub-grid' }, field('Due time', time), field('Visible to students from', vis, 'Optional. Leave empty to show it as soon as it is published.')));
    const sync = () => { testFields.hidden = !ASSIGNABLE_KINDS.includes(kind.value); };
    kind.addEventListener('change', sync); sync();
    const err = h('p', { class: 'field-error', role: 'alert' });
    const collect = () => ({ ...cur, kind: kind.value, title: title.value.trim(), date: dateIn.value, time: time.value || '', testCode: test.value, publishDate: vis.value || '' });
    const actions = [{ label: 'Cancel', variant: 'ghost' }];
    if (editing) actions.push({ label: 'Remove from plan', variant: 'danger', testid: 'pl-item-delete', onClick: (close) => {
      setItems(S.plan.items.filter((x) => x.id !== cur.id)); persist(); close(); announce(`${cur.title} removed`); draw();
    } });
    if (!locked) actions.push({ label: editing ? 'Save' : 'Add to plan', variant: 'primary', testid: 'pl-item-save', onClick: (close) => {
      const next = collect();
      if (!isYmd(next.date)) { err.textContent = 'Choose a date.'; dateIn.focus(); return; }
      if (next.publishDate && next.publishDate > next.date) { err.textContent = 'Students should see it on or before the due date.'; return; }
      if (!editing && S.plan.items.length >= MAX_ITEMS) { err.textContent = `A plan holds up to ${MAX_ITEMS} items.`; return; }
      const [clean] = cleanItems([next]);
      if (!clean) { err.textContent = 'Check the details and try again.'; return; }
      const items = editing ? S.plan.items.map((x) => (x.id === cur.id ? clean : x)) : [...S.plan.items, clean];
      setItems(items); persist(); close(); S.cursor = clean.date; announce(`${clean.title} on ${dayText(clean.date)}`); draw({ focusId: clean.id });
    } });
    openModal({
      title: editing ? 'Plan item' : 'Add to plan', testid: 'pl-item-modal', wide: true,
      body: h('div', { class: 'stack hub-admin' },
        locked ? h('p', { class: 'notice notice--info' }, icon('info'), h('span', {}, 'This item is published to the Class Hub. Change its dates and details there.')) : null,
        h('div', { class: 'hub-grid' }, field('Type', kind), field('Date', dateIn, 'Use this field to move the item without dragging.')),
        field('Title', title), testFields, err),
      actions,
    });
  }

  /* ------------------------------------------------------------ calendar */
  function itemButton(it) {
    const locked = !!it.assignmentId;
    const state = locked ? 'Published' : ASSIGNABLE_KINDS.includes(it.kind) ? (it.testCode ? 'Not published' : 'No test') : '';
    const btn = h('button', {
      class: ['pl-item', `pl-item--${it.kind}`, locked && 'is-published'], type: 'button', draggable: locked ? 'false' : 'true',
      'aria-label': `${KIND_LABEL[it.kind]}: ${it.title}${it.testCode ? `, test ${it.testCode}` : ''}, ${dayText(it.date)}${state ? `, ${state.toLowerCase()}` : ''}. Press Enter to edit${locked ? '' : ', arrow keys to move'}.`,
      dataset: { testid: `pl-item-${it.id}`, id: it.id, kind: it.kind },
      on: {
        click: () => openItemEditor(it),
        dragstart: (e) => { e.dataTransfer.setData('text/plain', it.id); e.dataTransfer.effectAllowed = 'move'; btn.classList.add('is-dragging'); },
        dragend: () => btn.classList.remove('is-dragging'),
        keydown: (e) => {
          if (locked || e.altKey || e.ctrlKey || e.metaKey) return;
          const to = moveByKey(it.date, e.key);
          if (to) { e.preventDefault(); moveTo(it.id, to); }
        },
      },
    }, h('span', { class: 'pl-item__kind' }, KIND_LABEL[it.kind]), h('span', { class: 'pl-item__title' }, it.title),
    state ? h('span', { class: ['pl-item__state', locked && 'is-ok'] }, locked ? icon('check', { size: 12 }) : null, state) : null);
    return btn;
  }

  function dayCell(ymd, { month = 0, off }) {
    const items = S.plan.items.filter((i) => i.date === ymd);
    const inMonth = !month || Number(ymd.slice(5, 7)) === month;
    const isOff = off.has(ymd);
    const wk = (new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7;
    const cell = h('div', {
      class: ['pl-day', !inMonth && 'is-other', wk >= 5 && 'is-weekend', isOff && 'is-off', ymd === today && 'is-today'], role: 'gridcell', dataset: { testid: `pl-day-${ymd}`, date: ymd },
      on: {
        dragover: (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; cell.classList.add('is-over'); },
        dragleave: (e) => { if (!cell.contains(e.relatedTarget)) cell.classList.remove('is-over'); },
        drop: (e) => { e.preventDefault(); cell.classList.remove('is-over'); const id = e.dataTransfer.getData('text/plain'); if (id) moveTo(id, ymd); },
      },
    },
    h('div', { class: 'pl-day__head' },
      h('span', { class: 'pl-day__num' }, h('span', { class: 'sr-only' }, dayText(ymd)), h('span', { 'aria-hidden': 'true' }, String(Number(ymd.slice(8))))),
      isOff ? h('span', { class: 'pl-day__off' }, 'No school') : null,
      h('button', { class: 'pl-day__add', type: 'button', 'aria-label': `Add an item on ${dayText(ymd)}`, title: 'Add an item', dataset: { testid: `pl-add-${ymd}` }, on: { click: () => openItemEditor(null, { date: ymd }) } }, icon('plus', { size: 14 }))),
    h('div', { class: 'pl-day__items' }, items.map(itemButton)));
    return cell;
  }

  function calendar() {
    const off = blocked();
    let weeks; let label;
    if (S.view === 'week') {
      const days = weekDays(S.cursor);
      weeks = [days]; label = `Week of ${dayText(days[0], { month: 'long', day: 'numeric', year: 'numeric' })}`;
    } else {
      const y = Number(S.cursor.slice(0, 4)); const m = Number(S.cursor.slice(5, 7));
      weeks = monthGrid(y, m); label = `${MONTHS[m - 1]} ${y}`;
    }
    const month = S.view === 'month' ? Number(S.cursor.slice(5, 7)) : 0;
    return { label, el: h('div', { class: ['pl-grid', S.view === 'week' && 'is-week'], role: 'grid', 'aria-label': `Unit calendar, ${label}`, dataset: { testid: 'pl-grid', view: S.view } },
      h('div', { class: 'pl-row pl-row--head', role: 'row' }, WEEKDAYS.map((d) => h('div', { class: 'pl-colhead', role: 'columnheader' }, d))),
      weeks.map((w) => h('div', { class: 'pl-row', role: 'row' }, w.map((d) => dayCell(d, { month, off }))))) };
  }

  function step(dir) {
    if (S.view === 'week') S.cursor = addDays(S.cursor, 7 * dir);
    else { const y = Number(S.cursor.slice(0, 4)); const m = Number(S.cursor.slice(5, 7)) - 1 + dir; S.cursor = toYmd(new Date(Date.UTC(y, m, 1)), { local: false }); }
    draw();
  }

  function legend() {
    return h('p', { class: 'pl-legend faint' }, 'Drag an item to another day, or focus it and use the arrow keys (left and right move a day, up and down a week). Press Enter to edit its date.');
  }

  /* ------------------------------------------------------------ publish */
  function openPublish() {
    const plan = publishPlan(S.plan.items);
    const past = plan.toPublish.filter((i) => i.date < today);
    const list = plan.toPublish.length
      ? h('ul', { class: 'pl-publist', dataset: { testid: 'pl-publish-list' } }, plan.toPublish.map((i) => h('li', {}, h('strong', {}, i.title), ` · ${i.testCode} · due ${dayText(i.date, { month: 'short', day: 'numeric' })}`)))
      : h('p', { class: 'muted', dataset: { testid: 'pl-publish-none' } }, 'Nothing to publish. Add a test to a practice, lab, quiz or test item first.');
    const done = S.plan.items.filter((i) => i.assignmentId).length;
    const err = h('p', { class: 'field-error', role: 'alert' });
    openModal({
      title: 'Publish unit', testid: 'pl-publish-modal', wide: true,
      body: h('div', { class: 'stack' },
        h('p', {}, `${plan.toPublish.length} assignment${plan.toPublish.length === 1 ? '' : 's'} will be created for ${cls() ? cls().name : 'this class'}, each due on its planned day.`),
        list,
        done ? h('p', { class: 'faint', dataset: { testid: 'pl-publish-skipped' } }, `${done} already published item${done === 1 ? ' is' : 's are'} skipped.`) : null,
        past.length ? h('p', { class: 'notice notice--warning', role: 'note' }, icon('alert'), h('span', {}, `${past.length} item${past.length === 1 ? ' is' : 's are'} due in the past. Students will see ${past.length === 1 ? 'it' : 'them'} as late.`)) : null,
        err),
      actions: [{ label: 'Cancel', variant: 'ghost' }, { label: 'Publish unit', variant: 'primary', testid: 'pl-publish-confirm', onClick: async (close) => {
        if (!plan.toPublish.length) { close(); return; }
        err.textContent = '';
        S.busy = true; status.textContent = 'Publishing';
        let made = 0; const failed = [];
        for (const it of plan.toPublish) {
          const r = await saveAssignment({ ...creds(), assignment: { ...assignmentFor(it), classId: S.classId } });
          const id = r.ok && r.data.assignment ? r.data.assignment.id : '';
          if (id) { made++; setItems(S.plan.items.map((x) => (x.id === it.id ? { ...x, assignmentId: id } : x))); } else failed.push(`${it.title}: ${r.error || 'failed'}`);
        }
        S.busy = false;
        await persist({ now: true });
        assignmentsRes().refresh?.();
        close(); draw();
        if (failed.length) toast(`Published ${made}. Could not publish ${failed.length}: ${failed[0]}`, { type: 'warning', timeout: 9000 });
        else toast(`Published ${made} assignment${made === 1 ? '' : 's'} to the Class Hub`, { type: 'success' });
      } }],
    });
  }

  /* ------------------------------------------------------------ holidays */
  function openHolidays() {
    const ta = h('textarea', { class: 'textarea', rows: 6, 'aria-label': 'Extra days off', value: '', dataset: { testid: 'pl-holiday-text' } });
    ta.value = S.plan.holidays.join('\n');
    const err = h('p', { class: 'field-error', role: 'alert' });
    openModal({
      title: 'School holidays and days off', testid: 'pl-holiday-modal', wide: true,
      body: h('div', { class: 'stack' },
        S.eventsOk
          ? h('p', { class: 'muted', dataset: { testid: 'pl-holiday-source' } }, `${S.events.length} holiday${S.events.length === 1 ? '' : 's'} and days off are read from the Chem Scheduler calendar. They are shaded in the planner and skipped when you copy a unit.`)
          : h('p', { class: 'notice notice--info', dataset: { testid: 'pl-holiday-source' } }, icon('info'), h('span', {}, 'Chem Scheduler holidays could not be read from the backend, so type the dates here instead.')),
        field('Extra days off for this class', ta, 'One date per line as YYYY-MM-DD. For a break, write a span like 2026-12-21 to 2027-01-01.'), err),
      actions: [{ label: 'Cancel', variant: 'ghost' }, { label: 'Save', variant: 'primary', testid: 'pl-holiday-save', onClick: (close) => {
        const r = parseHolidayText(ta.value);
        if (r.bad.length) { err.textContent = `Could not read: ${r.bad.slice(0, 3).join(', ')}. Use YYYY-MM-DD.`; return; }
        S.plan = { ...S.plan, holidays: r.days }; persist(); close(); draw();
      } }],
    });
  }

  /* ------------------------------------------------------------ copy a unit or a year */
  function openCopy() {
    const src = h('select', { class: 'select', 'aria-label': 'Copy from class', dataset: { testid: 'pl-copy-source' } }, S.classes.map((c) => h('option', { value: c.id, selected: c.id === S.classId }, c.name)));
    const dst = h('select', { class: 'select', 'aria-label': 'Copy to class', dataset: { testid: 'pl-copy-target' } }, S.classes.map((c) => h('option', { value: c.id, selected: c.id === S.classId }, c.name)));
    const first = firstDate(S.plan.items);
    const last = [...S.plan.items.map((i) => i.date)].sort().pop() || '';
    const from = h('input', { class: 'input', type: 'date', value: first, 'aria-label': 'Copy items from', dataset: { testid: 'pl-copy-from' } });
    const to = h('input', { class: 'input', type: 'date', value: last, 'aria-label': 'Copy items to', dataset: { testid: 'pl-copy-to' } });
    const start = h('input', { class: 'input', type: 'date', value: '', 'aria-label': 'New start date', dataset: { testid: 'pl-copy-start' } });
    const preview = h('div', { class: 'stack', 'aria-live': 'polite', dataset: { testid: 'pl-copy-preview' } });
    const err = h('p', { class: 'field-error', role: 'alert' });
    const plans = new Map([[S.classId, S.plan]]);
    const planOf = async (id) => {
      if (!plans.has(id)) { const r = await getPlan(id, { gasUrl }); plans.set(id, r.ok ? r.data.plan : { items: [], holidays: [] }); }
      return plans.get(id);
    };
    const compute = async () => {
      const sp = await planOf(src.value); const tp = await planOf(dst.value);
      const rangeFrom = isYmd(from.value) ? from.value : ''; const rangeTo = isYmd(to.value) ? to.value : '';
      const inRange = sp.items.filter((i) => (!rangeFrom || i.date >= rangeFrom) && (!rangeTo || i.date <= rangeTo));
      const sourceStart = rangeFrom || firstDate(inRange);
      const copied = isYmd(start.value) && sourceStart
        ? shiftItems(sp.items, {
          sourceStart, targetStart: start.value, rangeFrom, rangeTo, idFn: () => newId(),
          sourceBlocked: blockedSet([...S.events, ...sp.holidays]), targetBlocked: blockedSet([...S.events, ...tp.holidays]),
        }) : [];
      return { sp, tp, copied, inRange };
    };
    const paint = async () => {
      const { copied, inRange } = await compute();
      if (!isYmd(start.value)) { preview.replaceChildren(h('p', { class: 'faint' }, 'Choose a new start date to see where the items land.')); return; }
      if (!inRange.length) { preview.replaceChildren(h('p', { class: 'notice notice--warning' }, icon('alert'), h('span', {}, 'The source class has no plan items in that date range.'))); return; }
      const sample = copied.slice(0, 5);
      const lastNew = copied.map((i) => i.date).sort().pop();
      preview.replaceChildren(
        h('p', { dataset: { testid: 'pl-copy-count' } }, `${copied.length} item${copied.length === 1 ? '' : 's'} will be added, ending ${lastNew ? dayText(lastNew, { month: 'long', day: 'numeric', year: 'numeric' }) : ''}.`),
        h('ul', { class: 'pl-publist' }, sample.map((i) => h('li', {}, h('strong', {}, i.title), ` · ${dayText(i.date, { weekday: 'short', month: 'short', day: 'numeric' })}`))),
        h('p', { class: 'faint' }, 'Dates are counted in school days. Weekends and holidays are skipped. Copied items start unpublished.'));
    };
    [src, dst, from, to, start].forEach((el) => el.addEventListener('change', paint));
    src.addEventListener('change', async () => { const sp = await planOf(src.value); from.value = firstDate(sp.items); to.value = [...sp.items.map((i) => i.date)].sort().pop() || ''; paint(); });
    paint();
    openModal({
      title: 'Copy a unit or a year', testid: 'pl-copy-modal', wide: true,
      body: h('div', { class: 'stack hub-admin' },
        h('p', { class: 'muted' }, 'Copy planned items from one class to another and move them to the new calendar.'),
        h('div', { class: 'hub-grid' }, field('Copy from class', src), field('Copy to class', dst)),
        h('div', { class: 'hub-grid' }, field('Items from', from), field('Items to', to)),
        field('New start date', start, 'The first copied day lands on this date, or on the next school day.'),
        S.eventsOk ? h('p', { class: 'faint' }, 'Holidays and days off from Chem Scheduler are skipped.') : h('p', { class: 'faint' }, 'Chem Scheduler holidays could not be read. Only weekends and the days off you listed under Holidays are skipped.'),
        preview, err),
      actions: [{ label: 'Cancel', variant: 'ghost' }, { label: 'Copy items', variant: 'primary', testid: 'pl-copy-confirm', onClick: async (close) => {
        const { tp, copied } = await compute();
        if (!isYmd(start.value)) { err.textContent = 'Choose a new start date.'; start.focus(); return; }
        if (!copied.length) { err.textContent = 'There is nothing to copy for those dates.'; return; }
        const merged = cleanItems([...tp.items, ...copied]);
        const r = await savePlan(dst.value, { ...tp, items: merged }, { gasUrl });
        if (!r.ok) { err.textContent = `Could not save: ${r.error}`; return; }
        close();
        toast(`Copied ${copied.length} item${copied.length === 1 ? '' : 's'}`, { type: 'success' });
        if (r.notice) S.notice = r.notice;
        S.classId = dst.value; save(LAST_CLASS, S.classId);
        S.plan = r.data.plan; S.cursor = copied.map((i) => i.date).sort()[0];
        draw();
      } }],
    });
  }

  /* ------------------------------------------------------------ drawing */
  function draw({ focusId = '' } = {}) {
    if (!alive) return;
    const c = cls();
    const classSel = h('select', { class: 'select', 'aria-label': 'Class', dataset: { testid: 'pl-class' }, on: { change: () => selectClass(classSel.value) } },
      S.classes.map((x) => h('option', { value: x.id, selected: x.id === S.classId }, x.name + (x.period ? ` · Period ${x.period}` : ''))));
    const cal = calendar();
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Calendar view' }, ['month', 'week'].map((v) => h('button', { class: 'seg__btn', type: 'button', 'aria-pressed': String(S.view === v), dataset: { testid: `pl-view-${v}` },
      on: { click: () => { S.view = v; save('planner-view', v); draw(); } } }, v === 'month' ? 'Month' : 'Week')));
    const nav = h('div', { class: 'pl-nav', role: 'group', 'aria-label': 'Change period' },
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'aria-label': S.view === 'week' ? 'Previous week' : 'Previous month', dataset: { testid: 'pl-prev' }, on: { click: () => step(-1) } }, icon('left', { size: 16 })),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'pl-today' }, on: { click: () => { S.cursor = today; draw(); } } }, 'Today'),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'aria-label': S.view === 'week' ? 'Next week' : 'Next month', dataset: { testid: 'pl-next' }, on: { click: () => step(1) } }, icon('right', { size: 16 })),
      h('strong', { class: 'pl-label', dataset: { testid: 'pl-label' } }, cal.label));
    const pending = publishPlan(S.plan.items).toPublish.length;
    mount(toolbar, classSel, seg, nav, h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'pl-add' }, on: { click: () => openItemEditor(null, { date: S.view === 'week' ? S.cursor : (S.cursor.slice(0, 7) === today.slice(0, 7) ? today : `${S.cursor.slice(0, 7)}-01`) }) } }, icon('plus', { size: 14 }), 'Add item'),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'pl-holidays' }, on: { click: openHolidays } }, icon('calendar', { size: 14 }), 'Holidays'),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', dataset: { testid: 'pl-copy' }, on: { click: openCopy } }, icon('copy', { size: 14 }), 'Copy unit or year'),
      h('button', { class: 'btn btn--primary btn--sm', type: 'button', disabled: S.busy, dataset: { testid: 'pl-publish' }, on: { click: openPublish } }, icon('send', { size: 14 }), pending ? `Publish unit (${pending})` : 'Publish unit'));
    mount(body,
      S.notice ? h('p', { class: 'notice notice--info', dataset: { testid: 'pl-notice' } }, icon('info'), h('span', {}, S.notice)) : null,
      !c ? emptyState('user', 'No classes yet', 'Create a class first, then plan its units here.', 'pl-no-classes')
        : h('div', { class: 'stack' }, legend(), cal.el, !S.plan.items.length ? h('p', { class: 'pl-empty faint', dataset: { testid: 'pl-empty' } }, 'No items yet. Use Add item, or the plus button on a day.') : null));
    if (focusId) body.querySelector(`[data-id="${focusId}"]`)?.focus();
  }

  /* ------------------------------------------------------------ loading */
  async function selectClass(id) {
    S.classId = id; save(LAST_CLASS, id);
    status.textContent = '';
    const r = await getPlan(id, { gasUrl });
    if (!alive || S.classId !== id) return;
    S.notice = r.notice || '';
    S.plan = r.ok ? r.data.plan : { items: [], holidays: [] };
    if (!r.ok) toast(`Could not load the plan: ${r.error}`, { type: 'error' });
    await reconcile();
    const f = firstDate(S.plan.items);
    S.cursor = f && !S.plan.items.some((i) => i.date.slice(0, 7) === S.cursor.slice(0, 7)) ? f : S.cursor;
    draw();
  }
  // An item whose assignment was deleted in the Class Hub can be published again.
  async function reconcile() {
    if (!S.plan.items.some((i) => i.assignmentId)) return;
    let list = null;
    try { list = await assignmentsRes().get(); } catch { list = null; }
    if (!alive || !Array.isArray(list)) return;
    const ids = new Set(list.filter((a) => a.classId === S.classId).map((a) => a.id));
    if (S.plan.items.some((i) => i.assignmentId && !ids.has(i.assignmentId))) {
      setItems(S.plan.items.map((i) => (i.assignmentId && !ids.has(i.assignmentId) ? (({ assignmentId, ...rest }) => rest)(i) : i)));
      persist();
    }
  }

  const classesRes = resource('classes', { fetch: async () => {
    const r = await adminCall('listClasses', {}, { gasUrl });
    if (!r.ok) throw new Error(r.error || 'Request failed');
    return r.data.classes || [];
  } });
  (async () => {
    const settle = (p) => p.then((v) => v, () => null);
    const [classes, tests, hol] = await Promise.all([settle(classesRes.get()), settle(publishedTestsResource().get()), settle(getSchoolHolidays({ gasUrl }))]);
    if (!alive) return;
    if (!classes) { mount(body, h('p', { class: 'notice notice--error' }, icon('alert'), h('span', {}, 'Could not load your classes.'))); return; }
    S.classes = classes; S.tests = Array.isArray(tests) ? tests : [];
    if (hol && hol.ok) { S.events = hol.data.events; S.eventsOk = hol.data.available; }
    const saved = load(LAST_CLASS, '');
    S.classId = (classes.find((c) => c.id === saved) || classes[0] || {}).id || '';
    if (!S.classId) { draw(); return; }
    await selectClass(S.classId);
  })();
  return () => { alive = false; clearTimeout(saveTimer); };
}
