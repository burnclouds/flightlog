// Garmin's logbook entries file, turned into flights, and flights turned into files for Garmin.
// No DOM or storage.

import { derive, airborne, FULL_TIME } from './calc.js';
import { records, writeCsv } from './csv.js';
import { FLIGHT_FIELDS } from './fields.js';
import { findListed, listedRecord } from './airports.js';
import { addAirport, code } from './flightform.js';
import { findAirport, isFlight, kForm, newFlight, problemList } from './model.js';
import { labelOf, shown } from './view.js';

// Garmin writes metres and metres per second.
const CONVERT = {
  distance: metres => metres / 1852,
  maxAltitude: metres => metres * 3.28084,
  avgSpeed: speed => speed * 1.943844,
  maxSpeed: speed => speed * 1.943844,
};

// Hours and counts the app has always had. A file without one of these columns is refused, because
// they would read as zero.
const HOURS = {
  'Night Duration': 'night', 'PIC Duration': 'pic', 'SIC Duration': 'sic', 'Actual Instrument Duration': 'actInst',
  'Simulated Instrument Duration': 'simInst', 'Dual Received Duration': 'dual', 'Dual Given Duration': 'cfi',
};
const LANDINGS = { 'Day Landings': 'dayLdg', 'Night Landings': 'nightLdg' };

// The optional details; FLIGHT_FIELDS has their kinds.
const DETAILS = {
  'Aircraft Operator': 'operator', 'PIC Name': 'picName', 'Student Name': 'studentName', 'Multi-Pilot': 'multiPilot',
  ETD: 'etd', 'Time Out': 'timeOut', 'Time Off': 'timeOff', 'Time On': 'timeOn', 'Time In': 'timeIn',
  'Hobbs Out': 'hobbsOut', 'Hobbs In': 'hobbsIn', 'Tach Out': 'tachOut', 'Tach In': 'tachIn', ETE: 'ete',
  'Simulator Duration': 'simTime', 'Evaluator Duration': 'examiner', Route: 'route', Legs: 'legs',
  'Day Takeoffs': 'dayTo', 'Night Takeoffs': 'nightTo', 'Holding Patterns': 'holds', Expenses: 'expenses',
  Fuel: 'fuel', 'Planned Fuel': 'fuelPlanned', 'Fuel Remaining': 'fuelRemaining', 'Fuel In': 'fuelIn',
  'Fuel Out': 'fuelOut', 'Fuel Added': 'fuelAdded', 'Oil Level': 'oilLevel', 'Oil Added': 'oilAdded',
  Squawks: 'squawks', Distance: 'distance', 'Max Altitude': 'maxAltitude', 'Average Speed': 'avgSpeed',
  'Max Speed': 'maxSpeed', 'Instructor Name': 'instructorName', 'Instructor Certificate ID': 'instructorCert',
  'Instructor Certificate Expiration': 'instructorCertExpires',
};
const WHOLE = new Set(['Legs', 'Day Takeoffs', 'Night Takeoffs', 'Holding Patterns']);
const SIGNED = new Set(['Expenses', 'Max Altitude']);

// Read one by one below.
const SPECIAL = ['Date', 'Total Duration', 'Departure', 'Destination', 'Approaches', 'Track Nav Aid', 'Remarks',
  'Ground Instruction Duration'];
// Kept only in the original row: the aircraft record says these, or the app works them out by its own rules.
const NO_FIELD = ['Aircraft ID', 'Aircraft Type', 'Flight Duration', 'Solo Duration', 'Cross Country Duration'];

const REQUIRED = ['Date', 'Aircraft ID', 'Time Off', 'Total Duration', 'Departure', 'Destination',
  ...Object.keys(HOURS), ...Object.keys(LANDINGS), 'Approaches', 'Holding Patterns', 'Track Nav Aid', 'Remarks'];
const KNOWN = new Set([...Object.keys(HOURS), ...Object.keys(LANDINGS), ...Object.keys(DETAILS), ...SPECIAL, ...NO_FIELD]);

const EDITABLE_HOURS = { total: 'Total time', night: 'Night', pic: 'PIC', dual: 'Instruction received', cfi: 'Instruction given' };

const blank = value => value.trim() === '';
const written = value => (value === undefined || value === null ? '' : String(value));

// A number as text, with every digit it has and no exponent.
export function plain(value) {
  const [, sign, digits, power] = /^(-?)([\d.]+)(?:e([+-]\d+))?$/.exec(String(value));
  if (!power) return String(value);
  const [whole, part = ''] = digits.split('.');
  const point = whole.length + Number(power);
  const all = whole + part;
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${all}`;
  return `${sign}${all.slice(0, point).padEnd(point, '0')}${all.length > point ? `.${all.slice(point)}` : ''}`;
}
// Something worked out, without the noise of the arithmetic.
const tidy = value => Number(value.toFixed(6));
// a + b without the noise of the arithmetic, and one of them as it is when the other is zero.
function sum(a, b) {
  if (!a || !b) return a + b;
  const decimals = Math.max(...[a, b].map(n => (Number.isFinite(n) ? plain(n).split('.')[1]?.length ?? 0 : 0)));
  return Number((a + b).toFixed(Math.min(decimals, 12)));
}
const gap = (from, to) => Number((to - from).toPrecision(12));

// One value that is not as it was, for the pilot to accept: `from` and `to` are text, '' for nothing, and
// `delta` is a number where both are. The id is the same for as long as the values are. One that only
// writes the same thing another way has `format: true`, and needs no accepting. On export, `theirs: true`
// says that `from` is Garmin's own value and not the logbook's, and `whose` names the two sides where they
// are neither. `type` is the aircraft type a change belongs to.
export const change = (owner, column, from, to, why, delta = null) => (
  { id: JSON.stringify([owner, column, from, to]), column, from, to, delta, why });

export function isDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(text);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === text;
}

// 'KAAA' 'ILS' '14' (2); 'KBBB' 'VOR' '5' (1)
const APPROACH = /\s*'([^']*)'\s*'([^']*)'\s*'([^']*)'\s*\((\d+)\)\s*(?:;\s*|$)/y;

// Null for text that is not wholly in that form.
function approachList(text) {
  const list = [];
  APPROACH.lastIndex = 0;
  while (APPROACH.lastIndex < text.length) {
    const found = APPROACH.exec(text);
    if (!found) return null;
    const [, airport, type, runway, count] = found;
    list.push({ airport, type, runway, count: Number(count) });
  }
  return list;
}

// Reads the cells of one row. What cannot be read stops the import: leaving it out would lose it.
function cellsOf(row, number) {
  const text = name => (row[name] ?? '').trim();
  const refuse = (name, wanted) => {
    throw new Error(`Row ${number} of this file: "${name}" is "${text(name)}", which is not ${wanted}.`);
  };
  // Undefined for a blank cell, which is not zero.
  const amount = name => {
    if (!text(name)) return undefined;
    const value = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(text(name)) ? Number(text(name)) : NaN;
    if (!Number.isFinite(value)) refuse(name, 'a number');
    if (value < 0 && !SIGNED.has(name)) refuse(name, 'zero or more');
    return value;
  };
  const whole = name => {
    const value = amount(name);
    if (value !== undefined && !Number.isSafeInteger(value)) refuse(name, 'a whole number');
    return value;
  };
  const flag = name => {
    const value = text(name).toLowerCase();
    if (!['', 'true', 'false'].includes(value)) refuse(name, 'TRUE or FALSE');
    return value ? value === 'true' : undefined;
  };
  return { text, refuse, amount, whole, flag };
}

// Only what the row records: what is blank is left out.
function fieldsOf(row, { text, refuse, amount, whole, flag }) {
  const fields = {};
  const put = (name, value) => {
    if (value !== undefined) fields[name] = value;
  };

  for (const [column, name] of Object.entries(HOURS)) put(name, amount(column));
  for (const [column, name] of Object.entries(LANDINGS)) put(name, whole(column));
  // Garmin's night landings are full stops.
  put('nightFullStop', fields.nightLdg || undefined);
  for (const [column, name] of Object.entries(DETAILS)) {
    const kind = FLIGHT_FIELDS[name];
    if (kind === 'flag') put(name, flag(column));
    else if (kind === 'number') put(name, WHOLE.has(column) ? whole(column) : amount(column));
    else put(name, text(column) ? row[column] : undefined);
  }
  for (const [name, convert] of Object.entries(CONVERT)) if (name in fields) fields[name] = convert(fields[name]);

  // Currency reads "no" and "not recorded" differently, so none and FALSE are not taken for a "no".
  put('holding', fields.holds > 0 || undefined);
  put('tracking', flag('Track Nav Aid') || undefined);
  put('notes', text('Remarks') ? row.Remarks : undefined);
  // By the file's figures; toFlight settles it.
  put(fields.cfi ? 'groundGiven' : 'groundReceived', amount('Ground Instruction Duration'));

  const approaches = text('Approaches');
  if (approaches.startsWith("'")) {
    const list = approachList(approaches);
    if (!list) refuse('Approaches', 'a list of approaches in the form Garmin writes');
    fields.approachList = list;
    put('approaches', list.reduce((sum, { count }) => sum + count, 0));
  } else {
    put('approaches', whole('Approaches'));
  }

  const others = Object.entries(row).filter(([column, value]) => !KNOWN.has(column) && !blank(value));
  if (others.length) fields.custom = Object.fromEntries(others);
  return fields;
}

// A date and time says which entry it is; a time alone recurs on other days.
function baseKey({ text }) {
  const time = text('Time Off');
  if (FULL_TIME.test(time)) return time;
  return ['Date', ...(time ? ['Time Off', 'Departure', 'Destination'] : ['Departure', 'Destination', 'Total Duration'])]
    .map(text).join('|');
}

const tally = (counts, key) => counts.set(key, (counts.get(key) ?? 0) + 1).get(key);

// The key of each row. Rows sharing a takeoff time are told apart by what they hold, not by their order
// in the file, which may differ next time; only rows alike in all of that are numbered.
function keysOf(rows) {
  const uses = new Map();
  const bases = rows.map(baseKey);
  for (const base of bases) tally(uses, base);
  const seen = new Map();
  return rows.map(({ text }, i) => {
    const longer = uses.get(bases[i]) > 1 && text('Time Off');
    const key = longer
      ? [bases[i], ...['Departure', 'Destination', 'Total Duration'].map(text)].join('|') : bases[i];
    const times = tally(seen, key);
    return times > 1 ? `${key}#${times}` : key;
  });
}

