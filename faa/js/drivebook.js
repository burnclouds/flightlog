// A logbook in Google Drive: opening it, saving into it, and remembering which file it was. No DOM.
// Every save rereads the file and merges, as saving over a local file does, and writes only if the file
// is still as it was read (If-Match). In case Google does not honor that, each write is also checked
// against the file's revisions. `checks` (store.driveChecks) holds what is still to be checked or merged,
// so that a failure, a reload or another version of the app does not lose sight of it.

import { DriveError } from './drive.js';
import { combine, isPhoneCopy, serialize } from './files.js';
import { merge } from './merge.js';
import { parseBook, sharedFolder } from './model.js';

const TRIES = 4;
const PIN_EVERY = 30 * 24 * 60 * 60 * 1000;

const pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });

// Runs `work` again if the file changed under it.
async function whileChanging(work, wait) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (error.kind !== 'changed') throw error;
      if (attempt === TRIES) throw new DriveError('changing');
    }
    // Uneven, so that two devices do not keep meeting.
    await wait(attempt * (300 + Math.random() * 700));
  }
}

// Resolves to {book, id, name}, or null if the person cancels. `choose` shows the files and resolves to
// an ID or null. It is asked if there is no `last` file, or that one can no longer be had.
export async function openFromDrive(drive, last, { choose, wait = pause }) {
  const get = async id => {
    const { head, text } = await whileChanging(() => drive.read(id), wait);
    return { book: parseBook(text), id, name: head.name };
  };
  await drive.connect();
  if (last) {
    try {
      return await get(last.id);
    } catch (error) {
      if (!['missing', 'refused'].includes(error.kind)) throw error;
    }
  }
  const id = await choose(await drive.list());
  return id === null ? null : get(id);
}

// Drive drops old versions after 30 days, or 100 newer ones, unless told to keep them.
async function keepVersion(drive, id, revision, revisions, now) {
  const kept = revisions.filter(r => r.pinned).map(r => Date.parse(r.modifiedDate) || 0);
  if (now() - Math.max(0, ...kept) > PIN_EVERY) await drive.pin(id, revision);
}

// The revisions between two others: {list, found}. No `list` if it could not be had, and no `found` if
// it lacks either of the two, as it may for a moment after a save.
async function between(drive, id, from, to, tries, wait) {
  for (let attempt = 1; ; attempt += 1) {
    let list;
    try {
      list = await drive.revisions(id);
    } catch {
      return {};
    }
    const start = list.findIndex(r => r.id === from);
    const end = list.findIndex(r => r.id === to);
    if (start >= 0 && end >= start) return { list, found: list.slice(start + 1, end) };
    if (attempt === tries) return { list };
    await wait(1000);
  }
}

// Failures that may pass; after the last three a write may have been made all the same.
const PASSING = ['signin', 'offline', 'busy', 'cancelled'];
const MAYBE_WRITTEN = PASSING.slice(1);
// Whatever a write of ours went over comes right after the revision it was based on.
const MOST_TO_MERGE = 10;

