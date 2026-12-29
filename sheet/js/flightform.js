// What the flight form holds and what saving it does to the book. No DOM or storage.
// The form holds text. When editing, only the text the pilot changed is written, so an imported
// flight keeps its full precision, and its blank hour fields stay absent.

import {
  newFlight, defaultsFor, parseHours, problemList, findAirport, isUS, oddPosition, isFlight, effectiveRoles, ROLES,
} from './model.js';
import { asWritten } from './people.js';
import { distanceNm } from './calc.js';
import { typedText } from './labels.js';
import { findListed } from './airports.js';
import { nextUpdated, possibleDuplicates, withCodeMarks } from './merge.js';
import { IMPORT_SOURCES } from './fields.js';

export const HOURS = {
  total: 'Total', pic: 'PIC', night: 'Night', actInst: 'Actual instrument', simInst: 'Simulated instrument',
  dual: 'Instruction received', cfi: 'Instruction given', solo: 'Solo as typed', sic: 'SIC', safety: 'Hours as safety pilot',
};
export const COUNTS = {
  dayLdg: 'Day landings', nightLdg: 'Night landings', nightFullStop: 'Night full stops', approaches: 'Approaches',
};
// Stored as yes, no, or not recorded. How they count is in model.js.
const ANSWERS = ['holding', 'tracking'];
const PEOPLE = Object.keys(ROLES);

// The holding box: ticked only by a yes. `answer` is 'yes', 'no' or ''.
export const holdingTicked = answer => answer === 'yes';

// The answer once the box is pressed. `before` is what the flight opened with: unticking where that was no
// answer records none.
export function holdingPressed(ticked, before) {
  if (ticked) return 'yes';
  return before === '' ? '' : 'no';
}

export const code = text => String(text ?? '').replace(/\s+/g, '').toUpperCase();
const squash = text => String(text ?? '').trim().replace(/\s+/g, ' ');
// By the permanent ID: `source` becomes `app` on the first edit.
export const fromSheet = flight => !!flight?.id?.startsWith('gs:');

// Night landings with night time blank or 0. Hours that cannot be read are refused on saving instead.
export const nightWithoutTime = ({ nightLdg, night }) => (
  Number(nightLdg) > 0 && (night.trim() === '' || parseHours(night) === 0));

// Where night landings are raised on an imported flight whose full stops are blank, and so would all count as full
// stops: how many the stored flight has. Otherwise null. `original` is null for a new flight.
export function nightRaisedFrom(original, { nightLdg, nightFullStop }) {
  const imported = Object.entries(IMPORT_SOURCES).some(([id, { rowKey }]) => (
    original?.imported?.[id] || original?.imported?.[rowKey]));
  const text = nightLdg.trim();
  const had = original?.nightLdg ?? 0;
  return imported && nightFullStop.trim() === '' && /^\d{1,3}$/.test(text) && Number(text) > had ? had : null;
}

// The warning where instruction received, SIC and safety pilot time together are more than the total, else ''.
// A blank counts as 0. Hours that cannot be read are refused on saving instead.
export function rolesOverTotal({ total, dual, sic, safety }) {
  const hours = [total, dual, sic, safety].map(text => (text.trim() === '' ? 0 : parseHours(text)));
  if (hours.includes(null)) return '';
  const clear = n => Math.round(n * 1e9) / 1e9;
  const [all, ...roles] = hours;
  const sum = clear(roles.reduce((a, b) => a + b));
  return sum > clear(all) ? `Instruction received, SIC and safety pilot time add up to ${sum}, `
    + `which is more than the total of ${clear(all)}. Check these times.` : '';
}

// The form has no solo box, but a draft stored before may hold text in it that is no number. It does not stop
// the save; the pilot is told of it instead.
export const unreadableSolo = text => (text && text.trim() !== '' && parseHours(text) === null
  ? `An earlier entry had “${text}” typed as solo. It is not a number of hours, so it is not saved. `
    + 'Copy it into Notes to keep it.' : '');

// Whether the form asks for night full stops: night landings entered, a value in the box, or a tailwheel airplane,
// whose night currency counts them.
export const fullStopsShown = ({ nightLdg, nightFullStop, tailwheel }) => (
  tailwheel || !['', '0'].includes(nightLdg.trim()) || nightFullStop !== '');

