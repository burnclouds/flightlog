// Service entries that go with a flight already in the logbook. Pure functions, no DOM or storage.
//
// Such a link changes only `imported` of the flight, and its `updated`. `imported` gets the entry's key and row, as an
// import would have it, and under `beforeKey` a list with what was there before each link: {key?, row?}, or {} for
// nothing. So the list says that the flight is linked, keeps an earlier original, and lets a link be undone.
// Each link and each undo is recorded in the logbook's `deleted` list as well, so that a merge with another copy
// keeps the one and does not bring back the other: see keep.js.
// Never tell a linked flight by `source`: an edit in the app sets that, also on an imported one.

import { IMPORT_SOURCES } from './fields.js';
import { entriesHeld, linkId } from './keep.js';
import { nextUpdated, originalsOf, withMark } from './merge.js';

// What the flight held of the service before each link, oldest first.
export function heldBefore(flight, service) {
  const held = flight?.imported?.[IMPORT_SOURCES[service]?.beforeKey];
  return Array.isArray(held) ? held : [];
}

export const isLinked = (flight, service) => heldBefore(flight, service).length > 0;

// Whether the flight had nothing of the service before its first link. One that was imported from it, and since
// linked to its changed entry, is no such flight.
export const isAddedTo = (flight, service) => {
  const [first] = heldBefore(flight, service);
  return !!first && !first.key && !first.row;
};
// Whether the pilot logged the flight: whatever it has of any service was put beside it.
export const isPilots = (flight, service) => isAddedTo(flight, service)
  && Object.keys(IMPORT_SOURCES).every(id => !originalsOf(flight, id).length || isAddedTo(flight, id));

// What the flights had of the service before, each as a flight that has just that, with the real one in `owner`.
// A version of an entry that the flight has a later one of is left out.
export const earlierFlights = (flights, service) => flights.flatMap(owner => {
  const originals = originalsOf(owner, service);
  return originals.slice(1).filter(({ key }, i) => key && !originals.slice(0, i + 1).some(later => later.key === key))
    .map(({ key, row }) => ({ owner, imported: { [service]: key, [IMPORT_SOURCES[service].rowKey]: row } }));
});

// The key, or one made from it if another flight has that. No entry of a file ever has such a key, so a flight is
// not taken for another's by it.
export function unusedKey(key, book, service, flightId) {
  const used = new Set(book.flights.filter(f => f.id !== flightId).flatMap(f => originalsOf(f, service).map(one => one.key)));
  let next = key;
  for (let n = 2; used.has(next); n += 1) next = `${key}~${n}`;
  return next;
}

// The flight with the entry's key and row, and with what they take the place of kept.
export function linked(flight, service, key, row, now) {
  const { rowKey, beforeKey } = IMPORT_SOURCES[service];
  const { [service]: oldKey, [rowKey]: oldRow } = flight.imported ?? {};
  const before = { ...(oldKey !== undefined && { key: oldKey }), ...(oldRow !== undefined && { row: oldRow }) };
  return {
    ...flight,
    imported: { ...flight.imported, [service]: key, [rowKey]: { ...row }, [beforeKey]: [...heldBefore(flight, service), before] },
    updated: nextUpdated(flight.updated, now),
  };
}

// The book with that flight in place of `flight`, and the link recorded.
export function withLink(book, flight, service, key, row, now) {
  const next = linked(flight, service, key, row, now);
  return {
    ...book, flights: book.flights.map(f => (f === flight ? next : f)),
    deleted: withMark(book.deleted, linkId(service, flight.id, { key, row }), false, now, flight.updated),
  };
}

// The book with the last link of each of these flights undone. One that is not linked stays as it is.
export function unlink(book, flightIds, service, now = new Date()) {
  const ids = new Set(flightIds);
  const { rowKey, beforeKey } = IMPORT_SOURCES[service];
  if (!book.flights.some(f => ids.has(f.id) && isLinked(f, service))) return book;
  let { deleted } = book;
  const flights = book.flights.map(flight => {
    if (!ids.has(flight.id) || !isLinked(flight, service)) return flight;
    const before = heldBefore(flight, service);
    const { key, row } = before.at(-1) ?? {};
    const { [service]: gone, [rowKey]: goneRow, [beforeKey]: list, ...others } = flight.imported;
    const imported = {
      ...others, ...(key !== undefined && { [service]: unusedKey(key, book, service, flight.id) }), ...(row !== undefined && { [rowKey]: row }),
      ...(before.length > 1 && { [beforeKey]: before.slice(0, -1) }),
    };
    const { imported: old, ...rest } = flight;
    const next = { ...rest, ...(Object.keys(imported).length && { imported }), updated: nextUpdated(flight.updated, now) };
    const undone = linkId(service, flight.id, { key: gone, row: goneRow });
    // Should it hold the same entry twice, a merge must not take the other as well.
    const left = entriesHeld(next, service).some(one => linkId(service, flight.id, one) === undone);
    if (!left) deleted = withMark(deleted, undone, true, now, flight.updated);
    return next;
  });
  return { ...book, flights, deleted };
}

// The book as it would be with these flights unlinked and then these links made, as {book, changes, problems}, the last
// two by entry key. `links` are {entry, flightId, copies, entries}, with `entries` those of the file, and `service` is one of SERVICES.
export function planLinks(book, links, unlinks, service, now = new Date()) {
  let next = unlink(book, unlinks, service.id, now);
  const changes = new Map();
  const problems = new Map();
  for (const { entry, flightId, copies, entries } of links) {
    const done = service.addEntries(next, [{ entry, copies, entries, attachTo: flightId }], [], now);
    next = done.book;
    changes.set(entry.key, done.changes);
    problems.set(entry.key, done.problems);
  }
  return { book: next, changes, problems };
}
