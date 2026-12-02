'use strict';
// Screens and actions. Each screen is a function returning HTML; buttons carry
// data-do="name" and inputs data-in="name", handled in `actions` and `inputs`.

const $ = id => document.getElementById(id);
const app = $('app');
const sheet = $('sheet');

let { state, damaged } = loadState();
let draft = null;            // copy of a past workout while it is being edited
let progressId = null;       // exercise shown on the Progress screen
let chartPoints = [];

// Offered while typing a new name. Only exercises you use are stored.
const SUGGESTIONS = [
  ...['Back squat', 'Front squat', 'Leg press', 'Lunge', 'Leg curl', 'Leg extension', 'Calf raise', 'Deadlift',
    'Romanian deadlift', 'Hip thrust', 'Bench press', 'Incline bench press', 'Dumbbell bench press', 'Chest fly',
    'Push-up', 'Dip', 'Overhead press', 'Lateral raise', 'Face pull', 'Pull-up', 'Chin-up', 'Lat pulldown',
    'Barbell row', 'Dumbbell row', 'Seated cable row', 'Bicep curl', 'Hammer curl', 'Tricep pushdown',
    'Kettlebell swing'].map(name => ({ name, type: 'strength' })),
  ...['Elliptical', 'Rowing machine', 'Treadmill', 'Running', 'Walking', 'Exercise bike', 'Cycling', 'Stair climber',
    'Swimming', 'Skipping rope', 'Plank', 'Side plank', 'Wall sit', 'Stretching', 'Yoga', 'Pilates']
    .map(name => ({ name, type: 'other' })),
];
const TYPE_LABEL = { strength: 'Strength', other: 'Cardio, timed or other' };

// ---------- Small helpers ----------

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const exercise = id => state.exercises.find(e => e.id === id);
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const byNewest = (a, b) => b.startedAt.localeCompare(a.startedAt);
const route = () => location.hash.replace(/^#\/?/, '').split('/');
const go = path => { if (location.hash === path) render(); else location.hash = path; };

function formatDate(stamp, withTime = true) {
  const d = new Date(stamp);
  const opts = { weekday: 'short', day: 'numeric', month: 'short' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  const day = d.toLocaleDateString(undefined, opts);
  return withTime ? `${day}, ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : day;
}

const formatRest = s => (!s ? 'No timer' : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`);
const formatSet = s => (s.weight === null ? plural(s.reps, 'rep') : `${s.weight} ${s.unit} × ${s.reps}`);

function formatEntry(e) {
  if (e.type === 'strength') return e.sets.map(formatSet).join(', ');
  return [e.minutes === null ? '' : `${e.minutes} min`, e.notes].filter(Boolean).join(', ') || 'Done';
}

function toast(message) {
  const box = $('toast');
  box.textContent = message;
  // Reopening puts the message above any open sheet.
  if (box.matches(':popover-open')) box.hidePopover();
  box.showPopover();
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.hidePopover(), 4000);
}

function save() {
  const ok = saveState(state);
  if (!ok) toast('Could not save. Your browser storage may be full. Export a backup now.');
  return ok;
}

function openSheet(html) {
  sheet.innerHTML = html;
  if (!sheet.open) sheet.showModal();
}

// A yes/no question. Resolves to true only if the confirming button is pressed.
function ask(title, body, yes) {
  const box = $('ask');
  box.innerHTML = `<form method="dialog">
    <h2>${esc(title)}</h2><p>${esc(body)}</p>
    <div class="row"><button value="no" class="btn">Cancel</button><button value="yes" class="btn danger">${esc(yes)}</button></div>
  </form>`;
  box.returnValue = '';
  box.showModal();
  return new Promise(resolve => {
    box.addEventListener('close', () => resolve(box.returnValue === 'yes'), { once: true });
  });
}

// ---------- Workout logic ----------

const isEditing = () => route()[0] === 'edit';
const current = () => (isEditing() ? draft : state.active);
const currentEntry = el => current().entries.find(e => e.id === el.closest('[data-entry]').dataset.entry);
const saveCurrent = () => { if (!isEditing()) save(); };

// The most recent time this exercise was logged before the given workout.
function lastTime(exerciseId, type, workout) {
  const past = state.workouts.filter(w => w.id !== workout.id && w.startedAt <= workout.startedAt).sort(byNewest);
  for (const w of past) {
    const entry = w.entries.find(e => e.exerciseId === exerciseId && e.type === type);
    if (entry) return { entry, startedAt: w.startedAt };
  }
  return null;
}

// A new entry starts with last time's numbers, waiting to be ticked off.
// When editing a past workout it starts blank, because there is nothing to tick.
function newEntry(exerciseId, type, rest, workout, blank) {
  const last = blank ? null : lastTime(exerciseId, type, workout)?.entry;
  const base = { id: uid(), exerciseId, type };
  if (type === 'other') return { ...base, minutes: last?.minutes ?? null, notes: last?.notes ?? '', done: blank };
  const unit = state.settings.unit;
  const sets = last
    ? last.sets.map(s => ({ weight: convert(s.weight, s.unit, unit), reps: s.reps, unit, done: false }))
    : Array.from({ length: blank ? 1 : 3 }, () => ({ weight: null, reps: null, unit, done: blank }));
  return { ...base, rest: rest ?? last?.rest ?? 90, sets };
}

// Splits entries into what will be saved and how much is left unticked.
function finishedEntries(workout, includeUnticked) {
  let unticked = 0;
  const entries = [];
  for (const e of workout.entries) {
    if (e.type === 'strength') {
      const filled = e.sets.filter(s => s.reps);
      unticked += filled.filter(s => !s.done).length;
      const sets = filled.filter(s => s.done || includeUnticked).map(s => ({ ...s, done: true }));
      if (sets.length) entries.push({ ...e, sets });
    } else {
      if (!e.done) unticked++;
      if (e.done || includeUnticked) entries.push({ ...e, done: true });
    }
  }
  return { entries, unticked };
}

function saveTemplate(name, entries) {
  const items = entries.map(e => ({ exerciseId: e.exerciseId, type: e.type, rest: e.rest ?? 0 }));
  const existing = state.templates.find(t => same(t.name, name));
  if (existing) existing.items = items;
  else state.templates.push({ id: uid(), name, items });
}

// ---------- Rest timer ----------

let audio = null;
let wakeLock = null;

function startRest(seconds) {
  state.timer = Date.now() + seconds * 1000;
  // Sound is only allowed if it is set up during a tap, so do that now.
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    audio.resume();
  } catch { audio = null; }
  keepScreenOn();
}

