// What the pilot may do on a given day, worked out from flights and dates. No DOM or storage.
// Nothing is reported as current unless the recorded data shows it, given the assumptions about
// landings that each item's rule states. Prior experience is never read: it has no dates to count from.

import { isFlight, holdingDone, trackingDone } from './model.js';
import { dateText } from './view.js';

const DAY_MS = 86400000;
const EXPIRING_DAYS = 30;
const PASSENGER_DAYS = 90;
const LANDINGS_NEEDED = 3;
const APPROACHES_NEEDED = 6;
const AIRPLANES = ['SEL', 'MEL', 'SES', 'MES'];
const ASSUMED = ' Assumes each logged landing was a takeoff and landing flown by you as sole manipulator.';
const ASSUMED_NIGHT = `${ASSUMED} Every night landing is taken as a full stop within the FAA night period, `
  + 'unless fewer are recorded as full stops.';
// Where instrument experience may count toward airplane currency. A simulator counts (14 CFR
// 61.57(c)(2)); that it is an approved device is not recorded, so the device condition says it must be.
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

// The words of an item, apart so that each place shows only its own: `note` is what a Summary card says about
// this status, `more` the rest about it (All currency and the window), `rule` the full rule and assumptions
// (All currency), `brief` the rule in one line (the window), `device` what a simulator session must have been.
const item = (key, label, status, until, { rule = '', brief = '', note = '', more = '', device = '' } = {}) => (
  { key, label, status, until, rule, brief, note, more, device });

// until is itself a valid day.
function dated(key, label, until, today, words) {
  let status = 'current';
  if (until < today) status = 'expired';
  else if (until <= addDays(today, EXPIRING_DAYS)) status = 'expiring';
  return item(key, label, status, until, words);
}

const unknown = (key, label, words) => item(key, label, 'unknown', null, words);

const count = value => (Number.isFinite(value) && value > 0 ? value : 0);
const recorded = value => value !== null && value !== undefined;

// The latest flights, newest first, that put three landings within 90 days of one another: each with what it
// supplies and the running count, and the last day of the currency they give. Null if none ever did.
function landingSet(flights, landings) {
  const counted = flights.map(flight => ({ flight, count: landings(flight) })).filter(row => row.count);
  for (let start = 0; start < counted.length; start += 1) {
    const rows = [];
    let running = 0;
    for (const row of counted.slice(start)) {
      running += row.count;
      rows.push({ ...row, running });
      if (running >= LANDINGS_NEEDED) break;
    }
    if (running < LANDINGS_NEEDED) break;
    const until = addDays(rows.at(-1).flight.date, PASSENGER_DAYS);
    if (until >= rows[0].flight.date) return { rows, until };
  }
  return null;
}

// The flights whose landings still count today.
function recentLandings(flights, landings, today) {
  let running = 0;
  return flights.filter(f => addDays(f.date, PASSENGER_DAYS) >= today && landings(f))
    .map(flight => {
      running += landings(flight);
      return { flight, count: landings(flight), running };
    });
}

// Landings still to be logged to be current on `date`, if nothing is logged before it.
const landingsNeeded = (flights, landings, date) => (
  Math.max(0, LANDINGS_NEEDED - (recentLandings(flights, landings, date).at(-1)?.running ?? 0)));

// What must be logged to be current, day by day from today, if nothing is logged: rows {from, to, need}, one
// each time the need changes, the last with no end. `dates` are the days on which it can change.
function outlook(today, dates, needOn) {
  const rows = [];
  for (const from of [...new Set([today, ...dates])].filter(date => date >= today).sort()) {
    const need = needOn(from);
    if (rows.length && JSON.stringify(rows.at(-1).need) === JSON.stringify(need)) continue;
    if (rows.length) rows.at(-1).to = addDays(from, -1);
    rows.push({ from, to: null, need });
  }
  return rows;
}

const allLandings = f => count(f.dayLdg) + count(f.nightLdg);
// Night landings are full stops unless a number is recorded. A recorded 0 means none was.
const nightFullStops = f => (
  recorded(f.nightFullStop) ? Math.min(count(f.nightFullStop), count(f.nightLdg)) : count(f.nightLdg));