// Merges `book` into the Drive file and writes it there. Returns what saveBook returns for a local
// file, with
//   file       {id, name}
//   pinned     false if Google would not keep the version
//   unchecked  true if it could not be seen whether the save went over someone else's
//   unmerged   revisions it went over that could not be merged: [{revision, date, why}]
//   seen       every logbook that it wrote over, for overwritten.js
// An error has `replaced`, the revisions gone over that are still to be merged, if there are any, and `sent`, the
// {book, stripped, dropped, seen} of the last write that was made or may have been.
export async function saveToDrive(drive, id, book, { checks, wait = pause, now = Date.now }) {
  // A copy, so that edits made during the save do not slip into half of it.
  const copy = parseBook(serialize(book));
  const text = serialize(copy);
  const owner = { file: id, bookId: copy.bookId };
  const list = async after => (await checks.list(id, copy.bookId)).filter(c => Boolean(c.after) === after);
  // Kept too long is harmless: the merge is only made again.
  const drop = keys => checks.drop(keys).catch(() => {});
  const lose = async (revisions, sure) => {
    for (const { id: revision, modifiedDate: date } of revisions) await checks.add({ ...owner, revision, date, sure });
  };
  const unmerged = new Map();
  // What removals took out, in any of the merges and tries. See merge.js.
  const stripped = new Map();
  const dropped = new Map();
  const note = result => {
    for (const one of result.dropped) dropped.set(JSON.stringify(one), one);
    for (const one of result.stripped) stripped.set(one.mark, one);
    return result;
  };
  const takenOut = () => ({ stripped: [...stripped.values()], dropped: [...dropped.values()] });
  // What was written, or may have been, as {book, stripped, dropped, seen}.
  let sent = null;
  let seen = [];
  let neverChecked = false;

  // Earlier writes not yet checked. Returns whether one still cannot be.
  // `gone` are checks that never can be made; they are dropped only once the save has said so.
  async function settleEarlier(head) {
    let waiting = false;
    const gone = [];
    for (const check of await list(true)) {
      const since = await between(drive, id, check.revision, head.revision, 1, wait);
      if (since.found) {
        await lose(since.found.slice(0, MOST_TO_MERGE), false);
        await drop([check.key]);
      // A list without the current version is behind, and proves nothing.
      } else if (since.list?.some(r => r.id === head.revision)) {
        neverChecked = true;
        gone.push(check.key);
      } else waiting = true;
    }
    return { waiting, gone };
  }

  // Merges into `inFile` what was gone over. `merged` are the checks this settles once written.
  async function bringBack(inFile) {
    const merged = [];
    let whole = inFile;
    for (const { key, revision, date } of await list(false)) {
      let why = '';
      await drive.pin(id, revision).catch(() => {});
      try {
        const other = parseBook(await drive.readRevision(id, revision).catch(error => {
          if (PASSING.includes(error.kind)) throw error;
          why = error.kind === 'missing' ? 'missing' : 'unread';
          throw error;
        }));
        if (other.bookId === copy.bookId) {
          whole = note(merge(whole, other)).book;
          seen.push(other);
        } else why = 'other';
      } catch (error) {
        if (PASSING.includes(error.kind)) throw error;
        why ||= 'unusable';
      }
      if (why) unmerged.set(revision, { revision, date, why });
      // One that could not be read is tried again at the next save.
      if (why !== 'unread') merged.push(key);
    }
    return { whole, merged };
  }

  async function attempt() {
    const { head, text: found } = await drive.read(id);
    const notChanged = error => new Error(`${head.name} in Google Drive was not changed. ${error.message}`);
    let inFile;
    try {
      inFile = parseBook(found);
      combine(copy, found);
    } catch (error) {
      throw notChanged(error);
    }
    // Of a try that wrote nothing, nothing was written over.
    seen = sent ? [...seen, inFile] : [inFile];
    const before = serialize(inFile);
    const { waiting, gone } = await settleEarlier(head);
    const { whole, merged } = await bringBack(inFile);
    const result = note(combine(parseBook(text), serialize(whole)));
    const done = { ...result, how: 'drive', file: { id, name: head.name }, pinned: true };
    const finish = extra => ({
      ...done, unchecked: waiting || neverChecked, unmerged: [...unmerged.values()], ...takenOut(), seen, ...extra,
    });
    const output = serialize(result.book);
    // Already as it should be, perhaps from a save whose answer was lost.
    if (output === before) {
      await drop([...merged, ...gone]);
      return finish();
    }

    const own = await checks.add({ ...owner, revision: head.revision, after: true });
    let revision;
    try {
      revision = await drive.update(head, output);
    } catch (error) {
      if (!MAYBE_WRITTEN.includes(error.kind)) await drop([own]);
      else sent = { book: result.book, ...takenOut(), seen };
      throw error;
    }
    sent = { book: result.book, ...takenOut(), seen };
    await drop(merged);
    const since = await between(drive, id, head.revision, revision, 3, wait);
    if (since.list) await keepVersion(drive, id, revision, since.list, now).catch(() => { done.pinned = false; });
    else done.pinned = false;
    if (!since.found) {
      // An older check still waiting covers this write too.
      if (waiting) await drop([own]);
      await drop(gone);
      return finish({ pinned: done.pinned, unchecked: true });
    }
    await lose(since.found, true);
    await drop([own]);
    if (since.found.length) {
      // Pinned before anything else can fail.
      for (const gone of since.found) await drive.pin(id, gone.id).catch(() => {});
      throw new DriveError('changed');
    }
    await drop(gone);
    return finish({ pinned: done.pinned });
  }

  try {
    await drive.connect();
    return await whileChanging(attempt, wait);
  } catch (error) {
    const replaced = (await list(false).catch(() => [])).filter(c => c.sure);
    if (replaced.length) error.replaced = replaced;
    if (sent) error.sent = sent;
    throw error;
  }
}

// The first save, into a new file. `attempt` is an object the caller keeps until it works: it holds
// the new file's ID, so that trying again finds the file if it was made after all, and whose it is.
export async function createOnDrive(drive, book, attempt, options) {
  const copy = parseBook(serialize(book));
  await drive.connect();
  if (attempt.bookId !== copy.bookId) delete attempt.id;
  attempt.id ??= await drive.newId();
  attempt.bookId = copy.bookId;
  const { id } = attempt;
  let made;
  try {
    made = await drive.create(id, 'logbook.json', serialize(copy));
  } catch (error) {
    if (error.kind !== 'exists') throw error;
    const result = await saveToDrive(drive, id, copy, options).catch(failure => {
      // Thrown away since it was made: the next try needs a new ID.
      if (failure.kind === 'trashed') {
        delete attempt.id;
        delete attempt.bookId;
      }
      throw failure;
    });
    delete attempt.id;
    delete attempt.bookId;
    return result;
  }
  delete attempt.id;
  delete attempt.bookId;
  const pinned = await drive.pin(id, made.revision).then(() => true, () => false);
  return {
    book: copy, added: 0, replaced: [], removed: 0, conflicts: [], stripped: [], dropped: [], seen: [], how: 'drive', file: { id, name: made.name }, pinned,
    unchecked: false, unmerged: [],
  };
}

