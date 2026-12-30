// The changes since the last save, one line to an entry, and undoing one of them. Pure functions.
//
// `saved` holds the entries as last saved: lastSaved() in store.js. An undo is a change like any other, but its time is
// just after that of the change it undoes, not now. So it wins over every copy that has that change, and over nothing
// that the change itself would not have won over: an edit made since in another copy still stands.
// The marks in the logbook's `deleted` list (see keep.js) say what a merge may bring back. They have no lines of their
// own, and an undo sets those that go with its entry.

import { aliasesOf, codesOf, renamedTo } from './carry.js';
import { IMPORT_SOURCES } from './fields.js';
import { codesTaken } from './flightform.js';
import { entriesHeld, linkId } from './keep.js';
import { merge, nextUpdated, possibleDuplicates, remove, same, withCodeMarks, withMark, withUntyped } from './merge.js';
import { LISTS, ROLES, findAirport, isFlight } from './model.js';
import { pinFields, pinList, pinRecord, samePins, withPins } from './pinsync.js';
import { afterOff, countsAs, flightCount, isMatch, matchChanges, saidBy } from './people.js';
import { dateText, differences, hours } from './view.js';

const RECORD_LISTS = LISTS.filter(list => list !== 'deleted');
const SKIP = 'skip:';
// As the present time of a change that is to come just after an earlier one.
const EARLIEST = new Date(0);
const after = (...times) => nextUpdated(times.filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1), EARLIEST);

const recordsOf = (book, list) => (list === 'pilot' ? [book.pilot] : book[list]);
const byId = records => new Map(records.map(record => [record.id, record]));
// When it was last changed, and by which program, is not what the pilot recorded.
const content = ({ updated, source, ...rest }) => rest;
export const alike = (a, b) => same(content(a), content(b));

// The airports that a rename has touched since the save: those whose marks say something else of it now.
function touchedByRename(book, saved) {
  const active = ({ deleted }) => new Set(deleted
    .filter(({ id, removed }) => removed === false && /^(renamed|carried):/.test(id)).map(({ id }) => id));
  const [now, was] = [active(book), active(saved)];
  const differ = [...[...now].filter(id => !was.has(id)), ...[...was].filter(id => !now.has(id))];
  return new Set(differ.map(id => id.slice(id.indexOf(':') + 1, id.lastIndexOf(':'))));
}

// What was marked "Not mine" on the import page, or restored there, since the save, as {now, was} lists of marks.
function markChange(book, saved) {
  const before = byId(saved.deleted.filter(({ id }) => id.startsWith(SKIP)));
  const now = book.deleted.filter(({ id, hidden }) => id.startsWith(SKIP)
    && (hidden === true) !== (before.get(id)?.hidden === true));
  return now.length ? { now, was: now.map(({ id }) => before.get(id) ?? null) } : null;
}

// The names matched or unmatched since the save, a line for each name and person, as {now, was} lists of records.
function matchLines(book, saved) {
  const [was, now] = [saved, book].map(one => byId(one.deleted.filter(isMatch)));
  return matchChanges(saved, book).map(({ group, name, whole, from, to, ids, flights }) => {
    const marks = ids.map(id => now.get(id)).filter(Boolean);
    return {
      kind: 'matches', list: 'deleted', id: `matches:${group}`, name, whole, from, to, flights,
      now: marks, was: marks.map(mark => was.get(mark.id) ?? null), updated: marks.map(m => m.updated).sort().at(-1),
    };
  }).filter(line => line.now.length);
}