// {key, service, date, from, to, total, tail, fields, row}, by date and then takeoff time, with those that
// have no time last. `row` is every cell with anything in it, as written. `fields` is the rest of the
// flight. Its night is as Garmin has it, even above the total, because the pilot may still raise the
// total; toFlight caps it.
export function readEntries(text) {
  const rows = records(text, REQUIRED).map((row, i) => ({ row, ...cellsOf(row, i + 2) }))
    .filter(({ row }) => !Object.values(row).every(blank));
  const keys = keysOf(rows);
  const entries = rows.map(({ row, ...cells }, i) => {
    const date = cells.text('Date');
    if (!isDate(date)) cells.refuse('Date', 'a date written YYYY-MM-DD');
    return {
      key: keys[i], service: 'garmin', date,
      from: cells.text('Departure'), to: cells.text('Destination'), total: cells.amount('Total Duration') ?? 0,
      tail: cells.text('Aircraft ID'), fields: fieldsOf(row, cells),
      row: Object.fromEntries(Object.entries(row).filter(([, cell]) => cell !== '')),
    };
  });
  const compare = (a, b) => (a === b ? 0 : !a ? 1 : !b ? -1 : a < b ? -1 : 1);
  return entries.sort((a, b) => compare(a.date, b.date) || compare(a.fields.timeOff, b.fields.timeOff));
}

function aircraftFor(tail, aircraft) {
  const wanted = tail.toUpperCase();
  return (wanted && aircraft.find(a => a.tail?.trim().toUpperCase() === wanted)?.id) || '';
}

// What the logbook works out by its own rules where Garmin has a figure; null for what it cannot.
function calculated(flight, book) {
  const { distance, xc, xcUnknown } = derive(flight, book);
  const figures = {
    'Solo Duration': Math.max(0, sum(flight.total, -(flight.dual ?? 0))), 'Cross Country Duration': xcUnknown ? null : xc,
    'Flight Duration': airborne(flight),
  };
  return { distance, figures };
}

// Only a time from the clock has no last digit.
const settle = (column, value) => (column === 'Flight Duration' ? tidy(value) : value);

// Whether a figure worked out differs from Garmin's cell. A flight duration comes from times to the second,
// so it is compared to the decimals of the cell, two at least.
function differs(column, cell, value) {
  const decimals = Math.max(2, /\.(\d*)/.exec(cell)?.[1].length ?? 0);
  return Math.abs(value - Number(cell)) > (column === 'Flight Duration' ? 0.5 * 10 ** -decimals : 0) + 1e-9;
}

// Where the flight does not have what the row says, apart from what the pilot typed.
function importChanges({ key, row = {} }, flight, book, edits, unknown) {
  const changes = [];
  const has = column => !blank(row[column] ?? '');
  const add = (column, to, why, delta) => changes.push(change(key, column, row[column], to, why, delta));
  const addFormat = (column, to, why) => changes.push({ ...change(key, column, row[column], to, why), format: true });

  const aircraft = book.aircraft.find(a => a.id === flight.aircraftId);
  for (const [column, name] of [['Aircraft ID', 'tail'], ['Aircraft Type', 'model']]) {
    const own = written(aircraft?.[name]);
    if (has(column) && row[column] !== own) {
      add(column, own, aircraft ? `The aircraft chosen for this flight has another ${labelOf(name).toLowerCase()}.`
        : 'No aircraft is chosen for this flight.');
    }
  }
  for (const [column, name] of [['Departure', 'from'], ['Destination', 'to']]) {
    // Also one that was typed in: the pilot may not know that it is not known.
    if (unknown.includes(flight[name])) {
      changes.push(change(key, column, written(row[column]), flight[name], `Unknown airport: ${flight[name]}. The flight can `
        + 'still be added, but cross-country cannot be worked out for it.'));
      continue;
    }
    if (!has(column) || edits?.[name] !== undefined || row[column] === flight[name]) continue;
    const theirs = code(row[column]);
    // Not an alias: that may be a code of its own.
    const same = [theirs, kForm(theirs)].includes(flight[name]);
    (same ? addFormat : add)(column, flight[name], same ? 'The same airport, written the way your logbook writes it.'
      : 'Your logbook has this code as another name for the airport.');
  }
  if (has('Night Duration') && edits?.night === undefined && flight.night !== Number(row['Night Duration'])) {
    add('Night Duration', plain(flight.night), 'Night cannot be more than the total time.',
      gap(Number(row['Night Duration']), flight.night));
  }
  for (const [column, value] of Object.entries(calculated(flight, book).figures)) {
    if (!has(column) || Number.isNaN(value)) continue;
    if (value === null) add(column, '', 'Your logbook works this out, and cannot for this flight.');
    else if (differs(column, row[column], value)) {
      const own = settle(column, value);
      add(column, plain(own), 'Your logbook works this out by its own rules.', gap(Number(row[column]), own));
    }
  }
  const side = ['groundGiven', 'groundReceived'].find(name => flight[name] > 0);
  if (side && has('Ground Instruction Duration')) {
    add('Ground Instruction Duration', `${labelOf(side)}: ${row['Ground Instruction Duration'].trim()}`,
      'Garmin does not say whether it was given or received. This is taken from the instruction given.');
  }
  if (has('Track Nav Aid') && !flight.tracking) {
    addFormat('Track Nav Aid', '', 'Kept as not recorded, because currency reads that and "no" differently.');
  }
  return changes;
}

