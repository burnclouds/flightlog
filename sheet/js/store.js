// The copy of the logbook kept on this device. No DOM.
// A save is a merge with what is already stored, so it never stores less.

import { parseBook, sharedFolder, LISTS } from './model.js';
import { merge, withOptions } from './merge.js';
import { serialize } from './files.js';
import { changeLines } from './undo.js';

const BOOK = 'book';
// What is known to be in a file on this device: a signature for every entry of the last one saved or opened.
// An earlier version also wrote its saves to Drive here, so it proves nothing about Drive. This one writes only of files
// on this device, and says so with an entry that the earlier ones pass over and do not write.
const EXPORTED = 'exported';
const ON_DEVICE = 'device';
// The same for Google Drive: {file, bookId, entries}, true of that one file and logbook only.
const IN_DRIVE = 'exported-drive';
// Saves into Google Drive still to be checked, or to be merged back. See drivebook.js.
const DRIVE_CHECKS = 'drive-checks';

// The same text for the same content, whatever the key order.
const signature = value => JSON.stringify(value, (key, v) => (
  v !== null && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
    : v
));

// Every entry of a book, the pilot included, as [name, record].
const entries = book => [
  ['pilot', book.pilot],
  ...LISTS.flatMap(list => book[list].map(record => [JSON.stringify([list, record.id]), record])),
];

// The entries of `book` that `known`, a record of what was saved, does not hold as they are now.
const missing = (book, known) => entries(book).filter(([name, record]) => (
  known ? known[name] !== signature(record) : name !== 'pilot' || Date.parse(record.updated) !== 0));

// Whether two records of a save, of names and texts, are the same.
function sameEntries(a, b) {
  if (!a || !b) return a === b;
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every(name => a[name] === b[name]);
}

// The marks of keep.js in the `deleted` list, which say more than that an entry is gone.
const IS_MARK = /^(code|renamed|carried|link|skip|match|pins):/;

export function memoryBackend() {
  const values = new Map();
  return {
    async get(key) {
      return structuredClone(values.get(key));
    },
    // `change` is synchronous, so nothing can come between the read and the write.
    async update(key, change) {
      const value = change(structuredClone(values.get(key)));
      values.set(key, structuredClone(value));
      return value;
    },
    // Deletes every key, unless `check`, given the first one's value, throws.
    async discard(keys, check) {
      check(structuredClone(values.get(keys[0])));
      for (const key of keys) values.delete(key);
    },
  };
}