// Every entry that is not as it was saved, the latest change first, or null if it is not known what was saved.
// A line is {key, kind, list, id, now, was, updated, rename}. `kind` is added, changed, deleted, marks, matches or pins, and `rename`
// is there on what the rename of an airport did, with the code it has now in `to` on the airport that is gone.
export function changeLines(book, saved) {
  if (!saved) return null;
  const lines = [];
  const add = line => lines.push({ ...line, key: JSON.stringify([line.list, line.id]) });
  const renamed = touchedByRename(book, saved);
  const marks = byId(book.deleted);
  for (const list of ['pilot', ...RECORD_LISTS]) {
    const before = byId(recordsOf(saved, list));
    const here = new Set();
    for (const now of recordsOf(book, list)) {
      const { id, updated } = now;
      here.add(id);
      const old = before.get(id);
      // What a merge keeps although the save lacks it is no change, and an undo cannot take it away.
      const was = list === 'pilot' && old ? withUntyped(old, now) : old;
      if (was && alike(now, was)) continue;
      const rename = list === 'airports' && renamed.has(id) && { rename: {} };
      add({ kind: was ? 'changed' : 'added', list, id, now, was, updated, ...rename });
    }
    for (const [id, was] of before) {
      // One that is missing with no record of a deletion was not deleted: another tab has saved more than this one knows of.
      if (here.has(id) || !marks.has(id)) continue;
      const to = list === 'airports' ? renamedTo(book, was)?.code : undefined;
      add({ kind: 'deleted', list, id, was, updated: marks.get(id).updated, ...(to && { rename: { to } }) });
    }
  }
  const skipped = markChange(book, saved);
  if (skipped) add({ kind: 'marks', list: 'deleted', id: 'marks', ...skipped, updated: skipped.now.map(m => m.updated).sort().at(-1) });
  for (const line of matchLines(book, saved)) add(line);
  const [pins, pinsWere] = [pinRecord(book), pinRecord(saved)];
  if (pins && !samePins(pinList(pins), pinList(pinsWere))) {
    add({ kind: 'pins', list: 'deleted', id: pins.id, now: pins, was: pinsWere, updated: pins.updated });
  }
  const date = ({ now, was }) => (now ?? was).date ?? '';
  const order = (a, b) => (a < b ? 1 : a > b ? -1 : 0);
  return lines.sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated) || order(date(a), date(b)) || order(b.key, a.key));
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// A function that says what an entry is, of the logbook or of the saved one.
export function namer(book, saved) {
  const tails = new Map([...saved.aircraft, ...book.aircraft].map(a => [a.id, a.tail]));
  return (list, record) => {
    if (list === 'pilot') return 'Pilot details';
    if (list === 'aircraft') return `Aircraft ${record.tail}`;
    if (list === 'airports') return `Airport ${[record.code, record.name].filter(Boolean).join(', ')}`;
    if (list === 'people') return `Person ${record.name}`;
    const tail = tails.get(record.aircraftId) ?? 'unknown aircraft';
    if (list === 'prior') return `Prior experience, ${[record.note, tail].filter(Boolean).join(', ')}, ${hours(record.total)} h`;
    return `${isFlight(record) ? 'Flight' : 'Correction'} ${dateText(record.date)}, ${record.from || '?'} to ${record.to || '?'}, `
      + `${tail}, ${hours(record.total)} h`;
  };
}

// A function that says what a line is about. Made once for a list, which may be long.
export function lineTitles(book, saved) {
  const name = namer(book, saved);
  const people = new Map([...saved.people, ...book.people].map(p => [p.id, p.name]));
  const who = id => people.get(id) ?? 'a person not in the logbook';
  return ({ kind, list, now, was, rename, ...line }) => {
    if (kind === 'matches') {
      const on = line.whole ? '' : ` on ${flightCount(now.length)}`;
      if (line.to !== null) return `Name “${line.name}”${on} matched to ${who(line.to)}${line.from === null ? '' : `, was ${who(line.from)}`}`;
      const still = countsAs(book, line.name, line.flights);
      return `Name “${line.name}”${on} unmatched from ${who(line.from)}${still === 'unmatched' ? ''
        : `, now ${afterOff(who(line.from), still)}`}`;
    }
    if (kind === 'pins') return 'Pinned calculators';
    if (kind === 'marks') {
      const hidden = now.filter(mark => mark.hidden === true).length;
      return [hidden && `${plural(hidden, 'imported entry', 'imported entries')} marked “Not mine”`,
        now.length > hidden && `${plural(now.length - hidden, 'imported entry', 'imported entries')} no longer marked “Not mine”`]
        .filter(Boolean).join(', ');
    }
    return name(list, now ?? was) + (rename?.to ? `, now ${rename.to}` : '');
  };
}

