// Chem Scheduler volunteer hours (#76): hours per tutor per month and semester from sessions where a student came, a CSV export
// and a printable certificate. env is the object admin.js passes to the program pages (see program.js).
// Contract testids: csp-hours, csp-hours-tutor, csp-hours-period, csp-hours-csv, csp-hours-cert, csp-cert, csp-cert-print.

import { h, mount, icon } from '../../ui.js';
import { fmtWhen, fmtTime } from '../../lib/cs-time.js';
import { fmtHours, monthLabel, hoursCsv, rowsBetween, sumMinutes } from '../../lib/cs-program.js';

const lc = (s) => String(s || '').toLowerCase();

function download(name, text, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name, hidden: true });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** From and to (yyyy-mm-dd) for a period choice: 'semester', 'all' or 'YYYY-MM'. */
export function periodRange(choice, semesterStart) {
  if (choice === 'all') return { from: '', to: '', label: 'All time' };
  if (/^\d{4}-\d{2}$/.test(choice)) {
    const [y, m] = choice.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return { from: `${choice}-01`, to: `${choice}-${String(last).padStart(2, '0')}`, label: monthLabel(choice) };
  }
  return { from: semesterStart || '', to: '', label: 'This semester' };
}

/** The certificate overlay: fixed on screen, the only thing printed. */
export function openCertificate(env, tutor, range, rows, ownerName) {
  const total = sumMinutes(rows);
  const today = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  const host = h('div', { class: 'csp-cert-host', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Volunteer hours certificate', dataset: { testid: 'csp-cert' } },
    h('div', { class: 'csp-cert-bar' },
      h('button', { type: 'button', class: 'cs-btn cs-btn--primary', dataset: { testid: 'csp-cert-print' }, on: { click: () => window.print() } }, icon('download', { size: 16 }), 'Print or save as PDF'),
      h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: close } }, 'Close')),
    h('article', { class: 'csp-cert' },
      h('h1', {}, 'Certificate of volunteer tutoring hours'),
      h('p', { class: 'csp-cert__lead' }, 'This certifies that'),
      h('p', { class: 'csp-cert__name' }, tutor.name),
      h('p', {}, `volunteered ${fmtHours(total)} as a peer tutor (${rows.length} session${rows.length === 1 ? '' : 's'}) during ${range.label.toLowerCase()}.`),
      h('table', { class: 'csp-cert__table' },
        h('thead', {}, h('tr', {}, ...['Date', 'Time', 'Hours'].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, ...rows.map((r) => h('tr', {}, h('td', {}, new Date(r.start).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })),
          h('td', {}, `${fmtTime(r.start)} to ${fmtTime(r.end)}`), h('td', {}, fmtHours(r.minutes))))),
        h('tfoot', {}, h('tr', {}, h('th', { scope: 'row', colspan: 2 }, 'Total'), h('td', {}, fmtHours(total))))),
      h('div', { class: 'csp-cert__sign' },
        h('div', {}, h('span', { class: 'csp-cert__line' }), h('p', {}, ownerName ? `${ownerName}, Chem Scheduler owner` : 'Chem Scheduler owner')),
        h('div', {}, h('span', { class: 'csp-cert__line' }), h('p', {}, `Date: ${today}`)))));
  function close() { document.body.classList.remove('csp-printing'); host.remove(); document.removeEventListener('keydown', onKey); }
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  document.body.classList.add('csp-printing');
  document.body.append(host);
  host.querySelector('button')?.focus();
  return host;
}

