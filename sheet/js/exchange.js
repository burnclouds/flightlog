// Pairing entries from another service with logbook flights, so that none is added twice. No DOM or storage.

import { earlierFlights, heldBefore } from './links.js';
import { originalsOf } from './merge.js';
import { findAirport, isFlight, withoutK } from './model.js';
import { SERVICES } from './services.js';

const LEVELS = ['likely', 'possible'];
// Totals further apart than this, in tenths of an hour, are probably of two flights.
const CLOSE = 4;
const DAY = 24 * 60 * 60 * 1000;

// One name for an airport however it is written; '' for none, which matches nothing.
function place(airports, given) {
  const written = String(given ?? '').trim().toUpperCase();
  if (!written) return '';
  // The logbook's code for it, so that an alias counts. KMWO and MWO are the same, in the logbook
  // or not (even as two records there), so use the shorter.
  return withoutK(airports, findAirport(airports, written)?.code ?? written);
}

// Whole tenths, rounded as the page shows them, so that no float noise is compared. Null for a total that is
// not recorded or cannot be read, which says nothing of whether two flights are one.
const tenths = total => (total > 0 && Number.isFinite(total) ? Math.round(total * 10 + 1e-7) : null);

const prepare = (airports, record) => ({
  tenths: tenths(record.total),
  day: Date.parse(record.date) / DAY,
  from: place(airports, record.from),
  to: place(airports, record.to),
});

// NaN for a date that cannot be read, so it is near nothing.
function levelOf(a, b) {
  const gap = Math.abs(a.day - b.day);
  const from = a.from !== '' && a.from === b.from;
  const to = a.to !== '' && a.to === b.to;
  if (from && to && gap <= 1) return 'likely';
  if (((from || to) && gap <= 1) || (from && to && gap <= 3)) return 'possible';
  return null;
}

// 0 for totals that are close, 2 for those that are not, and 1 where that is not known.
function apart(a, b) {
  if (a.tenths === null || b.tenths === null) return 1;
  return Math.abs(a.tenths - b.tenths) <= CLOSE ? 0 : 2;
}

// Whether an entry of the service can go with a flight: one that another service's import made, with none of this one.
export const canTake = (flight, service) => !!flight?.imported && !flight.imported[service]
  && Object.keys(SERVICES).some(id => id !== service && flight.imported[id]);

const sameLeg = (a, b) => a.day === b.day && levelOf(a, b) === 'likely';
const isDifferent = (a, b) => sameLeg(a, b) && apart(a, b) === 2;

// Only orders the candidates. Rounded so that float noise does not break a tie, and large but
// finite when unrecorded so that two of those still compare.
function hourGap(a, b) {
  const gap = Math.abs(a - b);
  return Number.isFinite(gap) ? Math.round(gap * 1000) : Number.MAX_SAFE_INTEGER;
}

