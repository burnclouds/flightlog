// What the flight form holds and what saving it does to the book. No DOM or storage.
// The form holds text. When editing, only the text the pilot changed is written, so an imported
// flight keeps its full precision, and its blank hour fields stay absent.

import { newFlight, defaultsFor, parseHours, problemList, findAirport, oddPosition, isFlight } from './model.js';
import { nextUpdated, possibleDuplicates } from './merge.js';

export const HOURS = {
  total: 'Total', pic: 'PIC', night: 'Night', actInst: 'Actual instrument', simInst: 'Simulated instrument',
  dual: 'Instruction received', cfi: 'Instruction given', sic: 'SIC', safety: 'Safety pilot',
};
export const COUNTS = {
  dayLdg: 'Day landings', nightLdg: 'Night landings', nightFullStop: 'Night full stops', approaches: 'Approaches',
};
// Yes, no, or not recorded: currency reads these three differently.
const ANSWERS = ['holding', 'tracking'];
const PEOPLE = ['instructorIds', 'studentIds'];

export const code = text => String(text ?? '').replace(/\s+/g, '').toUpperCase();
const squash = text => String(text ?? '').trim().replace(/\s+/g, ' ');
// By the permanent ID: `source` becomes `app` on the first edit.
const fromSheet = flight => !!flight?.id?.startsWith('gs:');

export function formValues(flight) {
  const values = {
    date: flight.date ?? '', aircraftId: flight.aircraftId ?? '', from: flight.from ?? '', to: flight.to ?? '',
    passengers: (flight.passengers ?? []).join(', '), notes: flight.notes ?? '',
  };
  // The app's own zeros only mean "nothing entered"; the sheet's zeros were typed.
  const blankZero = !fromSheet(flight);
  for (const key of Object.keys(HOURS)) {
    const n = flight[key];
    values[key] = n === undefined || (n === 0 && blankZero) ? '' : String(n);
  }
  for (const key of Object.keys(COUNTS)) values[key] = String(flight[key] ?? '');
  for (const key of ANSWERS) values[key] = flight[key] === true ? 'yes' : flight[key] === false ? 'no' : '';
  for (const key of PEOPLE) values[key] = [...(flight[key] ?? [])];
  // Text like the rest, so that a stored draft holds it.
  values.correction = isFlight(flight) ? '' : 'yes';
  return values;
}

export function newValues(book, today) {
  return formValues(newFlight({ id: '', ...defaultsFor(book, today) }));
}

// The day landing a new flight assumes, until the pilot types one. A night landing takes its place,
// on a flight giving instruction the landings are usually the student's, and a correction entry has none.
export const assumedDayLdg = ({ nightLdg, cfi, correction }, usual) => (
  correction || Number(nightLdg) > 0 || parseHours(cfi) > 0 ? '0' : usual);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Turns the form into {patch, unset, problems}: the fields to set and to take away. `original` is
// the flight being edited, or null for a new one, where `start` plays no part.
export function readForm(values, start, original) {
  const patch = {};
  const unset = [];
  const problems = [];
  const changed = key => !original || !same(values[key], start[key]);

  for (const key of ['date', 'aircraftId']) if (changed(key)) patch[key] = values[key];
  for (const key of ['from', 'to']) if (changed(key)) patch[key] = code(values[key]);
  for (const [key, label] of Object.entries(HOURS)) {
    if (!changed(key)) continue;
    const text = values[key].trim();
    if (text === '') {
      // Total is never left out; flightProblems refuses the zero.
      if (fromSheet(original) && key !== 'total') unset.push(key);
      else patch[key] = 0;
      continue;
    }
    const n = parseHours(text);
    if (n === null || !Number.isFinite(n)) problems.push(`${label}: “${text}” is not a number of hours.`);
    else patch[key] = n;
  }
  for (const [key, label] of Object.entries(COUNTS)) {
    if (!changed(key)) continue;
    const text = values[key].trim();
    if (text === '') patch[key] = key === 'nightFullStop' ? null : 0;
    else if (/^\d{1,3}$/.test(text)) patch[key] = Number(text);
    else problems.push(`${label}: “${text}” is not a whole number.`);
  }
  for (const key of ANSWERS) {
    if (changed(key)) patch[key] = values[key] === '' ? null : values[key] === 'yes';
  }
  for (const key of PEOPLE) if (changed(key)) patch[key] = [...values[key]];
  if (changed('passengers')) patch.passengers = values.passengers.split(',').map(squash).filter(Boolean);
  if (changed('notes')) patch.notes = values.notes;
  // Stored only when ticked: absent means false.
  if (changed('correction')) {
    if (values.correction) patch.correction = true;
    else if (original) unset.push('correction');
  }
  return { patch, unset, problems };
}

