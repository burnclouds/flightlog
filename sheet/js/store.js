// The copy of the logbook kept on this device. No DOM.
// A save is a merge with what is already stored, so it never stores less.

import { parseBook, sharedFolder, LISTS } from './model.js';
import { merge, withOptions } from './merge.js';
import { serialize } from './files.js';

const BOOK = 'book';
// What is known to be in a file: a signature for every entry of the last export.
const EXPORTED = 'exported';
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

export async function openStore(backend = indexedDBBackend()) {
  let baseline = await backend.get(EXPORTED);

  return {
    // null means nothing is stored yet. Unreadable data throws.
    async load() {
      // Another tab may have saved or shared since this one looked.
      baseline = await backend.get(EXPORTED);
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
      // The change is already written. An older export record only counts more as unshared.
      try {
        baseline = await backend.get(EXPORTED);
      } catch {
        // Keep the one in hand.
      }
      return result;
    },

    // Takes the logbook and the record of exports off this device, if the logbook is still `shown`.
    async remove(shown) {
      await backend.discard([BOOK, EXPORTED, DRIVE_CHECKS], text => {
        if (text !== undefined && signature(parseBook(text)) !== signature(shown)) {
          throw new Error('The logbook on this device has changed since, so nothing was removed. Look again.');
        }
      });
      baseline = undefined;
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

    // Whether any file is known to hold this logbook.
    hasExport: () => baseline !== undefined,

    // `book` is exactly what a file now holds: just saved, shared or opened.
    async markExported(book) {
      const exported = parseBook(serialize(book));
      const next = Object.fromEntries(entries(exported).map(([name, record]) => [name, signature(record)]));
      await backend.update(EXPORTED, () => next);
      baseline = next;
    },

    // Entries not known to be in a file as they are now.
    unsharedCount(book) {
      return entries(book).filter(([name, record]) => (
        baseline
          ? baseline[name] !== signature(record)
          : name !== 'pilot' || Date.parse(record.updated) !== 0
      )).length;
    },
  };
}