// Pairs each entry with at most one flight, and each flight with at most one entry, except one brought in
// that several may be. `byTime` has the results that go by the takeoff time of an imported flight.
// Of rows that are the same in every cell, each takes a flight of its own; one left over is `likely`, with
// `twin` {inFile, inBook}, how many there are. With `known`, for an export, it is `imported` as well.
function pairUp(entries, book, notMine, { known = false } = {}) {
  const flights = book.flights.filter(isFlight);
  const results = entries.map(entry => ({ entry, level: 'none', flightId: null, sameDay: [] }));
  const taken = new Set();
  const byTime = new Set();
  const pair = (result, level, flight) => {
    result.level = level;
    result.flightId = flight.id;
    taken.add(flight);
  };

  // Only the stored key or the same whole row says that an entry was brought in. Anything less is offered as
  // a duplicate, because an entry taken for another by mistake would never be seen.
  // By service: the flights that came from it, and what each has to do with these entries.
  const sources = new Map([...new Set(entries.map(e => e.service))].filter(id => SERVICES[id]).map(id => {
    const from = flights.filter(f => f.imported?.[id]);
    // With what they had before a link, each as a flight of its own that says whose it is.
    const all = [...from, ...earlierFlights(from, id)];
    return [id, { from: all, related: SERVICES[id].relate(all, entries.filter(e => e.key && e.service === id), book) }];
  }));
  const cameFrom = (flight, entry) => {
    const source = sources.get(entry.service);
    if (!source) return !!entry.key && flight.imported?.[entry.service] === entry.key;
    const { how, entries: [found] = [] } = source.related.get(flight) ?? {};
    const { rowKey, sameRow } = SERVICES[entry.service];
    return how === 'same' && (found === entry || sameRow(entry.row, flight.imported[rowKey]));
  };

  // Those first, so that no other entry can claim such a flight: by its own key, then any with the same row. One
  // marked as not the pilot's comes last, since a flight is rather of the row like it that is not.
  const open = result => result.level === 'none' && !!result.entry.key;
  const claim = (list, fits) => {
    for (const result of list.filter(open)) {
      const flight = flights.find(f => !taken.has(f) && cameFrom(f, result.entry) && fits(f, result.entry));
      if (flight) pair(result, 'imported', flight);
    }
  };
  claim(results, (flight, { service, key }) => flight.imported[service] === key);
  claim(results.filter(({ entry }) => !notMine.has(entry.key)), () => true);
  claim(results, () => true);
  // An entry whose place on its flight was taken by a link to another is in the logbook all the same.
  const before = flights.flatMap(flight => [...sources.keys()].flatMap(service => (
    heldBefore(flight, service).map(held => ({ flight, service, row: held?.row })))));
  for (const result of before.length ? results.filter(open) : []) {
    const { service, row } = result.entry;
    const at = before.findIndex(held => held.service === service && SERVICES[service].sameRow(held.row, row));
    if (at >= 0) pair(result, 'imported', before.splice(at, 1)[0].flight);
  }
  // So is one that has changed since, where its key is certain. It is listed as changed.
  for (const result of results.filter(open)) {
    const { from = [], related } = sources.get(result.entry.service) ?? {};
    const earlier = from.find(f => f.owner && related.get(f)?.how === 'same' && related.get(f).entries[0] === result.entry);
    if (earlier) pair(result, 'imported', earlier.owner);
  }
  // The flight that the rows of these are of already, to go with if no better one is found.
  const waiting = new Map();
  for (const result of results.filter(open)) {
    const { entry } = result;
    const flight = flights.find(f => cameFrom(f, entry));
    if (flight && known) pair(result, 'imported', flight);
    else if (notMine.has(entry.key)) result.level = 'skipped';
    else if (flight) {
      const alike = other => other.service === entry.service && (other === entry || SERVICES[entry.service]?.sameRow(other.row, entry.row));
      result.twin = { inFile: entries.filter(alike).length, inBook: flights.filter(f => cameFrom(f, entry)).length };
      waiting.set(result, flight);
    }
  }

  // Entries that may be a flight already brought in, each with that flight, also when several may be the same.
  for (const result of results) {
    const { entry } = result;
    const source = sources.get(entry.service);
    if (result.level !== 'none' || !source || !entry.key || waiting.has(result)) continue;
    const { from, related } = source;
    const { id, rowKey, tiedRows } = SERVICES[entry.service];
    const tie = from.find(f => f.imported[id] === entry.key || tiedRows(f.imported[rowKey], entry.row));
    const found = tie ?? from.find(f => related.get(f)?.how === 'maybe' && related.get(f).entries.includes(entry));
    if (!found) continue;
    const flight = found.owner ?? found;
    // Its own entry is in the file, so this one may be of another flight there.
    if (tie && !known && results.some(r => r.level === 'imported' && r.flightId === flight.id)) {
      waiting.set(result, flight);
      continue;
    }
    const near = levelOf(prepare(book.airports, entry), prepare(book.airports, flight));
    pair(result, tie ? 'likely' : near ?? 'possible', flight);
    byTime.add(result);
  }

  // A flight that came from any of these entries is that entry, even a second copy of it (the same
  // file imported into two logbooks since merged), so it is paired with no other.
  const keyed = f => results.some(({ entry }) => cameFrom(f, entry));
  const free = flights.filter(f => !taken.has(f) && !keyed(f)).map(flight => ({ flight, ...prepare(book.airports, flight) }));
  const candidates = [];
  for (const result of results) {
    if (result.level !== 'none') continue;
    const entry = prepare(book.airports, result.entry);
    for (const other of free) {
      const level = levelOf(entry, other);
      if (!level) continue;
      // One that waits is only for the same flight from another service. Anything less is left to the other entries.
      if (waiting.has(result)
        && !(sameLeg(entry, other) && !isDifferent(entry, other) && canTake(other.flight, result.entry.service))) continue;
      candidates.push({
        result, level, flight: other.flight,
        // Only among flights of the same route: a total says little for one that shares an airport.
        apart: level === 'likely' ? apart(entry, other) : 0,
        days: Math.abs(entry.day - other.day),
        hours: hourGap(result.entry.total, other.flight.total),
      });
    }
  }
  candidates.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level)
    || a.apart - b.apart || a.days - b.days || a.hours - b.hours);
  for (const { result, level, flight } of candidates) {
    if (result.flightId === null && !taken.has(flight)) pair(result, level, flight);
  }
  for (const [result, flight] of waiting) {
    if (result.flightId !== null) continue;
    pair(result, 'likely', flight);
    byTime.add(result);
  }

  return { results, byTime };
}

