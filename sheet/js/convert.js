// A file of one service turned straight into the upload file of the other. No logbook is read or written: the
// flights are made on an empty book that is thrown away. No DOM or storage.
//
// The other service's writer lays out the file. What it would work out by the app's own rules is put back to what
// the source has, and then every cell of the source is followed to where it went. One that did not arrive as
// written is listed with both values.

import { csvLines, writeCsv } from './csv.js';
import { matchFlights } from './exchange.js';
import { FLIGHT_HEADER } from './foreflight.js';
import { clockParts, ENTRY_HEADER, hoursCell, TYPE_HEADER } from './garmin.js';
import { blank, change, isNumber, plain, sum } from './importer.js';
import { emptyBook, newFlight } from './model.js';

// Columns that mean the same in the same unit, as Garmin's and ForeFlight's. Their cells pass as written.
const PAIRS = [
  ['Date', 'Date'], ['Departure', 'From'], ['Destination', 'To'], ['Route', 'Route'], ['Total Duration', 'TotalTime'],
  ['PIC Duration', 'PIC'], ['SIC Duration', 'SIC'], ['Night Duration', 'Night'], ['Solo Duration', 'Solo'],
  ['Cross Country Duration', 'CrossCountry'], ['Actual Instrument Duration', 'ActualInstrument'],
  ['Simulated Instrument Duration', 'SimulatedInstrument'], ['Dual Received Duration', 'DualReceived'],
  ['Dual Given Duration', 'DualGiven'], ['Simulator Duration', 'SimulatedFlight'], ['Evaluator Duration', 'Examiner'],
  ['Hobbs Out', 'HobbsStart'], ['Hobbs In', 'HobbsEnd'], ['Tach Out', 'TachStart'], ['Tach In', 'TachEnd'],
  ['Holding Patterns', 'Holds'], ['Instructor Name', 'InstructorName'], ['Multi-Pilot', 'MultiPilot'],
];
// Laid out by the writer, and listed where that is not as the source has it.
const WRITTEN = [['Aircraft ID', 'AircraftID'], ['Time Out', 'TimeOut'], ['Time Off', 'TimeOff'], ['Time On', 'TimeOn'],
  ['Time In', 'TimeIn'], ['Remarks', 'PilotComments'], ['Distance', 'Distance']];
const CLOCKS = new Set(['Time Out', 'Time Off', 'Time On', 'Time In', 'TimeOut', 'TimeOff', 'TimeOn', 'TimeIn']);
const APPROACHES = [1, 2, 3, 4, 5, 6].map(n => `Approach${n}`);
const PEOPLE = [1, 2, 3, 4, 5, 6].map(n => `Person${n}`);

// Columns of names and notes. So is every column that neither service is known to have.
const PERSONAL = {
  garmin: new Set(['PIC Name', 'Student Name', 'Instructor Name', 'Instructor Certificate ID',
    'Instructor Certificate Expiration', 'Aircraft Operator', 'Squawks', 'Remarks']),
  foreflight: new Set(['InstructorName', 'InstructorComments', 'PilotComments', ...PEOPLE]),
};
const HEADERS = { garmin: new Set(ENTRY_HEADER), foreflight: new Set(FLIGHT_HEADER) };
// Text with no column, which the writer puts in the remarks.
const REMARKABLE = {
  garmin: new Set(['Aircraft Operator', 'PIC Name', 'Student Name', 'ETD', 'Instructor Certificate ID',
    'Instructor Certificate Expiration', 'Squawks']),
  foreflight: new Set(['InstructorComments', 'OnDuty', 'OffDuty']),
};

// Whether ForeFlight's approach cells, "count;type;runway;airport;…", hold all that Garmin's cell said.
function sameApproaches({ approaches = 0, approachList: list }, cells) {
  const held = cells.map(cell => cell.split(';'));
  if (!list) return held.reduce((all, [count]) => all + Number(count), 0) === approaches;
  return held.length === list.length && list.every(({ airport, type, runway, count }, i) => (
    held[i].slice(0, 4).join(';') === [count, type, runway, airport].join(';')));
}

const WITHOUT_NAMES = 'Names and notes are left out.';
const ADDED = 'The source has nothing here. It is added by the conversion.';

