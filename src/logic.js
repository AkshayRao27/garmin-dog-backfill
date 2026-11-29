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
  return true;
}

// Measured: Garmin refuses longer names with NAME_TOO_LARGE. It counts like String.length.
export const MAX_NAME_LENGTH = 200;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Whole-word, case-sensitive find-and-replace. A word is letters and digits in any script.
export function renamed(name, find, rawReplace) {
  if (!find || !name) return name;
  // Tidy the replacement the same way as the result, or the guard below can't find it next time.
  const replace = rawReplace.replace(/ {2,}/g, ' ').trim();
  const word = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(find)}(?![\\p{L}\\p{N}])`, 'gu');
  // Protect text that already reads as the replacement, so a second run changes nothing.
  const parts = replace.includes(find) ? name.split(replace) : [name];
  const out = parts.map((p) => p.replace(word, () => replace)).join(replace);
  if (out === name) return name;
  const tidy = out.replace(/ {2,}/g, ' ').trim();
  return tidy === '' ? name : tidy;
}

// What one activity would need for the chosen dog and rename.
export function planRow(row, { dogId, find, replace }) {
  const addDog = dogId != null && !row.dogIds.includes(dogId);
  const next = renamed(row.name, find, replace);
  const newName = next === row.name ? null : next;
  return { addDog, newName, tooLong: newName !== null && newName.length > MAX_NAME_LENGTH };
}

export function needsChange(plan) {
  return plan.addDog || (plan.newName !== null && !plan.tooLong);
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
      return 'Garmin is limiting requests. Wait a few minutes and run again; activities already changed are skipped.';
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

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function applyLabel(dogName, renaming, n) {
  if (dogName && renaming) return `Add ${dogName} + rename ${n}`;
  if (renaming) return `Rename ${n}`;
  if (dogName) return `Add ${dogName} to ${n}`;
  return 'Add dog';
}

export function confirmLines(renames, dogName) {
  const lines = renames.length
    ? [`${plural(renames.length, 'activity', 'activities')} will be renamed, e.g.:`, ...renames.slice(0, 3).map((r) => `${r.oldName} → ${r.newName}`)]
    : ['None of the ticked names would change.'];
  if (dogName) lines.push(`${dogName} will be added where missing.`);
  return lines;
}

export function runSummary(res) {
  const parts = [`${res.changed.length} changed`, `${res.skipped.length} needed nothing`];
  if (res.tooLong.length) parts.push(`${res.tooLong.length} too long`);
  if (res.stale.length) parts.push(`${res.stale.length} changed since preview`);
  return `${res.stopped ? 'Stopped' : 'Done'}: ${parts.join(', ')}.`;
}

export function undoSummary(res, dogName) {
  const dogs = res.reverted.filter((r) => r.dogRemoved).length;
  const names = res.reverted.filter((r) => r.nameRestored).length;
  const parts = [];
  if (dogs) parts.push(`${dogName} removed from ${dogs}`);
  if (names) parts.push(`${plural(names, 'name', 'names')} restored`);
  if (res.leftAlone.length) parts.push(`${plural(res.leftAlone.length, 'name', 'names')} changed since and left alone`);
  return `Undone: ${parts.length ? parts.join(', ') : 'nothing needed changing'}.`;
}
