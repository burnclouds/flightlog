// What the screens show, worked out from the book. No DOM or storage.

import { totals, report8710, derive } from './calc.js';
import { nextUpdated, possibleDuplicates } from './merge.js';
import { ROLES } from './model.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CATEGORIES = ['SEL', 'MEL', 'SES', 'MES', 'ROTO', 'SIM'];
const AIRPLANES = ['SEL', 'MEL', 'SES', 'MES'];

// One decimal, halves up. The nudge covers sums that land just under the half, as 1.15 does.
export function hours(n) {
  const value = Number(n) || 0;
  const tenths = Math.round(Math.abs(value) * 10 + 1e-7);
  const sign = value < 0 && tenths ? '-' : '';
  const whole = String(Math.floor(tenths / 10)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${whole}.${tenths % 10}`;
}

const count = n => String(Math.round(n || 0));

export function dateText(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  return match ? `${Number(match[3])} ${MONTHS[match[2] - 1]} ${match[1]}` : String(iso ?? '');
}

// A message that says the same as an earlier one takes its place.
export const addNotice = (notices, notice) => [...notices.filter(n => n.key !== notice.key), notice];

export const STATUS = {
  current: { symbol: '✓', word: 'Current' },
  expiring: { symbol: '!', word: 'Expiring soon' },
  expired: { symbol: '✕', word: 'Expired' },
  unknown: { symbol: '?', word: 'Unknown' },
  ipc: { symbol: '✕', word: 'IPC needed' },
};

export function untilText({ status, until }) {
  if (!until) return '';
  return `${status === 'expired' ? 'Ended' : 'Good to'} ${dateText(until)}`;
}

const figure = (key, label, kind = 'hours') => ({ key, label, kind });

export const FIGURE_GROUPS = [
  { title: 'Pilot time', figures: [figure('pic', 'PIC'), figure('sic', 'SIC'), figure('solo', 'Solo'),
    figure('dual', 'Instruction received'), figure('given', 'Instruction given'), figure('safety', 'Safety pilot')] },
  { title: 'Conditions', figures: [figure('day', 'Day'), figure('night', 'Night'), figure('xc', 'Cross-country'),
    figure('instrument', 'Instrument'), figure('actInst', 'Actual instrument'),
    figure('simInst', 'Simulated instrument')] },
  { title: 'Aircraft', figures: [figure('sel', 'Single-engine land'), figure('mel', 'Multi-engine land'),
    figure('ses', 'Single-engine sea'), figure('mes', 'Multi-engine sea'),
    figure('tw', 'Tailwheel'), figure('hp', 'High performance'), figure('rg', 'Retractable gear'),
    figure('rotor', 'Rotorcraft'), figure('sim', 'Simulator')] },
  { title: 'Counts', figures: [figure('flights', 'Flights', 'count'), figure('dayLdg', 'Day landings', 'count'),
    figure('nightLdg', 'Night landings', 'count'), figure('approaches', 'Approaches', 'count'),
    figure('xcUnknownLegs', 'Legs waiting on an airport', 'count')] },
];

export const FIGURES = [figure('total', 'Total time'), ...FIGURE_GROUPS.flatMap(g => g.figures)];

// Seaplane rows would be noise for a pilot with no seaplane time.
export const shownFigure = ({ key, value }) => !['ses', 'mes'].includes(key) || value !== 0;

// Each figure with its text, and the part of it that comes from prior experience.
export function figures(book, flights = book.flights) {
  const all = totals(book, flights);
  const prior = totals(book, []);
  return FIGURES.map(({ key, label, kind }) => {
    const format = kind === 'count' ? count : hours;
    return { key, label, kind, value: all[key], text: format(all[key]), prior: prior[key] ? format(prior[key]) : null };
  });
}

// Asked of the totals themselves, one flight at a time, so the two cannot disagree.
export function flightsBehind(book, key) {
  return book.flights.filter(flight => totals(book, [flight], { prior: false })[key] !== 0);
}

const COLUMNS = [
  ['total', 'Total'], ['dual', 'Instruction received'], ['solo', 'Solo'], ['pic', 'Pilot in command'],
  ['xcDual', 'Cross-country instruction received'], ['xcSolo', 'Cross-country solo'],
  ['xcPic', 'Cross-country PIC'], ['instrument', 'Instrument'], ['nightDual', 'Night instruction received'],
  ['nightLdg', 'Night take-offs and landings'], ['nightPic', 'Night PIC'],
  ['nightLdgPic', 'Night take-offs and landings as PIC'],
];
const LANDING_COLUMNS = ['nightLdg', 'nightLdgPic'];

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Entries whose kind of aircraft is not known drop out of every figure that depends on it.
export function leftOutWarning(book) {
  const category = new Map(book.aircraft.map(a => [a.id, a.category]));
  const left = [...book.flights, ...book.prior].filter(e => !CATEGORIES.includes(category.get(e.aircraftId)));
  if (!left.length) return null;
  const time = hours(left.reduce((sum, e) => sum + (e.total ?? 0), 0));
  return `${plural(left.length, 'entry is', 'entries are')} left out (${time} h): `
    + 'the aircraft is not in the logbook or has no category.';
}

export function saveStatus({ exported, unshared, canShare }) {
  const share = canShare ? 'shared or ' : '';
  if (unshared) return { text: `${plural(unshared, 'change', 'changes')} not yet ${share}saved`, pending: true };
  if (!exported) return { text: `Not yet ${share}saved to a file`, pending: true };
  return { text: 'All changes saved', pending: false };
}

export function report8710View(book) {
  const report = report8710(book);
  const device = { total: report.device.total, instrument: report.device.simInst };
  const columns = COLUMNS.map(([key, label]) => {
    const format = LANDING_COLUMNS.includes(key) ? count : hours;
    return { key, label, airplanes: format(report.airplanes[key]), device: key in device ? format(device[key]) : '—' };
  });

  const category = new Map(book.aircraft.map(a => [a.id, a.category]));
  const leftOut = leftOutWarning(book);
  const warnings = leftOut ? [leftOut] : [];
  const airplaneFlights = book.flights.filter(f => AIRPLANES.includes(category.get(f.aircraftId)));
  const unknownLegs = airplaneFlights.filter(f => derive(f, book).xcUnknown).length;
  if (unknownLegs) {
    warnings.push(`${plural(unknownLegs, 'leg has', 'legs have')} an unknown airport, so any cross-country time `
      + 'on it is not counted.');
  }
  const rotor = totals(book).rotor;
  if (rotor) warnings.push(`Rotorcraft time (${hours(rotor)} h) is not reported on this page.`);
  // Printed, so a page on paper says which version's figures it shows.
  return { title: 'Flightlog Bruce: 8710 record of pilot time', columns, warnings };
}

const LABELS = {
  date: 'Date', aircraftId: 'Aircraft', from: 'From', to: 'To', dayLdg: 'Day landings', nightLdg: 'Night landings',
  nightFullStop: 'Night full stops', approaches: 'Approaches', holding: 'Holding', tracking: 'Tracking',
  total: 'Total', night: 'Night', pic: 'PIC', sic: 'SIC', safety: 'Safety pilot', actInst: 'Actual instrument',
  simInst: 'Simulated instrument', dual: 'Instruction received', cfi: 'Instruction given', instructorIds: 'Instructors',
  studentIds: 'Students', safetyPilotIds: 'Safety pilot name',
  student: 'Student', instructor: 'Instructor', safetyPilot: 'Safety pilot', passengers: 'Passengers', notes: 'Notes', correction: 'Correction', note: 'Note', tail: 'Tail number',
  model: 'Model', category: 'Category', rg: 'Retractable gear', hp: 'High performance', tw: 'Tailwheel',
  annualDate: 'Annual', ifrCertDate: 'IFR certification', code: 'Code', name: 'Name', state: 'State',
  lat: 'Latitude', lon: 'Longitude', aliases: 'Other codes', birthDate: 'Birth date', medicalDate: 'Medical date',
  medicalClass: 'Medical class', flightReviewDate: 'Flight review', ipcDate: 'IPC date',
  instrumentConfirmedDate: 'Date I was last legally instrument current', cfiExpires: 'CFI expiry',
  certificates: 'Certificates', ratings: 'Ratings', endorsements: 'Endorsements',
};

const RECORD_LISTS = ['aircraft', 'airports', 'people', 'flights', 'prior'];

const findRecord = (book, id) => (id === 'pilot' ? book.pilot
  : RECORD_LISTS.flatMap(list => book[list]).find(r => r.id === id));

function title(record, books) {
  if (record.id === 'pilot') return 'Pilot profile';
  const found = id => books.map(b => findRecord(b, id)).find(Boolean);
  if ('from' in record) {
    const tail = found(record.aircraftId)?.tail ?? 'unknown aircraft';
    return `${dateText(record.date)} ${tail} ${record.from}–${record.to}`;
  }
  if (record.tail) return `Aircraft ${record.tail}`;
  if (record.code) return `Airport ${record.code}`;
  if (record.name) return `Person ${record.name}`;
  return `Prior experience${record.note ? ` (${record.note})` : ''}`;
}

// One entry on one line, whatever it holds.
function listLine(name, value) {
  const text = typeof value === 'string' ? value : value === true || value == null ? '' : JSON.stringify(value);
  return (text ? `${name}: ${text}` : name).replace(/\s*\n\s*/g, ' ');
}

export const formatList = list => Object.entries(list ?? {}).map(([name, value]) => listLine(name, value)).join('\n');

// One "name: date or note" per line. A line still as `original` wrote it keeps that entry exactly,
// colons and all. In a changed line the name is one the list already had, or ends at the last ": ".
export function parseList(text, original = {}) {
  const untouched = new Map();
  for (const [name, value] of Object.entries(original ?? {})) {
    const line = listLine(name, value).trim();
    untouched.set(line, [...untouched.get(line) ?? [], [name, value]]);
  }
  const names = Object.keys(original ?? {}).sort((a, b) => b.length - a.length);
  const split = line => {
    const known = names.find(name => line.startsWith(`${name}: `));
    if (known !== undefined) return [known, line.slice(known.length + 2).trim()];
    const at = line.lastIndexOf(': ');
    if (at >= 0) return [line.slice(0, at).trim(), line.slice(at + 2).trim()];
    const dated = /^(.*):(\d{4}-\d{2}-\d{2})?$/.exec(line);
    return dated ? [dated[1].trim(), dated[2] ?? ''] : [line, ''];
  };
  const entries = new Map();
  for (const line of text.split('\n').map(l => l.trim()).filter(Boolean)) {
    const [name, value] = untouched.get(line)?.shift() ?? split(line);
    if (entries.has(name)) return { value: null, problem: `"${name}" is listed twice.` };
    entries.set(name, value);
  }
  return { value: Object.fromEntries(entries), problem: null };
}

function shown(key, value, books) {
  const found = id => books.map(b => findRecord(b, id)).find(Boolean);
  if (value === undefined || value === null || value === '') return '—';
  if (key === 'aircraftId') return found(value)?.tail ?? value;
  if (Object.hasOwn(ROLES, key)) {
    return value.map(id => found(id)?.name ?? id).join('; ') || '—';
  }
  if (Array.isArray(value)) return value.join(', ') || '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(Math.round(value * 1e6) / 1e6);
  if (typeof value === 'object') return formatList(value).replaceAll('\n', '; ') || '—';
  return String(value);
}

function differences(before, after, books) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => !['id', 'updated', 'source'].includes(key))
    .map(key => ({ label: LABELS[key] ?? key, before: shown(key, before[key], books), after: shown(key, after[key], books) }))
    .filter(field => field.before !== field.after);
}

// What merge (or saveBook) changed in `before`. A save's conflicts carry both versions;
// a merge's are looked up, with `incoming` as the other side.
export function describeChanges(result, before, incoming) {
  const books = [result.book, before, ...(incoming ? [incoming] : [])];
  const entry = (old, next) => ({ title: title(next, books), fields: differences(old, next, books) });
  return {
    replaced: result.replaced.map(({ id }) => entry(findRecord(before, id), findRecord(result.book, id)))
      .filter(change => change.fields.length),
    removed: RECORD_LISTS.flatMap(list => before[list])
      .filter(record => !findRecord(result.book, record.id))
      .map(record => title(record, books)),
    conflicts: result.conflicts.map(({ id, kept, dropped }) => (
      kept ? entry(dropped, kept) : entry(findRecord(before, id), findRecord(incoming, id))
    )),
  };
}

export function newDuplicates(before, after) {
  const name = pair => [...pair].sort().join(' ');
  const old = new Set(possibleDuplicates(before.flights, after.airports).map(name));
  return possibleDuplicates(after.flights, after.airports).filter(pair => !old.has(name(pair))).map(([id]) => {
    const flight = findRecord(after, id);
    return `${title(flight, [after])}, ${hours(flight.total)} h`;
  });
}

const changed = (record, values, now) => (Object.keys(values ?? {}).length
  ? { ...record, ...values, source: 'app', updated: nextUpdated(record.updated, now) }
  : record);

// `edits` holds only the fields the pilot changed. Returns the new book, or null if there are none.
export function applyEdits(book, edits, now = new Date()) {
  const next = { ...book, pilot: changed(book.pilot, edits.pilot, now) };
  let same = next.pilot === book.pilot;
  for (const list of ['aircraft', 'airports']) {
    next[list] = book[list].map(record => changed(record, edits[list]?.[record.id], now));
    same = same && next[list].every((record, i) => record === book[list][i]);
  }
  return same ? null : next;
}

// The edit for ctx.commit that changes one aircraft or airport.
export function editRecord(book, list, id, values, now = new Date()) {
  if (!book[list].some(record => record.id === id)) {
    throw new Error('It was removed in another tab or by a merge, so the changes were not kept.');
  }
  return applyEdits(book, { [list]: { [id]: values } }, now);
}
