// What the screens show, worked out from the book. No DOM or storage.

import { totals, report8710, derive, airborne, soloHours, firstCertificate, findAircraft, isSimulator } from './calc.js';
import { entriesHeld } from './keep.js';
import { nextUpdated, possibleDuplicates, same as alike, withCodeMarks } from './merge.js';
import { IMPORT_SOURCES } from './fields.js';
import { findAirport, isFlight, isUS, kForm, ROLES, holdingDone, trackingDone } from './model.js';
import { aliasesOf, codesOf, renamedTo } from './carry.js';
import { lostWith } from './rename.js';
import { labelOf, typedText } from './labels.js';
import { HOURS, fromSheet } from './flightform.js';
import { GROUPS, SEQUENCES, TWO_DECIMALS, isBare, readStored, timeLabel } from './detailform.js';
import { APPROACHES, PEOPLE } from './rows.js';
import { afterOff, countsAs, flightCount, matchChanges, matcher, matchFacts, passengerNames } from './people.js';
import { knownZone } from './zones.js';
import { pinFields, pinList, pinRecord, samePins } from './pinsync.js';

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

// The pilot's facts row for the oldest item instrument currency rests on, from the Instrument currency item.
// instrumentConfirmedDate was typed by earlier versions: kept as stored, shown, and not counted.
export function lastCurrentFact(pilot, { status, oldest, oldestDevice }) {
  const current = status === 'current' || status === 'expiring';
  const label = current ? 'Oldest item keeping me instrument current' : 'Oldest item when last instrument current';
  const value = oldest ? dateText(oldest) : 'Not shown by logbook';
  const notes = [];
  if (oldestDevice) {
    notes.push('This date relies on simulator sessions: each device must be an FAA-approved FFS, FTD or ATD '
      + 'for the airplane category.');
  }
  if (pilot.instrumentConfirmedDate) {
    notes.push(`You entered ${dateText(pilot.instrumentConfirmedDate)} earlier. It is kept in your logbook `
      + 'but no longer counts.');
  }
  return { label, value, notes };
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
    figure('rotor', 'Rotorcraft')] },
  { title: 'Simulator (not flight time)', figures: [figure('sim', 'Simulator time')] },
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

// Said wherever solo is shown, when the certificate date that ends it is missing or in doubt. Else null.
export function soloNote(book) {
  const { date, doubts } = firstCertificate(book.pilot);
  const how = 'under Edit profile and dates on the Summary';
  if (doubts.length) {
    if (!book.flights.length && !book.prior.length) return null;
    return `Check your certificates: ${doubts.join('; ')}. ${date
      ? `Solo is counted up to ${dateText(date)}, which may not be right.`
      : 'Every flight you flew alone counts as solo.'} Correct them ${how}.`;
  }
  if (date || !totals(book).solo) return null;
  return 'No pilot certificate date is recorded, so every flight you flew alone counts as solo. Add your first '
    + `certificate and its date, such as “Private: 2019-05-01”, ${how}.`;
}

// Prior experience and corrections count only a typed solo. Said on the Summary and 8710 where there is none.
export function untypedSoloNote(book) {
  const time = [...book.prior, ...book.flights.filter(f => !isFlight(f))]
    .filter(e => e.solo === undefined && !isSimulator(findAircraft(book, e.aircraftId)))
    .reduce((sum, e) => sum + (e.total ?? 0), 0);
  return time > 0 ? `${hours(time)} h of prior experience and correction entries count no solo, because no solo `
    + 'figure was typed on them.' : null;
}

// Entries whose kind of aircraft is not known drop out of every figure that depends on it.
export function leftOutWarning(book) {
  const category = new Map(book.aircraft.map(a => [a.id, a.category]));
  const left = [...book.flights, ...book.prior].filter(e => !CATEGORIES.includes(category.get(e.aircraftId)));
  if (!left.length) return null;
  const time = hours(left.reduce((sum, e) => sum + (e.total ?? 0), 0));
  return `${plural(left.length, 'entry is', 'entries are')} left out (${time} h): `
    + 'the aircraft is not in the logbook or has no category.';
}

