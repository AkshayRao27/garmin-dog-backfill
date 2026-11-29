import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeDogs, removeDog, toRow, matches, rangeToggle, formatDistance, formatDuration,
  fallbackDogs, typeLabel, messageFor, pickDogs,
  renamed, planRow, needsChange, MAX_NAME_LENGTH,
  applyLabel, confirmLines, runSummary, undoSummary,
} from '../src/logic.js';

test('mergeDogs appends without duplicates and tolerates null', () => {
  assert.deepEqual(mergeDogs(null, 7), [7]);
  assert.deepEqual(mergeDogs(undefined, 7), [7]);
  assert.deepEqual(mergeDogs([3], 7), [3, 7]);
  assert.deepEqual(mergeDogs([3, 7], 7), [3, 7]);
});

test('removeDog keeps other dogs and clears hasDog when none remain', () => {
  assert.deepEqual(removeDog([3, 7], 7), { hasDog: true, dogProfileIds: [3] });
  assert.deepEqual(removeDog([7], 7), { hasDog: false, dogProfileIds: [] });
  assert.deepEqual(removeDog(null, 7), { hasDog: false, dogProfileIds: [] });
});

const FULL = {
  activityId: 1, startTimeLocal: '2026-11-13 08:01:02', activityName: 'Dog Walking',
  activityType: { typeKey: 'walking' }, distance: 2230, duration: 2160, locationName: 'Lakeside', dogProfileIds: [3],
};

test('toRow handles a full row and a sparse manual activity', () => {
  assert.deepEqual(toRow(FULL), {
    id: 1, date: '2026-11-13', name: 'Dog Walking', type: 'walking',
    distanceKm: 2.23, durationSec: 2160, place: 'Lakeside', dogIds: [3],
  });
  const sparse = toRow({ activityId: 2, startTimeLocal: '2026-01-02 10:00:00', activityName: null, activityType: { typeKey: 'other' } });
  assert.deepEqual(sparse, {
    id: 2, date: '2026-01-02', name: '', type: 'other',
    distanceKm: null, durationSec: null, place: '', dogIds: [],
  });
});

test('matches: name, type, inclusive dates', () => {
  const row = toRow(FULL);
  const any = { nameContains: '', type: '', from: '', to: '' };
  assert.equal(matches(row, any), true);
  assert.equal(matches(row, { ...any, nameContains: 'DOG' }), true);
  assert.equal(matches(row, { ...any, nameContains: 'run' }), false);
  assert.equal(matches(row, { ...any, type: 'walking' }), true);
  assert.equal(matches(row, { ...any, type: 'running' }), false);
  assert.equal(matches(row, { ...any, from: '2026-11-13', to: '2026-11-13' }), true);
  assert.equal(matches(row, { ...any, from: '2026-11-14' }), false);
  assert.equal(matches(row, { ...any, to: '2026-11-12' }), false);
});

test('rangeToggle sets an inclusive range in either direction', () => {
  assert.deepEqual([...rangeToggle([10, 11, 12, 13], new Set([10]), 3, 1, true)].sort(), [10, 11, 12, 13]);
  assert.deepEqual([...rangeToggle([10, 11, 12, 13], new Set([10, 11, 12, 13]), 0, 2, false)], [13]);
});

test('rangeToggle does not mutate the input set', () => {
  const sel = new Set([10]);
  rangeToggle([10, 11], sel, 0, 1, true);
  assert.deepEqual([...sel], [10]);
});

test('formatters', () => {
  assert.equal(formatDistance(2.23), '2.2 km');
  assert.equal(formatDistance(null), '');
  assert.equal(formatDuration(2160), '36m');
  assert.equal(formatDuration(3900), '1h 05m');
  assert.equal(formatDuration(null), '');
});

test('fallbackDogs lists dogs already used, most-used first', () => {
  const rows = [{ dogIds: [5] }, { dogIds: [9, 5] }, { dogIds: [] }];
  assert.deepEqual(fallbackDogs(rows), [
    { id: 5, name: 'Dog 5', label: 'Dog 5 (on 2 activities)' },
    { id: 9, name: 'Dog 9', label: 'Dog 9 (on 1 activity)' },
  ]);
  assert.deepEqual(fallbackDogs([]), []);
});

test('typeLabel turns Garmin type keys into words', () => {
  assert.equal(typeLabel('stand_up_paddleboarding'), 'Stand up paddleboarding');
  assert.equal(typeLabel(''), 'Unknown');
});

