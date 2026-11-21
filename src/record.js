// The last batch's record, kept in localStorage on Garmin's own origin so undo
// survives a reload. Storage can be missing or throw (private windows, blocked
// site data); every call degrades to "no record" instead of failing.

export const KEY = 'dogBackfill.lastBatch';

export function makeRecord({ at, dogId, dogName, activities }) {
  return { v: 1, at, dogId, dogName, activities: activities.map(({ id, date, name }) => ({ id, date, name })) };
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
    const rec = JSON.parse(storage.getItem(KEY));
    if (rec && rec.v === 1 && typeof rec.dogId === 'number' && Array.isArray(rec.activities)) return rec;
  } catch {
    // fall through
  }
  return null;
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