const same = (a, b) => isNumber(a) && isNumber(b) && Number(a) === Number(b);
const cellsSum = values => {
  const held = values.filter(value => !blank(value));
  if (held.length < 2) return held[0] ?? '';
  return hoursCell(held.map(Number).reduce(sum));
};

// Whether two cells say the same, written another way.
function sameWritten(column, from, to, date) {
  if (CLOCKS.has(column)) {
    const clock = value => /^(?:(\d{4}-\d{2}-\d{2})[T ])?0?(\d{1,2}):?(\d\d)(?::00)?Z?$/.exec(value.trim());
    const [a, b] = [clock(from), clock(to)];
    // A date taken off says the same. One filled in is taken from the flight, and may not be right.
    return !!a && !!b && +a[2] === +b[2] && a[3] === b[3] && (a[1] ? (b[1] ?? date) === a[1] : !b[1]);
  }
  return from.trim().toUpperCase() === to.trim().toUpperCase();
}

// The throwaway book: an aircraft for each tail number, with what the source says of it.
function bookOf(entries, from, aircraft, types) {
  const book = emptyBook();
  const byName = new Map((types ?? []).map(type => [type.name, type]));
  const held = new Map();
  const add = (tail, fields) => {
    const key = tail.trim().toUpperCase();
    // A row without a type does not say that the aircraft has none.
    if (!held.has(key) || (!held.get(key).model && fields.model)) {
      held.set(key, { id: `ac:${key}`, updated: book.pilot.updated, tail: tail.trim(), model: '', ...fields });
    }
  };
  // ForeFlight's aircraft table says what each is; the first row of a tail number is taken.
  if (from.id === 'foreflight') {
    for (const one of aircraft) if (!held.has(one.tail.trim().toUpperCase())) add(one.tail, one.fields);
  }
  // Those of the file first: how it writes a tail number goes before how the pilot typed it.
  for (const entry of [...entries].sort((a, b) => !!a.givenTail - !!b.givenTail)) {
    const model = (entry.row['Aircraft Type'] ?? '').trim();
    add(entry.tail, from.id === 'garmin' ? { ...byName.get(model)?.fields, model } : {});
  }
  book.aircraft = [...held.values()];
  const idOf = tail => `ac:${tail.trim().toUpperCase()}`;
  // The id is the entry's key, so that what was accepted stays accepted when the files are made again.
  book.flights = entries.map(entry => newFlight({
    ...structuredClone(entry.fields), id: entry.key, source: from.id, date: entry.date, aircraftId: idOf(entry.tail),
    from: entry.from, to: entry.to, total: entry.total,
  }));
  return book;
}

// The header and the rows of a table in a file that a writer made, as objects.
function tableAt(csv, title) {
  const lines = csvLines(csv).map(({ row }) => row);
  const start = title ? lines.findIndex(row => row.length === 1 && row[0] === title) + 1 : 0;
  const header = lines[start];
  const rows = [];
  for (const line of lines.slice(start + 1)) {
    if (line.length === 1) break;
    rows.push(Object.fromEntries(header.map((name, i) => [name, line[i] ?? ''])));
  }
  return { header, rows };
}
const tableText = (header, rows) => writeCsv([header, ...rows.map(row => header.map(name => row[name] ?? ''))]);

