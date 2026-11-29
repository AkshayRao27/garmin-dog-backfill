import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEY, makeRecord, saveRecord, loadRecord, clearRecord, recordFilename, pruneRecord } from '../src/record.js';

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };

const rows = [
  { id: 1, date: '2026-11-13', name: 'Riverside Walk', type: 'walking', place: 'x' },
  { id: 2, date: '2026-11-12', name: 'Hillside Walk', type: 'walking', place: 'y' },
];
const rec = makeRecord({
  at: '2026-11-21T15:00:00.000Z', dogId: 1001, dogName: 'Biscuit', rename: { find: 'Walk', replace: 'Dog Walk' },
  changed: [{ id: 1, dogAdded: true, oldName: 'Riverside Walk', newName: 'Riverside Dog Walk' }, { id: 2, dogAdded: true }],
  rows,
});

test('makeRecord builds the v2 shape with dates from the rows', () => {
  assert.deepEqual(rec, {
    v: 2, at: '2026-11-21T15:00:00.000Z', dogId: 1001, dogName: 'Biscuit', rename: { find: 'Walk', replace: 'Dog Walk' },
    activities: [
      { id: 1, date: '2026-11-13', dogAdded: true, oldName: 'Riverside Walk', newName: 'Riverside Dog Walk' },
      { id: 2, date: '2026-11-12', dogAdded: true },
    ],
  });
});

test('save then load round-trips under the fixed key', () => {
  const s = memStorage();
  assert.equal(saveRecord(s, rec), true);
  assert.ok(s.m.has(KEY));
  assert.equal(KEY, 'dogBackfill.lastBatch');
  assert.deepEqual(loadRecord(s), rec);
  clearRecord(s);
  assert.equal(loadRecord(s), null);
});

test('a rename-only record with no dog loads', () => {
  const s = memStorage();
  const r = makeRecord({ at: rec.at, dogId: null, dogName: null, rename: rec.rename, changed: [{ id: 1, dogAdded: false, oldName: 'Riverside Walk', newName: 'Riverside Dog Walk' }], rows });
  saveRecord(s, r);
  assert.deepEqual(loadRecord(s), r);
});

test('a v1 record from the previous version loads as v2', () => {
  const s = memStorage();
  s.setItem(KEY, JSON.stringify({ v: 1, at: rec.at, dogId: 1001, dogName: 'Biscuit', activities: [{ id: 1, date: '2026-11-13', name: 'Dog Walking' }] }));
  assert.deepEqual(loadRecord(s), {
    v: 2, at: rec.at, dogId: 1001, dogName: 'Biscuit', rename: null,
    activities: [{ id: 1, date: '2026-11-13', dogAdded: true }],
  });
});

test('load rejects missing, corrupt, wrong-version or malformed records', () => {
  const s = memStorage();
  assert.equal(loadRecord(s), null);
  for (const bad of [
    '{not json',
    JSON.stringify({ ...rec, v: 3 }),
    JSON.stringify({ ...rec, activities: 'x' }),
    JSON.stringify({ ...rec, dogId: '1001' }),
    JSON.stringify({ ...rec, at: 5 }),
    JSON.stringify({ ...rec, activities: [{ id: '1', date: 'x', dogAdded: true }] }),
    JSON.stringify({ ...rec, activities: [{ id: 1, date: 'x', dogAdded: true, oldName: 'a' }] }),
    JSON.stringify({ ...rec, dogId: null, activities: [{ id: 1, date: 'x', dogAdded: true }] }),
    JSON.stringify({ v: 1, at: rec.at, dogId: 1001, dogName: 'B', activities: [{ id: 'x' }] }),
  ]) {
    s.setItem(KEY, bad);
    assert.equal(loadRecord(s), null, bad);
  }
});

test('pruneRecord keeps only activities the undo did not handle', () => {
  const three = { ...rec, activities: [...rec.activities, { id: 3, date: '2026-11-11', dogAdded: true }] };
  const res = { reverted: [{ id: 1, dogRemoved: true, nameRestored: true }], leftAlone: [], skipped: [], failed: { id: 2, error: new Error('x') }, stopped: false };
  assert.deepEqual(pruneRecord(three, res).activities.map((a) => a.id), [2, 3]);
  const leftAlone = { reverted: [{ id: 1, dogRemoved: true, nameRestored: false }], leftAlone: [1], skipped: [2], failed: null, stopped: false };
  assert.equal(pruneRecord(rec, leftAlone), null);
});

test('storage that throws or is missing never breaks the caller', () => {
  assert.equal(saveRecord(throwing, rec), false);
  assert.equal(loadRecord(throwing), null);
  assert.doesNotThrow(() => clearRecord(throwing));
  assert.equal(saveRecord(null, rec), false);
  assert.equal(loadRecord(undefined), null);
});

test('recordFilename uses the record date', () => {
  assert.equal(recordFilename(rec), 'dog-backfill-2026-11-21.json');
});

test('pruneRecord keeps an activity whose undo write failed', () => {
  const one = { ...rec, activities: [rec.activities[0]] };
  const res = { reverted: [], leftAlone: [], skipped: [], failed: { id: 1, error: new Error('429') }, stopped: false };
  assert.deepEqual(pruneRecord(one, res), one);
});
