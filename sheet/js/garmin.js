// Garmin's logbook entries file, turned into flights, and flights turned into files for Garmin.
// No DOM or storage.

import { derive, airborne, soloHours, findAircraft, FULL_TIME } from './calc.js';
import { records, writeCsv } from './csv.js';
import { FLIGHT_FIELDS, IMPORT_SOURCES } from './fields.js';
import { code } from './flightform.js';
import {
  aircraftFor, attachedChanges, blank, change, comparer, gap, isDate, isNumber, makeImporter, nightStops, placer, plain, sum, typedIn,
  withoutAllStops, withSolo, written,
} from './importer.js';
import { isAddedTo, isLinked } from './links.js';
import { findAirport, isFlight, isUS, kForm, newFlight, withoutK, trackingDone } from './model.js';
import { garminCode, renamedCode, renamedWhy } from './rename.js';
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
// Kept only in the original row: the aircraft record says these, or the app works them out by its own rules. A solo
// figure may also become the flight's typed solo: see toFlight.
const NO_FIELD = ['Aircraft ID', 'Aircraft Type', 'Flight Duration', 'Solo Duration', 'Cross Country Duration'];

const REQUIRED = ['Date', 'Aircraft ID', 'Time Off', 'Total Duration', 'Departure', 'Destination',
  ...Object.keys(HOURS), ...Object.keys(LANDINGS), 'Approaches', 'Holding Patterns', 'Track Nav Aid', 'Remarks'];
const KNOWN = new Set([...Object.keys(HOURS), ...Object.keys(LANDINGS), ...Object.keys(DETAILS), ...SPECIAL, ...NO_FIELD]);

// Something worked out, without the noise of the arithmetic.
const tidy = value => Number(value.toFixed(6));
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

  // A count of holds does not say that holding was done for currency: only the pilot ticks that.
  // "No" and "not recorded" differ, so FALSE is not taken for a "no".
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

// What the logbook works out by its own rules where Garmin has a figure; null for what it cannot.
function calculated(flight, book) {
  const { distance, xc, xcUnknown } = derive(flight, book);
  const figures = {
    'Solo Duration': soloHours(flight, findAircraft(book, flight.aircraftId)), 'Cross Country Duration': xcUnknown ? null : xc,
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
    addFormat('Track Nav Aid', '', 'Kept as not recorded. Your logbook counts tracking from the approaches and holds.');
  }
  return changes;
}

// The flight an entry would become, the listed airports it needs that the book lacks, the codes that could
// not be placed, and in `changes` where the flight differs from the file. `edits` ({aircraftId?, from?,
// to?, total?, night?, pic?, dual?, cfi?}, or null) replace the file's values.
export function toFlight(entry, book, list, edits) {
  const { place, airports, unknown } = placer(book, list);
  const changes = typedIn(edits);
  const total = changes.total ?? entry.total;
  const { night = 0, groundGiven, groundReceived, ...fields } = structuredClone(entry.fields);
  // Garmin does not say which way ground instruction went, so it goes with the instruction given.
  const ground = groundGiven ?? groundReceived;
  const side = (changes.cfi ?? fields.cfi) > 0 ? 'groundGiven' : 'groundReceived';
  const made = newFlight({
    ...withoutAllStops(fields), ...(ground !== undefined && { [side]: ground }), source: 'garmin',
    imported: { garmin: entry.key, garminRow: { ...entry.row } }, date: entry.date,
    aircraftId: aircraftFor(entry.tail, book.aircraft), from: place(edits?.from ?? entry.from), to: place(edits?.to ?? entry.to),
    total, night: total >= 0 ? Math.min(night, total) : night, ...changes,
  });
  // A cell that cannot be read as a number stays in the row, and is listed.
  const flight = withSolo(made, Number(entry.row['Solo Duration']));
  const known = { ...book, airports: [...book.airports, ...airports] };
  return { flight, airports, unknown, changes: importChanges(entry, flight, known, edits, unknown) };
}