// Puts the source's own cells into the row that the writer made, over anything it worked out.
function passThrough(out, source, to, names) {
  const toForeflight = to.id === 'foreflight';
  const cell = column => source[column] ?? '';
  const pairs = PAIRS.map(pair => (toForeflight ? pair : [pair[1], pair[0]]));
  for (const [theirs, own] of pairs) {
    if (!names && PERSONAL[to.id].has(own)) continue;
    // A figure for multi-pilot time is no answer: the writer's is.
    if (own === 'Multi-Pilot' && !['', 'true', 'false'].includes(cell(theirs).toLowerCase())) continue;
    out[own] = cell(theirs);
  }
  for (const [theirs, own] of WRITTEN.map(pair => (toForeflight ? pair : [pair[1], pair[0]]))) {
    // The writer's tail number stays: it may be one that the pilot gave.
    if (!['Remarks', 'PilotComments', 'AircraftID', 'Aircraft ID'].includes(own) && blank(cell(theirs))) out[own] = '';
  }
  if (toForeflight) {
    const [day, night] = [cell('Day Landings'), cell('Night Landings')];
    out['Landing Full-Stop Day'] = out.DayLandingsFullStop = day;
    out['Landing Touch-and-Go Day'] = '';
    out['Landing Full-Stop Night'] = out.NightLandingsFullStop = night;
    out['Takeoff Day'] = out.DayTakeoffs = cell('Day Takeoffs');
    out['Takeoff Night'] = out.NightTakeoffs = cell('Night Takeoffs');
    out.AllLandings = blank(day) && blank(night) ? '' : plain(Number(day) + Number(night));
    const ground = out.GroundTrainingGiven ? 'GroundTrainingGiven' : 'GroundTraining';
    out.GroundTraining = out.GroundTrainingGiven = '';
    out[ground] = cell('Ground Instruction Duration');
  } else {
    const specific = (column, twin) => (blank(cell(column)) ? cell(twin) : cell(column));
    out['Day Takeoffs'] = specific('Takeoff Day', 'DayTakeoffs');
    out['Night Takeoffs'] = specific('Takeoff Night', 'NightTakeoffs');
    out['Day Landings'] = cellsSum([specific('Landing Full-Stop Day', 'DayLandingsFullStop'), cell('Landing Touch-and-Go Day')])
      .replace(/\.00$/, '');
    out['Night Landings'] = specific('Landing Full-Stop Night', 'NightLandingsFullStop');
    out['Ground Instruction Duration'] = cellsSum([cell('GroundTraining'), cell('GroundTrainingGiven')]);
    // Garmin's own columns that ForeFlight has nothing for, which the writer would fill in.
    for (const column of ['Flight Duration', 'Average Speed', 'Aircraft Operator']) out[column] = '';
  }
}

