// The invented logbook that comes with the app, for trying it out. No DOM.

import { parseBook } from './model.js';
import { serialize } from './files.js';

// Fixed, so that two devices that load it hold the same logbook.
export const SAMPLE_BOOK_ID = '77cbde80-0880-40ac-b0db-7e1dbe68bf05';
const FILE = 'data/sample-logbook.json';

export const isSample = book => book?.bookId === SAMPLE_BOOK_ID;

async function fetchSample(fetch) {
  try {
    const response = await fetch(FILE);
    if (!response.ok) throw new Error('The file is not there.');
    const book = parseBook(await response.text());
    if (!isSample(book)) throw new Error('The file is not the sample logbook.');
    return book;
  } catch (error) {
    throw new Error(`The sample data could not be loaded. ${error.message}`);
  }
}

// Stores the sample only if this device has no logbook, looked at in the same step as the write: it
// never replaces one and is never merged into one. Resolves to whether the sample is what is stored.
export async function loadSample(store, fetch = globalThis.fetch) {
  const sample = await fetchSample(fetch);
  return serialize(await store.start(sample)) === serialize(sample);
}