const isBlank = value => value === undefined || value === null || value === '' || (typeof value === 'object' && !Object.keys(value).length);
const filled = record => Object.fromEntries(Object.entries(record ?? {}).filter(([, value]) => !isBlank(value)));

// The fields of a line as [{label, before, after}]. All that an added or a deleted entry holds is on one side, less
// what was left blank.
export function lineFields({ kind, now, was }, book, saved) {
  if (kind === 'marks' || kind === 'matches') return [];
  if (kind === 'pins') return pinFields(was, now);
  return kind === 'changed' ? differences(was, now, [book, saved]) : differences(filled(was), filled(now), [book, saved]);
}

const and = names => (names.length > 2
  ? `${names.slice(0, 2).join('; ')}; and ${names.length - 2} more` : names.join('; '));

const refuse = message => { throw new Error(message); };

// Refuses because of `users`, [[list, record]] of entries that need what the undo takes away.
function refuseFor(users, what, { name, lines }) {
  if (!users.length) return;
  const listed = new Set(lines.map(({ key }) => key));
  const all = users.every(([list, { id }]) => listed.has(JSON.stringify([list, id])));
  refuse(`${what} is used by ${and(users.map(([list, record]) => name(list, record)))}. ${all
    ? `Undo ${users.length === 1 ? 'that' : 'those'} first.`
    : `${users.length === 1 ? 'That was' : 'Some of those were'} already in your last save, so this stays.`}`);
}

// The flights that would find another airport for one of their codes, or none, after `next`. One that is as it was at
// the last save may go back to the airport it had then.
function flightsLosing(book, next, saved) {
  const found = new Map();
  const loses = code => {
    if (!found.has(code)) {
      const [here, then, was] = [book, next, saved].map(one => findAirport(one.airports, code)?.id);
      found.set(code, { lost: here !== undefined && here !== then, asSaved: then === was });
    }
    return found.get(code);
  };
  const before = byId(saved.flights);
  return book.flights.filter(flight => codesOf(flight).some(code => {
    const { lost, asSaved } = loses(code);
    const old = asSaved && before.get(flight.id);
    return lost && !(old && codesOf(old).includes(code));
  }));
}

// Refuses if something that a flight or prior experience named then is no longer there, or is something else.
function checkReferences({ book, saved, name }, { now, was }) {
  const gone = (list, record) => refuse(`It needs ${name(list, record)}, which is not in the logbook now. Undo that first.`);
  const need = (list, id) => {
    const record = saved[list].find(one => one.id === id);
    if (record && !book[list].some(one => one.id === id)) gone(list, record);
  };
  need('aircraft', was.aircraftId);
  for (const role of Object.keys(ROLES)) for (const id of was[role] ?? []) need('people', id);
  const present = new Set(now ? codesOf(now) : []);
  for (const code of codesOf(was).filter(one => !present.has(one))) {
    const [then, here] = [saved, book].map(one => findAirport(one.airports, code));
    if (!then || here?.id === then.id) continue;
    if (!here) {
      if (book.airports.some(a => a.id === then.id)) refuse(`${name('airports', then)} no longer has the code ${code}, which it needs. Undo that first.`);
      gone('airports', then);
    }
    if (renamedTo(book, then)?.id !== here.id) refuse(`${code} was ${name('airports', then)}, and is ${name('airports', here)} now.`);
  }
}

