// What a save wrote over in the file that was not there at the last save, and what the next one will write over in a file
// that was opened. Pure functions.
// A save writes over what the pilot changed, and that is no news. But the file may hold something else than it did when
// it was last saved or opened here, and this device's change may be the newer one. Without this nobody would be told.

import { same } from './merge.js';
import { LISTS } from './model.js';
import { pinFields, pinList, pinRecord, samePins } from './pinsync.js';
import { afterOff, countsAs, flightCount, isMatch, matchChanges, saidBy } from './people.js';
import { alike, namer } from './undo.js';
import { differences } from './view.js';

const RECORD_LISTS = LISTS.filter(list => list !== 'deleted');
const recordsOf = (book, list) => (list === 'pilot' ? [book.pilot] : book[list]);
const byId = records => new Map(records.map(record => [record.id, record]));

// The names that the file said otherwise of, where this device's record is the newer, as entries written over.
function matchedOver(book, file, mine, saved) {
  const marks = one => byId((one?.deleted ?? []).filter(isMatch));
  const [was, now, own, known] = [file, book, mine, saved].map(marks);
  const ids = [...was.keys()].filter(id => {
    const [old, next] = [was.get(id), now.get(id)];
    return next && saidBy(next) !== saidBy(old) && !(known.has(id) && saidBy(known.get(id)) === saidBy(old))
      && next.updated === own.get(id)?.updated && Date.parse(old.updated) < Date.parse(next.updated);
  });
  const people = new Map([...file.people, ...book.people].map(p => [p.id, p.name]));
  const pick = from => ({ deleted: ids.map(id => from.get(id)) });
  return matchChanges(pick(was), pick(now)).map(({ name, from, to, flights }) => {
    const said = id => (id === null ? 'unmatched' : people.get(id) ?? 'a person not in the logbook');
    return {
      title: `Name “${name}”${flights ? ` on ${flightCount(flights.length)}` : ''}`,
      fields: [{ label: 'Person', before: said(from), after: to === null ? afterOff(said(from), countsAs(book, name, flights)) : said(to) }],
    };
  });
}

// The same for the pinned calculators.
function pinsOver(book, file, mine, saved) {
  const [was, now, own, known] = [file, book, mine, saved].map(pinRecord);
  if (!was || !now || samePins(pinList(was), pinList(now)) || (known && samePins(pinList(was), pinList(known)))) return [];
  if (now.updated !== own?.updated || !(Date.parse(was.updated) < Date.parse(now.updated))) return [];
  return [{ title: 'Pinned calculators', fields: pinFields(was, now) }];
}

// `book` is what was written and `seen` the logbooks that the file held before, `mine` this device's logbook, and
// `saved` the entries last saved there, or null if that is not known. Returns {replaced: [{title, fields}], removed:
// [title], restored: [title]}: the file's entries that `mine` was newer than, and those deleted in the file that `mine`
// changed later.
export function overwritten({ book, seen = [] }, mine, saved) {
  const replaced = new Map();
  const removed = new Set();
  const restored = new Set();
  const knownGone = new Set((saved?.deleted ?? []).map(({ id }) => id));
  for (const list of seen.length ? ['pilot', ...RECORD_LISTS] : []) {
    const [written, own, known] = [book, mine, saved].map(one => byId(one ? recordsOf(one, list) : []));
    const deleted = new Set(mine.deleted.map(({ id }) => id));
    for (const file of seen) {
      const name = namer(book, file);
      for (const was of recordsOf(file, list)) {
        const now = written.get(was.id);
        if ((now && same(was, now)) || (known.has(was.id) && alike(was, known.get(was.id)))) continue;
        if (!now) {
          if (deleted.has(was.id)) removed.add(name(list, was));
        // Else another copy was newer than both.
        } else if (now.updated === own.get(was.id)?.updated && Date.parse(was.updated) < Date.parse(now.updated)) {
          const fields = differences(was, now, [book, file]);
          if (fields.length) replaced.set(JSON.stringify([was.id, fields]), { title: name(list, now), fields });
        }
      }
      const there = byId(recordsOf(file, list));
      for (const { id, updated } of file.deleted) {
        const now = written.get(id);
        if (!now || there.has(id) || knownGone.has(id)) continue;
        if (now.updated === own.get(id)?.updated && Date.parse(updated) < Date.parse(now.updated)) restored.add(name(list, now));
      }
    }
  }
  for (const file of seen) {
    for (const one of [...matchedOver(book, file, mine, saved), ...pinsOver(book, file, mine, saved)]) {
      replaced.set(JSON.stringify(one), one);
    }
  }
  return { replaced: [...replaced.values()], removed: [...removed], restored: [...restored] };
}

// The same for opened files, [{name, book}], that were merged into `mine` and gave `book`: what each has that is not in
// `book`, because this device's change is newer. Only the files with any, as [{name, replaced, removed, restored}]. To be
// asked with what was saved before the opening is recorded as the last save.
export const keptOver = (book, files, mine, saved) => files
  .map(({ name, book: inFile }) => ({ name, ...overwritten({ book, seen: [inFile] }, mine, saved) }))
  .filter(({ replaced, removed, restored }) => replaced.length || removed.length || restored.length);
