// Turns the three files of the C++ logbook into a Flightlog book. No DOM or storage.
// The files are comma separated with no quoting, so only the Comments column of the logbook may hold commas.
// logbook.csv may also have a Solo column, which the old program did not write.

import { soloCap, soloHours } from '../js/calc.js';
import {
  emptyBook, findAirport, localToday, oddPosition, parseHours, problemList,
} from '../js/model.js';

const COLUMNS = ['Flt#', 'Date', 'Tail #', 'Aircraft', 'Dep', 'Dep Airport', 'St1', 'Des', 'Des Airport', 'St2', 'XC',
  'Total', 'Night', 'DLdg', 'NLdg', 'IFR', 'Sim', 'Appr', 'PIC', 'SIC', 'Sfty', 'Dual', 'Instructors', 'CFI',
  'Students', 'Passengers', 'Comments'];
const HOURS = [['total', 'Total'], ['night', 'Night'], ['actInst', 'IFR'], ['simInst', 'Sim'], ['pic', 'PIC'],
  ['sic', 'SIC'], ['safety', 'Sfty'], ['dual', 'Dual'], ['cfi', 'CFI'], ['solo', 'Solo']];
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

// A header line's column names, less any Solo column and the empty names left at the end.
function headerNames(line) {
  const names = line.split(',').map(f => f.trim()).filter(name => !/^solo$/i.test(name));
  while (names.at(-1) === '') names.pop();
  return names;
}

