import {
  toRow, matches, rangeToggle, formatDistance, formatDuration, pickDogs, typeLabel, messageFor,
  planRow, needsChange, applyLabel, confirmLines, runSummary, undoSummary,
} from './logic.js';
import { runBatch, undoBatch } from './batch.js';
import { makeRecord, saveRecord, loadRecord, clearRecord, recordFilename, pruneRecord } from './record.js';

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
.row { display: grid; grid-template-columns: 24px 88px minmax(0, 1fr) 100px 62px 56px minmax(0, 100px); gap: 8px; align-items: center;
  padding: 4px 8px; border-bottom: 1px solid var(--line); cursor: default; }
.row:nth-child(even) { background: var(--row); }
.row:last-child { border-bottom: 0; }
.row span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row .name { display: flex; flex-direction: column; }
.row .next { color: var(--accent); }
.row .next.bad { color: var(--bad); }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.muted { color: var(--muted); }
.status { min-height: 1.4em; }
.status.bad { color: var(--bad); }
.empty { padding: 16px; color: var(--muted); text-align: center; }
.confirm { border: 1px solid var(--accent); border-radius: 6px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; }
.confirm .line { margin-top: 6px; }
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
  let plans = new Map();
  let selected = new Set();
  let anchor = null;
  let stopRequested = false;
  let lastRecord = loadRecord(storage);

  const dogSelect = h('select', { onchange: () => { if (results.length) find(); updateApply(); } });
  const findInput = h('input', { type: 'text', placeholder: 'e.g. Walk', size: 14, oninput: () => replan() });
  const replaceInput = h('input', { type: 'text', placeholder: 'e.g. Dog Walk', size: 14, oninput: () => replan() });
  const nameInput = h('input', { type: 'text', placeholder: 'e.g. walk', size: 16 });
  const typeSelect = h('select');
  const fromInput = h('input', { type: 'date' });
  const toInput = h('input', { type: 'date' });
  const skipBox = h('input', { type: 'checkbox', checked: true });
  const findBtn = h('button', { onclick: () => find() }, 'Find activities');
  const countEl = h('span', { className: 'muted' });
  const listEl = h('div', { className: 'list', hidden: true });
  const applyBtn = h('button', { className: 'primary', disabled: true, onclick: () => onApply() }, 'Add dog');
  const stopBtn = h('button', { hidden: true, onclick: () => { stopRequested = true; stopBtn.disabled = true; } }, 'Stop');
  const applyRow = h('div', { className: 'line' }, h('span', { className: 'spacer' }), applyBtn, stopBtn);
  const confirmBox = h('div', { className: 'confirm', hidden: true });
  const statusEl = h('div', { className: 'status' });
  const undoBtn = h('button', { hidden: true, onclick: () => undo() });
  const downloadBtn = h('button', { hidden: true, onclick: () => download() }, 'Download record');
  const resultBar = h('div', { className: 'line', hidden: true },
    countEl, h('button', { className: 'link', onclick: () => setAll(true) }, 'All'), h('button', { className: 'link', onclick: () => setAll(false) }, 'None'));

  const form = h('fieldset', {},
    h('div', { className: 'line' }, h('label', {}, 'Dog:', dogSelect)),
    h('div', { className: 'line' }, h('label', {}, 'Rename: replace', findInput), h('label', {}, 'with', replaceInput)),
    h('div', { className: 'line' },
      h('label', {}, 'Name contains:', nameInput),
      h('label', {}, 'Type:', typeSelect)),
    h('div', { className: 'line' },
      h('label', {}, 'From:', fromInput),
      h('label', {}, 'To:', toInput)),
    h('div', { className: 'line' },
      h('label', {}, skipBox, 'Skip activities that need no change'),
      h('span', { className: 'spacer' }), findBtn),
    resultBar, listEl);

  const panel = h('div', { className: 'panel' },
    h('header', {}, h('h2', {}, 'Add a dog to past activities'),
      h('button', { className: 'close', title: 'Close', onclick: () => { panel.hidden = true; } }, '×')),
    h('div', { className: 'body' },
      form,
      applyRow,
      confirmBox,
      statusEl,
      h('div', { className: 'line' }, undoBtn, downloadBtn)));
  root.append(panel);
  document.body.append(host);

  const status = (text, bad = false) => { statusEl.textContent = text; statusEl.classList.toggle('bad', bad); };
  const currentDog = () => dogs.find((d) => String(d.id) === dogSelect.value) || null;
  // Surrounding spaces in the search text would only make whole-word matching confusing.
  const action = () => ({ dogId: currentDog()?.id ?? null, find: findInput.value.trim(), replace: replaceInput.value });
  const renaming = () => action().find !== '';
  const tickable = (id) => !plans.get(id)?.tooLong;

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

  function hideConfirm() {
    confirmBox.hidden = true;
    applyRow.hidden = false;
  }

  function updateApply() {
    hideConfirm();
    const dog = currentDog();
    const n = selected.size;
    applyBtn.textContent = applyLabel(dog ? dog.name : null, renaming(), n);
    applyBtn.disabled = (!dog && !renaming()) || n === 0;
  }

  // The new name goes on its own line so the preview isn't cut off in the narrow column.
  function nameCell(r) {
    const plan = plans.get(r.id);
    const name = r.name || '(untitled)';
    const next = plan?.tooLong ? 'too long to rename' : plan?.newName ? `→ ${plan.newName}` : null;
    if (!next) return h('span', { title: name }, name);
    return h('span', { className: 'name', title: `${name}\n${next}` },
      h('span', {}, name), h('span', { className: plan.tooLong ? 'next bad' : 'next' }, next));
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
      const box = h('input', { type: 'checkbox', checked: selected.has(r.id), disabled: !tickable(r.id) });
      box.addEventListener('click', (ev) => {
        if (ev.shiftKey && anchor !== null) {
          selected = new Set([...rangeToggle(ids, selected, anchor, idx, box.checked)].filter(tickable));
          for (const [i, el] of [...listEl.querySelectorAll('input')].entries()) el.checked = selected.has(ids[i]);
        } else if (box.checked) selected.add(r.id);
        else selected.delete(r.id);
        anchor = idx;
        updateApply();
      });
      listEl.append(h('label', { className: 'row' },
        box,
        h('span', {}, r.date),
        nameCell(r),
        h('span', {}, typeLabel(r.type)),
        h('span', { className: 'num' }, formatDistance(r.distanceKm)),
        h('span', { className: 'num' }, formatDuration(r.durationSec)),
        h('span', { className: 'muted', title: r.place }, r.place)));
    });
    updateApply();
  }

  function setAll(value) {
    selected = value ? new Set(results.map((r) => r.id).filter(tickable)) : new Set();
    for (const [i, el] of [...listEl.querySelectorAll('input')].entries()) el.checked = selected.has(results[i].id);
    updateApply();
  }

  function planAll() {
    const act = action();
    plans = new Map(results.map((r) => [r.id, planRow(r, act)]));
  }

  function find() {
    const act = action();
    const filters = { nameContains: nameInput.value.trim(), type: typeSelect.value, from: fromInput.value, to: toInput.value };
    // Too-long rows stay listed (and can't be ticked) so the user sees why they won't change.
    const wanted = (p) => needsChange(p) || p.tooLong;
    results = activities.filter((r) => matches(r, filters) && (!skipBox.checked || wanted(planRow(r, act))));
    planAll();
    selected = new Set(results.map((r) => r.id).filter(tickable));
    anchor = null;
    renderList();
  }

  // Editing the rename keeps the user's ticks; only rows that became too long are unticked.
  function replan() {
    if (listEl.hidden) {
      updateApply();
      return;
    }
    planAll();
    selected = new Set([...selected].filter(tickable));
    renderList();
  }

  function applyEntries(entries) {
    const byId = new Map(activities.map((r) => [r.id, r]));
    for (const { row, dogId, addDog, name } of entries) {
      const r = byId.get(row);
      if (!r) continue;
      if (dogId != null) r.dogIds = addDog ? [...new Set([...r.dogIds, dogId])] : r.dogIds.filter((d) => d !== dogId);
      if (name !== undefined) r.name = name;
    }
  }

  function onApply() {
    if (!renaming()) {
      run();
      return;
    }
    const dog = currentDog();
    const renames = results.filter((r) => selected.has(r.id))
      .map((r) => ({ oldName: r.name, newName: plans.get(r.id)?.newName }))
      .filter((x) => x.newName);
    confirmBox.replaceChildren(
      ...confirmLines(renames, dog ? dog.name : null).map((t) => h('div', {}, t)),
      h('div', { className: 'line' }, h('span', { className: 'spacer' }),
        h('button', { onclick: () => hideConfirm() }, 'Back'),
        h('button', { className: 'primary', onclick: () => { hideConfirm(); run(); } }, 'Confirm')));
    applyRow.hidden = true;
    confirmBox.hidden = false;
  }

  async function run() {
    const dog = currentDog();
    const act = action();
    const rename = act.find ? { find: act.find, replace: act.replace } : null;
    const rows = results.filter((r) => selected.has(r.id)).map((r) => ({ ...r, previewName: plans.get(r.id)?.newName ?? null }));
    if ((!dog && !rename) || !rows.length) return;
    const at = new Date().toISOString();
    const byId = new Map(rows.map((r) => [r.id, r]));
    stopRequested = false;
    setBusy(true);
    let res;
    try {
      res = await runBatch({
        api, rows, dogId: dog ? dog.id : null, rename, shouldStop: () => stopRequested,
        onProgress: ({ done, total, row, changed }) => {
          status(`${done} / ${total} · ${row.name || '(untitled)'}`);
          if (changed.length && (!lastRecord || lastRecord.at !== at || lastRecord.activities.length !== changed.length)) {
            lastRecord = makeRecord({ at, dogId: dog ? dog.id : null, dogName: dog ? dog.name : null, rename, changed, rows });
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
    applyEntries(res.changed.map((e) => ({ row: e.id, dogId: e.dogAdded ? dog.id : null, addDog: true, name: e.newName })));
    // A write that was sent but didn't check out may still have landed, so undo should cover it.
    if (res.failed?.entry) {
      lastRecord = makeRecord({ at, dogId: dog ? dog.id : null, dogName: dog ? dog.name : null, rename, changed: [...res.changed, res.failed.entry], rows });
      saveRecord(storage, lastRecord);
      showRecordButtons();
    }
    if (res.failed) {
      const r = byId.get(res.failed.id);
      status(`Stopped at "${r.name || '(untitled)'}" (${r.date}): ${messageFor(res.failed.error)} ${res.changed.length} changed before that.`, true);
    } else {
      status(runSummary(res));
    }
    if (lastRecord && lastRecord.at === at) {
      undoBtn.textContent = 'Undo this batch';
      undoBtn.hidden = false;
      downloadBtn.hidden = false;
    }
    find();
  }

  async function undo() {
    const rec = lastRecord;
    if (!rec) return;
    stopRequested = false;
    setBusy(true);
    let res;
    try {
      res = await undoBatch({
        api, entries: rec.activities, dogId: rec.dogId, shouldStop: () => stopRequested,
        onProgress: ({ done, total }) => status(`Undoing ${done} / ${total}`),
      });
    } catch (err) {
      status(`Undo stopped: ${messageFor(err)}`, true);
      return;
    } finally {
      setBusy(false);
    }
    const byId = new Map(rec.activities.map((a) => [a.id, a]));
    applyEntries(res.reverted.map((r) => ({
      row: r.id, dogId: r.dogRemoved ? rec.dogId : null, addDog: false, name: r.nameRestored ? byId.get(r.id).oldName : undefined,
    })));
    // Keep only what the undo didn't get to, so a second undo finishes the job.
    lastRecord = pruneRecord(rec, res);
    if (lastRecord) saveRecord(storage, lastRecord);
    else clearRecord(storage);
    if (res.failed) status(`Undo stopped: ${messageFor(res.failed.error)} ${res.reverted.length} reverted so far.`, true);
    else if (res.stopped) status(`Undo stopped: ${res.reverted.length} reverted so far.`);
    else status(undoSummary(res, rec.dogName));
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
    dogSelect.replaceChildren(h('option', { value: '' }, 'No dog'), ...dogs.map((d) => h('option', { value: String(d.id) }, d.label)));
    dogSelect.value = dogs.length ? String(dogs[0].id) : '';
    const types = [...new Set(activities.map((r) => r.type))].sort();
    typeSelect.replaceChildren(h('option', { value: '' }, 'Any'), ...types.map((t) => h('option', { value: t }, typeLabel(t))));
    status(dogs.length ? `${activities.length} activities loaded.` : 'No dogs found; you can still rename activities.');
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
