// The newer optional fields of a flight as form text and back. No DOM or storage.
// A blank box means not recorded. When editing, only the text the pilot changed is written.
// The lists and maps of fields.js are not here.

import { parseHours, findAirport } from './model.js';
import { labelOf } from './labels.js';
import { code } from './flightform.js';
import { toZone, fromZone, instants, isoOf, zoneName, knownZone } from './zones.js';

// Named as everywhere else in the app.
const of = kind => key => ({ key, label: labelOf(key), kind });
const number = of('number');
const text = of('text');
const time = of('time');
const flag = of('flag');
const long = of('long');

const group = (id, title, ...fields) => ({ id, title, fields });

// In the order of the flight form.
export const GROUPS = [
  group('route', 'Route and times',
    text('route'), number('legs'), number('distance'), time('timeOut'), time('timeOff'), time('timeOn'),
    time('timeIn'), time('etd'), number('ete'), time('onDuty'), time('offDuty')),
  group('meters', 'Meters',
    number('hobbsOut'), number('hobbsIn'), number('tachOut'), number('tachIn')),
  group('takeoffs', 'Takeoffs & landings',
    number('dayTo'), number('nightTo'), number('dayTowerTo'), number('dayFullStop'), number('dayTouchGo'),
    number('dayTowerFullStop')),
  group('night', 'Night',
    number('nvg'), number('nvgOps')),
  group('instrument', 'Instrument',
    number('ifr'), number('holds')),
  group('received', 'Instruction received',
    text('instructorName'), text('instructorCert'), text('instructorCertExpires'), long('instructorNotes'),
    number('groundReceived')),
  group('instructing', 'Instructing',
    text('studentName'), number('groundGiven')),
  group('sic', 'SIC and safety pilot',
    number('picus'), flag('multiPilot'), number('examiner'), text('picName')),
  // Holds only the people table, which is a list.
  group('people', 'People on board'),
  group('events', 'Events',
    flag('flightReview'), flag('ipc'), flag('checkride'), flag('faa6158'), flag('nvgProficiency')),
  group('fuel', 'Fuel, oil, expenses',
    number('fuel'), number('fuelPlanned'), number('fuelRemaining'), number('fuelIn'), number('fuelOut'),
    number('fuelAdded'), number('oilLevel'), number('oilAdded'), number('expenses')),
  group('performance', 'Performance',
    number('maxAltitude'), number('avgSpeed'), number('maxSpeed'), number('simTime')),
  group('other', 'Other',
    text('operator'), long('squawks')),
];

// The extra details of an aircraft, for its own form.
export const AIRCRAFT_GROUP = group('more', 'More details',
  text('typeCode'), text('make'), number('year'), text('engineType'), number('engineCount'),
  flag('complex'), flag('taa'), flag('pressurized'), flag('efis'),
  flag('military'), flag('large'), flag('faaTypeRating'),
  text('easaCategory'), text('easaClass'), flag('easaTypeRating'), flag('easaComplex'), flag('easaHp'),
  text('tccaCategory'), text('tccaClass'), flag('tccaComplex'), flag('tccaHp'),
  text('faaSimType'), text('easaSimType'), text('tccaSimType'), text('operator'), number('costPerHour'));

const FIELDS = GROUPS.flatMap(g => g.fields);
const TIMES = FIELDS.filter(f => f.kind === 'time').map(f => f.key);
const WHOLE = new Set(['legs', 'dayTo', 'nightTo', 'dayTowerTo', 'dayFullStop', 'dayTouchGo', 'dayTowerFullStop',
  'nvgOps', 'holds', 'year', 'engineCount']);
// Those the Garmin import takes below zero too: an airport can be below sea level, an expense a credit.
export const SIGNED = new Set(['maxAltitude', 'expenses']);
// "5,500" may mean five thousand five hundred: refused rather than read as 5.5.
const THOUSANDS = /^-?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/;

// Shown to two decimals. The stored value stays as it is unless the pilot changes the text.
export const TWO_DECIMALS = new Set(['distance', 'maxAltitude', 'avgSpeed', 'maxSpeed']);

const STORED = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:\d{2}(\.\d+)?)?Z$/;

// A stored full date and time as {at, date, hhmm, seconds}, date and time as `zone` shows them, or null.
export function readStored(value, zone) {
  const found = STORED.exec(value ?? '');
  const shown = found && toZone(value, zone);
  return shown ? { ...shown, at: Date.parse(value), seconds: found[3] ?? ':00' } : null;
}

