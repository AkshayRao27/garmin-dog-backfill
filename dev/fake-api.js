// Fake Garmin API for dev/harness.html. Add ?fail429=5 to the URL to make the
// fifth write answer 429, or ?nodogs=1 to make the dog lookup fail.
(function () {
  const params = new URLSearchParams(location.search);
  const fail429 = Number(params.get('fail429') || 0);
  const types = ['walking', 'running', 'stand_up_paddleboarding'];
  const names = { walking: 'Dog Walking', running: 'Afternoon Run', stand_up_paddleboarding: 'Lake SUP' };
  const store = new Map();
  const list = [];
  for (let i = 0; i < 150; i++) {
    const type = types[i % 3];
    const d = new Date(Date.UTC(2026, 10, 20) - i * 86400000);
    const id = 1000 + i;
    const dogs = i % 10 === 0 ? [1001] : null;
    store.set(id, dogs);
    list.push({
      activityId: id,
      startTimeLocal: d.toISOString().slice(0, 10) + ' 08:00:00',
      activityName: i === 4 ? 'A very long activity name that should be cut off with an ellipsis in the table' : names[type],
      activityType: { typeKey: type },
      distance: i % 7 === 0 ? null : 1500 + i * 37,
      duration: i % 7 === 0 ? null : 1200 + i * 41,
      locationName: i % 5 === 0 ? null : 'Lakeside',
      dogProfileIds: dogs,
    });
  }
  // Keep fake writes across reloads so the persisted undo can be checked.
  try {
    for (const [id, ids] of JSON.parse(sessionStorage.getItem('fakeStore') || '[]')) store.set(id, ids);
  } catch {
    // start fresh
  }
  const persist = () => sessionStorage.setItem('fakeStore', JSON.stringify([...store]));
  let writes = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const err = (kind, status) => Object.assign(new Error(kind), { kind, status });
  window.__fakeStore = store;
  window.__dogBackfillFakeApi = {
    async listActivities(onPage) {
      const out = [];
      for (let s = 0; s < list.length; s += 100) {
        await wait(150);
        out.push(...list.slice(s, s + 100).map((a) => ({ ...a, dogProfileIds: store.get(a.activityId) })));
        if (onPage) onPage(out.length);
      }
      return out;
    },
    async getActivity(id) {
      await wait(20);
      const ids = store.get(id);
      return { activityId: id, metadataDTO: { hasDog: ids && ids.length ? true : null, dogProfileIds: ids } };
    },
    async setDogs(id, ids) {
      writes++;
      await wait(20);
      if (fail429 && writes === fail429) throw err('rateLimit', 429);
      store.set(id, ids);
      persist();
    },
    async listDogs() {
      if (params.get('nodogs')) throw err('http', 404);
      return [{ id: 1001, name: 'Biscuit' }, { id: 1002, name: 'Pepper' }];
    },
  };
})();
