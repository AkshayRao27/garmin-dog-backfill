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

// Used when Garmin's dog-profile lookup fails: offer the dogs already on activities.
export function fallbackDogs(rows) {
  const counts = new Map();
  for (const r of rows) for (const id of r.dogIds) counts.set(id, (counts.get(id) || 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => ({ id, name: `Dog ${id}`, label: `Dog ${id} (on ${n} ${n === 1 ? 'activity' : 'activities'})` }));
}

export function typeLabel(key) {
  if (!key) return 'Unknown';
  const words = key.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function messageFor(err) {
  switch (err && err.kind) {
    case 'auth':
    case 'notJson':
      return 'Your Garmin session has expired. Reload the page, log in, and run again.';
    case 'rateLimit':
      return 'Garmin is limiting requests. Wait a few minutes and run again; activities that already have the dog are skipped.';
    case 'http':
      return `Garmin returned an error (HTTP ${err.status}).`;
    default:
      if (err instanceof TypeError) return "Could not reach Garmin. Reload the page, check you're still logged in, and run again.";
      return withStop((err && err.message) || 'Something went wrong');
  }
}

const withStop = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);

// Garmin's own dog list wins; an empty or failed lookup falls back to dogs already on activities.
export function pickDogs(listed, rows) {
  if (Array.isArray(listed) && listed.length) {
    return listed.map((d) => {
      const name = d.name || d.nickname || `Dog ${d.id}`;
      return { id: d.id, name, label: name };
    });
  }
  return fallbackDogs(rows);
}
