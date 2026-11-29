import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBatch, undoBatch } from '../src/batch.js';
import { ApiError } from '../src/api.js';

// In-memory stand-in for the Garmin API. Each initial value is a dog list (named
// "Walk <id>") or { dogs, name }. `failOnWrite` maps a write number (1-based) to an
// error to throw; `dropWrites` / `dropNames` make writes succeed without storing.
function fakeApi(initial, { failOnWrite = {}, dropWrites = false, dropNames = false } = {}) {
  const store = new Map(Object.entries(initial).map(([id, v]) => [Number(id),
    v === null || Array.isArray(v) ? { dogs: v, name: `Walk ${id}` } : { ...v }]));
  const writes = [];
  return {
    writes,
    store,
    async getActivity(id) {
      const { dogs, name } = store.get(id);
      return { activityId: id, activityName: name, metadataDTO: { dogProfileIds: dogs ?? null } };
    },
    async updateActivity(id, changes) {
      writes.push([id, changes]);
      const err = failOnWrite[writes.length];
      if (err) throw err;
      if (dropWrites) return;
      const e = store.get(id);
      if (changes.dogProfileIds !== undefined) e.dogs = changes.dogProfileIds;
      if (changes.activityName !== undefined && !dropNames) e.name = changes.activityName;
    },
  };
}

const d = (ids) => ({ dogProfileIds: ids });
const rows = (...ids) => ids.map((id) => ({ id, name: `Walk ${id}`, date: '2026-11-01', previewName: null }));
const sleeps = [];
const sleep = async (ms) => { sleeps.push(ms); };
const base = { dogId: 7, rename: null, sleep, shouldStop: () => false, onProgress: () => {} };
const walkToDogWalk = { find: 'Walk', replace: 'Dog Walk' };
const ids = (changed) => changed.map((e) => e.id);

test('adds to rows missing the dog, skips those that have it, sends only merged ids', async () => {
  const api = fakeApi({ 1: null, 2: [7], 3: [3] });
  const r = await runBatch({ ...base, api, rows: rows(1, 2, 3) });
  assert.deepEqual(r.changed, [{ id: 1, dogAdded: true }, { id: 3, dogAdded: true }]);
  assert.deepEqual(r.skipped, [2]);
  assert.equal(r.failed, null);
  assert.equal(r.stopped, false);
  assert.deepEqual(api.writes, [[1, d([7])], [3, d([3, 7])]]);
});

test('stops on first write failure and reports it', async () => {
  const api = fakeApi({ 1: [], 2: [], 3: [] }, { failOnWrite: { 2: new ApiError('auth', 401) } });
  const r = await runBatch({ ...base, api, rows: rows(1, 2, 3) });
  assert.deepEqual(ids(r.changed), [1]);
  assert.equal(r.failed.id, 2);
  assert.equal(r.failed.error.kind, 'auth');
  assert.equal(api.writes.length, 2);
});

test('stops when verification does not show the dog', async () => {
  const api = fakeApi({ 1: [], 2: [] }, { dropWrites: true });
  const r = await runBatch({ ...base, api, rows: rows(1, 2) });
  assert.deepEqual(r.changed, []);
  assert.equal(r.failed.id, 1);
  assert.match(r.failed.error.message, /did not keep the dog/);
  assert.equal(api.writes.length, 1);
});

