// Merging two copies of one logbook. Pure functions: inputs are never changed.
// Records are taken whole, but for links to a service's entries and other codes of airports: see keep.js.

import { IMPORT_SOURCES } from './fields.js';
import { carryCodes, codesLost, keptOfRings } from './carry.js';
import { carriedId, codeId, joiner, renamedId, same } from './keep.js';
import { LISTS, findAirport, isBlank, isFlight, withoutK } from './model.js';

export { same };

const RECORD_LISTS = LISTS.filter(list => list !== 'deleted');

// Allows for floating-point error: 2.2 - 2 is a little more than 0.2.
const DUPLICATE_HOURS = 0.2 + 1e-9;

// Every kind of time an entry can hold, but for the planned.
const TIMES = ['total', 'night', 'pic', 'sic', 'safety', 'actInst', 'simInst', 'dual', 'cfi', 'solo', 'picus', 'ifr',
  'examiner', 'nvg', 'simTime', 'groundReceived', 'groundGiven'];

const isNewer = (a, b) => Date.parse(a.updated) > Date.parse(b.updated);

// Changed at the same moment but not alike, so neither is known to be the right one.
const conflicting = (a, b) => Date.parse(a.updated) === Date.parse(b.updated)
  && !same({ ...a, updated: '' }, { ...b, updated: '' });

// The change time for an edit: now, but always after the old time, even on a slow clock.
export function nextUpdated(oldUpdated, now = new Date()) {
  const after = oldUpdated ? Date.parse(oldUpdated) + 1 : 0;
  return new Date(Math.max(new Date(now).getTime(), after)).toISOString();
}

// Pilot values that no screen types any more, so that a copy without one never had it: it does not take the
// other copy's away. A blank is a value.
const UNTYPED_PILOT = ['instrumentConfirmedDate'];

export function withUntyped(pilot, other) {
  const missing = UNTYPED_PILOT.filter(key => !Object.hasOwn(pilot, key) && Object.hasOwn(other, key));
  return missing.length ? { ...pilot, ...Object.fromEntries(missing.map(key => [key, other[key]])) } : pilot;
}

// Records by ID, in base order then new ones. Incoming wins only if strictly newer.
function newest(base, incoming) {
  const byId = new Map();
  for (const record of [...base, ...incoming]) {
    const current = byId.get(record.id);
    if (!current || isNewer(record, current)) byId.set(record.id, record);
  }
  return byId;
}

// The same for the `deleted` list, whose records may say more than that something is gone. Of two that say
// different things at one moment the same one is taken from both sides: with `removed` or `hidden`, the one with false.
function newestMarks(base, incoming) {
  const byId = newest(base, incoming);
  for (const record of [...base, ...incoming]) {
    const current = byId.get(record.id);
    if (Date.parse(record.updated) === Date.parse(current.updated) && !same(record, current)
      && JSON.stringify(record) < JSON.stringify(current)) byId.set(record.id, record);
  }
  return byId;
}

// The `deleted` list with a record that a link or a code was taken out, or was put in. See keep.js. `after` is a time
// that it must be later than.
export function withMark(deleted, id, removed, now, after) {
  const old = deleted.find(d => d.id === id);
  const late = [old?.updated, after].filter(Boolean).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  return [...deleted.filter(d => d.id !== id), { id, updated: nextUpdated(late, now), removed }];
}

// `next`, an edit of `book`, with a record of each other code that the edit put in or took out. Without it the next
// merge would bring back a code taken out.
export function withCodeMarks(book, next, now = new Date()) {
  const had = new Map(book.airports.map(a => [a.id, a]));
  const listed = airport => (Array.isArray(airport?.aliases) ? airport.aliases : []);
  let { deleted } = next;
  for (const airport of next.airports) {
    const old = had.get(airport.id);
    if (old === airport) continue;
    const [before, after] = [listed(old), listed(airport)];
    for (const code of before.filter(one => !after.includes(one))) {
      const carried = deleted.find(d => d.id === carriedId(airport.id, code));
      deleted = withMark(deleted, codeId(airport.id, code), true, nextUpdated(carried?.updated, now), old?.updated);
      // Taking out a code that the airport was renamed from ends the rename.
      const renamed = renamedId(airport.id, code);
      if (deleted.some(d => d.id === renamed && d.removed === false)) deleted = withMark(deleted, renamed, true, now);
    }
    for (const code of after.filter(one => !before.includes(one))) deleted = withMark(deleted, codeId(airport.id, code), false, now, old?.updated);
  }
  return deleted === next.deleted ? next : { ...next, deleted };
}