// The rows that imports kept of a flight, as entries, but for that of the service with the ID `but`.
const keptFacts = (flight, but) => Object.values(SERVICES).filter(({ id }) => id !== but)
  .map(({ rowFacts, rowKey }) => rowFacts(flight.imported?.[rowKey]));

// Whether a flight was brought in from this entry or a copy of it.
function isCopy({ imported }, { service, key, row }) {
  if (!imported?.[service]) return false;
  const { rowKey, sameRow, keyIsCertain } = SERVICES[service] ?? {};
  // A key that is not certain says nothing against the rows, where one was kept.
  const is = one => (one.key === key && (keyIsCertain !== false || !one.row)) || !!sameRow?.(row, one.row);
  return is({ key: imported[service], row: imported[rowKey] }) || originalsOf({ imported }, service).some(is);
}

// entries are {key, service, date, from, to, total}. Returns, in the same order,
// {entry, level: 'imported'|'skipped'|'likely'|'different'|'possible'|'none', flightId, sameDay, dayOff}. Entries and
// flights are paired one to one first. An entry of the same day and airports as a flight is then never `none`:
// it names that flight, also one that another entry has, and is `different` if no such flight has a close
// total. sameDay is every other flight on the entry's date, and dayOff those of its route a day before or after
// it. `notMine` holds the keys of another pilot's
// entries: unless imported all the same, they are skipped and take no flight.
export function matchEntries(entries, book, notMine = new Set()) {
  const flights = book.flights.filter(isFlight);
  const places = new Map(flights.map(flight => [flight.id, prepare(book.airports, flight)]));
  const { results, byTime } = pairUp(entries, book, notMine);
  // What each flight is known as: as it is now, and as its service has the entry it was imported from, or had it if
  // that is not in the file. The flight may have been corrected since, and another copy there is like the entry.
  const came = new Map(results.filter(({ level }) => level === 'imported').map(({ flightId, entry }) => [flightId, entry]));
  const byDay = new Map();
  for (const flight of flights) {
    const entry = came.get(flight.id);
    const origins = [entry, ...keptFacts(flight, entry?.service)].filter(Boolean);
    for (const look of [places.get(flight.id), ...origins.map(from => prepare(book.airports, from))]) {
      byDay.set(look.day, [...byDay.get(look.day) ?? [], { flight, look }]);
    }
  }
  for (const result of results) {
    const at = prepare(book.airports, result.entry);
    const onRoute = days => days.flatMap(day => byDay.get(day) ?? []).filter(({ look }) => levelOf(at, look) === 'likely');
    if (!['imported', 'skipped'].includes(result.level) && !byTime.has(result)) {
      const [best] = onRoute([at.day])
        .map(({ flight, look }) => ({ id: flight.id, apart: apart(at, look), hours: hourGap(result.entry.total, flight.total) }))
        .sort((a, b) => a.apart - b.apart || a.hours - b.hours);
      const own = places.get(result.flightId);
      // A day off on the route, it gives way only to one that is known to be close.
      const beaten = own && best && (levelOf(at, own) === 'likely' && !sameLeg(at, own) ? best.apart === 0
        : best.apart < 2 && (!sameLeg(at, own) || isDifferent(at, own)));
      if (best && (!own || beaten)) {
        result.flightId = best.id;
        result.level = best.apart < 2 ? 'likely' : 'different';
      } else if (own && isDifferent(at, own)) result.level = 'different';
    }
    result.sameDay = flights
      .filter(f => f.date === result.entry.date && f.id !== result.flightId)
      .map(f => f.id);
    result.dayOff = [...new Set(onRoute([at.day - 1, at.day + 1]).map(({ flight }) => flight.id))]
      .filter(id => id !== result.flightId && !result.sameDay.includes(id));
  }
  return results;
}

// Whether an airport was not recorded, and nothing else speaks against two being one flight.
const blankFits = (a, b) => Math.abs(a.day - b.day) <= 1 && [a, b].some(({ from, to }) => !from || !to)
  && ['from', 'to'].every(end => !a[end] || !b[end] || a[end] === b[end]);

