// What the converter page shows, worked out from the entries and the book. No DOM or storage.

import { FLIGHT_FIELDS } from './fields.js';
import { totals } from './calc.js';
import { canTake, matchFlights } from './exchange.js';
import { change, isDate, plain } from './importer.js';
import { isLinked, isPilots } from './links.js';
import { possibleDuplicates } from './merge.js';
import { isFlight, parseHours } from './model.js';
import { isNotMine } from './notmine.js';
import { SERVICES } from './services.js';
import { dateText, hours, labelOf, shown } from './view.js';

// Where a service or its name is left out below, it is Garmin. The page always gives it.
const { garmin: GARMIN } = SERVICES;

function about(book, id) {
  const { date, from, to, total, aircraftId } = book.flights.find(f => f.id === id);
  const aircraft = book.aircraft.find(a => a.id === aircraftId)?.tail ?? 'unknown aircraft';
  return { id, date, route: `${from || '?'}–${to || '?'}`, total, aircraft };
}

// The keys of the entries that are not the pilot's: as the book has it, unless `marks` (key to true or
// false) says otherwise.
export const notMineKeys = (entries, book, marks) => new Set(
  entries.filter(entry => marks.get(entry.key) ?? isNotMine(book, entry)).map(entry => entry.key));

// Only the marks that differ from the book. One that agrees with it says nothing now, but would override
// a mark or restore made elsewhere if the book were read again.
export const pendingMarks = (marks, entries, book) => new Map(
  entries.filter(entry => marks.has(entry.key) && marks.get(entry.key) !== isNotMine(book, entry))
    .map(entry => [entry.key, marks.get(entry.key)]));

// What a row has only where there is something to say: `attachable`, if the entry can go with the flight beside it;
// `standing`, where the logbook has its key or all there is of it; and `copies`, where rows of the file are the same.
function special(entry, flight, entries, book) {
  const service = SERVICES[entry.service];
  const copies = service ? copiesOf(entry, entries) : 1;
  const standing = service?.standing?.(entry, book, copies) ?? 'free';
  return {
    ...(canTake(flight, entry.service) && { attachable: true }), ...(standing !== 'free' && { standing }), ...(copies > 1 && { copies }),
  };
}

// One row for each entry to offer, how many are in the book already, and the entries that are not the
// pilot's. `matches` is what matchEntries made of `entries` and `book`. No row is ticked: that is for
// the pilot alone.
export function importRows(entries, matches, book) {
  const rows = entries.map((entry, i) => ({ entry, match: matches[i] }))
    .filter(({ match }) => !['imported', 'skipped'].includes(match.level))
    .map(({ entry, match: { level, flightId, sameDay, dayOff, twin } }) => ({
      entry, level, ticked: false, ...special(entry, book.flights.find(f => f.id === flightId), entries, book),
      ...(twin && { twin }),
      partner: flightId === null ? null : about(book, flightId),
      sameDay: sameDay.map(id => about(book, id)),
      dayOff: dayOff.map(id => about(book, id)),
    }));
  const skipped = entries.filter((entry, i) => matches[i].level === 'skipped');
  return { rows, hidden: entries.length - rows.length - skipped.length, skipped };
}

// The marks to write, as {entry, notMine}: where the page differs from the book.
export const markChanges = ({ rows, skipped }, book) => [
  ...skipped.filter(entry => !isNotMine(book, entry)).map(entry => ({ entry, notMine: true })),
  ...rows.filter(({ entry }) => isNotMine(book, entry)).map(({ entry }) => ({ entry, notMine: false })),
];

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// `total` is NaN if any of the totals typed in cannot be read, which must not pass for no time at all.
function flightsText(verb, count, total) {
  const flights = `${verb} ${plural(count, 'flight')}`;
  if (Number.isNaN(total)) return `${flights}: a total time cannot be read`;
  const time = hours(total);
  return `${flights}, ${time} ${time === '1.0' ? 'hour' : 'hours'}`;
}