// A repeated ID would silently lose one of the records.
function checkUniqueIds(book) {
  for (const list of RECORD_LISTS) {
    const seen = new Set();
    for (const { id } of book[list]) {
      if (seen.has(id)) throw new Error(`Cannot merge: two entries in "${list}" have the same ID, "${id}".`);
      seen.add(id);
    }
  }
}

// `book` with the options of `owner`, which may have none.
// They stand near the top of the file, where they are easy to find and edit.
export function withOptions({ app, schema, bookId, options: own, ...rest }, { options }) {
  return { app, schema, bookId, ...(options !== undefined && { options }), ...rest };
}

// `stripped` is what a removal took out of a record changed after it: see keep.js. `dropped` is what may be lost with
// the airports that are not in the result: {airport}, the record of each, and {code, was}, for a code of a flight that
// found the airport `was` in one of the two and finds none now.
export function merge(base, incoming) {
  const adopt = isBlank(base);
  if (base.bookId !== incoming.bookId && !adopt) {
    throw new Error('This file is a different logbook, so it was not merged.');
  }
  checkUniqueIds(base);
  checkUniqueIds(incoming);

  const deletions = newestMarks(base.deleted, incoming.deleted);
  const join = joiner(deletions);
  const revived = new Set();
  const replaced = [];
  const conflicts = [];
  const stripped = new Map();
  let added = 0;
  let removed = 0;

  const book = { ...incoming, ...base, bookId: adopt ? incoming.bookId : base.bookId };
  const mine = withUntyped(base.pilot, incoming.pilot);
  const theirs = withUntyped(incoming.pilot, base.pilot);
  const newer = isNewer(theirs, mine);
  book.pilot = newer ? theirs : mine;
  if (newer || book.pilot !== base.pilot) replaced.push({ id: 'pilot' });
  if (!newer && conflicting(mine, theirs)) conflicts.push({ id: 'pilot' });

  for (const list of RECORD_LISTS) {
    const before = new Map(base[list].map(record => [record.id, record]));
    const theirs = new Map(incoming[list].map(record => [record.id, record]));
    book[list] = [];
    for (const winner of newest(base[list], incoming[list]).values()) {
      const deletion = deletions.get(winner.id);
      const old = before.get(winner.id);
      if (deletion && !isNewer(winner, deletion)) {
        if (old) removed += 1;
        continue;
      }
      if (deletion) revived.add(winner.id);
      const other = old && (old === winner ? theirs.get(winner.id) : old);
      const tied = !!other && Date.parse(other.updated) === Date.parse(winner.updated);
      const record = join(list, winner, other, tied);
      const incomingOne = theirs.get(winner.id);
      const had = old ? join.stripped(list, old) : [];
      // With one change time, what only the other copy has was taken out of this one by an earlier merge, and told then.
      const has = incomingOne && !tied ? join.stripped(list, incomingOne) : [];
      for (const one of [...has, ...had]) stripped.set(one.mark, one);
      if (!old) added += 1;
      else if (old !== record) replaced.push({ id: record.id });
      // What is kept of both is no conflict.
      if (tied && conflicting(record, join(list, other, winner, true))) conflicts.push({ id: record.id });
      book[list].push(record);
    }
  }
  const isGone = a => !book.airports.some(one => one.id === a.id);
  for (const kept of keptOfRings(deletions, book.airports, [...base.airports, ...incoming.airports].filter(isGone))) {
    revived.add(kept.id);
    if (base.airports.some(a => a.id === kept.id)) removed -= 1;
    else added += 1;
    book.airports.push(kept);
  }
  const here = new Set(book.airports.map(a => a.id));
  const gone = [...base.airports, ...incoming.airports].filter(a => !here.has(a.id));
  const carried = carryCodes(deletions, book.airports, gone);
  for (const { id } of carried.airports.filter((a, i) => a !== book.airports[i])) {
    if (base.airports.some(a => a.id === id) && !replaced.some(one => one.id === id)) replaced.push({ id });
  }
  book.airports = carried.airports;
  for (const mark of carried.marks) deletions.set(mark.id, mark);
  book.deleted = [...deletions.values()].filter(deletion => !revived.has(deletion.id));
  const dropped = [...gone.map(airport => ({ airport })), ...codesLost(book, [base, incoming])];

  // The options are the base logbook's, unless it is blank and the other is not.
  const owner = adopt && !isBlank(incoming) ? incoming : base;
  return {
    book: structuredClone(withOptions(book, owner)), added, replaced, removed, conflicts, stripped: [...stripped.values()],
    dropped: structuredClone(dropped),
  };
}