// Which of the files the app can see hold this logbook, judged by what is in them and never by name.
// Only a file that is gone or cannot be a logbook is passed over: any other failure is thrown, so that
// not having looked is never taken for not having found.
async function lookFor(drive, bookId, wait) {
  const found = { matches: [], others: [], unreadable: [] };
  for (const file of await drive.list()) {
    // A phone's copy is for merging in, never for saving over.
    if (isPhoneCopy(file.name)) continue;
    let data;
    try {
      data = JSON.parse((await whileChanging(() => drive.read(file.id), wait)).text);
    } catch (error) {
      if (['missing', 'trashed', 'document', 'large'].includes(error.kind)) continue;
      if (error.kind && error.kind !== 'refused') throw error;
      found.unreadable.push(file.name);
      continue;
    }
    // Not parseBook: a file this version cannot use may still be this logbook, and must not be doubled.
    if (data?.bookId === bookId) found.matches.push(file);
    else if (data?.app === 'flightlog') found.others.push(file.name);
  }
  return found;
}

// Save to Drive with no file remembered, as on a second device. A file already holding this logbook is
// saved into; `choose` is asked between several, and `confirm({others, unreadable})` before a new one
// is made. Resolves to what saveToDrive does, or null if the person cancels.
// Another device may be doing the same, so it looks again after the confirm and after making a file.
// A file made while another holds this logbook too has, with the save's result,
//   doubled     true; `choose` was asked, with `{made}`, the new file's ID
//   unsettled   true if none was chosen, so that none should be remembered
// and `unsearched` is true if it could not be seen whether there is another.
export async function saveFirstToDrive(drive, book, attempt, { choose, confirm, ...options }) {
  const copy = parseBook(serialize(book));
  const wait = options.wait ?? pause;
  await drive.connect();

  async function intoFound(matches) {
    const id = matches.length === 1 ? matches[0].id : await choose(matches);
    if (id === null) return null;
    const result = await saveToDrive(drive, id, copy, options);
    delete attempt.id;
    delete attempt.bookId;
    return { ...result, found: true };
  }

  let found = await lookFor(drive, copy.bookId, wait);
  if (found.matches.length) return intoFound(found.matches);
  // A new file already on its way was agreed to before.
  if (!(attempt.id && attempt.bookId === copy.bookId)) {
    if (!await confirm({ others: found.others, unreadable: found.unreadable })) return null;
    // The sign-in may have run out while the question stood, and this is still the person's click.
    await drive.connect();
    found = await lookFor(drive, copy.bookId, wait);
    if (found.matches.length) return intoFound(found.matches);
  }
  const made = await createOnDrive(drive, copy, attempt, options);

  let matches;
  try {
    ({ matches } = await lookFor(drive, copy.bookId, wait));
  } catch {
    // The file is made and written: that is not to be reported as a failure.
    return { ...made, unsearched: true };
  }
  const others = matches.filter(f => f.id !== made.file.id);
  if (!others.length) return { ...made, unsearched: matches.length === 0 };
  // The list may not show the new file yet.
  const own = matches.find(f => f.id === made.file.id) ?? { ...made.file, modified: undefined };
  const id = await choose([own, ...others], { made: own.id });
  if (id === null) return { ...made, doubled: true, unsettled: true };
  const result = id === own.id ? made : await saveToDrive(drive, id, copy, options);
  return { ...result, doubled: true, unsettled: false };
}

// The last Drive file: its ID, name and which logbook it held. One for all the versions, like the
// logbook itself. `read(bookId)` passes over a file remembered for another logbook.
// `storage` returns a Web Storage object; if it refuses, the file is remembered for this visit.
export function driveMemory(storage) {
  const folder = sharedFolder();
  const key = folder ? `flightlog-shared-drive:${folder}` : 'flightlog-shared-drive';
  let held = null;
  const stored = () => {
    if (held) return held;
    try {
      const file = JSON.parse(storage().getItem(key));
      return typeof file?.id === 'string' && file.id && typeof file.name === 'string' ? file : null;
    } catch {
      return null;
    }
  };
  return {
    key,
    read(bookId) {
      const file = stored();
      return file && bookId && file.bookId && file.bookId !== bookId ? null : file;
    },
    write({ id, name, bookId }) {
      const file = { id, name, ...(bookId && { bookId }) };
      held = null;
      try {
        storage().setItem(key, JSON.stringify(file));
      } catch {
        held = file;
      }
    },
    forget() {
      held = null;
      try {
        storage().removeItem(key);
      } catch {
        // Storage that refuses holds nothing.
      }
    },
  };
}