test('messageFor maps error kinds to plain advice', () => {
  const expired = 'Your Garmin session has expired. Reload the page, log in, and run again.';
  assert.equal(messageFor({ kind: 'auth' }), expired);
  assert.equal(messageFor({ kind: 'notJson' }), expired);
  assert.equal(messageFor({ kind: 'rateLimit' }),
    'Garmin is limiting requests. Wait a few minutes and run again; activities already changed are skipped.');
  assert.equal(messageFor({ kind: 'http', status: 500 }), 'Garmin returned an error (HTTP 500).');
});

test('messageFor ends every message with a full stop and explains network failures', () => {
  assert.equal(messageFor(new Error('Saved, but nope')), 'Saved, but nope.');
  assert.equal(messageFor(new Error('Already ends.')), 'Already ends.');
  assert.equal(messageFor(new TypeError('Failed to fetch')),
    "Could not reach Garmin. Reload the page, check you're still logged in, and run again.");
});

test('pickDogs prefers listed dogs and falls back to dogs on activities', () => {
  const rows = [{ dogIds: [5] }, { dogIds: [5] }];
  assert.deepEqual(pickDogs([{ id: 1, name: 'Biscuit' }], rows), [{ id: 1, name: 'Biscuit', label: 'Biscuit' }]);
  assert.deepEqual(pickDogs([{ id: 2, name: '', nickname: 'Pep' }], rows), [{ id: 2, name: 'Pep', label: 'Pep' }]);
  assert.deepEqual(pickDogs([{ id: 3 }], rows), [{ id: 3, name: 'Dog 3', label: 'Dog 3' }]);
  assert.deepEqual(pickDogs([], rows), [{ id: 5, name: 'Dog 5', label: 'Dog 5 (on 2 activities)' }]);
  assert.deepEqual(pickDogs(null, []), []);
});

test('renamed: whole word, case-sensitive, every occurrence', () => {
  assert.equal(renamed('Riverside Walk', 'Walk', 'Dog Walk'), 'Riverside Dog Walk');
  assert.equal(renamed('Riverside Walking', 'Walk', 'Dog Walk'), 'Riverside Walking');
  assert.equal(renamed('Walkway Walk', 'Walk', 'Dog Walk'), 'Walkway Dog Walk');
  assert.equal(renamed('riverside walk', 'Walk', 'Dog Walk'), 'riverside walk');
  assert.equal(renamed('Walk to Walk', 'Walk', 'Hike'), 'Hike to Hike');
});

test('renamed: idempotent when replace contains find', () => {
  assert.equal(renamed('Riverside Dog Walk', 'Walk', 'Dog Walk'), 'Riverside Dog Walk');
  const once = renamed('Lakeside Walk', 'Walk', 'Dog Walk');
  assert.equal(renamed(once, 'Walk', 'Dog Walk'), once);
});

test('renamed: non-ASCII word boundaries', () => {
  assert.equal(renamed('Château Walk', 'Walk', 'Dog Walk'), 'Château Dog Walk');
  assert.equal(renamed('ÄWalk', 'Walk', 'Dog Walk'), 'ÄWalk');
  assert.equal(renamed('Café Walk', 'Café', 'Bistro'), 'Bistro Walk');
});

test('renamed: literal text, spaces tidied, empty result refused, empty find is off', () => {
  assert.equal(renamed('A (Walk)', '(Walk)', '$1 x'), 'A $1 x');
  assert.equal(renamed('a.b c', 'a.b', 'z'), 'z c');
  assert.equal(renamed('axb c', 'a.b', 'z'), 'axb c');
  assert.equal(renamed('Riverside Walk Loop', 'Walk', ''), 'Riverside Loop');
  assert.equal(renamed('Walk', 'Walk', ''), 'Walk');
  assert.equal(renamed('Riverside  Run', 'Walk', 'x'), 'Riverside  Run');
  assert.equal(renamed('Riverside Walk', '', 'x'), 'Riverside Walk');
  assert.equal(renamed('', 'Walk', 'x'), '');
});

