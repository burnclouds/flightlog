// What the Reports page shows. Every hour, landing and approach figure comes from calc.js, so that
// a version with other rules keeps them here too. No DOM or storage.

import { totals, derive, filterFlights, isSimulator } from './calc.js';
import { findAirport, isFlight } from './model.js';
import { code } from './flightform.js';
import { hours } from './view.js';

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

export function remarksText(flight, names, sim = false) {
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
    part('Pax', (flight.passengers ?? []).join(', ')),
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
  const lines = wrapText(remarksText(flight, names, inSimulator(book)(flight)), REMARK_CHARS);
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

const span = flights => {
  const dates = flights.map(dateOf).filter(Boolean).sort();
  return { first: dates[0] ?? '', last: dates.at(-1) ?? '' };
};

const PEOPLE = {
  students: { ids: 'studentIds', figure: 'given' },
  instructors: { ids: 'instructorIds', figure: 'dual' },
};

// `kind` is students or instructors. A flight that names several people counts in full for each.
export function peopleReport(book, kind, filter = {}) {
  const { ids, figure } = PEOPLE[kind];
  const flights = filterFlights(book, filter).filter(isFlight).sort(oldestFirst).reverse();
  const hoursOf = list => totals(book, list, { prior: false })[figure];
  const named = new Map();
  const unnamed = [];
  const withName = [];
  for (const flight of flights) {
    const people = new Set(flight[ids] ?? []);
    if (people.size) withName.push(flight);
    else if (hoursOf([flight]) > 0) unnamed.push(flight);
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
    // The names' hours added up, and the same flights counted once each.
    summed: rows.reduce((sum, row) => sum + row.hours, 0),
    once: hoursOf(withName),
  };
}

const byCode = (x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b);
const SORTS = {
  flown: (x, y) => y.flights - x.flights,
  longest: (x, y) => (y.distance ?? -1) - (x.distance ?? -1),
  hours: (x, y) => y.hours - x.hours,
  code: () => 0,
};

// Routes between two airports, either direction, and local flights from one airport back to it.
// `sort` is flown, longest, hours or code.
export function tripReport(book, filter = {}, sort = 'flown') {
  const airport = text => {
    const entered = code(text);
    return entered && (findAirport(book.airports, entered)?.code ?? entered);
  };
  const groups = new Map();
  let skipped = 0;
  const sim = inSimulator(book);
  for (const flight of filterFlights(book, filter).filter(f => isFlight(f) && !sim(f))) {
    const from = airport(flight.from);
    const to = airport(flight.to);
    if (!from || !to) {
      skipped += 1;
      continue;
    }
    const [a, b] = from.localeCompare(to) <= 0 ? [from, to] : [to, from];
    const key = JSON.stringify([a, b]);
    if (!groups.has(key)) groups.set(key, { a, b, there: 0, back: 0, list: [] });
    const group = groups.get(key);
    group[from === a ? 'there' : 'back'] += 1;
    group.list.push(flight);
  }
  const all = [...groups.values()].map(({ list, ...route }) => {
    const sum = totals(book, list, { prior: false });
    return {
      ...route,
      ...span(list),
      // calc.js looks up the code as typed, so one flight may not be measured when another is.
      distance: list.reduce((found, f) => found ?? derive(f, book).distance, null),
      flights: sum.flights,
      hours: sum.total,
      average: sum.total / sum.flights,
    };
  }).sort((x, y) => SORTS[sort](x, y) || byCode(x, y));
  return { routes: all.filter(r => r.a !== r.b), locals: all.filter(r => r.a === r.b), skipped };
}