// Every cell of the source that is not in the row as it was written, and every cell of the row that has no source.
function follow(entry, out, { from, to, names, model }) {
  const toForeflight = to.id === 'foreflight';
  const { row: source, key } = entry;
  const changes = [];
  const used = new Set(); // the columns of the row that something of the source went into
  const whose = [from.name, `${to.name} file`];
  const note = (column, was, is, why, { format = false } = {}) => changes.push(
    { entryKey: key, ...change(key, column, was, is, why), whose, ...(format && { format }) });
  const column = theirs => {
    const found = [...PAIRS, ...WRITTEN].find(pair => pair[toForeflight ? 0 : 1] === theirs);
    return found?.[toForeflight ? 1 : 0];
  };
  const value = name => out[name] ?? '';
  const remarks = toForeflight ? 'PilotComments' : 'Remarks';
  const inRemarks = text => value(remarks).includes(text.trim());
  const noColumn = `${to.name} has no column for this, so it is not sent.`;
  const remarked = `${to.name} has no column for this, so it goes in the remarks.`;
  // `text` is what of the source is there. The remarks as a whole are a difference of their own.
  const intoRemarks = text => {
    used.add(remarks);
    return `Remarks: ${text}`;
  };

  // The column of the source that a column of the row was made from, where it is not a plain pair.
  const arrive = (theirs, own, why, { format = false, always = false } = {}) => {
    used.add(own);
    const was = source[theirs];
    if (was === value(own) && !always) return;
    note(theirs, was, value(own), value(own) === '' ? noColumn : why,
      { format: format || (value(own) !== '' && was !== value(own) && sameWritten(theirs, was, value(own), entry.date)) });
  };

  // The source has no tail number here, so it is the pilot's, and never used without saying.
  if (entry.givenTail) {
    used.add('AircraftID');
    note('Aircraft ID', '', value('AircraftID'), 'You gave this tail number. The file has none for this entry.');
  }

  for (const [theirs, was] of Object.entries(source)) {
    if (blank(was)) continue;
    const personal = PERSONAL[from.id].has(theirs) || !HEADERS[from.id].has(theirs);
    const own = column(theirs);
    if (!names && personal) {
      note(theirs, was, '', WITHOUT_NAMES);
    } else if (own && CLOCKS.has(theirs) && !clockParts(was)) {
      used.add(own);
      note(theirs, was, value(own), 'This is not a time of day that can be read. It is sent as written.');
    } else if (own) {
      const why = theirs === 'Distance' ? 'The same distance in the other unit: Garmin writes metres, ForeFlight nautical miles.'
        : CLOCKS.has(theirs) ? 'The time as it is written for the other. Check the date and time.'
          : theirs === remarks || own === remarks ? 'What else has no column is added to the remarks.'
            : `${to.name} takes this written another way.`;
      arrive(theirs, own, why);
    } else if (toForeflight && theirs === 'Aircraft Type') {
      if (was.trim() !== model) note(theirs, was, model, 'The file has one type for each tail number, and another row of this one differs.');
    } else if (toForeflight && (theirs === 'Day Takeoffs' || theirs === 'Night Takeoffs')) {
      const name = theirs === 'Day Takeoffs' ? 'Takeoff Day' : 'Takeoff Night';
      arrive(theirs, name, noColumn);
    } else if (toForeflight && theirs === 'Day Landings') {
      arrive(theirs, 'Landing Full-Stop Day', 'ForeFlight counts full stops and touch-and-goes apart, and Garmin does not say '
        + 'which these were, so they are sent as full stops.', { always: Number(was) !== 0 });
    } else if (toForeflight && theirs === 'Night Landings') {
      arrive(theirs, 'Landing Full-Stop Night', noColumn);
    } else if (toForeflight && theirs === 'Ground Instruction Duration') {
      const side = value('GroundTrainingGiven') ? 'GroundTrainingGiven' : 'GroundTraining';
      arrive(theirs, side, `Garmin does not say whether it was given or received. It is sent as ${side}.`, { always: true });
    } else if (toForeflight && theirs === 'Approaches') {
      const sent = APPROACHES.map(value).filter(Boolean);
      for (const name of APPROACHES) used.add(name);
      // What the writer put in the remarks for them, which without names is a number alone.
      const parts = value(remarks).split(' | ').filter(part => /^Approaches( not listed)?: /.test(part));
      const where = [...sent, ...parts.map(intoRemarks)].join(' and ');
      // With nothing written, not even a "0" arrives.
      const whole = !parts.length && sent.length > 0 && sameApproaches(entry.fields, sent);
      note(theirs, was, where, whole ? 'The same approaches, in ForeFlight’s columns.'
        : 'ForeFlight’s approach columns do not hold all of this.', { format: whole });
    } else if (!toForeflight && APPROACHES.includes(theirs)) {
      used.add('Approaches');
      const [count, type, , , suffix, circle] = was.split(';');
      // Garmin has no suffix or circling, and a list only where it adds up.
      const listedThere = !!type && value('Approaches').includes(`'${type}'`) && !suffix?.trim() && !circle?.trim();
      if (inRemarks(was)) note(theirs, was, intoRemarks(was), remarked);
      else if (listedThere) note(theirs, was, value('Approaches'), 'The same approach, in Garmin’s form.', { format: true });
      else {
        const counted = /Approaches: \d+/.exec(value(remarks))?.[0];
        const where = [value('Approaches'), counted && intoRemarks(counted)].filter(Boolean).join(' and ');
        note(theirs, was, where, Number(count) === 0 ? 'This holds no approach.'
          : 'Garmin cannot hold all of this approach: it has no suffix or circling, and no list unless it adds up.');
      }
    } else if (!toForeflight && PEOPLE.includes(theirs)) {
      const [name, role] = was.split(';');
      const person = [name, role && `(${role})`].filter(Boolean).join(' ');
      const said = inRemarks(was) ? was : person && inRemarks(person) ? person
        : !blank(name) && inRemarks(name) ? name : '';
      note(theirs, was, said && intoRemarks(said),
        'Garmin has no column for people aboard. Their names and roles go in the remarks, and not email or phone.');
    } else if (!toForeflight && ['Takeoff Day', 'Takeoff Night', 'DayTakeoffs', 'NightTakeoffs'].includes(theirs)) {
      const target = theirs.includes('Night') ? 'Night Takeoffs' : 'Day Takeoffs';
      used.add(target);
      if (was !== value(target) && !same(was, value(target))) note(theirs, was, value(target), 'The two columns for this differ.');
    } else if (!toForeflight && ['Landing Full-Stop Night', 'NightLandingsFullStop'].includes(theirs)) {
      used.add('Night Landings');
      if (was !== value('Night Landings') && !same(was, value('Night Landings'))) {
        note(theirs, was, value('Night Landings'), 'The two columns for this differ.');
      }
    } else if (!toForeflight && ['Landing Full-Stop Day', 'DayLandingsFullStop', 'Landing Touch-and-Go Day'].includes(theirs)) {
      used.add('Day Landings');
      const first = theirs === 'DayLandingsFullStop' ? source['Landing Full-Stop Day'] ?? '' : '';
      if (!blank(first)) {
        if (was !== first && !same(was, first)) note(theirs, was, value('Day Landings'), 'The two columns for this differ.');
      // Full stops of none say nothing that the number of landings does not.
      } else if (Number(was) !== 0) {
        note(theirs, was, value('Day Landings'), 'Garmin has one number for day landings, and does not say which were full stops.');
      }
    } else if (!toForeflight && theirs === 'AllLandings') {
      if (!same(was, plain(Number(value('Day Landings')) + Number(value('Night Landings'))))) {
        note(theirs, was, '', 'Garmin has no column for this, and the day and night landings do not add up to it.');
      }
    } else if (!toForeflight && (theirs === 'GroundTraining' || theirs === 'GroundTrainingGiven')) {
      const given = theirs === 'GroundTrainingGiven';
      const both = !blank(source.GroundTraining ?? '') && !blank(source.GroundTrainingGiven ?? '');
      arrive(theirs, 'Ground Instruction Duration', 'Garmin has one column for ground instruction and does not say which way it went.',
        { always: both || given !== (Number(source.DualGiven ?? 0) > 0) });
    } else if ((REMARKABLE[from.id].has(theirs) || !HEADERS[from.id].has(theirs)) && inRemarks(was)) {
      note(theirs, was, intoRemarks(was), remarked);
    } else {
      note(theirs, was, '', noColumn);
    }
  }
  if (!toForeflight && !['', 'true', 'false'].includes((source.MultiPilot ?? '').toLowerCase())) used.add('Multi-Pilot');

  // Twins of a column and the sum of the landings are as the file is laid out.
  const layout = toForeflight ? ['DayTakeoffs', 'NightTakeoffs', 'DayLandingsFullStop', 'NightLandingsFullStop', 'AllLandings']
    : ['Aircraft Type'];
  for (const [name, is] of Object.entries(out)) {
    if (!blank(is) && !used.has(name) && !layout.includes(name)) note(name, '', is, ADDED);
  }
  if (!toForeflight && !blank(value('Aircraft Type')) && value('Aircraft Type') !== model) {
    note('Aircraft Type', '', value('Aircraft Type'), ADDED);
  }
  return changes;
}