// `drive` says that the counts are of what Google Drive holds. With no record of a save there, as after an update
// from a version that kept none, what is counted may be there all the same. `rest` is as in store.js. `pending` says
// that something is to be saved, and then `text` stands on the button that opens the list of it.
export function saveStatus({ exported, unshared, drive = false, rest = false }) {
  if (unshared) {
    return {
      text: drive && !exported ? `${plural(unshared, 'entry', 'entries')} not known to be in Google Drive`
        : plural(unshared, 'unsaved change', 'unsaved changes'),
      pending: true,
    };
  }
  if (!exported) return { text: `Not yet saved to ${drive ? 'Google Drive' : 'a file'}`, pending: false };
  return rest ? { text: 'Undone or removed, not saved yet', pending: true } : { text: 'All changes saved', pending: false };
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
  const warnings = [leftOut, soloNote(book), untypedSoloNote(book)].filter(Boolean);
  const airplaneFlights = book.flights.filter(f => AIRPLANES.includes(category.get(f.aircraftId)));
  const unknownLegs = airplaneFlights.filter(f => derive(f, book).xcUnknown).length;
  if (unknownLegs) {
    warnings.push(`${plural(unknownLegs, 'leg has', 'legs have')} an unknown airport, so any cross-country time `
      + 'on it is not counted.');
  }
  const rotor = totals(book).rotor;
  if (rotor) warnings.push(`Rotorcraft time (${hours(rotor)} h) is not reported on this page.`);
  return { columns, warnings };
}

export { labelOf };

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

// Everything in one entry of a list, such as an approach, so that no change inside it goes unseen.
function itemText(item) {
  if (item === null || typeof item !== 'object') return String(item);
  return Object.entries(item).filter(([, value]) => value !== '' && value !== null && value !== undefined)
    .map(([name, value]) => `${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`).join(', ');
}

// A field's value as text. `books` are where the records it names are looked up.
export function shown(key, value, books) {
  const found = id => books.map(b => findRecord(b, id)).find(Boolean);
  if (value === undefined || value === null || value === '') return '—';
  if (key === 'aircraftId') return found(value)?.tail ?? value;
  if (Object.hasOwn(ROLES, key)) {
    return value.map(id => found(id)?.name ?? id).join('; ') || '—';
  }
  if (Array.isArray(value)) {
    const items = value.map(itemText);
    return items.join(value.some(item => typeof item === 'object') ? '; ' : ', ') || '—';
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(Math.round(value * 1e6) / 1e6);
  if (typeof value === 'object') return formatList(value).replaceAll('\n', '; ') || '—';
  return String(value);
}

// Two values that differ, as text: exactly as stored if they would look alike on the page, which draws a
// line break as a space.
export function pairTexts(key, a, b, books = []) {
  const texts = [a, b].map(value => shown(key, value, books));
  const [one, other] = texts.map(text => String(text).replace(/\s+/g, ' ').trim());
  return one === other ? [a, b].map(value => JSON.stringify(value) ?? '—') : texts;
}

// What differs between two copies of a record, as [{label, before, after}].
export function differences(before, after, books) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => !['id', 'updated', 'source'].includes(key))
    .filter(key => !alike(before[key], after[key]))
    .map(key => {
      const [was, now] = pairTexts(key, before[key], after[key], books);
      return { label: labelOf(key), before: was, after: now };
    });
}

