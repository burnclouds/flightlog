// What the pilot may do on a given day, worked out from flights and dates. No DOM or storage.
// Nothing is reported as current unless the recorded data shows it. Prior experience is never
// read: it has no dates to count from.

import { isFlight } from './model.js';

const DAY_MS = 86400000;
const EXPIRING_DAYS = 30;
const PASSENGER_DAYS = 90;
const LANDINGS_NEEDED = 3;
const APPROACHES_NEEDED = 6;
const AIRPLANES = ['SEL', 'MEL', 'SES', 'MES'];
const ASSUMED = ' Assumes each logged landing was a takeoff and landing flown by you as sole manipulator.';
// Where instrument experience may count toward airplane currency. A simulator counts (14 CFR
// 61.57(c)(2)); that it is an approved device is not recorded, so the detail says it must be.
const INSTRUMENT = [...AIRPLANES, 'SIM'];

const parts = date => date.split('-').map(Number);
// Month is 1 to 12; day and month may overflow, as in Date.UTC.
const iso = (year, month, day) => new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);

function isDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && iso(...parts(value)) === value;
}

function addDays(date, days) {
  const [y, m, d] = parts(date);
  return iso(y, m, d + days);
}

// The last day of the month that is the given number of months after the month of date.
function endOfMonth(date, months) {
  const [y, m] = parts(date);
  return iso(y, m + months + 1, 0);
}

// Same day of the month, or the last day of a shorter month.
function monthsBefore(date, months) {
  const [y, m, d] = parts(date);
  const sameDay = iso(y, m - months, d);
  const lastDay = iso(y, m - months + 1, 0);
  return sameDay < lastDay ? sameDay : lastDay;
}

const item = (key, label, status, until, detail) => ({ key, label, status, until, detail });

// until is itself a valid day.
function dated(key, label, until, today, detail) {
  let status = 'current';
  if (until < today) status = 'expired';
  else if (until <= addDays(today, EXPIRING_DAYS)) status = 'expiring';
  return item(key, label, status, until, detail);
}

const unknown = (key, label, detail) => item(key, label, 'unknown', null, detail);

const count = value => (Number.isFinite(value) && value > 0 ? value : 0);
const recorded = value => value !== null && value !== undefined;

// The last day of passenger currency, or null with fewer than three landings. Flights are newest first.
function landingsUntil(flights, landings) {
  let sum = 0;
  for (const f of flights) {
    sum += landings(f);
    if (sum >= LANDINGS_NEEDED) return addDays(f.date, PASSENGER_DAYS);
  }
  return null;
}

const allLandings = f => count(f.dayLdg) + count(f.nightLdg);
const provenFullStops = f => Math.min(count(f.nightFullStop), count(f.nightLdg));
const possibleFullStops = f => (recorded(f.nightFullStop) ? provenFullStops(f) : count(f.nightLdg));

function landingItem(key, label, until, today, detail) {
  return until ? dated(key, label, until, today, detail)
    : item(key, label, 'expired', null, `Fewer than 3 landings recorded. ${detail}`);
}

function nightItem(key, label, flights, today, detail) {
  const proven = landingsUntil(flights, provenFullStops);
  const possible = landingsUntil(flights, possibleFullStops);
  if ((!proven || proven < today) && possible >= today) {
    return unknown(key, label, `Night full stops are not recorded on some flights. ${detail}`);
  }
  return landingItem(key, label, proven, today, detail);
}

function passengerItems(flown, today) {
  const since = monthsBefore(today, 24);
  const items = [];
  for (const category of AIRPLANES) {
    const inClass = flown.filter(({ aircraft }) => aircraft?.category === category);
    const recent = inClass.filter(({ flight }) => flight.date >= since);
    if (!recent.length) continue;
    const flights = inClass.map(({ flight }) => flight);
    const tailwheel = recent.some(({ aircraft }) => aircraft.tw);
    const note = `${ASSUMED} Covers nosewheel airplanes only: tailwheel needs the full-stop tailwheel rows.`;

    items.push(landingItem(`passengers:${category}`, `Passengers ${category}`,
      landingsUntil(flights, allLandings), today, `3 landings in 90 days.${note}`));
    items.push(nightItem(`night:${category}`, `Night passengers ${category}`,
      flights, today, `3 full-stop night landings in 90 days.${note}`));

    if (tailwheel) {
      const twFlights = inClass.filter(({ aircraft }) => aircraft.tw).map(({ flight }) => flight);
      items.push(unknown(`passengers:${category}-TW`, `Passengers ${category} tailwheel`,
        `Tailwheel needs full-stop landings, which are not recorded for day landings.${ASSUMED}`));
      items.push(nightItem(`night:${category}-TW`, `Night passengers ${category} tailwheel`,
        twFlights, today, `3 full-stop night landings in tailwheel airplanes in 90 days.${ASSUMED}`));
    }
  }
  return items;
}

