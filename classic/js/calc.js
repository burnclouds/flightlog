// Totals and FAA 8710 figures. On this branch they are defined as the second pilot's C++ logbook defines them,
// so the two agree. A blank hour field counts as zero, and nothing is clamped.
// Hours stay at full precision; rounding is for display only.

import { findAirport, isFlight } from './model.js';

// The C++ program's value of pi, short as it is.
const TO_RADIANS = 3.1415927 / 180;
const XC_MINIMUM_NM = 50;

const AIRPLANES = ['SEL', 'MEL', 'SES', 'MES'];

const TOTAL_KEYS = [
  'xcUnknownLegs', 'flights', 'landings', 'dayLdg', 'nightLdg', 'approaches', 'total', 'day', 'night', 'xc',
  'simInst', 'actInst', 'instrument', 'sel', 'mel', 'ses', 'mes', 'rotor', 'sim', 'rg', 'hp', 'tw', 'dual', 'given', 'pic',
  'sic', 'safety', 'solo', 'xcDual', 'xcSolo', 'xcPic', 'nightDual', 'nightPic',
  'nightLdgPic',
];

const AIRPLANE_KEYS = [
  'total', 'dual', 'solo', 'pic', 'xcDual', 'xcSolo', 'xcPic', 'instrument', 'nightDual', 'nightLdg', 'nightPic',
  'nightLdgPic',
];

// The C++ program's formula, step for step: a chord across a sphere of 360 x 60 nm, back to an angle.
export function distanceNm(from, to) {
  const dLat = Math.abs(from.lat - to.lat);
  const dLon = Math.abs(from.lon - to.lon);
  const a = 2 * Math.sin(0.5 * dLat * TO_RADIANS);
  const b = 2 * Math.sin(0.5 * dLon * TO_RADIANS) * Math.cos(from.lat * TO_RADIANS);
  const c = 2 * Math.sin(0.5 * dLon * TO_RADIANS) * Math.cos(to.lat * TO_RADIANS);
  const s = Math.sqrt(a * a + b * c);
  const degrees = 2 * Math.asin(0.5 * s) / TO_RADIANS;
  return degrees / 360 * 21600;
}

const findAircraft = (book, id) => book.aircraft.find(a => a.id === id);

// The hours of one entry that depend on its aircraft. An unknown aircraft has none.
function byAircraft(entry, aircraft) {
  const hours = entry.total ?? 0;
  const when = condition => (condition ? hours : 0);
  return {
    sel: when(aircraft?.category === 'SEL'),
    mel: when(aircraft?.category === 'MEL'),
    ses: when(aircraft?.category === 'SES'),
    mes: when(aircraft?.category === 'MES'),
    rotor: when(aircraft?.category === 'ROTO'),
    sim: when(aircraft?.category === 'SIM'),
    rg: when(aircraft?.rg),
    hp: when(aircraft?.hp),
    tw: when(aircraft?.tw),
  };
}

export function derive(flight, book) {
  const from = findAirport(book.airports, flight.from);
  const to = findAirport(book.airports, flight.to);
  const distance = from && to ? distanceNm(from, to) : null;
  const isXc = distance !== null && distance >= XC_MINIMUM_NM;
  return {
    distance,
    isXc,
    xc: isXc ? flight.total ?? 0 : 0,
    xcUnknown: distance === null,
    ...byAircraft(flight, findAircraft(book, flight.aircraftId)),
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

// Instruction given is not taken off. The rounding clears binary residue, as in 1.1 - 0.7 - 0.4.
function soloHours({ total = 0, dual = 0, sic = 0, safety = 0 }) {
  return Math.round((total - dual - sic - safety) * 1e9) / 1e9;
}

// What flights and prior experience have in common: hours that need no date, route or landing.
function addHours(acc, entry, aircraft) {
  const { total = 0, night = 0, dual = 0, pic = 0, actInst = 0, simInst = 0 } = entry;
  acc.add('total', total);
  acc.add('night', night);
  acc.add('day', total);
  acc.add('day', -night);
  acc.add('dual', dual);
  acc.add('solo', soloHours(entry));
  acc.add('pic', pic);
  acc.add('sic', entry.sic);
  acc.add('safety', entry.safety);
  acc.add('given', entry.cfi);
  acc.add('actInst', actInst);
  acc.add('simInst', simInst);
  acc.add('instrument', actInst);
  if (dual > 0) acc.add('nightDual', night);
  if (pic > 0) acc.add('nightPic', night);
  for (const [key, hours] of Object.entries(byAircraft(entry, aircraft))) acc.add(key, hours);
}

function addFlight(acc, flight, book) {
  addHours(acc, flight, findAircraft(book, flight.aircraftId));
  acc.add('flights', isFlight(flight) ? 1 : 0);
  acc.add('dayLdg', flight.dayLdg);
  if (flight.night > 0) acc.add('nightLdg', flight.nightLdg);
  acc.add('landings', flight.dayLdg);
  acc.add('landings', flight.nightLdg);
  acc.add('approaches', flight.approaches);
  if (flight.night > 0 && flight.pic > 0) acc.add('nightLdgPic', flight.nightLdg);

  const { isXc, xc, xcUnknown } = derive(flight, book);
  if (xcUnknown) acc.add('xcUnknownLegs', 1);
  acc.add('xc', xc);
  if (isXc) {
    acc.add('xcDual', flight.dual);
    acc.add('xcSolo', soloHours(flight));
    acc.add('xcPic', flight.pic);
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
    device: { total: device.total, simInst: device.simInst },
  };
}