// `count` says what a flight supplies. The item's basis holds the flights it rests on; with no set ever, it holds
// those that count today.
function landingItem(key, label, flights, count, today, words, about) {
  const set = landingSet(flights, count);
  const recent = recentLandings(flights, count, today);
  // A landing stops counting the day after its 90th.
  const plan = outlook(today, flights.filter(count).map(f => addDays(f.date, PASSENGER_DAYS + 1)), date => {
    const landings = landingsNeeded(flights, count, date);
    return landings ? { landings } : null;
  });
  const basis = {
    kind: 'landings', ...about, rows: set?.rows ?? recent, until: set?.until ?? null, plan,
    logTodayThrough: addDays(today, PASSENGER_DAYS),
  };
  if (set) return { ...dated(key, label, set.until, today, words), basis };
  const what = about.night ? 'full-stop night landings' : 'landings';
  const total = flights.reduce((sum, f) => sum + count(f), 0);
  const why = total < LANDINGS_NEEDED ? `Fewer than 3 ${what} recorded.`
    : `3 ${what} never recorded within 90 days.`;
  return { ...item(key, label, 'expired', null, { ...words, more: why }), basis };
}

// What the rows of a class count.
function countingRule({ category, night, tailwheel }) {
  const where = `${tailwheel ? 'tailwheel ' : ''}${category} airplanes`;
  const rule = night
    ? `Counts night landings in ${where} as full stops: the number under Night full stops, or all of them `
      + 'where that is blank. Day landings do not count.'
    : `Counts every day and night landing in ${where}${tailwheel ? '' : ', tailwheel ones included'}.`;
  return `${rule} Simulator landings do not count.`;
}

const LASTS = 'Current until 90 days after the earliest of the flights that supply the 3 most recent landings; '
  + 'flights more than 90 days apart are not counted together.';

function passengerItems(flown, today) {
  const since = monthsBefore(today, 24);
  const items = [];
  for (const category of AIRPLANES) {
    const inClass = flown.filter(({ aircraft }) => aircraft?.category === category);
    const recent = inClass.filter(({ flight }) => flight.date >= since);
    if (!recent.length) continue;
    const flights = inClass.map(({ flight }) => flight);
    const tailwheel = recent.some(({ aircraft }) => aircraft.tw);
    const noseOnly = ' Covers nosewheel airplanes only: tailwheel needs the full-stop tailwheel rows.';

    const day = { category, night: false, tailwheel: false };
    const night = { category, night: true, tailwheel: false };
    items.push(landingItem(`passengers:${category}`, `Passengers ${category}`, flights, allLandings, today, {
      rule: `3 landings in 90 days. ${LASTS} ${countingRule(day)}${ASSUMED}${noseOnly}`,
      brief: '3 takeoffs and landings in this class in 90 days.',
    }, day));
    items.push(landingItem(`night:${category}`, `Night passengers ${category}`, flights, nightFullStops, today, {
      rule: `3 full-stop night landings in 90 days. ${LASTS} ${countingRule(night)}${ASSUMED_NIGHT}${noseOnly}`,
      brief: '3 full-stop night landings in this class in 90 days.',
    }, night));

    if (tailwheel) {
      const twFlights = inClass.filter(({ aircraft }) => aircraft.tw).map(({ flight }) => flight);
      const twNight = { ...night, tailwheel: true };
      items.push(unknown(`passengers:${category}-TW`, `Passengers ${category} tailwheel`, {
        rule: `3 full-stop landings in tailwheel airplanes in 90 days.${ASSUMED}`,
        note: 'Tailwheel needs full-stop landings, which are not recorded for day landings.',
      }));
      items.push(landingItem(`night:${category}-TW`, `Night passengers ${category} tailwheel`, twFlights,
        nightFullStops, today, {
          rule: `3 full-stop night landings in tailwheel airplanes in 90 days. ${LASTS} ${countingRule(twNight)}`
            + ASSUMED_NIGHT,
          brief: '3 full-stop night landings in tailwheel airplanes of this class in 90 days.',
        }, twNight));
    }
  }
  return items;
}

