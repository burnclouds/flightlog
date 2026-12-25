// Turns the three files of the C++ logbook into a Flightlog book. No DOM or storage.
// The files are comma separated with no quoting, so only the last logbook column may hold commas.

import {
  emptyBook, findAirport, localToday, oddPosition, parseHours, problemList,
} from '../js/model.js';

const COLUMNS = ['Flt#', 'Date', 'Tail #', 'Aircraft', 'Dep', 'Dep Airport', 'St1', 'Des', 'Des Airport', 'St2', 'XC',
  'Total', 'Night', 'DLdg', 'NLdg', 'IFR', 'Sim', 'Appr', 'PIC', 'SIC', 'Sfty', 'Dual', 'Instructors', 'CFI',
  'Students', 'Passengers', 'Comments'];
const HOURS = [['total', 'Total'], ['night', 'Night'], ['actInst', 'IFR'], ['simInst', 'Sim'], ['pic', 'PIC'],
  ['sic', 'SIC'], ['safety', 'Sfty'], ['dual', 'Dual'], ['cfi', 'CFI']];
const COUNTS = [['dayLdg', 'DLdg'], ['nightLdg', 'NLdg'], ['approaches', 'Appr']];
const CATEGORIES = ['SEL', 'MEL', 'SES', 'MES', 'ROTO', 'SIM'];
const FLAGS = [['rg', 'RG', 'NRG'], ['hp', 'HP', 'NHP'], ['tw', 'TW', 'NTW']];
const TOLERANCE = 1e-9;
const UNDATED = '1970-01-01T00:00:00.001Z';

// The bytes of a file as text, without a byte order mark or a DOS end-of-file mark.
export function decode(buffer) {
  let bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
  }
  return text.replace(/\x1a+\s*$/, '');
}

const linesOf = text => text.split(/\r\n|\r|\n/).map((line, i) => ({ line, number: i + 1 }))
  .filter(({ line }) => line.trim() !== '');

const code = text => text.replace(/\s+/g, '').toUpperCase();
const squash = text => text.replace(/\s+/g, ' ');
const plural = (n, one, many) => (n === 1 ? one : many);

// The rows of a file with no header and a fixed number of columns.
function table(text, file, width) {
  return linesOf(text).map(({ line, number }) => {
    const fields = line.split(',').map(f => f.trim());
    if (fields.length === width + 1 && fields[width] === '') fields.pop();
    if (fields.length !== width) {
      throw new Error(`${file} line ${number} has ${fields.length} columns, not ${width}.`);
    }
    return { fields, number };
  });
}

function logRows(text) {
  const [head, ...rest] = linesOf(text);
  const names = head?.line.split(',').map(f => f.trim()) ?? [];
  if (names.at(-1) === '') names.pop();
  if (names.join(',') !== COLUMNS.join(',')) {
    throw new Error(`logbook.csv does not start with the expected header line: ${COLUMNS.join(',')},`);
  }
  // The header may turn up again, typically as the last line.
  const bare = line => line.trim().replace(/,$/, '');
  return rest.filter(({ line }) => bare(line) !== bare(head.line)).map(({ line, number }) => {
    // The trailing comma is optional.
    const parts = line.trimEnd().split(',');
    if (parts.length < COLUMNS.length) {
      throw new Error(`logbook.csv line ${number} has fewer than ${COLUMNS.length} columns.`);
    }
    const last = COLUMNS.length - 1;
    // Joined before trimming, so that the spaces inside a comment survive.
    let comments = parts.slice(last).join(',').replace(/,$/, '').trim();
    if (/^".*"$/.test(comments)) comments = comments.slice(1, -1).replaceAll('""', '"');
    const values = [...parts.slice(0, last).map(f => f.trim()), comments];
    // Either a blank comment with no trailing comma, or a column short with one: they look alike.
    const unsure = parts.length === COLUMNS.length && line.trimEnd().endsWith(',');
    return { row: Object.fromEntries(COLUMNS.map((name, i) => [name, values[i]])), number, unsure };
  });
}

