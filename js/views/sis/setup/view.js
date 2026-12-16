// ChemSIS Gradebook setup page (docs/old/v9-sis-ui-plan.md section 8.3): categories and weights, semesters (and which one this sheet is for),
// rules and the read-only letter scale. One Save changes button in a sticky footer; blocked while weights are not exactly 100 % or a
// semester date is wrong. Unsaved work is guarded on reload and on in-app navigation.
import { h, icon, openModal } from '../../../ui.js';
import { SCALE } from '../../../lib/sis/scale.js';
import { TERMS } from '../../../lib/sis/terms.js';
import { COPY } from '../copy.js';
import { shortDay } from '../route.js';
import { SETUP } from './copy.js';
import { weightBar } from './weightbar.js';
import { ecCard } from './ec-card.js';
import {
  GROUPS, toDraft, normalize, newCategory, move, canMove, setGroup, weightStatus, namesOk, toPayload, weightChanges, fmtHund, fmtHundShort,
  validateTerms, snapshot, changeCount,
} from './model.js';

let uid = 0;
const letterClass = (letter) => {
  const m = /^([A-F])([+-])?$/.exec(letter);
  return m ? `grade--${m[1].toLowerCase()}${m[2] === '+' ? '-plus' : m[2] ? '-minus' : ''}` : '';
};

