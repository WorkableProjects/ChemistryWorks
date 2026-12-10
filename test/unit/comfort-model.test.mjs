// Comfort options (#94): tool resolution (test x accommodation x pref), break-timer maths, question clock, highlights,
// time per question in the payload (feeds the item analysis "Time sink" flag).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  comfortToolsFor, testToolDefault, effectiveComfort, normalizeComfort, comfortVars, breakLimits, normalizeBreaks, canStartBreak, startBreak,
  endBreak, breakElapsedSec, breakRemainingSec, breaksLeft, clockNow, createQuestionClock, segmentsFor, cleanHighlights,
} from '../../js/views/tools/comfort-model.js';
import { buildPayload, withQuestionTimes } from '../../js/lib/submit.js';
import { analyzeTest } from '../../js/lib/item-analysis.js';
import { cleanComfortAcc } from '../../js/lib/comfort-api.js';
import { applyAccommodations } from '../../js/lib/schedule.js';

// ---------- tool resolution ----------
test('defaults: focus and reading on; eliminator follows the highlighter; breaks, tts, highlighter and explorer off', () => {
  const t = comfortToolsFor({});
  assert.deepEqual(t, { focus: true, reading: true, eliminator: false, highlighter: false, tts: false, breaks: false, explorer: false });
  assert.equal(comfortToolsFor(null).focus, true);
  assert.equal(comfortToolsFor({ tools: { highlighter: true } }).eliminator, true, 'older tests: the highlighter also meant strike-out');
  assert.equal(comfortToolsFor({ tools: { highlighter: true, eliminator: false } }).eliminator, false);
});

test('the test can turn tools off or on', () => {
  const t = comfortToolsFor({ tools: { focus: false, reading: false, explorer: false, breaks: true, readAloud: true } });
  assert.deepEqual([t.focus, t.reading, t.explorer, t.breaks, t.tts], [false, false, false, true, true]);
  assert.equal(comfortToolsFor({ tools: { tts: true } }).tts, true);
});

test('an accommodation wins over the test when it turns a tool on, and never turns one off', () => {
  const test0 = { tools: { focus: false, reading: false, breaks: false } };
  const t = comfortToolsFor(test0, { focus: true, breaks: true });
  assert.equal(t.focus, true);
  assert.equal(t.breaks, true);
  assert.equal(t.reading, false);
  assert.equal(comfortToolsFor({ tools: { focus: true } }, { focus: false }).focus, true);
  assert.equal(comfortToolsFor({}, { readAloud: true }).tts, true);
  assert.equal(comfortToolsFor({}, 'junk').focus, true);
});

test('builder defaults match what the runner does', () => {
  for (const k of ['focus', 'reading', 'explorer', 'eliminator', 'breaks', 'tts', 'highlighter']) assert.equal(testToolDefault(k, undefined), comfortToolsFor({})[k], k);
});

test('effective settings: reading options need the reading tool, focus mode the focus tool', () => {
  const prefs = { letterSpacing: 3, lineSpacing: 2, formulaScale: 1.5, paperContrast: true, lineReader: true, focusMode: true, speechRate: 1.3 };
  const on = effectiveComfort(prefs, { reading: true, focus: true, tts: true });
  assert.deepEqual(on, { letterSpacing: 3, lineSpacing: 2, formulaScale: 1.5, paperContrast: true, lineReader: true, focusMode: true, speechRate: 1.3 });
  const off = effectiveComfort(prefs, { reading: false, focus: false, tts: false });
  assert.deepEqual(off, { letterSpacing: 0, lineSpacing: 0, formulaScale: 1, paperContrast: false, lineReader: false, focusMode: false, speechRate: 1 });
  assert.equal(effectiveComfort(prefs, { reading: true }).focusMode, false);
});

test('pref values are clamped and unknown values fall back', () => {
  const c = normalizeComfort({ letterSpacing: 99, lineSpacing: -4, formulaScale: 3, speechRate: 9, paperContrast: 'yes', lineReader: 1 });
  assert.deepEqual(c, { letterSpacing: 5, lineSpacing: 0, formulaScale: 1, paperContrast: false, lineReader: false, focusMode: false, speechRate: 1.5 });
  assert.deepEqual(normalizeComfort(null), normalizeComfort({}));
  assert.equal(normalizeComfort({ speechRate: 0.1 }).speechRate, 0.6);
});

