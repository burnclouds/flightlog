// Data model: the shape of a logbook and the checks on it. No DOM or storage.

export const LISTS = ['aircraft', 'airports', 'people', 'flights', 'prior', 'deleted'];

const PARTS_OF_TOTAL = [
  ['night', 'Night'],
  ['pic', 'PIC'],
  ['sic', 'SIC'],
  ['safety', 'Safety pilot'],
  ['actInst', 'Actual instrument'],
  ['simInst', 'Simulated instrument'],
  ['dual', 'Instruction received'],
  ['cfi', 'Instruction given'],
];

const HOUR_FIELDS = ['total', ...PARTS_OF_TOTAL.map(([key]) => key)];

// UTC, as written by toISOString, so that times compare reliably.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

// Allows for floating-point error in sums; far below any loggable time.
const TOLERANCE = 1e-9;

// The flight list that shows each role a person can have.
export const ROLES = { studentIds: 'student', instructorIds: 'instructor', safetyPilotIds: 'safetyPilot' };

// A blank pilot profile must never win a merge against a real one.
const NEVER_EDITED = new Date(0).toISOString();

export function emptyBook() {
  return {
    app: 'flightlog',
    schema: 1,
    bookId: crypto.randomUUID(),
    // Changed only by editing the file.
    options: { correctionCheckbox: false },
    pilot: {
      id: 'pilot', updated: NEVER_EDITED, birthDate: '', medicalDate: '', medicalClass: '',
      flightReviewDate: '', ipcDate: '', cfiExpires: '',
      certificates: {}, ratings: {}, endorsements: {},
    },
    aircraft: [],
    airports: [],
    people: [],
    flights: [],
    prior: [],
    deleted: [],
  };
}

export function newFlight(overrides = {}) {
  return {
    id: crypto.randomUUID(), updated: new Date().toISOString(), source: 'app',
    date: '', aircraftId: '', from: '', to: '',
    dayLdg: 0, nightLdg: 0, nightFullStop: null, approaches: 0, holding: null, tracking: null,
    total: 0, night: 0, pic: 0, sic: 0, safety: 0, actInst: 0, simInst: 0, dual: 0, cfi: 0,
    instructorIds: [], studentIds: [], safetyPilotIds: [], passengers: [], notes: '',
    ...overrides,
  };
}

// A correction entry (old or bulk hours) sits in the log like a flight and adds to every total, but is not one.
export const isFlight = flight => flight.correction !== true;

// Whether the flight form shows the Correction checkbox. A file without the option means no.
export const correctionOffered = book => book.options?.correctionCheckbox === true;

// What a new flight starts from. The last flight is the latest by date, then by change time; one
// dated after today is most likely a mistyped year and is passed over.
export function defaultsFor(book, today) {
  let last = null;
  for (const f of book.flights) {
    if (f.date > today || !isFlight(f)) continue;
    if (!last || f.date > last.date || (f.date === last.date && Date.parse(f.updated) >= Date.parse(last.updated))) {
      last = f;
    }
  }
  return { date: today, dayLdg: 1, ...(last && { aircraftId: last.aircraftId, from: last.to }) };
}