// The last day of instrument currency given only what happened up to asOf, or null if never met.
// With assume, unrecorded holding and tracking are taken as done.
function instrumentUntil(events, asOf, assume) {
  const past = events.filter(e => e.date <= asOf);
  const done = value => value === true || (assume && !recorded(value));
  const holding = past.find(e => done(e.holding));
  const tracking = past.find(e => done(e.tracking));
  let approaches = 0;
  let sixth = null;
  for (const e of past) {
    approaches += count(e.approaches);
    if (approaches >= APPROACHES_NEEDED) {
      sixth = e;
      break;
    }
  }
  if (!holding || !tracking || !sixth) return null;
  return endOfMonth([holding.date, tracking.date, sixth.date].sort()[0], 6);
}

// The first lapse of more than 6 calendar months that no IPC has cleared, or else the last cleared one,
// or null. Only an IPC restores currency after such a lapse. A gap before the pilot was first current
// is not a lapse.
// With assume, history is read as generously as possible, so that a lapse found is one the data really
// shows. Without it, only the first currency is read that way and later currency must be proven, so
// that a lapse found is one the data cannot rule out. confirmed is a date on which the pilot says they
// were current: it ends any lapse before it.
function longLapse(events, { ipcDate, today, assume, confirmed = '' }) {
  let currentTo = '';
  let lapse = null;
  // Oldest first, ending with today, which closes a gap that is still open.
  const dates = [...events.map(e => e.date), ...(confirmed ? [confirmed] : [])].sort();
  for (const date of [...dates, today]) {
    if (date === confirmed) {
      lapse = null;
      // Currency always runs to a month end, so being current on a date means at least to that one.
      const atLeast = endOfMonth(confirmed, 0);
      if (atLeast > currentTo) currentTo = atLeast;
    }
    const until = instrumentUntil(events, date, assume || !currentTo);
    const open = lapse && !(ipcDate >= lapse.ipcFrom);
    if (!open && currentTo && date > endOfMonth(currentTo, 6)) {
      lapse = { after: currentTo, ipcFrom: addDays(endOfMonth(currentTo, 6), 1) };
    }
    if (until >= date && until > currentTo) currentTo = until;
  }
  return lapse && !(ipcDate >= lapse.ipcFrom) ? lapse : null;
}

const DEVICE_NOTE = ' This relies on simulator sessions: each device must be an FAA-approved FFS, FTD or ATD '
  + 'for the airplane category.';

function judgeInstrument(events, ipcDate, confirmed, today) {
  const key = 'instrument';
  const label = 'Instrument';
  const rule = '6 approaches, holding and tracking in 6 calendar months, or an IPC. '
    + 'Assumes no lapse before the first recorded currency.';
  const lapse = longLapse(events, { ipcDate, today, assume: true });
  if (lapse) {
    return item(key, label, 'ipc', null, `Currency lapsed after ${lapse.after}, and an IPC has been required `
      + `since ${lapse.ipcFrom}. Entering the IPC date in the profile clears this.`);
  }
  const doubt = longLapse(events, { ipcDate, today, assume: false, confirmed });
  if (doubt) {
    return unknown(key, label, `Currency cannot be proven to have continued after ${doubt.after}: holding or `
      + 'tracking is not recorded. An IPC is required if it did lapse. '
      + 'In the profile, enter an IPC date, or confirm a date on which you were instrument current.');
  }
  const proven = instrumentUntil(events, today, false);
  if (proven >= today) return dated(key, label, proven, today, rule);
  const unrecorded = 'Holding or tracking is not recorded on some flights.';
  if (instrumentUntil(events, today, true) >= today) return unknown(key, label, unrecorded);

  // The six month ends before this month: currency on any of them means no IPC is needed yet.
  const monthEnds = [1, 2, 3, 4, 5, 6].map(back => endOfMonth(today, -back));
  const currentAt = assume => monthEnds.map(end => [end, instrumentUntil(events, end, assume)])
    .find(([end, until]) => until >= end)?.[1];
  const lapsed = currentAt(false);
  if (lapsed) return item(key, label, 'expired', lapsed, 'Lapsed. Currency can still be regained without an IPC.');
  if (currentAt(true)) return unknown(key, label, unrecorded);
  return item(key, label, 'ipc', null, 'Not current for more than 6 calendar months: an IPC is needed.');
}

