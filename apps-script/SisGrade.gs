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