export async function mount(root, ctx) {
  let alive = true;
  const wrap = h('div', { class: 'sis-setup', dataset: { testid: 'sis-setup' } });
  root.replaceChildren(wrap);
  const uses = new Map(); // categoryId -> assignments using it
  let saved = null; // { cats, terms, term, missingZero } as last loaded or saved
  let ecSettings = null, ecItems = []; // the Extra credit card saves on its own (sisSaveEc)
  let draft = null;
  let busy = false, statusMsg = '', statusKind = '';
  let pendingFocus = null; // () => void run after the next category repaint

  const cloneTerms = (list) => (list && list.length ? list : TERMS).map((t) => ({ id: t.id, label: t.label || t.id, start: t.start, end: t.end }));
  const fromSettings = (s) => ({ cats: toDraft(s.categories), terms: cloneTerms(s.terms), term: s.term === 's1' || s.term === 's2' ? s.term : '', missingZero: s.missingZero !== false });
  const copyState = (s) => ({ cats: s.cats.map((r) => ({ ...r })), terms: s.terms.map((t) => ({ ...t })), term: s.term, missingZero: s.missingZero });
  const isDirty = () => snapshot(draft) !== snapshot(saved);

  // ----- load -----
  async function load() {
    ctx.setStatus('loading');
    const [s, it] = await Promise.all([ctx.api('sisGetSettings'), ctx.api('sisGetItems')]);
    if (!alive) return;
    const bad = [s, it].find((r) => r.result !== 'success');
    if (bad) return bad.error === 'forbidden' ? ctx.setStatus('denied') : ctx.setStatus(bad.offline ? 'offline' : 'error', { retry: load });
    uses.clear();
    for (const i of it.items || []) if (i.categoryId) uses.set(i.categoryId, (uses.get(i.categoryId) || 0) + 1);
    saved = fromSettings(s.settings);
    draft = copyState(saved);
    ecSettings = s.settings; ecItems = it.items || [];
    statusMsg = ''; statusKind = '';
    ctx.setHeader({ title: SETUP.title, meta: SETUP.meta, actions: [] });
    build();
    ctx.setStatus('ready');
  }

  // ----- pieces that repaint in place -----
  const bar = weightBar();
  const catHost = h('div', { class: 'sis-setup__cats', dataset: { testid: 'sis-setup-cats' } });
  const weightMsg = h('p', { class: 'sis-setup__msg', role: 'status', dataset: { testid: 'sis-weights-msg' } });
  const termMsgs = h('ul', { class: 'sis-setup__checks', 'aria-label': SETUP.term.listLabel, dataset: { testid: 'sis-term-checks' } });
  const status = h('p', { class: 'cs-meta sis-setup__status', role: 'status', 'aria-live': 'polite', dataset: { testid: 'sis-setup-status' } });
  const why = h('p', { class: 'cs-meta sis-setup__why', id: 'sis-setup-why', dataset: { testid: 'sis-setup-why' } });
  const saveBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--primary', 'aria-describedby': 'sis-setup-why', dataset: { testid: 'sis-setup-save' }, on: { click: () => onSave() } }, SETUP.footer.save);
  const discardBtn = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', dataset: { testid: 'sis-setup-discard' }, on: { click: () => onDiscard() } }, SETUP.footer.discard);
  const dateInputs = new Map(); // `${termId}:start|end` -> input

  const termProblems = () => validateTerms(draft.terms);
  const reason = () => {
    const st = weightStatus(draft.cats);
    if (st.state === 'invalid') return SETUP.footer.whyWeightBad;
    if (st.state !== 'exact') return SETUP.footer.whyWeights;
    if (!namesOk(draft.cats)) return SETUP.footer.whyNames;
    if (termProblems().errors.length) return SETUP.footer.whyDates;
    return '';
  };

  function paintMeter() {
    const st = weightStatus(draft.cats);
    bar.update(draft.cats, st);
    weightMsg.className = `sis-setup__msg${st.state === 'exact' || st.state === 'invalid' ? '' : ' sis-setup__msg--bad'}`;
    weightMsg.textContent = st.state === 'under' ? COPY.weightsShort(`${fmtHund(st.total)}%`, `${fmtHund(st.diff)}%`)
      : st.state === 'over' ? COPY.weightsOver(`${fmtHund(st.total)}%`, `${fmtHund(-st.diff)}%`) : '';
    draft.cats.forEach((r, i) => {
      const inp = catHost.querySelector(`[data-cat="${r.id}"] .sis-setup__weight`);
      if (inp) { const bad = Number.isNaN(st.hund[i]); inp.setAttribute('aria-invalid', String(bad)); }
    });
  }

  const dayText = (iso) => shortDay(iso);
  function paintTerms() {
    const { errors, warnings } = termProblems();
    const line = (kind, text) => h('li', { class: `sis-setup__check sis-setup__check--${kind}`, dataset: { testid: `sis-term-${kind}` } },
      icon(kind === 'error' ? 'alert' : 'info', { size: 16 }), h('span', {}, h('strong', {}, kind === 'error' ? SETUP.term.errorPrefix : SETUP.term.warnPrefix), ' ', text));
    termMsgs.replaceChildren(
      ...errors.map((e) => line('error', e.kind === 'overlap' ? COPY.termOverlap(e.a, e.b, dayText(e.date)) : e.kind === 'order' ? SETUP.term.order(e.label) : SETUP.term.missing(e.label))),
      ...warnings.map((w) => line('warning', COPY.termGap(`${dayText(w.from)} – ${dayText(w.to)}`))));
    termMsgs.hidden = !errors.length && !warnings.length;
    for (const t of draft.terms) {
      const bad = errors.some((e) => e.id === t.id || (e.kind === 'overlap' && (e.a === t.label || e.b === t.label)));
      for (const k of ['start', 'end']) dateInputs.get(`${t.id}:${k}`)?.setAttribute('aria-invalid', String(bad));
    }
  }

  function paintFooter() {
    const dirty = isDirty();
    const why1 = reason();
    saveBtn.disabled = busy || !dirty || !!why1;
    discardBtn.disabled = busy || !dirty;
    why.textContent = dirty ? why1 : '';
    why.hidden = !(dirty && why1);
    status.dataset.kind = statusKind;
    status.textContent = busy ? SETUP.footer.saving : statusMsg || (dirty ? SETUP.footer.dirty(changeCount(saved, draft)) : '');
  }

  function refresh() { paintMeter(); paintTerms(); paintFooter(); }

  // ----- categories card -----
  function paintCats() {
    const rows = draft.cats;
    const total = rows.length;
    const groups = [];
    for (const r of rows) { let g = groups.find((x) => x.name === r.group); if (!g) { g = { name: r.group, rows: [] }; groups.push(g); } g.rows.push(r); }
    const rowEl = (r) => {
      const n = rows.indexOf(r);
      const label = r.name.trim() || SETUP.categories.anyName;
      const used = uses.get(r.id) || 0;
      const nameId = `sis-cat-name-${r.id}`;
      const opts = [...GROUPS, ...(r.group && !GROUPS.includes(r.group) ? [r.group] : [])];
      const up = h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm sis-setup__icon', 'aria-label': SETUP.categories.moveUp(label), disabled: !canMove(rows, r.id, -1), dataset: { testid: 'sis-cat-up' },
        on: { click: () => { draft.cats = move(draft.cats, r.id, -1); pendingFocus = () => focusMove(r.id, 'up', 'down'); changed(true); } } }, icon('up', { size: 16 }));
      const down = h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm sis-setup__icon', 'aria-label': SETUP.categories.moveDown(label), disabled: !canMove(rows, r.id, 1), dataset: { testid: 'sis-cat-down' },
        on: { click: () => { draft.cats = move(draft.cats, r.id, 1); pendingFocus = () => focusMove(r.id, 'down', 'up'); changed(true); } } }, icon('down', { size: 16 }));
      const reasonId = `sis-cat-why-${r.id}`;
      const del = h('button', { type: 'button', class: 'cs-btn cs-btn--ghost cs-btn--sm sis-setup__icon', 'aria-label': SETUP.categories.remove(label), disabled: used > 0, title: used > 0 ? SETUP.categories.inUse(label, used) : null,
        'aria-describedby': used > 0 ? reasonId : null, dataset: { testid: 'sis-cat-delete' },
        on: { click: () => { draft.cats = draft.cats.filter((x) => x.id !== r.id); pendingFocus = () => (catHost.querySelector('[data-testid="sis-cat-add"]'))?.focus(); changed(true); } } }, icon('trash', { size: 16 }));
      const nameInput = h('input', { class: 'cs-input sis-setup__name', id: nameId, type: 'text', value: r.name, maxlength: '80', autocomplete: 'off', 'aria-label': SETUP.categories.name, dataset: { testid: 'sis-cat-name' },
        on: { input: () => { r.name = nameInput.value; nameInput.setAttribute('aria-invalid', String(!r.name.trim())); relabel(); refresh(); } } });
      nameInput.setAttribute('aria-invalid', String(!r.name.trim() && r.name !== ''));
      const groupSel = h('select', { class: 'cs-select sis-setup__group', 'aria-label': SETUP.categories.group, dataset: { testid: 'sis-cat-group' },
        on: { change: () => { draft.cats = setGroup(draft.cats, r.id, groupSel.value); pendingFocus = () => catHost.querySelector(`[data-cat="${r.id}"] .sis-setup__group`)?.focus(); changed(true); } } },
      ...opts.map((g) => h('option', { value: g, selected: g === r.group }, g)), h('option', { value: '', selected: r.group === '' }, SETUP.categories.groupNone));
      const weight = h('input', { class: 'cs-input sis-setup__weight cs-num', type: 'number', inputmode: 'decimal', step: '0.5', min: '0', max: '100', value: r.weightText, 'aria-label': `${SETUP.categories.weight}: ${label}`, dataset: { testid: 'sis-cat-weight' },
        on: { input: () => { r.weightText = weight.value; refresh(); }, blur: () => { /* keep exactly what was typed; 2 decimals shown on reload */ } } });
      const relabel = () => {
        const now = r.name.trim() || SETUP.categories.anyName;
        up.setAttribute('aria-label', SETUP.categories.moveUp(now));
        down.setAttribute('aria-label', SETUP.categories.moveDown(now));
        del.setAttribute('aria-label', SETUP.categories.remove(now));
        weight.setAttribute('aria-label', `${SETUP.categories.weight}: ${now}`);
      };
      return h('fieldset', { class: 'sis-setup__row', dataset: { cat: r.id, testid: 'sis-cat-row' } },
        h('legend', { class: 'sr-only' }, SETUP.categories.legend(n + 1, total)),
        h('div', { class: 'sis-setup__cell sis-setup__cell--name' }, nameInput),
        h('div', { class: 'sis-setup__cell sis-setup__cell--meta' }, groupSel, h('span', { class: 'sis-setup__weightwrap' }, weight, h('span', { class: 'sis-setup__unit', 'aria-hidden': 'true' }, '%'))),
        h('div', { class: 'sis-setup__cell sis-setup__cell--actions' }, up, down, del),
        used > 0 ? h('span', { class: 'sr-only', id: reasonId }, SETUP.categories.inUse(label, used)) : null);
    };
    const sections = groups.map((g) => h('section', { class: 'sis-setup__group-sec', 'aria-label': g.name || SETUP.categories.sectionNone },
      h('h3', { class: 'sis-setup__grouphead' }, g.name || SETUP.categories.sectionNone), ...g.rows.map(rowEl)));
    const add = h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', dataset: { testid: 'sis-cat-add' },
      on: { click: () => { const c = newCategory(); c.name = ''; draft.cats = normalize([...draft.cats, c]); pendingFocus = () => catHost.querySelector(`[data-cat="${c.id}"] .sis-setup__name`)?.focus(); changed(true); } } }, icon('plus', { size: 16 }), SETUP.categories.add);
    catHost.replaceChildren(...(sections.length ? sections : [h('p', { class: 'cs-meta' }, SETUP.categories.empty)]), add);
  }
  function focusMove(id, same, other) {
    const row = catHost.querySelector(`[data-cat="${id}"]`);
    const a = row?.querySelector(`[data-testid="sis-cat-${same}"]`);
    (a && !a.disabled ? a : row?.querySelector(`[data-testid="sis-cat-${other}"]`))?.focus();
  }
  function changed(structural) {
    if (structural) { paintCats(); }
    statusMsg = ''; statusKind = '';
    refresh();
    const f = pendingFocus; pendingFocus = null; f?.();
  }

  // ----- semesters card -----
  function termCard() {
    const name = 'sis-setup-term';
    const opt = (value, label) => {
      const id = `sis-term-opt-${value || 'auto'}-${++uid}`;
      const input = h('input', { type: 'radio', name, id, value, checked: draft.term === value, dataset: { testid: `sis-term-${value || 'auto'}` },
        on: { change: () => { draft.term = value; statusMsg = ''; refresh(); } } });
      return h('label', { class: 'sis-setup__radio', for: id }, input, h('span', {}, label));
    };
    const picker = h('fieldset', { class: 'sis-setup__picker', dataset: { testid: 'sis-term-picker' } },
      h('legend', { class: 'sis-setup__legend' }, SETUP.term.pickerLegend),
      h('div', { class: 'sis-setup__radios' }, opt('s1', SETUP.term.s1), opt('s2', SETUP.term.s2), opt('', SETUP.term.auto)),
      h('p', { class: 'cs-meta' }, SETUP.term.help), h('p', { class: 'cs-meta' }, SETUP.term.autoNote));
    dateInputs.clear();
    const row = (t) => {
      const mk = (k, label) => {
        const id = `sis-term-${t.id}-${k}-${++uid}`;
        const inp = h('input', { class: 'cs-input sis-setup__date', type: 'date', id, value: t[k], 'aria-label': label, dataset: { testid: `sis-term-${t.id}-${k}` },
          on: { input: () => { t[k] = inp.value; statusMsg = ''; refresh(); } } });
        dateInputs.set(`${t.id}:${k}`, inp);
        return inp;
      };
      return h('div', { class: 'sis-setup__termrow', role: 'group', 'aria-label': t.label },
        h('span', { class: 'sis-setup__termname' }, t.label), mk('start', SETUP.term.start(t.label)), h('span', { class: 'sis-setup__to', 'aria-hidden': 'true' }, '–'), mk('end', SETUP.term.end(t.label)));
    };
    return card('semesters', picker, h('div', { class: 'sis-setup__terms', dataset: { testid: 'sis-term-rows' } }, ...draft.terms.map(row)), termMsgs);
  }

  // ----- rules card -----
  function rulesCard() {
    const id = `sis-missing-zero-${++uid}`;
    const sw = h('input', { type: 'checkbox', id, checked: draft.missingZero, role: 'switch', dataset: { testid: 'sis-missing-zero' }, on: { change: () => { draft.missingZero = sw.checked; statusMsg = ''; refresh(); } } });
    const rows = SCALE.map((b, i) => {
      const prev = i ? SCALE[i - 1].min : null;
      const range = i === 0 ? SETUP.rules.rangeTop(b.min) : b.min === -Infinity ? SETUP.rules.rangeBottom(prev) : SETUP.rules.rangeMid(b.min, prev);
      return h('tr', { dataset: { testid: 'sis-scale-row' } }, h('th', { scope: 'row' }, h('span', { class: `grade ${letterClass(b.letter)}`, 'data-grade': b.letter, 'aria-hidden': 'true' }), h('span', { class: 'sr-only' }, b.letter)), h('td', { class: 'cs-num' }, range));
    });
    return card('rules',
      h('div', { class: 'sis-setup__switch' }, sw, h('label', { for: id }, h('span', { class: 'sis-setup__switchlabel' }, SETUP.rules.missingZero), h('span', { class: 'cs-meta' }, SETUP.rules.missingZeroHelp))),
      h('div', { class: 'sis-setup__scale' }, h('h3', { class: 'sis-setup__grouphead' }, SETUP.rules.scaleTitle),
        h('table', { class: 'cs-table sis-setup__scaletable', dataset: { testid: 'sis-scale-table' } }, h('caption', { class: 'sr-only' }, SETUP.rules.scaleCaption),
          h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, SETUP.rules.colLetter), h('th', { scope: 'col' }, SETUP.rules.colRange))), h('tbody', {}, ...rows)),
        h('p', { class: 'cs-meta' }, SETUP.rules.scaleNote)));
  }

  function card(key, ...children) {
    const hid = `sis-setup-h-${key}`;
    return h('section', { class: 'cs-card sis-setup__card', 'aria-labelledby': hid, dataset: { testid: `sis-setup-${key}` } },
      h('div', { class: 'sis-setup__cardhead' }, h('h2', { class: 'sis-setup__title', id: hid }, SETUP.cards[key].title), h('p', { class: 'cs-meta' }, SETUP.cards[key].body)), ...children);
  }

  function build() {
    const catCard = card('categories', h('div', { class: 'sis-setup__meter' }, bar.el, h('div', { class: 'sis-setup__totalrow' }, h('span', { class: 'cs-meta' }, SETUP.meter.totalLabel), bar.total), weightMsg), catHost);
    const footer = h('div', { class: 'sis-setup__footer', dataset: { testid: 'sis-setup-footer' } }, h('div', { class: 'sis-setup__footmsg' }, status, why), h('div', { class: 'sis-setup__footbtns' }, discardBtn, saveBtn));
    const ec = ecCard({ settings: ecSettings, items: ecItems, api: ctx.api, onSaved: (st) => { ecSettings = st; } });
    wrap.replaceChildren(catCard, termCard(), rulesCard(), ec, footer);
    paintCats();
    refresh();
  }

  // ----- save / discard -----
  async function onSave() {
    if (busy || saveBtn.disabled) return;
    const changes = weightChanges(saved.cats, draft.cats);
    if (changes.length) {
      const counts = await studentCounts();
      if (!alive) return;
      const ok = await new Promise((resolve) => {
        let answered = false;
        const done = (v, close) => { answered = true; resolve(v); close?.(); };
        openModal({ title: SETUP.impact.title, testid: 'sis-impact-dialog',
          body: h('div', {}, h('p', {}, SETUP.impact.lead(counts)),
            h('ul', { class: 'sis-setup__impact' }, ...changes.slice(0, 3).map((c) => h('li', {}, SETUP.impact.line(c.name || SETUP.categories.anyName, fmtHundShort(c.from), fmtHundShort(c.to)))))),
          actions: [
            { label: SETUP.impact.cancel, variant: 'ghost', testid: 'sis-impact-cancel', onClick: (close) => done(false, close) },
            { label: SETUP.impact.confirm, variant: 'primary', testid: 'sis-impact-confirm', autofocus: true, onClick: (close) => done(true, close) },
          ], onClose: () => { if (!answered) resolve(false); } });
      });
      if (!ok) return;
    }
    busy = true; statusMsg = ''; paintFooter();
    const r = await ctx.api('sisSaveGradebook', { categories: toPayload(draft.cats), terms: draft.terms.map((t) => ({ id: t.id, label: t.label, start: t.start, end: t.end })), term: draft.term, missingZero: draft.missingZero });
    if (!alive) return;
    busy = false;
    if (r.result === 'success') {
      ctx.api.forget?.();
      saved = fromSettings(r.settings || {});
      draft = copyState(saved);
      statusMsg = SETUP.footer.saved; statusKind = 'ok';
      build();
      ctx.setHeader({ meta: COPY.weightsSaved });
      return;
    }
    statusKind = 'error';
    statusMsg = r.offline ? SETUP.footer.failed : ({ terms_invalid: SETUP.footer.termsInvalid, weights_not_100: SETUP.footer.weightsInvalid, bad_request: SETUP.footer.badRequest, forbidden: SETUP.footer.forbidden })[r.error] || SETUP.footer.failed;
    paintFooter();
  }

  async function studentCounts() {
    const r = await ctx.api('sisHome');
    return r.result === 'success' ? (r.classes || []).map((c) => Number(c.students) || 0).filter((n) => n > 0) : [];
  }

  function confirm(copy) {
    return new Promise((resolve) => {
      let answered = false;
      const done = (v, close) => { answered = true; resolve(v); close?.(); };
      openModal({ title: copy.title, body: copy.body, testid: 'sis-confirm-dialog',
        actions: [
          { label: copy.cancel, variant: 'ghost', testid: 'sis-confirm-cancel', autofocus: true, onClick: (close) => done(false, close) },
          { label: copy.confirm, variant: 'primary', testid: 'sis-confirm-ok', onClick: (close) => done(true, close) },
        ], onClose: () => { if (!answered) resolve(false); } });
    });
  }

  async function onDiscard() {
    if (!isDirty() || busy) return;
    if (!(await confirm(COPY.discardConfirm(changeCount(saved, draft))))) return;
    draft = copyState(saved);
    statusMsg = ''; statusKind = '';
    build();
  }

  // ----- unsaved-changes guard -----
  const onBeforeUnload = (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } };
  const onClickCapture = (e) => {
    if (!alive || !draft || !isDirty() || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (!a || wrap.contains(a) || a.target === '_blank' || a.getAttribute('href').startsWith('#')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    confirm({ title: SETUP.leave.title, body: SETUP.leave.body(changeCount(saved, draft)), confirm: SETUP.leave.confirm, cancel: SETUP.leave.cancel }).then((leave) => {
      if (!leave || !alive) return;
      draft = copyState(saved); // nothing left to guard; the click goes through
      a.click();
    });
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  document.addEventListener('click', onClickCapture, true);

  ctx.onChange(() => {}); // the setup is the same for every class: nothing to reload
  await load();
  return () => {
    alive = false;
    window.removeEventListener('beforeunload', onBeforeUnload);
    document.removeEventListener('click', onClickCapture, true);
  };
}
