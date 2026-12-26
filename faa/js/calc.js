// Totals and FAA 8710 figures, by strict FAA definitions. A blank hour field counts as 0.
// Hours stay at full precision; rounding is for display only.

import { findAirport, isFlight } from './model.js';

const EARTH_RADIUS_NM = 6371.1 * 0.539956803;
const XC_MINIMUM_NM = 50;

const AIRPLANES = ['SEL', 'MEL', 'SES', 'MES'];

const TOTAL_KEYS = [
  'xcUnknownLegs', 'flights', 'landings', 'dayLdg', 'nightLdg', 'approaches', 'total', 'day', 'night', 'xc',
  'simInst', 'actInst', 'instrument', 'sel', 'mel', 'ses', 'mes', 'rotor', 'sim', 'rg', 'hp', 'tw', 'dual', 'given', 'pic',
  'sic', 'safety', 'solo', 'xcDual', 'xcSolo', 'xcPic', 'xcDualNonPic', 'xcSoloNonPic', 'nightDual', 'nightPic',
  'nightLdgPic',
];

const AIRPLANE_KEYS = [
  'total', 'dual', 'solo', 'pic', 'xcDual', 'xcSolo', 'xcPic', 'instrument', 'nightDual', 'nightLdg', 'nightPic',
  'nightLdgPic',
];

export function distanceNm(a, b) {
  const rad = degrees => degrees * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * EARTH_RADIUS_NM * Math.asin(Math.sqrt(h));
}

export const findAircraft = (book, id) => book.aircraft.find(a => a.id === id);

export const isSimulator = aircraft => aircraft?.category === 'SIM';
// A session recorded only as simulator time has no total; never both.
const simHours = entry => entry.total || (Number.isFinite(entry.simTime) ? entry.simTime : 0);

// The hours of one entry that depend on its aircraft. An unknown aircraft has none.
function byAircraft(entry, aircraft) {
  const sim = isSimulator(aircraft);
  const hours = sim ? 0 : entry.total ?? 0;
  const when = condition => (condition ? hours : 0);
  return {
    sel: when(aircraft?.category === 'SEL'),
    mel: when(aircraft?.category === 'MEL'),
    ses: when(aircraft?.category === 'SES'),
    mes: when(aircraft?.category === 'MES'),
    rotor: when(aircraft?.category === 'ROTO'),
    sim: sim ? simHours(entry) : 0,
    rg: when(aircraft?.rg),
    hp: when(aircraft?.hp),
    tw: when(aircraft?.tw),
  };
}

export function derive(flight, book) {
  const from = findAirport(book.airports, flight.from);
  const to = findAirport(book.airports, flight.to);
  const distance = from && to ? distanceNm(from, to) : null;
  const aircraft = findAircraft(book, flight.aircraftId);
  // A simulator session goes nowhere: no cross-country, and no airport to wait on.
  const sim = isSimulator(aircraft);
  return {
    distance,
    xc: !sim && distance > XC_MINIMUM_NM ? flight.total : 0,
    xcUnknown: !sim && distance === null,
    ...byAircraft(flight, aircraft),
  };
}

const FULL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;

// Hours from takeoff to landing, or null when the two times do not say.
export function airborne({ timeOff, timeOn }) {
  if (![timeOff, timeOn].every(time => FULL_TIME.test(String(time ?? '')))) return null;
  const time = (Date.parse(timeOn) - Date.parse(timeOff)) / 3600000;
  return time >= 0 ? time : null;
}

// from and to are dates, inclusive; airport matches either end of a leg.
export function filterFlights(book, { from, to, aircraftId, airport } = {}) {
  const resolve = code => findAirport(book.airports, code)?.code ?? code;
  const wanted = airport ? resolve(airport) : null;
  return book.flights.filter(f => (!from || f.date >= from)
    && (!to || f.date <= to)
    && (!aircraftId || f.aircraftId === aircraftId)
    && (!wanted || resolve(f.from) === wanted || resolve(f.to) === wanted));
}