// Codes that two airports hold, one line each, with the one a flight's code is taken to mean. Between US airports
// MRT and KMRT are one code.
function codeClashes({ airports }) {
  const named = a => [a.code, a.name].filter(Boolean).join(', ');
  const found = new Map();
  const add = (code, airport, other, meant, key) => found.set(JSON.stringify(key),
    `${code}: ${named(airport)}, and ${named(other)}. Flights with ${code} count as ${named(meant)}.`);
  const addTwin = (code, airport) => {
    const twin = kForm(String(code));
    const other = twin && airports.find(a => a !== airport && (a.code === twin || a.aliases?.includes(twin)) && isUS(a));
    if (other && isUS(airport)) add(code, airport, other, airport, [[code, twin].sort(), [airport.id, other.id].sort()]);
  };
  for (const airport of airports) {
    addTwin(airport.code, airport);
    for (const code of airport.aliases ?? []) {
      const meant = findAirport(airports, code);
      if (!meant) continue;
      if (meant === airport) addTwin(code, airport);
      else add(code, airport, meant, meant, [code, airport.id, meant.id]);
    }
  }
  return found;
}

// Entries of a service that two flights hold, by key or by their cells, one line each. An entry below a later link
// counts as well.
function entryClashes(book) {
  const found = new Map();
  for (const [service, { name }] of Object.entries(IMPORT_SOURCES)) {
    const holders = new Map();
    for (const flight of book.flights) {
      const known = entriesHeld(flight, service).flatMap(({ key, row }) => [
        key && JSON.stringify(['key', key]), row?.Date && JSON.stringify(Object.entries(row).sort(([a], [b]) => (a < b ? -1 : 1)))]);
      for (const one of new Set(known.filter(Boolean))) holders.set(one, [...holders.get(one) ?? [], flight]);
    }
    for (const flights of holders.values()) {
      flights.forEach((a, i) => flights.slice(i + 1).forEach(b => {
        const [one, other] = [a, b].map(f => `${title(f, [book])}, ${hours(f.total)} h`);
        found.set(JSON.stringify([service, ...[a.id, b.id].sort()]), `${name}: ${one}, and ${other}`);
      }));
    }
  }
  return found;
}

// What removals took out of flights and airports changed after them, one line each. `result` is that of a merge or a save.
// A save into Drive is several merges: a record may be deleted, or have the item back, by the last of them.
export const strippedLines = ({ book, stripped = [] }) => stripped.flatMap(({ id, mark, code, service, key, row }) => {
  const record = findRecord(book, id);
  if (!record || book.deleted.find(d => d.id === mark)?.removed !== true) return [];
  // A merge may have carried it back from another airport.
  if (!service && aliasesOf(record).includes(code)) return [];
  const name = title(record, [book]);
  if (!service) return `${name}: other code ${shown('', code, [])}`;
  const facts = [row?.Date, key].filter(Boolean).join(', ');
  return `${name}: match with the ${IMPORT_SOURCES[service].name} entry ${facts}`;
});

// What is lost with airports that a merge or a save took out, one line each, as of the logbook that came of it: what
// the airport of now does not hold, and codes of flights that find no airport any more.
export const droppedLines = ({ book, dropped = [] }) => [...new Set(dropped.flatMap(({ airport, code, was }) => {
  const named = a => [a.code, a.name].filter(Boolean).join(', ');
  if (code !== undefined) {
    const count = findAirport(book.airports, code) ? 0 : book.flights.filter(f => codesOf(f).includes(code)).length;
    return count ? [`${code}: ${plural(count, 'flight', 'flights')}. It was ${named(was)}, and no airport in the logbook has this code now.`] : [];
  }
  if (book.airports.some(a => a.id === airport.id)) return [];
  const now = renamedTo(book, airport);
  const holder = one => findAirport(book.airports, one);
  const lost = [
    ...lostWith(airport, now ?? {}).map(one => `${one.label}: ${one.was}${now ? ` (${now.code}: ${one.now})` : ''}`),
    ...[...now ? [airport.code] : [], ...aliasesOf(airport)].filter(one => !now || holder(one) !== now)
      .map(one => `Code ${shown('', one, [])} (${holder(one) ? `now ${named(holder(one))}` : 'on no airport now'})`),
  ];
  return lost.length ? [`${title(airport, [book])}, ${now ? `now ${now.code}` : 'removed'}. ${lost.join('; ')}`] : [];
}))];