export function formValues(flight) {
  const values = {
    date: flight.date ?? '', aircraftId: flight.aircraftId ?? '', from: flight.from ?? '', to: flight.to ?? '',
    passengers: (flight.passengers ?? []).join(', '), notes: flight.notes ?? '',
  };
  // The app's own zeros only mean "nothing entered"; the sheet's zeros were typed.
  const blankZero = !fromSheet(flight);
  for (const key of Object.keys(HOURS)) {
    const n = flight[key];
    // A stored solo of 0 was typed.
    values[key] = n === undefined || (n === 0 && blankZero && key !== 'solo') ? '' : String(n);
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
    if (text === '' && key === 'solo') {
      // Not stored where nothing was typed. Cleared, it is 0, but on an entry that would subtract instead, or on
      // a sheet flight, it is taken away.
      if (original?.solo === undefined) continue;
      if (values.correction || fromSheet(original)) unset.push(key);
      else patch[key] = 0;
      continue;
    }
    if (text === '') {
      // Total is never left out; flightProblems refuses the zero.
      if (fromSheet(original) && key !== 'total') unset.push(key);
      else patch[key] = 0;
      continue;
    }
    const n = parseHours(text);
    if (key === 'solo' && n === null) continue;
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
  for (const key of PEOPLE) if (changed(key)) patch[key] = [...values[key] ?? []];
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

export function duplicatesOf(flight, book) {
  const others = book.flights.filter(f => f.id !== flight.id);
  const pairs = possibleDuplicates([flight, ...others], book.airports).filter(pair => pair.includes(flight.id));
  // The same date and the same Time out, off, on or in too, whatever else differs: no time happens to two flights.
  const timed = others.filter(f => f.date === flight.date && !pairs.some(pair => pair.includes(f.id))
    && ['timeOut', 'timeOff', 'timeOn', 'timeIn'].some(key => flight[key] && f[key] === flight[key]));
  return [...pairs, ...timed.map(f => [flight.id, f.id])];
}

// New aircraft, airports and people. The IDs are the importer's, so both name a thing alike.
// Each returns {record} without a change time, or {problem}.
// `details` is what readAircraft made of the extra details.
export function makeAircraft({ tail, model, category, rg, hp, tw, details }, aircraft = []) {
  const name = squash(tail).toUpperCase();
  if (!name) return { problem: 'Enter the tail number.' };
  const have = aircraft.find(a => a.id === `ac:${name}` || a.tail?.toUpperCase() === name);
  if (have) return { problem: `${have.tail} is already in your logbook.`, existing: have };
  if (!category) return { problem: 'Choose the category and class.' };
  if (details?.problems.length) return { problem: details.problems.join(' ') };
  return {
    record: {
      id: `ac:${name}`, tail: name, model: squash(model), category, rg: !!rg, hp: !!hp, tw: !!tw,
      annualDate: '', ifrCertDate: '', ...details?.patch,
    },
  };
}

function coordinate(text, limit) {
  const value = String(text ?? '').trim().replace(',', '.');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(value) || Math.abs(Number(value)) > limit) return null;
  return Number(value);
}

// The other codes of an airport as its box shows them. What a file holds that is no code is left out, and kept.
const shownCode = alias => (typeof alias === 'string' && !/[,;]/.test(alias) ? code(alias) : '');
export const aliasText = aliases => (Array.isArray(aliases) ? aliases : []).map(shownCode).filter(Boolean).join(', ');

// Why `aliases` cannot be other codes of `record`, or null: one of them, not in `had`, already finds another
// airport. Between US airports the K form counts, as MRT and KMRT are one code. MAN abroad and KMAN are two.
export function codesTaken(airports, record, aliases, had = []) {
  const others = airports.filter(a => a.id !== record.id);
  for (const alias of aliases.filter(one => !had.includes(one))) {
    const other = findAirport(others, alias);
    const itself = other && (other.code === alias || other.aliases?.includes(alias));
    if (itself || (other && isUS(record))) return `${alias} is already a code of ${nameOf(other)}.`;
  }
  return null;
}

const nameOf = airport => [airport.code, airport.name].filter(Boolean).join(', ');
// Further apart than this, two positions are not of one airport.
const SAME_PLACE_NM = 5;

// What the pilot should know before `added` become other codes of `record`, or null: the public list has one for
// another airport, or flights already logged under one would become flights of this airport.
function codesQuery(record, added, airports, { list = [], flights = [] } = {}) {
  const others = airports.filter(a => a.id !== record.id);
  const bare = { ...record, aliases: record.aliases.filter(alias => !added.includes(alias)) };
  const said = added.flatMap(alias => {
    const listed = findListed(list, alias);
    const known = listed && distanceNm(listed, record) > SAME_PLACE_NM
      ? [`${alias} is also ${nameOf(listed)}, in the US airport list.`] : [];
    const coded = { ...bare, aliases: [...bare.aliases, alias] };
    const moved = flights.filter(f => [f.from, f.to].some(one => (
      findAirport([...others, coded], one) === coded && findAirport([...others, bare], one) !== bare))).length;
    return moved ? [...known, `${moved} ${moved === 1 ? 'flight has' : 'flights have'} ${alias} already, and will count as ${record.code}.`] : known;
  });
  return said.join(' ') || null;
}
const bothOf = (...texts) => texts.filter(Boolean).join(' ') || null;

// The box of other codes of `record` as {aliases}, or {problem}.
function readAliases(text, record, airports) {
  const own = record.code;
  const had = Array.isArray(record.aliases) ? record.aliases : [];
  const typed = [...new Set(String(text ?? '').split(/[\s,;]+/).map(code).filter(Boolean))];
  const kept = had.filter(alias => !shownCode(alias) || typed.includes(shownCode(alias)));
  const added = typed.filter(one => !had.some(alias => shownCode(alias) === one));
  const bad = added.find(one => !/^[A-Z0-9-]+$/.test(one));
  if (bad) return { problem: `Other codes: “${bad}” is not a code. Use letters and digits, with a comma between codes.` };
  if (added.includes(own)) return { problem: `Other codes: ${own} is this airport’s own code. Leave it out.` };
  const taken = codesTaken(airports, record, added);
  return taken ? { problem: `Other codes: ${taken}` } : { aliases: [...kept, ...added] };
}

export function makeAirport({ code: entered, name, state, lat, lon, aliases }, airports = [], context) {
  const id = code(entered);
  if (!id) return { problem: 'Enter the airport code.' };
  const have = findAirport(airports, id);
  if (have) return { problem: `${have.code} is already in your logbook.`, existing: have };
  const place = position(lat, lon);
  if (place.problem) return place;
  const bare = { id: `ap:${id}`, code: id, name: squash(name), state: code(state), ...place, aliases: [] };
  const others = readAliases(aliases, bare, airports);
  if (others.problem) return others;
  const record = { ...bare, ...others };
  const confirm = bothOf(oddPosition(record), codesQuery(record, record.aliases, airports, context));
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
// that the rest keeps its full precision, or {problem}. The code or tail number is not editable. An
// aircraft edit also returns `unset`, the details to take away.
// `airports` are those that another code must not already find. `context` is {list, flights}, the public list and the
// flights that another code is looked for in, here and in makeAirport.
export function airportEdit(record, { name, state, lat, lon, aliases, start }, airports = [], context) {
  const values = {};
  if (name !== start?.name && squash(name) !== squash(record.name)) values.name = squash(name);
  if (code(state) !== code(record.state)) values.state = code(state);
  const moved = [['lat', lat], ['lon', lon]].filter(([key, text]) => String(text).trim() !== String(record[key] ?? ''));
  if (moved.length) {
    const place = position(lat, lon);
    if (place.problem) return place;
    for (const [key] of moved) values[key] = place[key];
  }
  if (aliases !== undefined) {
    const others = readAliases(aliases, { ...record, ...values }, airports);
    if (others.problem) return others;
    if (!same(others.aliases, record.aliases ?? [])) values.aliases = others.aliases;
  }
  const touched = moved.length || 'state' in values;
  const next = { ...record, ...values };
  const added = (values.aliases ?? []).filter(alias => !(record.aliases ?? []).includes(alias));
  return { values, confirm: bothOf(touched && oddPosition(next), added.length && codesQuery(next, added, airports, context)) };
}

// `start.model` is what the model box held: a box drops line breaks, which is no change by the pilot.
export function aircraftEdit(record, { model, category, rg, hp, tw, details, start }) {
  const values = {};
  if (model !== start?.model && squash(model) !== squash(record.model)) values.model = squash(model);
  if (category !== (record.category ?? '')) {
    if (!category) return { problem: 'Choose the category and class.' };
    values.category = category;
  }
  for (const [key, on] of Object.entries({ rg, hp, tw })) if (!!on !== !!record[key]) values[key] = !!on;
  if (details?.problems.length) return { problem: details.problems.join(' ') };
  Object.assign(values, details?.patch);
  return { values, unset: details?.unset ?? [], confirm: null };
}

// "Sample, Tam" and "Tam Sample" give the same text.
const firstLast = name => {
  const parts = squash(name).toLowerCase().split(',');
  return parts.length === 2 ? squash(`${parts[1]} ${parts[0]}`) : parts.join(',');
};

// Someone already there, by name or else by ID, is named as stored. Someone whose name is this one
// written the other way round is offered in its place, to be confirmed.
export function makePerson(text, people = []) {
  const name = squash(text);
  if (!name) return { problem: 'Enter the name.' };
  const id = `p:${name.toLowerCase()}`;
  const have = people.find(p => squash(p.name).toLowerCase() === name.toLowerCase())
    ?? people.find(p => p.id === id);
  if (have) return { record: { id: have.id, name: have.name } };
  const turned = people.find(p => firstLast(p.name) === firstLast(name));
  if (!turned) return { record: { id, name } };
  return {
    record: { id: turned.id, name: turned.name },
    confirm: `“${turned.name}” is already in your logbook, and will be used.`,
  };
}

// The people waiting for this flight to be saved, with `role` asked for `record`.
export function pendingPerson(pending, record, role) {
  return pending.some(p => p.id === record.id)
    ? pending.map(p => (p.id === record.id ? { ...p, [role]: true } : p))
    : [...pending, { ...record, [role]: true }];
}

// Whether what waits for this flight would be lost with the form. A role asked for someone already in
// the book is only stored with a flight that names them, and naming them changes the form.
export const hasAdditions = (added, book) => added.aircraft.length > 0 || added.airports.length > 0
  || added.people.some(person => !book.people.some(p => p.id === person.id));

// The roles the pickers go by: those in the book, and those waiting for this flight to be saved.
export function pickerRoles(book, pending) {
  const roles = effectiveRoles(book.people, book.flights);
  for (const person of pending) {
    const have = roles.get(person.id);
    roles.set(person.id, Object.fromEntries(Object.values(ROLES)
      .map(role => [role, !!(have?.[role] || person[role])])));
  }
  return roles;
}

// The passengers of all flights, the most flown first. With `match`, of people.js, a matched person is one entry
// under the full name, found by every name written for them.
function rankedPassengers(flights, match) {
  const found = new Map();
  for (const flight of flights) {
    // Of two spellings on one flight the later stands, as it did before names were matched.
    const spelled = new Map((flight.passengers ?? []).flatMap(entry => entry.split(',')).map(squash)
      .filter(Boolean).map(name => [name.toLowerCase(), name]));
    const names = new Map(); // one to a person, with every name written for them
    for (const [key, written] of spelled) {
      const person = match?.of(flight, written)?.person;
      const id = person ? `id:${person.id}` : key;
      const one = names.get(id) ?? { name: person ? asWritten(person.name) : written, forms: [] };
      one.forms.push(key);
      names.set(id, one);
    }
    for (const [key, { name, forms }] of names) {
      let entry = found.get(key);
      if (!entry) found.set(key, entry = { key, name, count: 0, forms: new Set([name.toLowerCase()]) });
      entry.count += 1;
      for (const form of forms) entry.forms.add(form);
    }
  }
  return [...found.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// What to offer under the passenger box holding `text`: [{name, text}], where the second `text` is
// what the box holds once that name is tapped. The text after the last comma is completed, unless it is
// already a whole name: then it is kept, and names are added after it, those it begins first.
export function passengerSuggestions(flights, text, limit = 6, match = null) {
  const parts = String(text).split(',').map(squash);
  const partial = parts.pop();
  const kept = parts.filter(Boolean);
  const ranked = rankedPassengers(flights, match);
  const taken = new Set([...kept, partial].map(name => name.toLowerCase()));
  // Those already named, under any of their names.
  const named = new Set([...kept, partial].map(name => match?.everywhere(name.toLowerCase())?.person.id)
    .filter(Boolean).map(id => `id:${id}`));
  const open = ranked.filter(p => !named.has(p.key) && !taken.has(p.name.toLowerCase()));
  const typed = partial.toLowerCase();
  const begins = p => [...p.forms].some(form => form.startsWith(typed) || form.includes(` ${typed}`));
  let found = typed ? open.filter(begins) : open;
  if (ranked.some(p => p.forms.has(typed))) {
    kept.push(partial);
    found = [...found, ...open.filter(p => !begins(p))];
  }
  return found.slice(0, limit).map(({ name }) => ({ name, text: `${[...kept, name].join(', ')}, ` }));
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

// What was typed for a record: not what the app fills in, nor a box left empty or unticked.
const UNTYPED = new Set(['id', 'source', 'updated', 'tail', 'code']);
const typedIn = record => Object.entries(record).filter(([key, value]) => (
  !UNTYPED.has(key) && value !== '' && !(key === 'aliases' && !value.length) && !(['rg', 'hp', 'tw'].includes(key) && value === false)));

// What saveFlight with these would not store of the waiting aircraft and airports, as [{name, held,
// fields: [[key, value]]}]. `held` is true where the book already has the record, which is kept as it
// is, and false for one the flight does not use. `added.listed` names the airports added from the public
// list with nothing typed: one of those left unused is not reported.
export function notStored(book, { id, patch, unset, added }) {
  const flight = candidate(book.flights.find(f => f.id === id), { patch, unset }, id);
  const differing = (record, held) => typedIn(record).filter(([key, value]) => !same(value, held?.[key]));
  const aircraft = added.aircraft.map(record => {
    const held = book.aircraft.find(a => a.id === record.id);
    if (record.id === flight.aircraftId && !held) return null;
    return { name: record.tail, held: !!held, fields: differing(record, held) };
  });
  const listed = new Set(added.listed);
  const airports = added.airports.map(record => {
    const held = book.airports.find(a => a.id === record.id) ?? findAirport(book.airports, record.code);
    const used = [flight.from, flight.to].some(c => findAirport([record], c));
    if (used ? !held : listed.has(record.id)) return null;
    return { name: record.code, held: !!held, fields: differing(record, held) };
  });
  return [...aircraft, ...airports].filter(found => found?.fields.length);
}

// The app's own record, with a time after the deletion, if there was one, or the merge would drop
// it again.
const stamp = (book, record, previous, now) => ({
  ...record,
  source: 'app',
  updated: nextUpdated(previous ?? book.deleted.find(d => d.id === record.id)?.updated, now),
});

// New people get all three roles, true for those this flight uses them in.
const withRoles = (person, flight) => ({
  ...person,
  ...Object.fromEntries(Object.entries(ROLES).map(([list, role]) => [role, !!flight[list]?.includes(person.id)])),
});

// Those already in the book who were asked for a role they lack, and whom this flight uses in it. The
// roles they had come along, so that a flag stored now does not take one away.
function promoted(book, flight, pending) {
  const roles = effectiveRoles(book.people, book.flights);
  return book.people.flatMap(person => {
    const asked = pending.find(p => p.id === person.id);
    const gained = Object.entries(ROLES).filter(([list, role]) => (
      asked?.[role] === true && !roles.get(person.id)[role] && flight[list]?.includes(person.id)));
    if (!gained.length) return [];
    const had = Object.entries(roles.get(person.id)).filter(([, on]) => on);
    return [{ ...person, ...Object.fromEntries([...had, ...gained.map(([, role]) => [role, true])]) }];
  });
}

// The edit for ctx.commit that adds one aircraft, or null if the book already has that tail number.
export function addAircraft(book, record, now = new Date()) {
  if (book.aircraft.some(a => a.id === record.id || a.tail?.toUpperCase() === record.tail)) return null;
  return { ...book, aircraft: [...book.aircraft, stamp(book, record, undefined, now)] };
}

// The edit for ctx.commit that adds one airport, or null if the book already has it. Refused if another airport has
// got one of its other codes since it was typed.
export function addAirport(book, record, now = new Date()) {
  if (book.airports.some(a => a.id === record.id) || findAirport(book.airports, record.code)) return null;
  const taken = codesTaken(book.airports, record, record.aliases ?? []);
  if (taken) {
    throw new Error(`${taken} Not saved for ${record.code}: ${typedIn(record).map(one => typedText(...one)).join('; ')}.`);
  }
  return withCodeMarks(book, { ...book, airports: [...book.airports, stamp(book, record, undefined, now)] }, now);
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
    throw new Error('This entry was already saved in another tab. Press Save flight again to add it as a separate flight.');
  }
  const flight = candidate(old, { patch, unset }, id);
  const records = missing(book, flight, added);
  for (const record of records.airports) {
    const taken = codesTaken([...book.airports, ...records.airports], record, record.aliases ?? []);
    if (taken) throw new Error(`${taken} Press Edit ${record.code} on the form, take it out of Other codes, and save again.`);
  }
  records.people = records.people.map(person => withRoles(person, flight));
  const upgraded = promoted(book, flight, added.people);
  const touched = !old || Object.keys(patch).length > 0 || unset.length > 0;
  if (!touched && !upgraded.length && !Object.values(records).some(list => list.length)) return null;

  const next = { ...book };
  for (const [list, found] of Object.entries(records)) {
    next[list] = [...book[list], ...found.map(record => stamp(book, record, undefined, now))];
  }
  if (upgraded.length) {
    next.people = next.people.map(person => {
      const found = upgraded.find(p => p.id === person.id);
      return found ? stamp(book, found, person.updated, now) : person;
    });
  }
  if (touched) {
    const saved = stamp(book, flight, old?.updated, now);
    next.flights = old ? book.flights.map(f => (f.id === id ? saved : f)) : [...book.flights, saved];
  }
  return withCodeMarks(book, next, now);
}
