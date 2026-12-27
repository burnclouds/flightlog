// What a save wrote over in the file that was not there at the last save. Pure functions.
// A save writes over what the pilot changed, and that is no news. But the file may hold something else than it did when
// it was last saved or opened here, and this device's change may be the newer one. Without this nobody would be told.

import { same } from './merge.js';
import { LISTS } from './model.js';
import { alike, namer } from './undo.js';
import { differences } from './view.js';

const RECORD_LISTS = LISTS.filter(list => list !== 'deleted');
const recordsOf = (book, list) => (list === 'pilot' ? [book.pilot] : book[list]);
const byId = records => new Map(records.map(record => [record.id, record]));

// `book` is what was written and `seen` the logbooks that the file held before, `mine` this device's logbook, and
// `saved` the entries last saved there, or null if that is not known. Returns {replaced: [{title, fields}], removed:
// [title]}, of the file's entries that `mine` was newer than.
export function overwritten({ book, seen = [] }, mine, saved) {
  const replaced = new Map();
  const removed = new Set();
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
    }
  }
  return { replaced: [...replaced.values()], removed: [...removed] };
}