const FLAG_COLUMNS = new Set(['Track Nav Aid', ...Object.keys(DETAILS).filter(c => FLIGHT_FIELDS[DETAILS[c]] === 'flag')]);
const NUMBER_COLUMNS = new Set([...Object.keys(HOURS), ...Object.keys(LANDINGS), 'Total Duration', 'Flight Duration',
  'Solo Duration', 'Cross Country Duration', 'Ground Instruction Duration', 'Approaches',
  ...Object.keys(DETAILS).filter(c => FLIGHT_FIELDS[DETAILS[c]] === 'number')]);

// What a row is known by before others like it are taken into account.
const rowBase = row => baseKey({ text: name => written(row[name]).trim() });
const TELLING = ['Departure', 'Destination', 'Total Duration'];

// The approaches of a cell with `write` applied to the airport, the first of the three in an item.
const withApproachAirports = (cell, write) => cell.replace(/'([^']*)'(?=\s*'[^']*'\s*'[^']*'\s*\(\d+\))/g,
  (whole, airport) => `'${write(airport)}'`);

// A row with `write` applied to every airport in it.
const withAirports = (row, write) => ({
  ...row, ...Object.fromEntries(['Departure', 'Destination'].filter(name => Object.hasOwn(row, name)).map(name => [name, write(row[name])])),
  ...(typeof row.Approaches === 'string' && { Approaches: withApproachAirports(row.Approaches, write) }),
});

// Whether two rows have the same in every cell.
export const sameRow = (a, b) => !!a && !!b && a['Time Off'] === b['Time Off'] && a.Date === b.Date
  && Object.keys({ ...a, ...b }).every(column => written(a[column]) === written(b[column]));
// Whether two rows have the same takeoff time and are alike in the cells that tell such rows apart.
export const tiedRows = (a, b) => !!a && !!b
  && ['Time Off', ...TELLING].every(name => written(a[name]).trim() === written(b[name]).trim())
  && rowBase(a) === rowBase(b);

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

// Where a flight that is already there differs from an entry that is to go with it, cell by cell of its row.
export function attachChanges(entry, flight, book) {
  const { row } = entry;
  const cells = cellsOf(row, 0);
  const theirs = fieldsOf(row, cells);
  const see = comparer(row, book);
  const aircraft = aircraftOf(book, flight);
  const { figures } = calculated(flight, book);
  for (const column of Object.keys(row).filter(name => !blank(row[name]))) {
    const name = HOURS[column] ?? LANDINGS[column] ?? DETAILS[column];
    const kind = FLIGHT_FIELDS[name];
    if (column === 'Date') see.text(column, flight.date, { isSame: (a, b) => a.trim() === b });
    else if (column === 'Aircraft ID') see.tail(column, written(aircraft?.tail));
    else if (column === 'Aircraft Type') see.text(column, written(aircraft?.model));
    else if (column === 'Departure') see.airport(column, written(flight.from));
    else if (column === 'Destination') see.airport(column, written(flight.to));
    else if (column === 'Total Duration') see.figure(column, cells.amount(column), flight.total);
    else if (Object.hasOwn(figures, column)) {
      const own = figures[column];
      see.figure(column, cells.amount(column), own === null ? undefined : settle(column, own),
        { isSame: () => own !== null && !differs(column, row[column], own) });
    } else if (column === 'Ground Instruction Duration') {
      const sides = [flight.groundGiven, flight.groundReceived].filter(value => value !== undefined);
      see.figure(column, cells.amount(column), sides.length ? sides.reduce(sum) : undefined);
    } else if (column === 'Approaches') {
      const left = [...flight.approachList ?? []];
      const same = theirs.approaches === flight.approaches && (theirs.approachList ?? []).every(item => {
        const at = left.findIndex(other => see.sameApproach(item, other));
        if (at >= 0) left.splice(at, 1);
        return at >= 0;
      });
      see.text(column, flight.approachList?.length ? shown('approachList', flight.approachList, [book]) : written(flight.approaches),
        { isSame: () => same });
    } else if (column === 'Track Nav Aid') {
      // Garmin has no way to say that it was not recorded.
      if (theirs.tracking && !flight.tracking) see.flag(column, flight.tracking ?? '');
      else see.text(column, flagCell(flight.tracking), { isSame: (a, b) => a.trim().toUpperCase() === b, isFormat: () => !flight.tracking });
    } else if (column === 'Remarks') see.text(column, written(flight.notes));
    else if (kind === 'text') (name === 'etd' || CLOCK.includes(name) ? see.clock : see.text)(column, written(flight[name]));
    else if (kind === 'flag') see.flag(column, flight[name]);
    else if (Object.hasOwn(CONVERT, name)) {
      // Whatever the unit, to the last digits that the conversion leaves.
      see.figure(column, theirs[name], flight[name], {
        isSame: (a, b) => Math.abs(a - b) <= Math.abs(a) * 1e-9, cell: own => unitCell(own, CONVERT[name]),
      });
    } else if (name) see.figure(column, theirs[name], flight[name]);
    else see.custom(column, flight);
  }
  return attachedChanges(IMPORT_SOURCES.garmin.name, entry, flight, see.found);
}