// The flight an entry would become, the listed airports it needs that the book lacks, the codes that could
// not be placed, and in `changes` where the flight differs from the file. `edits` ({aircraftId?, from?,
// to?, total?, night?, pic?, dual?, cfi?}, or null) replace the file's values.
export function toFlight(entry, book, list, edits) {
  const airports = [];
  const unknown = [];
  const place = written => {
    const wanted = code(written);
    const known = findAirport([...book.airports, ...airports], wanted);
    if (known || !wanted) return known?.code ?? '';
    const listed = findListed(list, wanted);
    // An ID the book uses for another code cannot be added.
    if (listed && !book.airports.some(a => a.id === listedRecord(listed).id)) {
      airports.push(listedRecord(listed));
      return listed.code;
    }
    if (!unknown.includes(wanted)) unknown.push(wanted);
    return wanted;
  };
  const changes = Object.fromEntries(['aircraftId', ...Object.keys(EDITABLE_HOURS)]
    .filter(key => edits?.[key] !== undefined).map(key => [key, edits[key]]));
  const total = changes.total ?? entry.total;
  const { night = 0, groundGiven, groundReceived, ...fields } = structuredClone(entry.fields);
  // Garmin does not say which way ground instruction went, so it goes with the instruction given.
  const ground = groundGiven ?? groundReceived;
  const side = (changes.cfi ?? fields.cfi) > 0 ? 'groundGiven' : 'groundReceived';
  const flight = newFlight({
    ...fields, ...(ground !== undefined && { [side]: ground }), source: 'garmin',
    imported: { garmin: entry.key, garminRow: { ...entry.row } }, date: entry.date,
    aircraftId: aircraftFor(entry.tail, book.aircraft), from: place(edits?.from ?? entry.from), to: place(edits?.to ?? entry.to),
    total, night: total >= 0 ? Math.min(night, total) : night, ...changes,
  });
  const known = { ...book, airports: [...book.airports, ...airports] };
  return { flight, airports, unknown, changes: importChanges(entry, flight, known, edits, unknown) };
}

// `stored` are the flights from before this import: a file may hold two rows that are alike, and both may
// be chosen together.
function problemsWith(flight, book, stored) {
  // First, because nothing can be compared with these.
  const bad = Object.entries(EDITABLE_HOURS).filter(([key]) => !(Number.isFinite(flight[key]) && flight[key] >= 0));
  if (bad.length) return bad.map(([, label]) => `${label} is not a number of hours.`);
  const problems = problemList(flight).map(p => p.message);
  if (flight.aircraftId && !book.aircraft.some(a => a.id === flight.aircraftId)) {
    problems.push('Aircraft is not in your logbook.');
  }
  const { garmin, garminRow } = flight.imported;
  const keyed = book.flights.filter(f => f.imported?.garmin === garmin);
  if (keyed.length && keyed.every(f => tiedRows(f.imported.garminRow, garminRow) && !sameRow(f.imported.garminRow, garminRow))) {
    problems.push('A different entry with the same takeoff time, airports and total was imported under this key. '
      + 'Enter this one in Flightlog by hand.');
  } else if (keyed.length || stored.some(f => sameRow(f.imported?.garminRow, garminRow))) {
    problems.push('This entry is already in your logbook.');
  }
  return problems;
}

// The book with a flight for each chosen {entry, edits}, or, if anything is wrong with any of them,
// the book as it was and what is wrong. `changes` is that of toFlight for all of them together.
export function addEntries(book, chosen, list, now = new Date()) {
  const updated = new Date(now).toISOString();
  const problems = [];
  const changes = [];
  let next = book;
  for (const { entry, edits } of chosen) {
    const { flight, airports, changes: found } = toFlight(entry, next, list, edits);
    changes.push(...found);
    problems.push(...problemsWith(flight, next, book.flights)
      .map(message => `${entry.date} ${edits?.from || entry.from || '?'} to ${edits?.to || entry.to || '?'}: ${message}`));
    for (const airport of airports) next = addAirport(next, airport, now) ?? next;
    next = { ...next, flights: [...next.flights, { ...flight, updated }] };
  }
  return { book: problems.length ? book : next, problems, changes };
}

const FLAG_COLUMNS = new Set(['Track Nav Aid', ...Object.keys(DETAILS).filter(c => FLIGHT_FIELDS[DETAILS[c]] === 'flag')]);
const NUMBER_COLUMNS = new Set([...Object.keys(HOURS), ...Object.keys(LANDINGS), 'Total Duration', 'Flight Duration',
  'Solo Duration', 'Cross Country Duration', 'Ground Instruction Duration', 'Approaches',
  ...Object.keys(DETAILS).filter(c => FLIGHT_FIELDS[DETAILS[c]] === 'number')]);
const isNumber = text => !blank(text) && Number.isFinite(Number(text));

// What a row is known by before others like it are taken into account.
const rowBase = row => baseKey({ text: name => written(row[name]).trim() });
const TELLING = ['Departure', 'Destination', 'Total Duration'];

// Whether two rows have the same in every cell.
export const sameRow = (a, b) => !!a && !!b && a['Time Off'] === b['Time Off'] && a.Date === b.Date
  && Object.keys({ ...a, ...b }).every(column => written(a[column]) === written(b[column]));
// Whether two rows have the same takeoff time and are alike in the cells that tell such rows apart.
export const tiedRows = (a, b) => !!a && !!b
  && ['Time Off', ...TELLING].every(name => written(a[name]).trim() === written(b[name]).trim())
  && rowBase(a) === rowBase(b);

// What each imported flight has to do with the entries of a file, as a map by flight to {how, entries}:
// - `same`: its entry, by the whole row, or else by the stored key if no other entry ties. Only this is certain. The row goes first,
//   because the keys of rows that tie depend on their order in the file.
// - `alike`: the one entry that ties with it, probably since changed.
// - `maybe`: those left at its takeoff time. Any of them may be its entry, or another flight.
// A flight with none of these is not in the map. Copies of a flight get the same entry.
export function relate(flights, entries) {
  const related = new Map();
  const taken = new Map(); // entry to the key of the flight that has it
  const take = (flight, how, entry) => {
    related.set(flight, { how, entries: [entry] });
    taken.set(entry, flight.imported.garmin);
  };
  for (const flight of flights) {
    const { garmin, garminRow } = flight.imported;
    const alike = entries.filter(e => sameRow(e.row, garminRow));
    const entry = alike.find(e => e.key === garmin) ?? alike[0];
    if (entry) take(flight, 'same', entry);
  }
  const free = (flight, entry) => !taken.has(entry) || taken.get(entry) === flight.imported.garmin;
  const left = () => flights.filter(f => !related.has(f));
  const claimed = new Set(taken.keys());
  for (const flight of left()) {
    const entry = entries.find(e => e.key === flight.imported.garmin && !claimed.has(e));
    // With another that ties, the key may have gone from the one to the other.
    const tie = entry && entries.some(e => e !== entry && !claimed.has(e) && tiedRows(e.row, entry.row));
    if (entry && !tie) take(flight, 'same', entry);
  }
  for (const flight of left()) {
    const ties = entries.filter(e => free(flight, e) && tiedRows(e.row, flight.imported.garminRow));
    if (ties.length === 1) take(flight, 'alike', ties[0]);
    else if (ties.length) related.set(flight, { how: 'maybe', entries: ties });
  }
  const bases = new Map(entries.map(e => [e, e.row ? rowBase(e.row) : e.key]));
  for (const flight of left()) {
    const { garmin, garminRow } = flight.imported;
    const base = garminRow ? rowBase(garminRow) : String(garmin).split('|')[0];
    const near = entries.filter(e => bases.get(e) === base && !taken.has(e));
    if (near.length) related.set(flight, { how: 'maybe', entries: near });
  }
  return related;
}