// Neumaier summation, so that rounding error does not build up over many entries.
function sums(keys) {
  const sum = Object.fromEntries(keys.map(key => [key, 0]));
  const lost = { ...sum };
  return {
    add(key, value = 0) {
      const next = sum[key] + value;
      lost[key] += Math.abs(sum[key]) >= Math.abs(value) ? (sum[key] - next) + value : (value - next) + sum[key];
      sum[key] = next;
    },
    result: () => Object.fromEntries(keys.map(key => [key, sum[key] + lost[key]])),
  };
}

// Solo is time as sole occupant, all of a flight or none of it: any name listed, or any hours that
// take a second person, means someone else was aboard. A simulator is no aircraft, so never solo.
function soloHours(entry, aircraft) {
  if (aircraft?.category === 'SIM') return 0;
  const names = [entry.passengers, entry.studentIds, entry.instructorIds, entry.safetyPilotIds];
  const shared = [entry.dual, entry.cfi, entry.safety, entry.sic, entry.simInst];
  return names.some(list => list?.length) || shared.some(hours => hours > 0) ? 0 : entry.total ?? 0;
}

// What flights and prior experience have in common: hours that need no date, route or landing.
function addHours(acc, entry, aircraft) {
  const { total = 0, night = 0, dual = 0, pic = 0, actInst = 0, simInst = 0 } = entry;
  // Not flight time (14 CFR 1.1): only the training and instrument figures, and the simulator's own.
  const device = isSimulator(aircraft);
  acc.add('dual', dual);
  acc.add('given', entry.cfi);
  acc.add('actInst', actInst);
  acc.add('simInst', simInst);
  acc.add('instrument', actInst);
  acc.add('instrument', simInst);
  for (const [key, hours] of Object.entries(byAircraft(entry, aircraft))) acc.add(key, hours);
  if (device) return;
  acc.add('total', total);
  acc.add('night', night);
  acc.add('day', total);
  acc.add('day', -night);
  acc.add('solo', soloHours(entry, aircraft));
  acc.add('pic', pic);
  acc.add('sic', entry.sic);
  acc.add('safety', entry.safety);
  acc.add('nightDual', Math.min(night, dual));
  acc.add('nightPic', Math.min(night, pic));
}

function addFlight(acc, flight, book) {
  const aircraft = findAircraft(book, flight.aircraftId);
  addHours(acc, flight, aircraft);
  acc.add('approaches', flight.approaches);
  if (isSimulator(findAircraft(book, flight.aircraftId))) return;
  acc.add('flights', isFlight(flight) ? 1 : 0);
  acc.add('dayLdg', flight.dayLdg);
  acc.add('nightLdg', flight.nightLdg);
  acc.add('landings', flight.dayLdg);
  acc.add('landings', flight.nightLdg);
  if (flight.pic > 0) acc.add('nightLdgPic', flight.nightLdg);

  const { xc, xcUnknown } = derive(flight, book);
  if (xcUnknown) acc.add('xcUnknownLegs', 1);
  acc.add('xc', xc);
  if (xc > 0) {
    const { dual = 0, pic = 0 } = flight;
    const solo = soloHours(flight, aircraft);
    acc.add('xcDual', dual);
    acc.add('xcSolo', solo);
    acc.add('xcPic', pic);
    if (!(pic > 0)) {
      acc.add('xcDualNonPic', dual);
      acc.add('xcSoloNonPic', solo);
    }
  }
}

export function totals(book, flights = book.flights, { prior = true } = {}) {
  const acc = sums(TOTAL_KEYS);
  for (const flight of flights) addFlight(acc, flight, book);
  if (prior) {
    for (const entry of book.prior) addHours(acc, entry, findAircraft(book, entry.aircraftId));
  }
  return acc.result();
}

export function report8710(book) {
  const totalsFor = categories => {
    const included = entry => categories.includes(findAircraft(book, entry.aircraftId)?.category);
    return totals({ ...book, prior: book.prior.filter(included) }, book.flights.filter(included));
  };
  const airplanes = totalsFor(AIRPLANES);
  const device = totalsFor(['SIM']);
  return {
    airplanes: Object.fromEntries(AIRPLANE_KEYS.map(key => [key, airplanes[key]])),
    device: { total: device.sim, simInst: device.simInst },
  };
}
