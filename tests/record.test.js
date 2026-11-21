import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEY, makeRecord, saveRecord, loadRecord, clearRecord, recordFilename } from '../src/record.js';

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };

const rec = makeRecord({
  at: '2026-11-21T15:00:00.000Z', dogId: 1001, dogName: 'Biscuit',
  activities: [{ id: 1, date: '2026-11-13', name: 'Dog Walking', type: 'walking', place: 'x' }],
});

test('makeRecord keeps only id, date and name per activity', () => {
  assert.deepEqual(rec, {
    v: 1, at: '2026-11-21T15:00:00.000Z', dogId: 1001, dogName: 'Biscuit',
    activities: [{ id: 1, date: '2026-11-13', name: 'Dog Walking' }],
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

test('load rejects missing, corrupt or wrong-version records', () => {
  const s = memStorage();
  assert.equal(loadRecord(s), null);
  s.setItem(KEY, '{not json');
  assert.equal(loadRecord(s), null);
  s.setItem(KEY, JSON.stringify({ ...rec, v: 2 }));
  assert.equal(loadRecord(s), null);
  s.setItem(KEY, JSON.stringify({ ...rec, activities: 'x' }));
  assert.equal(loadRecord(s), null);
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
