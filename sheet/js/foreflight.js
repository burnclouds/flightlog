// ForeFlight's logbook CSV, which holds an aircraft table and a flights table, read into entries and
// aircraft, and these put into a logbook. No DOM or storage.
// The layout is from a third-party synthetic sample and is not yet checked against ForeFlight.

import { csvLines, recordsOf, writeCsv } from './csv.js';
import { derive, soloHours, findAircraft, FULL_TIME } from './calc.js';
import { FLIGHT_FIELDS, IMPORT_SOURCES } from './fields.js';
import { hoursCell, sameAirport } from './garmin.js';
import {
  aircraftFor, attachedChanges, blank, change, comparer, gap, isDate, isNumber, makeImporter, nightStops, placer, plain, typedIn,
  withoutAllStops, withSolo, written,
} from './importer.js';
import { isAddedTo } from './links.js';
import { nextUpdated, originalsOf, same } from './merge.js';
import { findAirport, isFlight, newFlight, ROLES } from './model.js';
import { renamedCode, renamedWhy } from './rename.js';
import { labelOf, shown } from './view.js';

const MARKER = 'ForeFlight Logbook Import';
const SECTIONS = ['Aircraft Table', 'Flights Table'];

// The columns read into one field as they are, by field.
const HOURS = {
  PIC: 'pic', SIC: 'sic', Night: 'night', PICUS: 'picus', IFR: 'ifr', Examiner: 'examiner', NVG: 'nvg',
  Distance: 'distance', ActualInstrument: 'actInst', SimulatedInstrument: 'simInst', HobbsStart: 'hobbsOut',
  HobbsEnd: 'hobbsIn', TachStart: 'tachOut', TachEnd: 'tachIn', DualGiven: 'cfi', DualReceived: 'dual',
  SimulatedFlight: 'simTime', GroundTraining: 'groundReceived', GroundTrainingGiven: 'groundGiven', 'NVG Ops': 'nvgOps',
};
const COUNTS = {
  Holds: 'holds', 'Takeoff Day Towered': 'dayTowerTo', 'Landing Touch-and-Go Day': 'dayTouchGo',
  'Landing Full-Stop Day Towered': 'dayTowerFullStop',
};
// Two columns for one count: [the particular one, which is taken if it is not blank, its twin, the field].
const TWINS = [
  ['Takeoff Day', 'DayTakeoffs', 'dayTo'], ['Takeoff Night', 'NightTakeoffs', 'nightTo'],
  ['Landing Full-Stop Day', 'DayLandingsFullStop', 'dayFullStop'],
  ['Landing Full-Stop Night', 'NightLandingsFullStop', 'nightFullStop'],
];
const TEXTS = {
  Route: 'route', TimeOut: 'timeOut', TimeOff: 'timeOff', TimeOn: 'timeOn', TimeIn: 'timeIn', OnDuty: 'onDuty',
  OffDuty: 'offDuty', InstructorName: 'instructorName', InstructorComments: 'instructorNotes', PilotComments: 'notes',
};
const FLAGS = {
  'Flight Review (FAA)': 'flightReview', 'IPC (FAA)': 'ipc', 'Checkride (FAA)': 'checkride', 'FAA 61.58 (FAA)': 'faa6158',
  'NVG Proficiency (FAA)': 'nvgProficiency',
};
const APPROACHES = [1, 2, 3, 4, 5, 6].map(n => `Approach${n}`);
const PEOPLE = [1, 2, 3, 4, 5, 6].map(n => `Person${n}`);
// Read one by one below, or only kept in the original row: the app works these out by its own rules.
const OTHER = ['Date', 'AircraftID', 'From', 'To', 'TotalTime', 'MultiPilot', 'Solo', 'CrossCountry', 'AllLandings'];
const KNOWN = new Set([...Object.keys(HOURS), ...Object.keys(COUNTS), ...TWINS.flatMap(([a, b]) => [a, b]),
  ...Object.keys(TEXTS), ...Object.keys(FLAGS), ...APPROACHES, ...PEOPLE, ...OTHER]);

// A file without one of these is refused, because what it holds would read as zero or as nothing. Of
// columns listed together, one will do.
const REQUIRED_FLIGHT = ['Date', 'AircraftID', 'From', 'To', 'TimeOut', 'TotalTime', 'PIC', 'SIC', 'Night',
  'ActualInstrument', 'SimulatedInstrument', 'DualGiven', 'DualReceived', 'Holds', 'Approach1', 'PilotComments',
  'Landing Touch-and-Go Day', ['Landing Full-Stop Day', 'DayLandingsFullStop'],
  ['Landing Full-Stop Night', 'NightLandingsFullStop']];
const REQUIRED_AIRCRAFT = ['AircraftID', 'equipType (FAA)', 'aircraftClass (FAA)'];

const AIRCRAFT_TEXTS = { TypeCode: 'typeCode', Make: 'make', Model: 'model', EngineType: 'engineType' };
const AIRCRAFT_FLAGS = {
  'complexAircraft (FAA)': 'complex', 'taa (FAA)': 'taa', 'highPerformance (FAA)': 'hp',
  'pressurized (FAA)': 'pressurized',
};
// Only these words are understood; with any other, nothing is set.
const WORDS = {
  GearType: {
    fixed_tricycle: { rg: false, tw: false }, fixed_tailwheel: { rg: false, tw: true },
    retractable_tricycle: { rg: true, tw: false }, retractable_tailwheel: { rg: true, tw: true },
  },
  'aircraftClass (FAA)': {
    airplane_single_engine_land: { category: 'SEL' }, airplane_multi_engine_land: { category: 'MEL' },
    airplane_single_engine_sea: { category: 'SES' }, airplane_multi_engine_sea: { category: 'MES' },
    rotorcraft_helicopter: { category: 'ROTO' },
  },
};
const SIMULATORS = ['ffs', 'ftd', 'atd', 'batd', 'aatd'];
const AIRCRAFT_KNOWN = new Set(['AircraftID', 'Year', 'equipType (FAA)', ...Object.keys(AIRCRAFT_TEXTS),
  ...Object.keys(AIRCRAFT_FLAGS), ...Object.keys(WORDS)]);

