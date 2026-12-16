// Manual assignment dialog (docs/old/v9-sis-ui-plan.md section 8.4): add or edit an assignment made by hand, and delete one.
// openItemDialog(ctx, { item?, settings, onDone? }) -> modal. A linked (ChemWorks) item opens with its title, points and dates locked (they come
// from ChemWorks): only its category and, while extra credit is on, Counts toward extra credit can change.
// openDeleteItem(ctx, { item, onDone? }). Backend: sisSaveItem { item }, sisDeleteItem { id }. Both fire onDone() after a save so the page reloads.
// openLinkItem(ctx, { item, linked, onDone? }): merge a hand-made item into a ChemWorks item (sisLinkItem { id, cwKey }).
import { h, openModal, toast } from '../../../ui.js';
import { ASSIGN } from './copy.js';
import { TITLE_MAX, emptyForm, formFor, validateForm, itemPayload } from './model.js';

const D = ASSIGN.dialog;

export function openItemDialog(ctx, { item = null, settings = null, onDone = null } = {}) {
  const cats = ((settings || ctx.settings || {}).categories || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const form = item ? formFor(item) : emptyForm();
  const linked = !!item && item.source === 'cw';
  const imported = linked && Array.isArray(item.classIds) && item.classIds.length > 0;
  const ecOn = !!(((settings || ctx.settings || {}).ec || {}).enabled);
  const touched = new Set();
  let busy = false;
  const uid = Math.random().toString(36).slice(2, 7);
  const id = (k) => `item-${k}-${uid}`;

  const errEl = (k) => h('p', { class: 'field-error', id: id(`${k}-err`), dataset: { testid: `sis-item-error-${k}` } });
  const errs = { title: errEl('title'), points: errEl('points'), order: errEl('order') };
  const formErr = h('p', { class: 'field-error', role: 'alert', dataset: { testid: 'sis-item-error' } });

  const title = h('input', { type: 'text', class: 'input', id: id('title'), maxlength: String(TITLE_MAX + 20), autocomplete: 'off', value: form.title, required: true, 'aria-describedby': id('title-err'), dataset: { testid: 'sis-item-title' },
    on: { input: () => { form.title = title.value; sync(); }, blur: () => { touched.add('title'); sync(); } } });
  const category = h('select', { class: 'select', id: id('category'), dataset: { testid: 'sis-item-category' }, on: { change: () => { form.categoryId = category.value; } } },
    h('option', { value: '' }, D.categoryNone), ...cats.map((c) => h('option', { value: c.id }, c.name)));
  category.value = form.categoryId;
  const points = h('input', { type: 'text', inputmode: 'decimal', class: 'input sis-itemdlg__num', id: id('points'), autocomplete: 'off', value: form.points, 'aria-describedby': `${id('points-hint')} ${id('points-err')}`, dataset: { testid: 'sis-item-points' },
    on: { input: () => { form.points = points.value; sync(); }, blur: () => { touched.add('points'); sync(); } } });
  const assigned = h('input', { type: 'date', class: 'input', id: id('assigned'), value: form.assignedAt, dataset: { testid: 'sis-item-assigned' }, on: { change: () => { form.assignedAt = assigned.value; touched.add('order'); sync(); } } });
  const due = h('input', { type: 'date', class: 'input', id: id('due'), value: form.dueAt, 'aria-describedby': id('order-err'), dataset: { testid: 'sis-item-due' }, on: { change: () => { form.dueAt = due.value; touched.add('order'); sync(); } } });
  const released = h('input', { type: 'checkbox', role: 'switch', checked: form.released, 'aria-describedby': id('released-hint'), dataset: { testid: 'sis-item-released' }, on: { change: () => { form.released = released.checked; } } });
  const ecHint = h('span', { class: 'field__hint', id: id('ec-hint') });
  const ecBox = h('input', { type: 'checkbox', role: 'switch', checked: form.ecCounts, 'aria-describedby': id('ec-hint'), dataset: { testid: 'sis-item-ec' }, on: { change: () => { form.ecCounts = ecBox.checked; } } });
  const paintEc = () => { const zero = !(Number(String(form.points).trim()) > 0); ecBox.disabled = zero; ecHint.textContent = zero ? D.ecCountsZero : D.ecCountsHint; };
  if (linked) for (const el of imported ? [title, points, released] : [title, points, assigned, due, released]) el.disabled = true;

  const field = (key, label, control, extra = []) => h('div', { class: 'field' }, h('label', { class: 'field__label', for: id(key) }, label), control, ...extra);
  const cancel = h('button', { type: 'button', class: 'btn btn--ghost', dataset: { testid: 'sis-item-cancel' }, on: { click: () => modal.close() } }, D.cancel);
  const save = h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'sis-item-save' }, on: { click: () => submit() } }, item ? D.save : D.add);

  const body = h('form', { class: 'sis-itemdlg', novalidate: true, dataset: { testid: 'sis-item-form' }, on: { submit: (e) => { e.preventDefault(); submit(); } } },
    field('title', D.title, title, [errs.title]),
    field('category', D.category, category),
    field('points', D.points, points, [h('span', { class: 'field__hint', id: id('points-hint') }, D.pointsHint), errs.points]),
    h('div', { class: 'sis-itemdlg__dates' }, field('assigned', `${D.assigned} (${D.optional})`, assigned), field('due', `${D.due} (${D.optional})`, due)),
    errs.order,
    h('div', { class: 'field' }, h('label', { class: 'switch' }, released, h('span', {}, D.released)), h('span', { class: 'field__hint', id: id('released-hint') }, D.releasedHint)),
    ecOn ? h('div', { class: 'field', dataset: { testid: 'sis-item-ec-field' } }, h('label', { class: 'switch' }, ecBox, h('span', {}, D.ecCounts)), ecHint) : null,
    linked ? h('p', { class: 'field__hint sis-itemdlg__note', dataset: { testid: 'sis-item-linkednote' } }, imported ? D.importedNote : D.linkedNote) : null,
    item ? null : h('p', { class: 'field__hint sis-itemdlg__note', dataset: { testid: 'sis-item-linknote' } }, D.linkNote),
    formErr,
    h('div', { class: 'modal__actions' }, cancel, save));

  function sync(showAll = false) {
    paintEc();
    const v = validateForm(form);
    const show = (k) => (showAll || touched.has(k) || (k === 'order' && touched.has('order'))) && v.errors[k];
    for (const k of ['title', 'points', 'order']) errs[k].textContent = show(k) ? D.errors[v.errors[k]] : '';
    title.setAttribute('aria-invalid', show('title') ? 'true' : 'false');
    points.setAttribute('aria-invalid', show('points') ? 'true' : 'false');
    due.setAttribute('aria-invalid', show('order') ? 'true' : 'false');
    save.disabled = busy;
    save.textContent = busy ? D.saving : (item ? D.save : D.add);
    save.setAttribute('aria-busy', busy ? 'true' : 'false');
    return v;
  }

  async function submit() {
    if (busy) return;
    const v = sync(true);
    if (!v.ok && !linked) {
      const first = v.errors.title ? title : v.errors.points ? points : due;
      first.focus();
      return;
    }
    busy = true; formErr.textContent = ''; sync();
    const r = await ctx.api('sisSaveItem', { item: itemPayload(form, item) });
    busy = false;
    if (!r || r.result !== 'success') {
      formErr.textContent = r && r.error === 'forbidden' ? D.forbidden : D.saveFailed;
      sync();
      return;
    }
    ctx.api.forget?.();
    modal.close();
    toast(item ? D.saved(r.item.title) : D.added(r.item.title), { type: 'success' });
    onDone?.(r.item);
  }

  const modal = openModal({ title: item ? D.editTitle : D.addTitle, body, actions: [], testid: 'sis-item-dialog' });
  modal.el.classList.add('sis-item-modal');
  sync();
  requestAnimationFrame(() => requestAnimationFrame(() => (linked ? category : title).focus()));
  return modal;
}