export const { addEntries, holders, relate, laterChanges, standing } = makeImporter({
  id: 'garmin', ...IMPORT_SOURCES.garmin, toFlight, attachChanges, sameRow, tiedRows, rowBase, withAirports, keyBase: key => key.split('|')[0],
  keyIsCertain: true, known: ['Date', 'Aircraft ID', 'Departure', 'Destination', 'Total Duration'], header: ENTRY_HEADER, numberColumns: NUMBER_COLUMNS, flagColumns: FLAG_COLUMNS,
  text: {
    clash: 'A different entry with the same takeoff time, airports and total was imported under this key. '
      + 'Enter this one in Flightlog by hand.',
    unsure: 'The entry in the file may be the same one or a different one with the same takeoff time.',
  },
});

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

// In the order they happen.
const CLOCK = ['timeOut', 'timeOff', 'timeOn', 'timeIn'];
const DURATIONS = new Set(['ete', 'simTime', 'examiner']);
// Left blank, with the remarks, when names are not to be sent.
const PERSONAL = ['PIC Name', 'Student Name', 'Instructor Name', 'Instructor Certificate ID',
  'Instructor Certificate Expiration', 'Aircraft Operator', 'Squawks'];
// Counts, amounts and answers, which nothing checks when a logbook is opened.
const NUMBERS = [...Object.keys(FLIGHT_FIELDS).filter(name => FLIGHT_FIELDS[name] === 'number'),
  ...Object.values(LANDINGS), 'nightFullStop', 'approaches', 'solo'];
const FLAGS = [...Object.keys(FLIGHT_FIELDS).filter(name => FLIGHT_FIELDS[name] === 'flag'), 'holding', 'tracking'];
// What every flight has, where nothing recorded is zero.
const CORE = new Set([...Object.values(HOURS), ...Object.values(LANDINGS), 'approaches']);
// Text with no column, put in the remarks.
const REMARKED = ['instructorNotes', 'onDuty', 'offDuty'];
// Fields that writeEntries deals with by name.
const HANDLED = new Set([...Object.values(DETAILS), ...REMARKED, 'groundGiven', 'groundReceived', 'approachList',
  'crew', 'custom', 'imported', 'solo']);