// M/D/YYYY as YYYY-MM-DD, or null.
function isoDate(text) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!m) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  const time = Date.parse(`${iso}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(iso) ? iso : null;
}

const count = text => (/^\d+$/.test(text) ? Number(text) : null);

function coordinate(text, limit) {
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(text)) return null;
  const value = Number(text);
  return Math.abs(value) <= limit ? value : null;
}

function readAirports(text, blockers, repeated) {
  const seen = new Set();
  const airports = [];
  for (const { fields: [id, name, state, latText, lonText], number } of table(text, 'input_airports.csv', 5)) {
    const airport = code(id);
    if (!airport) continue;
    if (seen.has(airport)) {
      repeated.add(airport);
      continue;
    }
    seen.add(airport);
    const lat = coordinate(latText, 90);
    const lon = coordinate(lonText, 180);
    if (lat === null || lon === null) {
      blockers.push(`input_airports.csv line ${number} (${airport}): unreadable latitude or longitude.`);
      continue;
    }
    airports.push({
      id: `ap:${airport}`, source: 'cpp', code: airport, name, state: state.toUpperCase(), lat, lon, aliases: [],
    });
  }
  return airports;
}

// As in the C++ program, only RG, HP and TW set a flag. Other values are listed in `odd`.
function readPlanes(text, odd, repeated) {
  const planes = new Map();
  for (const { fields: [tailText, model, ...rest], number } of table(text, 'input_planes.csv', 6)) {
    const tail = code(tailText);
    if (!tail) continue;
    if (planes.has(tail)) {
      repeated.add(tail);
      continue;
    }
    const [type, ...flags] = rest;
    const category = type.toUpperCase();
    if (!CATEGORIES.includes(category)) {
      throw new Error(`input_planes.csv line ${number} (${tail}): the type must be one of ${CATEGORIES.join(', ')}.`);
    }
    const plane = { id: `ac:${tail}`, source: 'cpp', tail, model, category };
    const unknown = [];
    FLAGS.forEach(([key, yes, no], i) => {
      plane[key] = flags[i] === yes;
      if (flags[i] !== yes && flags[i] !== no) unknown.push(`${yes} "${flags[i]}"`);
    });
    if (unknown.length) odd.push(`${tail} (${unknown.join(', ')})`);
    planes.set(tail, { ...plane, annualDate: '', ifrCertDate: '' });
  }
  return planes;
}

function airportWarning(airports) {
  const odd = airports.filter(a => oddPosition(a));
  if (!odd.length) return [];
  const codes = `${odd.slice(0, 5).map(a => a.code).join(', ')}${odd.length > 5 ? ', …' : ''}`;
  return [`${odd.length} ${plural(odd.length, 'airport has a position that looks', 'airports have positions that look')} `
    + `mistyped (${codes}). ${oddPosition(odd[0])} Positions are kept as written.`];
}

// {book, counts, doubtful, blockers, warnings}. The book may be saved only if there are no blockers.
export function convert({ logbook, airports: airportText, planes: planeText }, now = new Date()) {
  const rows = logRows(logbook);
  const blockers = [];
  const repeatedAirports = new Set();
  const airports = readAirports(airportText, blockers, repeatedAirports);
  const oddFlags = [];
  const repeatedTails = new Set();
  const planes = readPlanes(planeText, oddFlags, repeatedTails);
  const today = localToday(now);
  const doubtful = [];
  const people = new Map();
  const unknownTails = new Set();
  const usedIds = new Set();
  const flightNumbers = new Map();
  for (const { row } of rows) flightNumbers.set(row['Flt#'], (flightNumbers.get(row['Flt#']) ?? 0) + 1);

  const person = text => {
    const name = squash(text);
    if (!name) return [];
    const id = `p:${name.toLowerCase()}`;
    if (!people.has(id)) people.set(id, { id, source: 'cpp', name });
    return [id];
  };

  const flights = rows.map(({ row, number, unsure }) => {
    const flt = row['Flt#'];
    const tail = code(row['Tail #']);
    const from = code(row.Dep);
    const to = code(row.Des);
    const note = reason => doubtful.push(
      { flight: flt, date: row.Date, route: `${from || '?'} to ${to || '?'}`, reason });
    const unreadable = new Set();
    const bad = name => {
      unreadable.add(name);
      note(`Unreadable ${name}: "${row[name]}".`);
    };

    const stem = `cpp:${flt || `line${number}`}`;
    let id = stem;
    for (let n = 2; usedIds.has(id); n += 1) id = `${stem}-${n}`;
    usedIds.add(id);

    const stop = (reason) => {
      note(`${reason}.`);
      blockers.push(`logbook.csv line ${number} (flight ${flt}): ${reason}.`);
    };
    // Signs that a comma or a quote has pushed values into the wrong columns.
    if (COLUMNS.slice(0, -1).some(name => row[name].includes('"'))) {
      stop('a double quote before the comments, so the columns may be shifted');
    }
    if (row.XC !== '' && parseHours(row.XC) === null) {
      stop(`XC is "${row.XC}", not a number, so the columns may be shifted`);
    }
    if (unsure) note('No comment and no trailing comma: check that no column is missing.');
    for (const [airport, state] of [[from, row.St1], [to, row.St2]]) {
      const known = airport && findAirport(airports, airport);
      if (known && known.state !== state.toUpperCase()) {
        note(`State "${state}" for ${airport} differs from "${known.state}" in input_airports.csv.`);
      }
    }

    const date = isoDate(row.Date);
    if (!date) bad('Date');
    else if (date > today) note('Date is after today.');
    // A blank hour field stays absent; a bad one does too, and blocks saving.
    const hours = {};
    for (const [key, name] of HOURS) {
      if (row[name] === '') continue;
      const value = parseHours(row[name]);
      if (value === null || !Number.isFinite(value)) bad(name);
      else hours[key] = value;
    }
    const counts = {};
    for (const [key, name] of COUNTS) {
      const value = row[name] === '' ? 0 : count(row[name]);
      if (value === null) bad(name);
      else counts[key] = value;
    }
    if (unreadable.size) {
      blockers.push(`logbook.csv line ${number} (flight ${flt}): unreadable ${[...unreadable].join(', ')}.`);
    }

    if (flt && flightNumbers.get(flt) > 1) note(`Flight number ${flt} is used more than once.`);
    if (!planes.has(tail)) {
      unknownTails.add(tail || '(blank)');
      note(`Unknown tail number: ${tail || '(blank)'}.`);
    }
    for (const airport of new Set([from, to])) {
      if (airport && !findAirport(airports, airport)) note(`Unknown airport: ${airport}.`);
    }
    const flight = {
      id, updated: date ? `${date}T12:00:00.000Z` : UNDATED, source: 'cpp', date: date ?? '',
      aircraftId: tail ? `ac:${tail}` : '', from, to, ...counts, nightFullStop: null, holding: null, tracking: null,
      ...hours, instructorIds: person(row.Instructors), studentIds: person(row.Students),
      passengers: row.Passengers ? [row.Passengers] : [], notes: row.Comments,
    };
    // The app's own checks. A value already listed as unreadable or unknown is not reported twice.
    const checked = { ...flight, total: unreadable.has('Total') ? Infinity : hours.total ?? 0 };
    if (unreadable.has('Date')) checked.date = 'unreadable';
    if (!tail) checked.aircraftId = 'unknown';
    for (const { message } of problemList(checked)) note(message);
    const { total = 0, night = 0, dual = 0, sic = 0, safety = 0 } = hours;
    if (!unreadable.has('Total') && dual + sic + safety > total + TOLERANCE) {
      note('Instruction received, SIC and safety time exceed total, so solo time is negative.');
    }
    if (counts.nightLdg > 0 && night === 0 && !unreadable.has('Night')) note('Night landings with no night time.');
    return flight;
  });

  if (unknownTails.size) {
    blockers.push(`Tail numbers not in input_planes.csv: ${[...unknownTails].join(', ')}.`);
  }

  // Lookup records take the last flight date, so that the same files give the same records. Never
  // later than now, or a mistyped year would beat every later edit in a merge.
  const latest = flights.reduce((last, f) => (f.updated > last ? f.updated : last), UNDATED);
  const updated = latest < now.toISOString() ? latest : now.toISOString();
  const stamped = records => records.map(({ id, ...rest }) => ({ id, updated, ...rest }));
  const book = {
    ...emptyBook(), aircraft: stamped([...planes.values()]), airports: stamped(airports),
    people: stamped([...people.values()]), flights,
  };
  return {
    book,
    counts: {
      flights: flights.length, aircraft: book.aircraft.length, airports: book.airports.length, people: people.size,
    },
    doubtful,
    blockers,
    warnings: [
      ...repeatedAirports.size || repeatedTails.size ? [`Repeated in the input files, first one used: ${[
        ['airports', repeatedAirports], ['tails', repeatedTails],
      ].filter(([, set]) => set.size).map(([name, set]) => `${name} ${[...set].join(', ')}`).join('; ')}.`] : [],
      ...oddFlags.length ? [`Unrecognized values in input_planes.csv, read as not set: ${oddFlags.join('; ')}.`] : [],
      ...airportWarning(airports),
    ],
  };
}