// Takes the Solo field off a row where it is the last column. It is read from the right, since the comment
// before it may hold commas. A row that was never given the field is left alone.
function lastSolo(line, width, padding) {
  let text = line.trimEnd();
  // As many empty cells as the header ends in, but never into the columns the old program wrote.
  for (let n = 0; n < padding && text.endsWith(',') && text.split(',').length > COLUMNS.length; n += 1) {
    text = text.slice(0, -1);
  }
  const found = text.split(',').length >= width && /,([^,"]*)$/.exec(text);
  return found ? { text: text.slice(0, found.index), solo: found[1] } : { text, solo: null };
}

// The rows, and whether the header has a Solo column.
function logRows(text) {
  const [head, ...rest] = linesOf(text);
  const expected = COLUMNS.join(',');
  if (!head || headerNames(head.line).join(',') !== expected) {
    throw new Error(`logbook.csv does not start with the expected header line: ${expected}, `
      + 'with or without a Solo column.');
  }
  const cells = head.line.split(',').map(f => f.trim());
  while (cells.at(-1) === '') cells.pop();
  const soloAt = cells.findIndex(name => /^solo$/i.test(name));
  if (cells.filter(name => /^solo$/i.test(name)).length > 1) throw new Error('logbook.csv has two Solo columns.');
  const hasSolo = soloAt >= 0;
  const soloLast = hasSolo && soloAt === cells.length - 1;
  const width = COLUMNS.length + (hasSolo && !soloLast ? 1 : 0);
  // A spreadsheet may pad the header, and so the rows, with empty cells after Comments.
  const padding = head.line.split(',').length - COLUMNS.length - (hasSolo ? 1 : 0);
  const trailing = new RegExp(`,{0,${Math.max(1, padding)}}$`);

  // The header may turn up again, typically as the last line, perhaps without the Solo column added to the first.
  const rows = rest.filter(({ line }) => headerNames(line).join(',') !== expected).map(({ line, number }) => {
    const taken = soloLast ? lastSolo(line, cells.length, padding) : null;
    // The trailing comma is optional.
    const parts = (taken ? taken.text : line.trimEnd()).split(',');
    if (parts.length < width) {
      throw new Error(`logbook.csv line ${number} has fewer than ${width} columns.`);
    }
    let solo = taken?.solo ?? '';
    if (hasSolo && !soloLast) [solo] = parts.splice(soloAt, 1);
    const last = COLUMNS.length - 1;
    // Joined before trimming, so that the spaces inside a comment survive.
    let comments = parts.slice(last).join(',').replace(trailing, '').trim();
    const quoted = /^".*"$/.test(comments);
    if (quoted) comments = comments.slice(1, -1).replaceAll('""', '"');
    const values = [...parts.slice(0, last).map(f => f.trim()), comments];
    // Either a blank comment with no trailing comma, or a column short with one: they look alike.
    const unsure = taken?.solo == null && parts.length === COLUMNS.length && line.trimEnd().endsWith(',');
    // With Solo last and no quotes, where the comment ends can be a guess.
    const split = soloLast && !quoted && (solo.trim()
      ? comments.includes(',') || /^\s/.test(solo)
      : /,\s*(\d+(\.\d*)?|\.\d+)$/.test(comments));
    const row = { ...Object.fromEntries(COLUMNS.map((name, i) => [name, values[i]])), Solo: solo.trim() };
    return { row, number, unsure, split };
  });
  return { rows, hasSolo };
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

function readAirports(text, blockers, repeated, blank) {
  const seen = new Set();
  const airports = [];
  for (const { fields: [id, name, state, latText, lonText], number } of table(text, 'input_airports.csv', 5)) {
    const airport = code(id);
    if (!airport) {
      blank.push(number);
      continue;
    }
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
function readPlanes(text, odd, repeated, blank) {
  const planes = new Map();
  for (const { fields: [tailText, model, ...rest], number } of table(text, 'input_planes.csv', 6)) {
    const tail = code(tailText);
    if (!tail) {
      blank.push(number);
      continue;
    }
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

function blankWarning(file, what, numbers) {
  if (!numbers.length) return [];
  return [`${file} ${plural(numbers.length, 'row', 'rows')} ${numbers.join(', ')}: ${what} is blank, so `
    + `${plural(numbers.length, 'the row is', 'the rows are')} not kept.`];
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
  const { rows, hasSolo } = logRows(logbook);
  const blockers = [];
  const repeatedAirports = new Set();
  const blankCodes = [];
  const airports = readAirports(airportText, blockers, repeatedAirports, blankCodes);
  const oddFlags = [];
  const repeatedTails = new Set();
  const blankTails = [];
  const planes = readPlanes(planeText, oddFlags, repeatedTails, blankTails);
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

  const flights = rows.map(({ row, number, unsure, split }) => {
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
    if ([...COLUMNS.slice(0, -1), 'Solo'].some(name => row[name].includes('"'))) {
      stop('a double quote before the comments, so the columns may be shifted');
    }
    if (row.XC !== '' && parseHours(row.XC) === null) {
      stop(`XC is "${row.XC}", not a number, so the columns may be shifted`);
    }
    if (unsure) note('No comment and no trailing comma: check that no column is missing.');
    if (split) note('Solo is the last column and the comment has no quotes: check the comment and Solo.');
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
      // With instruction received or given, solo does not come from these times.
      // Nor on a simulator, which counts none anyway.
      const noSoloFromThis = !(hours.cfi > 0) && planes.get(tail)?.category !== 'SIM';
      note(dual > 0 ? 'Instruction received, SIC and safety pilot time add up to more than total.'
        : `SIC and safety pilot time add up to more than total${noSoloFromThis ? ', so no solo time is counted.' : '.'}`);
    }
    if (flight.solo !== undefined && !unreadable.has('Total')) {
      const plane = planes.get(tail);
      const counted = soloHours(flight, plane);
      if (Math.abs(counted - flight.solo) > TOLERANCE) {
        note(plane?.category === 'SIM' ? `Solo ${flight.solo} is kept but not counted: a simulator counts no solo time.`
          : `Solo ${flight.solo} is kept but not counted as typed: this flight counts ${counted} hours of solo.`);
      }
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
  // A flight giving instruction has only the solo typed on it, here or later in the app.
  const simulators = new Set([...planes.values()].filter(p => p.category === 'SIM').map(p => p.id));
  const noSolo = flights.filter(f => f.cfi > 0 && !(f.dual > 0) && f.solo === undefined && soloCap(f) > 0
    && !simulators.has(f.aircraftId));
  const noSoloHours = noSolo.reduce((sum, f) => sum + f.total, 0).toFixed(1);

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
      ...blankWarning('input_airports.csv', 'the airport code', blankCodes),
      ...blankWarning('input_planes.csv', 'the tail number', blankTails),
      ...airportWarning(airports),
      ...noSolo.length ? [`${noSolo.length} ${plural(noSolo.length, 'flight has', 'flights have')} instruction given `
        + `(${noSoloHours} hours of total time). ${hasSolo ? `${plural(noSolo.length, 'It has', 'They have')} no Solo value`
          : 'The files have no solo column'}, so no solo time is counted on ${plural(noSolo.length, 'it', 'them')}. `
        + `Where some should be, ${hasSolo ? 'put it in the Solo column of logbook.csv' : 'add a Solo column to logbook.csv'} `
        + 'and convert again, or open the flight and type it under Solo (with a student).'] : [],
    ],
  };
}
