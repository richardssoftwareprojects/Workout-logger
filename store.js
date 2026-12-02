'use strict';
// Data: what is stored, how it is checked, and how it is exported.
// Everything lives in one localStorage entry on this device.

const STORE_KEY = 'workout-log';
const KG_PER_LB = 0.45359237;

const emptyState = () => ({
  app: 'workout-log',
  version: 1,
  settings: { unit: 'kg', lastBackup: null },
  exercises: [], // { id, name, type: 'strength' | 'other', hidden }
  templates: [], // { id, name, items: [{ exerciseId, type, rest }] }
  workouts: [],  // finished workouts
  active: null,  // the workout in progress, same shape plus `stage`
  timer: null,   // time (ms) at which the current rest ends
});

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

// Local date and time as "YYYY-MM-DDTHH:MM". It means "the time on your clock".
function localStamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function isStamp(s) {
  return typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s) && !isNaN(new Date(s));
}

function convert(weight, from, to) {
  if (weight === null || from === to) return weight;
  const value = from === 'lb' ? weight * KG_PER_LB : weight / KG_PER_LB;
  return Math.round(value * 10) / 10;
}

// "7,5" and "7.5" are both accepted. Anything that isn't a number becomes null.
function parseNumber(text) {
  const t = String(text).trim().replace(',', '.');
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}

// ---------- Checking loaded or restored data ----------

// Rebuilds the data field by field, so a damaged or unrelated file is refused
// before it can replace anything.
function cleanState(raw) {
  const fail = why => { throw new Error(why); };
  if (!raw || raw.app !== 'workout-log') fail('This is not a Workout Log backup.');
  if (raw.version !== 1) fail('This backup comes from a different version of the app.');

  const list = v => (Array.isArray(v) ? v : fail('Part of this backup is missing.'));
  const text = v => (typeof v === 'string' ? v : '');
  const id = v => (typeof v === 'string' && /^[\w-]+$/.test(v) ? v : fail('This backup is damaged.'));
  const num = v => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : null);
  const type = v => (v === 'strength' || v === 'other' ? v : fail('This backup is damaged.'));
  const unit = v => (v === 'lb' ? 'lb' : 'kg');

  const exercises = list(raw.exercises).map(e => ({
    id: id(e.id), name: text(e.name) || 'Unnamed', type: type(e.type), hidden: !!e.hidden,
  }));
  const known = new Set(exercises.map(e => e.id));
  const exerciseId = v => (known.has(v) ? v : fail('This backup is damaged.'));

  const entry = e => {
    const base = { id: id(e.id), exerciseId: exerciseId(e.exerciseId), type: type(e.type) };
    return base.type === 'strength'
      ? { ...base, rest: num(e.rest) ?? 0, sets: list(e.sets).map(s => ({ weight: num(s.weight), reps: num(s.reps), unit: unit(s.unit), done: !!s.done })) }
      : { ...base, minutes: num(e.minutes), notes: text(e.notes), done: !!e.done };
  };
  const workout = w => ({
    id: id(w.id),
    name: text(w.name),
    startedAt: isStamp(w.startedAt) ? w.startedAt : fail('This backup has a workout with no valid date.'),
    physical: text(w.physical),
    mental: text(w.mental),
    entries: list(w.entries).map(entry),
  });

  return {
    ...emptyState(),
    settings: { unit: unit(raw.settings?.unit), lastBackup: isStamp(raw.settings?.lastBackup) ? raw.settings.lastBackup : null },
    exercises,
    templates: list(raw.templates).map(t => ({
      id: id(t.id),
      name: text(t.name) || 'Unnamed',
      items: list(t.items).map(i => ({ exerciseId: exerciseId(i.exerciseId), type: type(i.type), rest: num(i.rest) ?? 0 })),
    })),
    workouts: list(raw.workouts).map(workout),
    active: raw.active
      ? { ...workout(raw.active), stage: ['checkin', 'choose', 'log'].includes(raw.active.stage) ? raw.active.stage : 'log' }
      : null,
    timer: num(raw.timer),
  };
}

// ---------- Loading and saving ----------

function loadState() {
  const saved = localStorage.getItem(STORE_KEY);
  if (!saved) return { state: emptyState(), damaged: false };
  try {
    return { state: cleanState(JSON.parse(saved)), damaged: false };
  } catch (err) {
    // Keep the unreadable copy, so it can be rescued by hand.
    console.error('Stored data could not be read', err);
    localStorage.setItem(`${STORE_KEY}-damaged-${Date.now()}`, saved);
    return { state: emptyState(), damaged: true };
  }
}

// Returns false if the browser refused to save (for example, storage is full).
function saveState(state) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    return true;
  } catch (err) {
    console.error('Could not save', err);
    return false;
  }
}

// ---------- Export ----------

function toCsv(state, from, to) {
  const names = new Map(state.exercises.map(e => [e.id, e.name]));
  const rows = [['date', 'time', 'workout', 'physical_state', 'mental_state', 'exercise', 'type',
    'set', 'reps', 'weight', 'unit', 'weight_kg', 'rest_seconds', 'minutes', 'notes']];

  const inRange = state.workouts
    .filter(w => (!from || w.startedAt.slice(0, 10) >= from) && (!to || w.startedAt.slice(0, 10) <= to))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  for (const w of inRange) {
    const [date, time] = w.startedAt.split('T');
    const start = [date, time, w.name, w.physical, w.mental];
    for (const e of w.entries) {
      const name = names.get(e.exerciseId);
      if (e.type === 'strength') {
        e.sets.forEach((s, i) => {
          const kg = s.weight === null ? null
            : s.unit === 'kg' ? s.weight : Math.round(s.weight * KG_PER_LB * 100) / 100;
          rows.push([...start, name, 'strength', i + 1, s.reps, s.weight, s.weight === null ? '' : s.unit, kg, e.rest, null, '']);
        });
      } else {
        rows.push([...start, name, 'other', null, null, null, '', null, null, e.minutes, e.notes]);
      }
    }
  }

  const cell = v => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    // Spreadsheets run text starting with these as a formula; the ' stops that.
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return {
    count: inRange.length,
    // The leading mark tells Excel the file is UTF-8, so accents survive.
    csv: '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n',
  };
}