test('CSS variables only appear when a setting is on', () => {
  assert.deepEqual(comfortVars(effectiveComfort({}, { reading: true })), { '--cw-letter': '', '--cw-line': '', '--cw-formula': '', '--paper-line-h': '' });
  const v = comfortVars({ letterSpacing: 5, lineSpacing: 4, formulaScale: 2 });
  assert.deepEqual(v, { '--cw-letter': '0.10em', '--cw-line': '2.1', '--cw-formula': '2', '--paper-line-h': '50px' });
});

// ---------- break timer ----------
const LIM = { limit: 2, minutes: 5 };

test('break limits: defaults and clamping', () => {
  assert.deepEqual(breakLimits(null), { limit: 3, minutes: 5 });
  assert.deepEqual(breakLimits({ breakLimit: 2, breakMinutes: 10 }), { limit: 2, minutes: 10 });
  assert.deepEqual(breakLimits({ breakLimit: 99, breakMinutes: 999 }), { limit: 20, minutes: 60 });
  assert.deepEqual(breakLimits({ breakLimit: 0, breakMinutes: -1 }), { limit: 3, minutes: 5 });
});

test('a break freezes the clock and moves the start time forward by the break', () => {
  const t0 = 1_000_000;
  let b = startBreak(undefined, t0 + 60_000); // 1 minute into the test
  assert.equal(b.count, 1);
  assert.equal(clockNow(b, t0 + 999_999), t0 + 60_000, 'clock reads the moment the break began');
  assert.equal(canStartBreak(b, LIM), false, 'cannot start a second break while paused');
  const r = endBreak(b, t0, LIM, t0 + 60_000 + 90_000); // 90 s break
  assert.equal(r.startedAt, t0 + 90_000);
  assert.deepEqual(r.breaks, { count: 1, usedSec: 90, pausedAt: 0 });
  // the test clock after resuming: 1 minute elapsed
  assert.equal(clockNow(r.breaks, t0 + 150_000) - r.startedAt, 60_000);
});

test('a break never counts past its maximum', () => {
  const b = startBreak(undefined, 1000);
  assert.equal(breakElapsedSec(b, LIM, 3_600_000), 300);
  assert.equal(breakRemainingSec(b, LIM, 101_000), 200);
  assert.equal(breakRemainingSec(b, LIM, 9e9), 0);
  const r = endBreak(b, 10_000, LIM, 3_600_000);
  assert.equal(r.startedAt, 10_000 + 300_000);
  assert.equal(r.breaks.usedSec, 300);
});

test('the number of breaks is limited', () => {
  let b = normalizeBreaks(null);
  assert.equal(breaksLeft(b, LIM), 2);
  b = endBreak(startBreak(b, 1), 0, LIM, 1000).breaks;
  assert.equal(canStartBreak(b, LIM), true);
  b = endBreak(startBreak(b, 5000), 0, LIM, 6000).breaks;
  assert.equal(b.count, 2);
  assert.equal(breaksLeft(b, LIM), 0);
  assert.equal(canStartBreak(b, LIM), false);
  assert.equal(endBreak(b, 77, LIM, 9999).startedAt, 77, 'ending when not paused changes nothing');
});

test('break records read back from storage safely', () => {
  assert.deepEqual(normalizeBreaks({ count: '2', usedSec: 'x', pausedAt: -5 }), { count: 2, usedSec: 0, pausedAt: 0 });
});

// ---------- question clock ----------
test('question clock adds active time per question and stops while paused', () => {
  let now = 0;
  const c = createQuestionClock({ q0: 5 }, () => now);
  c.start('q1'); now += 12_000;
  c.pause(); now += 60_000; // tab hidden or on a break: not counted
  c.resume(); now += 3_000;
  c.start('q2'); now += 4_000;
  c.start('q1'); now += 1_000;
  assert.deepEqual(c.snapshot(), { q0: 5, q1: 16, q2: 4 });
  c.stop(); now += 99_000;
  assert.equal(c.snapshot().q1, 16);
});

test('question clock ignores junk and keeps visited questions at 0', () => {
  const c = createQuestionClock({ a: 'x', b: -1, c: 2 }, () => 0);
  c.start('z');
  assert.deepEqual(c.snapshot(), { c: 2, z: 0 });
});