function shown(key, kind, value, zone) {
  if (TWO_DECIMALS.has(key) && Number.isFinite(value)) return String(Math.round(value * 100) / 100);
  if (kind === 'flag') return value === true ? 'yes' : value === false ? 'no' : '';
  const written = String(value ?? '');
  return kind === 'time' ? readStored(written, zone)?.hhmm ?? written : written;
}

// Stored times show in `zone`; other text in a time field is UTC or unknown, and shows as it is.
export const detailValues = (flight, zone = 'UTC') => (
  Object.fromEntries(FIELDS.map(({ key, kind }) => [key, shown(key, kind, flight[key], knownZone(zone))])));

export const aircraftValues = (record = {}) => Object.fromEntries(
  AIRCRAFT_GROUP.fields.map(({ key, kind }) => [key, shown(key, kind, record[key])]));

// "14:00" of a time stored without a date, with or without seconds, or null.
const bareClock = stored => clock(String(stored ?? '').trim().replace(/^(\d{1,2}:\d{2}):[0-5]\d(\.\d+)?$/, '$1'));
// Such a time is UTC, whatever zone is shown.
export const isBare = stored => bareClock(stored) !== null;

export function timeLabel(key, zone = 'UTC', stored = '') {
  const named = isBare(stored) ? 'UTC' : knownZone(zone);
  return named === 'UTC' ? labelOf(key) : labelOf(key).replace('(UTC)', `(${zoneName(named)})`);
}

function parseNumber(key, written) {
  if (THOUSANDS.test(written)) return null;
  const below = SIGNED.has(key) && written.startsWith('-');
  const n = parseHours(below ? written.slice(1) : written);
  if (n === null || !Number.isFinite(n) || (WHOLE.has(key) && !Number.isSafeInteger(n))) return null;
  return below ? -n : n;
}

function numberProblem(key, written) {
  if (!SIGNED.has(key) && written.startsWith('-') && parseNumber(key, written.slice(1)) !== null) {
    return 'cannot be negative';
  }
  return WHOLE.has(key) ? 'is not a whole number' : 'is not a number, written without thousands separators';
}

const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const DAY = 24 * 60 * 60 * 1000;

// "7:05" as "07:05", or null.
function clock(written) {
  const found = CLOCK.exec(written);
  return found ? `${found[1].padStart(2, '0')}:${found[2]}` : null;
}

const isDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && !Number.isNaN(Date.parse(date));
const addDays = (date, days) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

// The UTC date of `hhmm` on a flight of `date`. `earlier` is the time before it, as "HH:MM" or a full
// date and time. Without one, the departure airport's longitude says whether it is still `date` there.
// '' when there is not enough to say.
export function utcDateFor(hhmm, { date, from, earlier }, book) {
  const time = clock(hhmm ?? '');
  if (!time) return '';
  const full = STORED.exec(earlier ?? '');
  if (full) return full[2] > time ? addDays(full[1], 1) : full[1];
  if (!isDate(date)) return '';
  const before = clock(earlier ?? '');
  if (before) return before > time ? addDays(date, 1) : date;
  const lon = findAirport(book?.airports ?? [], code(from))?.lon;
  if (!Number.isFinite(lon)) return date;
  const [h, m] = time.split(':').map(Number);
  // Local time is about UTC plus four minutes for each degree east.
  const local = h * 60 + m + lon * 4;
  if (local < 0) return addDays(date, 1);
  return local >= 24 * 60 ? addDays(date, -1) : date;
}

// The times that follow one another, each dated from those around it.
export const SEQUENCES = [['timeOut', 'timeOff', 'timeOn', 'timeIn'], ['onDuty', 'offDuty'], ['etd']];