// An aircraft's cells, followed as a flight's are. `map` has, by column of the source, the column of the other
// that it goes into, `fits(was, is)` where the two say the same in other words, and the text to show where one
// column does not say it all. `out` is the row made for the aircraft, or null where none is.
function followAircraft({ owner, source, out, map, whose, gone }) {
  const changes = [];
  const note = (column, from, to, why, format) => changes.push(
    { aircraft: owner, ...change(['aircraft', owner], column, from, to, why), whose, ...(format && { format }) });
  const used = new Set();
  for (const [column, was] of Object.entries(source)) {
    if (blank(was)) continue;
    const found = out && map[column];
    if (!found) {
      note(column, was, '', out ? `The ${whose[1]} has no place for this.` : gone);
      continue;
    }
    const [own, fits, shown] = found;
    used.add(own);
    const is = out[own] ?? '';
    if (is === was) continue;
    const format = !!is && (fits ? fits(was, is) : was.trim().toUpperCase() === is.toUpperCase());
    note(column, was, is && shown ? shown(out) : is,
      !is ? `The ${whose[1]} cannot hold this.` : format ? 'The same, as the other writes it.' : 'It is not the same there.', format);
  }
  for (const [column, is] of Object.entries(out ?? {})) {
    if (!blank(is) && !used.has(column)) note(column, '', is, ADDED);
  }
  return changes;
}

const lower = value => value.trim().toLowerCase().replace(/[\s-]+/g, '_');
const named = (...columns) => out => columns.filter(column => out[column]).map(column => `${column} ${out[column]}`).join(', ');
const SIMULATORS = new Set(['ffs', 'ftd', 'atd', 'batd', 'aatd']);
const FAA_CLASSES = { SEL: 'ASEL', MEL: 'AMEL', SES: 'ASES', MES: 'AMES', ROTO: 'Helicopter' };
const yes = () => true; // the writer made it from this very cell, in the other's words

