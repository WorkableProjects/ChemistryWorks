// ChemSIS grade engine, Apps Script mirror of js/lib/sis/grade.js + scale.js + terms.js (plan section 5).
// Pure functions, no sheet access. Results must stay IDENTICAL to the JS engine: test/unit/backend-sis-grade-parity.test.mjs runs both
// over every student in test/fixtures/sis/seed.json. Exact arithmetic uses BigInt rationals (V8 runtime), so 92.995 vs 93 never hits
// a float edge. Every name here starts with sis so it cannot collide with Code.gs (one shared global scope).
//
// input = { categories:[{id,name,group,weight}], items:[{id,title,categoryId,pointsPossible,dueAt,released}],
//           scores:{ [itemId]:{ points, code, isOverride } }, today?:'YYYY-MM-DD', term?:{start,end}, dropped?:[itemId] }
// Output is plain JSON (no BigInt): exact = { n: '123', d: '4' } as strings.

var SIS_SCALE_ = [
  { letter: 'A+', min: 100 }, { letter: 'A', min: 93 }, { letter: 'A-', min: 90 },
  { letter: 'B+', min: 87 }, { letter: 'B', min: 83 }, { letter: 'B-', min: 80 },
  { letter: 'C+', min: 77 }, { letter: 'C', min: 73 }, { letter: 'C-', min: 70 },
  { letter: 'D+', min: 67 }, { letter: 'D', min: 63 }, { letter: 'D-', min: 60 },
  { letter: 'F', min: -Infinity }
];

function sisBig_(x) { return BigInt(x); }
function sisGcd_(a, b) {
  var zero = BigInt(0);
  if (a < zero) a = -a;
  while (b) { var t = a % b; a = b; b = t; }
  return a || BigInt(1);
}
function sisRat_(n, d) {
  n = BigInt(n); d = d === undefined ? BigInt(1) : BigInt(d);
  if (d < BigInt(0)) { n = -n; d = -d; }
  var g = sisGcd_(n, d);
  return { n: n / g, d: d / g };
}
function sisRatAdd_(a, b) { return sisRat_(a.n * b.d + b.n * a.d, a.d * b.d); }

// number | {n,d} -> rational. Floats are read as the decimal they print as (15 significant digits).
function sisToRat_(x) {
  if (x && typeof x === 'object') return x;
  var v = Number(x);
  if (!isFinite(v)) throw new Error('Not a number: ' + x);
  var s = v.toPrecision(15);
  var m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(s);
  if (!m) return sisRat_(0);
  var frac = m[3] || '';
  var n = BigInt(m[2] + frac) * (m[1] ? BigInt(-1) : BigInt(1));
  var d = BigInt(10) ** BigInt(frac.length);
  var e = Number(m[4] || 0);
  if (e > 0) n *= BigInt(10) ** BigInt(e); else if (e < 0) d *= BigInt(10) ** BigInt(-e);
  return sisRat_(n, d);
}

// floor(percent * 100) as an integer (hundredths of a percent). The ONLY truncation in the system.
function sisTrunc100_(x) {
  var r = sisToRat_(x), n = r.n, d = r.d, h = BigInt(100);
  var q = (n * h) / d;
  if (n < BigInt(0) && (n * h) % d !== BigInt(0)) q -= BigInt(1);
  return Number(q);
}
function sisHundredthsText_(h) {
  var neg = h < 0, a = Math.abs(h);
  var f = String(a % 100);
  while (f.length < 2) f = '0' + f;
  return (neg ? '-' : '') + Math.floor(a / 100) + '.' + f;
}
function sisPercentDigits_(x) { return sisHundredthsText_(sisTrunc100_(x)); }
function sisFormatPercent_(x) { return x === null || x === undefined ? '—' : sisPercentDigits_(x) + '%'; }
function sisBandFor_(x) {
  var r = sisToRat_(x);
  for (var i = 0; i < SIS_SCALE_.length; i++) {
    var b = SIS_SCALE_[i];
    if (b.min === -Infinity || r.n >= BigInt(b.min) * r.d) return b;
  }
  return SIS_SCALE_[SIS_SCALE_.length - 1];
}
function sisLetterFor_(x) { return x === null || x === undefined ? null : sisBandFor_(x).letter; }