const CLOCKS = ['TimeOut', 'TimeOff', 'TimeOn', 'TimeIn', 'OnDuty', 'OffDuty'];
// 9:05, 0905 or 14:00:00Z, or a date before one of those.
const CLOCK = /^(?:(\d{4}-\d{2}-\d{2})[T ])?([01]?\d|2[0-3]):?[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

// 2:30 PM, 12:05am or 11:59 p.m.
const HALF_DAY = /^(1[0-2]|0?[1-9]):([0-5]\d)(?::[0-5]\d)?\s*([ap])\.?m\.?$/i;

// A time as text that sorts as the clock does: 9:05 before 14:00, and 2:30 PM after both.
function clockOrder(value) {
  const found = HALF_DAY.exec(value);
  if (found) {
    const [, hour, minute, half] = found;
    return `${String(Number(hour) % 12 + (half.toLowerCase() === 'p' ? 12 : 0)).padStart(2, '0')}:${minute}`;
  }
  return value.replace(/^(\d):?(?=\d\d(\D|$))/, '0$1:').replace(/^(\d\d)(?=\d\d(?![\d-]))/, '$1:');
}

function isTime(value) {
  if (HALF_DAY.test(value)) return true;
  const found = CLOCK.exec(value);
  return !!found && (!found[1] || isDate(found[1]));
}

const wordOf = value => value.trim().toLowerCase().replace(/[\s-]+/g, '_');
const kept = row => Object.fromEntries(Object.entries(row).filter(([, cell]) => cell !== ''));

// Reads the cells of one row. What cannot be read stops the import: leaving it out would lose it.
function cellsOf(row, line) {
  const text = name => (row[name] ?? '').trim();
  const refuse = (name, wanted) => {
    throw new Error(`Line ${line} of this file: "${name}" is "${text(name)}", which is not ${wanted}.`);
  };
  const number = (name, value) => {
    const n = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(value) ? Number(value) : NaN;
    if (!Number.isFinite(n)) refuse(name, 'a number');
    if (n < 0) refuse(name, 'zero or more');
    // One too small to hold would read as zero.
    if (n === 0 && /[1-9]/.test(value.split(/e/i)[0])) refuse(name, 'a number that can be held');
    return n;
  };
  // Undefined for a blank cell, which is not zero.
  const amount = name => (text(name) ? number(name, text(name)) : undefined);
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
  return { text, refuse, number, amount, whole, flag };
}

// count;type;runway;airport;suffix;CIRCLE. `item` is null where the parts cannot be told apart.
function approachOf(name, value, { refuse, number }) {
  const parts = value.split(';');
  const [count = '', type = '', runway = '', airport = '', suffix = '', circle = ''] = parts;
  const n = count.trim() ? number(name, count.trim()) : undefined;
  if (n !== undefined && !Number.isSafeInteger(n)) refuse(name, 'an approach with a whole number first');
  const circling = circle.trim().toUpperCase() === 'CIRCLE';
  // A longer suffix is more likely the rest of a part that holds a ";".
  if (n === undefined || parts.length > 6 || suffix.trim().length > 1 || (circle.trim() && !circling)) return { count: n, item: null };
  // Nothing but a count of none: there is no approach to list.
  if (n === 0 && [type, runway, airport, suffix, circle].every(blank)) return { count: n, item: null, none: true };
  return {
    count: n,
    item: { airport, type, runway, count: n, ...(suffix && { suffix }), ...(circling && { circling }) },
  };
}

// name;role;email;phone. Null where the parts cannot be told apart.
function personOf(value) {
  const parts = value.split(';');
  const [name = '', role = '', email = '', phone = ''] = parts;
  return parts.length <= 4 && (blank(email) || email.includes('@')) ? { name, role, email, phone } : null;
}

function flightOf(row, cells, key) {
  const { text, amount, whole, flag } = cells;
  const fields = {};
  const changes = [];
  // Pairs, so that a column of any name, "__proto__" too, is kept.
  const custom = [];
  const put = (name, value) => {
    if (value !== undefined) fields[name] = value;
  };
  // Kept as written among the custom fields, and said.
  const keep = (column, why, to = '') => {
    custom.push([column, row[column]]);
    changes.push(change(key, column, row[column], to, why));
  };

  for (const [column, name] of Object.entries(TEXTS)) put(name, text(column) ? row[column] : undefined);
  for (const [column, name] of Object.entries(HOURS)) put(name, amount(column));
  for (const [column, name] of Object.entries(COUNTS)) put(name, whole(column));
  for (const [column, name] of Object.entries(FLAGS)) put(name, flag(column));
  for (const column of CLOCKS) {
    if (text(column) && !isTime(text(column))) {
      changes.push(change(key, column, row[column], row[column], 'This is not a time of day. It is kept as written.'));
    }
  }
  if (!text('TotalTime')) {
    changes.push(change(key, 'TotalTime', row.TotalTime ?? '', '0', 'TotalTime is blank, so the total is 0.'));
  }

  for (const [column, twin, name] of TWINS) {
    const own = whole(column);
    const other = whole(twin);
    put(name, own ?? other);
    if (own !== undefined && other !== undefined && own !== other) {
      changes.push(change(key, twin, row[twin], row[column],
        `"${column}" says ${own} and "${twin}" says ${other}; "${column}" is used.`, own - other));
    }
  }
  // ForeFlight's night landings are the full stops.
  put('nightLdg', fields.nightFullStop);
  if (fields.dayFullStop !== undefined || fields.dayTouchGo !== undefined) {
    fields.dayLdg = (fields.dayFullStop ?? 0) + (fields.dayTouchGo ?? 0);
  }
  const all = amount('AllLandings');
  const landings = (fields.dayLdg ?? 0) + (fields.nightLdg ?? 0);
  if (all !== undefined && all !== landings) {
    changes.push(change(key, 'AllLandings', row.AllLandings, plain(landings),
      'Your logbook adds up the day and night landings.', landings - all));
  }
  // Worked out by the app's own rules, but a cell that cannot be read is refused all the same.
  amount('Solo');
  amount('CrossCountry');

  // A flag in the logbook, where ForeFlight may hold hours.
  const multi = text('MultiPilot');
  if (['true', 'false'].includes(multi.toLowerCase())) {
    fields.multiPilot = flag('MultiPilot');
  } else if (multi) {
    fields.multiPilot = amount('MultiPilot') > 0;
    keep('MultiPilot', 'Your logbook only records whether a flight was multi-pilot. The figure is kept as a custom field.',
      String(fields.multiPilot));
  }

  const approaches = [];
  let count;
  for (const column of APPROACHES.filter(name => text(name))) {
    const found = approachOf(column, row[column], cells);
    if (found.count !== undefined) count = (count ?? 0) + found.count;
    if (found.item) approaches.push(found.item);
    else if (found.none) changes.push(change(key, column, row[column], '', 'This holds no approach, so none is listed.'));
    else {
      keep(column, 'This approach cannot be split into its parts without guessing, so it is kept whole as a custom field'
        + `${found.count === undefined ? ' and is not counted' : ''}.`);
    }
  }
  if (approaches.length) fields.approachList = approaches;
  put('approaches', count);

  const crew = [];
  for (const column of PEOPLE.filter(name => text(name))) {
    const person = personOf(row[column]);
    if (row[column].split(';').every(blank)) {
      changes.push(change(key, column, row[column], '', 'This names nobody, so no person is added.'));
    } else if (person) crew.push(person);
    else {
      keep(column, 'This cannot be split into a name, role, email and phone without guessing, so it is kept whole as a '
        + 'custom field.');
    }
  }
  if (crew.length) fields.crew = crew;

  custom.push(...Object.entries(row).filter(([column, value]) => !KNOWN.has(column) && !blank(value)));
  if (custom.length) fields.custom = Object.fromEntries(custom);
  return { fields, changes };
}

// `nth` counts the rows with this tail, so that each has warnings of its own.
function aircraftOf(row, { text, whole, flag }, nth) {
  const tail = text('AircraftID');
  const owner = nth > 1 ? [tail, nth] : tail;
  const fields = {};
  const changes = [];
  const unknown = column => changes.push(change(owner, column, row[column], '',
    'This is not a word the app knows for ForeFlight, so nothing is set from it.'));

  for (const [column, name] of Object.entries(AIRCRAFT_TEXTS)) if (text(column)) fields[name] = row[column];
  const year = whole('Year');
  if (year !== undefined) fields.year = year;

  const equipment = wordOf(row['equipType (FAA)'] ?? '');
  const simulator = SIMULATORS.includes(equipment);
  for (const [column, words] of Object.entries(WORDS)) {
    if (!text(column)) continue;
    // A simulator's class is not the category of an aircraft.
    if (simulator && column === 'aircraftClass (FAA)') {
      changes.push(change(owner, column, row[column], '',
        'A simulator has no category of aircraft in your logbook, so this is kept only in the original row.'));
      continue;
    }
    const word = wordOf(row[column]);
    if (Object.hasOwn(words, word)) Object.assign(fields, words[word]);
    else unknown(column);
  }
  if (simulator) Object.assign(fields, { category: 'SIM', faaSimType: row['equipType (FAA)'] });
  else if (equipment && equipment !== 'aircraft') unknown('equipType (FAA)');

  for (const [column, value] of Object.entries(row)) {
    if (!AIRCRAFT_KNOWN.has(column) && !blank(value)) {
      changes.push(change(owner, column, value, '', 'The app has no place for this column of an aircraft.'));
    }
  }
  for (const [column, name] of Object.entries(AIRCRAFT_FLAGS)) {
    const value = flag(column);
    if (value !== undefined) fields[name] = value;
  }
  // A title of another table looks the same, and so may a simulator, so it is not refused.
  if (tail && Object.entries(row).every(([column, value]) => column === 'AircraftID' || blank(value))) {
    changes.push(change(owner, 'AircraftID', row.AircraftID, row.AircraftID,
      'This row holds only a name. It may be an aircraft with no details, or a title that is not one.'));
  }
  const order = Object.keys(row);
  changes.sort((a, b) => order.indexOf(a.column) - order.indexOf(b.column));
  return { tail, fields, row: kept(row), changes };
}

// The file's two tables, each as its header and rows with the line each starts on.
function tables(text) {
  const rows = csvLines(text).filter(({ row }) => !row.every(blank));
  const alone = (row, name) => row?.[0] === name && row.slice(1).every(blank);
  if (!alone(rows[0]?.row, MARKER)) {
    throw new Error(`This file does not begin with a "${MARKER}" line, so it is not the expected export.`);
  }
  const starts = SECTIONS.map(name => {
    const found = rows.flatMap(({ row }, i) => (alone(row, name) ? [i] : []));
    if (found.length !== 1) {
      throw new Error(`This file has ${found.length ? 'more than one' : 'no'} "${name}" line, so it is incomplete or damaged.`);
    }
    return found[0];
  });
  if (starts[0] !== 1) {
    throw new Error(`The "${SECTIONS[0]}" line does not come straight after "${MARKER}" in this file.`);
  }
  if (starts[1] < starts[0]) throw new Error(`"${SECTIONS[1]}" comes before "${SECTIONS[0]}" in this file.`);
  return [rows.slice(starts[0] + 1, starts[1]), rows.slice(starts[1] + 1)];
}

// The rows of a table as {record, line}. A header that lacks a column is refused with what it holds.
function recordsIn(lines, section, required) {
  if (!lines.length) throw new Error(`The "${section}" of this file has no header line, so it is incomplete.`);
  const header = lines[0].row;
  const missing = required.map(names => [names].flat()).filter(names => !names.some(name => header.includes(name)));
  if (missing.length) {
    const quoted = names => names.map(name => `"${name}"`);
    throw new Error(`Line ${lines[0].line} of this file is not a header of the ${section} that is recognised. It has no `
      + `${missing.map(names => quoted(names).join(' or ')).join(', ')} column. It holds: `
      + `${quoted(header.filter(name => !blank(name))).join(', ')}.`);
  }
  return recordsOf(lines, []).map((row, i) => ({ row, line: lines[i + 1].line }));
}

// A date, aircraft, airports and time out say which entry it is; without a time, the date, airports and total.
function baseKey({ text }) {
  const names = text('TimeOut') ? ['Date', 'AircraftID', 'From', 'To', 'TimeOut'] : ['Date', 'From', 'To', 'TotalTime'];
  return names.map(text).join('|');
}

// What tells rows with the same of those apart.
const telling = ({ text }) => (text('TimeOut') ? ['TotalTime'] : ['AircraftID', 'TimeOff']);

const tally = (counts, key) => counts.set(key, (counts.get(key) ?? 0) + 1).get(key);

// Rows sharing a date and time out, or all of the rest without one, are told apart by what they hold, so that
// their order in the file does not matter. Only rows alike in all of that are numbered.
function keysOf(rows) {
  const uses = new Map();
  const bases = rows.map(baseKey);
  for (const base of bases) tally(uses, base);
  const seen = new Map();
  return rows.map(({ text }, i) => {
    let key = bases[i];
    if (uses.get(key) > 1) {
      key = [key, ...telling({ text }).map(text).filter(Boolean)].join('|');
    }
    const times = tally(seen, key);
    return times > 1 ? `${key}#${times}` : key;
  });
}

// {entries, aircraft}. An entry is as Garmin's, by date and then time, and has in `changes` where `fields`
// does not hold what the row says, and in `nth` which it is of several rows that are the same. An aircraft is {tail, fields, row, changes}, with `fields` named as in a
// logbook's aircraft. `row` is every cell with anything in it, as written.
export function readForeflight(text) {
  const [planes, flights] = tables(text);
  const tails = new Map();
  const aircraft = recordsIn(planes, SECTIONS[0], REQUIRED_AIRCRAFT).map(({ row, line }) => {
    const cells = cellsOf(row, line);
    return aircraftOf(row, cells, tally(tails, cells.text('AircraftID')));
  });
  const rows = recordsIn(flights, SECTIONS[1], REQUIRED_FLIGHT)
    .map(({ row, line }) => ({ row, ...cellsOf(row, line) }));
  const keys = keysOf(rows);
  const alike = new Map();
  const entries = rows.map(({ row, ...cells }, i) => {
    const date = cells.text('Date');
    if (!isDate(date)) cells.refuse('Date', 'a date written YYYY-MM-DD');
    const total = cells.amount('TotalTime') ?? 0;
    const { fields, changes } = flightOf(row, cells, keys[i]);
    // Which it is of the rows that are the same in every cell.
    const nth = tally(alike, JSON.stringify(Object.entries(kept(row)).sort(([a], [b]) => (a < b ? -1 : 1))));
    return {
      key: keys[i], service: 'foreflight', date, from: cells.text('From'), to: cells.text('To'), total,
      tail: cells.text('AircraftID'), fields, row: kept(row), changes, ...(nth > 1 && { nth }),
    };
  });
  const compare = (a, b) => (a === b ? 0 : !a ? 1 : !b ? -1 : a < b ? -1 : 1);
  const time = ({ fields }) => {
    const value = (fields.timeOut ?? fields.timeOff)?.trim();
    return value && clockOrder(value);
  };
  return { entries: entries.sort((a, b) => compare(a.date, b.date) || compare(time(a), time(b))), aircraft };
}

// Into the logbook.

const NUMBERS = { ...HOURS, ...COUNTS, ...Object.fromEntries(TWINS.flatMap(([a, b, name]) => [[a, name], [b, name]])) };
// The boxes on the page, by the column they take the place of.
const EDITED = { TotalTime: 'total', Night: 'night', PIC: 'pic', DualReceived: 'dual', DualGiven: 'cfi', From: 'from', To: 'to' };

const samePerson = (a, b) => ['name', 'role', 'email', 'phone'].every(name => written(a[name]).trim() === written(b[name]).trim());

// The cells of the entry's row that the flight does not have as they are, as comparer finds them. It goes by the
// row and not by what was read of it, so that nothing is passed over.
function unlikeCells({ row }, flight, book) {
  const cells = cellsOf(row, 0);
  const see = comparer(row, book);
  const figure = (column, own, how) => see.figure(column, cells.amount(column), own, how);
  const left = { approaches: [...flight.approachList ?? []], people: [...flight.crew ?? []] };
  const sameApproach = (a, b) => see.sameApproach(a, b) && written(a.suffix).trim() === written(b.suffix).trim()
    && !!a.circling === !!b.circling;
  const { xc, xcUnknown } = derive(flight, book);

  for (const column of Object.keys(row).filter(name => !blank(row[name]))) {
    // One that came from Garmin was in metres.
    if (column === 'Distance') figure(column, flight.distance, { isSame: (a, b) => Math.abs(a - b) < 1e-6 });
    else if (Object.hasOwn(NUMBERS, column)) {
      figure(column, NUMBERS[column] === 'nightFullStop' ? nightStops(flight) : flight[NUMBERS[column]]);
    }
    else if (column === 'TotalTime') figure(column, flight.total);
    else if (column === 'AllLandings') figure(column, (flight.dayLdg ?? 0) + (flight.nightLdg ?? 0));
    else if (column === 'Solo') {
      figure(column, soloHours(flight, findAircraft(book, flight.aircraftId), book), { kind: 'calculated' });
    } else if (column === 'CrossCountry') figure(column, xcUnknown ? undefined : xc, { kind: 'calculated' });
    else if (column === 'Date') see.text(column, flight.date, { isSame: (a, b) => a.trim() === b });
    else if (column === 'AircraftID') see.tail(column, written(book.aircraft.find(a => a.id === flight.aircraftId)?.tail));
    else if (column === 'From' || column === 'To') see.airport(column, written(flight[column.toLowerCase()]));
    else if (CLOCKS.includes(column)) see.clock(column, written(flight[TEXTS[column]]));
    else if (Object.hasOwn(TEXTS, column)) see.text(column, written(flight[TEXTS[column]]));
    else if (Object.hasOwn(FLAGS, column) || column === 'MultiPilot') see.flag(column, flight[FLAGS[column] ?? 'multiPilot']);
    else if (APPROACHES.includes(column)) {
      const own = flight.approachList?.length ? shown('approachList', flight.approachList, [book])
        : written(flight.approaches || '');
      see.listed(column, approachOf(column, row[column], cells).item, left.approaches, sameApproach, own);
    } else if (PEOPLE.includes(column)) {
      const own = flight.crew?.length ? shown('crew', flight.crew, [book]) : '';
      see.listed(column, personOf(row[column]), left.people, samePerson, own);
    } else see.custom(column, flight);
  }
  return see.found;
}

const WORKED_OUT = 'Your logbook works this out by its own rules.';

// Where the flight does not have what the row says, apart from what the pilot typed.
function importChanges(entry, flight, book, edits, unknown) {
  const { key, row } = entry;
  const typed = column => Object.hasOwn(EDITED, column) && edits?.[EDITED[column]] !== undefined;
  // The one on a blank total is no longer true once a total is typed.
  const own = (entry.changes ?? []).filter(({ column }) => !typed(column));
  const said = new Set(own.map(c => c.column));
  const add = ({ column, to, delta, format }, why) => own.push(
    { ...change(key, column, written(row[column]), to, why, delta), ...(format && { format }) });
  for (const [column, name] of [['From', 'from'], ['To', 'to']]) {
    // Also one that was typed in: the pilot may not know that it is not known.
    if (!unknown.includes(flight[name])) continue;
    said.add(column);
    add({ column, to: flight[name] }, `Unknown airport: ${flight[name]}. The flight can still be added, but cross-country cannot be `
      + 'worked out for it.');
  }
  for (const found of unlikeCells(entry, flight, book)) {
    const { column, to, format, kind } = found;
    if (said.has(column) || typed(column)) continue;
    if (column === 'Night') add(found, 'Night cannot be more than the total time.');
    else if (kind === 'calculated') add(found, to === '' ? 'Your logbook works this out, and cannot for this flight.' : WORKED_OUT);
    else if (column === 'AircraftID') {
      add(found, format ? 'The same tail number, written the way your logbook writes it.' : flight.aircraftId
        ? 'The aircraft chosen for this flight has another tail number.' : 'No aircraft is chosen for this flight.');
    } else if (column === 'From' || column === 'To') add(found, 'The same airport, written the way your logbook writes it.');
    // No column is known to get here. If one does, it is said.
    else add(found, 'The flight does not have this as the file has it. The original is kept with the flight.');
  }
  return inOrder(own, row);
}

// The flight an entry would become, as Garmin's toFlight.
export function toFlight(entry, book, list, edits) {
  const { place, airports, unknown } = placer(book, list);
  const typed = typedIn(edits);
  const total = typed.total ?? entry.total;
  const { night = 0, ...fields } = structuredClone(entry.fields);
  const made = newFlight({
    ...withoutAllStops(fields), source: 'foreflight', imported: { foreflight: entry.key, foreflightRow: { ...entry.row } }, date: entry.date,
    aircraftId: aircraftFor(entry.tail, book.aircraft), from: place(edits?.from ?? entry.from), to: place(edits?.to ?? entry.to),
    total, night: total >= 0 ? Math.min(night, total) : night, ...typed,
  });
  const flight = withSolo(made, Number(entry.row.Solo));
  const known = { ...book, airports: [...book.airports, ...airports] };
  return { flight, airports, unknown, changes: importChanges(entry, flight, known, edits, unknown) };
}

// Where a flight that is already there differs from an entry that is to go with it.
export const attachChanges = (entry, flight, book) => attachedChanges(IMPORT_SOURCES.foreflight.name, entry, flight,
  unlikeCells(entry, flight, book));

export const rowFacts = row => row && ({ date: row.Date, from: row.From, to: row.To, total: Number(row.TotalTime) });

const cellText = row => ({ text: name => written(row[name]).trim() });
const rowBase = row => baseKey(cellText(row));
// The airport is the fourth part of an approach.
function withApproachAirport(cell, write) {
  const parts = written(cell).split(';');
  if (parts.length < 4) return cell;
  parts[3] = write(parts[3]);
  return parts.join(';');
}
// A row with `write` applied to every airport in it.
const withAirports = (row, write) => Object.fromEntries(Object.entries(row).map(([column, cell]) => [column,
  column === 'From' || column === 'To' ? write(cell) : APPROACHES.includes(column) ? withApproachAirport(cell, write) : cell]));

// Whether two rows have the same in every cell.
export const sameRow = (a, b) => !!a?.Date && a.Date === b?.Date
  && Object.keys({ ...a, ...b }).every(column => written(a[column]) === written(b[column]));
// Whether two rows are alike in all that keysOf tells rows apart by.
export const tiedRows = (a, b) => !!a && !!b && rowBase(a) === rowBase(b)
  && telling(cellText(a)).every(name => written(a[name]).trim() === written(b[name]).trim());

export const { addEntries, holders, relate, laterChanges, standing } = makeImporter({
  id: 'foreflight', ...IMPORT_SOURCES.foreflight, toFlight, attachChanges, sameRow, tiedRows, rowBase, withAirports,
  keyBase: key => key.replace(/#\d+$/, ''),
  known: ['Date', 'AircraftID', 'From', 'To', 'TotalTime'],
  // Without a time, flights of different aircraft may have the same one.
  keyIsCertain: false,
  header: [], numberColumns: new Set([...Object.keys(NUMBERS), 'TotalTime', 'Solo', 'CrossCountry', 'AllLandings']),
  flagColumns: new Set([...Object.keys(FLAGS), 'MultiPilot']),
  text: {
    clash: 'An entry with the same date, airports, and time or total was imported before, with other values. This is probably that '
      + 'entry, changed since.',
    unsure: 'The entry in the file may be the same one or a different one with the same date and airports.',
  },
});

// The aircraft of a file, for the pilot to choose from: {aircraft, known, copies, changes}. `known` is the
// logbook's own, which is never changed: `changes` then says what the file has otherwise. For a new one it
// is what the pilot has to accept. Rows that are the same are one offer, and `copies` says how many.
export function aircraftOffers(aircraft, book) {
  const offers = [];
  for (const one of aircraft) {
    const alike = offers.find(offer => same(offer.aircraft.row, one.row));
    if (alike) alike.copies += 1;
    else offers.push({ aircraft: one, known: knownAircraft(book, one.tail) ?? sameOrigin(book, one) ?? null, copies: 1 });
  }
  return offers.map((offer, i) => ({
    ...offer, changes: offer.known ? otherDetails(offer, book) : newDetails(offer, i, offers, book),
  }));
}

const tailName = tail => written(tail).trim().replace(/\s+/g, ' ').toUpperCase();
const knownAircraft = (book, tail) => (tailName(tail)
  ? book.aircraft.find(a => a.id === `ac:${tailName(tail)}` || tailName(a.tail) === tailName(tail)) : undefined);

// One added from this very row, under a tail typed in.
const sameOrigin = (book, { tail, row }) => (
  tail ? undefined : book.aircraft.find(a => a.imported?.foreflightRow && same(a.imported.foreflightRow, row)));

function otherDetails({ aircraft: { fields, row, changes }, known }, book) {
  const differing = Object.entries(fields).filter(([name, value]) => value !== known[name]).map(([name, value]) => (
    change(['aircraft', known.id, row.AircraftID], labelOf(name), shown(name, value, [book]),
      known[name] === undefined || known[name] === '' ? '' : shown(name, known[name], [book]), 'Your logbook is not changed.')));
  return [...differing, ...changes];
}

function newDetails({ aircraft: { tail, fields, row, changes } }, i, offers) {
  const found = [...changes];
  const owner = ['aircraft', tail, i];
  const add = (column, from, to, why, more) => found.push({ ...change(owner, column, from, to, why), ...more });
  if (tail && tailName(tail) !== row.AircraftID) {
    add('AircraftID', row.AircraftID, tailName(tail), 'The same tail number, written the way your logbook writes it.', { format: true });
  }
  if (!fields.category) {
    add('aircraftClass (FAA)', written(row['aircraftClass (FAA)']), '', 'The aircraft gets no category and class, and its hours are '
      + 'left out of every figure that goes by them until you choose one in Flightlog.');
  }
  offers.forEach(({ aircraft: other }, j) => {
    if (j === i || !tail || tailName(other.tail) !== tailName(tail)) return;
    for (const column of Object.keys({ ...row, ...other.row }).filter(name => written(row[name]) !== written(other.row[name]))) {
      add(column, written(row[column]), written(other.row[column]), 'The file has this aircraft more than once, with other details. '
        + 'Only one of them can be added.', { whose: ['This row', 'the other'] });
    }
  });
  return inOrder(found, row);
}

const inOrder = (changes, row) => {
  const order = Object.keys(row);
  const at = ({ column }) => (order.includes(column) ? order.indexOf(column) : order.length);
  return changes.sort((a, b) => at(a) - at(b));
};

// The tail number that an offer would be added under. `typedTail` is the pilot's, where the file has none.
const tailOf = ({ aircraft, typedTail }) => tailName(aircraft.tail || typedTail);

// Why each of the offers chosen cannot be added, or ''.
export function aircraftProblems(book, chosen) {
  const tails = chosen.map(tailOf);
  return tails.map(tail => {
    if (!tail) return 'An aircraft has no tail number. Enter it, or untick the aircraft.';
    if (knownAircraft(book, tail)) return `${tail} is already in your logbook, and is not changed.`;
    if (tails.filter(other => other === tail).length > 1) return `${tail} is ticked more than once. Choose one of them.`;
    return '';
  });
}

// The book with the offers chosen as new aircraft. What the file does not say of one is left out, which is not
// "no". Refused if one of them cannot be added; one that is there already is never changed.
export function addAircraft(book, chosen, now = new Date()) {
  const problem = aircraftProblems(book, chosen).find(Boolean);
  if (problem) throw new Error(problem);
  const added = chosen.map(offer => {
    const tail = tailOf(offer);
    const id = `ac:${tail}`;
    return {
      id, tail, model: '', annualDate: '', ifrCertDate: '', ...structuredClone(offer.aircraft.fields), source: 'foreflight',
      imported: { foreflightRow: { ...offer.aircraft.row } },
      // After its deletion, if there was one, or the next merge would drop it again.
      updated: nextUpdated(book.deleted.find(d => d.id === id)?.updated, now),
    };
  });
  return { ...book, aircraft: [...book.aircraft, ...added] };
}

// Writing the file. Every cell is made from the logbook, and never taken from a row that was kept at import: the
// flight may have been corrected since, or the row attached to a flight that came from elsewhere. A kept cell is
// written only while it says what the logbook says. Where it says something else, both are listed.

const AIRCRAFT_HEADER = ['AircraftID', 'TypeCode', 'Year', 'Make', 'Model', 'GearType', 'EngineType', 'equipType (FAA)',
  'aircraftClass (FAA)', 'complexAircraft (FAA)', 'taa (FAA)', 'highPerformance (FAA)', 'pressurized (FAA)'];
export const FLIGHT_HEADER = ['Date', 'AircraftID', 'From', 'To', 'Route', 'TimeOut', 'TimeOff', 'TimeOn', 'TimeIn', 'OnDuty',
  'OffDuty', 'TotalTime', 'PIC', 'SIC', 'Night', 'Solo', 'CrossCountry', 'PICUS', 'MultiPilot', 'IFR', 'Examiner', 'NVG',
  'NVG Ops', 'Distance', 'ActualInstrument', 'SimulatedInstrument', 'HobbsStart', 'HobbsEnd', 'TachStart', 'TachEnd', 'Holds',
  ...APPROACHES, 'DualGiven', 'DualReceived', 'SimulatedFlight', 'GroundTraining', 'GroundTrainingGiven', 'InstructorName',
  'InstructorComments', ...PEOPLE, 'PilotComments', ...Object.keys(FLAGS), 'Takeoff Day', 'Takeoff Night', 'Takeoff Day Towered',
  'Landing Full-Stop Day', 'Landing Touch-and-Go Day', 'Landing Full-Stop Night', 'Landing Full-Stop Day Towered', 'DayTakeoffs',
  'DayLandingsFullStop', 'NightTakeoffs', 'NightLandingsFullStop', 'AllLandings'];

// What every flight has, where nothing recorded is zero.
const CORE = new Set(['pic', 'sic', 'night', 'actInst', 'simInst', 'dual', 'cfi', 'safety', 'dayLdg', 'nightLdg', 'approaches']);
const WHOLE = new Set([...Object.values(COUNTS), ...TWINS.map(([, , name]) => name), 'dayLdg', 'nightLdg', 'nightFullStop',
  'approaches']);
const AMOUNTS = new Set([...Object.keys(FLIGHT_FIELDS).filter(name => FLIGHT_FIELDS[name] === 'number'), ...CORE, ...WHOLE, 'solo']);
const ANSWERS = new Set([...Object.keys(FLIGHT_FIELDS).filter(name => FLIGHT_FIELDS[name] === 'flag'), 'holding', 'tracking']);
// Fields that have a column, or are dealt with by name.
const SENT = new Set([...Object.values(HOURS), ...Object.values(COUNTS), ...TWINS.map(([, , name]) => name), ...Object.values(TEXTS),
  ...Object.values(FLAGS), 'multiPilot', 'approachList', 'crew', 'custom', 'imported', 'solo']);
const PERSONAL = new Set(['InstructorName', 'InstructorComments', 'PilotComments', ...PEOPLE]);

const NUMBER_CELLS = new Set([...Object.keys(NUMBERS), 'TotalTime', 'Solo', 'CrossCountry', 'AllLandings']);

const WITHOUT_NAMES = 'Names and notes are left out.';
const NO_COLUMN = 'ForeFlight has no column for this, so it is not sent.';
const IN_REMARKS = 'ForeFlight has no column for this here, so it goes in the remarks.';

const none = value => value === undefined || value === null || (typeof value === 'string' && blank(value));
const own = (object, name) => (Object.hasOwn(object, name) ? object[name] : '');
const textOf = (name, value, book) => (Number.isFinite(value) ? plain(value) : shown(name, value, [book]));
const squash = text => text.trim().replace(/\s+/g, ' ').toLowerCase();

// The cells kept at an import, or null. `damaged` if there is something there that cannot be read as cells.
function keptRow(row) {
  if (none(row)) return { row: null, damaged: false };
  const fine = typeof row === 'object' && !Array.isArray(row) && Object.values(row).every(cell => typeof cell === 'string');
  return { row: fine ? row : null, damaged: !fine };
}

// The flight without its nulls, which mean not recorded, and in `bad` what readForeflight would refuse.
function usable(flight) {
  const wrong = (name, value) => {
    if (AMOUNTS.has(name)) return !(Number.isFinite(value) && value >= 0 && (!WHOLE.has(name) || Number.isSafeInteger(value)));
    if (ANSWERS.has(name)) return typeof value !== 'boolean';
    const texts = list => Array.isArray(list) && list.every(item => item === null || typeof item === 'string');
    if (name === 'approachList' || name === 'crew') {
      return !Array.isArray(value) || value.some(item => !item || typeof item !== 'object'
        || Object.values(item).some(part => part !== null && typeof part === 'object'));
    }
    if (name === 'notes') return typeof value !== 'string';
    if (name === 'passengers' || Object.hasOwn(ROLES, name)) return !texts(value);
    if (name === 'custom') return typeof value !== 'object' || Array.isArray(value);
    return FLIGHT_FIELDS[name] === 'text' && typeof value === 'object';
  };
  const held = Object.entries(flight).filter(([, value]) => value !== null && value !== undefined);
  return {
    flight: Object.fromEntries(held.filter(([name, value]) => !wrong(name, value))),
    bad: held.filter(([name, value]) => wrong(name, value)),
  };
}

const tailText = aircraft => written(aircraft?.tail).trim();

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
  const seen = new Map(); // what says which flight one from an entry is, to the first flight like that
  for (const id of new Set(flightIds)) {
    const flight = book.flights.find(f => f.id === id);
    const aircraft = book.aircraft.find(a => a.id === flight?.aircraftId);
    let reason = '';
    if (!flight) reason = 'This flight is not in your logbook.';
    else if (!isFlight(flight)) reason = 'This is a correction entry, not a flight.';
    else if (!isDate(written(flight.date))) reason = 'The date is missing or not valid.';
    else if (!(Number.isFinite(flight.total) && flight.total >= 0)) reason = 'The total time is not a number of hours.';
    else if (!aircraft) reason = 'Its aircraft is not in your logbook.';
    else if (!tailText(aircraft)) reason = 'Its aircraft has no tail number, which ForeFlight goes by.';
    // The same entry, and the same in all that says which flight it is. It is never written twice, whatever else differs.
    const copy = flight?.imported?.foreflight && JSON.stringify([flight.imported.foreflight, flight.imported.foreflightRow,
      flight.date, flight.aircraftId, flight.from, flight.to, flight.total]);
    if (!reason && copy && seen.has(copy)) {
      const unlike = unlikeFields(seen.get(copy), flight);
      reason = `This is a second copy of a flight that is already in this file${unlike.length
        ? `, but it differs in ${unlike.join(', ')}` : ''}.`;
    }
    if (reason) skipped.push({ id, reason });
    else {
      if (copy) seen.set(copy, flight);
      flights.push(flight);
    }
  }
  return { flights, skipped };
}

// Why a flight cannot be sent, or ''.
export const refusal = (book, id) => sendable(book, [id]).skipped[0]?.reason ?? '';

// A time of day in place of a full time on the date of the flight, which says the same.
const timeCell = (value, date) => {
  const found = FULL_TIME.test(value) && /^(.{10})T(\d\d:\d\d)(:00)?Z$/.exec(value);
  return found && found[1] === date ? found[2] : value;
};

// An approach or person as a cell, or null where readForeflight would not read the same out of it.
function approachCellOf(item) {
  const { airport, type, runway, count, suffix, circling } = item;
  const parts = [airport, type, runway, suffix].map(written);
  const cell = [written(count), parts[1], parts[2], parts[0], parts[3], circling ? 'CIRCLE' : ''].join(';');
  if (!Number.isSafeInteger(count) || count < 0 || parts.some(part => part.includes(';')) || parts[3].trim().length > 1) return null;
  return cell;
}
function personCellOf(person) {
  const parts = ['name', 'role', 'email', 'phone'].map(name => written(person[name]));
  if (parts.some(part => part.includes(';')) || !(blank(parts[2]) || parts[2].includes('@'))) return null;
  return parts.join(';');
}

// What an approach cell holds, or null where readForeflight would refuse it.
function readApproach(value) {
  try {
    return approachOf('Approach', value, cellsOf({}, 0));
  } catch {
    return null;
  }
}

const sameItem = (book, a, b) => a.count === b.count && !!a.circling === !!b.circling
  && sameAirport(book, written(a.airport), written(b.airport))
  && ['type', 'runway', 'suffix'].every(name => written(a[name]) === written(b[name]));
const samePersonExactly = (a, b) => ['name', 'role', 'email', 'phone'].every(name => written(a[name]) === written(b[name]));

const approachWords = ({ airport, type, runway, count, suffix, circling }) => (
  [`${written(count)} ×`, type, runway, airport, suffix, circling && 'circling'].map(written).filter(part => part && part !== 'false').join(' '));
const personWords = ({ name, role, email, phone }) => [name, role && `(${role})`, email, phone].filter(Boolean).join(' ');

// Whether the row that the flight was read from says that all of these night landings were full stops. A row
// linked since, to it or to the pilot's own flight, was never read into it.
function importedAllStops(flight, atNight) {
  const says = (service, columns) => {
    // The oldest one.
    const row = originalsOf({ imported: flight.imported }, service).at(-1)?.row;
    const cell = columns.map(column => written(row?.[column])).find(value => !blank(value));
    return !isAddedTo(flight, service) && isNumber(cell ?? '') && Number(cell) === atNight;
  };
  // Garmin's night landings of none said nothing of full stops.
  return (atNight > 0 && says('garmin', ['Night Landings']))
    || says('foreflight', ['Landing Full-Stop Night', 'NightLandingsFullStop']);
}

// One flight as {column: cell}, with in `changes` all that is altered or left out: `to` is what the file has and
// `from` what it stands for, and `theirs` says that `from` is the cell that was kept. `notSent` names what is left out.
// `tail` is the one that the aircraft table has for this flight's aircraft.
function flightRow(book, record, names, tail) {
  const { flight, bad } = usable(record);
  const row = Object.create(null);
  const changes = new Map();
  const notSent = [];
  const note = (column, from, to, why, more = {}, delta = null) => {
    const made = { flightId: flight.id, ...change(flight.id, column, from, to, why, delta), ...more };
    if (!changes.has(made.id)) changes.set(made.id, made);
  };
  const leave = (column, from, why = NO_COLUMN) => {
    note(column, from, '', why);
    notSent.push(column);
  };
  const text = name => textOf(name, flight[name], book);
  for (const [name, value] of bad) {
    leave(labelOf(name), typeof value === 'object' ? JSON.stringify(value) : String(value),
      'ForeFlight’s file cannot hold this value, so it is not sent.');
  }

  const { row: kept, damaged } = keptRow(record.imported?.foreflightRow);
  if (damaged) {
    note('ForeFlight’s original values', JSON.stringify(record.imported.foreflightRow), 'the values of your logbook',
      'What was kept of ForeFlight’s row cannot be read.', { whose: ['Kept', 'file'] });
  }
  const was = column => (kept ? own(kept, column) : '');
  // The kept cell where it says the same as `cell`.
  const put = (column, cell, same = () => false) => {
    const old = was(column);
    row[column] = old !== '' && (old === cell || (blank(old) && blank(cell)) || same(old)) ? old : cell;
  };
  // `value` is undefined for nothing recorded. A zero of what every flight has is written only where one was.
  const amount = (column, value, format = plain, core = false) => put(column,
    value === undefined || (core && value === 0 && blank(was(column))) ? '' : format(value), old => isNumber(old) && Number(old) === value);
  const flag = (column, value) => put(column, value === undefined ? '' : String(value).toUpperCase(),
    old => old.trim().toUpperCase() === String(value).toUpperCase());
  const words = (column, value) => put(column, written(value));

  put('Date', flight.date, old => old.trim() === flight.date);
  // Not the kept text: the two tables must name the aircraft alike.
  row.AircraftID = tail;
  const logged = tailText(book.aircraft.find(a => a.id === flight.aircraftId));
  if (logged !== tail) {
    note('AircraftID', logged, tail, 'Your logbook has this tail number written two ways, and the file has one of them.',
      { format: true });
  }
  for (const [column, name] of [['From', 'from'], ['To', 'to']]) {
    const stored = written(flight[name]);
    put(column, stored, old => sameAirport(book, old, stored));
    // A code that the airport was renamed from goes out as its code of now.
    const held = row[column];
    row[column] = renamedCode(book, held) ?? held;
    const old = [held, stored].find(one => renamedCode(book, one));
    const from = row[column] === held ? stored : held;
    if (old && row[column] !== from) {
      note(column, from, row[column], renamedWhy(book, old), was(column) === from ? { theirs: true } : {});
    }
  }
  amount('TotalTime', flight.total, hoursCell);

  for (const [column, name] of Object.entries(HOURS)) {
    // Hours of the clock and of meters, and a distance, are written as held.
    amount(column, flight[name], CORE.has(name) ? hoursCell : plain, CORE.has(name));
  }
  for (const [column, name] of Object.entries(COUNTS)) amount(column, flight[name]);
  for (const [column, twin, name] of TWINS.slice(0, 2)) {
    amount(column, flight[name]);
    row[twin] = row[column];
  }

  // Day landings have a column for full stops and one for touch-and-goes, and none for the two together.
  const landed = flight.dayLdg ?? 0;
  const { dayFullStop: fullHeld, dayTouchGo: goHeld } = flight;
  let [full, go] = [fullHeld, goHeld];
  if ((full ?? 0) + (go ?? 0) !== landed) {
    if (go === undefined && full !== undefined && full <= landed) go = landed - full;
    else {
      go = go === undefined ? undefined : Math.min(go, landed);
      full = landed - (go ?? 0);
    }
    const why = fullHeld === undefined && goHeld === undefined
      ? 'Your logbook does not say whether these landings were full stops, so they are sent as full stops.'
      : `Your logbook has ${landed} day landings, which the full stops and touch-and-goes do not add up to. The file adds up to ${landed}.`;
    if (full !== fullHeld) note('Landing Full-Stop Day', written(fullHeld), written(full), why);
    if (go !== goHeld) note('Landing Touch-and-Go Day', written(goHeld), written(go), why);
  }
  // Landings corrected to none are zero, where a figure was kept.
  const zeroed = (value, ...columns) => (value === undefined && landed === 0 && columns.some(c => !blank(was(c))) ? 0 : value);
  amount('Landing Full-Stop Day', zeroed(full, 'Landing Full-Stop Day', 'DayLandingsFullStop'));
  row.DayLandingsFullStop = row['Landing Full-Stop Day'];
  amount('Landing Touch-and-Go Day', zeroed(go, 'Landing Touch-and-Go Day'));

  // Night landings have a column for full stops alone.
  const atNight = flight.nightLdg ?? 0;
  const stops = flight.nightFullStop ?? (importedAllStops(record, atNight) ? atNight : undefined);
  const extras = []; // [text for the remarks, whether it names somebody]
  if (stops === undefined) {
    amount('Landing Full-Stop Night', atNight, plain, true);
    if (atNight > 0) {
      note('Landing Full-Stop Night', '', row['Landing Full-Stop Night'], 'Night landings are sent as full stops.');
    }
  } else if (stops > atNight) {
    amount('Landing Full-Stop Night', atNight);
    note('Landing Full-Stop Night', plain(stops), row['Landing Full-Stop Night'], 'Your logbook has more night full stops than '
      + 'night landings, so no more than the landings are sent.', {}, gap(stops, atNight));
  } else {
    amount('Landing Full-Stop Night', stops);
    if (stops < atNight) {
      note('Night landings', plain(atNight), plain(stops), `ForeFlight has full stops alone, so it will count ${plain(stops)}. `
        + 'The number is put in the remarks.', {}, gap(atNight, stops));
      extras.push([`Night landings: ${plain(atNight)}`, false]);
    }
  }
  row.NightLandingsFullStop = row['Landing Full-Stop Night'];
  const landings = ['Landing Full-Stop Day', 'Landing Touch-and-Go Day', 'Landing Full-Stop Night'].map(column => row[column]);
  const allLandings = landings.reduce((all, cell) => all + Number(cell), 0);
  amount('AllLandings', landings.some(cell => cell !== '') || was('AllLandings') !== '' ? allLandings : undefined);

  // Worked out by the app's rules, as the converter's import compares them.
  const { xc, xcUnknown } = derive(flight, book);
  const worked = (column, value) => put(column, value ? hoursCell(value) : blank(was(column)) ? '' : '0.00',
    old => isNumber(old) && Math.abs(Number(old) - value) <= 1e-9);
  const plane = findAircraft(book, flight.aircraftId);
  const solo = soloHours(flight, plane, book);
  worked('Solo', solo);
  if (flight.solo > 0 && Math.abs(flight.solo - solo) > 1e-9) {
    leave(labelOf('solo'), plain(flight.solo), plane?.category === 'SIM' ? 'A simulator counts no solo time.'
      : 'Solo is sent as your logbook counts it, not as typed.');
  }
  if (xcUnknown) {
    row.CrossCountry = '';
    const lost = [...new Set([flight.from, flight.to])].filter(name => !findAirport(book.airports, written(name)));
    note('CrossCountry', lost.map(name => written(name) || 'blank').join(', '), '', 'It is left blank, because it cannot be worked '
      + 'out without the airport.', { whose: ['Unknown airport', 'file'] });
  } else worked('CrossCountry', xc);

  const clocks = {};
  for (const column of CLOCKS) {
    const held = written(flight[TEXTS[column]]);
    const cell = timeCell(held, flight.date);
    clocks[column] = held;
    put(column, cell, old => old === held || old === timeCell(held, flight.date));
    if (row[column] !== held && row[column] === cell) {
      note(column, held, cell, 'The same time on the date of the flight, in UTC.', { format: true });
    }
  }
  words('Route', flight.route);
  for (const [column, name] of Object.entries(FLAGS)) flag(column, flight[name]);

  const custom = new Map(Object.entries(flight.custom ?? {}).filter(([, value]) => !none(value))
    .map(([name, value]) => [name, typeof value === 'object' ? JSON.stringify(value) : String(value)]));
  const take = name => {
    const value = custom.get(name);
    custom.delete(name);
    return value;
  };

  // A figure for multi-pilot time that came from ForeFlight goes back while it agrees with the flag.
  const figure = custom.get('MultiPilot');
  if (isNumber(figure ?? '') && Number(figure) >= 0 && (Number(figure) > 0) === flight.multiPilot) row.MultiPilot = take('MultiPilot');
  else flag('MultiPilot', flight.multiPilot);

  // Approaches: cells kept whole go to their own columns, then those the row had, then the rest.
  const slots = APPROACHES.map(() => undefined);
  let counted = 0;
  APPROACHES.forEach((column, i) => {
    const value = custom.get(column);
    const read = value === undefined ? null : readApproach(value);
    if (read) {
      slots[i] = take(column);
      counted += read.count ?? 0;
    }
  });
  const rest = [];
  for (const item of flight.approachList ?? []) {
    const at = APPROACHES.findIndex((column, i) => {
      const read = slots[i] === undefined && was(column) !== '' && readApproach(was(column));
      return read && read.item && sameItem(book, read.item, item);
    });
    if (at < 0) rest.push(item);
    else {
      slots[at] = was(APPROACHES[at]);
      counted += item.count;
    }
  }
  const unwritten = [];
  for (const item of rest) {
    const cell = approachCellOf(item);
    const at = slots.indexOf(undefined);
    if (cell === null || at < 0) unwritten.push(item);
    else {
      slots[at] = cell;
      counted += item.count;
    }
  }
  if (unwritten.length) {
    const said = unwritten.map(approachWords).join('; ');
    if (names) {
      const sent = unwritten.map(one => approachWords({ ...one, airport: renamedCode(book, one.airport) ?? one.airport })).join('; ');
      const old = unwritten.map(one => one.airport).find(code => renamedCode(book, code));
      note('Approach list', said, `Remarks: ${sent}`, 'ForeFlight’s file cannot hold these as approaches, so they go in the remarks.'
        + (old ? ` ${renamedWhy(book, old)}` : ''));
      extras.push([`Approaches not listed: ${sent}`, false]);
    } else leave('Approach list', said, WITHOUT_NAMES);
  }
  const recorded = Object.hasOwn(flight, 'approaches') ? flight.approaches : undefined;
  if (recorded !== undefined && recorded !== counted) {
    const at = slots.indexOf(undefined);
    if (recorded > counted && at >= 0) {
      slots[at] = `${recorded - counted};;;;;`;
      note('Approaches', plain(recorded - counted), slots[at], 'Your logbook has only the number of these approaches, so they are '
        + 'sent with no details.');
    } else {
      note('Approaches', plain(recorded), plain(counted), 'The approaches in the file do not add up to your number, which is put in '
        + 'the remarks.', {}, gap(recorded, counted));
      extras.push([`Approaches: ${plain(recorded)}`, false]);
    }
  }
  APPROACHES.forEach((column, i) => {
    // One that holds no approach says nothing to lose or add.
    if (slots[i] === undefined && was(column) !== '' && readApproach(was(column))?.none) slots[i] = was(column);
    row[column] = slots[i] ?? '';
    const held = row[column];
    let old = '';
    row[column] = withApproachAirport(held, airport => {
      const now = renamedCode(book, airport);
      if (now) old = airport;
      return now ?? airport;
    });
    if (!old) return;
    note(column, held, row[column], renamedWhy(book, old), was(column) === held ? { theirs: true } : {});
  });

  // People, in the same way.
  const seats = PEOPLE.map(() => undefined);
  PEOPLE.forEach((column, i) => {
    // Only ForeFlight's own cell is known to be written as a person is. Any other stays, for the remarks.
    if (custom.has(column) && custom.get(column) === was(column)) seats[i] = take(column);
  });
  const unseated = [];
  const waiting = [];
  for (const person of flight.crew ?? []) {
    if (['name', 'role', 'email', 'phone'].every(name => none(person[name]))) continue;
    const at = PEOPLE.findIndex((column, i) => {
      const read = seats[i] === undefined && was(column) !== '' && personOf(was(column));
      return read && samePersonExactly(read, person);
    });
    if (at < 0) waiting.push(person);
    else seats[at] = was(PEOPLE[at]);
  }
  for (const person of waiting) {
    const cell = personCellOf(person);
    const at = seats.indexOf(undefined);
    if (cell === null || at < 0) unseated.push(person);
    else seats[at] = cell;
  }
  PEOPLE.forEach((column, i) => {
    const old = was(column);
    if (seats[i] === undefined && old !== '' && old.split(';').every(blank)) seats[i] = old;
    row[column] = seats[i] ?? '';
  });
  if (unseated.length) {
    const said = unseated.map(personWords).join('; ');
    if (names) {
      note('People aboard', said, `Remarks: ${said}`, 'ForeFlight’s file cannot hold these as people aboard, so they go in the remarks.');
      extras.push([`Also aboard: ${said}`, true]);
    } else leave('People aboard', said, WITHOUT_NAMES);
  }

  // Instructors, typed in and linked, each once.
  const linked = (ids, label) => [...new Set(flight[ids] ?? [])].map(id => {
    const name = written(book.people.find(p => p.id === id)?.name);
    if (blank(name)) leave(label, written(id), 'There is no name for this person in your logbook.');
    return name;
  }).filter(name => !blank(name));
  const typed = written(flight.instructorName);
  const met = new Set(typed.split(';').map(squash));
  const more = linked('instructorIds', labelOf('instructorIds')).filter(name => !met.has(squash(name)) && met.add(squash(name)));
  const instructors = [typed, ...more].filter(name => !blank(name)).join('; ');
  words('InstructorName', more.length ? instructors : typed);
  if (more.length && !blank(typed) && names) {
    note('InstructorName', typed, instructors, 'The name typed in and the people chosen on the flight are both sent.');
  }
  words('InstructorComments', flight.instructorNotes);

  // Text with no column of its own goes into the remarks.
  const remark = (label, said, from = said) => {
    if (!names) {
      leave(label, from, WITHOUT_NAMES);
      return;
    }
    note(label, from, `Remarks: ${label}: ${said}`, IN_REMARKS);
    extras.push([`${label}: ${said}`, true]);
  };
  const passengers = (flight.passengers ?? []).filter(name => !none(name));
  if (passengers.length) remark(labelOf('passengers'), passengers.join('; '));
  const students = linked('studentIds', labelOf('studentIds'));
  if (students.length) remark(labelOf('studentIds'), students.join('; '));
  const safetyPilots = linked('safetyPilotIds', labelOf('safetyPilotIds'));
  if (safetyPilots.length) remark(labelOf('safetyPilotIds'), safetyPilots.join('; '));
  if (flight.safety > 0) {
    note(labelOf('safety'), plain(flight.safety), `Remarks: ${labelOf('safety')}: ${plain(flight.safety)} h`, IN_REMARKS);
    extras.push([`${labelOf('safety')}: ${plain(flight.safety)} h`, false]);
  }

  if (typeof flight.tracking === 'boolean') leave(labelOf('tracking'), text('tracking'));
  if (flight.holding === true && !(flight.holds > 0)) leave(labelOf('holding'), 'Yes', 'ForeFlight has only the number of holds.');
  if (flight.holding === false && !(isNumber(row.Holds) && Number(row.Holds) === 0)) leave(labelOf('holding'), 'No', 'ForeFlight has only the number of holds.');
  const usual = newFlight();
  for (const name of Object.keys(flight)) {
    if (SENT.has(name) || Object.hasOwn(usual, name) || name === 'correction' || none(flight[name])) continue;
    if (FLIGHT_FIELDS[name] === 'number' || FLIGHT_FIELDS[name] === 'flag') leave(labelOf(name), text(name));
    else remark(labelOf(name), typeof flight[name] === 'object' ? JSON.stringify(flight[name]) : String(flight[name]));
  }

  // A column of ForeFlight's that the app does not know goes back as that column. Other custom fields are remarks.
  for (const [name, value] of custom) {
    if (kept && Object.hasOwn(kept, name) && !KNOWN.has(name)) {
      if (names) row[name] = value;
      else leave(name, value, WITHOUT_NAMES);
    } else remark(name, value);
  }

  const notes = written(flight.notes);
  if (!names && !blank(notes)) leave('PilotComments', notes, WITHOUT_NAMES);
  const said = extras.filter(([, personal]) => names || !personal).map(([part]) => part);
  words('PilotComments', said.length ? [names ? notes : '', ...said].filter(part => !blank(part)).join(' | ') : names ? notes : '');

  if (!names) {
    for (const column of PERSONAL) {
      if (column === 'PilotComments') continue;
      if (!blank(row[column] ?? '')) leave(column, row[column], WITHOUT_NAMES);
      row[column] = '';
    }
  }

  // Every kept cell that is not in the file as it was.
  if (kept) {
    for (const column of new Set([...FLIGHT_HEADER, ...Object.keys(kept), ...Object.keys(row)])) {
      const [from, to] = [was(column), own(row, column)];
      if (from === to) continue;
      const personal = !names && (PERSONAL.has(column) || !KNOWN.has(column));
      if (personal && !blank(from)) notSent.push(column);
      const format = !personal && !blank(from) && !blank(to) && sameWritten(book, column, from, to, clocks[column], flight.date);
      const delta = NUMBER_CELLS.has(column) && isNumber(from) && isNumber(to) ? gap(Number(from), Number(to)) : null;
      note(column, from, to, personal ? WITHOUT_NAMES : format ? 'The same, written the way your logbook writes it.'
        : column === 'Solo' || column === 'CrossCountry' ? WORKED_OUT
          : to === '' ? 'Your logbook does not have this, so it is not sent.'
            : 'Your logbook’s value is sent, not ForeFlight’s original.', { theirs: true, ...(format && { format }) }, delta);
    }
  }
  return { row, changes: [...changes.values()], notSent };
}

// Whether two cells that differ as text say the same.
function sameWritten(book, column, from, to, clock, date) {
  if (column === 'From' || column === 'To') return sameAirport(book, from, to);
  if (column === 'AircraftID') return from.trim().toUpperCase() === to.toUpperCase();
  if (column === 'Date') return from.trim() === to;
  if (CLOCKS.includes(column)) return timeCell(from.trim(), date) === timeCell(clock, date);
  if (Object.hasOwn(FLAGS, column) || column === 'MultiPilot') return from.trim().toLowerCase() === to.toLowerCase();
  if (column === 'Route' || Object.hasOwn(TEXTS, column)) return false;
  return NUMBER_CELLS.has(column) && isNumber(from) && isNumber(to) && Number(from) === Number(to);
}

// What the aircraft table has of an aircraft, with in `changes` what it does not.
function planeRow(book, aircraft, names) {
  const row = Object.create(null);
  const changes = [];
  const note = (column, from, to, why, more = {}) => changes.push(
    { aircraftId: aircraft.id, ...change([aircraft.id], column, from, to, why), ...more });
  const leave = (name, why = 'ForeFlight’s file has no place for this on an aircraft.') => note(labelOf(name),
    textOf(name, aircraft[name], book), '', why);
  const { row: kept, damaged } = keptRow(aircraft.imported?.foreflightRow);
  if (damaged) {
    note('ForeFlight’s original values', JSON.stringify(aircraft.imported.foreflightRow), 'the values of your logbook',
      'What was kept of ForeFlight’s row cannot be read.', { whose: ['Kept', 'file'] });
  }
  const was = column => (kept ? own(kept, column) : '');
  const put = (column, cell, same) => {
    row[column] = was(column) !== '' && (was(column) === cell || same?.(was(column))) ? was(column) : cell;
  };
  const used = new Set(['id', 'updated', 'source', 'imported', 'tail']);

  row.AircraftID = tailText(aircraft);
  for (const [column, name] of Object.entries(AIRCRAFT_TEXTS)) {
    used.add(name);
    put(column, written(aircraft[name]), old => blank(old) && blank(written(aircraft[name])));
  }
  used.add('year');
  const year = Number.isSafeInteger(aircraft.year) && aircraft.year >= 0 ? aircraft.year : undefined;
  if (year === undefined && !none(aircraft.year)) leave('year', 'This is not a whole number, so it is not sent.');
  put('Year', year === undefined ? '' : String(year), old => isNumber(old) && Number(old) === year);

  const { rg, tw, category } = aircraft;
  const gear = typeof rg === 'boolean' && typeof tw === 'boolean'
    ? `${rg ? 'Retractable' : 'Fixed'} ${tw ? 'Tailwheel' : 'Tricycle'}` : '';
  put('GearType', gear, old => {
    const known = WORDS.GearType[wordOf(old)];
    return known ? known.rg === rg && known.tw === tw : rg === undefined && tw === undefined;
  });
  used.add('rg').add('tw');
  if (!gear) {
    for (const name of ['rg', 'tw']) {
      if (!none(aircraft[name])) leave(name, 'ForeFlight has one word for the gear, which needs both answers, so it is not sent.');
    }
  }

  used.add('category');
  const sim = category === 'SIM';
  const simType = written(aircraft.faaSimType);
  const known = SIMULATORS.includes(wordOf(simType));
  put('equipType (FAA)', sim ? (known ? simType : '') : 'aircraft',
    old => (sim ? wordOf(old) === wordOf(simType) : !SIMULATORS.includes(wordOf(old))));
  if (sim) {
    used.add('faaSimType');
    if (!known) {
      if (!none(aircraft.faaSimType)) leave('faaSimType', 'This is not a type that is known for ForeFlight, so it is not sent.');
      note(labelOf('category'), textOf('category', category, book), row['equipType (FAA)'], 'ForeFlight marks a simulator by its '
        + 'type, and this one has no type that is known, so it is not marked as one.');
    }
  }
  const classes = Object.entries(WORDS['aircraftClass (FAA)']).find(([, value]) => value.category === category);
  // A simulator's class is ForeFlight's own, which the app does not read.
  if (sim) row['aircraftClass (FAA)'] = was('aircraftClass (FAA)');
  else {
    put('aircraftClass (FAA)', classes?.[0] ?? '', old => {
      const read = WORDS['aircraftClass (FAA)'][wordOf(old)];
      return read ? read.category === category : none(category);
    });
    if (!classes && !none(category)) leave('category', 'ForeFlight has no class that is known for this, so it is not sent.');
  }

  for (const [column, name] of Object.entries(AIRCRAFT_FLAGS)) {
    used.add(name);
    const value = typeof aircraft[name] === 'boolean' ? aircraft[name] : undefined;
    if (value === undefined && !none(aircraft[name])) leave(name, 'This is not a yes or a no, so it is not sent.');
    put(column, value === undefined ? '' : String(value).toUpperCase(), old => old.trim().toUpperCase() === String(value).toUpperCase());
  }
  for (const name of Object.keys(aircraft)) if (!used.has(name) && !none(aircraft[name])) leave(name);

  // Columns of ForeFlight's own that the app has no field for go back as they were. One may name somebody.
  for (const column of Object.keys(kept ?? {})) if (!AIRCRAFT_KNOWN.has(column) && names) row[column] = was(column);
  for (const column of kept ? new Set([...AIRCRAFT_HEADER, ...Object.keys(kept)]) : []) {
    const [from, to] = [was(column), own(row, column)];
    if (from === to) continue;
    const format = column === 'AircraftID' && from.trim().toUpperCase() === to.toUpperCase();
    note(column, from, to, format ? 'The same tail number, written the way your logbook writes it.'
      : !names && !AIRCRAFT_KNOWN.has(column) ? WITHOUT_NAMES
      : to === '' ? 'Your logbook does not have this, so it is not sent.' : 'Your logbook’s value is sent, not ForeFlight’s original.',
    { theirs: true, ...(format && { format }) });
  }
  return { row, changes };
}

// A header with, after its own columns, those that only rows have.
function tableOf(header, rows) {
  const columns = [...new Set([...header, ...rows.flatMap(row => Object.keys(row))])];
  return writeCsv([columns, ...rows.map(row => columns.map(column => row[column] ?? ''))]);
}

// ForeFlight's file for these flights, with their aircraft. `changes` are those of the flights, each with its
// `flightId`, and `aircraftChanges` those of the aircraft, with `aircraftId`. `notSent` names what is left out
// of the flights. With `names` false, no person and no note is written.
export function writeForeflight(book, flightIds, { names = true } = {}) {
  const { flights, skipped } = sendable(book, flightIds);
  // One row for each tail number, from the aircraft that most of these flights are of.
  const tails = new Map();
  for (const flight of flights) {
    const aircraft = book.aircraft.find(a => a.id === flight.aircraftId);
    const tail = tailText(aircraft).toUpperCase();
    if (!tails.has(tail)) tails.set(tail, new Map());
    tails.get(tail).set(aircraft, (tails.get(tail).get(aircraft) ?? 0) + 1);
  }
  const chosen = new Map(); // tail number, in capitals, to the aircraft its row is made from
  for (const [tail, uses] of tails) chosen.set(tail, [...uses].sort(([, a], [, b]) => b - a)[0][0]);
  const made = flights.map(flight => flightRow(book, flight, names,
    tailText(chosen.get(tailText(book.aircraft.find(a => a.id === flight.aircraftId)).toUpperCase()))));
  const aircraftChanges = [];
  const planes = [...tails].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, uses]) => {
    const [first, ...others] = [...uses].sort(([, a], [, b]) => b - a).map(([aircraft]) => aircraft);
    const { row, changes } = planeRow(book, first, names);
    aircraftChanges.push(...changes);
    for (const other of others) {
      const theirs = planeRow(book, other, names);
      aircraftChanges.push(...theirs.changes);
      for (const column of new Set([...Object.keys(row), ...Object.keys(theirs.row)])) {
        const [from, to] = [theirs.row[column] ?? '', row[column] ?? ''];
        if (from !== to) {
          aircraftChanges.push({ aircraftId: other.id, ...change([other.id, first.id], column, from, to,
            'Your logbook has this tail number twice, and ForeFlight goes by it. The details of the other are used.') });
        }
      }
    }
    return row;
  });
  const csv = `${MARKER}\r\n\r\n${SECTIONS[0]}\r\n${tableOf(AIRCRAFT_HEADER, planes)}\r\n${SECTIONS[1]}\r\n${
    tableOf(FLIGHT_HEADER, made.map(({ row }) => row))}`;
  return {
    csv, skipped, changes: made.flatMap(({ changes }) => changes), aircraftChanges,
    notSent: [...new Set(made.flatMap(({ notSent }) => notSent))],
  };
}
