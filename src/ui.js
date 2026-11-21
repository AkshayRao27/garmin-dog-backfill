import {
  toRow, matches, rangeToggle, formatDistance, formatDuration, pickDogs, typeLabel, messageFor,
} from './logic.js';
import { runBatch, undoBatch } from './batch.js';
import { makeRecord, saveRecord, loadRecord, clearRecord, recordFilename } from './record.js';

const CSS = `
:host { all: initial; }
[hidden] { display: none !important; }
.panel { --bg: #fff; --fg: #1d1d1f; --muted: #6b6b70; --line: #d9d9de; --accent: #0a6cff; --accent-fg: #fff; --bad: #b3261e; --row: #f5f5f7;
  position: fixed; top: 64px; right: 20px; width: 760px; max-width: calc(100vw - 40px); max-height: calc(100vh - 88px);
  display: flex; flex-direction: column; background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 10px;
  box-shadow: 0 12px 40px rgba(0,0,0,.25); font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; z-index: 2147483000; }
@media (prefers-color-scheme: dark) {
  .panel { --bg: #1e1f22; --fg: #ececf0; --muted: #a0a0a8; --line: #3a3b40; --accent: #4c94ff; --row: #26272b; --bad: #ff8a80; }
}
.panel[hidden] { display: none; }
header { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid var(--line); }
h2 { font-size: 16px; margin: 0; font-weight: 600; }
.body { padding: 12px 16px; overflow: auto; display: flex; flex-direction: column; gap: 10px; }
fieldset { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.line { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; }
label { display: inline-flex; align-items: center; gap: 6px; }
input, select, button { font: inherit; color: inherit; }
input[type=text], input[type=date], select { background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 4px 6px; }
button { background: var(--row); border: 1px solid var(--line); border-radius: 6px; padding: 5px 12px; cursor: pointer; }
button.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-fg); }
button:disabled { opacity: .5; cursor: default; }
button.link { background: none; border: 0; padding: 0 4px; color: var(--accent); }
button.close { background: none; border: 0; font-size: 20px; line-height: 1; padding: 0 4px; }
.spacer { flex: 1; }
.list { border: 1px solid var(--line); border-radius: 6px; max-height: 340px; overflow: auto; }
.row { display: grid; grid-template-columns: 24px 92px minmax(0, 1fr) 130px 70px 62px minmax(0, 130px); gap: 8px; align-items: center;
  padding: 4px 8px; border-bottom: 1px solid var(--line); cursor: default; }
.row:nth-child(even) { background: var(--row); }
.row:last-child { border-bottom: 0; }
.row span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.muted { color: var(--muted); }
.status { min-height: 1.4em; }
.status.bad { color: var(--bad); }
.empty { padding: 16px; color: var(--muted); text-align: center; }
`;

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined) el.append(c);
  return el;
}