// `now` is a Date or an ISO time.
export function remove(book, id, now) {
  const result = structuredClone(book);
  const record = RECORD_LISTS.flatMap(list => result[list]).find(r => r.id === id);
  if (!record) return result;

  // After the record, or a slow clock would let the next merge restore it.
  const time = nextUpdated(record.updated, now);
  for (const list of RECORD_LISTS) result[list] = result[list].filter(r => r.id !== id);
  result.deleted = [...result.deleted.filter(d => d.id !== id), { id, updated: time }];
  return result;
}

// One name for one airport, however it was typed: the book's code, or without the K.
const airportName = (code, airports) => (
  findAirport(airports, code)?.code ?? withoutK(airports, code));

// The entries of a service that a flight has or had before a link, as {key, row}, the present one first. See links.js.
export function originalsOf({ imported }, service) {
  const { rowKey, beforeKey } = IMPORT_SOURCES[service] ?? {};
  const before = Array.isArray(imported?.[beforeKey]) ? [...imported[beforeKey]].reverse() : [];
  return [{ key: imported?.[service], row: imported?.[rowKey] }, ...before].filter(one => one?.key || one?.row);
}

// Whether two flights were brought in from one entry of a service. Whatever was edited since, they are one flight
// twice.
function sameEntry(a, b) {
  if (!a.imported || !b.imported) return false;
  return Object.keys(IMPORT_SOURCES).some(id => {
    const others = originalsOf(b, id);
    return originalsOf(a, id).some(({ key, row }) => others.some(other => (key && key === other.key)
      || (!!row?.Date && row.Date === other.row?.Date && same(row, other.row))));
  });
}

// Whether the hours let two entries of one leg be the same. A correction is not a flight, and several of one day
// often differ only in their hours.
function sameHours(a, b) {
  if (isFlight(a) !== isFlight(b)) return false;
  if (isFlight(a)) return Math.abs(a.total - b.total) <= DUPLICATE_HOURS;
  return TIMES.every(key => Math.abs((a[key] ?? 0) - (b[key] ?? 0)) <= 1e-9);
}

export function possibleDuplicates(flights, airports = []) {
  // Each code is looked up once: every pair of flights is compared.
  const names = new Map(flights.flatMap(f => [f.from, f.to]).map(code => [code, null]));
  for (const code of names.keys()) names.set(code, airportName(code, airports));
  const sameAirport = (a, b) => names.get(a) === names.get(b);
  const sameLeg = (a, b) => a.date === b.date && a.aircraftId === b.aircraftId
    && sameAirport(a.from, b.from) && sameAirport(a.to, b.to);
  const pairs = [];
  flights.forEach((a, i) => {
    for (const b of flights.slice(i + 1)) {
      if (sameEntry(a, b) || (sameLeg(a, b) && sameHours(a, b))) pairs.push([a.id, b.id]);
    }
  });
  return pairs;
}