// What a save would do. `matched` are the entries that go with a flight that is already there.
export function summaryText(count, total, marked = 0, restored = 0, { matched = 0, aircraft = 0, unlinked = 0 } = {}) {
  const text = [
    (count > 0 || !(marked || restored || matched || aircraft || unlinked)) && flightsText('add', count, total),
    matched > 0 && `match ${plural(matched, 'entry', 'entries')} to ${matched === 1 ? 'a flight' : 'flights'} you have`,
    unlinked > 0 && `undo ${plural(unlinked, 'match', 'matches')}`,
    aircraft > 0 && `add ${aircraft} aircraft`,
    marked > 0 && `mark ${marked} as not yours`,
    restored > 0 && `restore ${restored}`,
  ].filter(Boolean).join('; ');
  return text[0].toUpperCase() + text.slice(1);
}

// What a save did.
export const savedText = (count, marked, restored, { matched = 0, aircraft = 0, unlinked = 0 } = {}) => [
  count > 0 && `${plural(count, 'flight')} added`,
  matched > 0 && `${plural(matched, 'entry', 'entries')} matched to ${matched === 1 ? 'a flight' : 'flights'} you had`,
  unlinked > 0 && `${plural(unlinked, 'match', 'matches')} undone`,
  aircraft > 0 && `${aircraft} aircraft added`,
  marked > 0 && `${plural(marked, 'entry', 'entries')} marked as not yours`,
  restored > 0 && `${plural(restored, 'entry', 'entries')} restored`,
].filter(Boolean).join(', ');

// The hours typed into a box. NaN for what cannot be read, which addEntries reports: null would let the
// file's own figure through unseen.
export const hoursEdit = text => (text.trim() === '' ? 0 : parseHours(text) ?? NaN);

// The entry as matchEntries should see it once the pilot has changed it.
export function edited(entry, edits) {
  const changes = Object.entries(edits ?? {}).filter(([key]) => ['from', 'to', 'total'].includes(key));
  return changes.length ? { ...entry, ...Object.fromEntries(changes) } : entry;
}

const ON_THE_ROW = ['id', 'updated', 'source', 'imported', 'date', 'aircraftId', 'from', 'to', 'total', 'night',
  'pic', 'dual', 'cfi'];

// A zero or a no among the optional details was recorded. The other fields start as zero on every flight.
const recorded = (key, value) => !!value || (Object.hasOwn(FLIGHT_FIELDS, key) && (value === 0 || value === false));

// Everything else a flight would bring with it, as {label, text}.
export function moreDetails(flight, book) {
  return Object.entries(flight).filter(([key, value]) => !ON_THE_ROW.includes(key) && recorded(key, value))
    .map(([key, value]) => ({ label: labelOf(key), text: shown(key, value, [book]) }))
    .filter(({ text }) => text !== '—');
}

// The changes of a flight, as toFlight lists them, for the pilot to accept: by ID, which holds the values,
// so that a value that changes has to be accepted again. Differences of format are only shown.
export const splitChanges = changes => (
  { differences: changes.filter(c => !c.format), formats: changes.filter(c => c.format) });

export const pendingChanges = (changes, accepted) => splitChanges(changes).differences.filter(c => !accepted.has(c.id));

// `accepted` with these changes too, and how many of them were not in it.
export function acceptAll(changes, accepted) {
  const pending = pendingChanges(changes, accepted);
  return { accepted: new Set([...accepted, ...pending.map(c => c.id)]), count: pending.length };
}

export const toAcceptText = count => `${plural(count, 'difference')} still to accept.`;
export const acceptedText = count => `${plural(count, 'difference')} accepted`;

const COLUMN_LABELS = Object.assign({}, ...Object.values(SERVICES).map(service => service.columnLabels));
export const columnLabel = column => COLUMN_LABELS[column] ?? column;

const valueText = value => (value.trim() === '' ? 'blank' : value);

export const changeLabel = ({ type, column }) => (type ? `${type}, ` : '') + columnLabel(column);

// `before` and `after` say whose the two values are, unless the change does. Then neither became the other.
export function changeText({ from, to, delta, whose }, before = GARMIN.name, after = 'Flightlog') {
  const signed = delta === null ? '' : ` (${delta < 0 ? '−' : '+'}${plain(Math.abs(delta))})`;
  if (whose) return `${whose[0]} ${valueText(from)}; ${whose[1]} ${valueText(to)}${signed}`;
  return `${before} ${valueText(from)} → ${after} ${valueText(to)}${signed}`;
}

// Read by the rules of another service, entries would match nothing, and pass for new without a word.
function checkService(entries, service) {
  if (entries.some(entry => entry.service !== service.id)) throw new Error(`Some of these entries are not from ${service.name}.`);
}