// Where Garmin's file now says something else than when an entry was imported, as {flightId} and a change.
// `unsure` has the same for flights whose entry may be this one or not: it is only the one left at that
// takeoff time. `unchecked` are the flights that cannot be compared: imported before the original cells were
// kept, or with several entries that may be theirs. `missing` are those whose entry is not in the file.
export function laterChanges(entries, book) {
  const changes = [];
  const unsure = [];
  const unchecked = [];
  const missing = [];
  const flights = book.flights.filter(f => f.imported?.garmin);
  const related = relate(flights, entries);
  for (const flight of flights) {
    const { id, imported: { garminRow: old } } = flight;
    const { how, entries: found } = related.get(flight) ?? { entries: [] };
    if (!found.length) {
      missing.push(id);
      continue;
    }
    if (!old || found.length > 1) {
      unchecked.push(id);
      continue;
    }
    const [{ row }] = found;
    const [list, why] = how === 'maybe'
      ? [unsure, 'The entry in the file may be the same one or a different one with the same takeoff time.']
      : [changes, 'Garmin has another value now than when this was imported.'];
    const columns = [...ENTRY_HEADER, ...Object.keys({ ...old, ...row }).filter(c => !ENTRY_HEADER.includes(c))];
    for (const column of columns) {
      const [from, to] = [written(old[column]), written(row[column])];
      const numbers = NUMBER_COLUMNS.has(column) && isNumber(from) && isNumber(to);
      if (from === to || (numbers && Number(from) === Number(to))
        || (FLAG_COLUMNS.has(column) && from.trim().toLowerCase() === to.trim().toLowerCase())) continue;
      list.push({ flightId: id, ...change(id, column, from, to, why, numbers ? gap(Number(from), Number(to)) : null) });
    }
  }
  return { changes, unsure, unchecked, missing };
}

// The export. Garmin keeps every row it is given, even one it already has, so a flight is never written
// twice here, and the caller must first compare the flights with Garmin's current file.

export const ENTRY_HEADER = [
  'Date', 'Aircraft ID', 'Aircraft Type', 'Aircraft Operator', 'PIC Name', 'Student Name', 'Multi-Pilot', 'ETD',
  'Time Out', 'Time Off', 'Time On', 'Time In', 'Hobbs Out', 'Hobbs In', 'Tach Out', 'Tach In', 'ETE',
  'Total Duration', 'Flight Duration', 'Night Duration', 'PIC Duration', 'SIC Duration', 'Solo Duration',
  'Cross Country Duration', 'Actual Instrument Duration', 'Simulated Instrument Duration', 'Simulator Duration',
  'Dual Received Duration', 'Dual Given Duration', 'Evaluator Duration', 'Ground Instruction Duration', 'Departure',
  'Destination', 'Route', 'Legs', 'Day Takeoffs', 'Night Takeoffs', 'Day Landings', 'Night Landings', 'Approaches',
  'Holding Patterns', 'Track Nav Aid', 'Expenses', 'Fuel', 'Planned Fuel', 'Fuel Remaining', 'Fuel In', 'Fuel Out',
  'Fuel Added', 'Oil Level', 'Oil Added', 'Remarks', 'Squawks', 'Distance', 'Max Altitude', 'Average Speed',
  'Max Speed', 'Instructor Name', 'Instructor Certificate ID', 'Instructor Certificate Expiration',
];

// The columns of an aircraft type that are a field of the aircraft as it stands.
const TYPE_TEXT = {
  Manufacturer: 'make', 'FAA Simulator Type': 'faaSimType', 'EASA Category': 'easaCategory', 'EASA Class': 'easaClass',
  'EASA Simulator Type': 'easaSimType', 'TCCA Category': 'tccaCategory', 'TCCA Class': 'tccaClass',
  'TCCA Simulator Type': 'tccaSimType', 'Engine Type': 'engineType',
};
const TYPE_NUMBERS = { 'Engine Count': 'engineCount', 'Cost Per Hour': 'costPerHour' };
const TYPE_FLAGS = {
  'Tail Wheel': 'tw', 'Retractable Landing Gear': 'rg', 'FAA Complex': 'complex', 'FAA High Performance': 'hp',
  'FAA Type Rating Required': 'faaTypeRating', 'FAA Large': 'large', 'EASA Complex': 'easaComplex',
  'EASA High Performance': 'easaHp', 'EASA Type Rating Required': 'easaTypeRating', 'TCCA Complex': 'tccaComplex',
  'TCCA High Performance': 'tccaHp', Military: 'military', EFIS: 'efis', Pressurized: 'pressurized',
};
export const TYPE_HEADER = [
  'Name', 'Simulator', 'Manufacturer', 'FAA Category', 'FAA Class', 'FAA Simulator Type', 'EASA Category', 'EASA Class',
  'EASA Simulator Type', 'TCCA Category', 'TCCA Class', 'TCCA Simulator Type', 'Engine Type', 'Engine Count',
  'Tail Wheel', 'Retractable Landing Gear', 'FAA Complex', 'FAA High Performance', 'FAA Type Rating Required',
  'FAA Large', 'EASA Complex', 'EASA High Performance', 'EASA Type Rating Required', 'TCCA Complex',
  'TCCA High Performance', 'Military', 'EFIS', 'Pressurized', 'Cost Per Hour',
];
const FAA_CLASS = {
  SEL: ['Airplane', 'ASEL'], MEL: ['Airplane', 'AMEL'], SES: ['Airplane', 'ASES'], MES: ['Airplane', 'AMES'],
  ROTO: ['Rotorcraft', 'Helicopter'],
};

// Where a three-letter code gets a K.
const CONTIGUOUS = new Set(('AL AZ AR CA CO CT DE DC FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ '
  + 'NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY').split(' '));

// In the order they happen.
const CLOCK = ['timeOut', 'timeOff', 'timeOn', 'timeIn'];
const DURATIONS = new Set(['ete', 'simTime', 'examiner']);
// Left blank, with the remarks, when names are not to be sent.
const PERSONAL = ['PIC Name', 'Student Name', 'Instructor Name', 'Instructor Certificate ID',
  'Instructor Certificate Expiration', 'Aircraft Operator', 'Squawks'];
// Counts, amounts and answers, which nothing checks when a logbook is opened.
const NUMBERS = [...Object.keys(FLIGHT_FIELDS).filter(name => FLIGHT_FIELDS[name] === 'number'),
  ...Object.values(LANDINGS), 'nightFullStop', 'approaches'];
const FLAGS = [...Object.keys(FLIGHT_FIELDS).filter(name => FLIGHT_FIELDS[name] === 'flag'), 'holding', 'tracking'];
// What every flight has, where nothing recorded is zero.
const CORE = new Set([...Object.values(HOURS), ...Object.values(LANDINGS), 'approaches']);
// Text with no column, put in the remarks.
const REMARKED = ['instructorNotes', 'onDuty', 'offDuty'];
// Fields that writeEntries deals with by name.
const HANDLED = new Set([...Object.values(DETAILS), ...REMARKED, 'groundGiven', 'groundReceived', 'approachList',
  'crew', 'custom', 'imported']);