export function mountPanel({ api, storage }) {
  const host = h('div', { id: 'dog-backfill-host' });
  const root = host.attachShadow({ mode: 'open' });
  root.append(h('style', {}, CSS));

  let activities = [];
  let dogs = [];
  let results = [];
  let selected = new Set();
  let anchor = null;
  let stopRequested = false;
  let lastRecord = loadRecord(storage);

  const dogSelect = h('select', { onchange: () => { if (results.length) find(); updateApply(); } });
  const nameInput = h('input', { type: 'text', placeholder: 'e.g. walk', size: 16 });
  const typeSelect = h('select');
  const fromInput = h('input', { type: 'date' });
  const toInput = h('input', { type: 'date' });
  const skipBox = h('input', { type: 'checkbox', checked: true });
  const findBtn = h('button', { onclick: () => find() }, 'Find activities');
  const countEl = h('span', { className: 'muted' });
  const listEl = h('div', { className: 'list', hidden: true });
  const applyBtn = h('button', { className: 'primary', disabled: true, onclick: () => apply() }, 'Add dog');
  const stopBtn = h('button', { hidden: true, onclick: () => { stopRequested = true; stopBtn.disabled = true; } }, 'Stop');
  const statusEl = h('div', { className: 'status' });
  const undoBtn = h('button', { hidden: true, onclick: () => undo() });
  const downloadBtn = h('button', { hidden: true, onclick: () => download() }, 'Download record');
  const resultBar = h('div', { className: 'line', hidden: true },
    countEl, h('button', { className: 'link', onclick: () => setAll(true) }, 'All'), h('button', { className: 'link', onclick: () => setAll(false) }, 'None'));

  const form = h('fieldset', {},
    h('div', { className: 'line' }, h('label', {}, 'Dog:', dogSelect)),
    h('div', { className: 'line' },
      h('label', {}, 'Name contains:', nameInput),
      h('label', {}, 'Type:', typeSelect)),
    h('div', { className: 'line' },
      h('label', {}, 'From:', fromInput),
      h('label', {}, 'To:', toInput)),
    h('div', { className: 'line' },
      h('label', {}, skipBox, 'Skip activities that already have this dog'),
      h('span', { className: 'spacer' }), findBtn),
    resultBar, listEl);

  const panel = h('div', { className: 'panel' },
    h('header', {}, h('h2', {}, 'Add a dog to past activities'),
      h('button', { className: 'close', title: 'Close', onclick: () => { panel.hidden = true; } }, '×')),
    h('div', { className: 'body' },
      form,
      h('div', { className: 'line' }, h('span', { className: 'spacer' }), applyBtn, stopBtn),
      statusEl,
      h('div', { className: 'line' }, undoBtn, downloadBtn)));
  root.append(panel);
  document.body.append(host);

  const status = (text, bad = false) => { statusEl.textContent = text; statusEl.classList.toggle('bad', bad); };
  const currentDog = () => dogs.find((d) => String(d.id) === dogSelect.value) || null;

  function setBusy(busy) {
    form.disabled = busy;
    applyBtn.hidden = busy;
    stopBtn.hidden = !busy;
    stopBtn.disabled = false;
    undoBtn.disabled = busy;
    downloadBtn.disabled = busy;
  }

  function showRecordButtons() {
    const n = lastRecord ? lastRecord.activities.length : 0;
    undoBtn.hidden = n === 0;
    downloadBtn.hidden = n === 0;
    if (n) {
      undoBtn.textContent = `Undo last batch (${n} ${n === 1 ? 'activity' : 'activities'}, ${lastRecord.at.slice(0, 10)})`;
    }
  }

  function updateApply() {
    const dog = currentDog();
    const n = selected.size;
    applyBtn.textContent = dog ? `Add ${dog.name} to ${n}` : 'Add dog';
    applyBtn.disabled = !dog || n === 0;
  }

  function renderList() {
    listEl.replaceChildren();
    resultBar.hidden = false;
    listEl.hidden = false;
    countEl.textContent = `${results.length} found`;
    if (!results.length) {
      listEl.append(h('div', { className: 'empty' }, 'No activities match these filters.'));
    }
    const ids = results.map((r) => r.id);
    results.forEach((r, idx) => {
      const box = h('input', { type: 'checkbox', checked: selected.has(r.id) });
      box.addEventListener('click', (ev) => {
        if (ev.shiftKey && anchor !== null) {
          selected = rangeToggle(ids, selected, anchor, idx, box.checked);
          for (const [i, el] of [...listEl.querySelectorAll('input')].entries()) el.checked = selected.has(ids[i]);
        } else if (box.checked) selected.add(r.id);
        else selected.delete(r.id);
        anchor = idx;
        updateApply();
      });
      listEl.append(h('label', { className: 'row' },
        box,
        h('span', {}, r.date),
        h('span', { title: r.name }, r.name || '(untitled)'),
        h('span', {}, typeLabel(r.type)),
        h('span', { className: 'num' }, formatDistance(r.distanceKm)),
        h('span', { className: 'num' }, formatDuration(r.durationSec)),
        h('span', { className: 'muted', title: r.place }, r.place)));
    });
    updateApply();
  }

  function setAll(value) {
    selected = value ? new Set(results.map((r) => r.id)) : new Set();
    for (const el of listEl.querySelectorAll('input')) el.checked = value;
    updateApply();
  }

  function find() {
    const dog = currentDog();
    const filters = {
      nameContains: nameInput.value.trim(),
      type: typeSelect.value,
      from: fromInput.value,
      to: toInput.value,
      skipDogId: skipBox.checked && dog ? dog.id : null,
    };
    results = activities.filter((r) => matches(r, filters));
    selected = new Set(results.map((r) => r.id));
    anchor = null;
    renderList();
  }

  function setDogOn(ids, dogId, present) {
    const set = new Set(ids);
    for (const r of activities) {
      if (!set.has(r.id)) continue;
      r.dogIds = present ? [...new Set([...r.dogIds, dogId])] : r.dogIds.filter((d) => d !== dogId);
    }
  }

  async function apply() {
    const dog = currentDog();
    const rows = results.filter((r) => selected.has(r.id));
    if (!dog || !rows.length) return;
    const at = new Date().toISOString();
    const byId = new Map(rows.map((r) => [r.id, r]));
    stopRequested = false;
    setBusy(true);
    let res;
    try {
      res = await runBatch({
        api, rows, dogId: dog.id, shouldStop: () => stopRequested,
        onProgress: ({ done, total, row, added }) => {
          status(`${done} / ${total} · ${row.name || '(untitled)'}`);
          if (added.length && (!lastRecord || lastRecord.at !== at || lastRecord.activities.length !== added.length)) {
            lastRecord = makeRecord({ at, dogId: dog.id, dogName: dog.name, activities: added.map((id) => byId.get(id)) });
            saveRecord(storage, lastRecord);
          }
        },
      });
    } catch (err) {
      status(`Stopped: ${messageFor(err)}`, true);
      return;
    } finally {
      setBusy(false);
      showRecordButtons();
    }
    setDogOn(res.added, dog.id, true);
    const tally = `${res.added.length} added, ${res.skipped.length} already had this dog.`;
    if (res.failed) {
      const r = byId.get(res.failed.id);
      status(`Stopped at "${r.name || '(untitled)'}" (${r.date}): ${messageFor(res.failed.error)} ${res.added.length} added before that.`, true);
    } else {
      status(res.stopped ? `Stopped: ${tally}` : `Done: ${tally}`);
    }
    if (res.added.length) {
      undoBtn.textContent = 'Undo this batch';
      undoBtn.hidden = false;
      downloadBtn.hidden = false;
    }
    find();
  }

  async function undo() {
    const rec = lastRecord;
    if (!rec) return;
    const ids = rec.activities.map((a) => a.id);
    stopRequested = false;
    setBusy(true);
    let res;
    try {
      res = await undoBatch({
        api, ids, dogId: rec.dogId, shouldStop: () => stopRequested,
        onProgress: ({ done, total }) => status(`Undoing ${done} / ${total}`),
      });
    } catch (err) {
      status(`Undo stopped: ${messageFor(err)}`, true);
      return;
    } finally {
      setBusy(false);
    }
    setDogOn(res.added, rec.dogId, false);
    if (res.failed || res.stopped) {
      // Keep only what is still tagged, so a second undo finishes the job.
      const left = new Set(res.added.concat(res.skipped));
      lastRecord = { ...rec, activities: rec.activities.filter((a) => !left.has(a.id)) };
      saveRecord(storage, lastRecord);
      status(res.failed ? `Undo stopped: ${messageFor(res.failed.error)} ${res.added.length} reverted so far.` : `Undo stopped: ${res.added.length} reverted so far.`, !!res.failed);
    } else {
      lastRecord = null;
      clearRecord(storage);
      status(`Undone: removed ${rec.dogName} from ${res.added.length} ${res.added.length === 1 ? 'activity' : 'activities'}.`);
    }
    showRecordButtons();
    if (results.length || !listEl.hidden) find();
  }

  function download() {
    if (!lastRecord) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(lastRecord, null, 2)], { type: 'application/json' }));
    const a = h('a', { href: url, download: recordFilename(lastRecord) });
    root.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function load() {
    showRecordButtons();
    setBusy(true);
    stopBtn.hidden = true;
    applyBtn.hidden = false;
    applyBtn.disabled = true;
    status('Loading activities…');
    try {
      const raw = await api.listActivities((n) => status(`Loading activities… ${n}`));
      activities = raw.map(toRow);
    } catch (err) {
      status(`Could not load activities: ${messageFor(err)}`, true);
      setBusy(false);
      form.disabled = true;
      applyBtn.disabled = true;
      return;
    }
    let listed = null;
    try {
      listed = await api.listDogs();
    } catch {
      // fall back to dogs already on activities
    }
    dogs = pickDogs(listed, activities);
    setBusy(false);
    if (!dogs.length) {
      status('No dogs found. Add your dog to one activity in Garmin Connect first, then reopen this panel.', true);
      form.disabled = true;
      return;
    }
    dogSelect.replaceChildren(...dogs.map((d) => h('option', { value: String(d.id) }, d.label)));
    const types = [...new Set(activities.map((r) => r.type))].sort();
    typeSelect.replaceChildren(h('option', { value: '' }, 'Any'), ...types.map((t) => h('option', { value: t }, typeLabel(t))));
    status(`${activities.length} activities loaded.`);
    showRecordButtons();
    updateApply();
  }

  if (api) {
    load();
  } else {
    form.disabled = true;
    status('Open https://connect.garmin.com/app/activities, reload the page, and click the bookmark again.', true);
  }

  return {
    toggle() { panel.hidden = !panel.hidden; },
  };
}
