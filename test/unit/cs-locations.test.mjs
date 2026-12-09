// Chem Scheduler preset locations (#58): pure list rules, the slot/event form defaults, and the older-backend feature list (#67).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanLocations, canonLocation, isPresetLocation, listProblems, addLocation, moveItem, initialLocation, MAX_LOCATIONS, MAX_LOCATION_LEN } from '../../js/views/scheduler/locations.js';
import { missingFeatures, BACKEND_FEATURES } from '../../js/lib/version-check.js';

test('cleanLocations trims, drops blanks, removes case-insensitive duplicates, cuts to 120 characters, keeps 30', () => {
  assert.deepEqual(cleanLocations(['  Room 214 ', 'room 214', '', 'Library', 'ZOOM', 'zoom']), ['Room 214', 'Library', 'ZOOM']);
  assert.equal(cleanLocations(['x'.repeat(200)])[0].length, MAX_LOCATION_LEN);
  assert.equal(cleanLocations(Array.from({ length: 50 }, (_, i) => `Room ${i}`)).length, MAX_LOCATIONS);
  assert.deepEqual(cleanLocations(undefined), []);
  assert.deepEqual(cleanLocations('Room 1'), []);
});

test('canonLocation uses the preset spelling for any case; other text stays as typed', () => {
  const presets = ['Room 214', 'Library'];
  assert.equal(canonLocation('room 214', presets), 'Room 214');
  assert.equal(canonLocation('  LIBRARY ', presets), 'Library');
  assert.equal(canonLocation('Rm 12', presets), 'Rm 12');
  assert.equal(isPresetLocation('library', presets), true);
  assert.equal(isPresetLocation('', presets), false);
  assert.equal(isPresetLocation('Gym', presets), false);
});

test('listProblems flags blanks, duplicates, long text and too many rows', () => {
  assert.deepEqual(listProblems(['A', 'B']), []);
  assert.match(listProblems(['A', ' '])[0], /Location 2 is empty/);
  assert.match(listProblems(['Room', 'room'])[0], /twice/);
  assert.match(listProblems(['x'.repeat(121)])[0], /longer than 120/);
  assert.match(listProblems(Array.from({ length: 31 }, (_, i) => `R${i}`)).join(' '), /at most 30/);
});

test('addLocation refuses blanks, duplicates and a full list, and accepts a new name', () => {
  assert.match(addLocation(['A'], '  ').error, /Type a location/);
  assert.match(addLocation(['Room 214'], 'room 214').error, /already in the list/);
  assert.match(addLocation(Array.from({ length: 30 }, (_, i) => `R${i}`), 'New').error, /up to 30/);
  assert.deepEqual(addLocation(['A'], ' B ').list, ['A', 'B']);
});

test('moveItem reorders and ignores moves past the ends', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c'], 1, -1), ['b', 'a', 'c']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 1, 1), ['a', 'c', 'b']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 0, -1), ['a', 'b', 'c']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 2, 1), ['a', 'b', 'c']);
  const src = ['a', 'b'];
  assert.notEqual(moveItem(src, 0, 1), src);
});

test('initialLocation: no presets gives a plain text box (old behavior)', () => {
  assert.deepEqual(initialLocation({ presets: [], current: null, last: 'Rm 12' }), { mode: 'text', select: '', text: 'Rm 12' });
  assert.deepEqual(initialLocation({ presets: [], current: 'Gym', last: 'Rm 12' }), { mode: 'text', select: '', text: 'Gym' });
});
test('initialLocation: a new session picks the last-used preset, else the default, else nothing', () => {
  const presets = ['Room 214', 'Library', 'Zoom'];
  assert.equal(initialLocation({ presets, last: 'library', defaultLocation: 'Zoom' }).select, 'Library');
  assert.equal(initialLocation({ presets, last: 'Rm 12', defaultLocation: 'Zoom' }).select, 'Zoom');
  assert.equal(initialLocation({ presets, last: 'Rm 12' }).select, '');
  assert.equal(initialLocation({ presets, last: '', defaultLocation: 'nowhere' }).select, '');
});
test('initialLocation: editing selects a preset, nothing for empty, and Custom with the text for an old free-text room', () => {
  const presets = ['Room 214', 'Library'];
  assert.deepEqual(initialLocation({ presets, current: 'room 214' }), { mode: 'select', select: 'Room 214', text: '' });
  assert.deepEqual(initialLocation({ presets, current: '' }), { mode: 'select', select: '', text: '' });
  assert.deepEqual(initialLocation({ presets, current: 'Rm 12', last: 'Library' }), { mode: 'select', select: '__custom', text: 'Rm 12' });
});

test('missingFeatures lists what an older backend lacks, in version order, up to the site version', () => {
  const table = { '8.0.0': 'photos', '8.1.0': 'locations', '8.2.0': 'future' };
  assert.deepEqual(missingFeatures('7.6.2', '8.0.0', table), ['photos']);
  assert.deepEqual(missingFeatures('7.6.2', '8.1.0', table), ['photos', 'locations']);
  assert.deepEqual(missingFeatures('8.0.0', '8.1.0', table), ['locations']);
  assert.deepEqual(missingFeatures('8.1.0', '8.1.0', table), []);
  assert.deepEqual(missingFeatures('', '8.1.0', table), ['photos', 'locations'], 'an unknown backend version lists everything up to the site version');
  assert.ok(BACKEND_FEATURES['8.0.0'] && BACKEND_FEATURES['8.0.0'].includes('photo'));
});