// The aircraft table for ForeFlight. Only what a types file says of an aircraft is in it, and the Garmin type
// name as its model.
function foreflightPlanes(made, entries, book, types, whose) {
  const byName = new Map((types ?? []).map(type => [type.name, type]));
  const changes = [];
  const rows = made.map(row => {
    const aircraft = book.aircraft.find(a => a.tail.toUpperCase() === row.AircraftID.toUpperCase());
    const type = byName.get(aircraft.model);
    const out = { AircraftID: row.AircraftID, Model: aircraft.model };
    if (!type) return out;
    const full = { ...row, Model: aircraft.model };
    for (const other of types.filter(one => one.name === type.name && one !== type)) {
      for (const column of TYPE_HEADER) {
        const [was, is] = [other.row[column] ?? '', type.row[column] ?? ''];
        if (column === 'Name' || was === is) continue;
        changes.push({ aircraft: row.AircraftID, ...change(['aircraft', row.AircraftID, 'twice'], column, was, is,
          'The types file has this name twice, and the other is used.'), whose });
      }
    }
    // What nothing in the types file says stays blank.
    if (!['true', 'false'].includes((type.row.Simulator ?? '').toLowerCase())) full['equipType (FAA)'] = '';
    const mapped = followAircraft({
      owner: row.AircraftID, source: type.row, out: full, whose,
      map: {
        Name: ['Model'], Manufacturer: ['Make'], 'Engine Type': ['EngineType'], Simulator: ['equipType (FAA)', yes],
        'FAA Simulator Type': ['equipType (FAA)'], 'FAA Category': ['aircraftClass (FAA)', yes],
        'FAA Class': ['aircraftClass (FAA)', yes], 'Tail Wheel': ['GearType', yes], 'Retractable Landing Gear': ['GearType', yes],
        'FAA Complex': ['complexAircraft (FAA)'], 'FAA High Performance': ['highPerformance (FAA)'],
        Pressurized: ['pressurized (FAA)'],
      },
    });
    changes.push(...mapped.filter(c => !(c.column === 'AircraftID' && c.from === '')));
    return full;
  });
  return { rows, changes };
}

// The types file for Garmin, with nothing in it that the ForeFlight file does not say, and the ForeFlight
// aircraft followed into it.
function garminTypes(rows, aircraft, flown, whose, have) {
  const tail = one => one.tail.toUpperCase();
  const first = new Map();
  for (const one of aircraft) if (!first.has(tail(one))) first.set(tail(one), one);
  const changes = [];
  const byName = new Map(rows.map(row => [row.Name, row]));
  const said = new Map(); // type name to the columns that an aircraft of the source says something in
  for (const one of aircraft) {
    const name = (one.fields.model ?? '').trim();
    if (!byName.has(name) || !flown.has(one.tail.toUpperCase())) continue;
    if (!said.has(name)) said.set(name, new Set(['Name']));
    // By what was read, so that a word that is not known does not become a FALSE.
    const { make, category, faaSimType, engineType, tw, rg, complex, hp, pressurized } = one.fields;
    const read = {
      Manufacturer: make, Simulator: category === 'SIM' || lower(one.row['equipType (FAA)'] ?? '') === 'aircraft' || undefined,
      'FAA Simulator Type': faaSimType, 'FAA Category': category, 'FAA Class': category, 'Engine Type': engineType,
      'Tail Wheel': tw, 'Retractable Landing Gear': rg, 'FAA Complex': complex, 'FAA High Performance': hp,
      Pressurized: pressurized,
    };
    for (const [column, held] of Object.entries(read)) if (held !== undefined) said.get(name).add(column);
  }
  for (const [name, row] of byName) {
    for (const column of TYPE_HEADER) if (!said.get(name)?.has(column) && column !== 'Name') row[column] = '';
  }
  for (const one of aircraft) {
    const name = (one.fields.model ?? '').trim();
    const row = flown.has(one.tail.toUpperCase()) ? byName.get(name) : undefined;
    const source = { ...one.row };
    delete source.AircraftID;
    // One type may stand for several aircraft, so each is held against what was read of it.
    const { category, rg, tw } = one.fields;
    const is = (column, answer) => row[column] === (typeof answer === 'boolean' ? String(answer).toUpperCase() : '');
    const found = followAircraft({
      owner: one.tail, source, out: row ?? null, whose,
      gone: !flown.has(tail(one)) ? 'No flight that is converted is in this aircraft, so it is not sent.'
        : first.get(tail(one)) !== one ? 'The file has this tail number more than once, and the other row is used.'
        : !name ? 'It has no model, which Garmin names a type by, so it is not sent.'
          : have.includes(name) ? 'Its type is in an aircraft types file already downloaded from this page, so these details '
            + 'are not put in another.'
            : 'Garmin already has a type of this name, so these details are not sent.',
      map: {
        Model: ['Name'], Make: ['Manufacturer'], EngineType: ['Engine Type'],
        // A word that is not known leaves a simulator unmarked, which is not the same.
        'equipType (FAA)': ['Simulator', (was, sim) => (sim === 'TRUE' ? SIMULATORS.has(lower(was))
          && lower(row['FAA Simulator Type']) === lower(was) : lower(was) === 'aircraft'), named('Simulator', 'FAA Simulator Type')],
        'aircraftClass (FAA)': ['FAA Class', (was, held) => held === FAA_CLASSES[category], named('FAA Category', 'FAA Class')],
        GearType: ['Retractable Landing Gear', () => is('Retractable Landing Gear', rg) && is('Tail Wheel', tw),
          named('Retractable Landing Gear', 'Tail Wheel')],
        'complexAircraft (FAA)': ['FAA Complex'],
        'highPerformance (FAA)': ['FAA High Performance'], 'pressurized (FAA)': ['Pressurized'],
      },
    });
    // A type's name, category, tail wheel and simulator type are the other halves of cells that are followed.
    changes.push(...found.filter(c => !(c.from === '' && ['Name', 'FAA Category', 'Tail Wheel', 'FAA Simulator Type']
      .includes(c.column))));
  }
  return changes;
}

