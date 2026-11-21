import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBatch, undoBatch } from '../src/batch.js';
import { ApiError } from '../src/api.js';

// In-memory stand-in for the Garmin API. `failOnWrite` maps a write number (1-based)
// to an error to throw; `dropWrites` makes writes succeed without storing anything.
function fakeApi(initial, { failOnWrite = {}, dropWrites = false } = {}) {
  const store = new Map(Object.entries(initial).map(([id, ids]) => [Number(id), ids]));
  const writes = [];
  return {
    writes,
    store,
    async getActivity(id) {
      return { activityId: id, metadataDTO: { dogProfileIds: store.get(id) ?? null } };
    },
    async setDogs(id, ids) {
      writes.push([id, ids]);
      const err = failOnWrite[writes.length];
      if (err) throw err;
      if (!dropWrites) store.set(id, ids);
    },
  };
}

const rows = (...ids) => ids.map((id) => ({ id, name: `Walk ${id}`, date: '2026-11-01' }));
const sleeps = [];
const sleep = async (ms) => { sleeps.push(ms); };
const base = { dogId: 7, sleep, shouldStop: () => false, onProgress: () => {} };

test('adds to rows missing the dog, skips those that have it, sends only merged ids', async () => {
  const api = fakeApi({ 1: null, 2: [7], 3: [3] });
  const r = await runBatch({ ...base, api, rows: rows(1, 2, 3) });
  assert.deepEqual(r.added, [1, 3]);
  assert.deepEqual(r.skipped, [2]);
  assert.equal(r.failed, null);
  assert.equal(r.stopped, false);
  assert.deepEqual(api.writes, [[1, [7]], [3, [3, 7]]]);
});

test('stops on first write failure and reports it', async () => {
  const api = fakeApi({ 1: [], 2: [], 3: [] }, { failOnWrite: { 2: new ApiError('auth', 401) } });
  const r = await runBatch({ ...base, api, rows: rows(1, 2, 3) });
  assert.deepEqual(r.added, [1]);
  assert.equal(r.failed.id, 2);
  assert.equal(r.failed.error.kind, 'auth');
  assert.equal(api.writes.length, 2);
});

test('stops when verification does not show the dog', async () => {
  const api = fakeApi({ 1: [], 2: [] }, { dropWrites: true });
  const r = await runBatch({ ...base, api, rows: rows(1, 2) });
  assert.deepEqual(r.added, []);
  assert.equal(r.failed.id, 1);
  assert.match(r.failed.error.message, /did not keep the dog/);
  assert.equal(api.writes.length, 1);
});

test('honours shouldStop between rows', async () => {
  const api = fakeApi({ 1: [], 2: [], 3: [] });
  let n = 0;
  const r = await runBatch({ ...base, api, rows: rows(1, 2, 3), shouldStop: () => n++ >= 1 });
  assert.equal(r.stopped, true);
  assert.deepEqual(r.added, [1]);
  assert.equal(api.writes.length, 1);
});

test('sleeps delayMs between writes only', async () => {
  sleeps.length = 0;
  const api = fakeApi({ 1: [], 2: [7], 3: [], 4: [] });
  await runBatch({ ...base, api, rows: rows(1, 2, 3, 4) });
  assert.deepEqual(sleeps, [1000, 1000]);
});

test('reports progress for every row', async () => {
  const api = fakeApi({ 1: [], 2: [7] });
  const seen = [];
  await runBatch({ ...base, api, rows: rows(1, 2), onProgress: (p) => seen.push([p.done, p.total, p.row.id]) });
  assert.deepEqual(seen, [[1, 2, 1], [2, 2, 2]]);
});

test('progress carries the ids added so far', async () => {
  const api = fakeApi({ 1: [], 2: [7], 3: [] });
  const seen = [];
  await runBatch({ ...base, api, rows: rows(1, 2, 3), onProgress: (p) => seen.push(p.added) });
  assert.deepEqual(seen, [[1], [1], [1, 3]]);
});