// Names that a merge or a save gave to someone else, or took off, one line each. A choice for single flights is such
// a change too where the name itself said otherwise of them.
function matchLines(before, after) {
  const people = new Map([...before.people, ...after.people].map(p => [p.id, p.name]));
  const who = id => people.get(id) ?? 'a person not in the logbook';
  const line = (name, ids, was, now) => `“${name}”${ids ? ` on ${flightCount(ids.length)}` : ''}: was ${was}, now ${now}`;
  return matchChanges(before, after).flatMap(({ name, from, to, flights }) => {
    if (from !== null) return [line(name, flights, who(from), to === null ? afterOff(who(from), countsAs(after, name, flights)) : who(to))];
    if (!flights) return [];
    const match = matcher(before);
    const wanted = new Set(flights);
    const had = new Map(); // who the flights counted as, to their IDs
    for (const flight of before.flights) {
      const old = wanted.has(flight.id) && match.of(flight, name)?.person;
      if (!old || old.id === to) continue;
      if (!had.has(old.name)) had.set(old.name, []);
      had.get(old.name).push(flight.id);
    }
    return [...had].map(([old, ids]) => line(name, ids, old, who(to)));
  });
}

// What merge (or saveBook) changed in `before`. A save's conflicts carry both versions;
// a merge's are looked up, with `incoming` as the other side.
// Pinned calculators that a merge changed, as an entry replaced. Ones where there were none replace nothing.
function pinsReplaced(before, after) {
  const [was, now] = [pinRecord(before), pinRecord(after)];
  return was && now && !samePins(pinList(was), pinList(now))
    ? [{ title: 'Pinned calculators', fields: pinFields(was, now) }] : [];
}

export function describeChanges(result, before, incoming) {
  const books = [result.book, before, ...(incoming ? [incoming] : [])];
  const entry = (old, next) => ({ title: title(next, books), fields: differences(old, next, books) });
  const newIn = clashesOf => {
    const had = clashesOf(before);
    return [...clashesOf(result.book)].filter(([key]) => !had.has(key)).map(([, line]) => line);
  };
  return {
    matches: matchLines(before, result.book),
    clashes: newIn(codeClashes),
    doubled: newIn(entryClashes),
    stripped: strippedLines(result),
    dropped: droppedLines(result),
    replaced: [
      ...result.replaced.map(({ id }) => entry(findRecord(before, id), findRecord(result.book, id)))
        .filter(change => change.fields.length),
      ...pinsReplaced(before, result.book),
    ],
    removed: RECORD_LISTS.flatMap(list => before[list])
      .filter(record => !findRecord(result.book, record.id))
      .map(record => title(record, books)),
    conflicts: result.conflicts.map(({ id, kept, dropped }) => (
      kept ? entry(dropped, kept) : entry(findRecord(result.book, id), findRecord(incoming, id))
    )),
  };
}

// Whether all that a save has to tell is what the file added, which needs no card. `rest` is every other part of the
// message. An entry deleted here that the file put back counts as added, but is told.
export function onlyAdditions(result, before, rest) {
  return result.added > 0 && !result.replaced.length && !result.removed
    && !before.deleted.some(({ id }) => findRecord(result.book, id))
    && ![rest].flat(Infinity).some(Boolean);
}

// The pairs of flights that may be one, and were not both in `before`, one line each. Two that do not read
// alike are both named, so that the pilot can find either.
export function newDuplicates(before, after) {
  const about = id => {
    const flight = findRecord(after, id);
    return `${title(flight, [after])}, ${hours(flight.total)} h`;
  };
  const name = pair => [...pair].sort().join(' ');
  const old = new Set(possibleDuplicates(before.flights, after.airports).map(name));
  return possibleDuplicates(after.flights, after.airports).filter(pair => !old.has(name(pair))).map(pair => (
    [...new Set(pair.map(about))].join(' and ')));
}

