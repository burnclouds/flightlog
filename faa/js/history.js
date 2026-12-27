// What the History page shows: the book's flights in buckets, each added up by calc.js, so that
// these figures agree with the Summary and the 8710. No DOM or storage.

import { totals, derive, filterFlights, isSimulator } from './calc.js';
import { findAirport, isFlight } from './model.js';
import { code } from './flightform.js';
import { hours } from './view.js';

const MONTHS_SHOWN = 24;
const TOP_AIRPORTS = 10;
// Anything earlier than powered flight is a mistyped year.
const FIRST_YEAR = 1903;

const monthNumber = date => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
const monthKey = n => `${Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, '0')}`;

// A date that can be placed on a time chart: written in full, possible, and not in the future.
export function datable(date, today) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(date ?? '');
  return !!match && Number(match[1]) >= FIRST_YEAR && date <= today;
}

export function group(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

// The first of the largest, or null if none is above zero. Hours that differ only in binary residue tie.
export function largest(items, valueOf) {
  let best = null;
  let most = 0;
  for (const item of items) {
    const value = valueOf(item);
    if (value > most + 1e-9) {
      best = item;
      most = value;
    }
  }
  return best;
}

export function niceMax(value) {
  if (!(value > 0)) return 1;
  const unit = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 2.5, 5, 10].map(step => step * unit).find(top => top >= value - unit * 1e-9);
}

// Grouped by model, whatever its capitals; prior experience has an aircraft too.
export function modelOf(book) {
  const aircraft = new Map(book.aircraft.map(a => [a.id, a]));
  return entry => {
    const found = aircraft.get(entry.aircraftId);
    if (!found) return 'Unknown aircraft';
    return String(found.model ?? '').trim() || 'Model not entered';
  };
}

function byModel(book, flights, prior) {
  const name = modelOf(book);
  const key = entry => name(entry).toUpperCase();
  const flown = group(flights, key);
  const earlier = group(prior, key);
  return [...new Set([...flown.keys(), ...earlier.keys()])].map(k => ({
    model: name((flown.get(k) ?? earlier.get(k))[0]),
    total: totals({ ...book, prior: earlier.get(k) ?? [] }, flown.get(k) ?? []).total,
  })).sort((a, b) => b.total - a.total || a.model.localeCompare(b.model));
}

// The airports a flight goes from or to, each once.
export const touched = (book, flight) => new Set([flight.from, flight.to].map(code).filter(Boolean)
  .map(c => findAirport(book.airports, c)?.code ?? c));

// Flights to or from each airport, a flight counted once for each airport it touches, with the first
// and last of the dates that can be trusted. Position and state are the book's, where it has them.
export function airportVisits(book, flights, today) {
  const visits = new Map();
  for (const flight of flights) {
    for (const airport of touched(book, flight)) {
      const seen = visits.get(airport) ?? { flights: 0, first: '', last: '' };
      seen.flights += 1;
      if (datable(flight.date, today)) {
        if (!seen.first || flight.date < seen.first) seen.first = flight.date;
        if (flight.date > seen.last) seen.last = flight.date;
      }
      visits.set(airport, seen);
    }
  }
  return [...visits].map(([airport, seen]) => {
    const known = findAirport(book.airports, airport);
    return { code: airport, name: known?.name ?? '', state: known?.state ?? '', lat: known?.lat, lon: known?.lon, ...seen };
  }).sort((a, b) => b.flights - a.flights || a.code.localeCompare(b.code));
}

// The entries a page's filter leaves, oldest first, as every History figure starts from them. `filter` is
// {from, to, aircraftId, airport}. Prior experience has no date, route or airport, so a filtered page leaves
// it out, as the flight list does. `real` are flights in an aircraft: no correction or simulator session.
export function selection(book, { filter = {}, today }) {
  const wanted = { from: filter.from, to: filter.to, aircraftId: filter.aircraftId, airport: code(filter.airport) };
  const filtered = Object.values(wanted).some(Boolean);
  const flights = [...filterFlights(book, wanted)].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const prior = filtered ? [] : book.prior;
  const add = list => totals(book, list, { prior: false });
  const simulators = new Set(book.aircraft.filter(a => isSimulator(a)).map(a => a.id));
  const inAircraft = entry => !simulators.has(entry.aircraftId);
  const real = flights.filter(f => isFlight(f) && inAircraft(f));
  const dated = flights.filter(f => datable(f.date, today));
  return { filtered, flights, prior, add, simulators, inAircraft, real, dated };
}

export function historyData(book, { filter = {}, today }) {
  const { filtered, flights, prior, add, simulators, inAircraft, real, dated } = selection(book, { filter, today });
  const all = totals({ ...book, prior }, flights);
  const logged = add(flights);

  const inYear = group(dated, f => Number(f.date.slice(0, 4)));
  const inMonth = group(dated, f => f.date.slice(0, 7));
  const bucket = list => {
    const t = add(list);
    return { total: t.total, pic: t.pic, given: t.given, dayLdg: t.dayLdg, nightLdg: t.nightLdg };
  };

  const years = [];
  const cumulative = [];
  // Hours no month can hold (prior experience, undated flights): the running total starts here.
  const unplaced = all.total - add(dated).total;
  const cumulativeStart = hours(unplaced) === '0.0' ? 0 : unplaced;
  if (dated.length) {
    for (let year = Number(dated[0].date.slice(0, 4)); year <= Number(dated.at(-1).date.slice(0, 4)); year++) {
      years.push({ year: String(year), ...bucket(inYear.get(year) ?? []) });
    }
    let running = cumulativeStart;
    for (let n = monthNumber(dated[0].date); n <= monthNumber(dated.at(-1).date); n++) {
      const month = monthKey(n);
      running += add(inMonth.get(month) ?? []).total;
      cumulative.push({ month, total: running });
    }
    // Ends on the very figure shown as total time, whatever the rounding along the way.
    cumulative.at(-1).total = all.total;
  }

  const end = monthNumber(datable(filter.to, today) ? filter.to : today);
  const months = Array.from({ length: MONTHS_SHOWN }, (_, i) => {
    const month = monthKey(end - MONTHS_SHOWN + 1 + i);
    return { month, total: add(inMonth.get(month) ?? []).total };
  });

  const busiest = buckets => {
    const found = largest([...buckets].map(([key, list]) => ({ key: String(key), hours: add(list.filter(isFlight)).total })),
      b => b.hours);
    return found && { key: found.key, hours: found.hours };
  };
  const longest = largest(real.map(flight => ({ flight, hours: add([flight]).total })), f => f.hours);
  const legs = real.map(flight => ({ flight, distance: derive(flight, book).distance }));

  const visited = airportVisits(book, real, today);

  return {
    filtered,
    hours: { total: all.total, logged: logged.total, prior: all.total - logged.total, sim: all.sim },
    undated: flights.length - dated.length,
    years,
    months,
    cumulative,
    cumulativeStart,
    models: byModel(book, flights.filter(inAircraft), prior.filter(inAircraft)),
    airports: visited.slice(0, TOP_AIRPORTS),
    visited,
    tiles: {
      flights: logged.flights,
      airports: visited.length,
      aircraft: new Set(real.map(f => f.aircraftId).filter(id => id && !simulators.has(id))).size,
      busiestYear: busiest(inYear),
      busiestMonth: busiest(inMonth),
      longestFlight: longest,
      longestLeg: largest(legs, leg => leg.distance ?? 0),
      unknownLegs: legs.filter(leg => leg.distance === null).length,
    },
  };
}
