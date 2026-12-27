// What a merge carries over from an airport that is not in its result because one of the copies renamed it: its codes
// go to the airport it is now, also one that was renamed since in the other copy. Pure functions.
//
// Which airport that is comes from the `renamed:` marks, see keep.js. `marks` are the records of `deleted` by ID.
// A code carried has a mark of its own, {id: 'carried:<airport ID>:<code>', updated, removed, from}: `from` is the ID of
// the airport it comes from, and `updated` the time it was put on that one. So it is told from a code that the pilot
// put on the airport, and goes again if a copy merged later had taken it out of an airport on the way.

import { carriedId, codeId, codeState, renamedId } from './keep.js';
import { findAirport } from './model.js';

const RENAMED = 'renamed:';
const HELD = ['code:', 'carried:'];
// Of a code that has no record of when it was put in, which any removal is later than.
const LONG_AGO = new Date(0).toISOString();

export const aliasesOf = airport => (Array.isArray(airport?.aliases) ? airport.aliases : []);
const text = value => (typeof value === 'string' ? value : JSON.stringify(value));
const lists = (airport, code) => aliasesOf(airport).some(one => text(one) === text(code));
const time = ({ updated }) => Date.parse(updated);
// The latest first, and always in one order, or two devices could settle on different airports.
const latest = key => (a, b) => time(b) - time(a) || (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);

// Whether this other code of the airport is one it was renamed from. A code taken out and put back since, also by a
// build that keeps no record of renames, is an ordinary one.
export function wasRenamed(marks, airportId, code) {
  const mark = marks.get(renamedId(airportId, code));
  if (mark?.removed !== false) return false;
  const listed = marks.get(codeId(airportId, code));
  return !listed || time(listed) <= time(mark);
}

// {airportId, code} of a mark, which has the code last.
function partsOf(id, prefix) {
  const at = id.lastIndexOf(':');
  return { airportId: id.slice(prefix.length, at), code: id.slice(at + 1) };
}

// The renames that the marks tell of. `gone` are records of airports that are not in the result.
function renamesIn(marks, gone) {
  const codes = new Map(gone.map(a => [a.id, a.code]));
  const codeOf = id => codes.get(id) ?? /^ap:(.+)$/.exec(id)?.[1];
  const byCode = new Map(); // old code to the airports it became
  for (const { id, updated, removed, from } of marks.values()) {
    // One that was carried is no rename by itself: those it follows from are there too.
    if (removed !== false || from !== undefined || !id.startsWith(RENAMED)) continue;
    const { airportId, code } = partsOf(id, RENAMED);
    if (!codeState(marks, airportId, code)?.out) byCode.set(code, [...byCode.get(code) ?? [], { id: airportId, updated }]);
  }
  for (const list of byCode.values()) list.sort(latest('id'));
  const next = id => byCode.get(codeOf(id)) ?? [];
  // All that an airport became, in any copy, itself among them only if a rename led back to it.
  const became = id => {
    const all = new Set(next(id).map(one => one.id));
    for (const one of all) for (const { id: to } of next(one)) all.add(to);
    return all;
  };
  // The airport among `here`, a set of IDs, that one is now, or undefined.
  const now = (id, here) => {
    const seen = new Set([id]);
    const follow = from => {
      for (const { id: to } of next(from)) {
        if (seen.has(to)) continue;
        seen.add(to);
        const found = here.has(to) ? to : follow(to);
        if (found) return found;
      }
      return undefined;
    };
    return follow(id);
  };
  return { next, became, now };
}

const idsOf = airports => new Set(airports.map(a => a.id));

// The airport of `book` that `airport`, which is not in it, was renamed to, if any.
export function renamedTo(book, airport) {
  const id = renamesIn(new Map(book.deleted.map(d => [d.id, d])), [airport]).now(airport.id, idsOf(book.airports));
  return book.airports.find(a => a.id === id);
}