// 'YYYY-MM-DD' of an ISO string / date-only string (the literal date part, as the JS engine reads it) or a Date (script time zone).
function sisYmd_(v) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    return Utilities.formatDate(v, scriptTz_(), 'yyyy-MM-dd');
  }
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
  if (m) return m[0];
  var d = new Date(String(v));
  return isNaN(d.getTime()) ? null : sisYmd_(d);
}
function sisInTerm_(date, t) { var d = sisYmd_(date); return !!d && d >= t.start && d <= t.end; }

// Mirror of js/lib/sis/terms.js. One sheet = one semester.
var SIS_TERMS_ = [
  { id: 's1', label: 'Semester 1', start: '2026-08-06', end: '2026-12-18' },
  { id: 's2', label: 'Semester 2', start: '2027-01-11', end: '2027-06-03' }
];
function sisTermById_(id, terms) {
  terms = terms || SIS_TERMS_;
  for (var i = 0; i < terms.length; i++) if (terms[i].id === id) return terms[i];
  return null;
}
function sisTermFor_(date, terms) {
  terms = terms || SIS_TERMS_;
  var d = sisYmd_(date);
  if (!d) return null;
  for (var i = 0; i < terms.length; i++) if (d >= terms[i].start && d <= terms[i].end) return terms[i];
  return null;
}
function sisDayNumber_(s) { return Math.round(Date.parse(s + 'T00:00:00Z') / 86400000); }
// -> { term, status: 'upcoming'|'current'|'ended', daysLeft } (daysLeft only while current, else null)
function sisActiveTerm_(opts) {
  opts = opts || {};
  var terms = opts.terms || SIS_TERMS_, d = sisYmd_(opts.today || new Date());
  var term = sisTermById_(opts.settingTerm || '', terms) || sisTermFor_(d, terms);
  if (!term) {
    for (var i = 0; i < terms.length; i++) if (d > terms[i].end) term = terms[i];
    if (!term) term = terms[0] || null;
  }
  if (!term) return { term: null, status: 'current', daysLeft: null };
  var status = d < term.start ? 'upcoming' : d > term.end ? 'ended' : 'current';
  return { term: term, status: status, daysLeft: status === 'current' ? sisDayNumber_(term.end) - sisDayNumber_(d) : null };
}

function sisH100_(x) { return BigInt(Math.round(Number(x) * 100)); } // points as integer hundredths
function sisHasPoints_(s) { return !!s && s.points !== '' && s.points !== null && s.points !== undefined && isFinite(Number(s.points)); }

function sisValidateCategories_(categories) {
  var total = 0;
  (categories || []).forEach(function (c) { total += Math.round(Number(c.weight) * 100); });
  if (total !== 10000) throw new Error('Category weights must total 100% (got ' + total / 100 + '%)');
}

function sisClassify_(item, score, cat, ctx) {
  if (!cat) return 'uncategorized';
  if (item.released === false) return 'unreleased';
  if (ctx.dropped[item.id]) return 'dropped';
  var code = String((score && score.code) || '').toLowerCase();
  if (code === 'excused' || code === 'na') return 'excused';
  if (code === 'tx') return 'tx';
  if (code !== 'missing' && sisHasPoints_(score)) return 'scored';
  if (code === 'missing') return 'missing'; // an explicit staff code counts as 0 immediately, even before the due date
  var due = sisYmd_(item.dueAt);
  return due && due < ctx.today ? 'missing' : 'notturnedin'; // blank work is missing (0) only once the due date has passed
}