/** Confirm, then delete a manual item and its scores. */
export function openDeleteItem(ctx, { item, scores = 0, onDone = null } = {}) {
  const T = ASSIGN.del;
  const err = h('p', { class: 'field-error', role: 'alert', dataset: { testid: 'sis-delete-error' } });
  let busy = false;
  const modal = openModal({
    title: T.title, testid: 'sis-delete-dialog',
    body: h('div', {}, h('p', {}, T.body(item.title, scores)), err),
    actions: [
      { label: T.cancel, variant: 'ghost', testid: 'sis-delete-cancel', autofocus: true },
      { label: T.confirm, variant: 'danger', testid: 'sis-delete-confirm', onClick: async () => {
        if (busy) return;
        busy = true;
        const r = await ctx.api('sisDeleteItem', { id: item.id });
        busy = false;
        if (!r || r.result !== 'success') { err.textContent = T.failed; return; }
        ctx.api.forget?.();
        modal.close();
        toast(T.done(item.title, r.scoresRemoved || 0), { type: 'success' });
        onDone?.(r);
      } },
    ],
  });
  return modal;
}

/** Pick a ChemWorks item and merge a hand-made item into it. linked = [{ id, title, cwKey }]. */
export function openLinkItem(ctx, { item, linked = [], onDone = null } = {}) {
  const T = ASSIGN.link;
  const uid = Math.random().toString(36).slice(2, 7);
  const err = h('p', { class: 'field-error', role: 'alert', dataset: { testid: 'sis-link-error' } });
  const sel = h('select', { class: 'select', id: `link-pick-${uid}`, dataset: { testid: 'sis-link-pick' } }, ...linked.map((x) => h('option', { value: x.cwKey }, x.title)));
  let busy = false;
  const modal = openModal({
    title: T.title, testid: 'sis-link-dialog',
    body: h('div', {}, h('p', {}, T.body(item.title)),
      linked.length ? h('div', { class: 'field' }, h('label', { class: 'field__label', for: `link-pick-${uid}` }, T.pick), sel) : h('p', {}, T.none), err),
    actions: [
      { label: T.cancel, variant: 'ghost', testid: 'sis-link-cancel', autofocus: !linked.length },
      ...(linked.length ? [{ label: T.confirm, variant: 'primary', testid: 'sis-link-confirm', onClick: async () => {
        if (busy) return;
        busy = true;
        const r = await ctx.api('sisLinkItem', { id: item.id, cwKey: sel.value });
        busy = false;
        if (!r || r.result !== 'success') { err.textContent = T.failed; return; }
        ctx.api.forget?.();
        modal.close();
        toast(T.done(item.title, r.item.title, r.moved || 0), { type: 'success' });
        onDone?.(r);
      } }] : []),
    ],
  });
  return modal;
}