// Where copies renamed airports to each other at one moment, all of them are gone. The records to keep, one for each
// such ring: that of the latest rename, unless it was removed later than by a rename. They get a time after that of their removal, or the next merge would remove them.
export function keptOfRings(marks, airports, gone) {
  const renames = renamesIn(marks, gone);
  const here = idsOf(airports);
  const kept = [];
  for (const { id } of [...gone].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const became = renames.became(id);
    if (here.has(id) || !became.has(id) || renames.now(id, here)) continue;
    const [last] = [...became].flatMap(from => renames.next(from)).sort(latest('id'))
      .filter(one => gone.some(a => a.id === one.id));
    const [record] = gone.filter(a => a.id === last.id).sort((a, b) => time(b) - time(a) || (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
    const removal = marks.get(record.id);
    // A rename removes at its own time, or just after that of the record.
    if (removal && time(removal) > Math.max(time(last), time(record) + 1)) continue;
    kept.push({ ...record, updated: new Date(Math.max(time(record), removal ? time(removal) + 1 : 0)).toISOString() });
    here.add(record.id);
  }
  return kept;
}

// What each airport of the result may be given, as [{to, code, updated, from, renamed, recorded}]: the codes of the airports that
// are gone, by their records and by the marks, which also find codes lost by a build that does not carry them; and those
// it was given before. `updated` is when the code was put on the airport `from`.
// `leaving` has the {id, code} of those given before to an airport that a later rename says is not the one.
function offers(marks, airports, gone, renames) {
  const here = new Map(airports.map(a => [a.id, a]));
  const found = [];
  const leaving = [];
  const add = (on, code, updated, renamed, recorded) => {
    // One carried there before came from another airport, which may since be known to be a different one now.
    const carried = marks.get(carriedId(on, code));
    const origin = codeState(marks, on, code)?.mark === carried?.id ? carried?.from : undefined;
    const from = origin && !here.has(origin) && renames.now(origin, here) ? origin : on;
    const to = renames.now(from, here);
    if (to) found.push({ to, code, updated, from, renamed, recorded });
  };
  for (const airport of gone) {
    const [first] = renames.next(airport.id);
    if (first) add(airport.id, airport.code, first.updated, true, true);
    for (const code of aliasesOf(airport)) {
      const state = codeState(marks, airport.id, code);
      if (!state?.out) add(airport.id, code, state?.updated ?? LONG_AGO, wasRenamed(marks, airport.id, code), true);
    }
  }
  for (const mark of marks.values()) {
    const prefix = HELD.find(one => mark.id.startsWith(one));
    if (mark.removed !== false || !prefix) continue;
    // One with no airport part says nothing here. It stays among the marks as it is.
    if (mark.id.lastIndexOf(':') < prefix.length) continue;
    const { airportId, code } = partsOf(mark.id, prefix);
    if (!/^[A-Z0-9-]+$/.test(code)) continue;
    const renamed = wasRenamed(marks, airportId, code);
    if (!here.has(airportId)) {
      const state = codeState(marks, airportId, code);
      if (!state.out) add(airportId, code, state.updated, renamed, false);
    } else if (prefix === 'carried:') {
      const from = here.get(mark.from);
      const to = from ? undefined : renames.now(mark.from, here);
      const elsewhere = from ? from.code === code || lists(from, code) : to && to !== airportId;
      if (elsewhere) leaving.push({ id: airportId, code });
      if (!from || !elsewhere) {
        // It is on record if this airport has it.
        found.push({ to: elsewhere ? to : airportId, code, updated: mark.updated, from: mark.from, renamed,
          recorded: !!elsewhere && lists(here.get(airportId), code) });
      }
    }
  }
  return { found, leaving };
}

// `airports`, those of a merge's result, with the codes of the `gone` ones, and the marks to set for them. An airport
// that stays as it was is the same object. A code goes in unless it was taken out, later than it was put in, of any
// airport on the way; and one carried before comes out for the same reason. One that another airport has too is on
// both, which the merge report says.
export function carryCodes(marks, airports, gone) {
  const all = new Map(marks);
  const set = new Map();
  let result = airports;
  // A code that comes back to one airport may then leave another. Repeated until all is settled, or the next merge would
  // still change something. It takes two or three rounds; the limit is only there so that it must end.
  for (let round = 0; round < 10; round += 1) {
    const next = carryOnce(all, result, gone);
    const settled = !next.marks.length && next.airports.every((a, i) => a === result[i]);
    result = next.airports;
    if (settled) break;
    for (const mark of next.marks) {
      all.set(mark.id, mark);
      set.set(mark.id, mark);
    }
  }
  return { airports: result, marks: [...set.values()] };
}

function carryOnce(marks, airports, gone) {
  const renames = renamesIn(marks, gone);
  const byTarget = new Map();
  const { found, leaving } = offers(marks, airports, gone, renames);
  const keyOf = (id, code) => JSON.stringify([id, text(code)]);
  for (const offer of found) {
    const key = keyOf(offer.to, offer.code);
    byTarget.set(key, [...byTarget.get(key) ?? [], offer]);
  }
  const set = [];
  const changed = new Map(airports.map(a => [a.id, a]));
  for (const { id, code } of leaving) {
    if (byTarget.has(keyOf(id, code)) || marks.get(codeId(id, code))?.removed === false) continue;
    const airport = changed.get(id);
    if (lists(airport, code)) changed.set(id, { ...airport, aliases: aliasesOf(airport).filter(one => text(one) !== text(code)) });
  }
  for (const list of byTarget.values()) {
    const { to, code } = list[0];
    const airport = changed.get(to);
    if (airport.code === code) continue;
    const [listed, own, before] = [lists(airport, code), marks.get(codeId(to, code)), marks.get(carriedId(to, code))];
    // The pilot's own, or not told from it.
    if (listed && (own?.removed === false || !before)) continue;

    // The removals that came after an offer.
    const against = offer => [offer.from, to, ...renames.became(offer.from)].map(id => codeState(marks, id, code))
      .filter(state => state?.out && time(state) > time(offer));
    const [best] = list.filter(offer => !against(offer).length).sort(latest('from'));
    const renamed = marks.get(renamedId(to, code));
    if (!best) {
      if (before?.removed !== false) continue;
      const [last] = list.flatMap(against).sort((a, b) => time(b) - time(a));
      set.push({ ...before, updated: last.updated, removed: true });
      if (renamed?.from !== undefined) set.push({ ...renamed, updated: last.updated, removed: true });
      if (listed) changed.set(to, { ...airport, aliases: aliasesOf(airport).filter(one => text(one) !== text(code)) });
      continue;
    }
    // Known to have been there and gone with no record, as by hand: the marks alone do not bring it back.
    const known = [own, before].filter(mark => mark?.removed === false).some(mark => time(mark) >= time(best));
    if (!listed && known && own?.removed !== true && !list.some(one => one.recorded)) continue;
    if (!listed) {
      // In the order that keep.js gives them.
      const aliases = [...aliasesOf(airport), code].map(one => [JSON.stringify(one), one])
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, one]) => one);
      changed.set(to, { ...airport, aliases });
    }
    const { updated, from } = best;
    if (!before || time(before) < time(best)) set.push({ id: carriedId(to, code), updated, removed: false, from });
    if (list.some(one => one.renamed) && (!renamed || time(renamed) < time(best))) {
      set.push({ id: renamedId(to, code), updated, removed: false, from });
    }
  }
  return { airports: airports.map(a => changed.get(a.id)), marks: set };
}

export const codesOf = flight => [flight.from, flight.to,
  ...(Array.isArray(flight.approachList) ? flight.approachList.map(one => one?.airport) : [])].filter(Boolean);

// The codes of flights that find no airport in `book` and did in one of `copies`, as {code, was}.
export function codesLost(book, copies) {
  const lost = [...new Set(book.flights.flatMap(codesOf))].filter(code => !findAirport(book.airports, code));
  return lost.flatMap(code => {
    const was = copies.map(copy => findAirport(copy.airports, code)).find(Boolean);
    return was ? [{ code, was }] : [];
  });
}