const none = value => value === undefined || value === null || (typeof value === 'string' && blank(value));
// Two decimals, or as many as the value has: a value held is never rounded.
function hoursCell(value) {
  if (!Number.isFinite(value)) return '';
  const [whole, part = ''] = plain(value).split('.');
  return `${whole}.${part.padEnd(2, '0')}`;
}
const numberCell = value => (Number.isFinite(value) ? plain(value) : '');
// In Garmin's units, with the fewest decimals that `convert` turns back into the same value, but for the
// last bit, which some values have no decimal for.
function unitCell(value, convert) {
  if (!convert || !Number.isFinite(value)) return numberCell(value);
  const metric = value / convert(1);
  const short = Array.from({ length: 16 }, (_, decimals) => Number(metric.toFixed(decimals)));
  return plain(short.find(n => convert(n) === value)
    ?? short.find(n => Math.abs(convert(n) - value) <= Math.abs(value) * 4e-16) ?? metric);
}
const flagCell = value => (typeof value === 'boolean' ? String(value).toUpperCase() : '');
// A value of the logbook as the pilot reads it, a number with all its digits.
const textOf = (name, value, book) => (Number.isFinite(value) ? plain(value) : shown(name, value, [book]));
const modelOf = aircraft => written(aircraft?.model).trim();
const aircraftOf = (book, flight) => book.aircraft.find(a => a.id === flight.aircraftId);

// What the import kept of Garmin's row, as {row, fields, total}: its cells and what they were read as. Null
// when nothing was kept, or when that has been damaged since (`damaged`).
function originalOf(flight) {
  const row = flight.imported?.garminRow;
  if (none(row)) return { original: null, damaged: false };
  try {
    const readable = typeof row === 'object' && !Array.isArray(row)
      && Object.values(row).every(cell => typeof cell === 'string');
    if (!readable) return { original: null, damaged: true };
    const cells = cellsOf(row, 0);
    const original = { row, fields: fieldsOf(row, cells), total: cells.amount('Total Duration') };
    return { original, damaged: false };
  } catch {
    return { original: null, damaged: true };
  }
}

// Whether the flight still has the aircraft that Garmin's cell names.
const sameAircraft = (book, flight, original) => (
  !!original && !blank(written(original.row['Aircraft ID']))
  && aircraftFor(original.row['Aircraft ID'].trim(), book.aircraft) === flight.aircraftId);

// Garmin ties an entry to its type by this text, so both files must write it alike.
const typeOf = (book, flight, original) => (
  sameAircraft(book, flight, original) ? written(original.row['Aircraft Type']) : modelOf(aircraftOf(book, flight)));

// Whether a cell of Garmin's still names the airport on the flight, however the two are written.
function sameAirport(book, cell, stored) {
  const theirs = code(cell);
  const own = written(stored);
  if (!theirs || !own) return theirs === own;
  const found = findAirport(book.airports, theirs);
  return theirs === own || kForm(theirs) === own || (!!found && found === findAirport(book.airports, own));
}

function airportCell(book, stored) {
  const text = written(stored);
  if (!/^[A-Z]{3}$/.test(text)) return text;
  const airport = findAirport(book.airports, text);
  // Not when the text is only another name for it, which with a K could be some other airport.
  const own = airport?.code === text || airport?.code === `K${text}`;
  return own && CONTIGUOUS.has(written(airport.state).trim().toUpperCase()) ? `K${text}` : text;
}

// Garmin reads a bare time as UTC on the date of the row.
function clockCell(time, date) {
  const found = /^(\d{1,2}):(\d{2})$/.exec(written(time).trim());
  if (!found || found[1] > 23 || found[2] > 59) return written(time);
  return `${date}T${found[1].padStart(2, '0')}:${found[2]}:00Z`;
}

const DAY = 24 * 60 * 60 * 1000;
const nextDay = date => new Date(Date.parse(date) + DAY).toISOString().slice(0, 10);

// The clock times as they are written. A bare time before the last known one is taken to be past midnight.
function clockCells(flight) {
  const cells = {};
  const moved = new Set();
  let last = NaN;
  const disordered = []; // [name, the one before it]
  let before = '';
  for (const name of CLOCK) {
    const held = written(flight[name]);
    let cell = clockCell(held, flight.date);
    const bare = cell !== held;
    if (bare && Date.parse(cell) < last) {
      cell = clockCell(held, nextDay(flight.date));
      moved.add(name);
    }
    cells[name] = cell;
    if (!FULL_TIME.test(cell)) continue;
    if (Date.parse(cell) < last) disordered.push([name, before]);
    last = Date.parse(cell);
    before = name;
  }
  return { cells, moved, disordered };
}

// The list as Garmin writes it, or null when its rows do not add up to the flight's count, which the form
// lets be higher, or when it cannot be written in that form.
function approachCell(book, { approachList: list, approaches }) {
  if (!list?.length || list.reduce((sum, { count }) => sum + count, 0) !== approaches) return null;
  const items = list.map(({ airport, type, runway, count }) => (
    { texts: [airportCell(book, airport), type, runway].map(written), count }));
  if (items.some(({ texts }) => texts.some(text => text.includes("'")))) return null;
  return items.map(({ texts, count }) => `${texts.map(text => `'${text}'`).join(' ')} (${count})`).join('; ');
}

// The labels of what two copies of a flight do not have alike.
const unlikeFields = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])]
  .filter(name => !['id', 'updated', 'source'].includes(name)
    && JSON.stringify(a[name] ?? null) !== JSON.stringify(b[name] ?? null))
  .map(labelOf);

// The flights that can be written, once each, and why the others cannot.
function sendable(book, flightIds) {
  const flights = [];
  const skipped = [];
  const keys = new Map();
  for (const id of new Set(flightIds)) {
    const flight = book.flights.find(f => f.id === id);
    const key = flight?.imported?.garmin;
    let reason = '';
    if (!flight) reason = 'This flight is not in your logbook.';
    else if (!isFlight(flight)) reason = 'This is a correction entry, not a flight.';
    else if (!isDate(written(flight.date))) reason = 'The date is missing or not valid.';
    else if (!(flight.total >= 0.005)) reason = 'Total time is zero to two decimals, which Garmin refuses.';
    else if (!aircraftOf(book, flight)) reason = 'Its aircraft is not in your logbook.';
    else if (key && keys.has(key)) {
      const unlike = unlikeFields(keys.get(key), flight);
      reason = `This is a second copy of a flight that is already in this file${unlike.length
        ? `, but it differs in ${unlike.join(', ')}` : ''}.`;
    }
    if (reason) {
      skipped.push({ id, reason });
      continue;
    }
    if (key) keys.set(key, flight);
    flights.push(flight);
  }
  return { flights, skipped };
}

// Why a flight cannot be sent, or ''.
export const refusal = (book, id) => sendable(book, [id]).skipped[0]?.reason ?? '';

// The flight without its nulls, which mean not recorded, and without what should be a number or an answer
// and is not, which is in `bad` by name.
function cleaned(flight) {
  const wrong = name => (NUMBERS.includes(name) && !Number.isFinite(flight[name]))
    || (FLAGS.includes(name) && typeof flight[name] !== 'boolean');
  const held = Object.entries(flight).filter(([, value]) => value !== null && value !== undefined);
  return {
    flight: Object.fromEntries(held.filter(([name]) => !wrong(name))),
    bad: Object.fromEntries(held.filter(([name]) => wrong(name))),
  };
}

// The fields with something in them that Garmin has no column for, zero and "no" included.
function unsentFields(flight) {
  const own = newFlight();
  return Object.keys(flight).filter(name => !HANDLED.has(name) && !Object.hasOwn(own, name) && name !== 'correction'
    && !none(flight[name]));
}

const squash = text => text.trim().replace(/\s+/g, ' ').toLowerCase();