const DAY = 24 * 60 * 60 * 1000;

// How many rows of the file are the same as this one in every cell, itself included.
export const copiesOf = (entry, entries) => entries.filter(other => other === entry
  || (other.service === entry.service && SERVICES[entry.service].sameRow(other.row, entry.row))).length;

// The flights that the pilot can say an entry is: those of its day and a day either side, and the one it is listed
// with, which comes first. `has` says that a flight has an original from the service. Those with an ID in `given`
// go with another entry now. An entry changed since a flight got it can only be that flight; `entries` are those of the file.
export function flightChoices(entry, flagged, book, given = new Set(), entries = []) {
  const having = new Set(SERVICES[entry.service].holders(entry, book, entries));
  const near = f => Math.abs(Date.parse(f.date) - Date.parse(entry.date)) <= DAY;
  const order = f => (f.id === flagged ? -1 : Math.abs(Date.parse(f.date) - Date.parse(entry.date)));
  return book.flights.filter(f => isFlight(f) && !given.has(f.id) && (having.size ? having.has(f) : f.id === flagged || near(f)))
    .sort((a, b) => order(a) - order(b) || Math.abs(a.total - entry.total) - Math.abs(b.total - entry.total))
    .map(f => ({ ...about(book, f.id), has: !!(f.imported?.[entry.service] || f.imported?.[SERVICES[entry.service].rowKey]) }));
}

