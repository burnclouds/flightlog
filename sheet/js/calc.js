// Totals and FAA 8710 figures, defined as the owner's spreadsheet defines them, except for solo, the night figures
// by role (no more than the night or the role) and the cross-country role figures. See soloHours for solo.
// Hours stay at full precision; rounding is for display only.

import { findAirport, isFlight, localToday } from './model.js';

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
  const isXc = !sim && distance !== null && distance > XC_MINIMUM_NM;
  return {
    distance,
    isXc,
    xc: isXc ? flight.total ?? 0 : 0,
    xcUnknown: !sim && distance === null,
    ...byAircraft(flight, aircraft),
  };
}

export const FULL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/;
// The same, with parts of a second allowed. Not for telling imported entries apart, which FULL_TIME does.
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;

// Hours from takeoff to landing, or null when the two times do not say.
export function airborne({ timeOff, timeOn }) {
  if (![timeOff, timeOn].every(time => MOMENT.test(String(time ?? '')))) return null;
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

// Certificate names are free text. Sport, recreational and private certificates, then commercial and ATP, end solo;
// student, remote pilot and instructor certificates do not. PP-ASEL and the like are the usual short forms.
const EARLY_CERTIFICATE = /\b(sport|recreational|private|ppl)\b|\bpp[- ]?(asel|amel|ases|ames|rh)\b/i;
const LATER_CERTIFICATE = /\b(commercial|atp|airline transport|cpl|atpl)\b|\bcp[- ]?(asel|amel|ases|ames|rh)\b/i;
const INSTRUCTOR = /\b(instructor|cfii?|mei)\b/i;
const STUDENT = /\bstudent\b/i;
// Not a pilot certificate, whatever else the name says.
const OTHER = /\b(remote|uas|drone|107|ground|ctp)\b/i;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_NUMBERS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthOf = name => MONTH_NUMBERS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
// The ways a date is commonly written, each giving [year, month, day].
const DATE_FORMS = [
  [/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, m => [m[1], m[2], m[3]]],
  [/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, m => [m[3], m[1], m[2]]],
  [/\b(\d{1,2})[ -]([A-Za-z]{3,9})\.?[ -](\d{4})\b/g, m => [m[3], monthOf(m[2]), m[1]]],
  [/\b([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})\b/g, m => [m[3], monthOf(m[1]), m[2]]],
];

function datesIn(text) {
  return DATE_FORMS.flatMap(([form, parts]) => [...String(text).matchAll(form)].flatMap(found => {
    const [year, month, day] = parts(found).map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? [date.toISOString().slice(0, 10)] : [];
  }));
}

// {date, doubts}: the earliest date of a pilot certificate, or null, and what leaves it in doubt.
export function firstCertificate(pilot, today = localToday()) {
  const found = [];
  const doubts = [];
  let undatedEarly = false;
  for (const [name, value] of Object.entries(pilot?.certificates ?? {})) {
    const early = EARLY_CERTIFICATE.test(name);
    const flying = early || LATER_CERTIFICATE.test(name);
    const instructor = INSTRUCTOR.test(name);
    if (!flying) {
      if (!instructor && !STUDENT.test(name) && !OTHER.test(name)) doubts.push(`“${name}” is not recognised`);
      continue;
    }
    if (OTHER.test(name) && !instructor) continue;
    if (instructor || STUDENT.test(name)) {
      doubts.push(`“${name}” mixes pilot and instructor or student words, so it is not counted`);
      continue;
    }
    const dates = [...new Set(datesIn(`${name} ${typeof value === 'string' ? value : ''}`))].sort();
    if (!dates.length) {
      doubts.push(`no date can be read for “${name}”`);
      undatedEarly ||= early;
      continue;
    }
    if (dates.length > 1) doubts.push(`“${name}” has more than one date, so the earliest is used`);
    if (dates[0] > today) doubts.push(`“${name}” is dated in the future`);
    found.push({ date: dates[0], early });
  }
  const date = found.map(one => one.date).sort()[0] ?? null;
  // Commercial and ATP follow an earlier certificate, which is the one that ended solo.
  if (date && !undatedEarly && !found.some(one => one.early && one.date === date)) {
    doubts.push('no Sport, Recreational or Private certificate is listed before your Commercial or ATP one');
  }
  return { date, doubts };
}

const named = text => typeof text === 'string' && text.trim() !== '';
// A crew row with a name is somebody else, but for the pilot's own as PIC.
const crewAboard = crew => Array.isArray(crew)
  && crew.some(person => named(person?.name) && !/^\s*pic\s*$/i.test(person.role ?? ''));

// A name listed, or hours that take a second person, means someone else was aboard.
function alone(entry) {
  const names = [entry.passengers, entry.studentIds, entry.instructorIds, entry.safetyPilotIds];
  const shared = [entry.dual, entry.cfi, entry.safety, entry.sic, entry.simInst];
  return !names.some(list => list?.length) && !shared.some(hours => hours > 0)
    && !named(entry.studentName) && !named(entry.instructorName) && !crewAboard(entry.crew);
}

function soloBefore(entry, aircraft, first, single) {
  // A simulator is no aircraft.
  if (aircraft?.category === 'SIM') return 0;
  if (single) return alone(entry) && (!first || (ISO_DATE.test(entry.date ?? '') && entry.date < first)) ? entry.total ?? 0 : 0;
  const { total = 0, dual = 0, sic = 0, safety = 0, solo = 0 } = entry;
  // The rounding clears binary residue, as in 1.1 - 0.7 - 0.4.
  return Math.min(solo, Math.max(0, Math.round((total - dual - sic - safety) * 1e9) / 1e9));
}

// A flight is solo in full or not at all: the pilot was the only one aboard, and it was before the first pilot
// certificate. With no certificate date every flight alone counts, and the screens say so. An entry that is not one
// flight (prior experience, or a correction) counts only the solo typed on it.
export function soloHours(entry, aircraft, book, single = isFlight(entry)) {
  return soloBefore(entry, aircraft, firstCertificate(book.pilot).date, single);
}

// What flights and prior experience have in common: hours that need no date, route or landing.
function addHours(acc, entry, aircraft, first, single) {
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
  acc.add('solo', soloBefore(entry, aircraft, first, single));
  acc.add('pic', pic);
  acc.add('sic', entry.sic);
  acc.add('safety', entry.safety);
  acc.add('nightDual', Math.min(night, dual));
  acc.add('nightPic', Math.min(night, pic));
}

function addFlight(acc, flight, book, first) {
  addHours(acc, flight, findAircraft(book, flight.aircraftId), first, isFlight(flight));
  acc.add('approaches', flight.approaches);
  if (isSimulator(findAircraft(book, flight.aircraftId))) return;
  acc.add('flights', isFlight(flight) ? 1 : 0);
  acc.add('dayLdg', flight.dayLdg);
  acc.add('nightLdg', flight.nightLdg);
  acc.add('landings', flight.dayLdg);
  acc.add('landings', flight.nightLdg);
  if (flight.pic > 0) acc.add('nightLdgPic', flight.nightLdg);

  const { isXc, xc, xcUnknown } = derive(flight, book);
  if (xcUnknown) acc.add('xcUnknownLegs', 1);
  acc.add('xc', xc);
  // Each role adds its own hours, not the whole flight.
  if (isXc) {
    const solo = soloBefore(flight, findAircraft(book, flight.aircraftId), first, isFlight(flight));
    acc.add('xcDual', flight.dual);
    acc.add('xcSolo', solo);
    acc.add('xcPic', flight.pic);
    if (!flight.pic) {
      acc.add('xcDualNonPic', flight.dual);
      acc.add('xcSoloNonPic', solo);
    }
  }
}

export function totals(book, flights = book.flights, { prior = true } = {}) {
  const acc = sums(TOTAL_KEYS);
  const first = firstCertificate(book.pilot).date;
  for (const flight of flights) addFlight(acc, flight, book, first);
  if (prior) {
    for (const entry of book.prior) addHours(acc, entry, findAircraft(book, entry.aircraftId), first, false);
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