// One flight as {column: text}. In `changes`, all that is altered or left out: `to` is what the file has and
// `from` what it stands for. `notSent` names what is left out.
function entryRow(book, { flight, bad }, names) {
  const row = {};
  const changes = [];
  const notSent = [];
  const note = (column, from, to, why, delta, kind = {}) => changes.push(
    { flightId: flight.id, ...change(flight.id, column, from, to, why, delta), ...kind });
  const THEIRS = { theirs: true };
  const FORMAT = { format: true };
  const leave = (column, from, why) => {
    note(column, from, '', why);
    notSent.push(column);
  };
  const text = name => textOf(name, flight[name], book);
  for (const [name, value] of Object.entries(bad)) {
    leave(labelOf(name), textOf(name, value, book),
      `This is not ${FLAGS.includes(name) ? 'a yes or a no' : 'a number'}, so it is not sent.`);
  }

  // Garmin's own cell goes back as it was for as long as the fields it was read into have not changed.
  const { original, damaged } = originalOf(flight);
  if (damaged) {
    note('Garmin’s original values', JSON.stringify(flight.imported.garminRow), 'the values of your logbook',
      'What was kept of Garmin’s row cannot be read.', null, { whose: ['Kept', 'file'] });
  }
  const cell = column => written(original?.row[column]);
  const settled = (name, value) => JSON.stringify(none(value) ? (CORE.has(name) ? 0 : null) : value);
  const untouched = (...fields) => !!original && fields.every(name => !Object.hasOwn(bad, name)
    && settled(name, flight[name]) === settled(name, original.fields[name]));
  const put = (column, same, current) => { row[column] = same ? cell(column) : current(); };
  // Zero hours are the same as none to the logbook, but take the place of a figure.
  const hoursOr = (column, value) => (value ? hoursCell(value) : blank(cell(column)) ? '' : '0.00');

  const sameDate = cell('Date').trim() === flight.date;
  put('Date', sameDate, () => flight.date);
  const sameTotal = !!original && original.total === flight.total;
  put('Total Duration', sameTotal, () => hoursCell(flight.total));

  for (const [column, name] of Object.entries(HOURS)) put(column, untouched(name), () => hoursOr(column, flight[name]));
  // Night that was held down to the total is Garmin's own until one of the two is edited.
  if (sameTotal && original.fields.night > flight.total && flight.night === flight.total) {
    row['Night Duration'] = cell('Night Duration');
    note('Night Duration', plain(flight.night), row['Night Duration'], 'Garmin’s own figure is sent. Your logbook '
      + 'has less, because night cannot be more than the total time.', gap(flight.night, original.fields.night));
  } else if (original?.fields.night > Number(row['Night Duration'])) {
    note('Night Duration', cell('Night Duration'), row['Night Duration'], 'Your logbook has less night than Garmin: it '
      + 'was edited, or held down to the total time.', gap(original.fields.night, Number(row['Night Duration'])), THEIRS);
  }
  for (const [column, name] of Object.entries(LANDINGS)) put(column, untouched(name), () => numberCell(flight[name]));
  const nightLdg = flight.nightLdg ?? 0;
  const fullStops = flight.nightFullStop;
  // Not recorded means that all of them were full stops, as Garmin takes them.
  if (nightLdg > 0 && fullStops !== undefined && fullStops !== nightLdg) {
    note('Night Landings', plain(fullStops), plain(nightLdg), `Garmin will treat all ${plain(nightLdg)} night `
      + `landings as full stops. Your logbook has ${plain(fullStops)}.`, gap(fullStops, nightLdg));
  } else if (!(nightLdg > 0) && fullStops > 0) {
    leave(labelOf('nightFullStop'), text('nightFullStop'), 'The flight has no night landings to send them with.');
  }

  // A bare time depends on the date and on the times before it.
  const clock = clockCells(flight);
  const sameClock = sameDate && untouched(...CLOCK);
  for (const [column, name] of Object.entries(DETAILS)) {
    const value = flight[name];
    if (name === 'etd' || CLOCK.includes(name)) {
      const sent = name === 'etd' ? clockCell(value, flight.date) : clock.cells[name];
      put(column, name === 'etd' ? sameDate && untouched(name) : sameClock, () => sent);
      if (row[column] !== written(value)) {
        note(column, written(value), sent, clock.moved.has(name)
          ? 'It is earlier than the time before it, so it is taken as past midnight, on the next day. Check the times.'
          : 'A time without a date is sent as UTC on the date of the flight.');
      }
    } else {
      put(column, untouched(name), () => {
        if (DURATIONS.has(name)) return hoursCell(value);
        if (FLIGHT_FIELDS[name] === 'flag') return flagCell(value);
        return FLIGHT_FIELDS[name] === 'number' ? unitCell(value, CONVERT[name]) : written(value);
      });
    }
  }
  for (const [column, name] of Object.entries(DETAILS)) {
    if (name !== 'etd' && !CLOCK.includes(name)) continue;
    // The date is local and the times are UTC, so a day apart is nothing odd.
    const far = FULL_TIME.test(row[column])
      && Math.abs(Date.parse(row[column].slice(0, 10)) - Date.parse(flight.date)) > DAY;
    if (far && !(sameDate && untouched(name))) {
      note(column, flight.date, row[column], 'This time is more than a day from the date of the flight. Check both.');
    }
  }
  for (const [name, before] of clock.disordered) {
    const [earlier, later] = [before, name].map(key => Object.keys(DETAILS).find(column => DETAILS[column] === key));
    note('Order of times', row[earlier], row[later], 'The second should not be before the first. Check the times.',
      tidy((Date.parse(row[later]) - Date.parse(row[earlier])) / 3600000), { whose: [earlier, later] });
  }

  const aircraft = aircraftOf(book, flight);
  const model = modelOf(aircraft);
  put('Aircraft ID', sameAircraft(book, flight, original), () => written(aircraft.tail).trim());
  row['Aircraft Type'] = typeOf(book, flight, original);
  if (model && blank(row['Aircraft Type'])) {
    leave('Aircraft Type', model, 'Garmin’s own entry has no type, and is sent back as it was.');
  } else if (model && row['Aircraft Type'].trim() !== model) {
    note('Aircraft Type', model, row['Aircraft Type'], 'Garmin’s own name for the type is sent.');
  }
  if (none(flight.operator) && !none(aircraft.operator)) {
    if (!original) {
      row['Aircraft Operator'] = written(aircraft.operator);
      if (names) {
        note('Aircraft Operator', '', row['Aircraft Operator'], 'It is taken from the aircraft, because the flight has none.');
      }
    } else if (blank(row['Aircraft Operator'])) {
      leave('Aircraft Operator', written(aircraft.operator), 'It is on the aircraft, and Garmin’s own entry has none.');
    }
  }

  // Those typed in and those linked, each once.
  for (const [column, typedIn, linked] of [['Student Name', 'studentName', 'studentIds'],
    ['Instructor Name', 'instructorName', 'instructorIds']]) {
    const typed = written(flight[typedIn]);
    const seen = new Set(typed.split(';').map(squash));
    const more = [];
    const met = new Map(); // the people linked, by name
    for (const id of new Set(flight[linked] ?? [])) {
      const name = written(book.people.find(p => p.id === id)?.name);
      if (blank(name)) leave(labelOf(linked), id, 'There is no name for this person in your logbook.');
      else if (!seen.has(squash(name))) more.push(name);
      seen.add(squash(name));
      if (!blank(name)) met.set(squash(name), [...met.get(squash(name)) ?? [], name]);
    }
    for (const alike of met.values()) {
      if (names && alike.length > 1) {
        note(labelOf(linked), alike.join('; '), alike[0], 'These people have the same name, so it is sent once.');
      }
    }
    if (more.length) {
      row[column] = [typed, ...more].filter(name => !blank(name)).join('; ');
      if (names && !blank(typed)) {
        note(column, typed, row[column], 'The name typed in and the people chosen on the flight are both sent.');
      }
    }
  }

  const sameRoute = ['from', 'to'].map((name, i) => {
    const column = ['Departure', 'Destination'][i];
    const same = !!original && sameAirport(book, cell(column), flight[name]);
    put(column, same, () => airportCell(book, flight[name]));
    if (!same && row[column] !== written(flight[name])) {
      note(column, flight[name], row[column], 'Garmin’s code for this airport has a K in front.', null, FORMAT);
    }
    return same;
  }).every(Boolean);

  if (original && !sameRoute) {
    const route = ['Departure', 'Destination'].map(column => cell(column).trim() || '?').join(' to ');
    for (const [column, name] of [['Distance', 'distance'], ['Route', 'route']]) {
      if (blank(row[column]) || !untouched(name)) continue;
      note(column, route, row[column], 'This is the original for those airports, and an airport of the flight has been '
        + 'changed since. Check it.', null, THEIRS);
    }
  }

  const { distance, figures } = calculated(flight, book);
  const sameInputs = {
    'Solo Duration': sameTotal && untouched('dual'), 'Cross Country Duration': sameTotal && sameRoute,
    'Flight Duration': untouched('timeOff', 'timeOn'),
  };
  for (const [column, value] of Object.entries(figures)) {
    const theirs = cell(column);
    const differ = value === null ? !blank(theirs) : differs(column, theirs, value);
    const own = value === null ? null : settle(column, value);
    put(column, sameInputs[column], () => (own === null ? '' : hoursOr(column, own)));
    if (!differ || !original) continue;
    const delta = blank(theirs) || own === null ? null : gap(Number(theirs), own);
    if (!sameInputs[column]) {
      if (blank(theirs) && !row[column]) continue;
      note(column, theirs, row[column], blank(theirs) ? 'Worked out by your logbook. Garmin’s own entry has none.'
        : own === null ? 'It cannot be worked out again, because an airport is not in your logbook.'
          : 'Worked out again, because the flight was changed after the import.', delta, THEIRS);
    } else if (own !== null) {
      note(column, plain(own), theirs, 'Garmin’s own figure is sent. Your logbook works it out differently.',
        delta === null ? null : -delta);
    }
  }
  if (figures['Cross Country Duration'] === null && !sameInputs['Cross Country Duration']) {
    const lost = [...new Set([flight.from, flight.to])].filter(name => !findAirport(book.airports, written(name)));
    note('Cross Country Duration', lost.map(name => written(name) || 'blank').join(', '), '', 'It is left blank, because it '
      + 'cannot be worked out without the airport.', null, { whose: ['Unknown airport', 'file'] });
  }
  const inAir = figures['Flight Duration'];
  // By the times in the file, where one held without its date has got one.
  const inFile = airborne({ timeOff: row['Time Off'], timeOn: row['Time On'] });
  if (inFile - flight.total > 1 + 1e-9) {
    note('Takeoff to landing', plain(flight.total), plain(tidy(inFile)), 'The time from takeoff to landing is more than an '
      + 'hour longer than the total. Check the times.', gap(flight.total, tidy(inFile)), { whose: ['Total time', 'takeoff to landing'] });
  }

  // Worked out only for a flight that did not come from Garmin, and when nothing was recorded.
  if (!original) {
    const fill = (column, name, value, why) => {
      if (flight[name] !== undefined || Object.hasOwn(bad, name)) return;
      row[column] = value;
      note(column, '', value, why);
    };
    const miles = Object.hasOwn(bad, 'distance') ? 0 : flight.distance ?? distance;
    if (miles > 0) {
      fill('Distance', 'distance', plain(tidy(miles / CONVERT.distance(1))), 'Worked out from the airports, in metres.');
      if (inAir > 0) {
        fill('Average Speed', 'avgSpeed', plain(tidy(miles / inAir / CONVERT.avgSpeed(1))),
          'Worked out from the distance and the times, in metres per second.');
      }
    }
    if (aircraft.category === 'SIM') {
      fill('Simulator Duration', 'simTime', row['Total Duration'], 'The total time, because the aircraft is a simulator.');
    }
  }

  const { groundGiven: given, groundReceived: received } = flight;
  const ground = [given, received].filter(value => value !== undefined);
  const theirs = cell('Ground Instruction Duration');
  const sameGround = !!original && !Object.hasOwn(bad, 'groundGiven') && !Object.hasOwn(bad, 'groundReceived')
    && (blank(theirs) ? !ground.length : ground.length === 1 && ground[0] === Number(theirs));
  put('Ground Instruction Duration', sameGround,
    () => (ground.length ? hoursCell(sum(given ?? 0, received ?? 0)) : ''));
  const sides = [['given', given], ['received', received]].filter(([, value]) => value > 0);
  // An import would take it for the other one.
  const misread = sides.length === 1 && (given > 0) !== (flight.cfi > 0);
  if (sides.length > 1 || misread) {
    note('Ground Instruction Duration', sides.map(([side, value]) => `${side} ${plain(value)}`).join(', '),
      row['Ground Instruction Duration'],
      'Garmin has one column for ground instruction and does not say which way it went.');
  }

  // The form has the answer and the number of holds in separate boxes, so the two may not agree.
  const sameHolds = untouched('holds', 'holding');
  const noHolding = flight.holding === false || (flight.holding === undefined && original?.fields.holding === true);
  put('Holding Patterns', sameHolds, () => (noHolding && flight.holds > 0 ? '' : numberCell(flight.holds)));
  if (flight.holding === true && !(flight.holds > 0)) {
    leave(labelOf('holding'), 'Yes', 'Garmin has only the number of holds.');
  }
  if (flight.holding === false && !(isNumber(row['Holding Patterns']) && Number(row['Holding Patterns']) === 0)) {
    leave(labelOf('holding'), 'No', 'Garmin has only the number of holds.');
  }
  if (flight.holds > 0 && !sameHolds && noHolding) {
    leave(labelOf('holds'), text('holds'), 'The flight is no longer marked as having holding.');
  } else if (flight.holds > 0 && !sameHolds && flight.holding === undefined) {
    note('Holding Patterns', '', row['Holding Patterns'], 'The flight has a number of holds, but does not say that '
      + 'there was holding.');
  }
  put('Track Nav Aid', untouched('tracking'), () => flagCell(flight.tracking));

  const moved = []; // [name, text] of what goes into the remarks
  const sameApproaches = untouched('approaches', 'approachList');
  const approaches = sameApproaches ? null : approachCell(book, flight);
  put('Approaches', sameApproaches, () => approaches ?? (flight.approaches === 0 && !blank(cell('Approaches')) ? '0' : ''));
  if (approaches !== null) {
    const codes = flight.approachList.filter(({ airport }) => airportCell(book, airport) !== written(airport));
    if (codes.length) {
      note('Approaches', text('approachList'), approaches, 'Garmin’s code for an airport has a K in front.', null, FORMAT);
    }
  } else if (!sameApproaches) {
    if (flight.approachList?.length) {
      leave(labelOf('approachList'), text('approachList'), 'The list does not give the flight’s number of approaches, or cannot be '
        + 'written in Garmin’s form.');
    }
    if (flight.approaches > 0) moved.push(['approaches', text('approaches'), text('approaches')]);
  }
  const details = (flight.approachList ?? []).filter(({ suffix, circling }) => !none(suffix) || !none(circling));
  if (details.length && row.Approaches) {
    leave('Approach suffix and circling', textOf('approachList', details, book), 'Garmin has no place for these.');
  }

  // The remarks
  const people = [];
  const remark = (name, from, words) => {
    const label = labelOf(name);
    if (names) people.push([label, from, words]);
    else leave(label, from, 'Names and notes are left out.');
  };
  if (flight.passengers?.some(name => !none(name))) {
    remark('passengers', text('passengers'), flight.passengers.filter(name => !none(name)).join('; '));
  }
  const crew = (flight.crew ?? []).map(({ name, role }) => [name, role && `(${role})`].filter(Boolean).join(' ')).filter(Boolean);
  if (crew.length || (!names && flight.crew?.length)) remark('crew', text('crew'), crew.join('; '));
  for (const name of REMARKED) if (!none(flight[name])) remark(name, text(name), written(flight[name]));
  for (const [name, value] of Object.entries(flight.custom ?? {})) {
    if (none(value)) continue;
    const words = typeof value === 'object' ? JSON.stringify(value) : String(value);
    if (names) people.push([name, words, words]);
    else leave(name, words, 'Names and notes are left out.');
  }
  if (flight.safety > 0) moved.unshift(['safety', text('safety'), `${plain(flight.safety)} h`]);
  const extras = [...people, ...moved.map(([name, from, words]) => [labelOf(name), from, words])].map(([label, from, words]) => {
    const part = `${label}: ${words}`;
    note(label, from, `Remarks: ${part}`, 'Garmin has no column for this here, so it goes in the remarks.');
    return part;
  });
  const notes = untouched('notes') ? cell('Remarks') : written(flight.notes);
  if (!names && !blank(notes)) leave('Remarks', notes, 'Names and notes are left out.');
  row.Remarks = [names ? notes : '', ...extras].filter(part => !blank(part)).join(' | ');
  if (names && !extras.length) row.Remarks = notes;

  if (names) {
    const reachable = (flight.crew ?? []).filter(({ email, phone }) => !none(email) || !none(phone));
    if (reachable.length) {
      leave('Email and phone of people aboard', textOf('crew', reachable, book), 'Garmin has no place for these.');
    }
  } else {
    for (const column of PERSONAL) {
      if (!blank(row[column])) leave(column, row[column], 'Names and notes are left out.');
      row[column] = '';
    }
  }
  if (flight.safetyPilotIds?.length) leave(labelOf('safetyPilotIds'), text('safetyPilotIds'), 'Garmin has no place for this.');
  for (const name of unsentFields(flight)) leave(labelOf(name), text(name), 'Garmin has no place for this.');
  return { row, changes, notSent };
}