// The moment for `time`, shown in `zone`, and whether there were two to choose from: {at, twice}, or
// {bare} when there is nothing to date it by, or {why} it cannot be stored.
function moment(time, { chosen, stored, earlier, later, zone, context, book }) {
  const on = date => (zone === 'UTC' ? [Date.parse(`${date}T${time}:00Z`)] : instants(date, time, zone));
  const skipped = { why: `does not exist in ${zoneName(zone)} on that date: the clocks go forward` };
  // Null if `date` does not fit. A time the clocks skip there is refused, not looked for on another day.
  const take = (date, fits, nearest) => {
    const all = on(date);
    if (!all.length) return fits(Date.parse(fromZone(date, time, zone))) ? skipped : null;
    const at = [...all].sort(nearest).find(fits);
    return at === undefined ? null : { at, twice: all.length > 1 };
  };
  const rising = (a, b) => a - b;
  const any = () => true;
  if (chosen) {
    return take(chosen, at => !earlier || at >= earlier, rising) ?? take(chosen, any, rising) ?? skipped;
  }
  if (stored) {
    // The stored date if that fits between the earlier and later times, or else a day either side.
    const fits = at => (earlier === undefined || (at >= earlier && at - earlier < DAY))
      && (later === undefined || (at <= later && later - at < DAY));
    const nearest = (a, b) => Math.abs(a - stored.at) - Math.abs(b - stored.at);
    for (const days of [0, -1, 1]) {
      const found = take(addDays(stored.date, days), fits, nearest);
      if (found) return found;
    }
    return take(stored.date, any, nearest) ?? skipped;
  }
  const dateOf = at => toZone(isoOf(at), zone).date;
  if (earlier !== undefined) {
    const from = dateOf(earlier);
    const after = at => at >= earlier;
    return take(from, after, rising) ?? take(addDays(from, 1), after, rising) ?? skipped;
  }
  if (later !== undefined) {
    const to = dateOf(later);
    const before = at => at <= later;
    const falling = (a, b) => b - a;
    return take(to, before, falling) ?? take(addDays(to, -1), before, falling) ?? skipped;
  }
  if (!isDate(context.date)) return zone === 'UTC' ? { bare: time } : { why: 'needs the flight date' };
  // The date on which it is the flight date where the flight left, by longitude: UTC plus four minutes
  // for each degree east. Without a position, the flight date.
  const lon = findAirport(book?.airports ?? [], code(context.from))?.lon;
  if (Number.isFinite(lon)) {
    const there = at => isoOf(at + lon * 4 * 60000).slice(0, 10) === context.date;
    for (const days of [0, -1, 1]) {
      const date = addDays(context.date, days);
      const found = take(date, there, rising);
      // Of an hour that comes twice, the first.
      if (found) return found.why ? found : take(date, any, rising);
    }
  }
  return take(context.date, any, rising) ?? skipped;
}

// {patch, problems, warnings} for the times in `typed`: {key: {time, chosen, changed, exact}}.
function datedTimes(typed, cleared, original, context, book, zone) {
  const patch = {};
  const problems = [];
  const warnings = [];
  const found = {};
  const kept = key => (cleared.includes(key) ? null : readStored(original?.[key], zone));

  for (const sequence of SEQUENCES) {
    // The moment of a time that stays or is already worked out. `guess` allows one stored without a date.
    const known = (key, guess) => {
      if (cleared.includes(key)) return undefined;
      if (found[key] !== undefined) return found[key];
      const at = kept(key)?.at;
      const bare = bareClock(original?.[key]);
      if (at !== undefined || !guess || !bare || !isDate(context.date)) return at;
      const before = sequence.slice(0, sequence.indexOf(key)).map(k => known(k, true)).findLast(a => a !== undefined);
      const day = utcDateFor(bare, {
        ...context, earlier: before === undefined ? undefined : isoOf(before),
      }, book);
      return Date.parse(`${day}T${bare}:00Z`);
    };
    const keys = sequence.filter(key => Object.hasOwn(typed, key));
    // Those with a chosen date or an exact moment first: the others are dated from them.
    const settled = key => !!(typed[key]?.chosen || typed[key]?.exact);
    for (const key of [...keys.filter(settled), ...keys.filter(k => !settled(k))]) {
      const { time, chosen, changed, exact } = typed[key];
      if (exact) {
        found[key] = Date.parse(exact);
        patch[key] = exact;
        continue;
      }
      const label = timeLabel(key, zone, original?.[key]);
      const stored = readStored(original?.[key], zone);
      if (!changed && stored && chosen === stored.date) {
        found[key] = stored.at;
        continue;
      }
      const i = sequence.indexOf(key);
      // A stored date is judged against the stored times, or ones whose date the pilot chose.
      const around = k => {
        if (!stored) return known(k, true);
        return settled(k) ? found[k] : kept(k)?.at;
      };
      const result = moment(time, {
        chosen,
        stored,
        earlier: sequence.slice(0, i).map(around).findLast(at => at !== undefined),
        later: sequence.slice(i + 1).map(k => (stored ? around(k) : known(k, false))).find(at => at !== undefined),
        zone: isBare(original?.[key]) ? 'UTC' : zone,
        context,
        book,
      });
      if (result.why) {
        problems.push(`${label}: “${time}” ${result.why}.`);
      } else if (result.bare) {
        patch[key] = result.bare;
      } else {
        const iso = isoOf(result.at);
        found[key] = result.at;
        patch[key] = !changed && stored ? `${iso.slice(0, 16)}${stored.seconds}Z` : iso;
        if (result.twice) {
          warnings.push(`${label}: “${time}” happens twice that day; stored as ${iso.slice(11, 16)} UTC.`);
        }
      }
    }
    if (!sequence.some(key => Object.hasOwn(patch, key))) continue;
    const inOrder = sequence.map(key => ({ key, at: known(key, false) })).filter(t => t.at !== undefined);
    inOrder.slice(1).forEach((next, i) => {
      const gap = next.at - inOrder[i].at;
      if (gap >= 0 && gap < DAY) return;
      const [a, b] = [inOrder[i], next].map(t => timeLabel(t.key, zone, original?.[t.key]));
      warnings.push(`${a} and ${b} are out of order, `
        + 'or a day or more apart. Check their dates.');
    });
  }
  return { patch, problems, warnings };
}