const none = value => value === undefined || value === null || (typeof value === 'string' && blank(value));
// Two decimals, or as many as the value has: a value held is never rounded.
export function hoursCell(value) {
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

// Whether the flight is on a simulator where the aircraft Garmin's cell names is not, or the other way round.
// An aircraft that cannot be told counts as no simulator.
const movedSimulator = (book, flight, original) => {
  const theirs = written(original?.row['Aircraft ID']).trim();
  const isSim = id => findAircraft(book, id)?.category === 'SIM';
  return isSim(flight.aircraftId) !== isSim(theirs && aircraftFor(theirs, book.aircraft));
};

// Garmin ties an entry to its type by this text, so both files must write it alike.
const typeOf = (book, flight, original) => {
  const theirs = written(original?.row['Aircraft Type']);
  // An entry linked to the pilot's own flight, and with no type, says nothing against theirs.
  const usable = sameAircraft(book, flight, original) && !(blank(theirs) && isAddedTo(flight, 'garmin'));
  return usable ? theirs : modelOf(aircraftOf(book, flight));
};

// Whether a cell of Garmin's still names the airport on the flight, however the two are written.
export function sameAirport(book, cell, stored) {
  const theirs = code(cell);
  const own = written(stored);
  if (!theirs || !own) return theirs === own;
  const found = findAirport(book.airports, theirs);
  return theirs === own || withoutK(book.airports, theirs) === withoutK(book.airports, own)
    || (!!found && found === findAirport(book.airports, own));
}

const airportCell = (book, stored) => garminCode(book.airports, written(stored));

// A time of day in any form that ForeFlight's reader takes: 9:05, 0905, 14:40:00, 15:00Z, 10:00-05:00 or
// 2:30 PM, or a date before one of the first of these. As {date, hour, minute, second, offset}, with `offset`
// in minutes from UTC, or null for anything else.
export function clockParts(value) {
  const text = written(value).trim();
  const half = /^(1[0-2]|0?[1-9]):([0-5]\d)(?::([0-5]\d))?\s*([ap])\.?m\.?$/i.exec(text);
  if (half) {
    const [, hour, minute, second = '00', part] = half;
    return { hour: Number(hour) % 12 + (part.toLowerCase() === 'p' ? 12 : 0), minute: Number(minute), second, offset: 0 };
  }
  const found = /^(?:(\d{4}-\d{2}-\d{2})[T ])?([01]?\d|2[0-3]):?([0-5]\d)(?::([0-5]\d(?:\.\d+)?))?(Z|([+-])(\d{2}):?(\d{2}))?$/.exec(text);
  if (!found || (found[1] && !isDate(found[1]))) return null;
  const [, date, hour, minute, second = '00', , sign, hours, minutes] = found;
  const offset = sign ? (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) : 0;
  return { date, hour: Number(hour), minute: Number(minute), second, offset };
}

// With its date and in UTC already.
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;

// Garmin reads a time as UTC, on the date given or else on the date of the row.
function clockCell(time, date) {
  const held = written(time);
  const parts = MOMENT.test(held) ? null : clockParts(held);
  if (!parts) return held;
  const { hour, minute, second, offset } = parts;
  const at = Date.parse(`${parts.date ?? date}T00:00:00Z`) + (hour * 60 + minute - offset) * 60000;
  return `${new Date(at).toISOString().slice(0, 17)}${second}Z`;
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
    const bare = cell !== held && !clockParts(held).date;
    if (bare && Date.parse(cell) < last) {
      cell = clockCell(held, nextDay(flight.date));
      moved.add(name);
    }
    cells[name] = cell;
    if (!MOMENT.test(cell)) continue;
    if (Date.parse(cell) < last) disordered.push([name, before]);
    last = Date.parse(cell);
    before = name;
  }
  return { cells, moved, disordered };
}

