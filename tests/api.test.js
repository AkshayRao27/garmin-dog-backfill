import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, createApi, getCsrfToken } from '../src/api.js';

// Serves queued responses in order and records every [url, init] it receives.
function fakeFetch(responses) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push([url, init]);
    const r = responses.shift();
    if (!r) throw new Error(`unexpected request ${url}`);
    const contentType = r.contentType ?? (r.body === undefined ? '' : 'application/json;charset=UTF-8');
    const text = r.body === undefined ? '' : typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return {
      status: r.status ?? 200,
      ok: (r.status ?? 200) >= 200 && (r.status ?? 200) < 300,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? contentType : null) },
      text: async () => text,
      json: async () => JSON.parse(text),
    };
  };
  return { fetch, calls };
}

test('updateActivity sends exactly the measured request', async () => {
  const { fetch, calls } = fakeFetch([{ status: 204 }, { status: 204 }, { status: 204 }, { status: 204 }]);
  const api = createApi({ fetch, csrfToken: 'tok' });
  await api.updateActivity(42, { dogProfileIds: [3, 7] });
  const [url, init] = calls[0];
  assert.equal(url, '/gc-api/activity-service/activity/42');
  assert.equal(init.method, 'POST');
  assert.deepEqual(init.headers, {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'connect-csrf-token': 'tok',
    'X-Requested-With': 'XMLHttpRequest',
    'X-HTTP-Method-Override': 'PUT',
  });
  assert.equal(init.credentials, 'same-origin');
  assert.deepEqual(JSON.parse(init.body), { activityId: 42, metadataDTO: { hasDog: true, dogProfileIds: [3, 7] } });

  await api.updateActivity(42, { dogProfileIds: [] });
  assert.deepEqual(JSON.parse(calls[1][1].body), { activityId: 42, metadataDTO: { hasDog: false, dogProfileIds: [] } });

  await api.updateActivity(42, { activityName: 'Riverside Dog Walk' });
  assert.deepEqual(JSON.parse(calls[2][1].body), { activityId: 42, activityName: 'Riverside Dog Walk' });

  await api.updateActivity(42, { dogProfileIds: [7], activityName: 'Riverside Dog Walk' });
  assert.deepEqual(JSON.parse(calls[3][1].body), { activityId: 42, activityName: 'Riverside Dog Walk', metadataDTO: { hasDog: true, dogProfileIds: [7] } });
  assert.equal(calls.length, 4);
});

test('updateActivity with no changes rejects without a request', async () => {
  const { fetch, calls } = fakeFetch([]);
  const api = createApi({ fetch, csrfToken: 'tok' });
  await assert.rejects(api.updateActivity(42, {}));
  assert.equal(calls.length, 0);
});

test('updateActivity resolves on 204 and rejects ApiError kinds', async () => {
  for (const [status, kind] of [[400, 'http'], [401, 'auth'], [403, 'auth'], [429, 'rateLimit'], [500, 'http']]) {
    const { fetch } = fakeFetch([{ status, body: 'nope', contentType: 'text/plain' }]);
    const api = createApi({ fetch, csrfToken: 'tok' });
    await assert.rejects(api.updateActivity(1, { dogProfileIds: [7] }), (e) => e instanceof ApiError && e.kind === kind && e.status === status);
  }
});

test('listActivities pages by 100 until a short page', async () => {
  const page = (n, offset) => Array.from({ length: n }, (_, i) => ({ activityId: offset + i }));
  const { fetch, calls } = fakeFetch([{ body: page(100, 0) }, { body: page(100, 100) }, { body: page(37, 200) }]);
  const api = createApi({ fetch, csrfToken: 'tok' });
  const seen = [];
  const rows = await api.listActivities((n) => seen.push(n));
  assert.equal(rows.length, 237);
  assert.deepEqual(calls.map(([u]) => u), [0, 100, 200].map(
    (s) => `/gc-api/activitylist-service/activities/search/activities?start=${s}&limit=100`));
  assert.deepEqual(seen, [100, 200, 237]);
});

test('listActivities rejects notJson on an HTML 200', async () => {
  const { fetch } = fakeFetch([{ body: '<html>login</html>', contentType: 'text/html' }]);
  const api = createApi({ fetch, csrfToken: 'tok' });
  await assert.rejects(api.listActivities(), (e) => e instanceof ApiError && e.kind === 'notJson');
});

test('getActivity returns the parsed activity', async () => {
  const { fetch, calls } = fakeFetch([{ body: { activityId: 5, metadataDTO: { dogProfileIds: [3] } } }]);
  const api = createApi({ fetch, csrfToken: 'tok' });
  const a = await api.getActivity(5);
  assert.equal(calls[0][0], '/gc-api/activity-service/activity/5');
  assert.deepEqual(a.metadataDTO.dogProfileIds, [3]);
});

test('getCsrfToken returns null when the meta tag is absent', () => {
  assert.equal(getCsrfToken({ querySelector: () => null }), null);
  assert.equal(getCsrfToken({ querySelector: () => ({ content: 'abc' }) }), 'abc');
});

test('activity ids must be positive safe integers', async () => {
  const { fetch, calls } = fakeFetch([]);
  const api = createApi({ fetch, csrfToken: 'tok' });
  for (const bad of ['1/../../x', 0, -5, 1.5, '42', NaN]) {
    await assert.rejects(api.getActivity(bad), (e) => e instanceof ApiError);
    await assert.rejects(api.updateActivity(bad, { dogProfileIds: [7] }), (e) => e instanceof ApiError);
  }
  assert.equal(calls.length, 0);
});

test('listDogs reads active pets and keeps only dogs', async () => {
  const { fetch, calls } = fakeFetch([{ body: [
    { id: 1001, name: 'Biscuit', nickname: null, species: 'dog', status: 'active' },
    { id: 1002, name: 'Pepper', nickname: 'Pep', species: 'dog', status: 'active' },
    { id: 1003, name: 'Tom', nickname: null, species: 'cat', status: 'active' },
  ] }]);
  const api = createApi({ fetch, csrfToken: 'tok' });
  assert.deepEqual(await api.listDogs(), [{ id: 1001, name: 'Biscuit', nickname: null }, { id: 1002, name: 'Pepper', nickname: 'Pep' }]);
  assert.equal(calls[0][0], '/gcx-api/family-api/profile-service/profile/pets?status=active');
  assert.equal(calls[0][1].method ?? 'GET', 'GET');
  assert.equal(calls[0][1].headers['connect-csrf-token'], 'tok');
});

test('listDogs rejects an expired session like the other calls', async () => {
  const { fetch } = fakeFetch([{ status: 401, body: 'no', contentType: 'text/plain' }]);
  const api = createApi({ fetch, csrfToken: 'tok' });
  await assert.rejects(api.listDogs(), (e) => e instanceof ApiError && e.kind === 'auth');
});

test('listDogs passes nickname through for the panel to use', async () => {
  const { fetch } = fakeFetch([{ body: [{ id: 1001, name: null, nickname: 'Bis', species: 'dog' }] }]);
  const api = createApi({ fetch, csrfToken: 'tok' });
  assert.deepEqual(await api.listDogs(), [{ id: 1001, name: null, nickname: 'Bis' }]);
});