const table = (header, rows) => writeCsv([header, ...rows.map(row => header.map(column => row[column] ?? ''))]);

// Garmin's entries file for these flights. What came from Garmin and has not been edited goes back exactly
// as it came. `changes` has all that is altered or left out, one by one, and `notSent` the names of what is
// left out; `names: false` leaves out the people on a flight, its notes and squawks, and the operator.
export function writeEntries(book, flightIds, { names = true } = {}) {
  const { flights, skipped } = sendable(book, flightIds);
  const made = flights.map(flight => entryRow(book, cleaned(flight), names));
  return {
    csv: table(ENTRY_HEADER, made.map(({ row }) => row)),
    skipped,
    changes: made.flatMap(({ changes }) => changes),
    notSent: [...new Set(made.flatMap(({ notSent }) => notSent))],
  };
}

// The names in Garmin's own aircraft types file, for `knownNames` below.
export const typeNames = text => records(text, ['Name', 'FAA Category']).flatMap((row, i) => {
  if (Object.values(row).every(blank)) return [];
  if (blank(row.Name)) throw new Error(`Row ${i + 2} of this file: the aircraft type has no name.`);
  return [row.Name];
});

function typeRow(name, aircraft) {
  const row = { Name: name, Simulator: flagCell(aircraft.category === 'SIM') };
  [row['FAA Category'], row['FAA Class']] = FAA_CLASS[aircraft.category] ?? ['', ''];
  for (const [column, field] of Object.entries(TYPE_TEXT)) row[column] = written(aircraft[field]);
  for (const [column, field] of Object.entries(TYPE_NUMBERS)) row[column] = numberCell(aircraft[field]);
  for (const [column, field] of Object.entries(TYPE_FLAGS)) row[column] = flagCell(aircraft[field] === true);
  return row;
}