// The record with `values` set and the keys in `unset` taken away.
export function withValues(record, values, unset = []) {
  const next = { ...record, ...values };
  for (const key of unset) delete next[key];
  return next;
}

const changed = (record, values, now, unset = []) => (Object.keys(values ?? {}).length || unset.length
  ? { ...withValues(record, values, unset), source: 'app', updated: nextUpdated(record.updated, now) }
  : record);

// What of `edits`, begun from the book `from`, would write over a change made elsewhere, or has no record left.
function editsOverwritten(book, edits, from) {
  const moved = (name, latest, before, values) => Object.entries(values ?? {})
    .filter(([key, mine]) => !alike(latest[key], before[key]) && !alike(latest[key], mine))
    .map(([key, mine]) => `${name}${labelOf(key)} ${nowAndMine(key, latest[key], mine)}`);
  return [
    ...moved('', book.pilot, from.pilot, edits.pilot),
    ...['aircraft', 'airports'].flatMap(list => Object.entries(edits[list] ?? {}).flatMap(([id, values]) => {
      const [latest, before] = [book, from].map(b => b[list].find(record => record.id === id));
      const name = before?.tail ?? before?.code ?? id;
      if (latest) return moved(`${name}: `, latest, before ?? {}, values);
      const typed = Object.entries(values).map(([key, value]) => typedText(key, value));
      return [`${name} is no longer in the logbook, yours is ${typed.join(', ')}`];
    })),
  ];
}

// `edits` holds only the fields the pilot changed. Returns the new book, or null if there are none.
// `from` is the book as the pilot's window opened it: a field changed elsewhere since then is not written over.
export function applyEdits(book, edits, now = new Date(), { from } = {}) {
  const lost = from ? editsOverwritten(book, edits, from) : [];
  if (lost.length) throw new Error(changedElsewhere(lost, 'open Profile and dates again'));
  const next = { ...book, pilot: changed(book.pilot, edits.pilot, now) };
  let same = next.pilot === book.pilot;
  for (const list of ['aircraft', 'airports']) {
    next[list] = book[list].map(record => changed(record, edits[list]?.[record.id], now));
    same = same && next[list].every((record, i) => record === book[list][i]);
  }
  return same ? null : withCodeMarks(book, next, now);
}