export function hoursPage(env) {
  const host = h('div', { class: 'csa-stack csa-pagepad', dataset: { testid: 'csp-hours' } }, h('p', { class: 'cs-meta', 'aria-busy': 'true' }, 'Loading hours'));
  let res = null, who = '', period = 'semester';
  const ownerName = () => { const p = (env.data()?.people || []).find((x) => x.role === 'owner'); return p ? (p.name || p.email) : ''; };
  function draw() {
    const tutors = res.tutors;
    const sel = tutors.find((t) => lc(t.email) === lc(who)) || tutors[0];
    if (sel) who = sel.email;
    const months = [...new Set(tutors.flatMap((t) => t.months.map((m) => m.month)))].sort().reverse();
    const range = periodRange(period, res.semesterStart);
    const rows = sel ? rowsBetween(sel, range.from, range.to) : [];
    const csvTutors = sel ? [{ ...sel, rows }] : [];
    const who$ = env.isOwner() && tutors.length > 1 ? h('select', { class: 'cs-select', 'aria-label': 'Tutor', dataset: { testid: 'csp-hours-tutor' }, on: { change: (e) => { who = e.target.value; draw(); } } },
      ...tutors.map((t) => h('option', { value: t.email, selected: lc(t.email) === lc(who) }, t.name))) : null;
    const per = h('select', { class: 'cs-select', 'aria-label': 'Period', dataset: { testid: 'csp-hours-period' }, on: { change: (e) => { period = e.target.value; draw(); } } },
      h('option', { value: 'semester', selected: period === 'semester' }, 'This semester'), h('option', { value: 'all', selected: period === 'all' }, 'All time'),
      ...months.map((m) => h('option', { value: m, selected: period === m }, monthLabel(m))));
    mount(host,
      h('div', { class: 'csa-row' }, h('h2', { class: 'cs-dialog__title' }, 'Volunteer hours'), who$, per),
      h('p', { class: 'cs-hint' }, 'A session counts when at least one student attended or was late, and you logged it. Every tutor on the session gets its full length.'),
      sel ? h('div', { class: 'csa-grid' },
        h('div', { class: 'cs-card csp-stat' }, h('span', { class: 'cs-meta' }, range.label), h('strong', { class: 'csp-stat__v cs-num', dataset: { testid: 'csp-hours-total' } }, fmtHours(sumMinutes(rows))), h('span', { class: 'cs-hint' }, `${rows.length} session${rows.length === 1 ? '' : 's'}`)),
        h('div', { class: 'cs-card csp-stat' }, h('span', { class: 'cs-meta' }, 'This semester'), h('strong', { class: 'csp-stat__v cs-num' }, fmtHours(sel.semester.minutes)), h('span', { class: 'cs-hint' }, `${sel.semester.sessions} session${sel.semester.sessions === 1 ? '' : 's'} since ${res.semesterStart}`)))
        : h('div', { class: 'cs-empty cs-panel' }, h('p', {}, 'No hours yet.'), h('p', { class: 'cs-meta' }, 'Hours appear after you log a finished session with at least one student who came.')),
      sel ? h('div', { class: 'csa-row' },
        h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', disabled: !rows.length, dataset: { testid: 'csp-hours-csv' }, on: { click: () => download(`volunteer-hours-${range.label.toLowerCase().replace(/\W+/g, '-')}.csv`, hoursCsv(csvTutors)) } }, icon('download', { size: 16 }), 'Export CSV'),
        env.isOwner() && tutors.length > 1 ? h('button', { type: 'button', class: 'cs-btn cs-btn--ghost', dataset: { testid: 'csp-hours-csv-all' }, on: { click: () => download('volunteer-hours-all-tutors.csv', hoursCsv(tutors.map((t) => ({ ...t, rows: rowsBetween(t, range.from, range.to) })))) } }, 'Export all tutors')
          : null,
        h('button', { type: 'button', class: 'cs-btn cs-btn--primary', disabled: !rows.length, dataset: { testid: 'csp-hours-cert' }, on: { click: () => openCertificate(env, sel, range, rows, ownerName()) } }, 'Certificate')) : null,
      sel && sel.months.length ? h('section', { class: 'cs-card', 'aria-label': 'By month' }, h('h3', { class: 'cs-label' }, 'By month'),
        h('table', { class: 'cs-table' }, h('thead', {}, h('tr', {}, ...['Month', 'Sessions', 'Hours'].map((x) => h('th', { scope: 'col' }, x)))),
          h('tbody', {}, ...sel.months.slice().reverse().map((m) => h('tr', {}, h('td', {}, monthLabel(m.month)), h('td', { class: 'num' }, String(m.sessions)), h('td', { class: 'num' }, fmtHours(m.minutes))))))) : null,
      sel && rows.length ? h('section', { class: 'cs-card', 'aria-label': 'Sessions' }, h('h3', { class: 'cs-label' }, 'Sessions'),
        h('table', { class: 'cs-table', dataset: { testid: 'csp-hours-rows' } }, h('thead', {}, h('tr', {}, ...['When', 'Where', 'Students', 'Hours'].map((x) => h('th', { scope: 'col' }, x)))),
          h('tbody', {}, ...rows.slice().reverse().map((r) => h('tr', {}, h('td', {}, fmtWhen(r.start)), h('td', {}, r.location || '—'), h('td', { class: 'num' }, String(r.students)), h('td', { class: 'num' }, fmtHours(r.minutes))))))) : null);
  }
  async function load() {
    const r = await env.call('csHours');
    if (!r.ok) { mount(host, h('div', { class: 'cs-empty cs-panel' }, h('p', {}, env.errText(r)), h('button', { type: 'button', class: 'cs-btn cs-btn--secondary', on: { click: load } }, 'Try again'))); return; }
    res = r.data; res.tutors = res.tutors || [];
    who = res.me && res.tutors.some((t) => lc(t.email) === lc(res.me)) ? res.me : '';
    draw();
  }
  load();
  return host;
}