// A code that the airport was renamed from goes out as its code of now.
const currentCell = (book, text) => {
  const now = renamedCode(book, text);
  return now ? airportCell(book, now) : text;
};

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
const unlikeFields = (a, b) => {
  const held = (flight, name) => JSON.stringify((name === 'nightFullStop' ? nightStops(flight) : flight[name]) ?? null);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter(name => !['id', 'updated', 'source'].includes(name) && held(a, name) !== held(b, name))
    .map(labelOf);
};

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
  // A flight the pilot logged, with the row beside it: what they did not record is worked out as if there were none.
  const beside = !!original && isAddedTo(flight, 'garmin');
  // Any row that was linked was never read into the flight.
  const unread = !!original && isLinked(flight, 'garmin');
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
  if (!beside && sameTotal && original.fields.night > flight.total && flight.night === flight.total) {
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
          : clockParts(value)?.date ? 'The same time, written as Garmin writes it.'
            : 'A time without a date is sent as UTC on the date of the flight.');
      } else if (!(name === 'etd' ? sameDate && untouched(name) : sameClock) && !blank(sent) && !MOMENT.test(sent)) {
        note(column, sent, sent, 'This is not a time of day that can be read. It is sent as written.');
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
  } else if (unread && !model && !blank(row['Aircraft Type'])) {
    note('Aircraft Type', '', row['Aircraft Type'], 'Garmin’s own name for the type is sent. Your aircraft has none.');
  }
  if (none(flight.operator) && !none(aircraft.operator)) {
    if (!original || beside) {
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
    const held = row[column];
    row[column] = currentCell(book, held);
    const old = [held, written(flight[name])].find(one => renamedCode(book, one));
    const from = row[column] === held ? written(flight[name]) : held;
    if (old && row[column] !== from) {
      note(column, from, row[column], renamedWhy(book, old), null, same && from === cell(column) ? THEIRS : {});
    } else if (!same && row[column] !== written(flight[name])) {
      note(column, flight[name], row[column], 'Garmin’s code for this airport has a K in front.', null, FORMAT);
    } else if (unread && same && row[column] !== written(flight[name])) {
      note(column, written(flight[name]), row[column], 'The same airport, written the way Garmin has it.', null, FORMAT);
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
  const sameInputs = beside ? {} : {
    'Solo Duration': sameTotal && untouched('dual', 'cfi', 'sic') && !(flight.safety > 0)
      && !movedSimulator(book, flight, original)
      // A typed solo that was changed. A flight brought in before it could be typed has none.
      && (!(flight.cfi > 0) || flight.solo === undefined || flight.solo === Number(cell('Solo Duration'))),
    'Cross Country Duration': sameTotal && sameRoute,
    'Flight Duration': untouched('timeOff', 'timeOn'),
  };
  for (const [column, value] of Object.entries(figures)) {
    const theirs = cell(column);
    const differ = value === null ? !blank(theirs) : differs(column, theirs, value);
    const own = value === null ? null : settle(column, value);
    put(column, !!sameInputs[column], () => (own === null ? '' : hoursOr(column, own)));
    // Beside a flight of the pilot's, Garmin's figures are listed with the rest of its row below.
    if (!differ || !original || beside) continue;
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

  if (flight.solo > 0 && (row['Solo Duration'] === '' || differs('Solo Duration', row['Solo Duration'], flight.solo))) {
    leave(labelOf('solo'), plain(flight.solo), findAircraft(book, flight.aircraftId)?.category === 'SIM'
      ? 'A simulator counts no solo time.' : 'Solo is sent as your logbook counts it, not as typed.');
  }

  // Worked out only for a flight that did not come from Garmin, and when nothing was recorded.
  if (!original || beside) {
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
  const noHolding = flight.holding === false;
  const sameHolds = untouched('holds') && !noHolding;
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
  const tracked = trackingDone(flight);
  // Earlier imports ticked holding from a count of holds, which changes nothing about tracking.
  const fromImport = flight.holding === true && original?.fields.holds > 0;
  const sameTracking = untouched('tracking', 'approaches', 'holds', ...fromImport ? [] : ['holding']);
  put('Track Nav Aid', sameTracking, () => flagCell(tracked));
  const sentTracked = row['Track Nav Aid'].trim().toUpperCase() === 'TRUE';
  if (sentTracked !== tracked) {
    note('Track Nav Aid', flagCell(tracked), row['Track Nav Aid'], 'Garmin’s own cell is sent back. Your logbook counts '
      + 'tracking from the approaches and holds.');
  } else if (typeof flight.tracking === 'boolean' && flight.tracking !== tracked) {
    note('Track Nav Aid', flagCell(flight.tracking), row['Track Nav Aid'], 'Tracking is counted from the approaches and '
      + 'holds, not from what was recorded.');
  } else if (original && (cell('Track Nav Aid').trim().toUpperCase() === 'TRUE') !== tracked) {
    note('Track Nav Aid', cell('Track Nav Aid'), row['Track Nav Aid'], 'Worked out again, because the flight was changed '
      + 'after the import.', null, THEIRS);
  }

  const moved = []; // [name, text] of what goes into the remarks
  const sameApproaches = untouched('approaches', 'approachList');
  const approaches = sameApproaches ? null : approachCell(book, flight);
  put('Approaches', sameApproaches, () => approaches ?? (flight.approaches === 0 && !blank(cell('Approaches')) ? '0' : ''));
  const heldApproaches = row.Approaches;
  let oldCode = '';
  row.Approaches = withApproachAirports(heldApproaches, airport => {
    if (renamedCode(book, airport)) oldCode = airport;
    return currentCell(book, airport);
  });
  if (oldCode) {
    note('Approaches', heldApproaches, row.Approaches, renamedWhy(book, oldCode), null, sameApproaches ? THEIRS : {});
  }
  if (approaches !== null) {
    const codes = flight.approachList.filter(({ airport }) => airportCell(book, airport) !== written(airport));
    if (codes.length && !oldCode) {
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

  // These never were on the flight, so every one that is not sent as it was is said.
  for (const column of unread ? Object.keys(original.row) : []) {
    const [from, to] = [cell(column), written(row[column])];
    if (from === to || (blank(from) && blank(to)) || written(flight.custom?.[column]) === from) continue;
    if (changes.some(c => c.column === column && c.from === from && c.to === to)) continue;
    const numbers = NUMBER_COLUMNS.has(column) && isNumber(from) && isNumber(to);
    const personal = !names && (PERSONAL.includes(column) || column === 'Remarks' || !KNOWN.has(column));
    note(column, from, to, personal ? 'Names and notes are left out.' : !ENTRY_HEADER.includes(column)
      ? 'Garmin’s upload file has no column for this.' : blank(to) ? 'Your logbook does not have this, so it is not sent.'
        : 'Your logbook’s value is sent, not Garmin’s original.', numbers ? gap(Number(from), Number(to)) : null,
    { ...THEIRS, ...(numbers && Number(from) === Number(to) && FORMAT) });
    if (blank(to)) notSent.push(column);
  }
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

// The types of a types file, as {name, fields, row}: `fields` as in a logbook's aircraft, with what is
// blank or cannot be read left out, and `row` every cell with anything in it.
export function readTypes(text) {
  typeNames(text); // refused alike
  return records(text, ['Name', 'FAA Category']).filter(row => !Object.values(row).every(blank)).map(row => {
    const fields = {};
    const word = column => (row[column] ?? '').trim();
    const flag = column => ({ true: true, false: false })[word(column).toLowerCase()];
    for (const [column, field] of Object.entries(TYPE_TEXT)) if (word(column)) fields[field] = row[column];
    for (const [column, field] of Object.entries(TYPE_NUMBERS)) if (isNumber(word(column))) fields[field] = Number(word(column));
    for (const [column, field] of Object.entries(TYPE_FLAGS)) if (flag(column) !== undefined) fields[field] = flag(column);
    const category = flag('Simulator') ? 'SIM'
      : Object.keys(FAA_CLASS).find(key => FAA_CLASS[key][1].toLowerCase() === word('FAA Class').toLowerCase());
    if (category) fields.category = category;
    return { name: row.Name.trim(), fields, row: Object.fromEntries(Object.entries(row).filter(([, cell]) => cell !== '')) };
  });
}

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