// The flight as it would be after saving onto `old`, or as a new one.
export function candidate(old, { patch, unset }, id) {
  const flight = { ...(old ?? newFlight(id ? { id } : {})), ...patch };
  for (const key of unset) delete flight[key];
  return flight;
}

function problemsIn(flight) {
  const problems = problemList(flight);
  const excess = flight.nightFullStop - (flight.nightLdg ?? 0);
  if (excess > 0) problems.push({ message: 'Night full stops are more than night landings.', by: excess });
  return problems;
}

export const problemsFor = flight => problemsIn(flight).map(p => p.message);

// For an edit of `old` into `next`: what the edit brings in or makes worse blocks saving; what the
// flight already had only warns. With no `old`, everything blocks.
export function editProblems(old, next) {
  const had = new Map(old ? problemsIn(old).map(p => [p.message, p.by]) : []);
  const blocking = [];
  const warnings = [];
  for (const { message, by } of problemsIn(next)) {
    // Allows for floating-point error in the differences.
    (had.has(message) && by <= had.get(message) + 1e-9 ? warnings : blocking).push(message);
  }
  return { blocking, warnings };
}

// Whether the stored flight is no longer the one an edit started from.
export function changedSince(original, book) {
  const now = book.flights.find(f => f.id === original.id);
  return !!now && now.updated !== original.updated;
}

export const duplicatesOf = (flight, book) => (
  possibleDuplicates([flight, ...book.flights.filter(f => f.id !== flight.id)], book.airports)
    .filter(pair => pair.includes(flight.id))
);

// New aircraft, airports and people. The IDs are the importer's, so both name a thing alike.
// Each returns {record} without a change time, or {problem}.
export function makeAircraft({ tail, model, category, rg, hp, tw }, aircraft = []) {
  const name = squash(tail).toUpperCase();
  if (!name) return { problem: 'Enter the tail number.' };
  const have = aircraft.find(a => a.id === `ac:${name}` || a.tail?.toUpperCase() === name);
  if (have) return { problem: `${have.tail} is already in your logbook.`, existing: have };
  if (!category) return { problem: 'Choose the category and class.' };
  return {
    record: {
      id: `ac:${name}`, tail: name, model: squash(model), category, rg: !!rg, hp: !!hp, tw: !!tw,
      annualDate: '', ifrCertDate: '',
    },
  };
}

function coordinate(text, limit) {
  const value = String(text ?? '').trim().replace(',', '.');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(value) || Math.abs(Number(value)) > limit) return null;
  return Number(value);
}

export function makeAirport({ code: entered, name, state, lat, lon }, airports = []) {
  const id = code(entered);
  if (!id) return { problem: 'Enter the airport code.' };
  const have = findAirport(airports, id);
  if (have) return { problem: `${have.code} is already in your logbook.`, existing: have };
  const place = position(lat, lon);
  if (place.problem) return place;
  const record = {
    id: `ap:${id}`, code: id, name: squash(name), state: code(state), ...place, aliases: [],
  };
  const confirm = oddPosition(record);
  return { record, ...(confirm && { confirm }) };
}

function position(lat, lon) {
  const north = coordinate(lat, 90);
  if (north === null) return { problem: 'Latitude must be a number from -90 to 90, such as 39.53.' };
  const east = coordinate(lon, 180);
  if (east === null) return { problem: 'Longitude must be a number from -180 to 180. West is negative.' };
  return { lat: north, lon: east };
}