// The edit for ctx.commit that changes one aircraft or airport. `from` is the record as the pilot's
// form opened it: a field changed elsewhere since then is not written over.
export function editRecord(book, list, id, values, now = new Date(), { unset = [], from } = {}) {
  const latest = book[list].find(record => record.id === id);
  // The pilot's window has closed by the time of either refusal, so what was in it is said in it.
  const lost = () => [
    ...Object.entries(values).map(([key, value]) => typedText(key, value)),
    ...unset.map(key => `${labelOf(key)} removed`),
  ].join('; ');
  if (!latest) {
    throw new Error(`It was removed in another tab or by a merge, so the changes were not kept. Not saved: ${lost()}.`);
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const moved = from ? [...Object.keys(values), ...unset]
    .filter(key => !same(latest[key], from[key]) && !same(latest[key], values[key])) : [];
  if (moved.length) {
    throw new Error(`${moved.map(labelOf).join(', ')} of ${latest.tail ?? latest.code} changed in another tab `
      + `or by a merge since you began editing. Not saved: ${lost()}. Edit it again to make these changes.`);
  }
  if (!unset.length) return applyEdits(book, { [list]: { [id]: values } }, now);
  return withCodeMarks(book, { ...book, [list]: book[list].map(r => (r === latest ? changed(r, values, now, unset) : r)) }, now);
}

const quoted = text => (text === '—' ? 'blank' : `“${text}”`);

// Why an edit was refused, after `what` was found changed, and how to go `on`.
export const changedElsewhere = (what, on = 'open the flight again') => 'Changed in another tab or by a merge since you began editing: '
  + `${what.join('; ')}. Nothing was saved. Note what you changed, then cancel and ${on}.`;

// "is now “2.5”, yours is “3”", for a value changed elsewhere to `now` and by the pilot to `mine`.
export function nowAndMine(key, now, mine, books) {
  const [theirs, own] = pairTexts(key, now, mine, books).map(quoted);
  return `is now ${theirs}, yours is ${own}`;
}

// Why an edit of a flight begun from `original` cannot be written onto `latest`: another tab or a merge has
// changed what it would write over, or what its times are dated by. The lists are left to movedOn in rows.js,
// and the other columns to readCustom.
export function overwritten({ patch, unset }, original, latest, books) {
  if (!original || !latest) return [];
  const edits = key => Object.hasOwn(patch, key) || unset.includes(key);
  const changedThere = key => !alike(original[key], latest[key]);
  const moved = key => changedThere(key) && !(edits(key) && alike(latest[key], patch[key]));
  const listed = edits('approachList') || changedThere('approachList');
  const elsewhere = ['approachList', 'crew', 'custom', ...listed ? ['approaches'] : []];
  const lost = [...Object.keys(patch), ...unset].filter(key => !elsewhere.includes(key) && moved(key));

  const what = lost.map(key => `${labelOf(key)} ${nowAndMine(key, latest[key], patch[key], books)}`);
  // A new time gets its date from the flight date, the departure airport and the times around it.
  for (const sequence of SEQUENCES) {
    const times = sequence.filter(key => Object.hasOwn(patch, key) && !alike(patch[key], latest[key]));
    if (!times.length) continue;
    for (const key of ['date', 'from', ...sequence].filter(k => !edits(k) && moved(k))) {
      const [now, was] = pairTexts(key, latest[key], original[key], books).map(quoted);
      const dated = times.map(time => `${labelOf(time)}, yours ${quoted(shown(time, patch[time], books))}`);
      what.push(`${labelOf(key)} is now ${now}, was ${was}, and ${dated.join(', and ')}, is dated by it`);
    }
  }
  return what.length ? [changedElsewhere(what)] : [];
}

// Everything recorded on one flight, for the opened row of the flight list.

const DETAIL = new Map(GROUPS.flatMap(g => g.fields).map(f => [f.key, f]));
const keysIn = id => GROUPS.find(g => g.id === id).fields.map(f => f.key);
const titleOf = id => GROUPS.find(g => g.id === id).title;
const section = (id, ...first) => [titleOf(id), [...first, ...keysIn(id)]];

// Under the headings of the flight form, each field where the form has it. A name beginning "=" is worked
// out, not stored.
const LAYOUT = [
  ['Flight', ['=sim', 'date', 'aircraftId', 'from', 'to', 'total', 'pic', '=solo', '=xc']],
  section('route'),
  section('meters'),
  section('takeoffs', 'dayLdg'),
  section('night', 'night', 'nightLdg', 'nightFullStop'),
  section('instrument', 'actInst', 'simInst', 'safetyPilotIds', 'approaches', 'approachList', 'holding', 'tracking'),
  section('received', 'dual', 'instructorIds'),
  section('instructing', 'cfi', 'solo', 'studentIds'),
  section('sic', 'sic', 'safety'),
  section('people', 'crew'),
  section('events'),
  section('fuel'),
  section('performance'),
  section('other'),
  ['Passengers and notes', ['passengers', 'notes', 'correction']],
];
LAYOUT.find(([title]) => title === titleOf('route'))[1].push('=duration');
LAYOUT.find(([title]) => title === titleOf('takeoffs'))[1].push('=landings');

// The app's own, not the pilot's record of the flight.
const BOOKKEEPING = ['id', 'updated', 'source'];
const TABLE_KEYS = { approachList: APPROACHES, crew: PEOPLE };

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const recorded = value => !(value === undefined || value === null || value === ''
  || (typeof value === 'object' && !Object.keys(value).length));
const plain = value => (recorded(value) ? shown(null, value, []) : '(blank)');
const rounded = (value, decimals) => Math.round(value * 10 ** decimals) / 10 ** decimals;
// One decimal at least, and every one the figure has.
const stored = value => {
  const n = rounded(value, 6);
  return Number.isInteger(rounded(n * 10, 6)) ? n.toFixed(1) : String(n);
};

// One approach or person as "Type: ILS, Count: 2", in the order of the form, then what it has no box for.
function rowText(item, { cells }) {
  if (!isObject(item)) return plain(item);
  const known = cells.map(cell => cell.key);
  const keys = [...known, ...Object.keys(item).filter(key => !known.includes(key))];
  return keys.filter(key => recorded(item[key]))
    .map(key => `${cells.find(cell => cell.key === key)?.label ?? key}: ${plain(item[key])}`).join(', ') || '(blank)';
}

function timeFact(key, value, zone) {
  const found = readStored(value, zone);
  if (found) {
    const seconds = found.seconds === ':00' ? '' : found.seconds;
    return [timeLabel(key, zone, value), `${found.hhmm}${seconds} on ${dateText(found.date)}`];
  }
  // A time without a date is UTC. Of other text nothing is known, so no zone is named.
  if (isBare(value)) return [labelOf(key), String(value)];
  return [labelOf(key).replace(' (UTC)', ''), plain(value)];
}

function facts(key, value, book, zone) {
  const one = text => [[labelOf(key), text]];
  if (key === 'custom' && isObject(value)) return Object.entries(value).map(([name, v]) => [name, plain(v)]);
  if (TABLE_KEYS[key] && Array.isArray(value)) {
    return value.map((item, i) => [`${TABLE_KEYS[key].one} ${i + 1}`, rowText(item, TABLE_KEYS[key])]);
  }
  if (Object.hasOwn(ROLES, key) && Array.isArray(value)) {
    return one(value.map(id => book.people.find(p => p.id === id)?.name ?? plain(id).replace(/^p:/, '')).join('; '));
  }
  if (DETAIL.get(key)?.kind === 'time') return [timeFact(key, value, zone)];
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (Object.hasOwn(HOURS, key)) return one(stored(value));
    // As the flight form shows them.
    if (TWO_DECIMALS.has(key)) return one(String(rounded(value, 2)));
  }
  if (key === 'date' && typeof value === 'string') return one(dateText(value));
  if (key === 'aircraftId') return one(book.aircraft.find(a => a.id === value)?.tail ?? plain(value));
  return one(plain(value));
}