export function localToday(d = new Date()) {
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

// Decimal hours, with a point or a comma. Returns null for anything else.
export function parseHours(text) {
  const value = String(text).trim().replace(',', '.');
  return /^(\d+(\.\d*)?|\.\d+)$/.test(value) ? Number(value) : null;
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = value => typeof value === 'string' && value !== '';
const isTime = value => typeof value === 'string' && ISO_TIME.test(value) && !Number.isNaN(Date.parse(value));

function damaged(what) {
  return new Error(`This logbook is damaged: ${what}.`);
}

function checkRecord(record, list) {
  if (!isObject(record) || !isId(record.id) || !isTime(record.updated)) {
    throw damaged(`an entry in "${list}" has no valid ID or change time`);
  }
  if (list === 'airports' && record.aliases !== undefined && !Array.isArray(record.aliases)) {
    throw damaged('airport aliases are not a list');
  }
  if (list === 'people') {
    for (const role of Object.values(ROLES)) {
      if ((record[role] ?? null) !== null && typeof record[role] !== 'boolean') {
        throw damaged(`"${role}" in "people" is not true or false`);
      }
    }
  }
  const pilots = record.safetyPilotIds;
  if (list === 'flights' && pilots !== undefined && !(Array.isArray(pilots) && pilots.every(isId))) {
    throw damaged('the safety pilots of a flight are not a list of IDs');
  }
  if (list === 'flights' || list === 'prior') {
    for (const key of HOUR_FIELDS) {
      const hours = record[key];
      if (hours !== undefined && !(Number.isFinite(hours) && hours >= 0)) {
        throw damaged(`"${key}" in "${list}" is not a number of hours`);
      }
    }
  }
}

export function parseBook(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON, so it cannot be a logbook.');
  }
  if (data?.app !== 'flightlog') {
    throw new Error('This file is not a Flightlog logbook.');
  }
  if (data.schema !== 1) {
    throw new Error('This logbook uses a version this app cannot read.');
  }
  if (!isId(data.bookId)) throw damaged('it has no book ID');
  if (!isObject(data.pilot) || data.pilot.id !== 'pilot' || !isTime(data.pilot.updated)) {
    throw damaged('the pilot profile is missing or invalid');
  }
  for (const list of LISTS) {
    if (!Array.isArray(data[list])) throw damaged(`the "${list}" list is missing`);
    const seen = new Set();
    for (const record of data[list]) {
      checkRecord(record, list);
      if (seen.has(record.id)) throw damaged(`two entries in "${list}" have the same ID, "${record.id}"`);
      seen.add(record.id);
    }
  }
  return data;
}

// Each person's roles, by ID: a stored true, or use on a flight. A stored false (null is the same as
// absent) only hides someone no flight uses in that role. Someone with no flags and on no flight counts
// as a student.
export function effectiveRoles(people, flights) {
  const used = new Map();
  for (const flight of flights) {
    for (const [list, role] of Object.entries(ROLES)) {
      for (const id of flight[list] ?? []) {
        if (!used.has(id)) used.set(id, new Set());
        used.get(id).add(role);
      }
    }
  }
  return new Map(people.map(person => {
    const bare = !used.has(person.id) && Object.values(ROLES).every(role => (person[role] ?? null) === null);
    return [person.id, Object.fromEntries(Object.values(ROLES).map(role => [
      role, person[role] === true || !!used.get(person.id)?.has(role) || (bare && role === 'student'),
    ]))];
  }));
}

// What is wrong with a flight, and by how much, so that an edit can be told from what was there.
export function problemList(flight) {
  const problems = [];
  const add = (message, by = 1) => problems.push({ message, by });
  if (!(flight.total > 0)) add('Total time must be more than zero.');
  for (const [key, label] of PARTS_OF_TOTAL) {
    if (flight[key] > flight.total + TOLERANCE) add(`${label} is more than total time.`, flight[key] - flight.total);
  }
  if (!flight.date) add('Date is missing.');
  if (!flight.aircraftId) add('Aircraft is missing.');
  if (!flight.from) add('Departure airport is missing.');
  if (!flight.to) add('Destination airport is missing.');
  return problems;
}

// Problems that block saving a new flight.
export const flightProblems = flight => problemList(flight).map(p => p.message);

// The other way a US airport's code is written: KMWO for MWO. Letters only, because private FAA
// codes such as KY12 are complete as they are, and Y12 is somewhere else.
export function kForm(code) {
  if (/^K[A-Z]{3}$/.test(code)) return code.slice(1);
  return /^[A-Z]{3}$/.test(code) ? `K${code}` : null;
}

// A code wins over another airport's alias, and both win over the other form of the code.
export function findAirport(airports, code) {
  const find = wanted => airports.find(a => a.code === wanted)
    ?? airports.find(a => a.aliases?.includes(wanted));
  const other = kForm(code);
  return find(code) ?? (other ? find(other) : undefined);
}

// Degrees, minutes and seconds; degrees and minutes; decimal. Tried in that order, anywhere in the
// text, so a whole block copied from AirNav works.
const POSITIONS = [
  /(?<![\d.-])(\d{1,2})-(\d{1,2})-(\d{1,2}(?:\.\d+)?)\s*([NS])[\s,/]*(\d{1,3})-(\d{1,2})-(\d{1,2}(?:\.\d+)?)\s*([EW])/i,
  /(?<![\d.-])(\d{1,2})-(\d{1,2}(?:\.\d+)?)()\s*([NS])[\s,/]*(\d{1,3})-(\d{1,2}(?:\.\d+)?)()\s*([EW])/i,
];
// Two decimals, each perhaps with a hemisphere letter before or after it.
const DECIMAL = /(?:(?<![A-Z])([NSEW])\s*)?(?<![\d.-])(-?\d{1,3}\.\d+)(?![\d.])([\s,/°]*(?:[NSEW](?![A-Z])[\s,/°]*){0,2})(-?\d{1,3}\.\d+)(?![\d.])°?(?:\s*([NSEW])(?![A-Z]))?/i;

const within = (lat, lon) => (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null);

function angle(degrees, minutes, seconds, hemisphere) {
  if (Number(minutes) >= 60 || Number(seconds) >= 60) return NaN;
  const value = Number(degrees) + Number(minutes) / 60 + Number(seconds) / 3600;
  return /[SW]/i.test(hemisphere) ? -value : value;
}

// South and west are negative. A minus sign that disagrees with its letter means neither is trusted.
function signed(text, letter) {
  const value = Number(text);
  if (!letter) return value;
  if (/[SW]/i.test(letter)) return -Math.abs(value);
  return value < 0 ? NaN : value;
}

function decimalPosition(text) {
  const m = DECIMAL.exec(text);
  if (!m) return null;
  const [, before, first, middle, second, after] = m;
  const lettersIn = part => part.toUpperCase().match(/[NSEW]/g) ?? [];
  let lat = lettersIn(before ?? '');
  let lon = [];
  const split = /[,/]/.exec(middle);
  if (split) {
    lat = lat.concat(lettersIn(middle.slice(0, split.index)));
    lon = lettersIn(middle.slice(split.index));
  } else {
    const found = lettersIn(middle);
    // Longitude first is not a position.
    if (found.length === 2 && !/[NS]/.test(found[0])) return null;
    for (const letter of found) (/[NS]/.test(letter) ? lat : lon).push(letter);
  }
  lon = lon.concat(lettersIn(after ?? ''));
  // Without letters, only a comma says these two belong together.
  if (!lat.length && !lon.length && !split) return null;
  if (lat.length > 1 || lon.length > 1 || /[EW]/.test(lat[0] ?? '') || /[NS]/.test(lon[0] ?? '')) return null;
  return within(signed(first, lat[0]), signed(second, lon[0]));
}

export function parseLatLon(text) {
  const value = String(text ?? '');
  for (const pattern of POSITIONS) {
    const m = pattern.exec(value);
    if (m) return within(angle(...m.slice(1, 5)), angle(...m.slice(5, 9)));
  }
  return decimalPosition(value);
}

const US_STATES = new Set(('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV '
  + 'NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY').split(' '));

// Why a position looks mistyped for a US airport, or null. A blank state is taken to be one.
export function oddPosition({ state, lat, lon }) {
  if (state && !US_STATES.has(state)) return null;
  if (lon > 0) return 'The longitude is positive, which is east of Greenwich. US longitudes are negative.';
  if (lat < 0) return 'The latitude is negative, which is south of the equator.';
  return null;
}

// The folder above the app's own. The sheet, Classic and FAA versions are served side by side in it and
// share one stored logbook and one draft; their service workers and caches stay apart. The storage
// names start "flightlog-shared", so that no copy stored before this is taken for the shared one.
export const sharedFolder = (href = globalThis.location?.href) => (href ? new URL('..', href).pathname : '');

// Warnings only: a flight with an unknown airport still saves.
export function airportWarnings(flight, book) {
  const unknown = new Set([flight.from, flight.to].filter(code => code && !findAirport(book.airports, code)));
  return [...unknown].map(code => `Unknown airport: ${code}.`);
}