// Instrument currency given only what happened up to asOf, or null if never met: the events that supply the
// holding, the tracking and the approaches back to the sixth; `oldest`, the date of the oldest of them; and
// `until`, its last day.
function instrumentUntil(events, asOf) {
  const past = events.filter(e => e.date <= asOf);
  const holding = past.find(e => e.holding);
  const tracking = past.find(e => e.tracking);
  const approaches = [];
  let running = 0;
  for (const e of past) {
    if (!count(e.approaches)) continue;
    running += count(e.approaches);
    approaches.push({ ...e, count: count(e.approaches), running });
    if (running >= APPROACHES_NEEDED) break;
  }
  if (!holding || !tracking || running < APPROACHES_NEEDED) return null;
  const oldest = [holding.date, tracking.date, approaches.at(-1).date].sort()[0];
  return { oldest, until: endOfMonth(oldest, 6), holding, tracking, approaches };
}

// What the 6 calendar months up to `today` still lack.
function instrumentShortfall(events, today) {
  const recent = events.filter(e => e.date <= today && endOfMonth(e.date, 6) >= today);
  const done = recent.reduce((sum, e) => sum + count(e.approaches), 0);
  return {
    approaches: Math.max(0, APPROACHES_NEEDED - done), holding: !recent.some(e => e.holding),
    tracking: !recent.some(e => e.tracking),
  };
}

// The first lapse of more than 6 calendar months that no IPC has cleared, or else the last cleared one,
// or null. Only an IPC restores currency after such a lapse. A gap before the pilot was first current
// is not a lapse.
function longLapse(events, { ipcDate, today }) {
  let currentTo = '';
  let currentSet = null;
  let lapse = null;
  // Oldest first, ending with today, which closes a gap that is still open.
  const dates = events.map(e => e.date).sort();
  for (const date of [...dates, today]) {
    const met = instrumentUntil(events, date);
    const open = lapse && !(ipcDate >= lapse.ipcFrom);
    if (!open && currentTo && date > endOfMonth(currentTo, 6)) {
      lapse = { after: currentTo, set: currentSet, ipcFrom: addDays(endOfMonth(currentTo, 6), 1) };
    }
    // Equal expiry: the later set wins, so it is the most recent one that was in force.
    if (met && met.until >= date && met.until >= currentTo) {
      currentTo = met.until;
      currentSet = met;
    }
  }
  return lapse && !(ipcDate >= lapse.ipcFrom) ? lapse : null;
}

const DEVICE_NOTE = 'This relies on simulator sessions: each device must be an FAA-approved FFS, FTD or ATD '
  + 'for the airplane category.';

// Said where only what is still to be logged rests on a simulator, and not today's currency.
const DEVICE_PLAN_NOTE = 'What you still need to log counts simulator sessions: each device must be an '
  + 'FAA-approved FFS, FTD or ATD for the airplane category.';

// Said wherever the logbook shows no instrument currency, so cannot tell that an IPC is due.
const EARLIER_LAPSE_NOTE = 'If you were instrument current before and that ended more than 6 calendar '
  + 'months ago, only an IPC will do.';

const HOLDING_NOTE = ' Holding counts only on flights where Holding done is ticked.';

const INSTRUMENT_RULE = '6 approaches, holding and tracking in 6 calendar months, or an IPC. Tracking is counted '
  + 'for any flight with an approach or a hold.' + HOLDING_NOTE + ' Current through the end of the sixth calendar '
  + 'month after the earliest of the holding, tracking and sixth-approach dates. An IPC is needed once currency has '
  + 'lapsed for more than 6 calendar months with no later IPC. Simulator approaches, holding and tracking count '
  + '(14 CFR 61.57(c)(2)); whether a device is approved is not recorded. Assumes no lapse before the first '
  + 'recorded currency.';
const INSTRUMENT_BRIEF = '6 approaches, holding and course tracking in 6 calendar months, or an IPC.';

