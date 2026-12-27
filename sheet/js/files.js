// Opening, saving and sharing the logbook file. Everything the browser provides
// comes in through `env`, so this runs in Node.

import { parseBook } from './model.js';
import { merge, withOptions } from './merge.js';

export function shareName(date) {
  const two = n => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}`;
  const time = `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  return `logbook-phone-${day}-${time}.json.txt`;
}

// A file made by Share. It is for merging in, never for saving over.
export const isPhoneCopy = name => /^logbook-phone-/i.test(name ?? '');

// Throws rather than produce a file that could not be opened again.
export function serialize(book) {
  const text = `${JSON.stringify(book, null, 2)}\n`;
  parseBook(text);
  return text;
}

export function canSaveOver(env = globalThis) {
  return typeof env.showOpenFilePicker === 'function' && typeof env.showSaveFilePicker === 'function';
}

// Resolves to an empty list if the user cancels.
function chooseFiles(env, multiple) {
  return new Promise(resolve => {
    const input = env.document.createElement('input');
    // No `accept` filter: phones may grey out .json.txt files.
    input.type = 'file';
    input.multiple = multiple;
    input.style.display = 'none';
    const finish = files => {
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => finish([...input.files]));
    input.addEventListener('cancel', () => finish([]));
    env.document.body.append(input);
    input.click();
  });
}

// Resolves to {book, handle, name}, or null if the user cancels.
export async function openBook(env = globalThis) {
  let handle = null;
  let file;
  if (canSaveOver(env)) {
    try {
      [handle] = await env.showOpenFilePicker();
    } catch (error) {
      if (error.name === 'AbortError') return null;
      throw error;
    }
    file = await handle.getFile();
  } else {
    [file] = await chooseFiles(env, false);
    if (!file) return null;
  }
  return { book: parseBook(await file.text()), handle, name: file.name };
}

// Several files at once. A refused file does not stop the others.
export async function openBooks(env = globalThis) {
  const files = await chooseFiles(env, true);
  return Promise.all(files.map(async file => {
    try {
      return { name: file.name, book: parseBook(await file.text()) };
    } catch (error) {
      return { name: file.name, error: error.message };
    }
  }));
}

export function download(env, name, text, type) {
  const url = env.URL.createObjectURL(new env.Blob([text], { type }));
  const link = env.document.createElement('a');
  link.href = url;
  link.download = name;
  env.document.body.append(link);
  link.click();
  link.remove();
  // Not at once: some browsers read the URL after click() returns.
  env.setTimeout(() => env.URL.revokeObjectURL(url), 60000);
}

const unchanged = book => ({ book, added: 0, replaced: [], removed: 0, conflicts: [], stripped: [], dropped: [] });

// What to write over a file holding `text`, and what that file changes for the app.
export function combine(book, text) {
  if (text === '') return unchanged(book);
  const fileBook = parseBook(text);
  // Checked here because merge lets a blank book take another book's ID.
  if (fileBook.bookId !== book.bookId) {
    throw new Error('The file is a different logbook, so it was not saved over.');
  }
  // The file goes first, so on a tie its version stays in the file.
  const written = merge(fileBook, book);
  const { added, replaced, removed, conflicts, stripped, dropped } = merge(book, fileBook);
  const find = (source, id) => (id === 'pilot' ? source.pilot
    : [source.aircraft, source.airports, source.people, source.flights, source.prior]
      .flat().find(record => record.id === id));
  return {
    // A blank file would otherwise take the other side's options.
    book: withOptions(written.book, fileBook),
    added,
    replaced,
    removed,
    stripped,
    dropped,
    conflicts: conflicts.map(({ id }) => ({ id, kept: find(written.book, id), dropped: find(book, id) })),
  };
}

async function writeOver(book, handle) {
  // Asked first, while the click that started the save still counts.
  let permission = 'granted';
  if (handle.requestPermission) {
    permission = await handle.requestPermission({ mode: 'readwrite' }).catch(() => 'denied');
  }
  if (permission !== 'granted') {
    throw new Error('Saving over the file was not allowed, so nothing was saved.');
  }
  let text;
  try {
    text = await (await handle.getFile()).text();
  } catch {
    throw new Error('The file could not be read, so it was not saved over.');
  }
  const result = combine(book, text);
  const output = serialize(result.book);
  let writable;
  try {
    writable = await handle.createWritable();
    await writable.write(output);
    await writable.close();
  } catch {
    await writable?.abort().catch(() => {});
    throw new Error('The file could not be written, so nothing was saved.');
  }
  return { ...result, how: 'written' };
}

// One save at a time, so that a second one rereads what the first wrote.
let saving = Promise.resolve();

export function saveBook(book, handle, env = globalThis, name = 'logbook.json') {
  const save = async () => {
    // A copy, so that edits made during the save do not slip into half of it.
    const copy = parseBook(serialize(book));
    if (handle) return writeOver(copy, handle);
    download(env, name, serialize(copy), 'application/json');
    return { ...unchanged(copy), how: 'downloaded' };
  };
  const result = saving.then(save);
  saving = result.catch(() => {});
  return result;
}

// 'shared', 'downloaded', or false if the user cancelled.
export async function shareBook(book, env = globalThis) {
  const name = shareName(new Date());
  const text = serialize(book);
  const file = new env.File([text], name, { type: 'text/plain' });
  const { navigator } = env;
  // Nothing may be awaited before share(), or the browser refuses it.
  if (navigator?.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
    } catch (error) {
      if (error.name === 'AbortError') return false;
      throw new Error('The logbook could not be shared. Use Save instead.');
    }
    return 'shared';
  }
  download(env, name, text, 'text/plain');
  return 'downloaded';
}
