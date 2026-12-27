// What a merge keeps of the copy of a record that loses: a flight's links to a service's entries, with their
// original values, and an airport's other codes. Everything else is the newer copy's. Pure functions.
//
// That something was taken out on purpose is recorded in the logbook's `deleted` list, beside the marks of
// notmine.js: {id: 'code:<airport ID>:<code>' or 'link:<service>:<flight ID>:<print>', updated, removed}. The newer
// record wins, so one put back must have a record too, with removed: false. Every version of the app, also one that
// does not know these, keeps that list through a save and a merge. Never clear them out.
// What has no record, as from an earlier build, is kept.
//
// {id: 'renamed:<airport ID>:<code>', updated, removed} says that the code is one the airport was renamed from: see
// rename.js. Such a code is written to another service's file as the airport's code of now.
// {id: 'carried:<airport ID>:<code>', updated, removed, from} says that a merge gave it the code: see carry.js.

import { IMPORT_SOURCES } from './fields.js';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Same value, whatever the key order. A missing key differs from any value.
export function same(a, b) {
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  const keys = Object.keys(a);
  return Array.isArray(a) === Array.isArray(b) && keys.length === Object.keys(b).length
    && keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
}

// 53 bits (cyrb53), of the cells whatever their order. It cannot be read back: the row may be another pilot's, or
// one that the pilot had taken out of the logbook.
export function printOf(row) {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (const char of JSON.stringify(Object.entries(row).sort(([x], [y]) => (x < y ? -1 : 1)))) {
    a = Math.imul(a ^ char.codePointAt(0), 2654435761);
    b = Math.imul(b ^ char.codePointAt(0), 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16);
}

export const codeId = (airportId, code) => `code:${airportId}:${typeof code === 'string' ? code : JSON.stringify(code)}`;

export const renamedId = (airportId, code) => `renamed:${airportId}:${typeof code === 'string' ? code : JSON.stringify(code)}`;

// A code that a merge gave to the airport, from one that was renamed to it: see carry.js.
export const carriedId = (airportId, code) => `carried:${airportId}:${typeof code === 'string' ? code : JSON.stringify(code)}`;

// What the marks say of another code of an airport, as {out, updated, mark}, or null if nothing. What the pilot did to it
// there counts before what a merge did, but for a code carried later than the pilot took it out.
export function codeState(marks, airportId, code) {
  const [own, carried] = [marks.get(codeId(airportId, code)), marks.get(carriedId(airportId, code))];
  const later = own && carried && Date.parse(carried.updated) > Date.parse(own.updated);
  const said = !own || (own.removed === true && carried?.removed === false && later) ? carried : own;
  return said ? { out: said.removed === true, updated: said.updated, mark: said.id } : null;
}

const linksOf = (service, flightId) => `link:${service}:${flightId}`;
// By the cells and the key: a changed entry linked again keeps its key, and two rows of a file may be alike in every
// cell. Without the ending that a key may have got, as in links.js, in one copy only.
export const linkId = (service, flightId, { key, row }) => `${linksOf(service, flightId)}:${
  printOf({ key: String(key).replace(/~\d+$/, ''), ...(isObject(row) && { row: printOf(row) }) })}`;

// What a flight holds of a service, oldest first, as {key, row, linked}: `linked` is false only for an entry with
// nothing before it, which came with the flight.
export function entriesHeld({ imported }, service) {
  const { rowKey, beforeKey } = IMPORT_SOURCES[service];
  const before = Array.isArray(imported?.[beforeKey]) ? imported[beforeKey] : [];
  return [...before, { key: imported?.[service], row: imported?.[rowKey] }]
    .map((one, i) => ({ key: one?.key, row: one?.row, linked: i > 0 })).filter(one => one.key || one.row);
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isRemoved = (marks, id) => marks.get(id)?.removed === true;

// The items of both, by ID. `own` and `theirs` are lists of [id, item] in order; `tied` says that neither copy is the
// newer. `sort` gives an order that is the same whichever way copies are merged. It is always used where the items are
// `recorded`; else, as with those of an earlier build, a list that has all of the other's stands as it is. Of two
// orders of the same items from one moment it is always the same one, or two devices could swap them for ever.
function union(own, theirs, { tied, recorded, sort }) {
  const [mine, other] = [new Map(own), new Map(theirs)];
  const order = list => list.map(([id]) => id).join('\n');
  const all = [...new Map([...theirs, ...own])];
  if (!recorded(all.map(([id]) => id))) {
    if (theirs.every(([id]) => mine.has(id))) {
      return tied && mine.size === other.size && order(theirs) < order(own) ? theirs : own;
    }
    if (own.every(([id]) => other.has(id))) return theirs;
  }
  return all.sort(sort);
}

function joinCodes(winner, loser, marks, tied) {
  const listed = ({ aliases } = {}) => (Array.isArray(aliases) ? aliases : [])
    .filter(code => !codeState(marks, winner.id, code)?.out).map(code => [JSON.stringify(code), code]);
  const codes = union(listed(winner), listed(loser), {
    tied, recorded: ids => ids.some(id => codeState(marks, winner.id, JSON.parse(id))), sort: ([a], [b]) => compare(a, b),
  }).map(([, code]) => code);
  return same(codes, winner.aliases ?? []) ? winner : { ...winner, aliases: codes };
}

// The parts of `imported` that hold one service's entries.
function joinEntries(winner, loser, service, marks, tied) {
  const { rowKey, beforeKey } = IMPORT_SOURCES[service];
  const held = flight => (flight ? entriesHeld(flight, service) : [])
    .map(one => [linkId(service, winner.id, one), one]).filter(([id]) => !isRemoved(marks, id));
  const [own, theirs] = [held(winner), held(loser)];
  const [mine, other] = [new Map(own), new Map(theirs)];
  // One entry in both: a key may have got an ending in one of them, and only one may know it as a link.
  const joined = id => {
    const [a, b] = [mine.get(id) ?? other.get(id), other.get(id) ?? mine.get(id)];
    const { key, row } = tied && compare(String(a.key), String(b.key)) < 0 ? b : a;
    return { key, row, linked: a.linked || b.linked };
  };
  const time = id => (marks.has(id) ? Date.parse(marks.get(id).updated) : 0);
  // What came with the flight, then the links by their time. Those of an earlier build have none, and go first.
  const items = union(own, theirs, {
    tied,
    recorded: ids => ids.every(id => marks.has(id) || !joined(id).linked),
    sort: ([x], [y]) => joined(x).linked - joined(y).linked || time(x) - time(y) || compare(x, y),
  }).map(([id]) => joined(id));
  if (!items.length) return {};
  const cells = ({ key, row }, [keyName, rowName]) => ({ ...(key !== undefined && { [keyName]: key }), ...(row !== undefined && { [rowName]: row }) });
  const before = [...(items[0].linked ? [{}] : []), ...items.slice(0, -1).map(one => cells(one, ['key', 'row']))];
  return { ...cells(items.at(-1), [service, rowKey]), ...(before.length && { [beforeKey]: before }) };
}

function joinLinks(winner, loser, marks, tied, { recorded, removed }) {
  const has = isObject(winner.imported) ? winner.imported : {};
  const theirs = isObject(loser?.imported) ? loser.imported : {};
  let next = has;
  for (const [service, { rowKey, beforeKey }] of Object.entries(IMPORT_SOURCES)) {
    const keys = [service, rowKey, beforeKey];
    const parts = from => Object.fromEntries(keys.filter(key => Object.hasOwn(from, key)).map(key => [key, from[key]]));
    const own = parts(has);
    // Prints take time, and nearly every flight is alike in both copies. One entry needs no order, only a look
    // for a record that it was taken out.
    const count = entriesHeld(winner, service).length;
    if ((!loser || same(own, parts(theirs))) && (count < 2 || !recorded.has(linksOf(service, winner.id)))
      && !removed.has(linksOf(service, winner.id))) continue;
    if (!count && !(loser && entriesHeld(loser, service).length)) continue;
    const joined = joinEntries(winner, loser, service, marks, tied);
    if (same(joined, own)) continue;
    const { [service]: key, [rowKey]: row, [beforeKey]: before, ...others } = next;
    next = { ...others, ...joined };
  }
  if (next === has) return winner;
  const { imported, ...rest } = winner;
  return { ...rest, ...(Object.keys(next).length && { imported: next }) };
}

// What a removal takes out of a record that was changed after it, as {id, mark, code} or {id, mark, service, key, row}.
// The change may be of something else, or may have put it back in a build that keeps no record of that. Only the
// pilot can tell, so it is reported.
function strippedFrom(list, record, marks, { removed }) {
  const isLate = mark => isRemoved(marks, mark) && Date.parse(record.updated) > Date.parse(marks.get(mark).updated);
  if (list === 'airports') {
    return (Array.isArray(record.aliases) ? record.aliases : [])
      .map(code => ({ id: record.id, mark: codeState(marks, record.id, code), code })).filter(({ mark }) => mark?.out && isLate(mark.mark))
      .map(({ id, mark: { mark }, code }) => ({ id, mark, code }));
  }
  if (list !== 'flights') return [];
  return Object.keys(IMPORT_SOURCES).filter(service => removed.has(linksOf(service, record.id)))
    .flatMap(service => entriesHeld(record, service)
      .map(({ key, row }) => ({ id: record.id, mark: linkId(service, record.id, { key, row }), service, key, row })))
    .filter(({ mark }) => isLate(mark));
}

// The function that joins two copies of a record, or takes one alone: `winner`, itself if nothing of it changes, with
// what is kept of `loser`. `marks` are the records of `deleted` by ID. Its `stripped` is strippedFrom of one record.
export function joiner(marks) {
  const links = [...marks.values()].filter(({ id }) => id.startsWith('link:'));
  const flightsOf = list => new Set(list.map(({ id }) => id.slice(0, id.lastIndexOf(':'))));
  const known = { recorded: flightsOf(links), removed: flightsOf(links.filter(mark => mark.removed === true)) };
  const join = (list, winner, loser, tied = false) => {
    if (list === 'airports') return joinCodes(winner, loser, marks, tied);
    return list === 'flights' ? joinLinks(winner, loser, marks, tied, known) : winner;
  };
  join.stripped = (list, record) => strippedFrom(list, record, marks, known);
  return join;
}