function instrumentItem(flown, ipcDate, confirmed, today) {
  const events = flown.filter(({ aircraft }) => INSTRUMENT.includes(aircraft?.category))
    .map(({ flight: { date, approaches, holding, tracking }, aircraft }) => (
      { date, approaches, holding, tracking, device: aircraft.category === 'SIM' }
    ));
  if (ipcDate) {
    events.push({ date: ipcDate, approaches: APPROACHES_NEEDED, holding: true, tracking: true });
  }
  events.sort((a, b) => b.date.localeCompare(a.date));

  const judged = judgeInstrument(events, ipcDate, confirmed, today);
  const aloft = judgeInstrument(events.filter(e => !e.device), ipcDate, confirmed, today);
  if (judged.status === aloft.status && judged.until === aloft.until) return judged;
  return { ...judged, detail: judged.detail + DEVICE_NOTE };
}

// A date that records something done, so it cannot be in the future.
const happened = (value, today) => isDate(value) && value <= today;

function monthsItem(key, label, date, months, today, detail) {
  return happened(date, today) ? dated(key, label, endOfMonth(date, months), today, detail)
    : unknown(key, label, 'The date is missing, invalid or in the future.');
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December'];

// Flight instructor recent experience (14 CFR 61.197, 61.199): the certificate does not expire, but
// instructing stops after this month. A date entered by the pilot always wins over one worked out.
function cfiItem({ cfiExpires, cfiRenewedDate }, today) {
  const key = 'cfi';
  const label = 'CFI recent experience';
  let until = null;
  if (isDate(cfiExpires)) until = endOfMonth(cfiExpires, 0);
  else if (!cfiExpires && happened(cfiRenewedDate, today)) until = endOfMonth(cfiRenewedDate, 24);
  if (!until) return unknown(key, label, 'The current-through date or last renewal date is missing or invalid.');

  const reinstateUntil = endOfMonth(until, 3);
  if (today > reinstateUntil) {
    return dated(key, label, until, today, 'Lapsed. A practical test is needed to reinstate.');
  }
  if (today > until) {
    return dated(key, label, until, today, 'Lapsed. No instructing. A FIRC and FAA application can reinstate you '
      + `through ${reinstateUntil}.`);
  }
  const [year, month] = parts(until);
  // Three months before, counted from the first so that a short month cannot shift it.
  const [fromYear, fromMonth] = parts(iso(year, month - 3, 1));
  return dated(key, label, until, today, `Current through ${until}. Renew from ${MONTH_NAMES[fromMonth - 1]} `
    + `${fromYear} to keep ${MONTH_NAMES[month - 1]}.`);
}

function medicalItem({ birthDate, medicalDate, medicalClass }, today) {
  const key = 'medical';
  const label = 'Medical';
  if (/basic/i.test(medicalClass ?? '')) return unknown(key, label, 'BasicMed rules are not supported.');
  if (!happened(birthDate, today) || !happened(medicalDate, today)) {
    return unknown(key, label, 'The birth date or exam date is missing, invalid or in the future.');
  }
  // Compared as text, so a 29 February birthday needs no special case.
  const fortieth = `${Number(birthDate.slice(0, 4)) + 40}${birthDate.slice(4)}`;
  return monthsItem(key, label, medicalDate, medicalDate < fortieth ? 60 : 24, today,
    'Third-class privileges only.');
}

export function currency(book, today) {
  if (!isDate(today)) throw new Error('currency needs today as YYYY-MM-DD.');
  const aircraftById = new Map(book.aircraft.map(a => [a.id, a]));
  // Newest first. Flights without a real date, or dated after today, count for nothing.
  const flown = book.flights.filter(f => isFlight(f) && happened(f.date, today))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(flight => ({ flight, aircraft: aircraftById.get(flight.aircraftId) }));
  const { pilot } = book;

  const items = [
    ...passengerItems(flown, today),
    instrumentItem(flown, happened(pilot.ipcDate, today) ? pilot.ipcDate : '',
      happened(pilot.instrumentConfirmedDate, today) ? pilot.instrumentConfirmedDate : '', today),
    monthsItem('flightReview', 'Flight review', pilot.flightReviewDate, 24, today, '24 calendar months.'),
    medicalItem(pilot, today),
    cfiItem(pilot, today),
  ];
  for (const a of book.aircraft) {
    if (a.category === 'SIM' || !(a.annualDate || a.ifrCertDate)) continue;
    items.push(monthsItem(`annual:${a.tail}`, `Annual ${a.tail}`, a.annualDate, 12, today, '12 calendar months.'));
    items.push(monthsItem(`ifrCert:${a.tail}`, `IFR certification ${a.tail}`, a.ifrCertDate, 24, today,
      '24 calendar months.'));
  }
  return items;
}