test('submission carries timeSeconds per response and the item analysis flags the time sink', () => {
  const grade = { results: [{ questionId: 'q1' }, { questionId: 'q2' }, { questionId: 'q3' }], scoreAchieved: 0, scoreTotal: 3, percentage: '0.00' };
  const p = buildPayload({ test: { code: 'T' }, grade, user: { email: 'a@x.org' }, questionTimes: { q1: 10, q2: 95.26, q3: 0 }, breaks: { count: 2, seconds: 130.4 } });
  assert.deepEqual(p.responses.map((r) => r.timeSeconds), [10, 95.3, 0]);
  assert.equal(p.flags.breaks_taken, 2);
  assert.equal(p.flags.break_seconds, 130);
  assert.equal(buildPayload({ test: {}, grade, user: {} }).flags.breaks_taken, undefined);
  assert.equal(withQuestionTimes([{ questionId: 'a' }], undefined)[0].timeSeconds, undefined);
  assert.equal(withQuestionTimes([{ questionId: 'a' }], { a: 'x' })[0].timeSeconds, undefined);

  // Ten students: question q2 takes four times as long as the others, in the shape the runner submits. "Time sink".
  const test0 = { code: 'T1', questions: ['q1', 'q2', 'q3'].map((id) => ({ id, type: 'mcq', text: id, points: 1, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], correctAnswer: 'a' })) };
  const rows = Array.from({ length: 10 }, (_, i) => {
    const results = ['q1', 'q2', 'q3'].map((id, j) => ({ questionId: id, type: 'mcq', pointsPossible: 1, pointsEarned: (i + j) % 2, isCorrect: (i + j) % 2 === 1, answered: true, needsGrading: false, givenAnswer: 'a' }));
    const payload = buildPayload({ test: { code: 'T1' }, grade: { results }, user: { email: `s${i}@x.org` }, questionTimes: { q1: 20, q2: 80, q3: 20 } });
    return { submission_id: `s${i}`, timestamp: `2026-03-01T10:${String(i).padStart(2, '0')}:00Z`, student_email: `s${i}@x.org`, test_code: 'T1', status: 'Auto-graded', responses: payload.responses };
  });
  const analysis = analyzeTest(test0, rows);
  assert.equal(analysis.timeAvailable, true);
  assert.deepEqual(analysis.questions.map((q) => q.flags.includes('time-sink')), [false, true, false]);
});

// ---------- highlights ----------
test('segmentsFor splits a character range over text nodes', () => {
  assert.deepEqual(segmentsFor([5, 3, 4], 2, 9), [{ node: 0, from: 2, to: 5 }, { node: 1, from: 0, to: 3 }, { node: 2, from: 0, to: 1 }]);
  assert.deepEqual(segmentsFor([5, 3], 5, 7), [{ node: 1, from: 0, to: 2 }]);
  assert.deepEqual(segmentsFor([5], 7, 9), []);
});

test('cleanHighlights sorts, merges and drops bad ranges', () => {
  assert.deepEqual(cleanHighlights([[10, 14], [2, 5], [4, 8], [3, 3], ['a', 1], [-1, 4]]), [[2, 8], [10, 14]]);
  assert.deepEqual(cleanHighlights(null), []);
});

// ---------- accommodation plumbing ----------
test('cleanComfortAcc keeps known switches and sane break limits only', () => {
  assert.deepEqual(cleanComfortAcc({ focus: true, reading: 'yes', breaks: true, breakLimit: 4.7, breakMinutes: 200, extra: 1 }), { focus: true, breaks: true, breakLimit: 4, breakMinutes: 60 });
  assert.deepEqual(cleanComfortAcc({ breakLimit: 4 }), {}, 'limits only matter with breaks on');
  assert.deepEqual(cleanComfortAcc(null), {});
});

test('applyAccommodations hands the comfort flags to the runner', () => {
  const out = applyAccommodations({ code: 'X', questions: [] }, { extraTime: 1, comfort: { breaks: true, breakLimit: 2 } }, 's');
  assert.deepEqual(out.instance.comfortAcc, { breaks: true, breakLimit: 2 });
  assert.equal(comfortToolsFor(out, out.instance.comfortAcc).breaks, true);
});
