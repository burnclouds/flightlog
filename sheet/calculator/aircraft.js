// Aircraft the pilot has saved for weight and balance: the empty aircraft as typed in item 1, the name and
// arm of each other item, the reduction factor and the limits typed. No weight of a load is kept. They are
// stored apart from the boxes, so Clear and Clear all leave them. No DOM.

import { ROW_NAMES } from './tools/weight.js';

export const AIRCRAFT_KEY = 'flightlog:calculator:aircraft';
const SETTINGS = ['factor', 'maxWeight', 'forward', 'aft'];

// The aircraft to save from what the balance tool shows, what cannot be kept (`note`), or why not (`problem`).
export function planeFrom(fields, rows) {
  const text = (base, slot) => fields[`${base}${slot}`].text.trim();
  const [first, ...others] = rows;
  if (['weight', 'arm', 'moment'].filter(base => text(base, first)).length !== 2) {
    return { problem: 'Enter the empty aircraft in item 1 first: two of weight, arm and moment.' };
  }
  const stations = [];
  const bare = [];
  const dropped = [];
  others.forEach((slot, i) => {
    const station = { name: text('name', slot), arm: text('arm', slot) };
    if (station.name || station.arm) stations.push(station);
    if (station.name && !station.arm) bare.push(station.name);
    // A row with figures but neither: there is nothing of it to keep.
    else if (!station.name && !station.arm && ROW_NAMES.some(base => text(base, slot))) dropped.push(`item ${i + 2}`);
  });
  const notes = [
    ...(dropped.length ? [`Not saved, with no name or arm typed: ${dropped.join(', ')}.`] : []),
    ...(bare.length ? [`Saved by name only, with no arm typed: ${bare.join(', ')}.`] : []),
  ];
  return {
    plane: {
      ...Object.fromEntries(SETTINGS.map(name => [name, fields[name].text.trim()])),
      first: Object.fromEntries(ROW_NAMES.map(base => [base, text(base, first)])),
      stations,
    },
    note: notes.join(' ') || undefined,
  };
}

// Said once a saved aircraft is in the boxes.
export function loadedWords(name, plane) {
  const limits = plane.forward || plane.aft
    ? ' Check the saved CG limits for today’s weight: limits can change with weight.' : '';
  return `Loaded ${name}. Enter today’s weights.${limits}`;
}

// The boxes of the balance tool for a saved aircraft, and its rows.
export function fillFrom(plane) {
  const words = v => (typeof v === 'string' ? v : '');
  const items = [plane.first ?? {}, ...(Array.isArray(plane.stations) ? plane.stations : [])];
  const values = {};
  for (const name of SETTINGS) if (words(plane[name]) || name === 'factor') values[name] = words(plane[name]);
  items.forEach((item, i) => {
    for (const base of ROW_NAMES) if (words(item?.[base])) values[`${base}${i + 1}`] = item[base];
  });
  // One row more than the empty aircraft at least, as the tool starts.
  const rows = Array.from({ length: Math.max(2, items.length) }, (_, i) => i + 1);
  return { values, rows };
}

const plain = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function createAircraft(storage) {
  // What is stored, or null where it cannot be read: then nothing is written over it.
  function all() {
    try {
      const text = storage().getItem(AIRCRAFT_KEY);
      if (text === null) return { aircraft: {} };
      const found = JSON.parse(text);
      return plain(found) && plain(found.aircraft) ? found : null;
    } catch {
      return null;
    }
  }
  const has = (object, name) => Object.prototype.hasOwnProperty.call(object, name);
  const get = name => {
    const found = all()?.aircraft;
    return found && has(found, name) && plain(found[name]) ? found[name] : null;
  };

  function write(change) {
    const found = all();
    if (!found) return false;
    // Through entries, so that any name is a name like any other.
    const aircraft = Object.fromEntries(change(Object.entries(found.aircraft)));
    try {
      storage().setItem(AIRCRAFT_KEY, JSON.stringify({ ...found, aircraft }));
      return true;
    } catch {
      return false;
    }
  }

  return {
    names: () => Object.keys(all()?.aircraft ?? {}).filter(get).sort((a, b) => a.localeCompare(b)),
    get,
    save: (name, plane) => write(list => [...list.filter(([n]) => n !== name), [name, plane]]),
    remove: name => write(list => list.filter(([n]) => n !== name)),
  };
}