// Whether the box says what it said when the form was opened, however it is written.
function unchanged(key, kind, value, before = '') {
  if (kind === 'long') return value === before || (value.trim() === '' && before.trim() === '');
  const [now, then] = [value.trim(), before.trim()];
  if (now === then) return true;
  const read = kind === 'number' ? written => parseNumber(key, written) : kind === 'time' ? clock : null;
  return !!read && read(now) !== null && read(now) === read(then);
}

// What a box that is not blank stores, as {value}, or {why} it cannot be stored. Times are read elsewhere.
function typedValue(key, kind, value) {
  const written = value.trim();
  if (kind === 'flag') {
    return written === 'yes' || written === 'no'
      ? { value: written === 'yes' } : { why: 'is not Yes, No or Not recorded' };
  }
  if (kind === 'number') {
    const n = parseNumber(key, written);
    return n === null ? { why: numberProblem(key, written) } : { value: n };
  }
  return { value: kind === 'long' ? value : written };
}

// The aircraft form as {patch, unset, problems}, by the rules of readDetails. `record` is the aircraft
// being edited, or null for a new one, and `start` what the boxes held before the pilot touched them.
export function readAircraft(values, start, record) {
  const patch = {};
  const unset = [];
  const problems = [];
  for (const { key, label, kind } of AIRCRAFT_GROUP.fields) {
    const value = values[key];
    if (value === undefined || (record && unchanged(key, kind, value, start[key]))) continue;
    const written = value.trim();
    if (written === '') {
      if (record && Object.hasOwn(record, key)) unset.push(key);
      continue;
    }
    const read = typedValue(key, kind, value);
    if (read.why) problems.push(`${label}: “${written}” ${read.why}.`);
    else patch[key] = read.value;
  }
  return { patch, unset, problems };
}

// Stored full dates and times stay on their dates when the flight's date is changed: say which.
function leftBehind(patch, unset, original, values, zone) {
  const left = FIELDS.filter(({ key, kind }) => kind === 'time' && !unset.includes(key)
    && !String(values[`${key}Date`] ?? '').trim())
    .flatMap(({ key }) => {
      const stored = readStored(original[key], zone);
      const final = readStored(patch[key] ?? original[key], zone);
      return stored && final?.date === stored.date ? [`${timeLabel(key, zone)} ${final.date} ${final.hhmm}`] : [];
    });
  return left.length ? [`The flight date changed, but these keep their dates: ${left.join(', ')}.`] : [];
}

