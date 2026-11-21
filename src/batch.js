import { mergeDogs, removeDog } from './logic.js';

// Garmin reports an activity with no dog as dogProfileIds: null (hasDog null).
// Any other shape without a list is unknown, and writing over it could drop a dog.
async function readDogs(api, id) {
  const md = (await api.getActivity(id))?.metadataDTO;
  if (md && Array.isArray(md.dogProfileIds)) return md.dogProfileIds;
  if (md && md.dogProfileIds == null && md.hasDog !== true) return [];
  throw new Error('Garmin returned this activity in an unexpected shape, so it was left alone');
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Shared loop for adding and undoing. Each activity is re-read before writing, so
// the change is computed from Garmin's current dog list rather than a stale row,
// and re-read after, so a write Garmin silently ignored counts as a failure.
async function run({ api, items, dogId, wanted, nextIds, failMessage, delayMs = 1000, sleep = defaultSleep, shouldStop = () => false, onProgress = () => {} }) {
  const result = { added: [], skipped: [], failed: null, stopped: false };
  let wrote = false;
  for (let i = 0; i < items.length; i++) {
    if (shouldStop()) {
      result.stopped = true;
      break;
    }
    const row = items[i];
    try {
      const live = await readDogs(api, row.id);
      if (wanted(live)) {
        result.skipped.push(row.id);
      } else {
        if (wrote) await sleep(delayMs);
        wrote = true;
        await api.setDogs(row.id, nextIds(live));
        const after = await readDogs(api, row.id);
        if (!wanted(after)) throw new Error(failMessage);
        result.added.push(row.id);
      }
    } catch (error) {
      result.failed = { id: row.id, error };
      break;
    }
    onProgress({ done: i + 1, total: items.length, row, added: result.added.slice() });
  }
  return result;
}

export function runBatch({ rows, dogId, ...opts }) {
  return run({
    ...opts,
    items: rows,
    dogId,
    wanted: (ids) => ids.includes(dogId),
    nextIds: (live) => mergeDogs(live, dogId),
    failMessage: 'Saved, but Garmin did not keep the dog on this activity',
  });
}

// `added` in the result lists the activities the dog was removed from.
export function undoBatch({ ids, dogId, ...opts }) {
  return run({
    ...opts,
    items: ids.map((id) => ({ id })),
    dogId,
    wanted: (list) => !list.includes(dogId),
    nextIds: (live) => removeDog(live, dogId).dogProfileIds,
    failMessage: 'Saved, but Garmin still shows the dog on this activity',
  });
}