test('honours shouldStop between rows', async () => {
  const api = fakeApi({ 1: [], 2: [], 3: [] });
  let n = 0;
  const r = await runBatch({ ...base, api, rows: rows(1, 2, 3), shouldStop: () => n++ >= 1 });
  assert.equal(r.stopped, true);
  assert.deepEqual(ids(r.changed), [1]);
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

test('progress carries the entries changed so far', async () => {
  const api = fakeApi({ 1: [], 2: [7], 3: [] });
  const seen = [];
  await runBatch({ ...base, api, rows: rows(1, 2, 3), onProgress: (p) => seen.push(ids(p.changed)) });
  assert.deepEqual(seen, [[1], [1], [1, 3]]);
});

test('renames only, leaving dogs alone', async () => {
  const api = fakeApi({ 1: { dogs: [7], name: 'Riverside Walk' } });
  const r = await runBatch({ ...base, api, dogId: null, rename: walkToDogWalk, rows: [{ id: 1, previewName: 'Riverside Dog Walk' }] });
  assert.deepEqual(api.writes, [[1, { activityName: 'Riverside Dog Walk' }]]);
  assert.deepEqual(r.changed, [{ id: 1, dogAdded: false, oldName: 'Riverside Walk', newName: 'Riverside Dog Walk' }]);
  assert.deepEqual(api.store.get(1).dogs, [7]);
});

test('dog and rename go in one write', async () => {
  const api = fakeApi({ 1: { dogs: null, name: 'Riverside Walk' } });
  const r = await runBatch({ ...base, api, rename: walkToDogWalk, rows: [{ id: 1, previewName: 'Riverside Dog Walk' }] });
  assert.deepEqual(api.writes, [[1, { activityName: 'Riverside Dog Walk', dogProfileIds: [7] }]]);
  assert.deepEqual(r.changed, [{ id: 1, dogAdded: true, oldName: 'Riverside Walk', newName: 'Riverside Dog Walk' }]);
});

test('already renamed and has dog: skipped, no write', async () => {
  const api = fakeApi({ 1: { dogs: [7], name: 'Riverside Dog Walk' } });
  const r = await runBatch({ ...base, api, rename: walkToDogWalk, rows: [{ id: 1, previewName: null }] });
  assert.deepEqual(r.skipped, [1]);
  assert.deepEqual(api.writes, []);
});

test('live name differs from preview: stale, dog still added', async () => {
  const api = fakeApi({ 1: { dogs: [], name: 'Hillside Walk' } });
  const r = await runBatch({ ...base, api, rename: walkToDogWalk, rows: [{ id: 1, previewName: 'Riverside Dog Walk' }] });
  assert.deepEqual(r.stale, [1]);
  assert.deepEqual(api.writes, [[1, d([7])]]);
  assert.deepEqual(r.changed, [{ id: 1, dogAdded: true }]);
  assert.equal(api.store.get(1).name, 'Hillside Walk');
});

test('too long: counted, not stopped, next row still runs', async () => {
  const long = `${'x'.repeat(197)} Walk`;
  const api = fakeApi({ 1: { dogs: [7], name: long }, 2: { dogs: [7], name: 'Riverside Walk' } });
  const r = await runBatch({ ...base, api, rename: walkToDogWalk, rows: [
    { id: 1, previewName: `${'x'.repeat(197)} Dog Walk` }, { id: 2, previewName: 'Riverside Dog Walk' }] });
  assert.deepEqual(r.tooLong, [1]);
  assert.deepEqual(r.skipped, []);
  assert.equal(r.failed, null);
  assert.deepEqual(api.writes, [[2, { activityName: 'Riverside Dog Walk' }]]);
});

test('untitled activity reads as empty and is skipped', async () => {
  const api = fakeApi({ 1: { dogs: [7], name: null } });
  const r = await runBatch({ ...base, api, rename: walkToDogWalk, rows: [{ id: 1, previewName: null }] });
  assert.deepEqual(r.skipped, [1]);
  assert.equal(r.failed, null);
  assert.deepEqual(api.writes, []);
});

test('refuses an activity whose name is not a string', async () => {
  const api = fakeApi({ 1: { dogs: [], name: 42 } });
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.match(r.failed.error.message, /unexpected/i);
  assert.deepEqual(api.writes, []);
});

test('stops when Garmin does not keep the new name', async () => {
  const api = fakeApi({ 1: { dogs: [7], name: 'Riverside Walk' } }, { dropNames: true });
  const r = await runBatch({ ...base, api, rename: walkToDogWalk, rows: [{ id: 1, previewName: 'Riverside Dog Walk' }] });
  assert.deepEqual(r.changed, []);
  assert.match(r.failed.error.message, /did not keep the new name/);
});

test('undo removes only the batch dog and keeps others', async () => {
  const api = fakeApi({ 1: [3], 2: [] });
  const run = await runBatch({ ...base, api, rows: rows(1, 2) });
  assert.deepEqual(ids(run.changed), [1, 2]);
  const r = await undoBatch({ ...base, api, entries: run.changed });
  assert.deepEqual(r.reverted, [{ id: 1, dogRemoved: true, nameRestored: false }, { id: 2, dogRemoved: true, nameRestored: false }]);
  assert.deepEqual(api.store.get(1).dogs, [3]);
  assert.deepEqual(api.store.get(2).dogs, []);
  assert.deepEqual(api.writes.slice(2), [[1, d([3])], [2, d([])]]);
});

test('undo skips activities where the dog is already gone', async () => {
  const api = fakeApi({ 1: [], 2: [7] });
  const r = await undoBatch({ ...base, api, entries: [{ id: 1, dogAdded: true }, { id: 2, dogAdded: true }] });
  assert.deepEqual(r.skipped, [1]);
  assert.deepEqual(api.writes, [[2, d([])]]);
});

test('undo restores name and removes dog in one write', async () => {
  const api = fakeApi({ 1: { dogs: [7], name: 'Riverside Dog Walk' } });
  const r = await undoBatch({ ...base, api, entries: [{ id: 1, dogAdded: true, oldName: 'Riverside Walk', newName: 'Riverside Dog Walk' }] });
  assert.deepEqual(api.writes, [[1, { dogProfileIds: [], activityName: 'Riverside Walk' }]]);
  assert.deepEqual(r.reverted, [{ id: 1, dogRemoved: true, nameRestored: true }]);
  assert.equal(api.store.get(1).name, 'Riverside Walk');
});

test('undo leaves a hand-edited name alone but still removes the dog', async () => {
  const api = fakeApi({ 1: { dogs: [7], name: 'My Walk' } });
  const r = await undoBatch({ ...base, api, entries: [{ id: 1, dogAdded: true, oldName: 'Riverside Walk', newName: 'Riverside Dog Walk' }] });
  assert.deepEqual(r.leftAlone, [1]);
  assert.deepEqual(r.reverted, [{ id: 1, dogRemoved: true, nameRestored: false }]);
  assert.deepEqual(api.writes, [[1, d([])]]);
  assert.equal(api.store.get(1).name, 'My Walk');
});

test('undo of a rename-only entry leaves the dog list alone', async () => {
  const api = fakeApi({ 1: { dogs: [7], name: 'Riverside Dog Walk' } });
  await undoBatch({ ...base, api, entries: [{ id: 1, dogAdded: false, oldName: 'Riverside Walk', newName: 'Riverside Dog Walk' }] });
  assert.deepEqual(api.writes, [[1, { activityName: 'Riverside Walk' }]]);
});

test('undo of a v1-style entry (dogAdded only) removes just the dog', async () => {
  const api = fakeApi({ 1: { dogs: [7], name: 'Riverside Dog Walk' } });
  const r = await undoBatch({ ...base, api, entries: [{ id: 1, date: '2026-11-01', dogAdded: true }] });
  assert.deepEqual(api.writes, [[1, d([])]]);
  assert.deepEqual(r.reverted, [{ id: 1, dogRemoved: true, nameRestored: false }]);
});

test('undo stops when Garmin does not restore the old name', async () => {
  const api = fakeApi({ 1: { dogs: [], name: 'Riverside Dog Walk' } }, { dropNames: true });
  const r = await undoBatch({ ...base, api, entries: [{ id: 1, dogAdded: false, oldName: 'Riverside Walk', newName: 'Riverside Dog Walk' }] });
  assert.deepEqual(r.reverted, []);
  assert.match(r.failed.error.message, /old name/);
});

// Older shape: dogProfileIds and hasDog sent as null for activities with no dog.
// Anything else that lacks a list is an unknown shape and must not be overwritten.
function shapeApi(reads) {
  const writes = [];
  return {
    writes,
    async getActivity() { return reads.shift(); },
    async updateActivity(id, changes) { writes.push([id, changes]); },
  };
}

test('treats null dogProfileIds with hasDog null as no dogs', async () => {
  const api = shapeApi([{ metadataDTO: { hasDog: null, dogProfileIds: null } }, { metadataDTO: { hasDog: true, dogProfileIds: [7] } }]);
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.deepEqual(ids(r.changed), [1]);
  assert.deepEqual(api.writes, [[1, d([7])]]);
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
  const r = await undoBatch({ ...base, api, entries: [{ id: 1, dogAdded: true }] });
  assert.equal(r.failed.id, 1);
  assert.deepEqual(r.reverted, []);
});

// Measured 2026-11-21: an untagged activity's metadataDTO has no hasDog or
// dogProfileIds keys at all (absent, not null).
test('treats absent dog keys as no dogs', async () => {
  const api = shapeApi([{ metadataDTO: { isOriginal: true } }, { metadataDTO: { hasDog: true, dogProfileIds: [7] } }]);
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.deepEqual(ids(r.changed), [1]);
  assert.deepEqual(api.writes, [[1, d([7])]]);
});

test('stops on 429 without counting the activity', async () => {
  const api = fakeApi({ 1: [], 2: [], 3: [] }, { failOnWrite: { 2: new ApiError('rateLimit', 429) } });
  const r = await runBatch({ ...base, api, rows: rows(1, 2, 3) });
  assert.deepEqual(ids(r.changed), [1]);
  assert.equal(r.failed.id, 2);
  assert.equal(r.failed.error.kind, 'rateLimit');
});

test('a login page on the verify read stops the batch without counting the activity', async () => {
  const reads = [{ metadataDTO: {} }];
  const api = {
    writes: [],
    async getActivity() { if (reads.length) return reads.shift(); throw new ApiError('notJson', 200); },
    async updateActivity(id, changes) { this.writes.push([id, changes]); },
  };
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.deepEqual(r.changed, []);
  assert.equal(r.failed.error.kind, 'notJson');
});

test('stops when Garmin drops another dog during the write', async () => {
  const api = shapeApi([{ metadataDTO: { hasDog: true, dogProfileIds: [3] } }, { metadataDTO: { hasDog: true, dogProfileIds: [7] } }]);
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.deepEqual(r.changed, []);
  assert.match(r.failed.error.message, /another dog/);
});

test('undo stops when Garmin drops a dog it should have kept', async () => {
  const api = shapeApi([{ metadataDTO: { hasDog: true, dogProfileIds: [3, 7] } }, { metadataDTO: { hasDog: false } }]);
  const r = await undoBatch({ ...base, api, entries: [{ id: 1, dogAdded: true }] });
  assert.deepEqual(r.reverted, []);
  assert.match(r.failed.error.message, /another dog/);
});

test('a rename-only write that drops a dog stops the batch', async () => {
  const api = shapeApi([
    { activityName: 'Riverside Walk', metadataDTO: { dogProfileIds: [3] } },
    { activityName: 'Riverside Dog Walk', metadataDTO: { dogProfileIds: [] } }]);
  const r = await runBatch({ ...base, api, dogId: null, rename: walkToDogWalk, rows: [{ id: 1, previewName: 'Riverside Dog Walk' }] });
  assert.match(r.failed.error.message, /another dog/);
});

test('a dog-only write that changes the name stops the batch', async () => {
  const api = shapeApi([
    { activityName: 'Riverside Walk', metadataDTO: { dogProfileIds: [] } },
    { activityName: 'Something else', metadataDTO: { dogProfileIds: [7] } }]);
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.match(r.failed.error.message, /name/);
});

test('undo of a name that drops a dog stops', async () => {
  const api = shapeApi([
    { activityName: 'Riverside Dog Walk', metadataDTO: { dogProfileIds: [3] } },
    { activityName: 'Riverside Walk', metadataDTO: { dogProfileIds: [] } }]);
  const r = await undoBatch({ ...base, api, entries: [{ id: 1, dogAdded: false, oldName: 'Riverside Walk', newName: 'Riverside Dog Walk' }] });
  assert.match(r.failed.error.message, /another dog/);
});

test('a failure after the write was sent carries the entry, so undo can still reach it', async () => {
  const api = fakeApi({ 1: { dogs: [7], name: 'Riverside Walk' } }, { dropNames: true });
  const r = await runBatch({ ...base, api, rename: walkToDogWalk, rows: [{ id: 1, previewName: 'Riverside Dog Walk' }] });
  assert.deepEqual(r.failed.entry, { id: 1, dogAdded: false, oldName: 'Riverside Walk', newName: 'Riverside Dog Walk' });
  const thrown = fakeApi({ 1: [] }, { failOnWrite: { 1: new ApiError('http', 500) } });
  const t = await runBatch({ ...base, api: thrown, rows: rows(1) });
  assert.deepEqual(t.failed.entry, { id: 1, dogAdded: true });
});

test('a failure before any write carries no entry', async () => {
  const api = shapeApi([{ activityId: 1 }]);
  const r = await runBatch({ ...base, api, rows: rows(1) });
  assert.equal(r.failed.entry, undefined);
});

test('a rename-only write that adds a dog stops the batch', async () => {
  const api = shapeApi([
    { activityName: 'Riverside Walk', metadataDTO: { dogProfileIds: [3] } },
    { activityName: 'Riverside Dog Walk', metadataDTO: { dogProfileIds: [3, 9] } }]);
  const r = await runBatch({ ...base, api, dogId: null, rename: walkToDogWalk, rows: [{ id: 1, previewName: 'Riverside Dog Walk' }] });
  assert.match(r.failed.error.message, /changed the dogs/);
});

test('a failed undo write on a hand-edited activity keeps it out of leftAlone, so the record keeps it', async () => {
  const api = fakeApi({ 1: { dogs: [7], name: 'My Walk' } }, { failOnWrite: { 1: new ApiError('rateLimit', 429) } });
  const r = await undoBatch({ ...base, api, entries: [{ id: 1, dogAdded: true, oldName: 'Riverside Walk', newName: 'Riverside Dog Walk' }] });
  assert.equal(r.failed.id, 1);
  assert.deepEqual(r.leftAlone, []);
});
