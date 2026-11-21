import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeDogs, removeDog, toRow, matches, rangeToggle, formatDistance, formatDuration,
  fallbackDogs, typeLabel, messageFor, pickDogs,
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

test('matches: name, type, inclusive dates, skip', () => {
  const row = toRow(FULL);
  const any = { nameContains: '', type: '', from: '', to: '', skipDogId: null };
  assert.equal(matches(row, any), true);
  assert.equal(matches(row, { ...any, nameContains: 'DOG' }), true);
  assert.equal(matches(row, { ...any, nameContains: 'run' }), false);
  assert.equal(matches(row, { ...any, type: 'walking' }), true);
  assert.equal(matches(row, { ...any, type: 'running' }), false);
  assert.equal(matches(row, { ...any, from: '2026-11-13', to: '2026-11-13' }), true);
  assert.equal(matches(row, { ...any, from: '2026-11-14' }), false);
  assert.equal(matches(row, { ...any, to: '2026-11-12' }), false);
  assert.equal(matches(row, { ...any, skipDogId: 3 }), false);
  assert.equal(matches(row, { ...any, skipDogId: 9 }), true);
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
    'Garmin is limiting requests. Wait a few minutes and run again; activities that already have the dog are skipped.');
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