// Edits of a record already there. Each returns {values, confirm} holding only what was changed, so
// that the rest keeps its full precision, or {problem}. The code or tail number is not editable.
export function airportEdit(record, { name, state, lat, lon }) {
  const values = {};
  if (squash(name) !== squash(record.name)) values.name = squash(name);
  if (code(state) !== code(record.state)) values.state = code(state);
  const moved = [['lat', lat], ['lon', lon]].filter(([key, text]) => String(text).trim() !== String(record[key] ?? ''));
  if (moved.length) {
    const place = position(lat, lon);
    if (place.problem) return place;
    for (const [key] of moved) values[key] = place[key];
  }
  const touched = moved.length || 'state' in values;
  return { values, confirm: touched ? oddPosition({ ...record, ...values }) : null };
}

export function aircraftEdit(record, { model, category, rg, hp, tw }) {
  const values = {};
  if (squash(model) !== squash(record.model)) values.model = squash(model);
  if (category !== (record.category ?? '')) {
    if (!category) return { problem: 'Choose the category and class.' };
    values.category = category;
  }
  for (const [key, on] of Object.entries({ rg, hp, tw })) if (!!on !== !!record[key]) values[key] = !!on;
  return { values, confirm: null };
}

export function makePerson(text) {
  const name = squash(text);
  if (!name) return { problem: 'Enter the name.' };
  return { record: { id: `p:${name.toLowerCase()}`, name } };
}

// The added records that the flight uses and the book does not have yet.
function missing(book, flight, added) {
  const used = {
    aircraft: a => a.id === flight.aircraftId,
    airports: a => [flight.from, flight.to].some(c => findAirport([a], c)),
    people: p => PEOPLE.some(key => flight[key]?.includes(p.id)),
  };
  const known = {
    aircraft: a => book.aircraft.some(b => b.id === a.id),
    airports: a => book.airports.some(b => b.id === a.id) || !!findAirport(book.airports, a.code),
    people: p => book.people.some(b => b.id === p.id),
  };
  return Object.fromEntries(Object.keys(used).map(list => [
    list, added[list].filter(record => used[list](record) && !known[list](record)),
  ]));
}

// The app's own record, with a time after the deletion, if there was one, or the merge would drop
// it again.
const stamp = (book, record, previous, now) => ({
  ...record,
  source: 'app',
  updated: nextUpdated(previous ?? book.deleted.find(d => d.id === record.id)?.updated, now),
});

// The edit for ctx.commit that adds one airport, or null if the book already has it.
export function addAirport(book, record, now = new Date()) {
  if (book.airports.some(a => a.id === record.id) || findAirport(book.airports, record.code)) return null;
  return { ...book, airports: [...book.airports, stamp(book, record, undefined, now)] };
}

// The edit for ctx.commit: the book with the flight and its new records, or null if nothing changes.
export function saveFlight(book, { id, isNew, patch, unset, added, now = new Date() }) {
  const old = book.flights.find(f => f.id === id);
  if (!old && !isNew) {
    throw new Error('This flight was deleted in another tab or by a merge, so the changes were not saved.');
  }
  // A new flight already stored was saved from another tab. The same content is nothing to do;
  // different content is another flight and must not take the first one's place.
  if (old && isNew) {
    if (same(candidate(old, { patch, unset }), old)) return null;
    throw new Error('This entry was already saved in another tab. Press Save again to add it as a separate flight.');
  }
  const flight = candidate(old, { patch, unset }, id);
  const records = missing(book, flight, added);
  const touched = !old || Object.keys(patch).length > 0 || unset.length > 0;
  if (!touched && !Object.values(records).some(list => list.length)) return null;

  const next = { ...book };
  for (const [list, found] of Object.entries(records)) {
    next[list] = [...book[list], ...found.map(record => stamp(book, record, undefined, now))];
  }
  if (touched) {
    const saved = stamp(book, flight, old?.updated, now);
    next.flights = old ? book.flights.map(f => (f.id === id ? saved : f)) : [...book.flights, saved];
  }
  return next;
}
