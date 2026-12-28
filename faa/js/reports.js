// What the Reports page shows. Every hour, landing and approach figure comes from calc.js, so that
// a version with other rules keeps them here too. No DOM or storage.

import { totals, derive, filterFlights, isSimulator } from './calc.js';
import { findAirport, isFlight } from './model.js';
import { code } from './flightform.js';
import { hours } from './view.js';
import { passengerNames, paxText } from './people.js';

export const ROWS_PER_PAGE = 18;
// A remarks line, and the lines in one row of the printed page.
export const REMARK_CHARS = 44;
const LINES_PER_ROW = 2;

const column = (key, label, kind = 'hours') => ({ key, label, kind });

// Keys of calc.js totals().
export const LOG_COLUMNS = [
  column('dayLdg', 'Day ldg', 'count'), column('nightLdg', 'Night ldg', 'count'),
  column('approaches', 'Appr', 'count'), column('total', 'Total'), column('sim', 'Sim device'), column('night', 'Night'),
  column('xc', 'Cross-country'), column('actInst', 'Actual inst'), column('simInst', 'Sim inst'),
  column('dual', 'Instr recd'), column('given', 'Instr given'), column('pic', 'PIC'), column('sic', 'SIC'),
  column('solo', 'Solo'),
];

const dateOf = flight => String(flight.date ?? '');
const inSimulator = book => {
  const ids = new Set(book.aircraft.filter(a => isSimulator(a)).map(a => a.id));
  return flight => ids.has(flight.aircraftId);
};

// The flight list's order, turned round: date, then change time, then the order of the book.
const oldestFirst = (a, b) => dateOf(a).localeCompare(dateOf(b)) || Date.parse(a.updated) - Date.parse(b.updated);