// {patch, unset, problems, warnings}; the first three as readForm in flightform.js gives them. `book`
// gives the departure airport's position; the flight's date and airport are read from `values`, or else
// from `original`. Times are read as `zone` shows them. `values.timeOutDate` and the like, when not
// blank, are dates the pilot chose, in that zone. `values.timeOutAt` and the like are what switchZone left.
export function readDetails(values, start, original, book, shownIn = 'UTC') {
  const zone = knownZone(shownIn);
  const patch = {};
  const unset = [];
  const problems = [];
  const times = {};
  for (const { key, kind } of FIELDS) {
    const value = values[key];
    const chosen = kind === 'time' ? String(values[`${key}Date`] ?? '').trim() : '';
    const exact = kind === 'time' ? values[`${key}At`] : undefined;
    // A box that is not there says nothing about the field.
    if (value === undefined) continue;
    const same = !!original && unchanged(key, kind, value, start[key]);
    if (same && !chosen && !exact) continue;
    const written = value.trim();
    const label = kind === 'time' ? timeLabel(key, zone, original?.[key]) : labelOf(key);
    const refuse = why => problems.push(`${label}: “${written}” ${why}.`);
    if (chosen && !isDate(chosen)) {
      problems.push(`${label}: the date “${chosen}” cannot be read.`);
    } else if (written === '') {
      if (chosen) problems.push(`${label}: a date without a time is not stored.`);
      else if (original && Object.hasOwn(original, key)) unset.push(key);
    } else if (kind === 'time') {
      // Seconds of a stored time show nowhere, so only the box says whether the time was changed.
      const time = clock(same ? readStored(original[key], zone)?.hhmm ?? written : written);
      if (time) times[key] = { time, chosen, changed: !same, exact };
      else refuse('is not a time written HH:MM');
    } else {
      const read = typedValue(key, kind, value);
      if (read.why) refuse(read.why);
      else patch[key] = read.value;
    }
  }
  // A stored date the date box cannot show has not been changed by that.
  const sameDate = !!original && start.date !== undefined && values.date === start.date;
  const context = { date: sameDate ? original.date : values.date ?? original?.date, from: values.from ?? original?.from };
  const dates = datedTimes(times, unset, original, context, book, zone);
  Object.assign(patch, dates.patch);
  const moved = original && !sameDate && context.date !== original.date;
  return {
    patch,
    unset,
    problems: [...problems, ...dates.problems],
    warnings: [...dates.warnings, ...(moved ? leftBehind(patch, unset, original, values, zone) : [])],
  };
}

// {key: date} for every time: the date it falls on as `zone` shows it, '' when it has none. `details` is
// what readDetails made of the same form.
export function shownDates(values, start, original, details, zone) {
  return Object.fromEntries(TIMES.map(key => {
    const stored = original?.[key];
    const same = !!original && unchanged(key, 'time', values[key], start[key]);
    const date = readStored(details.patch[key] ?? (same ? stored : ''), isBare(stored) ? 'UTC' : knownZone(zone))?.date;
    const chosen = values[`${key}Date`];
    // One that could not be stored on the date chosen falls on no date yet.
    return [key, date && (!chosen || chosen === date) ? date : ''];
  }));
}

// The form as `to` shows it: {values, start}, with every time standing for the same moment as before, or
// {problem} if a time typed cannot be converted yet. Where the text alone would be read as another moment
// in `to`, the moment goes along as `values.timeOutAt` and the like, for readDetails; it holds until the
// pilot changes that time.
export function switchZone(values, start, original, book, from, to) {
  const before = readDetails(values, start, original, book, from);
  const shownNow = detailValues(original ?? {}, to);
  const next = { ...values };
  const begin = { ...start };
  const stuck = [];
  for (const key of TIMES) {
    delete next[`${key}At`];
    const stored = original?.[key];
    // UTC whatever is shown.
    if (isBare(stored)) continue;
    begin[key] = shownNow[key];
    const chosen = String(values[`${key}Date`] ?? '').trim();
    const same = !!original && unchanged(key, 'time', values[key], start[key]);
    if (same && !chosen && !values[`${key}At`]) {
      next[key] = shownNow[key];
      continue;
    }
    if (values[key].trim() === '' && !chosen) continue;
    const kept = same && chosen === readStored(stored, knownZone(from))?.date ? stored : undefined;
    const shownThen = readStored(before.patch[key] ?? kept, knownZone(to));
    if (!shownThen) {
      stuck.push(timeLabel(key, from, stored));
      continue;
    }
    next[key] = shownThen.hhmm;
    if (chosen) next[`${key}Date`] = shownThen.date;
  }
  if (stuck.length) {
    return { problem: `The time zone was not changed. Complete or clear these first: ${stuck.join(', ')}. `
      + 'A time also needs the flight date.' };
  }
  // One at a time: the others are dated from it.
  for (;;) {
    const after = readDetails(next, begin, original, book, to);
    const moved = TIMES.find(key => !next[`${key}At`] && before.patch[key] !== after.patch[key]
      && STORED.test(before.patch[key] ?? ''));
    if (!moved) return { values: next, start: begin };
    next[`${moved}At`] = before.patch[moved];
  }
}

// What a new time is dated by besides the other times.
export const datedBy = ({ date, from }, book) => ({ date, lon: findAirport(book?.airports ?? [], code(from))?.lon });

// The moments of switchZone that still hold: those of new times go once what dates them differs.
export function stillExact(exact, original, then, now) {
  if (then.date === now.date && then.lon === now.lon) return exact;
  return Object.fromEntries(Object.entries(exact).filter(([at]) => original?.[at.slice(0, -'At'.length)]));
}
