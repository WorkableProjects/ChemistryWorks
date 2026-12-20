// Report options (#113): what each report accepts, how they read from and write to the URL, and the plain-words list of what is on.
// Pure: no DOM, so the page and the tests share one reading of the URL. Unknown or invalid values fall back to the default, never throw.
import { SUITE } from './suite-copy.js';

export const SORTS = Object.freeze(['name', 'period', 'grade', 'missing']);
export const DIRS = Object.freeze(['asc', 'desc']);
export const SCOPES = Object.freeze(['one', 'class', 'several', 'all']);
export const EC_MODES = Object.freeze(['progress', 'final']);
export const CLASS_IDS = Object.freeze(SUITE.classList.map((r) => r.id));
export const REPORT_IDS = Object.freeze([...CLASS_IDS, 'student']);
/** The parts of a student report, in page order (#132). A teacher can include only some of them. */
export const STUDENT_PARTS = Object.freeze(['profile', 'ec-progress', 'ec-final', 'missing', 'distribution', 'completion', 'final', 'standings', 'tutoring']);
const allParts = () => [...STUDENT_PARTS];
/** True when every part is in the list (the default, which the URL leaves out). */
export const allPartsOn = (parts) => STUDENT_PARTS.every((id) => parts.includes(id));

/** Which options each report shows. period = period filter, range = from/to, cat = category, excused, min (+ ecmode for EC), sort (+ direction), group. */
export const APPLIES = Object.freeze({
  missing: ['period', 'range', 'cat', 'sort', 'group'],
  distribution: ['period', 'range', 'cat', 'group'],
  completion: ['period', 'range', 'cat', 'excused', 'sort', 'group'],
  final: ['period', 'min', 'sort', 'group'],
  standings: ['period', 'range', 'cat', 'sort', 'group'],
  tutoring: ['period', 'sort', 'group'],
  ec: ['period', 'min', 'ecmode', 'sort', 'group'],
  student: ['range', 'cat', 'excused', 'min', 'sort', 'parts'],
});
export const applies = (report, key) => (APPLIES[report] || []).includes(key);

export const DEFAULTS = Object.freeze({
  from: '', to: '', period: '', cat: '', excused: false, min: 0, ecmode: 'progress', sort: 'name', dir: 'asc', group: false,
  sscope: 'one', sclass: '', sclasses: Object.freeze([]), sstudent: '', sparts: STUDENT_PARTS,
});

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (v) => (DAY.test(String(v || '')) && !isNaN(Date.parse(`${v}T00:00:00Z`)) ? String(v) : '');
const list = (v) => [...new Set(String(v || '').split(',').map((x) => x.trim()).filter(Boolean))];

/**
 * Options from the page params (the URL's extras). `known` ({ classes, categories, ecMins }) lets the reader drop values that no longer exist
 * (a period nobody has, a category that was deleted); leave it out to keep what the URL says.
 */
export function readOptions(params = {}, known = {}) {
  const p = params || {};
  const o = { ...DEFAULTS, sclasses: [], sparts: allParts() };
  o.from = validDay(p.from); o.to = validDay(p.to);
  if (o.from && o.to && o.from > o.to) [o.from, o.to] = [o.to, o.from];
  o.period = String(p.period || '');
  o.cat = String(p.cat || '');
  o.excused = p.excused === 'show';
  const min = Number(p.ecmin);
  o.min = Number.isFinite(min) && min > 0 ? min : 0;
  o.ecmode = EC_MODES.includes(p.ecmode) ? p.ecmode : 'progress';
  o.sort = SORTS.includes(p.sort) ? p.sort : 'name';
  o.dir = DIRS.includes(p.dir) ? p.dir : 'asc';
  o.group = p.group === 'period';
  o.sscope = SCOPES.includes(p.sscope) ? p.sscope : 'one';
  o.sclass = String(p.sclass || '');
  o.sclasses = list(p.sclasses);
  o.sstudent = String(p.sstudent || '').trim().toLowerCase();
  // sparts: the ticked parts in page order; "none" is an empty list; missing, or only unknown ids, means every part.
  if (p.sparts === 'none') o.sparts = [];
  else if (p.sparts) { const want = new Set(list(p.sparts)); const ids = STUDENT_PARTS.filter((id) => want.has(id)); o.sparts = ids.length ? ids : allParts(); }
  if (known.classes) {
    const ids = new Set(known.classes.map((c) => c.id)), periods = new Set(known.classes.map((c) => String(c.period || '')));
    if (o.period && !periods.has(o.period)) o.period = '';
    if (o.sclass && !ids.has(o.sclass)) o.sclass = '';
    o.sclasses = o.sclasses.filter((id) => ids.has(id));
  }
  if (known.categories && o.cat && !known.categories.some((c) => c.id === o.cat)) o.cat = '';
  if (known.ecMins && o.min && !known.ecMins.includes(o.min)) o.min = 0;
  return o;
}