test('undo removes only the batch dog and keeps others', async () => {
  const api = fakeApi({ 1: [3], 2: [] });
  const added = await runBatch({ ...base, api, rows: rows(1, 2) });
  assert.deepEqual(added.added, [1, 2]);
  const r = await undoBatch({ ...base, api, ids: added.added });
  assert.deepEqual(r.added, [1, 2]);
  assert.deepEqual(api.store.get(1), [3]);
  assert.deepEqual(api.store.get(2), []);
  assert.deepEqual(api.writes.slice(2), [[1, [3]], [2, []]]);
});

test('undo skips activities where the dog is already gone', async () => {
  const api = fakeApi({ 1: [], 2: [7] });
  const r = await undoBatch({ ...base, api, ids: [1, 2] });
  assert.deepEqual(r.skipped, [1]);
  assert.deepEqual(api.writes, [[2, []]]);
});

// Older shape: dogProfileIds and hasDog sent as null for activities with no dog.
// Anything else that lacks a list is an unknown shape and must not be overwritten.
function shapeApi(reads) {
  const writes = [];
  return {
    writes,
    async getActivity() { return reads.shift(); },
    async setDogs(id, ids) { writes.push([id, ids]); },
  };
}

test('treats null dogProfileIds with hasDog null as no dogs', async () => {
  const api = shapeApi([{ metadataDTO: { hasDog: null, dogProfileIds: null } }, { metadataDTO: { hasDog: true, dogProfileIds: [7] } }]);
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.deepEqual(r.added, [1]);
  assert.deepEqual(api.writes, [[1, [7]]]);
});

test('refuses to write when the activity has no metadataDTO', async () => {
  const api = shapeApi([{ activityId: 1 }]);
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.equal(r.failed.id, 1);
  assert.match(r.failed.error.message, /unexpected/i);
  assert.deepEqual(api.writes, []);
});

test('refuses to write when hasDog is true but the dog list is missing', async () => {
  const api = shapeApi([{ metadataDTO: { hasDog: true, dogProfileIds: null } }]);
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.equal(r.failed.id, 1);
  assert.deepEqual(api.writes, []);
});

test('undo verification fails when the re-read has no metadataDTO', async () => {
  const api = shapeApi([{ metadataDTO: { hasDog: true, dogProfileIds: [7] } }, {}]);
  const r = await undoBatch({ ...base, api, ids: [1] });
  assert.equal(r.failed.id, 1);
  assert.deepEqual(r.added, []);
});

// Measured 2026-11-21: an untagged activity's metadataDTO has no hasDog or
// dogProfileIds keys at all (absent, not null).
test('treats absent dog keys as no dogs', async () => {
  const api = shapeApi([{ metadataDTO: { isOriginal: true } }, { metadataDTO: { hasDog: true, dogProfileIds: [7] } }]);
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.deepEqual(r.added, [1]);
  assert.deepEqual(api.writes, [[1, [7]]]);
});

test('stops on 429 without counting the activity', async () => {
  const api = fakeApi({ 1: [], 2: [], 3: [] }, { failOnWrite: { 2: new ApiError('rateLimit', 429) } });
  const r = await runBatch({ ...base, api, rows: rows(1, 2, 3) });
  assert.deepEqual(r.added, [1]);
  assert.equal(r.failed.id, 2);
  assert.equal(r.failed.error.kind, 'rateLimit');
});

test('a login page on the verify read stops the batch without counting the activity', async () => {
  const reads = [{ metadataDTO: {} }];
  const api = {
    writes: [],
    async getActivity() { if (reads.length) return reads.shift(); throw new ApiError('notJson', 200); },
    async setDogs(id, ids) { this.writes.push([id, ids]); },
  };
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.deepEqual(r.added, []);
  assert.equal(r.failed.error.kind, 'notJson');
});

test('stops when Garmin drops another dog during the write', async () => {
  const api = shapeApi([{ metadataDTO: { hasDog: true, dogProfileIds: [3] } }, { metadataDTO: { hasDog: true, dogProfileIds: [7] } }]);
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.deepEqual(r.added, []);
  assert.match(r.failed.error.message, /another dog/);
});

test('undo stops when Garmin drops a dog it should have kept', async () => {
  const api = shapeApi([{ metadataDTO: { hasDog: true, dogProfileIds: [3, 7] } }, { metadataDTO: { hasDog: false } }]);
  const r = await undoBatch({ ...base, api, ids: [1] });
  assert.deepEqual(r.added, []);
  assert.match(r.failed.error.message, /another dog/);
});