function sisComputeGrade_(input) {
  var categories = input.categories || [], items = input.items || [], scores = input.scores || {}, term = input.term || null;
  sisValidateCategories_(categories);
  var dropped = {};
  (input.dropped || []).forEach(function (id) { dropped[id] = true; });
  var ctx = { today: sisYmd_(input.today || new Date()), dropped: dropped };
  var byId = {}, acc = {};
  categories.forEach(function (c) { byId[c.id] = c; acc[c.id] = { E: BigInt(0), P: BigInt(0), n: 0 }; });
  var rows = [];
  items.forEach(function (item) {
    if (term && sisYmd_(item.dueAt) && !sisInTerm_(item.dueAt, term)) return; // only the active term's work counts; undated items count
    var score = scores[item.id] || null, cat = Object.prototype.hasOwnProperty.call(byId, item.categoryId) ? byId[item.categoryId] : undefined;
    var status = sisClassify_(item, score, cat, ctx);
    var counts = status === 'scored' || status === 'missing';
    var possible = Number(item.pointsPossible) || 0;
    var points = status === 'scored' ? Number(score.points) : status === 'missing' ? 0 : null;
    if (counts) { var a = acc[cat.id]; a.E += sisH100_(points); a.P += sisH100_(possible); a.n++; }
    rows.push({
      id: item.id, categoryId: cat ? cat.id : null, status: status, counts: counts, points: points, possible: possible, dueAt: item.dueAt || null,
      percent: counts && possible > 0 ? points / possible * 100 : null, // for cell tinting only
      isOverride: !!(score && score.isOverride)
    });
  });
  // Overall = sum(weight * category%) / sum(weights of active categories), in exact rational arithmetic.
  var sum = sisRat_(0), weights = BigInt(0);
  var cats = categories.map(function (c) {
    var a = acc[c.id], active = a.n > 0 && a.P > BigInt(0); // no counted points possible -> left out, rest re-weighted
    var pct = active ? sisRat_(a.E * BigInt(100), a.P) : null;
    if (active) {
      var w = BigInt(Math.round(c.weight * 100));
      sum = sisRatAdd_(sum, sisRat_(w * a.E * BigInt(100), a.P));
      weights += w;
    }
    return { id: c.id, counted: a.n, earned: Number(a.E) / 100, possible: Number(a.P) / 100, active: active,
      percent: pct ? Number(pct.n) / Number(pct.d) : null, display: pct ? sisFormatPercent_(pct) : '—', letter: pct ? sisLetterFor_(pct) : null };
  });
  var exact = weights > BigInt(0) ? sisRat_(sum.n, sum.d * weights) : null;
  return {
    empty: !exact, exact: exact ? { n: String(exact.n), d: String(exact.d) } : null,
    percent: exact ? Number(exact.n) / Number(exact.d) : null,
    display: sisFormatPercent_(exact), letter: sisLetterFor_(exact),
    activeWeight: Number(weights) / 100, categories: cats, items: rows
  };
}

// ---------------------------------------------------------------------------
// Extra credit formula v2: mirror of js/lib/sis/ec.js (test/unit/backend-sis-ec.test.mjs keeps them identical).
//   EC = max × ( wQ × Quality + wP × Participation + wE × Effort ), then the +/- adjustment, then rounding to step
//   (a fraction below roundUpFrom rounds down, from it up). See docs/ec-formula-v2.md.
// ---------------------------------------------------------------------------

var SIS_EC_PILLARS_ = { help: ['tutoring'], practice: [], habits: [], growth: [] };
var SIS_EC_DEFAULTS_ = {
  version: 2, enabled: false, max: 2,
  weights: { quality: 0.5, participation: 0.2, effort: 0.3 },
  completionWeight: 0.4, rampStart: 0.5, rampFull: 0.9, lateFactor: 0.75,
  taperFrom: 7, taperRate: 0.025, taperFloor: 0.05,
  pillars: { help: 0.4, practice: 0.2, habits: 0.266667, growth: 0.133333 },
  factors: { tutoring: true },
  tutoringTarget: 4,
  minParticipation: 0,
  step: 1, roundUpFrom: 0.8,
  onReports: true
};
var SIS_EC_EPS_ = 1e-9;

