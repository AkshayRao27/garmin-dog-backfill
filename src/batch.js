import { mergeDogs, removeDog, renamed, MAX_NAME_LENGTH } from './logic.js';

const UNEXPECTED = 'Garmin returned this activity in an unexpected shape, so it was left alone.';

// Garmin omits hasDog and dogProfileIds on an activity that has never had a dog,
// and leaves hasDog false after the last dog is removed. Any other shape without a
// list is unknown, and writing over it could drop a dog. Untitled activities have
// no name, which reads as ''.
async function readLive(api, id) {
  const a = await api.getActivity(id);
  const md = a?.metadataDTO;
  let dogIds;
  if (md && Array.isArray(md.dogProfileIds)) dogIds = md.dogProfileIds;
  else if (md && md.dogProfileIds == null && md.hasDog !== true) dogIds = [];
  else throw new Error(UNEXPECTED);
  const name = a.activityName;
  if (name != null && typeof name !== 'string') throw new Error(UNEXPECTED);
  return { dogIds, name: name ?? '' };
}

function checkKept(sent, after) {
  if (!sent.every((id) => after.includes(id))) throw new Error('Saved, but Garmin dropped another dog from this activity. Check it in Garmin Connect.');
}

// Whatever this write didn't mean to change must read back as it was.
function checkUntouched(changes, live, after) {
  if (!changes.dogProfileIds) {
    checkKept(live.dogIds, after.dogIds);
    if (after.dogIds.length !== live.dogIds.length) throw new Error('Saved, but Garmin changed the dogs on this activity. Check it in Garmin Connect.');
  }
  if (changes.activityName === undefined && after.name !== live.name) throw new Error('Saved, but Garmin changed the name of this activity. Check it in Garmin Connect.');
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Shared loop for running and undoing. `visit` is handed a `write` that waits
// delayMs before every write but the first; the loop stops at the first error.
async function each({ items, delayMs = 1000, sleep = defaultSleep, shouldStop = () => false }, visit) {
  let wrote = false;
  const write = async (fn) => {
    if (wrote) await sleep(delayMs);
    wrote = true;
    await fn();
  };
  for (let i = 0; i < items.length; i++) {
    if (shouldStop()) return { failed: null, stopped: true };
    try {
      await visit(items[i], i, write);
    } catch (error) {
      return { failed: { id: items[i].id, error }, stopped: false };
    }
  }
  return { failed: null, stopped: false };
}

// Each activity is re-read before writing, so the change is computed from Garmin's
// current state rather than a stale row, and re-read after, so a write Garmin
// silently ignored counts as a failure. A rename is only sent when it matches the
// name the user was shown.
export async function runBatch({ api, rows, dogId, rename, onProgress = () => {}, ...opts }) {
  const res = { changed: [], skipped: [], tooLong: [], stale: [] };
  // Set once a write has been sent, so a failure after it still reaches the undo record.
  let sent = null;
  const end = await each({ items: rows, ...opts }, async (row, i, write) => {
    sent = null;
    const live = await readLive(api, row.id);
    const changes = {};
    const entry = { id: row.id, dogAdded: false };
    let flagged = false;
    if (rename) {
      const next = renamed(live.name, rename.find, rename.replace);
      if (next !== live.name) {
        flagged = true;
        if (next !== row.previewName) res.stale.push(row.id);
        else if (next.length > MAX_NAME_LENGTH) res.tooLong.push(row.id);
        else {
          flagged = false;
          changes.activityName = next;
          Object.assign(entry, { oldName: live.name, newName: next });
        }
      }
    }
    if (dogId != null && !live.dogIds.includes(dogId)) {
      changes.dogProfileIds = mergeDogs(live.dogIds, dogId);
      entry.dogAdded = true;
    }
    if (!Object.keys(changes).length) {
      if (!flagged) res.skipped.push(row.id);
    } else {
      await write(() => {
        sent = entry;
        return api.updateActivity(row.id, changes);
      });
      const after = await readLive(api, row.id);
      if (changes.dogProfileIds) {
        if (!after.dogIds.includes(dogId)) throw new Error('Saved, but Garmin did not keep the dog on this activity.');
        checkKept(changes.dogProfileIds, after.dogIds);
      }
      if (changes.activityName !== undefined && after.name !== changes.activityName) throw new Error('Saved, but Garmin did not keep the new name on this activity.');
      checkUntouched(changes, live, after);
      res.changed.push(entry);
    }
    onProgress({ done: i + 1, total: rows.length, row, changed: res.changed.slice() });
  });
  if (end.failed && sent) end.failed.entry = sent;
  return { ...res, ...end };
}

// Undo decides from Garmin's current state, so a second undo after a partial one
// finishes the job. A name the user has changed since the batch is left alone.
export async function undoBatch({ api, entries, dogId, onProgress = () => {}, ...opts }) {
  const res = { reverted: [], leftAlone: [], skipped: [] };
  const end = await each({ items: entries, ...opts }, async (entry, i, write) => {
    const live = await readLive(api, entry.id);
    const changes = {};
    const out = { id: entry.id, dogRemoved: false, nameRestored: false };
    if (entry.dogAdded && dogId != null && live.dogIds.includes(dogId)) {
      changes.dogProfileIds = removeDog(live.dogIds, dogId).dogProfileIds;
      out.dogRemoved = true;
    }
    let left = false;
    if (entry.newName !== undefined) {
      if (live.name === entry.newName) {
        changes.activityName = entry.oldName;
        out.nameRestored = true;
      } else if (live.name !== entry.oldName) left = true;
    }
    // leftAlone is only recorded once nothing else is pending, because the record drops it.
    if (!Object.keys(changes).length) {
      res[left ? 'leftAlone' : 'skipped'].push(entry.id);
    } else {
      await write(() => api.updateActivity(entry.id, changes));
      const after = await readLive(api, entry.id);
      if (changes.dogProfileIds) {
        if (after.dogIds.includes(dogId)) throw new Error('Saved, but Garmin still shows the dog on this activity.');
        checkKept(changes.dogProfileIds, after.dogIds);
      }
      if (changes.activityName !== undefined && after.name !== changes.activityName) throw new Error('Saved, but Garmin did not restore the old name on this activity.');
      checkUntouched(changes, live, after);
      if (left) res.leftAlone.push(entry.id);
      res.reverted.push(out);
    }
    onProgress({ done: i + 1, total: entries.length });
  });
  return { ...res, ...end };
}