// The same the other way round, before flights are sent: what the service may have of each flight, as a map from
// its ID to {level, entries, levels, near}, with `levels` those of the entries one by one. They are those of
// matchEntries, and `unsure`: an entry, whoever it went to, is of the same day and shares an airport, or lacks
// one, or fits this flight as well as its own. So is one that fits what another
// service's import kept of the flight. The flight is `different` only if all its entries are.
// `near` are the entries that match less closely and belong to another flight. An entry too many costs a
// look, and one too few puts a flight there twice. So every entry counts, also those marked as another
// pilot's.
export function matchFlights(book, entries) {
  const { results, byTime } = pairUp(entries, book, new Set(), { known: true });
  const matches = results.map(match => ({ ...match, byTime: byTime.has(match), place: prepare(book.airports, match.entry) }));
  const flights = book.flights.filter(isFlight).map(flight => ({ flight, place: prepare(book.airports, flight) }));
  const places = new Map(flights.map(({ flight, place: at }) => [flight.id, at]));
  // Without the totals: a day off is not made nearer or further by them, and no flight is ticked for its total.
  const rank = (a, b) => {
    const level = levelOf(a, b);
    return level ? LEVELS.indexOf(level) * 10 + Math.abs(a.day - b.day) : Infinity;
  };
  for (const match of matches) match.rank = match.flightId === null ? Infinity : rank(match.place, places.get(match.flightId));

  const asWell = (at, { place: entryAt, level, flightId, rank: best }) => {
    const own = rank(at, entryAt);
    if (blankFits(at, entryAt) || (at.day === entryAt.day && own < Infinity)) return true;
    // One brought in is certain to be its own flight, which may have been put right since.
    if (level === 'imported') return rank(at, places.get(flightId)) === 0;
    return own < Infinity && own <= best;
  };
  const looksImported = (at, { level, flightId }) => level === 'imported' && sameLeg(at, places.get(flightId))
    && !isDifferent(at, places.get(flightId));
  const claim = (at, m) => (isDifferent(at, m.place) && !looksImported(at, m) ? 'different' : 'unsure');
  // Speaks against calling a flight a different one from the entry it was paired with.
  const mayBe = (at, m) => blankFits(at, m.place) || (sameLeg(at, m.place) && claim(at, m) === 'unsure');

  return new Map(flights.map(({ flight, place: at }) => {
    const its = matches.filter(m => m.flightId === flight.id || (m.level === 'imported' && isCopy(flight, m.entry)));
    const found = its.map(m => ({ m, level: m.level === 'likely' && !m.byTime && isDifferent(at, m.place) ? 'different' : m.level }));
    if (found.every(({ level }) => level === 'different')) {
      const others = matches.filter(m => !its.includes(m) && (its.length ? mayBe(at, m) : asWell(at, m)));
      found.push(...others.map(m => ({ m, level: claim(at, m) })));
    } else if (!found.some(({ m, level }) => level === 'imported' || sameLeg(at, m.place))) {
      // It goes with an entry of another day or route, while one of its own may be a copy of another flight's.
      found.push(...matches.filter(m => sameLeg(at, m.place) && claim(at, m) === 'unsure').map(m => ({ m, level: 'unsure' })));
    }
    // Corrected since an import from another service, it may be in this one as it was then.
    if (!found.some(({ level }) => level === 'imported')) {
      // An entry that its total alone speaks against, where a kept row has that total.
      for (const one of found) {
        if (one.level === 'different' && keptFacts(flight, one.m.entry.service).filter(Boolean)
          .map(from => prepare(book.airports, from)).some(then => sameLeg(then, one.m.place) && !isDifferent(then, one.m.place))) {
          one.level = 'unsure';
        }
      }
      const known = new Set(found.map(({ m }) => m));
      for (const m of matches) {
        if (known.has(m)) continue;
        const levels = keptFacts(flight, m.entry.service).filter(Boolean).map(from => prepare(book.airports, from))
          .filter(then => asWell(then, m)).map(then => claim(then, m));
        if (levels.length) found.push({ m, level: levels.includes('unsure') ? 'unsure' : 'different' });
      }
    }
    const close = found.map(({ m }) => m);
    return [flight.id, {
      level: found.find(({ level }) => level !== 'different')?.level ?? found[0]?.level ?? 'none',
      entries: close.map(m => m.entry),
      levels: found.map(({ level }) => level),
      near: matches.filter(m => !close.includes(m) && levelOf(at, m.place)).map(m => m.entry),
    }];
  }));
}