// {solo: [label, text], ...} for what the flight has the figures to work out.
function calculatedFacts(flight, book) {
  const found = {};
  const add = (key, label, text) => { found[key] = [`${label} (calculated)`, text]; };
  const number = value => value === undefined || value === null || Number.isFinite(value);
  const sum = totals(book, [flight], { prior: false });
  const sim = isSimulator(findAircraft(book, flight.aircraftId));
  if (sim) found['=sim'] = ['Simulator session', 'Not flight time'];
  if (Number.isFinite(flight.total)) {
    if ([flight.dual, flight.cfi, flight.sic, flight.safety].every(number)) {
      const { date, doubts } = firstCertificate(book.pilot);
      const doubt = !sum.solo || (date && !doubts.length) ? ''
        : doubts.length ? ' (check your certificates)' : ' (no certificate date recorded)';
      add('=solo', 'Solo', `${stored(sum.solo)}${doubt}`);
    }
    if (!sim && (flight.from || flight.to)) {
      add('=xc', 'Cross-country', sum.xcUnknownLegs ? 'Not known: unknown airport' : stored(sum.xc));
    }
  }
  const landings = [flight.dayLdg, flight.nightLdg];
  if (!sim && landings.every(number) && landings.some(Number.isFinite)) add('=landings', 'Total landings', String(sum.landings));
  const duration = airborne(flight);
  if (duration !== null) add('=duration', 'Flight duration', stored(rounded(duration, 2)));
  return found;
}

