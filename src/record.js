// The last batch's record, kept in localStorage on Garmin's own origin so undo
// survives a reload. Storage can be missing or throw (private windows, blocked
// site data); every call degrades to "no record" instead of failing.

export const KEY = 'dogBackfill.lastBatch';

// Each activity lists what this batch changed on it, so undo can reverse exactly that.
export function makeRecord({ at, dogId, dogName, rename, changed, rows }) {
  const dates = new Map(rows.map((r) => [r.id, r.date]));
  return {
    v: 2, at, dogId, dogName, rename,
    activities: changed.map(({ id, dogAdded, oldName, newName }) => (
      oldName === undefined ? { id, date: dates.get(id), dogAdded } : { id, date: dates.get(id), dogAdded, oldName, newName })),
  };
}

const isId = (v) => Number.isSafeInteger(v) && v > 0;
const isDogId = (v) => typeof v === 'number';

function validEntry(a, dogId) {
  if (!a || !isId(a.id) || typeof a.dogAdded !== 'boolean') return false;
  if (a.dogAdded && !isDogId(dogId)) return false;
  const named = a.oldName !== undefined || a.newName !== undefined;
  return !named || (typeof a.oldName === 'string' && typeof a.newName === 'string');
}

// v1 records came from the dog-only version: every listed activity had the dog added.
function fromV1(rec) {
  if (!isDogId(rec.dogId) || !Array.isArray(rec.activities) || !rec.activities.every((a) => a && isId(a.id))) return null;
  return { v: 2, at: rec.at, dogId: rec.dogId, dogName: rec.dogName, rename: null, activities: rec.activities.map(({ id, date }) => ({ id, date, dogAdded: true })) };
}

export function saveRecord(storage, record) {
  try {
    storage.setItem(KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

export function loadRecord(storage) {
  try {
    let rec = JSON.parse(storage.getItem(KEY));
    if (rec && rec.v === 1) rec = fromV1(rec);
    if (rec && rec.v === 2 && typeof rec.at === 'string' && (rec.dogId === null || isDogId(rec.dogId))
      && Array.isArray(rec.activities) && rec.activities.every((a) => validEntry(a, rec.dogId))) return rec;
  } catch {
    // fall through
  }
  return null;
}

// After an undo, keep only the activities it didn't get to, so a second undo finishes the job.
export function pruneRecord(record, res) {
  const done = new Set([...res.reverted.map((r) => r.id), ...res.leftAlone, ...res.skipped]);
  const left = record.activities.filter((a) => !done.has(a.id));
  return left.length ? { ...record, activities: left } : null;
}

export function clearRecord(storage) {
  try {
    storage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}

export function recordFilename(record) {
  return `dog-backfill-${String(record.at).slice(0, 10)}.json`;
}