// lastCurrent is the last day the log shows the pilot instrument current (or will, if current now), and
// oldest the date of the oldest item that currency rests on. Both are null if never current. The basis holds
// the events of that currency, and whether an uncleared lapse calls for an IPC.
function judgeInstrument(events, ipcDate, today) {
  const key = 'instrument';
  const label = 'Instrument';
  const words = { rule: INSTRUMENT_RULE, brief: INSTRUMENT_BRIEF };
  const lapse = longLapse(events, { ipcDate, today });
  const judged = (found, lastCurrent, set, lapsedLong = false) => ({
    ...found, lastCurrent, oldest: set?.oldest ?? null, basis: { kind: 'instrument', set, lapsed: lapsedLong },
  });
  if (lapse) {
    const more = `Currency lapsed after ${dateText(lapse.after)}, and an IPC has been required since `
      + `${dateText(lapse.ipcFrom)}. Entering the IPC date in the profile clears this.`;
    return judged(item(key, label, 'ipc', null, { ...words, more }), lapse.after, lapse.set, true);
  }
  const met = instrumentUntil(events, today);
  if (met && met.until >= today) {
    return judged(dated(key, label, met.until, today, words), met.until, met);
  }

  // The six month ends before this month: currency on any of them means no IPC is needed yet.
  const monthEnds = [1, 2, 3, 4, 5, 6].map(back => endOfMonth(today, -back));
  const lapsed = monthEnds.map(end => [end, instrumentUntil(events, end)])
    .find(([end, last]) => last && last.until >= end)?.[1];
  if (lapsed) {
    const more = 'Lapsed. Currency can still be regained without an IPC.';
    return judged(item(key, label, 'expired', lapsed.until, { ...words, more }), lapsed.until, lapsed);
  }
  // Never current in the log: any currency that ended longer ago is a lapse, above. So nothing shows that an
  // IPC is called for, or that the pilot was ever current.
  return judged(unknown(key, label, {
    ...words,
    note: `The logbook does not show you ever being instrument current. ${EARLIER_LAPSE_NOTE}`,
    more: 'Log what is missing, or enter an IPC date in the profile.',
  }), null, null);
}

// The rows of outlook for instrument currency, from the judgement made today. Flights age by calendar month, so
// the need changes only when a month runs out. An IPC is needed once 6 calendar months have passed since the
// last day of currency; a pilot never shown current has no such day.
function instrumentOutlook(events, judged, today) {
  if (judged.basis.lapsed) return [{ from: today, to: null, need: { ipc: true } }];
  const last = judged.lastCurrent && endOfMonth(judged.lastCurrent, 6);
  const dates = events.map(e => addDays(endOfMonth(e.date, 6), 1)).filter(date => !last || date <= last);
  if (last) dates.push(addDays(last, 1));
  return outlook(today, dates, date => {
    if (last && date > last) return { ipc: true };
    const { approaches, holding, tracking } = instrumentShortfall(events, date);
    return approaches || holding || tracking ? { approaches, holding, tracking } : null;
  });
}

function instrumentItem(flown, ipcDate, today) {
  const events = flown.filter(({ aircraft }) => INSTRUMENT.includes(aircraft?.category))
    .map(({ flight, aircraft }) => ({
      date: flight.date, approaches: flight.approaches, holding: holdingDone(flight), tracking: trackingDone(flight),
      device: aircraft.category === 'SIM', ipc: false, flight,
    }));
  if (ipcDate) {
    events.push({
      date: ipcDate, approaches: APPROACHES_NEEDED, holding: true, tracking: true, device: false, ipc: true,
    });
  }
  events.sort((a, b) => b.date.localeCompare(a.date));

  const real = events.filter(e => !e.device);
  const judged = judgeInstrument(events, ipcDate, today);
  const aloft = judgeInstrument(real, ipcDate, today);
  const plan = instrumentOutlook(events, judged, today);
  // The facts row and the item's device condition depend on the simulator separately: one on the oldest item's
  // date, the other on the status and the days of currency.
  const found = {
    ...judged, oldestDevice: judged.oldest !== aloft.oldest,
    basis: { ...judged.basis, plan, logTodayThrough: endOfMonth(today, 6) },
  };
  if (judged.lastCurrent !== aloft.lastCurrent || judged.status !== aloft.status || judged.until !== aloft.until) {
    return { ...found, device: DEVICE_NOTE };
  }
  if (JSON.stringify(plan) === JSON.stringify(instrumentOutlook(real, aloft, today))) return found;
  return { ...found, device: DEVICE_PLAN_NOTE };
}

// A date that records something done, so it cannot be in the future.
const happened = (value, today) => isDate(value) && value <= today;