// The cells of an imported entry, as they were.
const importedFacts = value => (isObject(value) ? Object.entries(value).flatMap(([key, held]) => {
  if (key.endsWith('Row') && isObject(held)) return Object.entries(held).map(([column, cell]) => [column, plain(cell)]);
  const [, service] = /^(garmin|foreflight)Before$/.exec(key) ?? [];
  if (service && Array.isArray(held)) {
    const { name, rowKey } = IMPORT_SOURCES[service];
    // {} says only that the flight was linked to an entry, and had none before.
    return held.filter(recorded).flatMap(item => (!isObject(item) ? [[`Earlier ${name} entry`, plain(item)]]
      : importedFacts({ [service]: item.key, [rowKey]: item.row }).map(([label, text]) => [`Earlier: ${label}`, text])));
  }
  const label = { garmin: 'Garmin entry', foreflight: 'ForeFlight entry' }[key] ?? key;
  return recorded(held) ? [[label, plain(held)]] : [];
}) : [[labelOf('imported'), plain(value)]]);

// Holding and tracking as they count, which need not be what is stored. A stored value that is no answer is shown.
function answerFacts(key, flight, book) {
  const held = flight[key];
  if (recorded(held) && typeof held !== 'boolean') return facts(key, held, book);
  if (key === 'holding') {
    return typeof held === 'boolean' ? facts(key, held, book) : [];
  }
  return trackingDone(flight) || recorded(held) ? facts(key, trackingDone(flight), book) : [];
}

// [{title, facts: [[label, text]], closed?}]. Zero and No are shown, but for the core hours above; what was
// not recorded is left out, and
// anything stored that has no place above is listed under Other, so that nothing is hidden. Times are shown
// as `zone` shows them.
export function detailFacts(flight, book, zone = 'UTC') {
  const shownZone = knownZone(zone);
  const calculated = calculatedFacts(flight, book);
  const placed = new Set([...LAYOUT.flatMap(([, keys]) => keys), ...BOOKKEEPING, 'imported', 'custom']);
  const rest = Object.keys(flight).filter(key => !placed.has(key));
  const groups = LAYOUT.map(([title, keys]) => {
    const all = title === titleOf('other') ? [...keys, 'custom', ...rest] : keys;
    return {
      title,
      facts: all.flatMap(key => {
        if (key.startsWith('=')) return calculated[key] ? [calculated[key]] : [];
        // As the edit form has it: off the sheet, a 0 in a core hours box only means nothing was entered.
        // A solo typed earlier is shown only where it is not what is counted.
        if (key === 'passengers' && passengerNames(flight).length
          && flight.passengers.every(one => typeof one === 'string')) return [[labelOf(key), matchFacts(flight, book).join(', ')]];
        if (key === 'solo' && Number.isFinite(flight.solo)
          && Math.abs(flight.solo - soloHours(flight, findAircraft(book, flight.aircraftId), book)) <= 1e-9) return [];
        if (key === 'holding' || key === 'tracking') return answerFacts(key, flight, book);
        const unentered = flight[key] === 0 && Object.hasOwn(HOURS, key) && !fromSheet(flight);
        return recorded(flight[key]) && !unentered ? facts(key, flight[key], book, shownZone) : [];
      }),
    };
  });
  if (recorded(flight.imported)) {
    groups.push({ title: labelOf('imported'), facts: importedFacts(flight.imported), closed: true });
  }
  return groups.filter(group => group.facts.length);
}
