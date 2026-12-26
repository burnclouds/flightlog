// Merging two copies of one logbook. Pure functions: inputs are never changed.
// Records are taken whole, never combined field by field.

import { IMPORT_SOURCES } from './fields.js';
import { LISTS, findAirport, isFlight, kForm } from './model.js';

const RECORD_LISTS = LISTS.filter(list => list !== 'deleted');

// Allows for floating-point error: 2.2 - 2 is a little more than 0.2.
const DUPLICATE_HOURS = 0.2 + 1e-9;

// Every kind of time an entry can hold, but for the planned.
const TIMES = ['total', 'night', 'pic', 'sic', 'safety', 'actInst', 'simInst', 'dual', 'cfi', 'picus', 'ifr',
  'examiner', 'nvg', 'simTime', 'groundReceived', 'groundGiven'];

const isNewer = (a, b) => Date.parse(a.updated) > Date.parse(b.updated);

const isBlank = book => LISTS.every(list => book[list].length === 0) && Date.parse(book.pilot.updated) === 0;

// Same value, whatever the key order. A missing key differs from any value.
export function same(a, b) {
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  const keys = Object.keys(a);
  return Array.isArray(a) === Array.isArray(b) && keys.length === Object.keys(b).length
    && keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
}

// Changed at the same moment but not alike, so neither is known to be the right one.
const conflicting = (a, b) => Date.parse(a.updated) === Date.parse(b.updated)
  && !same({ ...a, updated: '' }, { ...b, updated: '' });

// The change time for an edit: now, but always after the old time, even on a slow clock.
export function nextUpdated(oldUpdated, now = new Date()) {
  const after = oldUpdated ? Date.parse(oldUpdated) + 1 : 0;
  return new Date(Math.max(new Date(now).getTime(), after)).toISOString();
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

export function merge(base, incoming) {
  const adopt = isBlank(base);
  if (base.bookId !== incoming.bookId && !adopt) {
    throw new Error('This file is a different logbook, so it was not merged.');
  }
  checkUniqueIds(base);
  checkUniqueIds(incoming);

  const deletions = newest(base.deleted, incoming.deleted);
  const revived = new Set();
  const replaced = [];
  const conflicts = [];
  let added = 0;
  let removed = 0;

  const book = { ...incoming, ...base, bookId: adopt ? incoming.bookId : base.bookId };
  if (isNewer(incoming.pilot, base.pilot)) {
    book.pilot = incoming.pilot;
    replaced.push({ id: 'pilot' });
  } else if (conflicting(base.pilot, incoming.pilot)) {
    conflicts.push({ id: 'pilot' });
  }

  for (const list of RECORD_LISTS) {
    const before = new Map(base[list].map(record => [record.id, record]));
    const theirs = new Map(incoming[list].map(record => [record.id, record]));
    book[list] = [];
    for (const record of newest(base[list], incoming[list]).values()) {
      const deletion = deletions.get(record.id);
      const old = before.get(record.id);
      if (deletion && !isNewer(record, deletion)) {
        if (old) removed += 1;
        continue;
      }
      if (deletion) revived.add(record.id);
      if (!old) added += 1;
      else if (old !== record) replaced.push({ id: record.id });
      else if (theirs.has(record.id) && conflicting(old, theirs.get(record.id))) conflicts.push({ id: record.id });
      book[list].push(record);
    }
  }
  book.deleted = [...deletions.values()].filter(deletion => !revived.has(deletion.id));

  // The options are the base logbook's, unless it is blank and the other is not.
  const owner = adopt && !isBlank(incoming) ? incoming : base;
  return { book: structuredClone(withOptions(book, owner)), added, replaced, removed, conflicts };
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
  findAirport(airports, code)?.code ?? (code?.length === 4 ? kForm(code) ?? code : code));

// Whether two flights were brought in from one entry of a service. Whatever was edited since, they are one flight
// twice.
function sameEntry({ imported: a }, { imported: b }) {
  if (!a || !b) return false;
  return Object.entries(IMPORT_SOURCES).some(([id, { rowKey }]) => {
    if (a[id] && a[id] === b[id]) return true;
    const [row, other] = [a[rowKey], b[rowKey]];
    return !!row?.Date && row.Date === other?.Date && same(row, other);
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
  const sameAirport = (a, b) => airportName(a, airports) === airportName(b, airports);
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