function monthsItem(key, label, date, months, today, words) {
  return happened(date, today) ? dated(key, label, endOfMonth(date, months), today, words)
    : unknown(key, label, { rule: words.rule, note: 'The date is missing, invalid or in the future.' });
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December'];

const CFI_RULE = 'The certificate does not expire, but instructing stops after the current-through month '
  + '(14 CFR 61.197, 61.199). A date within a month counts to the end of it. A current-through date you enter wins; '
  + 'if it is blank, it is the end of the 24th calendar month after the last renewal month. Renewing in the 3 months '
  + 'before the month runs out keeps the same month, so after an early renewal enter the date yourself: the one '
  + 'worked out can be up to 3 months too early. After it lapses, a FIRC and an FAA application can reinstate you '
  + 'for 3 calendar months; after that a practical test is needed.';

// Flight instructor recent experience (14 CFR 61.197, 61.199): the certificate does not expire, but
// instructing stops after this month. A date entered by the pilot always wins over one worked out.
function cfiItem({ cfiExpires, cfiRenewedDate }, today) {
  const key = 'cfi';
  const label = 'CFI recent experience';
  const rule = CFI_RULE;
  let until = null;
  if (isDate(cfiExpires)) until = endOfMonth(cfiExpires, 0);
  else if (!cfiExpires && happened(cfiRenewedDate, today)) until = endOfMonth(cfiRenewedDate, 24);
  if (!until) {
    return unknown(key, label, { rule, note: 'The current-through date or last renewal date is missing or invalid.' });
  }
  const judged = note => dated(key, label, until, today, { rule, note });

  const reinstateUntil = endOfMonth(until, 3);
  if (today > reinstateUntil) return judged('Lapsed. A practical test is needed to reinstate.');
  if (today > until) {
    return judged('Lapsed. No instructing. A FIRC and FAA application can reinstate you '
      + `through ${dateText(reinstateUntil)}.`);
  }
  const [year, month] = parts(until);
  // Three months before, counted from the first so that a short month cannot shift it.
  const [fromYear, fromMonth] = parts(iso(year, month - 3, 1));
  return judged(`Renew from ${MONTH_NAMES[fromMonth - 1]} ${fromYear} to keep ${MONTH_NAMES[month - 1]}.`);
}

const MEDICAL_RULE = 'To the end of the month 60 months after the exam if you were under 40 on the exam date, '
  + 'otherwise 24 months after. Third-class privileges only. BasicMed is not checked.';

function medicalItem({ birthDate, medicalDate, medicalClass }, today) {
  const key = 'medical';
  const label = 'Medical';
  const rule = MEDICAL_RULE;
  if (/basic/i.test(medicalClass ?? '')) return unknown(key, label, { rule, note: 'BasicMed rules are not supported.' });
  if (!happened(birthDate, today) || !happened(medicalDate, today)) {
    return unknown(key, label, { rule, note: 'The birth date or exam date is missing, invalid or in the future.' });
  }
  // Compared as text, so a 29 February birthday needs no special case.
  const fortieth = `${Number(birthDate.slice(0, 4)) + 40}${birthDate.slice(4)}`;
  return monthsItem(key, label, medicalDate, medicalDate < fortieth ? 60 : 24, today,
    { rule, note: 'Third-class privileges only.' });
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
    instrumentItem(flown, happened(pilot.ipcDate, today) ? pilot.ipcDate : '', today),
    monthsItem('flightReview', 'Flight review', pilot.flightReviewDate, 24, today,
      { rule: '24 calendar months from the date of your last flight review, to the end of that month.' }),
    medicalItem(pilot, today),
    cfiItem(pilot, today),
  ];
  for (const a of book.aircraft) {
    if (a.category === 'SIM' || !(a.annualDate || a.ifrCertDate)) continue;
    items.push(monthsItem(`annual:${a.tail}`, `Annual ${a.tail}`, a.annualDate, 12, today,
      { rule: '12 calendar months from the annual inspection date, to the end of that month.' }));
    items.push(monthsItem(`ifrCert:${a.tail}`, `IFR certification ${a.tail}`, a.ifrCertDate, 24, today,
      { rule: '24 calendar months from the IFR certification date, to the end of that month.' }));
  }
  return items;
}