async function keepScreenOn() {
  try {
    wakeLock ??= await navigator.wakeLock?.request('screen');
    wakeLock?.addEventListener('release', () => { wakeLock = null; }, { once: true });
    if (!state.timer) stopRest();
  } catch { wakeLock = null; } // not supported, or battery saver is on
}

function stopRest() {
  state.timer = null;
  wakeLock?.release();
  wakeLock = null;
}

function beep() {
  if (!audio) return;
  [0, 0.25, 0.5].forEach(delay => {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = 880;
    volume.gain.value = 0.2;
    tone.connect(volume).connect(audio.destination);
    tone.start(audio.currentTime + delay);
    tone.stop(audio.currentTime + delay + 0.15);
  });
}

function updateTimer() {
  if (state.timer && Date.now() >= state.timer) {
    stopRest();
    save();
    beep();
    navigator.vibrate?.([200, 100, 200]);
    toast('Rest over. Next set.');
  }
  const left = state.timer ? Math.ceil((state.timer - Date.now()) / 1000) : 0;
  $('timer').hidden = !state.timer;
  document.body.classList.toggle('resting', !!state.timer);
  $('timer-left').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

// ---------- Screens ----------

function homeScreen() {
  const recent = [...state.workouts].sort(byNewest).slice(0, 3);
  return `<h1>Workout Log</h1>
    <button class="btn primary huge" data-do="start">Log a workout</button>
    ${recent.length
      ? `<h2>Recent</h2>${recent.map(workoutCard).join('')}`
      : '<p class="muted">Your date and time are filled in for you. Exercises you log are remembered for next time.</p>'}`;
}

const dateField = w => `<label>Date and time
  <input type="datetime-local" data-in="date" value="${w.startedAt}" required></label>`;

const stateFields = w => `<label>Physical state
    <textarea data-in="physical" rows="3" placeholder="e.g. Slept well, left knee a bit stiff">${esc(w.physical)}</textarea></label>
  <label>Mental state
    <textarea data-in="mental" rows="3" placeholder="e.g. Stressed from work, keen to move">${esc(w.mental)}</textarea></label>`;

function checkinScreen(w) {
  return `<h1>How are you today?</h1>
    ${dateField(w)}
    ${stateFields(w)}
    <p class="muted">Leave either box blank to skip it.</p>
    <button class="btn primary" data-do="checkin-done">Continue</button>
    <button class="btn quiet" data-do="discard">Discard workout</button>`;
}

function chooseScreen() {
  return `<h1>Choose a workout</h1>
    <button class="btn primary" data-do="choose-empty">Start empty</button>
    <h2>Saved workouts</h2>
    ${state.templates.map(t => `<button class="card" data-do="choose" data-id="${t.id}">
      <strong>${esc(t.name)}</strong>
      <span class="muted">${esc(t.items.map(i => exercise(i.exerciseId).name).join(', '))}</span></button>`).join('')}
    <button class="btn quiet" data-do="back-checkin">Back to check-in</button>`;
}

function logScreen(w) {
  return `<h1>${esc(w.name || 'Workout')}</h1>
    <p class="muted">${formatDate(w.startedAt)} <button class="link" data-do="back-checkin">Edit check-in</button></p>
    ${w.entries.map(e => entryCard(e, w, false)).join('') || '<p class="empty">Add your first exercise to begin.</p>'}
    <button class="btn" data-do="pick">Add exercise</button>
    ${w.entries.length ? '<button class="btn primary" data-do="finish">Finish workout</button>' : ''}
    <button class="btn quiet" data-do="discard">Discard workout</button>`;
}

function entryCard(e, w, editing) {
  const name = exercise(e.exerciseId).name;
  const last = editing ? null : lastTime(e.exerciseId, e.type, w);
  const head = `<header><h2>${esc(name)}</h2>
      <button class="link" data-do="remove-entry" aria-label="Remove ${esc(name)}">Remove</button></header>
    ${last ? `<p class="muted">Last time (${formatDate(last.startedAt, false)}): ${esc(formatEntry(last.entry))}</p>` : ''}`;

  if (e.type === 'other') {
    return `<section class="card ${e.done && !editing ? 'done' : ''}" data-entry="${e.id}">${head}
      <label>Minutes (optional)
        <input class="short" inputmode="decimal" autocomplete="off" data-in="minutes" value="${e.minutes ?? ''}"></label>
      <label>Details
        <textarea data-in="notes" rows="2" placeholder="e.g. Between levels 5-15">${esc(e.notes)}</textarea></label>
      ${editing ? '' : `<button class="btn tick-wide" id="tick-${e.id}" data-do="tick-other" aria-pressed="${e.done}">${e.done ? '✓ Done' : 'Mark as done'}</button>`}
    </section>`;
  }

  const rests = [...new Set([0, 30, 45, 60, 90, 120, 150, 180, 240, 300, e.rest])].sort((a, b) => a - b);
  return `<section class="card" data-entry="${e.id}">${head}
    <label class="inline">Rest between sets
      <select data-in="rest">${rests.map(r => `<option value="${r}" ${r === e.rest ? 'selected' : ''}>${formatRest(r)}</option>`).join('')}</select></label>
    <div class="sets ${editing ? 'editing' : ''}">
      <span>Set</span><span>Weight</span><span>Reps</span>${editing ? '' : '<span>Done</span>'}
      ${e.sets.map((s, i) => `<div class="set ${s.done && !editing ? 'done' : ''}" data-set="${i}">
        <span>${i + 1}</span>
        <span class="weight"><input inputmode="decimal" autocomplete="off" data-in="weight" value="${s.weight ?? ''}" placeholder="–" aria-label="Set ${i + 1} weight in ${s.unit}"><i>${s.unit}</i></span>
        <input inputmode="numeric" autocomplete="off" data-in="reps" value="${s.reps ?? ''}" placeholder="–" aria-label="Set ${i + 1} reps">
        ${editing ? '' : `<button class="tick" id="tick-${e.id}-${i}" data-do="tick" aria-pressed="${s.done}" aria-label="Set ${i + 1} done">✓</button>`}
      </div>`).join('')}
    </div>
    <div class="row">
      <button class="btn small" data-do="remove-set" ${e.sets.length < 2 ? 'disabled' : ''}>Remove set</button>
      <button class="btn small" data-do="add-set">Add set</button>
    </div>
    ${e.sets.every(s => s.weight === null) ? '<p class="muted">Leave weight blank for bodyweight.</p>' : ''}
  </section>`;
}

function workoutCard(w) {
  const names = w.entries.map(e => exercise(e.exerciseId).name).join(', ');
  return `<a class="card" href="#/workout/${w.id}"><strong>${esc(w.name || 'Workout')}</strong>
    <span>${formatDate(w.startedAt)}</span><span class="muted">${esc(names)}</span></a>`;
}

function historyScreen() {
  let month = '';
  const items = [...state.workouts].sort(byNewest).map(w => {
    const m = new Date(w.startedAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const heading = m === month ? '' : `<h2>${m}</h2>`;
    month = m;
    return heading + workoutCard(w);
  });
  return `<h1>History</h1>${items.join('') || '<p class="empty">Finished workouts appear here.</p>'}`;
}

function workoutScreen(w) {
  return `<a class="link" href="#/history">Back to history</a>
    <h1>${esc(w.name || 'Workout')}</h1>
    <p class="muted">${formatDate(w.startedAt)}</p>
    ${w.physical ? `<h2>Physical state</h2><p class="prose">${esc(w.physical)}</p>` : ''}
    ${w.mental ? `<h2>Mental state</h2><p class="prose">${esc(w.mental)}</p>` : ''}
    <h2>Exercises</h2>
    ${w.entries.map(e => `<section class="card"><strong>${esc(exercise(e.exerciseId).name)}</strong>
      ${e.type === 'strength'
        ? `<ol>${e.sets.map(s => `<li>${formatSet(s)}</li>`).join('')}</ol>
           <span class="muted">${plural(e.sets.length, 'set')}${e.rest ? `, ${formatRest(e.rest)} rest` : ''}</span>`
        : `<p class="prose">${esc(formatEntry(e))}</p>`}</section>`).join('')}
    <a class="btn" href="#/edit/${w.id}">Edit</a>
    <button class="btn" data-do="save-past" data-id="${w.id}">Save as a reusable workout</button>
    <button class="btn quiet danger" data-do="delete-workout" data-id="${w.id}">Delete workout</button>`;
}

function editScreen(w) {
  return `<h1>Edit workout</h1>
    <label>Name <input data-in="name" value="${esc(w.name)}" maxlength="60"></label>
    ${dateField(w)}
    ${stateFields(w)}
    ${w.entries.map(e => entryCard(e, w, true)).join('')}
    <button class="btn" data-do="pick">Add exercise</button>
    <p class="muted">Sets with no reps are removed when you save.</p>
    <button class="btn primary" data-do="save-edit">Save changes</button>
    <a class="btn quiet" href="#/workout/${w.id}">Cancel</a>`;
}

// ---------- Progress ----------

// One point per workout: the heaviest set, or the most reps if never weighted.
function progressFor(id) {
  const unit = state.settings.unit;
  const sessions = state.workouts
    .map(w => ({ at: w.startedAt, sets: w.entries.filter(e => e.exerciseId === id && e.type === 'strength').flatMap(e => e.sets) }))
    .filter(s => s.sets.length)
    .sort((a, b) => a.at.localeCompare(b.at));
  const weighted = sessions.some(s => s.sets.some(x => x.weight));
  const points = sessions.map(s => {
    const value = x => (weighted ? convert(x.weight, x.unit, unit) ?? 0 : x.reps);
    const best = s.sets.reduce((a, b) => (value(b) > value(a) || (value(b) === value(a) && b.reps > a.reps) ? b : a));
    return { at: s.at, value: value(best), reps: best.reps };
  }).filter(p => p.value > 0);
  const label = p => (weighted ? `${p.value} ${unit} × ${p.reps}` : plural(p.reps, 'rep'));
  return { points, label, title: weighted ? `Heaviest set (${unit})` : 'Most reps in a set' };
}

function progressScreen() {
  const used = new Set(state.workouts.flatMap(w => w.entries.filter(e => e.type === 'strength').map(e => e.exerciseId)));
  const options = state.exercises.filter(e => used.has(e.id)).sort((a, b) => a.name.localeCompare(b.name));
  chartPoints = [];
  if (!options.length) return '<h1>Progress</h1><p class="empty">Finish a workout with a strength exercise to see its chart.</p>';
  if (!used.has(progressId)) progressId = options[0].id;

  const { points, label, title } = progressFor(progressId);
  const best = points.reduce((a, b) => (b.value > a.value || (b.value === a.value && b.reps > a.reps) ? b : a), points[0]);
  return `<h1>Progress</h1>
    <label>Exercise <select data-in="progress">${options.map(e =>
      `<option value="${e.id}" ${e.id === progressId ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></label>
    <p class="best"><span class="muted">Personal best</span><strong>${label(best)}</strong><span class="muted">${formatDate(best.at, false)}</span></p>
    <h2>${title}</h2>
    ${points.length > 1 ? chart(points, label) : '<p class="muted">Log this exercise once more to see a chart.</p>'}
    <table><thead><tr><th>Date</th><th>Best set</th></tr></thead>
      <tbody>${[...points].reverse().map(p => `<tr><td>${formatDate(p.at, false)}</td><td>${label(p)}</td></tr>`).join('')}</tbody></table>`;
}

function chart(points, label) {
  const W = 340, H = 200, left = 38, right = 14, top = 14, bottom = 26;
  const values = points.map(p => p.value);
  const spread = Math.max(...values) - Math.min(...values) || Math.max(...values) * 0.2 || 1;
  const step = [1, 2, 2.5, 5, 10].map(n => n * 10 ** Math.floor(Math.log10(spread / 3))).find(n => n >= spread / 3);
  const lo = Math.max(0, Math.floor((Math.min(...values) - step / 4) / step) * step);
  const hi = Math.ceil((Math.max(...values) + step / 4) / step) * step;
  const t = points.map(p => +new Date(p.at));
  const t0 = t[0], t1 = t[t.length - 1];
  const x = i => left + (t1 === t0 ? i / (points.length - 1) : (t[i] - t0) / (t1 - t0)) * (W - left - right);
  const y = v => top + (1 - (v - lo) / (hi - lo)) * (H - top - bottom);

  const grid = [];
  for (let n = 0; lo + n * step <= hi + step / 100; n++) {
    const v = Math.round((lo + n * step) * 100) / 100;
    grid.push(`<line x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}"/><text x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`);
  }
  chartPoints = points.map((p, i) => ({ x: x(i), y: y(p.value), text: `${formatDate(p.at, false)}: ${label(p)}` }));
  const dots = chartPoints.length <= 30 ? chartPoints.map(p => `<circle cx="${p.x}" cy="${p.y}" r="4"/>`).join('') : '';
  return `<p id="chart-tip" class="muted">Tap the chart to see a session.</p>
    <svg id="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Line chart of your best set over time. The same numbers are in the table below.">
      <g class="grid">${grid.join('')}</g>
      <text x="${left}" y="${H - 6}">${formatDate(points[0].at, false)}</text>
      <text x="${W - right}" y="${H - 6}" text-anchor="end">${formatDate(points[points.length - 1].at, false)}</text>
      <line id="chart-cursor" y1="${top}" y2="${H - bottom}" visibility="hidden"/>
      <polyline points="${chartPoints.map(p => `${p.x},${p.y}`).join(' ')}"/>
      ${dots}<circle id="chart-dot" r="6" visibility="hidden"/>
    </svg>`;
}

function pointAtChart(event) {
  const svg = event.target.closest?.('#chart');
  if (!svg) return;
  const box = svg.getBoundingClientRect();
  const at = (event.clientX - box.left) * (340 / box.width);
  const p = chartPoints.reduce((a, b) => (Math.abs(b.x - at) < Math.abs(a.x - at) ? b : a));
  $('chart-tip').textContent = p.text;
  const set = (id, attrs) => Object.entries({ ...attrs, visibility: 'visible' }).forEach(([k, v]) => $(id).setAttribute(k, v));
  set('chart-cursor', { x1: p.x, x2: p.x });
  set('chart-dot', { cx: p.x, cy: p.y });
}

// ---------- Settings ----------

function settingsScreen() {
  const year = new Date().getFullYear();
  const exercises = state.exercises.filter(e => !e.hidden).sort((a, b) => a.name.localeCompare(b.name));
  const { unit, lastBackup } = state.settings;
  return `<h1>Settings</h1>
    <h2>Weight unit</h2>
    <div class="row" role="group" aria-label="Weight unit">${['kg', 'lb'].map(u =>
      `<button class="btn" id="unit-${u}" data-do="unit" data-unit="${u}" aria-pressed="${u === unit}">${u}</button>`).join('')}</div>
    <p class="muted">Sets you've already logged keep the unit you used.</p>

    <h2>Export for analysis (CSV)</h2>
    <p class="muted">Opens in Excel or Google Sheets, with one row per set or activity.</p>
    <div class="row"><button class="btn small" data-do="range" data-from="${year - 1}-01-01" data-to="${year - 1}-12-31">${year - 1}</button>
      <button class="btn small" data-do="range" data-from="${year}-01-01" data-to="${year}-12-31">${year}</button>
      <button class="btn small" data-do="range" data-from="" data-to="">All</button></div>
    <div class="row"><label>From <input type="date" id="csv-from"></label><label>To <input type="date" id="csv-to"></label></div>
    <button class="btn primary" data-do="export-csv">Export CSV</button>

    <h2>Backup</h2>
    <p class="muted">Your workouts exist only in this browser. Keep a backup somewhere safe, such as your email or cloud drive.
      Last backup: ${lastBackup ? formatDate(lastBackup) : 'never'}.</p>
    <button class="btn primary" data-do="backup">Back up everything</button>
    <label class="btn">Restore a backup<input type="file" id="restore" accept=".json,application/json" data-in="restore"></label>

    <h2>Saved workouts</h2>
    ${state.templates.map(t => `<div class="item"><span>${esc(t.name)}</span>
      <button class="link" data-do="delete-template" data-id="${t.id}" aria-label="Delete ${esc(t.name)}">Delete</button></div>`).join('')
      || '<p class="muted">You can save a workout for reuse when you finish it.</p>'}

    <h2>Your exercises</h2>
    ${exercises.map(e => `<div class="item"><span>${esc(e.name)}<small class="muted">${TYPE_LABEL[e.type]}</small></span>
      <button class="link" data-do="rename" data-id="${e.id}" aria-label="Rename ${esc(e.name)}">Rename</button>
      <button class="link" data-do="hide-exercise" data-id="${e.id}" aria-label="Remove ${esc(e.name)}">Remove</button></div>`).join('')
      || '<p class="muted">Exercises you log are listed here.</p>'}`;
}

// ---------- Exercise picker ----------

function openPicker() {
  openSheet(`<header><h2 tabindex="-1" autofocus>Add exercise</h2><button class="link" data-do="close-sheet">Close</button></header>
    <label>Search or type a new one
      <input id="search" data-in="search" autocomplete="off" maxlength="60" enterkeyhint="done"></label>
    <div id="results"></div>`);
  showResults('');
}

function showResults(query) {
  const q = query.trim().toLowerCase();
  const recent = new Map();
  [...state.workouts].sort(byNewest).forEach(w => w.entries.forEach(e => recent.has(e.exerciseId) || recent.set(e.exerciseId, recent.size)));
  const rank = e => recent.get(e.id) ?? Infinity;
  const stored = state.exercises.filter(e => !e.hidden && e.name.toLowerCase().includes(q))
    .sort((a, b) => (rank(a) === rank(b) ? a.name.localeCompare(b.name) : rank(a) - rank(b)));
  const taken = name => state.exercises.some(e => !e.hidden && same(e.name, name));
  const ideas = q ? SUGGESTIONS.filter(s => s.name.toLowerCase().includes(q) && !taken(s.name)).slice(0, 6) : [];
  const exact = taken(q) || ideas.some(s => same(s.name, q));
  const button = (name, type, attrs) => `<button class="card" ${attrs}><strong>${esc(name)}</strong><span class="muted">${TYPE_LABEL[type]}</span></button>`;

  $('results').innerHTML =
    stored.map(e => button(e.name, e.type, `data-do="add-stored" data-id="${e.id}"`)).join('')
    + (ideas.length ? `<h3>Suggestions</h3>${ideas.map(s => button(s.name, s.type, `data-do="add-new" data-type="${s.type}" data-name="${esc(s.name)}"`)).join('')}` : '')
    + (q && !exact ? `<h3>Add “${esc(query.trim())}” as</h3>${['strength', 'other'].map(type =>
        `<button class="btn" data-do="add-new" data-type="${type}" data-name="${esc(query.trim())}">${TYPE_LABEL[type]}</button>`).join('')}` : '')
    || '<p class="muted">Type a name, such as “Bench press” or “Elliptical”. It will be listed here next time.</p>';
}

function addEntry(exerciseId) {
  const w = current();
  const entry = newEntry(exerciseId, exercise(exerciseId).type, null, w, isEditing());
  w.entries.push(entry);
  saveCurrent();
  sheet.close();
  render();
  document.querySelector(`[data-entry="${entry.id}"]`).scrollIntoView({ block: 'center' });
}

// ---------- Files ----------

async function giveFile(name, content, type) {
  const file = new File([content], name, { type });
  const iOS = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // Home-screen apps on iPhone handle downloads badly, so use the share sheet.
  if (iOS && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (err) {
      if (err.name === 'AbortError') return false;
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  return true;
}

async function restoreFrom(file) {
  let next;
  try {
    next = cleanState(JSON.parse(await file.text()));
  } catch (err) {
    toast(err instanceof SyntaxError ? 'That file is not a Workout Log backup.' : err.message);
    return;
  }
  const ok = await ask('Replace everything?',
    `The backup has ${plural(next.workouts.length, 'workout')}. It will replace the ${plural(state.workouts.length, 'workout')} on this device, along with your exercises and settings.`,
    'Replace');
  if (!ok) return;
  const previous = state;
  state = { ...next, timer: null };
  if (save()) toast(`Restored ${plural(state.workouts.length, 'workout')}.`);
  else state = previous;
  render();
}

// ---------- Taps ----------

const actions = {
  start() {
    state.active = { id: uid(), name: '', startedAt: localStamp(), physical: '', mental: '', entries: [], stage: 'checkin' };
    save();
    navigator.storage?.persist?.(); // ask the browser not to clear our data
    render(true);
  },
  'checkin-done'() {
    const w = state.active;
    w.stage = w.entries.length || !state.templates.length ? 'log' : 'choose';
    save();
    render(true);
  },
  'back-checkin'() { state.active.stage = 'checkin'; save(); render(true); },
  'choose-empty'() { state.active.stage = 'log'; save(); render(true); },
  choose(el) {
    const t = state.templates.find(x => x.id === el.dataset.id);
    const w = state.active;
    w.name = t.name;
    w.entries = t.items.map(i => newEntry(i.exerciseId, i.type, i.rest, w, false));
    w.stage = 'log';
    save();
    render(true);
  },
  async discard() {
    const w = state.active;
    const started = w.entries.length || w.physical || w.mental;
    if (started && !await ask('Discard this workout?', 'Everything entered for this workout will be lost.', 'Discard')) return;
    state.active = null;
    stopRest();
    save();
    render(true);
  },

  pick: openPicker,
  'close-sheet'() { sheet.close(); },
  'add-stored'(el) { addEntry(el.dataset.id); },
  'add-new'(el) {
    const { name, type } = el.dataset;
    // A name removed from the list earlier is brought back, with its history.
    let found = state.exercises.find(e => same(e.name, name));
    if (found) Object.assign(found, { name, type, hidden: false });
    else state.exercises.push(found = { id: uid(), name, type, hidden: false });
    save();
    addEntry(found.id);
  },
  async 'remove-entry'(el) {
    const e = currentEntry(el);
    const logged = e.type === 'strength' ? e.sets.some(s => s.done) : e.done;
    if (logged && !await ask(`Remove ${exercise(e.exerciseId).name}?`, 'What you logged for it in this workout will be lost.', 'Remove')) return;
    const w = current();
    w.entries = w.entries.filter(x => x !== e);
    saveCurrent();
    render();
  },
  'add-set'(el) {
    const e = currentEntry(el);
    e.sets.push({ ...e.sets[e.sets.length - 1], done: isEditing() });
    saveCurrent();
    render();
  },
  'remove-set'(el) {
    currentEntry(el).sets.pop();
    saveCurrent();
    render();
  },
  tick(el) {
    const e = currentEntry(el);
    const index = Number(el.closest('[data-set]').dataset.set);
    const s = e.sets[index];
    if (!s.done && !s.reps) {
      toast('Enter the reps first.');
      el.closest('[data-set]').querySelector('[data-in="reps"]').focus();
      return;
    }
    s.done = !s.done;
    if (s.done) {
      // Carry these numbers into later sets that are still blank.
      e.sets.slice(index + 1).filter(x => x.weight === null && x.reps === null)
        .forEach(x => Object.assign(x, { weight: s.weight, reps: s.reps, unit: s.unit }));
      if (e.rest) startRest(e.rest);
    } else {
      stopRest();
    }
    save();
    render();
  },
  'tick-other'(el) { const e = currentEntry(el); e.done = !e.done; save(); render(); },

  finish() {
    const w = state.active;
    const { entries, unticked } = finishedEntries(w, false);
    if (!entries.length && !unticked) { toast('Log at least one set or activity first.'); return; }
    openSheet(`<form data-form="finish">
      <h2 tabindex="-1" autofocus>Finish workout</h2>
      ${unticked ? `<label class="check"><input type="checkbox" name="unticked" ${entries.length ? '' : 'checked'}>
        <span>Include ${plural(unticked, 'item')} you haven't ticked off</span></label>` : ''}
      <label>Workout name (optional) <input name="name" value="${esc(w.name)}" maxlength="60" placeholder="e.g. Monday Legs" autocomplete="off"></label>
      <label class="check"><input type="checkbox" name="reuse"><span>Save these exercises to reuse under this name</span></label>
      <button class="btn primary">Save workout</button>
      <button type="button" class="btn quiet" data-do="close-sheet">Keep going</button></form>`);
  },

  'save-edit'() {
    const { entries } = finishedEntries(draft, true);
    if (!entries.length) { toast('A workout needs at least one exercise. To remove it, use Delete workout.'); return; }
    const saved = { ...draft, name: draft.name.trim(), entries };
    state.workouts = state.workouts.map(w => (w.id === saved.id ? saved : w));
    if (save()) toast('Changes saved.');
    location.replace(`#/workout/${saved.id}`);
  },
  'save-past'(el) {
    const w = state.workouts.find(x => x.id === el.dataset.id);
    openSheet(`<form data-form="reuse" data-id="${w.id}">
      <h2>Save as a reusable workout</h2>
      <label>Name <input name="name" value="${esc(w.name)}" maxlength="60" required autocomplete="off"></label>
      <p class="muted">A saved workout with the same name will be updated.</p>
      <button class="btn primary">Save</button>
      <button type="button" class="btn quiet" data-do="close-sheet">Cancel</button></form>`);
  },
  async 'delete-workout'(el) {
    if (!await ask('Delete this workout?', 'This cannot be undone.', 'Delete')) return;
    state.workouts = state.workouts.filter(w => w.id !== el.dataset.id);
    save();
    location.replace('#/history');
  },

  unit(el) {
    const to = el.dataset.unit;
    state.settings.unit = to;
    // Sets still to do in the current workout switch too; ticked ones don't.
    state.active?.entries.forEach(e => e.sets?.filter(s => !s.done).forEach(s => {
      s.weight = convert(s.weight, s.unit, to);
      s.unit = to;
    }));
    save();
    render();
  },
  range(el) { $('csv-from').value = el.dataset.from; $('csv-to').value = el.dataset.to; },
  async 'export-csv'() {
    const from = $('csv-from').value, to = $('csv-to').value;
    if (from && to && from > to) { toast('The From date is after the To date.'); return; }
    const { csv, count } = toCsv(state, from, to);
    if (!count) { toast('There are no workouts in those dates.'); return; }
    const name = from || to ? `workouts_${from || 'start'}_to_${to || 'today'}.csv` : 'workouts_all.csv';
    if (await giveFile(name, csv, 'text/csv')) toast(`Exported ${plural(count, 'workout')}.`);
  },
  async backup() {
    const stamp = localStamp();
    const content = JSON.stringify({ ...state, timer: null, settings: { ...state.settings, lastBackup: stamp } }, null, 2);
    if (!await giveFile(`workout-log-backup_${stamp.slice(0, 10)}.json`, content, 'application/json')) return;
    state.settings.lastBackup = stamp;
    save();
    render();
    toast('Backup created.');
  },
  async 'delete-template'(el) {
    const t = state.templates.find(x => x.id === el.dataset.id);
    if (!await ask(`Delete ${t.name}?`, 'Workouts you already logged with it are kept.', 'Delete')) return;
    state.templates = state.templates.filter(x => x !== t);
    save();
    render();
  },
  rename(el) {
    const e = exercise(el.dataset.id);
    openSheet(`<form data-form="rename" data-id="${e.id}"><h2>Rename exercise</h2>
      <label>Name <input name="name" value="${esc(e.name)}" maxlength="60" required autocomplete="off"></label>
      <p class="muted">Past workouts will show the new name too.</p>
      <button class="btn primary">Rename</button>
      <button type="button" class="btn quiet" data-do="close-sheet">Cancel</button></form>`);
  },
  async 'hide-exercise'(el) {
    const e = exercise(el.dataset.id);
    if (!await ask(`Remove ${e.name}?`, 'It will no longer be offered when you add exercises. Past workouts keep it.', 'Remove')) return;
    e.hidden = true;
    save();
    render();
  },

  'timer-add'() { state.timer += 30000; save(); updateTimer(); },
  'timer-skip'() { stopRest(); save(); updateTimer(); },
};

// ---------- Forms in sheets ----------

const forms = {
  finish(form) {
    const name = form.name.value.trim();
    if (form.reuse.checked && !name) { toast('Enter a name to save it for reuse.'); form.name.focus(); return; }
    const { stage, ...w } = state.active;
    const { entries } = finishedEntries(w, !!form.unticked?.checked);
    if (!entries.length) { toast('Nothing is ticked off yet.'); return; }
    // Reuse keeps every exercise in the plan, even ones skipped today.
    if (form.reuse.checked) saveTemplate(name, w.entries);
    state.workouts.push({ ...w, name, entries });
    state.active = null;
    stopRest();
    sheet.close();
    if (save()) toast('Workout saved.');
    render(true);
  },
  reuse(form) {
    const name = form.name.value.trim();
    if (!name) return;
    saveTemplate(name, state.workouts.find(w => w.id === form.dataset.id).entries);
    sheet.close();
    if (save()) toast(`Saved “${name}”.`);
  },
  rename(form) {
    const name = form.name.value.trim();
    if (!name) return;
    const clash = state.exercises.find(e => e.id !== form.dataset.id && same(e.name, name));
    if (clash) { toast(`You already have an exercise called ${clash.name}.`); return; }
    exercise(form.dataset.id).name = name;
    sheet.close();
    save();
    render();
  },
};

// ---------- Typing ----------
// These save on every keystroke without redrawing, so the keyboard stays put.

function setNumber(el, target, key) {
  target[key] = parseNumber(el.value);
  el.setAttribute('aria-invalid', String(el.value.trim() !== '' && target[key] === null));
}

const inputs = {
  date(el) { if (isStamp(el.value)) { current().startedAt = el.value; saveCurrent(); } },
  physical(el) { current().physical = el.value; saveCurrent(); },
  mental(el) { current().mental = el.value; saveCurrent(); },
  name(el) { current().name = el.value; },
  minutes(el) { setNumber(el, currentEntry(el), 'minutes'); saveCurrent(); },
  notes(el) { currentEntry(el).notes = el.value; saveCurrent(); },
  rest(el) { currentEntry(el).rest = Number(el.value); saveCurrent(); },
  weight(el) { setNumber(el, currentEntry(el).sets[el.closest('[data-set]').dataset.set], 'weight'); saveCurrent(); },
  reps(el) {
    el.value = el.value.replace(/\D/g, '');
    const s = currentEntry(el).sets[el.closest('[data-set]').dataset.set];
    setNumber(el, s, 'reps');
    if (!s.reps && s.done && !isEditing()) {
      s.done = false;
      el.closest('[data-set]').classList.remove('done');
      el.closest('[data-set]').querySelector('.tick').setAttribute('aria-pressed', 'false');
    }
    saveCurrent();
  },
  search(el) { showResults(el.value); },
  progress(el) { progressId = el.value; render(); },
  restore(el) { const file = el.files[0]; el.value = ''; if (file) restoreFrom(file); },
};

// ---------- Drawing and events ----------

function screen() {
  const [page, id] = route();
  const past = state.workouts.find(w => w.id === id);
  if (page === 'history') return historyScreen();
  if (page === 'progress') return progressScreen();
  if (page === 'settings') return settingsScreen();
  if (page === 'workout') return past ? workoutScreen(past) : historyScreen();
  if (page === 'edit' && past) {
    if (draft?.id !== id) draft = structuredClone(past);
    return editScreen(draft);
  }
  const w = state.active;
  if (!w) return homeScreen();
  return { checkin: checkinScreen, choose: chooseScreen, log: logScreen }[w.stage](w);
}

function render(toTop = false) {
  const focused = document.activeElement?.id;
  app.innerHTML = screen();
  if (focused && app.contains($(focused))) $(focused).focus({ preventScroll: true });
  if (toTop) scrollTo(0, 0);
  const page = { workout: 'history', edit: 'history' }[route()[0]] ?? route()[0];
  document.querySelectorAll('#tabs a').forEach(a => {
    if (a.getAttribute('href') === `#/${page}`) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  updateTimer();
}

document.addEventListener('click', event => {
  const el = event.target.closest('[data-do]');
  if (el) actions[el.dataset.do](el);
  else if (event.target === sheet) sheet.close(); // tapped outside the sheet
});
document.addEventListener('input', event => {
  const name = event.target.dataset?.in;
  if (name && name !== 'restore') inputs[name](event.target);
});
document.addEventListener('change', event => {
  if (event.target.dataset?.in === 'restore') inputs.restore(event.target);
});
document.addEventListener('submit', event => {
  const name = event.target.dataset.form;
  if (!name) return;
  event.preventDefault();
  forms[name](event.target);
});
// Select the old number on focus, so typing replaces it.
document.addEventListener('focusin', event => {
  if (event.target.matches?.('input[inputmode]')) event.target.select();
});
document.addEventListener('pointermove', pointAtChart);
document.addEventListener('pointerdown', pointAtChart);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  updateTimer();
  if (state.timer) keepScreenOn();
});

addEventListener('hashchange', () => {
  draft = null;
  if (sheet.open) sheet.close();
  if ($('ask').open) $('ask').close();
  render(true);
});
// Another tab changed the data: show the latest version.
addEventListener('storage', event => {
  if (event.key !== STORE_KEY) return;
  state = loadState().state;
  if (sheet.open) sheet.close();
  render();
});

setInterval(() => { if (state.timer) updateTimer(); }, 250);
render();
if (damaged) toast('Your saved data could not be read. A copy was kept. Restore your latest backup in Settings.');

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(err => console.warn('Offline mode is unavailable', err));
}
