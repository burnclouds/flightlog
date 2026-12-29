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

// A typed `solo` over the total only warns, so it is not one of the parts above.
const HOUR_FIELDS = ['total', 'solo', ...PARTS_OF_TOTAL.map(([key]) => key)];

// UTC, as written by toISOString, so that times compare reliably.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

// Allows for floating-point error in sums; far below any loggable time.
const TOLERANCE = 1e-9;

// The flight list that shows each role a person can have.
export const ROLES = { studentIds: 'student', instructorIds: 'instructor', safetyPilotIds: 'safetyPilot' };

// A blank pilot profile must never win a merge against a real one.
const NEVER_EDITED = new Date(0).toISOString();

// The record in `deleted` that holds the pinned calculators. See pinsync.js.
export const PINS_ID = 'pins:calculator';

// Nothing in it and no pilot details. The pins are no entry.
export const isBlank = book => LISTS.every(list => book[list].every(one => one.id === PINS_ID))
  && Date.parse(book.pilot.updated) === 0;

export function emptyBook() {
  return {
    app: 'flightlog',
    schema: 1,
    bookId: crypto.randomUUID(),
    // Changed only by editing the file.
    options: { correctionCheckbox: false },
    pilot: {
      id: 'pilot', updated: NEVER_EDITED, birthDate: '', medicalDate: '', medicalClass: '',
      flightReviewDate: '', ipcDate: '', cfiExpires: '', cfiRenewedDate: '', cfiRenewedHow: '',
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

// Instrument currency's holding and tracking as they count. Holding is only ever the pilot's yes: nothing
// else ticks it. Tracking is done with any approach or hold.
const some = n => Number.isFinite(n) && n > 0;
export const holdingDone = ({ holding }) => holding === true;
export const trackingDone = flight => some(flight.approaches) || some(flight.holds) || holdingDone(flight);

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

// A code wins over another airport's alias, and both win over the other form of the code, which only a US
// airport has: KMAN is not Manchester, though MAN is.
export function findAirport(airports, code) {
  const find = wanted => airports.find(a => a.code === wanted)
    ?? airports.find(a => a.aliases?.includes(wanted));
  const other = kForm(code);
  const found = find(code) ?? (other ? find(other) : undefined);
  return found && (found.code === code || found.aliases?.includes(code) || isUS(found)) ? found : undefined;
}

// A code without its K, to compare codes by; as it is if the short form is an airport's abroad, or may be and
// another airport has the code with its K.
export function withoutK(airports, code) {
  const short = code?.length === 4 ? kForm(code) : null;
  if (!short) return code;
  const holder = findAirport(airports, short);
  const country = holder ? countryOf(holder) : 'US';
  return country === 'US' || (country === 'unsure' && !airports.some(a => a !== holder && a.code === code)) ? short : code;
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

// North, south, east and west as a letter or a word, in the languages likely to be pasted.
const HEMISPHERE = '(?:[NSEWO]|north\\w*|south\\w*|east\\w*|west\\w*|nord|norte|noord|s[uü]d|sur|sul|zuid|este?|leste|ost|oost|'
  + 'o[ue]+st|oeste)(?!\\p{L})';
const LEFT_BEFORE = [
  /-\s*$/, // a minus sign standing apart
  /\d\s*(?:d|deg|degrees?)?[\s.,:°º˚'′’"″”]*(?<!\d\.\s)$/i, // degrees, or a part of the number
  /lon\p{L}*[\s,/&-]*(?:and\s*)?lat\p{L}*[\s:=(]*$/iu, // longitude first
  new RegExp(`(?<!\\p{L})${HEMISPHERE}[\\s:=(]*$`, 'iu'),
  /(?:minus|negative|moins|menos)\s*$/i,
];
// The same at the end of the line before, and alone on the line after.
const LINE_BEFORE = new RegExp(`(?:(?<![\\p{L}\\d])${HEMISPHERE}|minus|negative|moins|menos)[\\s:=(]*$`, 'iu');
const LINE_AFTER = new RegExp(`^[\\s°,;/(]*${HEMISPHERE}\\s*(?:$|[,;/)&])`, 'iu');
const LEFT_AFTER = new RegExp(`^[\\s°,;/([-]*${HEMISPHERE}`, 'iu');
const MORE_AFTER = /^(?:[\s°]*\p{L}|[\s°,;/'"′″-]*\d)/u;

// Whether something beside two decimals may belong to them and was not understood.
function touched(text, m) {
  // Near by is enough, and a long text stays quick.
  const front = text.slice(Math.max(0, m.index - 200), m.index);
  const end = m.index + m[0].length;
  const back = text.slice(end, end + 200);
  const before = /[^\n]*$/.exec(front)[0];
  const after = /^[^\n]*/.exec(back)[0];
  const [, lineBefore = ''] = /([^\n]*)\n\s*$/.exec(front.replace(/\n[^\S\n]*\n\s*$/, '')) ?? [];
  const [, lineAfter = ''] = /^[^\S\n]*°?[^\S\n]*\n([^\n]*)/.exec(back) ?? [];
  if (LINE_BEFORE.test(lineBefore) || LINE_AFTER.test(lineAfter)) return true;
  return LEFT_BEFORE.some(left => left.test(before)) || LEFT_AFTER.test(after) || (!m[5] && MORE_AFTER.test(after));
}

// 51.28N 000.27W is more likely degrees and minutes with a point between.
const maybeMinutes = (lat, lon) => /^-?0\d\d\./.test(lon)
  && [2, 4].some(n => [lat, lon].every(text => text.split('.')[1].length === n));

function decimalPosition(text) {
  const m = DECIMAL.exec(text);
  if (!m || touched(text, m) || maybeMinutes(m[2], m[4])) return null;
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

// The styles used abroad: 51°28′39″N 000°27′41″W, 51°28.65′N 000°27.68′W, the same with the letters in front, and
// 512839N 0002741W or 5128N 00027W as in an ICAO AIP. Each needs its marks and both letters, latitude first.
const DEG = '\\s*[°º˚]\\s*';
const MIN = '\\s*[\'′’]';
const SEC = '\\s*(?:["″”]|\'\'|′′|’’)';
const SIGNED = degrees => `(\\d{1,${degrees}})${DEG}(?:(\\d{1,2})${MIN}\\s*(\\d{1,2}(?:\\.\\d+)?)${SEC}|(\\d{1,2}(?:\\.\\d+)?)${MIN})`;
const PLAIN = degrees => `(\\d{${degrees}})(?:(\\d\\d)(\\d\\d(?:\\.\\d+)?)|(\\d\\d))`;
const BETWEEN = '[\\s,;/]*';
// Not after a sign, another figure on the line, or a hemisphere letter standing alone.
const START = '(?<![\\d.\\-−–]|\\d[ \\t,]*|(?<![A-Z\\d\'"′’″”])[NSEW]\\s*)';
const AFTER = ['lat', 'latM', 'latS', 'latMin', 'ns', 'lon', 'lonM', 'lonS', 'lonMin', 'ew'];
const BEFORE = ['ns', 'lat', 'latM', 'latS', 'latMin', 'ew', 'lon', 'lonM', 'lonS', 'lonMin'];
const ABROAD = [
  [`${START}${SIGNED(2)}\\s*([NS])${BETWEEN}${SIGNED(3)}\\s*([EW])(?![A-Z0-9])`, AFTER],
  [`(?<![A-Z0-9])([NS])\\s*${SIGNED(2)}${BETWEEN}([EW])\\s*${SIGNED(3)}(?!\\d|\\s*[NSEW](?![A-Z]))`, BEFORE],
  [`(?<![A-Z])${START}${PLAIN(2)}([NS])${BETWEEN}${PLAIN(3)}([EW])(?![A-Z0-9])`, AFTER],
].map(([pattern, names]) => [new RegExp(pattern, 'gi'), names]);
const DEGREES_AND_MINUTES = /(?<![\d.])\d{1,3}\s*[°º˚]\s*\d/;
const HALF = /(?<![A-Z0-9])\d{4,7}(\.\d+)?[NSEW](?![A-Z])/i;

// Undefined if the text has nothing in these styles. Null if it has and they do not give one position: a half
// left over, parts that do not go together, or two places.
function abroadPosition(text) {
  const found = [];
  let rest = text;
  for (const [pattern, names] of ABROAD) {
    rest = rest.replace(pattern, (...m) => {
      const p = Object.fromEntries(names.map((name, i) => [name, m[i + 1]]));
      // Both with seconds or both without, or some of one was lost.
      const alike = (p.latS === undefined) === (p.lonS === undefined);
      found.push(alike ? within(angle(p.lat, p.latM ?? p.latMin, p.latS ?? 0, p.ns),
        angle(p.lon, p.lonM ?? p.lonMin, p.lonS ?? 0, p.ew)) : null);
      return '|';
    });
  }
  if (!found.length) return DEGREES_AND_MINUTES.test(text) ? null : undefined;
  if (DEGREES_AND_MINUTES.test(rest) || HALF.test(rest) || found.includes(null)) return null;
  // One place written twice may be rounded differently.
  const [first] = found;
  return found.every(p => Math.abs(p.lat - first.lat) < 0.02 && Math.abs(p.lon - first.lon) < 0.02) ? first : null;
}

export function parseLatLon(text) {
  // The other dashes stand for a minus sign before a number, or a hyphen.
  const value = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[‐‑‒–—−﹣-]/g, '-');
  for (const pattern of POSITIONS) {
    const m = pattern.exec(value);
    if (m) return within(angle(...m.slice(1, 5)), angle(...m.slice(5, 9)));
  }
  const abroad = abroadPosition(value);
  return abroad === undefined ? decimalPosition(value) : abroad;
}

const US_STATES = new Set(('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV '
  + 'NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY').split(' '));

// The Virgin Islands, and Nebraska as it was written until 1969.
const ALSO_US = new Set(['VI', 'NB']);

// Four letters are an ICAO code, and say which country. These are the US ones west of Greenwich: the 48 states,
// Alaska, Hawaii, Puerto Rico and the US Virgin Islands. Guam (PG) and the other Pacific islands may lie east.
const ICAO = /^[A-Z]{4}$/;
const ICAO_US_WEST = /^(K[A-Z]|P[AFHOP]|T[IJ])[A-Z]{2}$/;
// Codes with digits as the FAA gives them: I69, 2Z9, 99Z, 9ZZ, ZZ9, 99ZZ, 9ZZ9, ZZ99.
const FAA_DIGITS = /^([A-Z]\d\d|\d[A-Z]\d|\d\d[A-Z]|\d[A-Z]{2}|[A-Z]{2}\d|\d\d[A-Z]{2}|\d[A-Z]{2}\d|[A-Z]{2}\d\d)$/;

// Whether the code, or else another of the airport's codes, is of a US airport west of Greenwich (true) or of
// one elsewhere (false). Null if they do not say, as three letters do not.
export function codeInUS({ code, aliases }) {
  const says = one => (ICAO_US_WEST.test(one) || FAA_DIGITS.test(one) ? true : ICAO.test(one) ? false : null);
  const others = (Array.isArray(aliases) ? aliases : []).map(says);
  return says(code) ?? (others.includes(true) ? true : others.includes(false) ? false : null);
}

// The 48 states, Hawaii, Alaska, and Puerto Rico with the Virgin Islands, as [south, north, west, east].
const US_AREAS = [[24, 50, -125, -66], [18, 23, -161, -154], [51, 72, -180, -129], [17, 19, -68, -64]];
const inUS = (lat, lon) => US_AREAS.some(([south, north, west, east]) => (
  lat >= south && lat <= north && lon >= west && lon <= east));
// The last of the Aleutians are beyond 180 degrees.
const isAleutian = (lat, lon) => lat >= 51 && lat <= 54 && lon >= 172;

// States and territories whose letters are no other country's code nor a state's of Australia, as DE is Germany's too.
const ONLY_US = new Set('AK DC FL HI IA KS MI ND NH NJ NM NV NY OH OK OR PR RI TX UT VT WI WV WY'.split(' '));

// Latitude and longitude typed in each other's box. The far north of Europe would look the same.
const swapped = (lat, lon) => (lat < 0 || lat > 72)
  && [lat, -lat].some(west => [lon, -lon].some(north => inUS(north, west)));

// Whether a position is in the US once a sign or two is turned round, or the two are swapped. Turned about, the
// south-west of the US falls on Western Australia: only a state other than WA says it is a slip.
function isSlip({ state, lat, lon }) {
  const australia = lat <= -24 && lat >= -36 && lon >= 113 && lon <= 125 && (!state || state === 'WA');
  return inUS(lat, -lon) || inUS(-lat, lon) || (!australia && inUS(-lat, -lon)) || swapped(lat, lon);
}

// Where the letters of a state are used abroad, roughly, as [south, north, west, east]: DE in Germany, WA in Western
// Australia. NC is New Caledonia and the Northern Cape, CT Catalonia and Catania, VI Victoria, and NB New Brunswick,
// though once Nebraska.
const ABROAD_AS = {
  AL: [[39, 43, 19, 22]], AR: [[-56, -21, -74, -53]], AZ: [[38, 42, 44, 51]], CA: [[41.7, 84, -141, -52]],
  CO: [[-5, 14, -82, -66]], CT: [[36, 43, 0, 16]], DE: [[47, 56, 5, 16]], GA: [[-4, 3, 8, 15]], ID: [[-11, 6, 95, 141]],
  IL: [[29, 34, 34, 36]], IN: [[6, 36, 68, 98]], KY: [[19, 20, -82, -79]], LA: [[13, 23, 100, 108]],
  MA: [[21, 36, -18, 0]], MD: [[45, 49, 26, 31]], ME: [[41, 44, 18, 21]], MN: [[41, 53, 87, 120]], MO: [[22, 23, 113, 114]],
  MS: [[16, 17, -63, -62]], MT: [[35, 37, 14, 15]], NC: [[-23, -19, 158, 169], [-34, -24, 16, 26]], NE: [[11, 24, 0, 16]],
  PA: [[7, 10, -84, -77]], SC: [[-11, -3, 46, 57]], SD: [[3, 23, 21, 39]], TN: [[30, 38, 7, 12]],
  NB: [[44.5, 48.1, -69.1, -63.7]], VI: [[-40, -34, 140, 150]], WA: [[-36, -13, 112, 130]],
};

// 'US', 'abroad', or 'unsure', as far as the record of an airport says. Codes were all US ones before, so it is
// abroad only if something shows it: its own code, then a state, then another code, then the position. A state
// not of two letters, such as Ohio or US-OH, says nothing here, and nor does 0, 0. 'unsure' is a position in the
// south of Europe or the north of Africa, which is also what a US one becomes when a digit of its longitude is lost.
function countryOf({ code, aliases, state, lat, lon }) {
  const known = codeInUS({ code });
  if (known !== null) return known ? 'US' : 'abroad';
  const letters = String(state ?? '').trim().toUpperCase();
  const written = letters.length === 2 ? letters : '';
  if (ONLY_US.has(written) || written === 'US' || written === 'GU') return 'US';
  const placed = Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0);
  const shared = US_STATES.has(written) || ALSO_US.has(written);
  const abroad = placed && (ABROAD_AS[written] ?? []).some(([south, north, west, east]) => (
    lat >= south && lat <= north && lon >= west && lon <= east))
    // The north of California.
    && !(written === 'CA' && lat < 42.1 && lon < -114);
  if (shared && placed && inUS(lat, lon) && !abroad) return 'US';
  const other = codeInUS({ aliases });
  if (other !== null) return other ? 'US' : 'abroad';
  if (shared) return abroad ? 'abroad' : 'US';
  if (written) return 'abroad';
  // The far islands of Hawaii lie outside its box above.
  const hawaii = lat >= 18 && lat <= 29 && lon >= -179 && lon <= -154;
  if (!placed || inUS(lat, lon) || hawaii || isAleutian(lat, lon) || isSlip({ state: written, lat, lon })) return 'US';
  return lat >= 24 && lat <= 50 && Math.abs(lon) < 25 ? 'unsure' : 'abroad';
}

export const isUS = airport => countryOf(airport) !== 'abroad';

// ICAO codes of Canada, the Caribbean and its shores, all north and west.
const ICAO_WEST = /^[CMT][A-Z]{3}$/;

// Why a position looks mistyped, or null. The code decides, then the state. With a code that does not say, and a
// state that is blank or may be of somewhere else, it is queried only if a slip would explain it: it is one in
// MWO, but not in SYD, or in PER with WA for Western Australia.
export function oddPosition({ code, aliases, state, lat, lon }) {
  const known = codeInUS({ code }) ?? (ONLY_US.has(state) ? true : codeInUS({ aliases }));
  if (known === false) {
    if (![code, ...(aliases ?? [])].some(one => ICAO_WEST.test(one))) return null;
    if (lon > 0) return 'The longitude is positive, which is east of Greenwich. Those of Canada and the Caribbean are negative.';
    return lat < 0 ? 'The latitude is negative, which is south of the equator.' : null;
  }
  if ((known === null && state && !ALSO_US.has(state) && !US_STATES.has(state)) || isAleutian(lat, lon)) return null;
  if (!known && !isSlip({ state, lat, lon })) return null;
  if (swapped(lat, lon)) return 'The latitude and longitude look the wrong way round for a US airport.';
  if (lon > 0) return 'The longitude is positive, which is east of Greenwich. US longitudes are negative.';
  if (lat < 0) return 'The latitude is negative, which is south of the equator.';
  return null;
}

// The folder above the app's own. The stored logbook and draft are named for it, so that whatever is served beside
// the app there, such as the old addresses or a copy of a retired version still open, finds the same ones; service
// workers and caches stay apart. The storage names start "flightlog-shared", so that no copy stored before this is
// taken for the shared one.
export const sharedFolder = (href = globalThis.location?.href) => (href ? new URL('..', href).pathname : '');

// Warnings only: a flight with an unknown airport still saves.
export function airportWarnings(flight, book) {
  const unknown = new Set([flight.from, flight.to].filter(code => code && !findAirport(book.airports, code)));
  return [...unknown].map(code => `Unknown airport: ${code}.`);
}