/** The URL params for the options (only the ones that differ from the default), keyed as the URL reads them. */
export function toParams(o) {
  const out = {};
  if (o.from) out.from = o.from;
  if (o.to) out.to = o.to;
  if (o.period) out.period = o.period;
  if (o.cat) out.cat = o.cat;
  if (o.excused) out.excused = 'show';
  if (o.min) out.ecmin = String(o.min);
  if (o.ecmode !== 'progress') out.ecmode = o.ecmode;
  if (o.sort !== 'name') out.sort = o.sort;
  if (o.dir !== 'asc') out.dir = o.dir;
  if (o.group) out.group = 'period';
  if (o.sscope !== 'one') out.sscope = o.sscope;
  if (o.sclass) out.sclass = o.sclass;
  if (o.sclasses.length) out.sclasses = o.sclasses.join(',');
  const parts = o.sparts || STUDENT_PARTS;
  if (!allPartsOn(parts)) out.sparts = parts.length ? STUDENT_PARTS.filter((id) => parts.includes(id)).join(',') : 'none';
  // The student pick (an email) never goes in the URL: the page keeps it in sessionStorage.
  return out;
}

/** Every URL key an option can write, plus the retired 'sstudent' key (so the page clears it from old links). */
export const OPTION_KEYS = Object.freeze(['from', 'to', 'period', 'cat', 'excused', 'ecmin', 'ecmode', 'sort', 'dir', 'group', 'sscope', 'sclass', 'sclasses', 'sparts', 'sstudent']);

/** A copy with the filters of this report put back to the default (sort, direction, the student pick and the Include list are kept). */
export function resetFilters(o, report) {
  const next = { ...o, sclasses: [...o.sclasses], sparts: [...(o.sparts || STUDENT_PARTS)] }; // the Include list is a choice, not a filter: kept
  for (const k of ['period', 'range', 'cat', 'excused', 'min', 'group']) {
    if (!applies(report, k)) continue;
    if (k === 'range') { next.from = ''; next.to = ''; } else next[k] = DEFAULTS[k];
  }
  return next;
}

/**
 * The options that are on for this report, as plain lines: [{ key, label, text }]. Only options the report uses, and only when they
 * differ from the default. `known` ({ categories: [{id,name}], term }) turns ids into names.
 */
export function activeFilters(o, report, known = {}) {
  const out = [];
  const O = SUITE.opt;
  if (applies(report, 'period') && o.period) out.push({ key: 'period', label: O.period, text: o.period });
  if (applies(report, 'range') && (o.from || o.to)) {
    const t = known.term || {};
    out.push({ key: 'range', label: O.range, text: `${o.from || t.start || '…'} to ${o.to || t.end || '…'}` });
  }
  if (applies(report, 'cat') && o.cat) out.push({ key: 'cat', label: O.category, text: ((known.categories || []).find((c) => c.id === o.cat) || {}).name || o.cat });
  if (applies(report, 'excused') && o.excused) out.push({ key: 'excused', label: O.excused, text: SUITE.yes });
  if (applies(report, 'min') && o.min) out.push({ key: 'min', label: 'Minimum', text: String(known.minText || o.min) });
  if (applies(report, 'group') && o.group) out.push({ key: 'group', label: O.group, text: SUITE.yes });
  return out;
}

/** "Name (A to Z)" for the Sort line of the metadata. */
export function sortText(o) {
  return `${SUITE.opt.sorts[o.sort]} (${(o.sort === 'name' ? SUITE.opt.dirsName : SUITE.opt.dirs)[o.dir]})`;
}