const entryText = ({ date, from, to, total, tail }) => `${date}, ${from || '?'}–${to || '?'}, ${plain(total)} h, ${tail || 'no aircraft'}`;

// Where the receiving service's own file may already hold a flight, by the flight's id.
function duplicates(book, theirs, entries, to, whose) {
  const found = new Map();
  if (!theirs) return found;
  const matched = matchFlights(book, theirs);
  for (const entry of entries) {
    const { level, entries: partners } = matched.get(entry.key);
    if (level === 'none') continue;
    const column = level === 'different' ? `Probably a different flight in ${to.name}` : `Possibly already in ${to.name}`;
    found.set(entry.key, [{
      entryKey: entry.key, ...change([entry.key, 'duplicate'], column, entryText(entry), partners.map(entryText).join('; '),
        `${to.name}’s current file has this. If it is the same flight, do not send it, or ${to.name} may have it twice.`),
      whose: [whose[0], `${to.name} has`], check: true, ...(level === 'different' && { different: true }),
    }]);
  }
  return found;
}

// Rows of the source that are the same in every cell, by their keys. Each is sent, once it is accepted.
function identical(entries, whose) {
  const groups = new Map();
  for (const entry of entries) {
    const cells = JSON.stringify(Object.entries(entry.row).sort(([a], [b]) => (a < b ? -1 : 1)));
    groups.set(cells, [...groups.get(cells) ?? [], entry]);
  }
  return new Map([...groups.values()].filter(group => group.length > 1).flatMap(group => group.map((entry, i) => [entry.key, [{
    entryKey: entry.key, ...change([entry.key, 'same'], 'Same as another row', entryText(entry),
      `row ${i + 1} of ${group.length} that are the same`, 'The file has this row more than once, the same in every cell. '
      + 'Each is sent. If the file only repeats a flight, do not tick this one.'),
    whose: [whose[0], 'this is'], check: true,
  }]])));
}

// The changes with what Garmin's writer says of the times: why one was written otherwise, such as past midnight,
// and what looks wrong with them together.
function timeChecks(changes, said, entryKey) {
  const why = c => (CLOCKS.has(c.column) && !/not a time/.test(c.why)
    && said.find(one => CLOCKS.has(one.column) && one.from === c.from && one.to === c.to)?.why) || c.why;
  const wrong = said.filter(c => c.column === 'Order of times' || c.column === 'Takeoff to landing'
    || c.why.startsWith('This time is more than a day'));
  // The one on a date has the date for its first value, and not a time of the source.
  const sides = c => c.why.startsWith('This time is more than a day') && { whose: ['Date of the flight', 'time'] };
  return [...changes.map(c => ({ ...c, why: why(c) })), ...wrong.map(c => ({ entryKey, ...c, ...sides(c) }))];
}