export function indexedDBBackend(factory = globalThis.indexedDB, folder = sharedFolder()) {
  let opening;
  const open = () => {
    opening ??= new Promise((resolve, reject) => {
      const request = factory.open(folder ? `flightlog-shared:${folder}` : 'flightlog-shared', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('kv');
      request.onsuccess = () => {
        const db = request.result;
        // Either way this connection is finished, and the next use opens another.
        db.onclose = () => { opening = undefined; };
        db.onversionchange = () => {
          db.close();
          opening = undefined;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch(error => {
      opening = undefined;
      throw error;
    });
    return opening;
  };

  // Settles only when the transaction has finished. Strict durability asks the browser
  // to flush to disk first: this may be the only copy.
  async function run(mode, work) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('kv', mode, { durability: 'strict' });
      let result;
      let failure;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(failure ?? transaction.error);
      const store = transaction.objectStore('kv');
      work(store, value => { result = value; }, error => {
        failure = error;
        transaction.abort();
      });
    });
  }

  return {
    get(key) {
      return run('readonly', (store, done) => {
        const request = store.get(key);
        request.onsuccess = () => done(request.result);
      });
    },
    discard(keys, check) {
      return run('readwrite', (store, done, fail) => {
        const request = store.get(keys[0]);
        request.onsuccess = () => {
          try {
            check(request.result);
            for (const key of keys) store.delete(key);
          } catch (error) {
            fail(error);
          }
        };
      });
    },
    // Read and write in one transaction, so another tab cannot write in between.
    update(key, change) {
      return run('readwrite', (store, done, fail) => {
        const request = store.get(key);
        request.onsuccess = () => {
          try {
            const value = change(request.result);
            store.put(value, key);
            done(value);
          } catch (error) {
            fail(error);
          }
        };
      });
    },
  };
}

// A place that saves go to is `{drive: file ID}` for a file in Google Drive, with null for none remembered, or
// left out for files on this device. What is known to be in one says nothing about the other.
// `driveFile` gives the file in Drive that this device remembers for the logbook, if there is one.
export async function openStore(backend = indexedDBBackend(), { driveFile = () => null } = {}) {
  let onDevice;
  let inDrive;

  async function readRecords() {
    // Asked for together, so that a record written meanwhile is not covered by an older one. Both or neither, should
    // reading fail.
    const [device, drive] = await Promise.all([backend.get(EXPORTED), backend.get(IN_DRIVE)]);
    // The one in hand is kept if it is the same, and with it what was worked out from it.
    if (!sameEntries(device, onDevice)) onDevice = device;
    if (!(drive && inDrive && drive.file === inDrive.file && drive.bookId === inDrive.bookId && sameEntries(drive.entries, inDrive.entries))) inDrive = drive;
  }
  await readRecords();

  // The entries last saved to a place, or undefined if nothing is known of it.
  function savedTo(place, book) {
    if (!place) {
      // Where Drive has been used, a record of an earlier version may be of a save to it.
      const mayBeDrive = onDevice && !onDevice[ON_DEVICE] && (inDrive || driveFile());
      return mayBeDrive ? undefined : onDevice;
    }
    const known = inDrive && place.drive && inDrive.file === place.drive && (!book || inDrive.bookId === book.bookId);
    return known ? inDrive.entries : undefined;
  }

  // What was saved as entries again: {pilot, aircraft, …, deleted}. Read once for each record of a save, which is never
  // changed, and not to be changed by whoever gets it.
  const read = new WeakMap();
  function entriesOf(known) {
    if (!known) return null;
    if (!read.has(known)) {
      const saved = Object.fromEntries(LISTS.map(list => [list, []]));
      for (const [name, text] of Object.entries(known)) {
        if (name === ON_DEVICE) continue;
        if (name === 'pilot') saved.pilot = JSON.parse(text);
        else saved[JSON.parse(name)[0]].push(JSON.parse(text));
      }
      read.set(known, saved);
    }
    return read.get(known);
  }

  // What differs from a record of a save, as {lines, ids, rest}: the lines of undo.js; every entry and mark that is not
  // as it was saved, as a Map of its ID to 'line', 'entry' or 'mark'; and whether there is something with no line. That
  // is what was undone or removed: a copy may still have it, so it is to be saved too. The marks of keep.js go with a
  // line, if there is any.
  // The header asks at every drawing, and a logbook in hand is never changed, only replaced.
  const compared = new WeakMap();
  function compare(book, known) {
    if (!compared.has(book)) compared.set(book, new WeakMap());
    const results = compared.get(book);
    if (!results.has(known)) {
      const lines = changeLines(book, entriesOf(known));
      const ids = new Map(lines.map(({ id }) => [id, 'line']));
      for (const [name] of missing(book, known)) {
        const [list, id] = name === 'pilot' ? [name, name] : JSON.parse(name);
        const mark = list === 'deleted' && IS_MARK.test(id);
        if (!ids.has(id)) ids.set(id, mark ? 'mark' : 'entry');
      }
      const kinds = [...ids.values()];
      results.set(known, { lines, ids, rest: kinds.includes('entry') || (!lines.length && kinds.length > 0) });
    }
    return results.get(known);
  }

  return {
    // Looks again at what is known to be saved: another tab may have saved since.
    readRecords,

    // null means nothing is stored yet. Unreadable data throws.
    async load() {
      await readRecords();
      const text = await backend.get(BOOK);
      return text === undefined ? null : parseBook(text);
    },

    // Stores `book` if there is no logbook yet. One stored meanwhile by another tab or version stands:
    // merging a second new book into an empty first one would change its ID. Returns what is stored.
    async start(book) {
      const fresh = serialize(book);
      return parseBook(await backend.update(BOOK, text => text ?? fresh));
    },

    // Returns merge's result; its `book` is what is now stored. With `fromFile`, `book` is what the
    // logbook file holds, so its options replace the ones stored here.
    async save(book, { fromFile = false } = {}) {
      const incoming = parseBook(serialize(book));
      let result;
      await backend.update(BOOK, text => {
        result = text === undefined
          ? { book: incoming, added: 0, replaced: [], removed: 0, conflicts: [], stripped: [], dropped: [] }
          : merge(parseBook(text), incoming);
        if (fromFile) result.book = withOptions(result.book, incoming);
        return serialize(result.book);
      });
      return result;
    },

    // Applies `edit` to the book as stored at this moment, not as this tab last saw it.
    // `edit` is synchronous and returns the new book, or null to change nothing.
    // The result is merged with what was there, so only a recorded deletion removes an entry.
    async change(edit) {
      let result;
      await backend.update(BOOK, text => {
        if (text === undefined) throw new Error('There is no logbook on this device to change.');
        const stored = parseBook(text);
        const next = edit(parseBook(text));
        result = next === null
          ? { book: stored, added: 0, replaced: [], removed: 0, conflicts: [], stripped: [], dropped: [] }
          : merge(stored, parseBook(serialize(next)));
        // A conflict keeps the stored version, so the edit would be lost without a word.
        if (result.conflicts.length) {
          throw new Error('It clashes with what is already stored, so it was not kept. Try again.');
        }
        return next === null ? text : serialize(result.book);
      });
      // The change is already written. Older records only count more as unshared.
      try {
        await readRecords();
      } catch {
        // Keep the ones in hand.
      }
      return result;
    },

    // Takes the logbook and the records of what was saved off this device, if the logbook is still `shown`.
    async remove(shown) {
      await backend.discard([BOOK, EXPORTED, IN_DRIVE, DRIVE_CHECKS], text => {
        if (text !== undefined && signature(parseBook(text)) !== signature(shown)) {
          throw new Error('The logbook on this device has changed since, so nothing was removed. Look again.');
        }
      });
      onDevice = undefined;
      inDrive = undefined;
    },

    // Shared by every tab and version. A check is {file, bookId, revision, …}; add() gives it a key.
    driveChecks: {
      async list(file, bookId) {
        return (await backend.get(DRIVE_CHECKS) ?? []).filter(c => c.file === file && c.bookId === bookId);
      },
      async add(check) {
        const key = crypto.randomUUID();
        await backend.update(DRIVE_CHECKS, (all = []) => [...all, { ...check, key }]);
        return key;
      },
      async drop(keys) {
        if (keys.length) await backend.update(DRIVE_CHECKS, (all = []) => all.filter(c => !keys.includes(c.key)));
      },
    },

    // Whether a file in that place is known to hold this logbook.
    hasExport: place => savedTo(place) !== undefined,

    // `book` is exactly what a file in that place now holds: just saved or opened.
    async markExported(book, place) {
      const exported = parseBook(serialize(book));
      const next = Object.fromEntries(entries(exported).map(([name, record]) => [name, signature(record)]));
      if (place) {
        const record = { file: place.drive, bookId: exported.bookId, entries: next };
        await backend.update(IN_DRIVE, () => record);
        inDrive = record;
      } else {
        const record = { ...next, [ON_DEVICE]: true };
        await backend.update(EXPORTED, () => record);
        onDevice = record;
      }
    },

    // Entries not known to be in that place as they are now.
    unsharedCount: (book, place) => missing(book, savedTo(place, book)).length,

    // What a save to that place would write, as {lines, count, rest}: `lines` are those of undo.js, or null if nothing
    // is known of the place, and then every entry counts. `rest` says that something was undone or removed that has no
    // line, and all of that counts as one more.
    unsaved(book, place) {
      const known = savedTo(place, book);
      if (!known) return { lines: null, count: missing(book, known).length, rest: false };
      const { lines, rest } = compare(book, known);
      return { lines, count: lines.length + (rest ? 1 : 0), rest };
    },

    // Changes not known to be in any file, on this device or in Drive, counted in the same way.
    inNoFile(book) {
      const places = [onDevice, inDrive?.bookId === book.bookId ? inDrive.entries : undefined].filter(Boolean)
        .map(known => compare(book, known).ids);
      if (!places.length) return missing(book, undefined).length;
      const kinds = [...places[0].keys()].filter(id => places.every(ids => ids.has(id)))
        .map(id => (places.some(ids => ids.get(id) === 'line') ? 'line' : places[0].get(id)));
      const lines = kinds.filter(kind => kind === 'line').length;
      return lines + (kinds.includes('entry') || (!lines && kinds.length) ? 1 : 0);
    },

    // The entries as last saved to that place: {pilot, aircraft, …, deleted}, or null if nothing is known of it.
    // null does not mean that nothing was saved there: a record from before Drive had its own does not say.
    lastSaved: (book, place) => entriesOf(savedTo(place, book)),
  };
}