// The saved value with its fields in the order that the present one has, since the record of a save does not keep it.
function inOrderOf(value, like) {
  if (value === null || typeof value !== 'object' || like === null || typeof like !== 'object') return value;
  if (Array.isArray(value)) return value.map((one, i) => inOrderOf(one, Array.isArray(like) ? like[i] ?? null : null));
  const keys = [...Object.keys(like).filter(key => Object.hasOwn(value, key)), ...Object.keys(value).filter(key => !Object.hasOwn(like, key))];
  return Object.fromEntries(keys.map(key => [key, inOrderOf(value[key], like[key] ?? null)]));
}

// The marks for a flight that goes from what `now` holds of the services to what `record` does.
function withLinkMarks(deleted, now, record) {
  let next = deleted;
  for (const service of Object.keys(IMPORT_SOURCES)) {
    const held = flight => (flight ? entriesHeld(flight, service) : [])
      .map(one => ({ id: linkId(service, record.id, one), linked: one.linked }));
    const [from, to] = [held(now), held(record)];
    if (now && same(from, to)) continue;
    for (const { id } of from.filter(one => !to.some(other => other.id === one.id))) next = withMark(next, id, true, EARLIEST, record.updated);
    // One after the other: a merge puts them in the order of these times.
    let last = record.updated;
    for (const { id, linked } of to) {
      if (!linked && next.find(mark => mark.id === id)?.removed !== true) continue;
      next = withMark(next, id, false, EARLIEST, last);
      last = next.at(-1).updated;
    }
  }
  return next;
}

function putBack(context, line) {
  const { book, saved } = context;
  const { list, id, now, was } = line;
  if (list === 'flights' || list === 'prior') checkReferences(context, line);
  const removal = book.deleted.find(mark => mark.id === id);
  const record = { ...inOrderOf(was, now ?? null), updated: after(now?.updated, was.updated, removal?.updated) };
  if (list === 'pilot') return { ...book, pilot: record };
  const records = now ? book[list].map(one => (one.id === id ? record : one)) : [...book[list], record];
  const next = { ...book, [list]: records, deleted: book.deleted.filter(mark => mark !== removal) };
  if (list === 'flights') return { ...next, deleted: withLinkMarks(next.deleted, now, record) };
  if (list !== 'airports') return next;
  const codes = [was.code, ...aliasesOf(was)].filter(code => code !== now?.code && !aliasesOf(now).includes(code));
  const taken = codes.map(code => !codesTaken(saved.airports, was, [code]) && codesTaken(book.airports, record, [code])).find(Boolean);
  if (taken) refuse(`${taken} Change that first.`);
  refuseFor(flightsLosing(book, next, saved).map(f => ['flights', f]), `A code of ${context.name('airports', now ?? was)}`, context);
  return withCodeMarks(book, next, EARLIEST);
}

function undoMarks({ book }, { now, was }) {
  const before = new Map(now.map(({ id }, i) => [id, was[i]?.hidden === true]));
  return { ...book, deleted: book.deleted.map(mark => (before.has(mark.id)
    ? { ...mark, updated: after(mark.updated), hidden: before.get(mark.id) } : mark)) };
}

// Each name says again what it did at the save, in a record later than the one undone.
function undoMatches({ book }, { now, was }) {
  const set = new Map(now.map((mark, i) => {
    const old = was[i];
    return [mark.id, { ...(saidBy(old) === null ? { ...mark, removed: true } : old), updated: after(mark.updated, old?.updated) }];
  }));
  return { ...book, deleted: book.deleted.map(mark => set.get(mark.id) ?? mark) };
}

// Where there were none, none are pinned, in a record later than the one undone.
function undoPins({ book }, { now, was }) {
  return withPins(book, { ids: pinList(was), updated: after(now.updated, was?.updated) });
}