// What an aircraft holds that Garmin's types have no column for.
const NO_TYPE_COLUMN = ['typeCode', 'year', 'taa', 'annualDate', 'ifrCertDate', 'operator'];

// Garmin's aircraft types file for the models of these flights that Garmin does not have (`knownNames`),
// or a null `csv` when none is left. `names` are the types in it. `notSent` is what the aircraft hold that is not in it, and the
// answers written FALSE because none is recorded, as {aircraftId} and a change.
export function writeTypes(book, flightIds, knownNames = []) {
  const problems = new Set();
  const notSent = [];
  // `type` where it is of one type: an aircraft can be sent under more than one name.
  const note = (aircraft, type, column, from, to, why, delta) => notSent.push(
    { aircraftId: aircraft.id, type, ...change(type ? [aircraft.id, type] : aircraft.id, column, from, to, why, delta) });
  const uses = new Map();
  const models = new Map(); // type name to the flights of each aircraft written with it
  const known = new Set(knownNames.map(name => name.trim()));
  for (const flight of sendable(book, flightIds).flights) {
    const aircraft = aircraftOf(book, flight);
    const { original } = originalOf(flight);
    const name = typeOf(book, flight, original).trim();
    uses.set(aircraft, (uses.get(aircraft) ?? 0) + 1);
    if (!name) {
      // An entry that Garmin itself has without a type goes back without one.
      if (!modelOf(aircraft)) problems.add(`${aircraft.tail} has no model, so Garmin cannot tell its type.`);
    } else if (!known.has(name)) {
      if (!models.has(name)) models.set(name, new Map());
      models.get(name).set(aircraft, (models.get(name).get(aircraft) ?? 0) + 1);
    }
  }
  for (const aircraft of [...uses].sort(([, a], [, b]) => b - a).map(([a]) => a)) {
    for (const field of NO_TYPE_COLUMN) {
      if (none(aircraft[field])) continue;
      note(aircraft, '', labelOf(field), textOf(field, aircraft[field], book), '', 'Garmin has no place for this on a type.');
    }
  }

  const rows = [...models].map(([name, flown]) => {
    const [first, ...others] = [...flown].sort(([, a], [, b]) => b - a).map(([aircraft]) => aircraft);
    const row = typeRow(name, first);
    if (none(first.category)) note(first, name, 'Simulator', '', row.Simulator, 'Not recorded, so it is sent as FALSE.');
    for (const [column, field] of Object.entries(TYPE_FLAGS)) {
      if (typeof first[field] === 'boolean') continue;
      const held = none(first[field]) ? '' : textOf(field, first[field], book);
      note(first, name, column, held, row[column], held ? 'This is not a yes or a no, so it is sent as FALSE.'
        : 'Not recorded, so it is sent as FALSE.');
    }
    for (const other of others) {
      const theirs = typeRow(name, other);
      const columns = TYPE_HEADER.filter(column => theirs[column] !== row[column]);
      for (const column of columns) {
        note(other, name, column, theirs[column], row[column], `Garmin has one type for all, and the details of ${first.tail} are used.`,
          isNumber(theirs[column]) && isNumber(row[column]) && column in TYPE_NUMBERS
            ? gap(Number(theirs[column]), Number(row[column])) : null);
      }
    }
    if (!FAA_CLASS[first.category] && first.category !== 'SIM') {
      note(first, name, 'FAA Category', none(first.category) ? '' : textOf('category', first.category, book), '',
        'The aircraft has no category that Garmin knows, so category and class are left blank.');
    }
    for (const field of Object.values(TYPE_NUMBERS)) {
      if (!none(first[field]) && !Number.isFinite(first[field])) {
        note(first, name, labelOf(field), textOf(field, first[field], book), '', 'This is not a number, so it is not sent.');
      }
    }
    return row;
  });
  return { csv: rows.length ? table(TYPE_HEADER, rows) : null, names: [...models.keys()], problems: [...problems], notSent };
}