function sisEcNum_(v, d) { var n = typeof v === 'number' ? v : parseFloat(v); return isFinite(n) ? n : d; }
function sisEcIn_(v, lo, hi, d) { var n = sisEcNum_(v, NaN); return n >= lo && n <= hi ? n : d; }
function sisR6_(x) { return Math.round(x * 1e6) / 1e6; }
function sisClamp01_(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
function sisEcCopy_(o) { var c = {}; for (var k in o) c[k] = o[k]; return c; }

function sisNormalizeEc_(raw) {
  var r = raw && typeof raw === 'object' ? raw : {}, D = SIS_EC_DEFAULTS_, k;
  var out = sisEcCopy_(D);
  out.weights = sisEcCopy_(D.weights); out.pillars = sisEcCopy_(D.pillars); out.factors = sisEcCopy_(D.factors);
  out.enabled = r.enabled === true; out.max = sisEcIn_(r.max, 0.01, 10, D.max); out.onReports = r.onReports !== false;
  if (r.version !== 2) {
    var t = sisEcIn_(r.threshold, 0.01, 1, null);
    var start = t === null ? D.rampStart : Math.max(0, sisR6_(t - 0.2));
    var full = t === null ? D.rampFull : Math.min(1, sisR6_(t + 0.2));
    out.rampStart = start; out.rampFull = full > start ? full : D.rampFull;
    return out;
  }
  var w = r.weights && typeof r.weights === 'object' ? r.weights : {};
  var weights = { quality: sisEcIn_(w.quality, 0, 1, D.weights.quality), participation: sisEcIn_(w.participation, 0, 1, D.weights.participation), effort: sisEcIn_(w.effort, 0, 1, D.weights.effort) };
  if (Math.abs(weights.quality + weights.participation + weights.effort - 1) > 0.001) weights = sisEcCopy_(D.weights);
  out.weights = weights;
  var p = r.pillars && typeof r.pillars === 'object' ? r.pillars : {};
  for (k in D.pillars) out.pillars[k] = sisEcIn_(p[k], 0, 1, D.pillars[k]);
  var f = r.factors && typeof r.factors === 'object' ? r.factors : {};
  for (k in D.factors) out.factors[k] = f[k] !== false;
  out.completionWeight = sisEcIn_(r.completionWeight, 0, 1, D.completionWeight);
  var rs = sisEcIn_(r.rampStart, 0, 0.99, D.rampStart), rf = sisEcIn_(r.rampFull, 0.01, 1, D.rampFull);
  out.rampStart = rs; out.rampFull = rf > rs ? rf : D.rampFull;
  out.lateFactor = sisEcIn_(r.lateFactor, 0, 1, D.lateFactor);
  out.taperFrom = Math.floor(sisEcIn_(r.taperFrom, 1, 100, D.taperFrom));
  out.taperRate = sisEcIn_(r.taperRate, 0, 1, D.taperRate);
  out.taperFloor = sisEcIn_(r.taperFloor, 0, 1, D.taperFloor);
  out.tutoringTarget = Math.floor(sisEcIn_(r.tutoringTarget, 1, 100, D.tutoringTarget));
  out.minParticipation = sisEcIn_(r.minParticipation, 0, 1, D.minParticipation);
  var step = sisEcNum_(r.step, D.step);
  out.step = step === 0 || (step >= 0.01 && step <= 10) ? step : D.step;
  out.roundUpFrom = sisEcIn_(r.roundUpFrom, 0.01, 1, D.roundUpFrom);
  return out;
}

function sisEcRamp_(x, start, full) { return x === null ? null : sisClamp01_((x - start) / (full - start)); }

function sisRoundEc_(x, step, upFrom) {
  if (!step) return sisR6_(Math.max(0, x));
  var units = sisR6_(Math.max(0, x) / step);
  var k = Math.floor(units + SIS_EC_EPS_);
  return sisR6_((units - k >= upFrom - SIS_EC_EPS_ ? k + 1 : k) * step);
}

function sisEffortOf_(cfg, signals) {
  signals = signals || {};
  var factors = {};
  var t = signals.tutoring || {};
  var attended = sisEcNum_(t.present, 0) + 0.75 * sisEcNum_(t.late, 0);
  factors.tutoring = { applies: cfg.factors.tutoring !== false && signals.tutoringOffered === true, attended: sisR6_(attended), target: cfg.tutoringTarget,
    value: sisR6_(Math.min(1, attended / cfg.tutoringTarget)) };
  var pillars = {}, sum = 0, wsum = 0;
  for (var k in SIS_EC_PILLARS_) {
    var vals = SIS_EC_PILLARS_[k].filter(function (f) { return factors[f] && factors[f].applies; }).map(function (f) { return factors[f].value; });
    pillars[k] = vals.length ? sisR6_(vals.reduce(function (a, b) { return a + b; }, 0) / vals.length) : null;
    if (pillars[k] !== null && cfg.pillars[k] > 0) { sum += cfg.pillars[k] * pillars[k]; wsum += cfg.pillars[k]; }
  }
  return { effort: wsum > 0 ? sisR6_(sum / wsum) : null, pillars: pillars, factors: factors };
}

function sisCalcEc_(assignments, cfg, signals) {
  var list = assignments || [];
  var per = list.map(function (a) {
    var T = sisEcNum_(a.items, 0), M = sisEcNum_(a.maxPoints, 0);
    var A = Math.min(Math.max(sisEcNum_(a.answered, 0), 0), T);
    var P = Math.min(Math.max(sisEcNum_(a.points, 0), 0), M);
    var completion = T > 0 ? sisR6_(A / T) : null, correct = M > 0 ? sisR6_(P / M) : null;
    var q = null;
    if (a.graded && completion !== null && correct !== null) {
      var base = cfg.completionWeight * sisEcRamp_(completion, cfg.rampStart, cfg.rampFull) + (1 - cfg.completionWeight) * sisEcRamp_(correct, cfg.rampStart, cfg.rampFull);
      q = sisR6_(base * (a.late ? cfg.lateFactor : 1));
    }
    return { completion: completion, correct: correct, late: !!a.late, turnedIn: !!a.turnedIn, excused: !!a.excused, q: q, qualifies: !!a.turnedIn };
  });
  var counted = list.filter(function (a) { return !a.excused; });
  var turnedIn = counted.filter(function (a) { return a.turnedIn; }).length;
  var dueCount = counted.filter(function (a) { return a.due; }).length;
  var qs = per.filter(function (p) { return !p.excused && p.q !== null; }).map(function (p) { return p.q; });
  var quality = qs.length ? sisR6_(qs.reduce(function (a, b) { return a + b; }, 0) / qs.length) : null;
  var participation = counted.length ? sisR6_(turnedIn / counted.length) : null;
  var eff = sisEffortOf_(cfg, signals);
  var w0 = cfg.weights;
  var wP = dueCount >= cfg.taperFrom ? Math.max(Math.min(cfg.taperFloor, w0.participation), sisR6_(w0.participation - cfg.taperRate * (dueCount - cfg.taperFrom + 1))) : w0.participation;
  var weights = { quality: w0.quality, participation: sisR6_(wP), effort: sisR6_(w0.effort + (w0.participation - wP)) };
  var parts = { quality: quality, participation: participation, effort: eff.effort };
  var sum = 0, wsum = 0;
  ['quality', 'participation', 'effort'].forEach(function (k) { if (parts[k] !== null && weights[k] > 0) { sum += weights[k] * parts[k]; wsum += weights[k]; } });
  var score = wsum > 0 ? sisR6_(sum / wsum) : 0;
  var gated = cfg.minParticipation > 0 && participation !== null && participation < cfg.minParticipation - SIS_EC_EPS_;
  if (gated) score = 0;
  var earned = sisR6_(Math.min(cfg.max, cfg.max * score));
  return { earned: earned, score: score, parts: parts, weights: weights, gated: gated, turnedIn: turnedIn, total: counted.length, dueCount: dueCount, perAssignment: per, effort: eff };
}

function sisFormatEc_(x) {
  if (x === null || x === undefined) return '—';
  var r = sisToRat_(x), two = BigInt(2), hund = BigInt(100);
  var h = (r.n * BigInt(200) + r.d) / (two * r.d);
  var f = String(h % hund);
  while (f.length < 2) f = '0' + f;
  return String(h / hund) + '.' + f + '%';
}

function sisEcAssignment_(item, row, today) {
  var scored = !!row && row.status === 'scored', cw = item.source === 'cw';
  var due = sisYmd_(item.dueAt);
  return {
    itemId: item.id, title: item.title,
    items: cw ? sisEcNum_(row && row.questionCount, 0) : 1,
    answered: cw ? sisEcNum_(row && row.answered, 0) : (scored ? 1 : 0),
    points: scored ? sisEcNum_(row.points, 0) : 0,
    maxPoints: sisEcNum_(item.pointsPossible, 0),
    graded: scored && !(row && row.pending),
    turnedIn: scored,
    excused: !!row && row.status === 'excused',
    late: !!(row && row.late),
    due: !!due && !!today && due <= today,
    status: !row ? 'notTurnedIn' : scored && row.pending ? 'pending' : String(row.status || 'notTurnedIn')
  };
}

// Assignments worth points that are ticked "Counts toward extra credit" (on by default; item.ecSkip unticks it).
function sisEcEligible_(it) { return !!it && Number(it.pointsPossible) > 0 && it.ecSkip !== true; }
function sisEligibleItems_(items) {
  var list = [];
  (items || []).forEach(function (it, i) { if (sisEcEligible_(it)) list.push({ it: it, i: i }); });
  return list.sort(function (a, b) {
    var x = sisYmd_(a.it.dueAt) || '9', y = sisYmd_(b.it.dueAt) || '9';
    return x < y ? -1 : x > y ? 1 : a.i - b.i;
  }).map(function (x) { return x.it; });
}

// Plain JSON result (exact as strings), the same shape js/lib/sis/ec.js ecPlain(ecResult(...)) gives.
function sisEcResult_(ec, items, rowOf, student, signals, today) {
  var cfg = sisNormalizeEc_(ec);
  student = student || {};
  if (!cfg.enabled) return { enabled: false };
  var t = sisYmd_(today) || '';
  var list = sisEligibleItems_(items).map(function (it) { return sisEcAssignment_(it, rowOf(it.id) || null, t); });
  var calc = sisCalcEc_(list, cfg, signals || {});
  var perItem = list.map(function (a, i) {
    var p = calc.perAssignment[i];
    return { itemId: a.itemId, title: a.title, graded: a.graded, status: a.status, completion: p.completion, correct: p.correct, late: p.late, q: p.q, qualifies: p.qualifies };
  });
  var factors = {};
  for (var k in calc.effort.factors) factors[k] = sisEcCopy_(calc.effort.factors[k]);
  var out = { enabled: true, version: 2, required: calc.total, threshold: cfg.rampFull, max: cfg.max, qualifying: calc.turnedIn, eligibleCount: list.length, items: perItem,
    stillNeeded: Math.max(0, calc.total - calc.turnedIn), dueCount: calc.dueCount, parts: sisEcCopy_(calc.parts), weights: sisEcCopy_(calc.weights), pillars: sisEcCopy_(calc.effort.pillars),
    factors: factors, gated: calc.gated, score: calc.score, step: cfg.step, roundUpFrom: cfg.roundUpFrom };
  if (student.excluded) {
    out.excluded = true; out.manual = false; out.adjust = 0; out.earned = null; out.earnedDisplay = '—'; out.unrounded = null; out.unroundedDisplay = '—';
    out.ec = null; out.exact = null; out.display = '—';
    return out;
  }
  var ov = student.override;
  var manual = ov !== null && ov !== undefined && ov !== '' && isFinite(Number(ov));
  var earned = manual ? sisR6_(Number(ov)) : calc.earned;
  var adj = isFinite(Number(student.adjust)) && student.adjust !== null && student.adjust !== '' ? Number(student.adjust) : 0;
  var total = sisR6_(Math.max(0, earned + adj));
  var ecv = sisRoundEc_(total, cfg.step, cfg.roundUpFrom);
  var ex = sisToRat_(ecv);
  out.excluded = false; out.manual = manual; out.adjust = adj; out.earned = earned; out.earnedDisplay = sisFormatEc_(earned);
  out.unrounded = total; out.unroundedDisplay = sisFormatEc_(total);
  out.ec = ecv; out.exact = { n: String(ex.n), d: String(ex.d) }; out.display = sisFormatEc_(ecv);
  return out;
}

// Course grade + EC (percentage points, added once). overallExact / ecRes.exact are { n, d } (strings or BigInt).
function sisFinalWithEc_(overallExact, ecRes) {
  if (!overallExact || !ecRes || !ecRes.enabled || !ecRes.exact) return null;
  var a = sisRat_(overallExact.n, overallExact.d), b = sisRat_(ecRes.exact.n, ecRes.exact.d);
  var e = sisRatAdd_(a, b);
  return { exact: { n: String(e.n), d: String(e.d) }, percent: Number(e.n) / Number(e.d), display: sisFormatPercent_(e), letter: sisLetterFor_(e) };
}
