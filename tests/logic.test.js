import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeDogs, removeDog, toRow, matches, rangeToggle, formatDistance, formatDuration,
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
  activityType: { typeKey: 'walking' }, distance: 2230, duration: 2160, locationName: 'Vienna', dogProfileIds: [3],
};

test('toRow handles a full row and a sparse manual activity', () => {
  assert.deepEqual(toRow(FULL), {
    id: 1, date: '2026-11-13', name: 'Dog Walking', type: 'walking',
    distanceKm: 2.23, durationSec: 2160, place: 'Vienna', dogIds: [3],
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
