// Student portfolio logic. Pure: no DOM, no network, no storage.
//
//   growthSeries(results)              released scores in date order: [{ at, pct, code, title, unit, passing }]
//   byUnit(series)                     one row per unit: tests, first, latest, change
//   slope(values) / isStalled(series)  growth stall: slope of the last 4 scores <= 0 and the latest below passing
//   stalledStudents(rows, opts)        teacher list from submission rows
//   correctionSettings(test)           { enabled, maxCreditBack } from a test's `corrections` setting
//   creditFor(items, maxCreditBack)    points a teacher may give back for approved corrections
//   validateCorrection(items)          what a student must fill in before sending
//   portfolioTotals(...)               the numbers at the top of the portfolio and the printed report
//
// A unit is the test's optional `unit` text, else its title.

export const DEFAULT_PASSING = 60;
export const STALL_WINDOW = 4;
export const MIN_EXPLANATION = 10;
export const MAX_EXPLANATION = 1000;
export const MAX_CREDIT_BACK = 100;

const num = (v, d = 0) => { const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); return Number.isFinite(n) ? n : d; };
const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;
const ms = (v) => { const t = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(t) ? t : 0; };

/** The unit a test belongs to. */
export const unitOf = (test, fallback = '') => String((test && (test.unit || test.title)) || fallback || '').trim();

/**
 * Scores over time from profile results ({ code, title, submittedAt, percentage (number | null), released }). Results with
 * no released score are left out. `tests` ({ CODE: test }, optional) gives each point its unit and pass mark.
 */
export function growthSeries(results, tests = {}) {
  return (Array.isArray(results) ? results : [])
    .filter((r) => r && r.percentage != null && Number.isFinite(Number(r.percentage)) && r.released !== false)
    .map((r) => {
      const t = tests && (tests[r.code] || tests[String(r.code || '').toUpperCase()]);
      const p = t && t.passingPercent != null ? num(t.passingPercent, DEFAULT_PASSING) : DEFAULT_PASSING;
      return { at: ms(r.submittedAt), pct: round1(num(r.percentage)), code: String(r.code || ''), title: String(r.title || r.code || ''), unit: unitOf(t, r.title || r.code), passing: p };
    })
    .sort((a, b) => a.at - b.at || a.code.localeCompare(b.code));
}

/** Growth by unit, in the order each unit first appears: [{ unit, tests, first, latest, change, average }]. */
export function byUnit(series) {
  const map = new Map();
  for (const p of Array.isArray(series) ? series : []) {
    if (!map.has(p.unit)) map.set(p.unit, []);
    map.get(p.unit).push(p);
  }
  return [...map].map(([unit, pts]) => ({
    unit, tests: pts.length, first: pts[0].pct, latest: pts[pts.length - 1].pct, change: round1(pts[pts.length - 1].pct - pts[0].pct),
    average: round1(pts.reduce((n, p) => n + p.pct, 0) / pts.length),
  }));
}

/** Least-squares slope of values against their position (points per test). 0 for fewer than two values. */
export function slope(values) {
  const v = (Array.isArray(values) ? values : []).map((x) => num(x, NaN)).filter(Number.isFinite);
  const n = v.length;
  if (n < 2) return 0;
  const mx = (n - 1) / 2;
  const my = v.reduce((a, b) => a + b, 0) / n;
  let sxy = 0; let sxx = 0;
  v.forEach((y, x) => { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; });
  return sxx ? sxy / sxx : 0;
}

/**
 * Has growth stalled? Needs at least `window` (4) scores. Stalled = the slope of the last `window` scores is 0 or lower
 * and the latest score is below the pass mark. -> { stalled, slope, latest, passing, scores }
 */
export function isStalled(series, { window = STALL_WINDOW, passing } = {}) {
  const list = Array.isArray(series) ? series : [];
  const last = list.slice(-window);
  if (last.length < window) return { stalled: false, slope: 0, latest: last.length ? last[last.length - 1].pct : null, passing: passing ?? DEFAULT_PASSING, scores: last.map((p) => p.pct) };
  const pass = passing != null ? passing : last[last.length - 1].passing != null ? last[last.length - 1].passing : DEFAULT_PASSING;
  const s = slope(last.map((p) => p.pct));
  const latest = last[last.length - 1].pct;
  return { stalled: s <= 0 && latest < pass, slope: round2(s), latest, passing: pass, scores: last.map((p) => p.pct) };
}

/**
 * Students whose growth has stalled, from normalized submission rows (student_email, student_name, test_code, test_title,
 * timestamp, percentage, status). Extra attempts and answers waiting for grading are left out.
 * `passingFor(code)` gives a test's pass mark (optional). -> [{ email, name, scores, slope, latest, passing }], lowest latest first.
 */