// Whether the undo holds, and touches nothing else, once stored and then merged with the copies that are known to be
// about: the one with the change, and the one last saved.
function holds({ book, saved }, { kind, list, id, now, was }, next) {
  const stored = merge(book, next);
  const kept = { ...book, ...saved };
  const undone = result => {
    if (kind === 'pins') return samePins(pinList(pinRecord(result)), pinList(was));
    if (kind === 'matches') {
      const marks = byId(result.deleted);
      return now.every((mark, i) => saidBy(marks.get(mark.id)) === saidBy(was[i]));
    }
    if (kind === 'marks') {
      const marks = byId(result.deleted);
      return now.every((mark, i) => (marks.get(mark.id)?.hidden === true) === (was[i]?.hidden === true));
    }
    const record = recordsOf(result, list).find(one => one.id === id);
    return kind === 'added' ? !record : !!record && alike(record, was);
  };
  const othersStand = result => ['pilot', ...RECORD_LISTS].every(one => {
    const others = records => records.filter(record => one !== list || record.id !== id);
    const [here, there] = [others(recordsOf(book, one)), byId(others(recordsOf(result, one)))];
    return here.length === there.size && here.every(record => there.has(record.id) && same(record, there.get(record.id)));
  });
  const withChange = [stored, merge(stored.book, book), merge(book, stored.book)];
  return withChange.every(result => !result.conflicts.length && undone(result.book) && othersStand(result.book))
    && [merge(stored.book, kept), merge(kept, stored.book)].every(result => undone(result.book));
}

const RENAMED = 'This belongs to the rename of an airport, which cannot be undone here. The Help page on airports has the steps.';

const SHARED = {
  aircraft: 'A new aircraft stays: another device may already use it, and one that nothing uses does no harm.',
  airports: 'A new airport stays: another device may already use it, and one that nothing uses does no harm.',
  people: 'A new person stays: another device may already use them, and one that nothing uses does no harm.',
};

// Why a line has no undo at all, or null. An aircraft, airport or person has the same ID on every device that added it,
// so a deletion here would take away the one that a flight logged elsewhere needs.
export function stays({ kind, list, rename }) {
  if (rename) return RENAMED;
  return kind === 'added' ? SHARED[list] ?? null : null;
}

// The flights that the undo of a line would leave in the logbook twice, perhaps, by name. Those that may be so now are
// not told.
export function wouldDouble(book, { list, kind, now, was }, saved) {
  if (list !== 'flights' || kind === 'added') return [];
  const name = namer(book, saved);
  const double = (one, other) => possibleDuplicates([one, other], book.airports).length > 0;
  return book.flights.filter(one => one.id !== was.id && (one.date === was.date || (one.imported && was.imported))
    && double(was, one) && !(now && double(now, one))).map(one => name('flights', one));
}

// `book`, the logbook as stored at this moment, with the change of `shown` undone: a line as the pilot saw it. Throws
// the reason if it cannot be done, or not completely. Then nothing is to be changed.
export function undoChange(book, saved, shown) {
  const lines = changeLines(book, saved);
  if (!lines) refuse('What was last saved is not known, so nothing can be undone.');
  const line = lines.find(({ key }) => key === shown.key);
  if (!line || line.kind !== shown.kind || !same(line.now ?? null, shown.now ?? null) || !same(line.was ?? null, shown.was ?? null)) {
    refuse('This is not as it was shown: it was changed or saved in another tab or by a merge meanwhile. Nothing was undone. Look at the list again.');
  }
  const why = stays(line);
  if (why) refuse(why);
  const context = { book, saved, lines, name: namer(book, saved) };
  const next = { added: ({ book: from }, { id }) => remove(from, id, EARLIEST), changed: putBack, deleted: putBack, marks: undoMarks, matches: undoMatches, pins: undoPins }[line.kind](context, line);
  if (!holds(context, line, next)) {
    refuse('This cannot be undone completely: a merge with a copy that has the change would bring some of it back, or something else '
      + 'would change with it. Nothing was undone. Edit the entry instead.');
  }
  return next;
}