test('planRow and needsChange', () => {
  const row = { name: 'Riverside Walk', dogIds: [7] };
  assert.deepEqual(planRow(row, { dogId: 7, find: 'Walk', replace: 'Dog Walk' }), { addDog: false, newName: 'Riverside Dog Walk', tooLong: false });
  assert.deepEqual(planRow(row, { dogId: 8, find: '', replace: '' }), { addDog: true, newName: null, tooLong: false });
  assert.deepEqual(planRow(row, { dogId: null, find: 'Run', replace: 'x' }), { addDog: false, newName: null, tooLong: false });
  const long = planRow(row, { dogId: null, find: 'Walk', replace: 'x'.repeat(MAX_NAME_LENGTH) });
  assert.equal(long.tooLong, true);
  assert.equal(needsChange(long), false);
  assert.equal(needsChange({ addDog: true, newName: null, tooLong: true }), true);
});

test('MAX_NAME_LENGTH is the measured Garmin limit, counted as String.length', () => {
  assert.equal(MAX_NAME_LENGTH, 200);
  assert.equal(planRow({ name: 'Walk', dogIds: [] }, { dogId: null, find: 'Walk', replace: 'x'.repeat(200) }).tooLong, false);
  assert.equal(planRow({ name: 'Walk', dogIds: [] }, { dogId: null, find: 'Walk', replace: 'x'.repeat(199) + '🐕' }).tooLong, true);
});

test('applyLabel names what the run will do', () => {
  assert.equal(applyLabel('Biscuit', true, 73), 'Add Biscuit + rename 73');
  assert.equal(applyLabel(null, true, 73), 'Rename 73');
  assert.equal(applyLabel('Biscuit', false, 73), 'Add Biscuit to 73');
  assert.equal(applyLabel(null, false, 73), 'Add dog');
});

test('confirmLines: count, up to three samples, dog line', () => {
  const r = (n) => Array.from({ length: n }, (_, i) => ({ oldName: `P${i} Walk`, newName: `P${i} Dog Walk` }));
  assert.deepEqual(confirmLines(r(5), 'Biscuit'), [
    '5 activities will be renamed, e.g.:', 'P0 Walk → P0 Dog Walk', 'P1 Walk → P1 Dog Walk', 'P2 Walk → P2 Dog Walk',
    'Biscuit will be added where missing.']);
  assert.deepEqual(confirmLines(r(1), null), ['1 activity will be renamed, e.g.:', 'P0 Walk → P0 Dog Walk']);
  assert.deepEqual(confirmLines([], 'Biscuit'), ['None of the ticked names would change.', 'Biscuit will be added where missing.']);
});

test('runSummary counts and leaves out zero extras', () => {
  const res = (o) => ({ changed: [], skipped: [], tooLong: [], stale: [], failed: null, stopped: false, ...o });
  assert.equal(runSummary(res({ changed: Array(70), skipped: [1, 2, 3], tooLong: [4], stale: [5] })), 'Done: 70 changed, 3 needed nothing, 1 too long, 1 changed since preview.');
  assert.equal(runSummary(res({ changed: Array(2) })), 'Done: 2 changed, 0 needed nothing.');
  assert.equal(runSummary(res({ changed: Array(2), stopped: true })), 'Stopped: 2 changed, 0 needed nothing.');
});

test('undoSummary reports dogs, names and left-alone separately', () => {
  const rev = (dog, name) => ({ id: 1, dogRemoved: dog, nameRestored: name });
  const res = (o) => ({ reverted: [], leftAlone: [], skipped: [], failed: null, stopped: false, ...o });
  assert.equal(undoSummary(res({ reverted: [rev(true, true), rev(true, false)], leftAlone: [2] }), 'Biscuit'),
    'Undone: Biscuit removed from 2, 1 name restored, 1 name changed since and left alone.');
  assert.equal(undoSummary(res({ reverted: [rev(false, true), rev(false, true)] }), null), 'Undone: 2 names restored.');
  assert.equal(undoSummary(res({ reverted: [rev(true, false)] }), 'Biscuit'), 'Undone: Biscuit removed from 1.');
  assert.equal(undoSummary(res({ skipped: [1] }), 'Biscuit'), 'Undone: nothing needed changing.');
});

test('renamed: stray spaces in the replacement keep a second run harmless', () => {
  for (const replace of ['Dog Walk ', ' Dog Walk', 'Dog  Walk']) {
    const once = renamed('Lakeside Walk', 'Walk', replace);
    assert.equal(once, 'Lakeside Dog Walk', JSON.stringify(replace));
    assert.equal(renamed(once, 'Walk', replace), once, JSON.stringify(replace));
  }
});
