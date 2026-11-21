// Pure helpers: no DOM, no network, so they run under node:test.

export function mergeDogs(existing, dogId) {
  const ids = Array.isArray(existing) ? existing.slice() : [];
  if (!ids.includes(dogId)) ids.push(dogId);
  return ids;
}

export function removeDog(existing, dogId) {
  const ids = (Array.isArray(existing) ? existing : []).filter((id) => id !== dogId);
  return { hasDog: ids.length > 0, dogProfileIds: ids };
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function toRow(a) {
  const distance = num(a.distance);
  return {
    id: a.activityId,
    date: String(a.startTimeLocal || '').slice(0, 10),
    name: a.activityName || '',
    type: (a.activityType && a.activityType.typeKey) || '',
    distanceKm: distance === null ? null : distance / 1000,
    durationSec: num(a.duration),
    place: a.locationName || '',
    dogIds: Array.isArray(a.dogProfileIds) ? a.dogProfileIds.slice() : [],
  };
}

// Dates compare as YYYY-MM-DD strings so no time zone can shift a day.
export function matches(row, f) {
  if (f.nameContains && !row.name.toLowerCase().includes(f.nameContains.toLowerCase())) return false;
  if (f.type && row.type !== f.type) return false;
  if (f.from && row.date < f.from) return false;
  if (f.to && row.date > f.to) return false;
  if (f.skipDogId != null && row.dogIds.includes(f.skipDogId)) return false;
  return true;
}

export function rangeToggle(ids, selected, anchorIdx, clickIdx, value) {
  const out = new Set(selected);
  const [lo, hi] = anchorIdx < clickIdx ? [anchorIdx, clickIdx] : [clickIdx, anchorIdx];
  for (let i = lo; i <= hi; i++) {
    if (value) out.add(ids[i]);
    else out.delete(ids[i]);
  }
  return out;
}

export function formatDistance(km) {
  return km === null || km === undefined ? '' : `${km.toFixed(1)} km`;
}

export function formatDuration(sec) {
  if (sec === null || sec === undefined) return '';
  const totalMin = Math.round(sec / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}