// {files, changes, notSent, rows, aircraft, skipped, problems}. `entries` and `aircraft` are what `from.read` made
// of the file. `types` is a Garmin types file, as readTypes has it: the details of the aircraft where Garmin is the
// source, and what Garmin already has where it receives. `theirs` are the entries of the receiving service's own
// file, to find duplicates. `changes` has all that is altered or left out, each with its `entryKey` or `aircraft`.
// `rows` has for each entry {key, entry, changes, reason, duplicate}; one with a `reason` is not in any file. Changes
// with `check` are of the row as a whole, and are there for one that cannot be sent too.
// `tail` is the pilot's tail number for the entries that have none, and `tails` one for an entry by its key.
// `have` names the aircraft types that are not to be put in a file again.
export function convert(entries, from, to,
  { types = null, names = true, aircraft = [], theirs = null, tail = '', tails = new Map(), have = [] } = {}) {
  const toForeflight = to.id === 'foreflight';
  const whose = [from.name, `${to.name} file`];
  const used = entries.map(entry => {
    const given = !entry.tail && (tails.get(entry.key)?.trim() || tail.trim()).toUpperCase();
    return given ? { ...entry, tail: given, givenTail: true } : entry;
  });
  const book = bookOf(used, from, aircraft, types);
  const doubtful = duplicates(book, theirs, used, to, whose);
  const twins = identical(entries, whose);
  const modelOf = entry => book.aircraft.find(a => a.id === book.flights.find(f => f.id === entry.key).aircraftId).model;
  const made = [];
  const rows = used.map((entry, i) => {
    const duplicate = doubtful.get(entry.key) ?? [];
    const checks = [...duplicate, ...twins.get(entry.key) ?? []];
    const row = { key: entry.key, entry: entries[i], reason: to.refusal(book, entry.key), duplicate: duplicate.length > 0 };
    if (row.reason) return { ...row, changes: checks };
    const written = to.writeEntries(book, [entry.key], { names });
    const [out] = tableAt(written.csv, toForeflight ? 'Flights Table' : '').rows;
    passThrough(out, entry.row, to, names);
    made.push(out);
    const changes = follow(entry, out, { from, to, names, model: modelOf(entry) });
    // Garmin's writer checks the times. ForeFlight's has no such checks.
    const timed = toForeflight ? changes : timeChecks(changes, written.changes, entry.key);
    return { ...row, changes: [...checks, ...timed] };
  });
  const sent = rows.filter(row => !row.reason);
  const ids = sent.map(row => row.key);
  const files = [];
  let planes = [];
  const problems = [];
  if (toForeflight && ids.length) {
    const written = to.writeEntries(book, ids, { names });
    const table = tableAt(written.csv, 'Aircraft Table');
    const found = foreflightPlanes(table.rows, used, book, types, whose);
    planes = found.changes;
    const csv = `ForeFlight Logbook Import\r\n\r\nAircraft Table\r\n${tableText(table.header, found.rows)}\r\nFlights Table\r\n${
      tableText(FLIGHT_HEADER, made)}`;
    files.push({ title: 'logbook', csv });
  } else if (ids.length) {
    const known = [...(types ?? []).map(type => type.name), ...have];
    const written = to.writeTypes(book, ids, known);
    problems.push(...written.problems);
    const typeRows = written.csv === null ? [] : tableAt(written.csv, '').rows;
    const flown = new Set(used.filter(entry => ids.includes(entry.key)).map(entry => entry.tail.trim().toUpperCase()));
    planes = garminTypes(typeRows, aircraft, flown, whose, have);
    if (typeRows.length) {
      files.push({ title: 'aircraft types', csv: tableText(TYPE_HEADER, typeRows), types: written.names });
    }
    files.push({ title: 'log entries', csv: tableText(ENTRY_HEADER, made) });
  }
  const changes = [...sent.flatMap(row => row.changes), ...planes];
  const byAircraft = new Map();
  for (const c of planes) byAircraft.set(c.aircraft, [...byAircraft.get(c.aircraft) ?? [], c]);
  return {
    files, changes, rows, problems, skipped: rows.filter(row => row.reason).map(({ key, reason }) => ({ key, reason })),
    aircraft: [...byAircraft].map(([tail, list]) => ({ tail, changes: list })),
    notSent: [...new Set(changes.filter(c => c.to === '').map(c => c.column))],
  };
}