export function remarksText(flight, names, sim = false, pax = f => (f.passengers ?? []).join(', ')) {
  const people = ids => [...new Set(ids ?? [])].map(id => names.get(id) || id).join('; ');
  const part = (label, text) => text && `${label}: ${text}.`;
  return [
    // These two first, so that cutting long remarks never loses them.
    !isFlight(flight) && 'Correction.',
    sim && 'Simulator, not flight time.',
    flight.safety > 0 && `Safety pilot ${hours(flight.safety)}.`,
    part('Instr', people(flight.instructorIds)),
    part('Stu', people(flight.studentIds)),
    part('Safety', people(flight.safetyPilotIds)),
    part('Pax', pax(flight)),
    String(flight.notes ?? ''),
  ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

export function wrapText(text, width) {
  const lines = [];
  let line = '';
  for (let word of text.split(' ').filter(Boolean)) {
    if (line && line.length + 1 + word.length <= width) {
      line += ` ${word}`;
      continue;
    }
    if (line) lines.push(line);
    while (word.length > width) {
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

const add = (a, b) => Object.fromEntries(Object.keys(a).map(key => [key, a[key] + b[key]]));

// The rows one flight takes: one, and more if its remarks need them, but never more than a page.
function flightRows(flight, book, names) {
  const lines = wrapText(remarksText(flight, names, inSimulator(book)(flight), paxText(book)), REMARK_CHARS);
  const most = ROWS_PER_PAGE * LINES_PER_ROW;
  const cut = lines.length > most;
  if (cut) {
    lines.length = most;
    lines[most - 1] = `${lines[most - 1].slice(0, REMARK_CHARS - 1)}…`;
  }
  const first = {
    flight,
    cut,
    values: totals(book, [flight], { prior: false }),
    xcUnknown: derive(flight, book).xcUnknown,
    remarks: lines.slice(0, LINES_PER_ROW),
  };
  const rows = [first];
  for (let i = LINES_PER_ROW; i < lines.length; i += LINES_PER_ROW) {
    rows.push({ flight, continued: true, remarks: lines.slice(i, i + LINES_PER_ROW) });
  }
  return rows;
}

// Printed logbook pages for the dates `from` to `to`, inclusive. Prior experience and every flight
// before `from` are the first amount forwarded. There is no aircraft filter: a total to date that
// left aircraft out could not be certified. A flight with no date counts as the earliest.
// A From date after the To date is `reversed`, with no pages: its total to date would be wrong.
export function logbookData(book, { from, to } = {}) {
  const undated = book.flights.filter(f => !dateOf(f)).length;
  if (from && to && from > to) return { reversed: true, pages: [], count: 0, undated, xcUnknownLegs: 0, cut: 0 };
  const sorted = [...book.flights].sort(oldestFirst);
  const before = sorted.filter(f => from && dateOf(f) < from);
  const shown = sorted.filter(f => (!from || dateOf(f) >= from) && (!to || dateOf(f) <= to));
  const names = new Map(book.people.map(p => [p.id, p.name]));

  const filled = [[]];
  for (const flight of shown) {
    const rows = flightRows(flight, book, names);
    if (filled.at(-1).length + rows.length > ROWS_PER_PAGE) filled.push([]);
    filled.at(-1).push(...rows);
  }

  let forwarded = totals(book, before);
  const pages = filled.map(rows => {
    const total = totals(book, rows.filter(r => !r.continued).map(r => r.flight), { prior: false });
    // Added up page by page: summing everything to date anew on each page is slow on a long logbook.
    const toDate = add(forwarded, total);
    const page = {
      rows: [...rows, ...Array.from({ length: ROWS_PER_PAGE - rows.length }, () => ({ remarks: [] }))],
      total, forwarded, toDate,
    };
    forwarded = toDate;
    return page;
  });

  return {
    reversed: false,
    pages,
    count: shown.filter(f => isFlight(f) && !inSimulator(book)(f)).length,
    undated,
    // The flights before From too: they are in the amount forwarded.
    xcUnknownLegs: totals(book, [...before, ...shown], { prior: false }).xcUnknownLegs,
    cut: filled.flat().filter(r => r.cut).length,
  };
}

// ---- Flight table ----

// Text for a figure of the table. Zero is left blank, as in the Logbook.
const figureShown = (kind, value) => (value ? (kind === 'count' ? String(Math.round(value)) : hours(value)) : '');

const identity = (key, label, type, value) => ({ key, label, type, value });

export const TABLE_COLUMNS = [
  {
    ...identity('date', 'Date', 'date', row => row.flight.date ?? ''),
    show: row => row.flight.date || 'No date',
    newestFirst: true,
  },
  identity('model', 'Model', 'text', row => row.model),
  identity('tail', 'Tail', 'text', row => row.tail),
  identity('from', 'From', 'text', row => row.flight.from ?? ''),
  identity('to', 'To', 'text', row => row.flight.to ?? ''),
  ...LOG_COLUMNS.map(({ key, label, kind }) => {
    const value = row => (key === 'xc' && row.xcUnknown ? null : row.values[key]);
    return { key, label, type: kind, value, show: row => (value(row) === null ? '?' : figureShown(kind, value(row))) };
  }),
  // A filter finds the passengers as typed too.
  { ...identity('remarks', 'Remarks', 'text', row => row.remarks), find: row => `${row.remarks} ${row.typed}` },
];

// One row to a flight that passes the date and aircraft filters, newest first.
export function flightTableData(book, filter = {}) {
  const sim = inSimulator(book);
  const aircraft = new Map(book.aircraft.map(a => [a.id, a]));
  const names = new Map(book.people.map(p => [p.id, p.name]));
  const rows = filterFlights(book, filter).sort(oldestFirst).reverse().map(flight => {
    const plane = aircraft.get(flight.aircraftId);
    return {
      flight,
      values: totals(book, [flight], { prior: false }),
      xcUnknown: derive(flight, book).xcUnknown,
      model: plane?.model ?? '',
      tail: plane?.tail ?? 'Unknown',
      remarks: remarksText(flight, names, sim(flight), paxText(book)),
      typed: passengerNames(flight).map(one => one.name).join(', '),
    };
  });
  return { rows };
}

// Totals of the rows shown. Prior experience has no flights, so none of it is here.
export const flightTableTotals = (book, rows) => totals(book, rows.map(row => row.flight), { prior: false });

const span = flights => {
  const dates = flights.map(dateOf).filter(Boolean).sort();
  return { first: dates[0] ?? '', last: dates.at(-1) ?? '' };
};

const PEOPLE = {
  students: { ids: 'studentIds', figure: 'given' },
  instructors: { ids: 'instructorIds', figure: 'dual' },
};

const dateColumn = (key, label, value) => ({
  ...identity(key, label, 'date', value), show: row => value(row) || 'No date',
});
const hoursColumn = (key, label, value) => ({ ...identity(key, label, 'hours', value), show: row => hours(value(row)) });
const countColumn = (key, label, value) => identity(key, label, 'count', value);

export const PEOPLE_COLUMNS = [
  { ...identity('name', 'Name', 'text', row => row.name), header: true },
  hoursColumn('hours', 'Hours', row => row.hours),
  countColumn('flights', 'Flights', row => row.count),
  dateColumn('first', 'First', row => row.first),
  dateColumn('last', 'Last', row => row.last),
];

// The flights of one name. `label` names the hours, and `tails` is a Map of aircraft id to tail number.
export const personColumns = (label, tails) => [
  { ...dateColumn('date', 'Date', row => row.flight.date ?? ''), newestFirst: true },
  identity('aircraft', 'Aircraft', 'text', row => tails.get(row.flight.aircraftId) ?? 'Unknown'),
  identity('route', 'Route', 'text', row => `${row.flight.from || '?'} to ${row.flight.to || '?'}`),
  hoursColumn('hours', label, row => row.hours),
];

// The add-up line for the names shown: their hours added up, and their flights counted once each. The row
// of flights with no name, which has no id, is in neither.
export function peopleTotals(book, kind, rows) {
  const named = rows.filter(row => row.id);
  const flights = new Set(named.flatMap(row => row.flights.map(entry => entry.flight)));
  return {
    summed: named.reduce((sum, row) => sum + row.hours, 0),
    once: totals(book, [...flights], { prior: false })[PEOPLE[kind].figure],
  };
}

// `kind` is students or instructors. A flight that names several people counts in full for each.
export function peopleReport(book, kind, filter = {}) {
  const { ids, figure } = PEOPLE[kind];
  const flights = filterFlights(book, filter).filter(isFlight).sort(oldestFirst).reverse();
  const hoursOf = list => totals(book, list, { prior: false })[figure];
  const named = new Map();
  const unnamed = [];
  for (const flight of flights) {
    const people = new Set(flight[ids] ?? []);
    if (!people.size && hoursOf([flight]) > 0) unnamed.push(flight);
    for (const id of people) {
      if (!named.has(id)) named.set(id, []);
      named.get(id).push(flight);
    }
  }
  const names = new Map(book.people.map(p => [p.id, p.name]));
  const entry = list => ({
    ...span(list),
    count: list.length,
    hours: hoursOf(list),
    flights: list.map(flight => ({ flight, hours: hoursOf([flight]) })),
  });
  const rows = [...named].map(([id, list]) => ({ id, name: names.get(id) || id, ...entry(list) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    rows,
    unnamed: unnamed.length ? entry(unnamed) : null,
    ...peopleTotals(book, kind, rows),
  };
}

const byCode = (x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b);
// The two ends of a flight's route, in order of code so that either direction is one route; null if an end
// is not entered.
export function routeOf(book, flight) {
  const airport = text => {
    const entered = code(text);
    return entered && (findAirport(book.airports, entered)?.code ?? entered);
  };
  const ends = [airport(flight.from), airport(flight.to)];
  if (!ends[0] || !ends[1]) return null;
  return ends[0].localeCompare(ends[1]) <= 0 ? ends : [ends[1], ends[0]];
}

// Routes between two airports, either direction, and local flights from one airport back to it.
// Both lists are in order of airport code, which ties keep in the tables.
export function tripReport(book, filter = {}) {
  const groups = new Map();
  let skipped = 0;
  const sim = inSimulator(book);
  for (const flight of filterFlights(book, filter).filter(f => isFlight(f) && !sim(f))) {
    const ends = routeOf(book, flight);
    if (!ends) {
      skipped += 1;
      continue;
    }
    const [a, b] = ends;
    const from = findAirport(book.airports, code(flight.from))?.code ?? code(flight.from);
    const key = JSON.stringify([a, b]);
    if (!groups.has(key)) groups.set(key, { a, b, there: 0, back: 0, list: [] });
    const group = groups.get(key);
    group[from === a ? 'there' : 'back'] += 1;
    group.list.push(flight);
  }
  const all = [...groups.values()].map(({ list, ...route }) => {
    const sum = totals(book, list, { prior: false });
    // A flight with no time, or zero, is neither the fastest nor the slowest.
    const times = list.map(f => totals(book, [f], { prior: false }).total).filter(time => time > 0);
    return {
      ...route,
      ...span(list),
      // calc.js looks up the code as typed, so one flight may not be measured when another is.
      distance: list.reduce((found, f) => found ?? derive(f, book).distance, null),
      flights: sum.flights,
      hours: sum.total,
      average: sum.total / sum.flights,
      fastest: times.length ? times.reduce((a, b) => Math.min(a, b)) : null,
      slowest: times.length ? times.reduce((a, b) => Math.max(a, b)) : null,
    };
  }).sort(byCode);
  return { routes: all.filter(r => r.a !== r.b), locals: all.filter(r => r.a === r.b), skipped };
}

const nmOf = row => (row.distance === null ? null : Math.round(row.distance));
// Worked from the unrounded distance.
const totalNmOf = row => (row.distance === null ? null : Math.round(row.distance * row.flights));
const distanceColumn = (key, label, value) => ({
  ...countColumn(key, label, value), show: row => (value(row) === null ? 'unknown' : `${value(row)} nm`),
});
// Hours of a single flight, unknown where none has a time.
const flightTimeColumn = (key, label) => ({
  ...hoursColumn(key, label, row => row[key]), show: row => (row[key] === null ? 'unknown' : hours(row[key])),
});
const TRIP_FIGURES = [
  dateColumn('first', 'First', row => row.first),
  dateColumn('last', 'Last', row => row.last),
  countColumn('flights', 'Flights', row => row.flights),
  hoursColumn('hours', 'Hours', row => row.hours),
  hoursColumn('average', 'Average', row => row.average),
];

export const ROUTE_COLUMNS = [
  {
    ...identity('route', 'Route', 'text', row => `${row.a} – ${row.b}`),
    header: true,
    // Any dash or space between the two airports will do.
    fold: text => text.replace(/[\s\u2013\u2014-]+/g, ' '),
  },
  {
    ...identity('eachWay', 'Each way', 'text', row => `${row.a} to ${row.b}: ${row.there}, back: ${row.back}`),
    compare: (x, y) => x.there - y.there || x.back - y.back,
    orderAs: 'count',
  },
  distanceColumn('distance', 'One way', nmOf),
  distanceColumn('totalDistance', 'Total dist', totalNmOf),
  ...TRIP_FIGURES.slice(0, -1),
  flightTimeColumn('fastest', 'Fastest'),
  flightTimeColumn('slowest', 'Slowest'),
  TRIP_FIGURES.at(-1),
];

export const LOCAL_COLUMNS = [{ ...identity('airport', 'Airport', 'text', row => row.a), header: true }, ...TRIP_FIGURES];
