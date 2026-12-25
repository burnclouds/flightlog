// The half-typed new flight, kept so that a reload or a killed tab does not lose it. It is not a
// flight: nothing counts it or writes it to a file. `storage` returns a Web Storage object; both
// that and every use of it may fail, and then there is simply no draft.

import { sharedFolder } from './model.js';

// One for all the versions, like the logbook; other pages share this web address.
const key = () => {
  const folder = sharedFolder();
  return folder ? `flightlog-shared-draft:${folder}` : 'flightlog-shared-draft';
};

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string';

function parse(text) {
  const draft = JSON.parse(text);
  const usable = isObject(draft) && isText(draft.bookId) && isText(draft.flightId) && isObject(draft.values)
    && Object.values(draft.values).every(v => isText(v) || (Array.isArray(v) && v.every(isText)))
    && isObject(draft.added)
    && ['aircraft', 'airports', 'people'].every(list => Array.isArray(draft.added[list])
      && draft.added[list].every(r => isObject(r) && isText(r.id)));
  return usable ? draft : null;
}

export function writeDraft(storage, draft) {
  try {
    storage().setItem(key(), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

// Whether the stored draft is still `text`, the JSON a form last wrote or restored. There is one
// draft, so another tab or version may have written over it.
export function holdsDraft(storage, text) {
  try {
    return storage().getItem(key()) === text;
  } catch {
    return false;
  }
}

// Removes the draft only if it is the one for this flight: another tab may have its own.
export function clearDraft(storage, flightId) {
  try {
    if (JSON.parse(storage().getItem(key()))?.flightId === flightId) storage().removeItem(key());
  } catch {
    // Nothing that can be done, and nothing lost.
  }
}

export function readDraft(storage, book) {
  try {
    const draft = parse(storage().getItem(key()));
    if (!draft || draft.bookId !== book.bookId) return null;
    // Saved, but the tab went before the draft could be cleared.
    if (book.flights.some(f => f.id === draft.flightId)) {
      clearDraft(storage, draft.flightId);
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

// For removing the logbook from the device, whichever flight the draft is for.
export function discardAllDrafts(storage) {
  try {
    storage().removeItem(key());
  } catch {
    // Storage that refuses holds no draft.
  }
}