// The flights linked to an entry of the service, latest first, each with the entry in `theirs`.
export const linkedFlights = (book, service) => book.flights.filter(f => isLinked(f, service.id))
  .map(f => {
    const facts = service.rowFacts(f.imported[service.rowKey]);
    return { ...about(book, f.id), theirs: facts ? { ...facts, route: `${facts.from || '?'}–${facts.to || '?'}` } : null };
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

// What the service's file now says of the flights imported before: those it has other values for, as
// {flight, changes}, those whose entry may be another one (`unsure`, alike), those not in the file, and those imported before the original values were kept.
// `entry` is the one in the file, for the first two.
export function laterView(entries, book, service = GARMIN) {
  checkService(entries, service);
  const { changes, unsure, missing, unchecked } = service.laterChanges(entries, book);
  // A flight may have had more than one entry.
  const pairOf = c => JSON.stringify([c.flightId, c.entryKey]);
  const byFlight = list => [...new Set(list.map(pairOf))].map(pair => list.filter(c => pairOf(c) === pair)).map(changes => (
    { flight: about(book, changes[0].flightId), entry: entries.find(e => e.key === changes[0].entryKey), changes }));
  return {
    corrected: byFlight(changes), unsure: byFlight(unsure),
    missing: missing.map(id => about(book, id)), unchecked: unchecked.map(id => about(book, id)),
  };
}

const entryAbout = ({ date, from, to, total, tail }) => (
  { date, route: `${from || '?'}–${to || '?'}`, total, aircraft: tail || 'no aircraft' });

// With every digit of the total, which is what the difference is of.
const factsText = ({ date, route, total, aircraft }) => (
  `${dateText(date) || 'no date'}, ${route}, ${Number.isFinite(total) ? plain(total) : '?'} h, ${aircraft}`);

// Two flights that may be one, or what else speaks against a flight, as a difference to accept.
// `text` is for the other where its facts are not enough.
function check(owner, column, whose, one, other, why, text = typeof other === 'string' ? other : factsText(other)) {
  const delta = Number((other.total - one.total).toFixed(6));
  return { ...change(owner, column, factsText(one), text, why,
    Number.isFinite(delta) && delta !== 0 ? delta : null), whose };
}

const DIFFERENT = 'Probably a different flight';
const DIFFERENT_WHY = 'The date and airports are the same, but the total times are more than 0.4 hours apart.';
const DUPLICATE = { likely: 'Likely duplicate', possible: 'Possible duplicate', different: DIFFERENT };

// What the pilot has to accept before an entry like a flight they have is added. `entry` is as edited.
export function duplicateChecks({ entry, level, partner, standing, twin }) {
  // One that is held cannot be added, so there is nothing to accept: heldText says so.
  if (!partner || standing === 'held') return [];
  const { name, text } = SERVICES[entry.service];
  // With the reason in its ID, so that accepting one says nothing of another.
  const one = (column, why) => [check([entry.key, why], column, [name, 'Flightlog'], entryAbout(entry), partner, why)];
  if (standing === 'second') {
    return one('Probably this entry, changed since', `An entry with the same ${text.second} was imported before, with other values. If this `
      + 'is that entry, do not add it: correct the flight in Flightlog. Accept only if it is another flight. It is then added as a '
      + 'second one.');
  }
  if (twin) {
    return one(DUPLICATE.likely, `${twin.inFile} rows in this file are the same in every cell, and your logbook has ${twin.inBook}. `
      + 'Accept only if you flew this one as well. If the file only repeats a row, leave it out.');
  }
  return one(DUPLICATE[level], level === 'different'
    ? `${DIFFERENT_WHY} If it is this flight in your logbook after all, you will have it twice.`
    : 'This flight in your logbook may be the same one. If it is, you will have it twice.');
}

export const heldText = ({ standing, attachable }) => (standing === 'held' && !attachable
  ? 'This entry cannot be added, because your logbook already has it.' : '');

// Export.

export const exportText = (count, total) => flightsText('Make files for', count, total);

// Not every value replaced is the logbook's: a figure worked out again takes the place of the service's.
export const exportChangeText = (c, name = GARMIN.name) => changeText(c, c.theirs ? `${name}’s original` : 'Flightlog', 'file');

const IN_SERVICE = { likely: name => `Likely already in ${name}`, possible: name => `Possibly already in ${name}`,
  unsure: name => `May already be in ${name}`, linked: name => `Already in ${name}`, different: () => DIFFERENT };

// `twice` is how sure it is that the service keeps both.
function whyInService(level, name, twice = 'will have') {
  if (level === 'different') return `${DIFFERENT_WHY} If the entry is this flight after all, ${name} ${twice} it twice.`;
  if (level === 'linked') return `This flight goes with that entry in your logbook. If the entry stays there, ${name} ${twice} it twice.`;
  if (level !== 'unsure') return `If the entry is this flight, ${name} ${twice} it twice.`;
  return 'This entry may be of another flight of yours, or lacks an airport, so it cannot be told whether it is this one. '
    + `If it is, ${name} ${twice} it twice.`;
}

// Each of the service's entries that may be this flight, as {level, entry, text}. Those that read the same are one,
// which says how many: nothing on the page tells them apart.
function distinct(partners, levels) {
  const found = new Map();
  partners.forEach((entry, i) => {
    const key = JSON.stringify([levels[i], factsText(entry)]);
    found.set(key, { level: levels[i], entry, count: (found.get(key)?.count ?? 0) + 1 });
  });
  return [...found.values()].map(({ level, entry, count }) => (
    { level, entry, text: factsText(entry) + (count > 1 ? `, ${count} entries like this` : '') }));
}

// `levels` are those of the partners; one that was imported needs no check. A `level` of the flight's own comes on top of them.
function exportChecks({ name, text: { twice } }, flight, level, partners, levels, twin) {
  const one = (column, whose, other, why, text) => (
    { flightId: flight.id, ...check(flight.id, column, whose, flight, other, why, text) });
  return [
    ...distinct(partners, levels).filter(({ level: its }) => IN_SERVICE[its]).map(({ level: its, entry, text }) => (
      one(IN_SERVICE[its](name), ['Flightlog', name], entry, whyInService(its, name, twice), text))),
    ...ownChecks(name, level, twin, one),
  ];
}

function ownChecks(name, level, twin, one) {
  if (level === 'came') {
    return [one(`Came from ${name}`, ['Flightlog', `${name}’s file`], 'no such entry', 'The file may be old or hold only part of '
      + `your ${name} logbook. Send it only if you are sure that it is no longer in ${name}.`)];
  }
  if (level === 'sent') {
    return [one('Already in an upload file', ['Flightlog', `${name}’s file`], 'no such entry', 'You made an upload file with this '
      + 'flight on this page. Send it again only if you did not upload that one.')];
  }
  if (level === 'twin') {
    return [one('Looks the same as another flight', ['This one', 'the other'], twin, 'Both are in your logbook. Send this one '
      + 'only if you flew both.')];
  }
  return [];
}

// The levels at which a flight may still be held back for something else.
const OPEN = ['none', 'different'];

// Simulator time is no part of the logbook's totals, so it is counted apart.
const sumOf = (book, list) => {
  const { total, sim } = totals({ ...book, prior: list }, [], { prior: true });
  return { count: list.length, hours: total, sim };
};

// The flights from one day to another, both included and '' for no limit, by date. `level` is what the service may
// have of a flight, as matchFlights has it, or `came`: it came from there, but is not in this file; `sent`:
// it is in a file made before (`sent` has the IDs); `twin`: another flight in the logbook looks the same.
// These come before `different`, which speaks against a flight the least; its entry is then in `checks` as well.
// `sameDay` are the other entries of that day, and those near it that belong to another flight. `checks` is what
// speaks against sending a flight, each to be accepted.
// `ticked` is true for `none` alone, and `reason` is why a flight cannot be sent. A flight with no valid date
// is always listed. `linked` is there on one that is `imported` because the pilot said so. `absent` counts those of the whole logbook that `came`. `entries` is all of the service's file: one marked as not the pilot's is there all the same.
export function exportRows(book, entries, { from = '', to = '', sent = new Set(), service = GARMIN } = {}) {
  checkService(entries, service);
  const found = matchFlights(book, entries);
  const all = book.flights.filter(isFlight);
  const inRange = ({ date }) => !isDate(String(date ?? '')) || ((!from || date >= from) && (!to || date <= to));
  const levels = new Map(all.map(({ id, imported }) => {
    const { level } = found.get(id);
    if (!OPEN.includes(level)) return [id, level];
    return [id, imported?.[service.id] ? 'came' : sent.has(id) ? 'sent' : level];
  }));
  const twins = new Map();
  const setTwin = (id, other) => {
    levels.set(id, 'twin');
    twins.set(id, other);
  };
  for (const [a, b] of possibleDuplicates(all, book.airports)) {
    for (const level of OPEN) {
      if (levels.get(b) === level) setTwin(b, a);
      else if (levels.get(a) === level && levels.get(b) !== 'twin') setTwin(a, b);
      else continue;
      break;
    }
  }
  const rows = all.filter(inRange).map(({ id, date }) => {
    const { entries: partners, levels: partnerLevels, near } = found.get(id);
    const level = levels.get(id);
    const reason = service.refusal(book, id);
    const flight = about(book, id);
    // One that the pilot linked was logged here, and may be sent after all, but not without a look.
    const linked = level === 'imported' && isPilots(all.find(f => f.id === id), service.id);
    const shownLevels = linked ? partnerLevels.map(its => (its === 'imported' ? 'linked' : its)) : partnerLevels;
    return {
      ...flight, level, reason, ticked: level === 'none' && !reason, ...(linked && { linked }), partners: partners.map(entryAbout),
      checks: exportChecks(service, flight, level, partners.map(entryAbout), shownLevels,
        twins.has(id) && about(book, twins.get(id))),
      sameDay: entries.filter(e => (e.date === date || near.includes(e)) && !partners.includes(e)).map(entryAbout),
    };
  });
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return {
    rows, outside: all.length - rows.length, absent: [...levels.values()].filter(level => level === 'came').length,
    corrections: sumOf(book, book.flights.filter(f => !isFlight(f))), prior: sumOf(book, book.prior),
  };
}

// The hours that the service will not have. `text` is the service's.
export function notSentText({ corrections, prior }, name = GARMIN.name, text = GARMIN.text) {
  const time = ({ hours: h, sim }) => `${hours(h)} h${sim ? `, and ${hours(sim)} h of simulator time` : ''}`;
  const parts = [
    corrections.count > 0 && `${plural(corrections.count, 'correction entry', 'correction entries')} (${time(corrections)})`,
    prior.count > 0 && `${plural(prior.count, 'entry', 'entries')} of prior experience (${time(prior)})`,
  ].filter(Boolean);
  if (!parts.length) return 'Your logbook has no corrections and no prior hours, which would not be sent.';
  const one = parts.length === 1 && corrections.count + prior.count === 1;
  const by = one ? 'this' : 'these';
  const effect = text.lower ?? `${name}’s totals will be lower than yours by ${by}.`;
  return `${parts.join(' and ')} ${one ? 'is' : 'are'} not sent. ${effect}`;
}