export function stalledStudents(rows, { passingFor, window = STALL_WINDOW } = {}) {
  const by = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !r.student_email || /extra/i.test(r.status || '') || /needs/i.test(r.status || '')) continue;
    const em = String(r.student_email).trim().toLowerCase();
    if (!by.has(em)) by.set(em, { name: r.student_name || '', rows: [] });
    const e = by.get(em);
    if (!e.name && r.student_name) e.name = r.student_name;
    e.rows.push(r);
  }
  const out = [];
  for (const [email, e] of by) {
    const series = e.rows.map((r) => ({ at: ms(r.timestamp), pct: round1(num(r.percentage)), code: r.test_code, title: r.test_title || r.test_code, unit: '', passing: passingFor ? passingFor(r.test_code) : null }))
      .map((p) => ({ ...p, passing: p.passing != null ? p.passing : DEFAULT_PASSING })).sort((a, b) => a.at - b.at);
    const res = isStalled(series, { window });
    if (res.stalled) out.push({ email, name: e.name || email, scores: res.scores, slope: res.slope, latest: res.latest, passing: res.passing });
  }
  return out.sort((a, b) => a.latest - b.latest || a.email.localeCompare(b.email));
}

/* ---------------------------------------------------------------- corrections */

/** The test's corrections setting: { enabled, maxCreditBack } with maxCreditBack a whole percent from 0 to 100. */
export function correctionSettings(test) {
  const c = test && test.corrections && typeof test.corrections === 'object' ? test.corrections : {};
  return { enabled: c.enabled === true, maxCreditBack: Math.min(MAX_CREDIT_BACK, Math.max(0, Math.round(num(c.maxCreditBack, 50)))) };
}

/**
 * Points a teacher may give back for corrections. items: [{ pointsPossible, pointsEarned }] (approved ones).
 * Each question can recover maxCreditBack percent of the points it missed.
 */
export function creditFor(items, maxCreditBack) {
  const pct = Math.min(MAX_CREDIT_BACK, Math.max(0, num(maxCreditBack)));
  return round2((Array.isArray(items) ? items : []).reduce((n, i) => n + Math.max(0, num(i && i.pointsPossible) - num(i && i.pointsEarned)) * (pct / 100), 0));
}

/** Errors that stop a student from sending corrections: [{ key, message }] (empty when ready). items: [{ key, explanation }] */
export function validateCorrection(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return [{ key: '', message: 'Choose at least one question to correct' }];
  return list.filter((i) => String(i.explanation || '').trim().length < MIN_EXPLANATION)
    .map((i) => ({ key: i.key, message: `Explain what went wrong in at least ${MIN_EXPLANATION} characters` }));
}

/* ---------------------------------------------------------------- report period */

/** Start of the semester a time falls in, as 'YYYY-MM-DD': 1 January for January to July, 1 August for August to December (device calendar). */
export function semesterStart(now = Date.now()) {
  const d = new Date(now);
  return `${d.getFullYear()}-${d.getMonth() >= 7 ? '08' : '01'}-01`;
}

/** Items of a list (with `at` in ms) inside [from, to] ('YYYY-MM-DD', device calendar, both ends included; empty = open). */
export function inPeriod(list, from, to, at = (x) => x.at) {
  const lo = from ? new Date(`${from}T00:00:00`).getTime() : -Infinity;
  const hi = to ? new Date(`${to}T23:59:59.999`).getTime() : Infinity;
  return (Array.isArray(list) ? list : []).filter((x) => { const t = ms(at(x)); return t >= lo && t <= hi; });
}

/* ---------------------------------------------------------------- totals */

/**
 * Numbers for the portfolio header and the printed report.
 *   results    profile results; series growth series; skills mastery entries ({ level }); corrections [{ status, creditPoints }]
 */
export function portfolioTotals({ results = [], series = [], skills = {}, corrections = [], sessions = [], badges = [] } = {}) {
  const pcts = series.map((p) => p.pct);
  const levels = Object.values(skills || {}).map((e) => e && e.level);
  return {
    tests: (Array.isArray(results) ? results : []).length,
    scored: pcts.length,
    average: pcts.length ? round1(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null,
    best: pcts.length ? Math.max(...pcts) : null,
    latest: pcts.length ? pcts[pcts.length - 1] : null,
    mastered: levels.filter((l) => l === 'mastered').length,
    proficient: levels.filter((l) => l === 'proficient').length,
    developing: levels.filter((l) => l === 'developing').length,
    correctionsSent: corrections.length,
    correctionsApproved: corrections.filter((c) => c.status === 'approved').length,
    creditBack: round2(corrections.filter((c) => c.status === 'approved').reduce((n, c) => n + num(c.creditPoints), 0)),
    sessions: (Array.isArray(sessions) ? sessions : []).length,
    badges: (Array.isArray(badges) ? badges : []).length,
  };
}
