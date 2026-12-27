// What importing from any service has in common: the values that differ, airports, and adding entries to a
// book and finding them there again. What is true of one service alone is in its own module.
// No DOM or storage.

import { findListed, listedFor } from './airports.js';
import { addAirport, code } from './flightform.js';
import { findAirport, isFlight, problemList } from './model.js';
import { earlierFlights, unusedKey, withLink } from './links.js';
import { entriesHeld, linkId } from './keep.js';
import { originalsOf } from './merge.js';
import { currentCodes } from './rename.js';

export const EDITABLE_HOURS = { total: 'Total time', night: 'Night', pic: 'PIC', dual: 'Instruction received', cfi: 'Instruction given' };

export const blank = value => value.trim() === '';
export const written = value => (value === undefined || value === null ? '' : String(value));
export const isNumber = text => !blank(text) && Number.isFinite(Number(text));

// A number as text, with every digit it has and no exponent.
export function plain(value) {
  const [, sign, digits, power] = /^(-?)([\d.]+)(?:e([+-]\d+))?$/.exec(String(value));
  if (!power) return String(value);
  const [whole, part = ''] = digits.split('.');
  const point = whole.length + Number(power);
  const all = whole + part;
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${all}`;
  return `${sign}${all.slice(0, point).padEnd(point, '0')}${all.length > point ? `.${all.slice(point)}` : ''}`;
}
// a + b without the noise of the arithmetic, and one of them as it is when the other is zero.
export function sum(a, b) {
  if (!a || !b) return a + b;
  const decimals = Math.max(...[a, b].map(n => (Number.isFinite(n) ? plain(n).split('.')[1]?.length ?? 0 : 0)));
  return Number((a + b).toFixed(Math.min(decimals, 12)));
}
export const gap = (from, to) => Number((to - from).toPrecision(12));

// One value that is not as it was, for the pilot to accept: `from` and `to` are text, '' for nothing, and
// `delta` is a number where both are. The id is the same for as long as the values are. One that only
// writes the same thing another way has `format: true`, and needs no accepting. On export, `theirs: true`
// says that `from` is the service's own value and not the logbook's, and `whose` names the two sides where they
// are neither. `type` is the aircraft type a change belongs to.
export const change = (owner, column, from, to, why, delta = null) => (
  { id: JSON.stringify([owner, column, from, to]), column, from, to, delta, why });

export function isDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(text);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === text;
}

export function aircraftFor(tail, aircraft) {
  const wanted = tail.toUpperCase();
  return (wanted && aircraft.find(a => a.tail?.trim().toUpperCase() === wanted)?.id) || '';
}

// `place` gives the logbook's code for an airport as written. `airports` are the listed ones it needed that
// the book lacks, and `unknown` the codes that could not be placed.
export function placer(book, list) {
  const airports = [];
  const unknown = [];
  const place = text => {
    const wanted = code(text);
    const known = findAirport([...book.airports, ...airports], wanted);
    if (known || !wanted) return known?.code ?? '';
    const listed = findListed(list, wanted);
    // An ID the book uses for another code cannot be added.
    const record = listed && listedFor([...book.airports, ...airports], listed);
    if (record && !book.airports.some(a => a.id === record.id)) {
      airports.push(record);
      return record.code;
    }
    if (!unknown.includes(wanted)) unknown.push(wanted);
    return wanted;
  };
  return { place, airports, unknown };
}

// The flight with a service's solo figure as its typed solo: only where it gives instruction, received none, and
// the figure is more than zero. It is kept even if it is over what can be counted.
export const withSolo = (flight, figure) => (
  flight.cfi > 0 && !(flight.dual > 0) && Number.isFinite(figure) && figure > 0 ? { ...flight, solo: figure } : flight);

// `edits` without what is not there, and only what a flight takes as it stands.
export const typedIn = edits => Object.fromEntries(['aircraftId', ...Object.keys(EDITABLE_HOURS)]
  .filter(key => edits?.[key] !== undefined).map(key => [key, edits[key]]));

// Night full stops as far as a flight says: blank means that all its night landings were.
export const nightStops = flight => flight.nightFullStop ?? flight.nightLdg;

// An entry's fields as a flight takes them: full stops equal to the night landings are left blank.
export function withoutAllStops(fields) {
  if (fields.nightFullStop === fields.nightLdg) delete fields.nightFullStop;
  return fields;
}

// A time of day to compare, or null where that is not certain. One with no zone is taken as UTC.
function clockOf(value) {
  const found = /^(?:(\d{4}-\d{2}-\d{2})[T ])?([01]?\d|2[0-3]):?([0-5]\d)(?::([0-5]\d(?:\.\d+)?))?Z?$/.exec(value.trim());
  if (!found || (found[1] && !isDate(found[1]))) return null;
  return { date: found[1], clock: `${found[2].padStart(2, '0')}:${found[3]}:${Number(found[4] ?? 0)}` };
}
function sameClock(a, b) {
  const [one, other] = [clockOf(a), clockOf(b)];
  return !!one && !!other && one.clock === other.clock && (!one.date || !other.date || one.date === other.date);
}

// Gathers the cells of a row that a flight does not have as they are: `found` has {column, to, delta, format, kind}.
export function comparer(row, book) {
  const found = [];
  const { place } = placer(book, []);
  const text = (column, own, { isSame = (a, b) => a === b, isFormat = () => false } = {}) => {
    if (!isSame(row[column], own)) found.push({ column, to: own, delta: null, format: isFormat(row[column], own) });
  };
  const sameAirport = (a, b) => written(a).trim() === written(b).trim() || place(written(a)) === place(written(b));
  return {
    found, text, sameAirport,
    // `isSame` is for figures that were converted. `cell` is the flight's figure as the service would write it.
    figure(column, theirs, own, { kind, isSame = (a, b) => a === b, cell = plain } = {}) {
      if (isSame(theirs, own)) return;
      const known = Number.isFinite(own);
      const to = known ? cell(own) : written(own);
      found.push({ column, to, delta: known ? gap(Number(row[column]), Number(to)) : null, kind });
    },
    tail: (column, own) => text(column, own, { isFormat: (a, b) => a.trim().toUpperCase() === b.trim().toUpperCase() }),
    airport: (column, own) => text(column, own, { isFormat: sameAirport }),
    clock: (column, own) => text(column, own, { isFormat: sameClock }),
    flag: (column, own) => text(column, typeof own === 'boolean' ? String(own).toUpperCase() : written(own),
      { isSame: (a, b) => a.trim().toUpperCase() === b }),
    // An unknown column, which a flight keeps under its own name.
    custom: (column, flight) => text(column, flight.custom && Object.hasOwn(flight.custom, column) ? written(flight.custom[column]) : ''),
    // One item of a cell, out of `list`, where each stands for one only. `own` is what the flight has in all.
    listed(column, item, list, isSame, own) {
      const at = item ? list.findIndex(other => isSame(item, other)) : -1;
      if (at >= 0) list.splice(at, 1);
      else found.push({ column, to: own, delta: null });
    },
    sameApproach: (a, b) => sameAirport(a.airport, b.airport) && a.count === b.count
      && ['type', 'runway'].every(name => written(a[name]).trim() === written(b[name]).trim()),
  };
}

// The differences found between an entry and the flight it is to go with, as changes. The ID of the flight is in
// that of each, so that accepting one says nothing of the entry as a flight of its own.
export const attachedChanges = (name, entry, flight, found) => found.map(({ column, to, delta, format }) => ({
  ...change([entry.key, flight.id], column, entry.row[column], to, format ? 'The same, written another way.'
    : `Your flight stays as it is. ${name}’s value is only kept with it as the original.`, delta),
  ...(format && { format }),
}));

// The part of a service that puts entries into a book and finds them there again. `rules` has:
// - id, name, rowKey: as in SERVICES.
// - toFlight, and attachChanges(entry, flight, book): where a flight differs from an entry that is to go with it.
// - sameRow, tiedRows: as in SERVICES. rowBase(row): what a row is known by before others like it are
//   taken into account, and keyBase(key) the same from a key, for a flight whose row was not kept.
// - withAirports(row, write): the row with `write` applied to every airport in it.
// - keyIsCertain: whether a key alone says which entry a flight came from. If not, only the whole row does.
// - header: the columns in order. flagColumns, numberColumns: sets of those that can be written several ways.
// - known: the columns that say which flight a row is of, for the pilot to read.
// - text: clash, for a row whose key another flight has, and unsure, for a later value that may be another's.
export function makeImporter(rules) {
  const { id: service, name, rowKey, toFlight, attachChanges, sameRow, tiedRows, rowBase, keyBase, keyIsCertain, withAirports } = rules;

  // Whether a flight has the row, also as an original it had before a link.
  const holds = (flight, row) => originalsOf(flight, service).some(one => sameRow(one.row, row));

  // The flights that have the entry as it was before it changed, by its key or by what rows are told apart by. `entries`
  // are those of the file: an original that is there as another entry is not this one.
  function holders(entry, book, entries = []) {
    const others = entries.filter(other => other !== entry && other.key !== entry.key);
    return book.flights.filter(flight => !holds(flight, entry.row) && originalsOf(flight, service).some(({ key, row }) => (
      (key === entry.key || tiedRows(row, entry.row)) && !others.some(other => sameRow(other.row, row)))));
  }

  // What the book has of an entry: `held`, all of it; `second`, a flight with its key and another row, so that this
  // is either the same entry, changed since, or a second flight; or `free`. `copies` is how many rows of the file
  // are the same as this one in every cell. The book may have that many flights of them, and no more.
  function standing({ key, row }, book, copies = 1) {
    const alike = book.flights.filter(f => holds(f, row));
    if (alike.length >= copies) return 'held';
    const originals = f => originalsOf(f, service).filter(one => one.key === key);
    const keyed = book.flights.filter(f => originals(f).length);
    if (!keyed.length || keyed.some(f => alike.includes(f))) return 'free';
    return !keyIsCertain || keyed.every(f => originals(f).some(one => tiedRows(one.row, row))) ? 'second' : 'held';
  }

  const HELD = 'This entry is already in your logbook.';

  function problemsWith(flight, book) {
    // First, because nothing can be compared with these.
    const bad = Object.entries(EDITABLE_HOURS).filter(([key]) => !(Number.isFinite(flight[key]) && flight[key] >= 0));
    if (bad.length) return bad.map(([, label]) => `${label} is not a number of hours.`);
    const problems = problemList(flight).map(p => p.message);
    if (flight.aircraftId && !book.aircraft.some(a => a.id === flight.aircraftId)) {
      problems.push('Aircraft is not in your logbook.');
    }
    return problems;
  }

  // The cells that two rows do not have alike, as {column, from, to, delta}. Another way to write one is not listed.
  function unlikeCells(old, row) {
    const { header, numberColumns, flagColumns } = rules;
    const columns = [...header, ...Object.keys({ ...old, ...row }).filter(c => !header.includes(c))];
    return columns.flatMap(column => {
      const [from, to] = [written(old[column]), written(row[column])];
      const numbers = numberColumns.has(column) && isNumber(from) && isNumber(to);
      if (from === to || (numbers && Number(from) === Number(to))
        || (flagColumns.has(column) && from.trim().toLowerCase() === to.trim().toLowerCase())) return [];
      return [{ column, from, to, delta: numbers ? gap(Number(from), Number(to)) : null }];
    });
  }

  // What the pilot accepts before an entry takes the place of the one that the flight has: the two as a whole, and
  // every cell that differs.
  function earlierChanges(entry, flight) {
    const { [rowKey]: old } = flight.imported;
    const owner = [entry.key, flight.id, 'earlier'];
    const facts = row => (row ? rules.known.map(column => written(row[column]).trim() || '?').join(', ') : 'values that were not kept');
    const kept = 'The earlier one is kept with the flight too.';
    return [
      change(owner, `${name}’s original`, facts(old), facts(entry.row), `This flight already has an entry from ${name}. ${kept}`),
      ...unlikeCells(old ?? {}, entry.row).map(({ column, from, to, delta }) => (
        change(owner, column, from, to, `Two originals from ${name} differ. ${kept}`, old ? delta : null))),
    ].map(c => ({ ...c, whose: ['Earlier original', 'this entry'] }));
  }

  // The entry's key and row put on a flight that is already there. Nothing else of the flight changes. `before` is the
  // book from before this import, which the page shows the differences by.
  function attach(book, entry, copies, entries, flightId, before, now) {
    const flight = book.flights.find(f => f.id === flightId && isFlight(f));
    const has = !!(flight?.imported?.[service] || flight?.imported?.[rowKey]);
    // One flight twice in the logbook may have the entry twice, and then either of the two can be put right.
    const having = holders(entry, book, entries);
    const [other] = having.some(f => f.id === flightId) ? [] : having;
    // Two entries saved together would leave it unseen that the one takes the place of the other.
    const problem = !flight ? 'The flight it goes with is not in your logbook.'
      : has && !before.flights.includes(flight) ? `The flight it goes with already has another ${name} entry.`
        : book.flights.filter(f => holds(f, entry.row)).length >= copies ? HELD
          : other ? `Your flight of ${other.date}, ${other.from || '?'} to ${other.to || '?'}, already has this entry, as it was before it `
            + 'changed. Match it to that flight.' : '';
    if (problem) return { next: book, changes: [], problems: [problem] };
    // An entry changed since it was brought in keeps its key, by which it is found again.
    const key = originalsOf(flight, service).some(one => one.key === entry.key) ? entry.key : unusedKey(entry.key, book, service, flight.id);
    const id = linkId(service, flight.id, { key, row: entry.row });
    // The same twice would be one to a merge.
    if (entriesHeld(flight, service).some(one => linkId(service, flight.id, one) === id)) return { next: book, changes: [], problems: [HELD] };
    return {
      next: withLink(book, flight, service, key, entry.row, now),
      changes: [...(has ? earlierChanges(entry, flight) : []), ...attachChanges(entry, flight, before)], problems: [],
    };
  }

  // The book with a flight for each chosen {entry, edits}, or, if anything is wrong with any of them,
  // the book as it was and what is wrong. One with `attachTo`, a flight's ID, adds no flight: that flight
  // gets the entry's key and row, and keeps those it had. `copies` is how many rows of the file are the same as the entry's, `entries` are all of the file, and `second` says
  // that it is another flight than the one that has its key. `changes` is that of toFlight, or attachChanges, for all of them together.
  function addEntries(book, chosen, list, now = new Date()) {
    const updated = new Date(now).toISOString();
    const problems = [];
    const changes = [];
    let next = book;
    for (const { entry, edits, attachTo, copies = 1, entries = [], second = false } of chosen) {
      // Those chosen together are rows of the file too.
      const inFile = Math.max(copies, new Set(chosen.map(c => c.entry).filter(e => sameRow(e.row, entry.row)).map(e => e.key)).size);
      const say = message => problems.push(
        `${entry.date} ${edits?.from || entry.from || '?'} to ${edits?.to || entry.to || '?'}: ${message}`);
      if (attachTo !== undefined) {
        const done = attach(next, entry, inFile, [...entries, ...chosen.map(c => c.entry)], attachTo, book, now);
        changes.push(...done.changes);
        done.problems.forEach(say);
        next = done.next;
        continue;
      }
      const { flight, airports, changes: found } = toFlight(entry, next, list, edits);
      changes.push(...found);
      problemsWith(flight, next).forEach(say);
      const known = standing(entry, next, inFile);
      if (known === 'held') say(HELD);
      else if (known === 'second' && !second) say(rules.text.clash);
      flight.imported[service] = unusedKey(entry.key, next, service);
      for (const airport of airports) next = addAirport(next, airport, now) ?? next;
      next = { ...next, flights: [...next.flights, { ...flight, updated }] };
    }
    return { book: problems.length ? book : next, problems, changes };
  }

  // What each imported flight has to do with the entries of a file, as a map by flight to {how, entries}:
  // With `book`, an entry is compared under the present codes of airports that were renamed too: the upload file has those.
  // - `same`: its entry, by the whole row, or else, where a key is certain, by the stored key if no other entry
  //   ties. Only this is certain. The row goes first, because the keys of rows that tie depend on their order
  //   in the file.
  // - `alike`: the one entry that has its key or ties with it, probably since changed.
  // - `maybe`: those left that are known by the same. Any of them may be its entry, or another flight.
  // A flight with none of these is not in the map. Copies of a flight get the same entry.
  function relate(flights, entries, book) {
    const related = new Map();
    const taken = new Map(); // entry to the key of the flight that has it
    const take = (flight, how, entry) => {
      related.set(flight, { how, entries: [entry] });
      taken.set(entry, flight.imported[service]);
    };
    for (const flight of flights) {
      const { [service]: key, [rowKey]: row } = flight.imported;
      const alike = entries.filter(e => sameRow(e.row, row));
      const entry = alike.find(e => e.key === key) ?? alike[0];
      if (entry) take(flight, 'same', entry);
    }
    const free = (flight, entry) => !taken.has(entry) || taken.get(entry) === flight.imported[service];
    const left = () => flights.filter(f => !related.has(f));
    const write = book && currentCodes(book);
    const current = row => (row ? withAirports(row, write) : row);
    const rewritten = write && left().length ? new Map(entries.map(e => [e, current(e.row)])) : null;
    for (const flight of rewritten ? left() : []) {
      const row = current(flight.imported[rowKey]);
      const entry = entries.find(e => free(flight, e) && sameRow(rewritten.get(e), row));
      if (entry) take(flight, 'same', entry);
    }
    const claimed = new Set(taken.keys());
    for (const flight of left()) {
      const entry = entries.find(e => e.key === flight.imported[service] && !claimed.has(e));
      // With another that ties, the key may have gone from the one to the other.
      const tie = entry && entries.some(e => e !== entry && !claimed.has(e) && tiedRows(e.row, entry.row));
      if (entry && !tie) take(flight, keyIsCertain ? 'same' : 'alike', entry);
    }
    for (const flight of left()) {
      const ties = entries.filter(e => free(flight, e) && tiedRows(e.row, flight.imported[rowKey]));
      if (ties.length === 1) take(flight, 'alike', ties[0]);
      else if (ties.length) related.set(flight, { how: 'maybe', entries: ties });
    }
    // Another cell may have changed with the rename, such as the cross-country time.
    for (const flight of rewritten ? left() : []) {
      const row = current(flight.imported[rowKey]);
      const ties = entries.filter(e => free(flight, e) && tiedRows(rewritten.get(e), row));
      if (ties.length === 1) take(flight, keyIsCertain ? 'same' : 'alike', ties[0]);
      else if (ties.length) related.set(flight, { how: 'maybe', entries: ties });
    }
    const bases = new Map(entries.map(e => [e, e.row ? rowBase(e.row) : e.key]));
    for (const flight of left()) {
      const { [service]: key, [rowKey]: row } = flight.imported;
      const base = row ? rowBase(row) : keyBase(String(key));
      const near = entries.filter(e => bases.get(e) === base && !taken.has(e));
      if (near.length) related.set(flight, { how: 'maybe', entries: near });
    }
    return related;
  }

  // Where the service's file now says something else than when an entry was imported, as {flightId} and a change.
  // `unsure` has the same for flights whose entry may be this one or not: it is only the one left that is known by
  // the same. `unchecked` are the flights that cannot be compared: imported before the original cells were
  // kept, or with several entries that may be theirs. An original from before a link is compared too, and is no reason
  // for either. A code that differs only by a rename of the airport is no change. Each change has the key of the entry in `entryKey`. `missing` are those whose entry is not in the file.
  function laterChanges(entries, book) {
    const changes = [];
    const unsure = [];
    const unchecked = [];
    const missing = [];
    const flights = book.flights.filter(f => f.imported?.[service]);
    const earlier = earlierFlights(flights, service);
    const related = relate([...flights, ...earlier], entries, book);
    const write = currentCodes(book);
    const current = row => (write ? withAirports(row, write) : row);
    for (const flight of [...flights, ...earlier]) {
      const { owner } = flight;
      const { id } = owner ?? flight;
      const { imported: { [rowKey]: old } } = flight;
      const { how, entries: found } = related.get(flight) ?? { entries: [] };
      if (!found.length) {
        if (!owner) missing.push(id);
        continue;
      }
      if (!old || found.length > 1) {
        if (!owner) unchecked.push(id);
        continue;
      }
      const [{ row, key: entryKey }] = found;
      const [list, why] = how === 'maybe' ? [unsure, rules.text.unsure]
        : [changes, `${name} has another value now than when this was imported.`];
      const renamedOnly = new Set(unlikeCells(old, row).map(c => c.column));
      for (const { column } of unlikeCells(current(old), current(row))) renamedOnly.delete(column);
      list.push(...unlikeCells(old, row).filter(c => !renamedOnly.has(c.column)).map(({ column, from, to, delta }) => (
        { flightId: id, entryKey, ...change(id, column, from, to, why, delta) })));
    }
    return { changes, unsure, unchecked, missing };
  }

  return { addEntries, holders, relate, laterChanges, standing };
}
