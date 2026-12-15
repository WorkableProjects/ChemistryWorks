// "Import from ChemWorks" (9.1): bring any published ChemWorks test into ChemSIS for chosen classes, whether or not it is assigned to a
// class in ChemWorks. Scores stay live: they are read from ChemWorks submissions, never copied. Backend: sisCwTests (the list),
// sisImportTests { codes, classIds, categoryId?, dueAt? }.
import { h, openModal, toast } from '../../../ui.js';
import { ASSIGN } from './copy.js';

const T = ASSIGN.import;

/** @param ctx  page ctx (api, classes)  @param opts { classId, settings, onDone } */
export function openImportDialog(ctx, { classId = '', settings = null, onDone = null } = {}) {
  const classes = ctx.classes || [];
  const cats = ((settings || {}).categories || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const uid = Math.random().toString(36).slice(2, 7);
  const id = (k) => `imp-${k}-${uid}`;
  const pick = new Set();
  const forClasses = new Set(classId ? [classId] : classes.slice(0, 1).map((c) => c.id));
  let tests = null, q = '', busy = false;

  const err = h('p', { class: 'field-error', role: 'alert', dataset: { testid: 'sis-import-error' } });
  const list = h('ul', { class: 'sis-import__list', 'aria-label': T.listLabel, dataset: { testid: 'sis-import-list' } }, h('li', { class: 'cs-meta' }, T.loading));
  const count = h('p', { class: 'cs-meta', role: 'status', dataset: { testid: 'sis-import-count' } });
  const search = h('input', { type: 'search', class: 'input', id: id('q'), placeholder: T.search, autocomplete: 'off', dataset: { testid: 'sis-import-search' }, on: { input: () => { q = search.value.trim().toLowerCase(); paint(); } } });
  const category = h('select', { class: 'select', id: id('cat'), dataset: { testid: 'sis-import-category' } }, h('option', { value: '' }, T.categoryLater), ...cats.map((c) => h('option', { value: c.id }, c.name)));
  const due = h('input', { type: 'date', class: 'input', id: id('due'), dataset: { testid: 'sis-import-due' } });
  const classBoxes = h('div', { class: 'sis-import__classes', role: 'group', 'aria-labelledby': id('cls') }, ...classes.map((c) => {
    const cid = id(`c-${c.id}`);
    const box = h('input', { type: 'checkbox', id: cid, checked: forClasses.has(c.id), dataset: { testid: 'sis-import-class', classId: c.id },
      on: { change: () => { if (box.checked) forClasses.add(c.id); else forClasses.delete(c.id); paint(); } } });
    return h('label', { class: 'sis-import__check', for: cid }, box, h('span', {}, c.period ? `${c.name} · ${T.period(c.period)}` : c.name));
  }));
  const save = h('button', { type: 'button', class: 'btn btn--primary', dataset: { testid: 'sis-import-save' }, on: { click: () => submit() } }, T.save(0));
  const cancel = h('button', { type: 'button', class: 'btn btn--ghost', dataset: { testid: 'sis-import-cancel' }, on: { click: () => modal.close() } }, T.cancel);

  const body = h('div', { class: 'sis-import', dataset: { testid: 'sis-import-form' } },
    h('p', { class: 'field__hint' }, T.lead),
    h('div', { class: 'field' }, h('label', { class: 'field__label', for: id('q') }, T.searchLabel), search),
    list, count,
    h('div', { class: 'field' }, h('span', { class: 'field__label', id: id('cls') }, T.classes), classBoxes),
    h('div', { class: 'sis-itemdlg__dates' },
      h('div', { class: 'field' }, h('label', { class: 'field__label', for: id('cat') }, T.category), category),
      h('div', { class: 'field' }, h('label', { class: 'field__label', for: id('due') }, T.due), due, h('span', { class: 'field__hint' }, T.dueHint))),
    err,
    h('div', { class: 'modal__actions' }, cancel, save));

  const shown = () => (tests || []).filter((t) => !q || t.title.toLowerCase().includes(q) || t.code.toLowerCase().includes(q));
  const inAll = (t) => [...forClasses].every((c) => t.classIds.includes(c));

  function paint() {
    if (tests) {
      const rows = shown();
      list.replaceChildren(...(rows.length ? rows.map((t) => {
        const cid = id(`t-${t.code}`);
        const already = forClasses.size > 0 && inAll(t);
        const box = h('input', { type: 'checkbox', id: cid, checked: pick.has(t.code), disabled: already, dataset: { testid: 'sis-import-test', code: t.code },
          on: { change: () => { if (box.checked) pick.add(t.code); else pick.delete(t.code); paint(); } } });
        const where = t.classIds.length ? T.inClasses(t.classIds.map((c) => (classes.find((x) => x.id === c) || {}).name || c).join(', ')) : T.notInChemSis;
        return h('li', { class: 'sis-import__row' }, box, h('label', { for: cid, class: 'sis-import__label' },
          h('span', { class: 'sis-import__title' }, t.title),
          h('span', { class: 'cs-meta' }, [t.code, T.points(t.points), already ? T.already : where].filter(Boolean).join(' · '))));
      }) : [h('li', { class: 'cs-meta' }, tests.length ? T.noMatch : T.none)]));
    }
    for (const c of [...pick]) { const t = (tests || []).find((x) => x.code === c); if (t && inAll(t)) pick.delete(c); }
    count.textContent = T.chosen(pick.size);
    save.textContent = busy ? T.saving : T.save(pick.size);
    save.disabled = busy || !pick.size || !forClasses.size;
  }

  async function load() {
    const r = await ctx.api('sisCwTests');
    if (r && r.result === 'success') { tests = r.tests || []; paint(); return; }
    list.replaceChildren(h('li', { class: 'cs-meta' }, T.failed));
  }

  async function submit() {
    if (busy || !pick.size || !forClasses.size) return;
    busy = true; err.textContent = ''; paint();
    const r = await ctx.api('sisImportTests', { codes: [...pick], classIds: [...forClasses], categoryId: category.value, dueAt: due.value });
    busy = false;
    if (!r || r.result !== 'success') { err.textContent = r && r.error === 'forbidden' ? T.forbidden : T.saveFailed; paint(); return; }
    ctx.api.forget?.();
    modal.close();
    toast(T.done(r.items.length), { type: 'success' });
    onDone?.(r.items);
  }

  const modal = openModal({ title: T.title, body, actions: [], testid: 'sis-import-dialog' });
  modal.el.classList.add('sis-item-modal');
  paint();
  load();
  requestAnimationFrame(() => requestAnimationFrame(() => search.focus()));
  return modal;
}
