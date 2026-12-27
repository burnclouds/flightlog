// Holds the open logbook, the header actions and the messages, and shows one view at a time.

import { openStore } from './store.js';
import { loadSample, isSample } from './sample.js';
import { openBook, openBooks, saveBook, shareBook, canSaveOver, isPhoneCopy } from './files.js';
import { emptyBook, localToday, isFlight } from './model.js';
import { merge } from './merge.js';
import { el, dialog } from './ui/dom.js';
import { watchForUpdate } from './update.js';
import { discardAllDrafts } from './draft.js';
import { createDrive, readConfig } from './drive.js';
import { openFromDrive, saveToDrive, saveFirstToDrive, driveMemory } from './drivebook.js';
import { describeChanges, droppedLines, strippedLines, newDuplicates, saveStatus, addNotice } from './view.js';
import * as summary from './ui/summary.js';
import * as form8710 from './ui/form8710.js';
import * as entry from './ui/entry.js';
import * as flights from './ui/flights.js';
// Not "history": that is the browser's, used by go().
import * as historyPage from './ui/history.js';
import * as reports from './ui/reports.js';
import { chooseDriveFile, confirmNewFile } from './ui/drivefiles.js';

const TABS = [['summary', 'Summary'], ['flights', 'Flights'], ['8710', '8710'], ['history', 'History'], ['reports', 'Reports'], ['entry', 'New flight']];

const state = {
  store: null, book: null, handle: null, view: 'summary', params: {}, notices: [], busy: false,
  failure: '', today: localToday(), update: null, broken: false,
  // Google Drive: null while it is not set up. `newFile` is the first save's file, until it is made.
  drive: null, waiting: false, newFile: {},
};

const driveFile = driveMemory(() => window.localStorage);
// The remembered Drive file, unless it was for another logbook than the one open.
const lastDriveFile = () => driveFile.read(state.book?.bookId);

const root = document.getElementById('app');

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Messages stay until dismissed. `kind` is info, warning or error.
function notify(kind, title, body = [], actions = []) {
  const key = `${kind}|${title}|${el('div', {}, body).textContent}`;
  state.notices = addNotice(state.notices, { key, kind, title, body, actions });
  render();
  // Messages sit at the top; the pilot may be far down the page.
  window.scrollTo(0, 0);
}

const dismiss = notice => {
  state.notices = state.notices.filter(n => n !== notice);
  render();
};

const noticeBox = notice => el('div', { class: `notice notice-${notice.kind}`, role: notice.kind === 'error' ? 'alert' : 'status' },
  el('h2', {}, notice.title),
  notice.body,
  el('div', { class: 'notice-actions' },
    notice.actions.map(([label, run]) => el('button', {
      type: 'button', class: 'button primary',
      onclick: () => {
        dismiss(notice);
        run();
      },
    }, label)),
    el('button', { type: 'button', class: 'button', onclick: () => dismiss(notice) }, 'Dismiss')));

// Old and new values, for entries a merge changed.
function changeList(changes, before, after) {
  return changes.map(({ title, fields }) => el('div', { class: 'change' },
    el('h4', {}, title),
    el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, before), el('th', {}, after))),
      el('tbody', {}, fields.map(f => el('tr', {},
        el('th', { scope: 'row' }, f.label), el('td', {}, f.before), el('td', {}, f.after)))))));
}

// What was taken out of a flight or an airport that was changed after the pilot, or another device, had taken it out.
const strippedList = lines => lines.length > 0 && el('section', { 'data-list': 'stripped' },
  el('h3', {}, 'Taken out again'),
  el('p', {}, 'Each of these was taken out before, but a copy changed after that still had it, or had it back. It is '
    + 'out of the logbook now. If you want it, put it back.'),
  el('ul', {}, lines.map(t => el('li', {}, t))));

// What went with an airport that a rename took out, and is not on the one it is now.
const droppedList = lines => lines.length > 0 && el('section', { 'data-list': 'dropped' },
  el('h3', {}, 'Not kept from an airport'),
  el('p', {}, 'An airport is taken out when it is renamed, and the one it is now keeps its own values. Note any of these that '
    + 'you still need, and enter them under Summary. For a code with no airport, open one of its flights under Flights and add the airport.'),
  el('ul', {}, lines.map(t => el('li', {}, t))));

function changeReport(changes, { conflictBefore, conflictAfter, conflictNote }) {
  return [
    changes.replaced.length > 0 && el('section', {},
      el('h3', {}, 'Replaced by a newer change'), changeList(changes.replaced, 'Before', 'After')),
    changes.removed.length > 0 && el('section', {},
      el('h3', {}, 'Removed'), el('ul', {}, changes.removed.map(t => el('li', {}, t)))),
    changes.conflicts.length > 0 && el('section', {},
      el('h3', {}, 'Changed differently in two places at the same moment'),
      el('p', {}, conflictNote), changeList(changes.conflicts, conflictBefore, conflictAfter)),
    changes.clashes.length > 0 && el('section', { 'data-list': 'clashes' },
      el('h3', {}, 'One code for two airports'),
      el('p', {}, 'Both airports are kept. To settle it, edit the first under Summary and take the code out of Other codes. '
        + 'Two whose own codes differ only by the K in front stay two airports.'),
      el('ul', {}, changes.clashes.map(t => el('li', {}, t)))),
    strippedList(changes.stripped),
    droppedList(changes.dropped),
    changes.doubled.length > 0 && el('section', { 'data-list': 'doubled' },
      el('h3', {}, 'One imported entry on two flights'),
      el('p', {}, 'Both flights are kept. If they are one flight, delete the extra copy under Flights. If they are two, '
        + 'undo the match that is wrong on the import page.'),
      el('ul', {}, changes.doubled.map(t => el('li', {}, t)))),
  ];
}

// Flights that a merge has made two of, perhaps. Nothing is removed: only the pilot can tell.
const duplicateList = duplicates => duplicates.length > 0 && el('section', {},
  el('h3', {}, 'Possible duplicates'),
  el('p', {}, 'Each of these may be in your logbook twice, and then counts twice in every total. Nothing was removed. '
    + 'If one is, delete the extra copy under Flights.'),
  el('ul', {}, duplicates.map(t => el('li', {}, t))));

const MERGE_SIDES = {
  conflictBefore: 'This device (kept)', conflictAfter: 'The file',
  conflictNote: 'This device keeps its version. The file is not changed.',
};
const SAVE_SIDES = {
  conflictBefore: 'This device', conflictAfter: 'The file (kept)',
  conflictNote: 'The saved file keeps its version; this device keeps its own. Edit the entry to settle it.',
};

const counts = ({ added, replaced, removed }) => (
  `${added} added, ${replaced.length} replaced, ${removed} removed.`);

function setBook(book) {
  state.book = book;
}

const NOT_KEPT = 'The change was not kept';

// Saves an edit to this device. Views, Task 8's flight entry included, call this as
// ctx.commit(edit), where edit(latestBook) returns the next book, or null to change nothing.
// It must be synchronous and build only on latestBook: another tab may have changed it.
// To delete, use merge.remove(latestBook, id). Resolves to false if the edit was not kept.
async function commit(edit) {
  let stripped;
  try {
    const result = await state.store.change(edit);
    setBook(result.book);
    stripped = strippedLines(result);
  } catch (error) {
    notify('error', NOT_KEPT, el('p', {}, error.message));
    return false;
  }
  // An earlier failure has been made good by now.
  state.notices = state.notices.filter(n => n.title !== NOT_KEPT);
  if (stripped.length) notify('warning', 'Your change was kept, and something else was taken out', strippedList(stripped));
  // Outside the try: a failure to draw is not a failure to keep.
  render();
  return true;
}

const snapshot = () => JSON.stringify([
  state.book, state.book && state.store.unsharedCount(state.book), state.store.hasExport(), localToday(),
  state.drive && lastDriveFile(),
]);

const UNREADABLE = 'The stored logbook could not be read again';

// Picks up what other tabs have done. Draws again only if something differs, so that a click
// which brought the window forward is not lost. Nothing is loaded under an open form, so that
// the page and the book it was drawn from stay alike.
async function refresh() {
  if (!state.store || state.failure || document.hidden || document.querySelector('dialog')) return;
  const before = snapshot();
  try {
    state.book = await state.store.load() ?? state.book;
  } catch (error) {
    // Every return to the tab tries again: say it once.
    if (!state.notices.some(n => n.title === UNREADABLE)) notify('error', UNREADABLE, el('p', {}, error.message));
    return;
  }
  const failed = state.notices.some(n => n.title === UNREADABLE);
  state.notices = state.notices.filter(n => n.title !== UNREADABLE);
  if (failed || snapshot() !== before || localToday() !== state.today) render();
}

// After a file has been written, a failure here is this device's record, not the file.
async function record(work) {
  try {
    await work();
    return null;
  } catch (error) {
    return el('p', { class: 'warning' },
      `The file is fine, but this device could not update its own copy: ${error.message}`);
  }
}

// Ask the browser not to clear the stored copy. Not being granted is not an error.
const persist = () => navigator.storage?.persist?.().catch(() => {});

// Runs one file action at a time. `work` must call the file picker before its first await.
async function run(failureTitle, work) {
  if (state.busy) return;
  state.busy = true;
  const done = work();
  render();
  try {
    await done;
  } catch (error) {
    notify('error', failureTitle, el('p', {}, error.message));
  } finally {
    state.busy = false;
    render();
  }
}

// Shows what merging `files` would change before anything is kept. Returns false if declined.
async function review(changes) {
  if (!changes.replaced.length && !changes.removed.length && !changes.conflicts.length
    && !changes.clashes.length && !changes.doubled.length && !changes.stripped.length
    && !changes.dropped.length) return true;
  return await dialog({
    title: 'Review changes before merging',
    body: changeReport(changes, MERGE_SIDES),
    actions: [['Cancel', null], ['Merge', true, 'button primary']],
  }) === true;
}

// Says where Save will put the logbook.
const target = () => (state.handle ? `Save writes to ${state.handle.name}.` : 'Save downloads logbook.json.');

// Merges an opened file in, after showing what that would change. `keep` makes it the file to save to,
// and `target` then says so.
async function bringIn(opened, keep, target) {
  const before = state.book;
  let changes = null;
  let result = null;
  if (before) {
    result = merge(before, opened.book);
    changes = describeChanges(result, before, opened.book);
    if (!await review(changes)) return;
  }
  // A phone's copy is something to merge in, not the file to keep up to date.
  const phone = isPhoneCopy(opened.name);
  const saved = await state.store.save(opened.book, { fromFile: !phone });
  setBook(saved.book);
  // With nothing here before, nothing was merged.
  const duplicates = before ? newDuplicates(before, saved.book) : [];
  let failure = null;
  if (!phone) {
    keep();
    failure = await record(() => state.store.markExported(opened.book));
  }
  persist();
  const about = [
    phone && el('p', {}, `${opened.name} is a copy shared from a phone, so it is not used as the save target. `
      + 'To bring later phone entries in, use “Add phone changes”.'),
    el('p', {}, before ? counts(result) : `${plural(saved.book.flights.filter(isFlight).length, 'flight')} loaded.`),
    el('p', { class: 'target' }, target()),
    failure,
  ];
  notify(phone || failure || duplicates.length ? 'warning' : 'info',
    before ? `${opened.name} opened and merged` : `${opened.name} opened`,
    [about, duplicateList(duplicates), changes && changeReport(changes, MERGE_SIDES)]);
}

function open() {
  run('The logbook was not opened', async () => {
    const opened = await openBook();
    if (opened) await bringIn(opened, () => { state.handle = opened.handle; }, target);
  });
}

function addPhoneChanges() {
  run('The files were not merged', async () => {
    const files = await openBooks();
    if (!files.length) return;
    const before = state.book;
    let book = before;
    const accepted = [];
    const refused = [];
    for (const file of files) {
      try {
        if (file.error) throw new Error(file.error);
        const result = merge(book, file.book);
        accepted.push({ file, result, found: describeChanges(result, book, file.book) });
        book = result.book;
      } catch (error) {
        refused.push(`${file.name}: ${error.message}`);
      }
    }
    const changesOf = list => Object.fromEntries(['replaced', 'removed', 'conflicts', 'clashes', 'doubled', 'stripped', 'dropped']
      .map(key => [key, list.flatMap(({ found }) => found[key])]));
    if (accepted.length && !await review(changesOf(accepted))) return;
    // Stops at the first that cannot be kept. Those before it are, so what they did must still be said.
    const merged = [];
    let after = before;
    let failed = null;
    for (const one of accepted) {
      try {
        after = (await state.store.save(one.file.book)).book;
        setBook(after);
        merged.push(one);
      } catch (error) {
        failed = error;
        break;
      }
    }
    const total = {
      added: merged.reduce((sum, { result }) => sum + result.added, 0),
      replaced: merged.flatMap(({ result }) => result.replaced),
      removed: merged.reduce((sum, { result }) => sum + result.removed, 0),
    };
    const duplicates = newDuplicates(before, after);
    notify(failed ? 'error' : refused.length || duplicates.length ? 'warning' : 'info',
      merged.length ? `${plural(merged.length, 'file')} merged` : 'Nothing was merged', [
        failed && el('section', {},
          el('h3', {}, 'Not merged'),
          el('p', {}, `This device could not keep the changes: ${failed.message} Add these files again:`),
          el('ul', {}, accepted.slice(merged.length).map(({ file }) => el('li', {}, file.name)))),
        merged.length > 0 && el('p', {}, `${counts(total)} Press Save to write them to your logbook file.`),
        refused.length > 0 && el('section', {},
          el('h3', {}, 'Refused files'), el('ul', {}, refused.map(t => el('li', {}, t)))),
        duplicateList(duplicates),
        changeReport(changesOf(merged), MERGE_SIDES),
      ]);
  });
}

// A download cannot be confirmed from the page, so the pilot says whether the file is there.
function askAboutDownload(written, explanation) {
  notify('warning', 'Check the download', el('p', {}, explanation), [['Yes, the file is saved', async () => {
    const failure = await record(() => state.store.markExported(written));
    if (failure) notify('warning', 'Saved, but not recorded here', failure);
    else render();
  }]]);
}

function writeFile() {
  run('The logbook was not saved', async () => {
    const before = state.book;
    const handle = state.handle;
    const result = await saveBook(before, handle);
    if (result.how === 'downloaded') {
      askAboutDownload(result.book, 'logbook.json was downloaded from this device’s copy. It does not include '
        + 'changes made to your logbook file since it was last opened here. If the file may have changed '
        + 'elsewhere, press Open first, then Save again. To let the download replace your original, turn on '
        + '“Ask where to save each file” in your browser’s download settings.');
      return;
    }
    const changes = describeChanges(result, before);
    // What is kept here may hold more than the file: another tab can merge in between.
    let kept = result.book;
    const failure = await record(async () => {
      kept = (await state.store.save(result.book, { fromFile: true })).book;
      setBook(kept);
      await state.store.markExported(result.book);
    });
    const duplicates = newDuplicates(before, kept);
    persist();
    notify(failure || changes.conflicts.length || changes.stripped.length || changes.dropped.length || duplicates.length ? 'warning' : 'info', `Saved to ${handle.name}`, [
      failure,
      (result.added || result.replaced.length || result.removed) > 0
        && el('p', {}, `The file also held changes: ${counts(result)}`),
      duplicateList(duplicates),
      changeReport(changes, SAVE_SIDES),
    ]);
  });
}

const OPEN_FIRST = 'Open your logbook file first?';

function save() {
  // A browser that can save over a file only needs to be shown which one.
  if (state.handle || !canSaveOver()) {
    writeFile();
    return;
  }
  state.notices = state.notices.filter(n => n.title !== OPEN_FIRST);
  notify('warning', OPEN_FIRST, el('p', {}, state.store.hasExport()
    ? 'Open it, then press Save to write straight into it, keeping any changes made elsewhere. A downloaded '
      + 'copy holds only what this device has.'
    : 'If you already have a file for this logbook, open it first. If not, download one now.'),
  [['Open my file', open], ['Download a copy', writeFile]]);
}

function share() {
  run('The logbook was not shared', async () => {
    const book = state.book;
    const how = await shareBook(book);
    if (how === 'downloaded') {
      askAboutDownload(book,
        'Sharing is not available here, so a copy was downloaded. Move it to the folder your computer reads.');
    } else if (how === 'shared') {
      const failure = await record(() => state.store.markExported(book));
      persist();
      notify(failure ? 'warning' : 'info', 'Shared',
        [el('p', {}, 'Merge it on your computer with “Add phone changes”.'), failure]);
    }
  });
}

const KEPT_IN_DRIVE = 'It is kept in Google Drive: right-click the file, then Manage versions.';
const versionText = ({ revision, date }) => (
  `the version of ${date ? new Date(date).toLocaleString() : 'an unknown time'} (revision ${revision})`);
const NOT_MERGED = {
  other: 'it is a different logbook',
  unusable: 'it is not a logbook this app can read',
  missing: 'Google no longer has it',
  unread: 'Google would not give it out; the next save tries again',
};

// Runs one Google Drive action: `ask` talks to Google and can be given up, `use` gets what it brings.
// `ways` gives the buttons of the message shown if either fails.
function runDrive(failureTitle, ask, use, ways) {
  if (state.busy) return;
  state.waiting = true;
  run(failureTitle, async () => {
    try {
      const answer = await ask();
      state.waiting = false;
      await use(answer);
    } catch (error) {
      const stopped = error.kind === 'cancelled';
      notify(stopped ? 'warning' : 'error', failureTitle, [
        el('p', {}, error.message),
        error.detail && !stopped && el('p', { class: 'note' }, `Detail: ${error.detail}`),
        state.book && state.store.unsharedCount(state.book) > 0
          && el('p', {}, 'Your changes are kept on this device and still count as not saved. Trying again is safe.'),
        error.replaced && el('p', { class: 'warning' }, 'Your save went over one that someone else had just made: '
          + `${error.replaced.map(versionText).join('; ')}. ${KEPT_IN_DRIVE} The next Save to Drive merges it back in.`),
        error.takenOut && strippedList(strippedLines(error.takenOut)),
        error.takenOut && droppedList(droppedLines(error.takenOut)),
      ], ways(error));
    } finally {
      state.waiting = false;
    }
  });
}

const DRIVE_NOT_OPENED = 'The logbook was not opened from Google Drive';
const DRIVE_NOT_SAVED = 'The logbook was not saved to Google Drive';

// Questions and failures that a finished Drive action has settled. Their buttons must not linger.
const clearDriveNotices = () => {
  state.notices = state.notices.filter(n => ![DRIVE_NOT_OPENED, DRIVE_NOT_SAVED].includes(n.title));
};

const driveTarget = () => {
  const file = lastDriveFile();
  return file ? `“Save to Drive” writes to ${file.name}.` : '“Save to Drive” will look for this logbook’s file.';
};

function openDrive(last = null) {
  const choose = files => chooseDriveFile(files, { title: 'Open from Google Drive' });
  runDrive(DRIVE_NOT_OPENED, () => openFromDrive(state.drive, last, { choose }), async opened => {
    if (opened) await bringIn(opened, () => {
      driveFile.write({ ...opened, bookId: opened.book.bookId });
      clearDriveNotices();
    }, driveTarget);
  }, () => [['Try again', () => openDrive(last)], last && ['Choose another file', () => openDrive()]].filter(Boolean));
}

// What a save into Drive did, once Google has confirmed it.
async function savedToDrive(before, result) {
  const changes = describeChanges(result, before);
  // What is kept here may hold more than the file: another tab can merge in between.
  let kept = result.book;
  const failure = await record(async () => {
    // Removed in another tab while Google was working: do not put it back.
    if ((await state.store.load())?.bookId !== result.book.bookId) {
      throw new Error('the logbook was removed from it meanwhile.');
    }
    kept = (await state.store.save(result.book, { fromFile: true })).book;
    setBook(kept);
    await state.store.markExported(result.book);
    // A file still remembered here is one that could not be used.
    if (result.unsettled) driveFile.forget();
    else driveFile.write({ ...result.file, bookId: result.book.bookId });
  });
  const duplicates = newDuplicates(before, kept);
  persist();
  clearDriveNotices();
  const warn = failure || result.unmerged.length || result.unchecked || changes.conflicts.length || changes.stripped.length
    || changes.dropped.length
    || result.doubled || result.unsearched || duplicates.length;
  notify(warn ? 'warning' : 'info', `Saved to ${result.file.name} in Google Drive`, [
    result.unmerged.map(version => el('p', { class: 'warning' }, 'The file was written over '
      + `${versionText(version)}, which could not be merged: ${NOT_MERGED[version.why]}.`
      + `${version.why === 'missing' ? '' : ` ${KEPT_IN_DRIVE}`}`)),
    result.unchecked && el('p', { class: 'warning' }, 'Your changes are in the file, but it could not be checked '
      + 'whether someone else saved it at the same moment. If somebody may have, look in Google Drive: right-click '
      + 'the file, then Manage versions.'),
    result.doubled && el('p', { class: 'warning' }, 'Google Drive now holds more than one file for this logbook, '
      + 'perhaps because another device saved for the first time just now. Nothing was deleted. '
      + (result.unsettled
        ? 'No file was chosen, so the next Save to Drive asks again. '
        : `This device now saves to ${result.file.name}. `)
      + 'Use the same file on every device. If one holds entries the other lacks: open the one you do not want '
      + 'to keep from Drive, then the one to keep, then press Save to Drive, which writes to the last one opened. '
      + 'Only then move the other to the trash in Google Drive. Their times of last change tell them apart.'),
    result.unsearched && el('p', { class: 'warning' }, 'It could not be checked whether another device made a '
      + 'file for this logbook at the same moment. If one may have, look in Google Drive for a second logbook.json.'),
    failure,
    result.found && el('p', {}, 'This logbook was already in Google Drive, so it was saved into that file.'),
    (result.added || result.replaced.length || result.removed) > 0
      && el('p', {}, `The file also held changes: ${counts(result)}`),
    !result.pinned && el('p', { class: 'note' },
      'Google was not told to keep this version for good. That is tried again at the next save.'),
    duplicateList(duplicates),
    changeReport(changes, SAVE_SIDES),
  ]);
}

const saveHere = ['Save to this device instead', writeFile];

// The save when no file is remembered. `insteadOf` is the ID of a remembered file that is gone: any
// other remembered by now is the one to use.
function createDriveFile(insteadOf = null) {
  const file = lastDriveFile();
  if (file && file.id !== insteadOf) {
    saveDrive();
    return;
  }
  const before = state.book;
  const options = {
    checks: state.store.driveChecks,
    choose: (files, about) => chooseDriveFile(
      // Both may be called logbook.json.
      files.map(f => (f.id === about?.made ? { ...f, name: `${f.name} (just made by this device)` } : f)), {
        title: 'Which file should be saved to?',
        intro: about
          ? 'Another file holding this logbook appeared while this one was being made. Choose the one to keep '
            + 'using, and choose the same one on every device. Neither is deleted.'
          : 'More than one file holds this logbook. Choose one.',
      }),
    confirm: confirmNewFile,
  };
  runDrive(DRIVE_NOT_SAVED, () => saveFirstToDrive(state.drive, before, state.newFile, options),
    async result => { if (result) await savedToDrive(before, result); },
    () => [['Try again', () => createDriveFile(insteadOf)], saveHere]);
}

function saveDrive() {
  // Read now: another tab or version may have opened another file, or removed the logbook.
  const file = lastDriveFile();
  if (!file) {
    createDriveFile();
    return;
  }
  const before = state.book;
  const save = () => saveToDrive(state.drive, file.id, before, { checks: state.store.driveChecks });
  runDrive(DRIVE_NOT_SAVED, save, result => savedToDrive(before, result), error => {
    const again = ['Try again', saveDrive];
    const other = ['Choose another file', () => openDrive()];
    const create = ['Make a new file', () => createDriveFile(file.id)];
    if (['missing', 'trashed'].includes(error.kind)) return [other, create, again, saveHere];
    // No kind: the file could be read but is not this logbook, or cannot be used as it.
    if (!error.kind) return [other, create, saveHere];
    if (error.kind === 'refused') return [other, saveHere];
    return [again, saveHere];
  });
}

function signOutOfDrive() {
  state.drive.signOut();
  state.newFile = {};
  notify('info', 'Signed out of Google', el('p', {},
    'Google has been asked to withdraw Flightlog’s access on all your devices. Each asks again when next used.'));
}

// Only this device's copy, its record of exports and the unfinished flight. Files are not touched.
async function removeBook() {
  if (state.busy) {
    notify('warning', 'Not removed yet', el('p', {}, 'Something is still being opened or saved. Try again when it is done.'));
    return;
  }
  // So that the count, and what is removed, are what is stored now.
  await refresh();
  const book = state.book;
  const unshared = state.store.unsharedCount(book);
  const canShare = typeof navigator.share === 'function';
  const choice = await dialog({
    title: 'Remove the logbook from this device?',
    body: [
      el('p', { class: unshared ? 'warning' : 'note' }, unshared
        ? `${plural(unshared, 'change is', 'changes are')} not in any saved or shared file and will be lost.`
        : 'No change is waiting to be saved or shared.'),
      el('p', {}, 'This removes the copy kept in this browser and any half-typed flight, for both versions: '
        + 'modern and Strict share them. Files you have saved or shared are not touched.'),
      el('p', {}, 'Close other Flightlog tabs of every version first: saving in one of them can put the logbook back.'),
    ],
    actions: [['Cancel', null], canShare && ['Share first', 'share'], ['Save first', 'save'],
      ['Remove from this device', 'remove']].filter(Boolean),
  });
  if (choice === 'save') save();
  else if (choice === 'share') share();
  if (choice !== 'remove') return;
  run('The logbook was not removed', async () => {
    await state.store.remove(book);
    discardAllDrafts(() => window.localStorage);
    driveFile.forget();
    // Not signed out: that would reach the pilot's other devices.
    state.drive?.forget();
    entry.discardAll();
    flights.resetFilter();
    historyPage.resetFilter();
    reports.resetFilter();
    Object.assign(state, { book: null, handle: null, view: 'summary', params: {}, notices: [], newFile: {} });
  });
}

function startNew() {
  run('A new logbook was not started', async () => {
    const fresh = emptyBook();
    // A file remembered from an earlier logbook is not this one's.
    if ((await state.store.start(fresh)).bookId === fresh.bookId) driveFile.forget();
    // Read back, with its record of exports: another version may have started it.
    setBook(await state.store.load());
    persist();
  });
}

function trySample() {
  run('The sample data was not loaded', async () => {
    const loaded = await loadSample(state.store);
    // A file remembered from an earlier logbook is not this one's.
    if (loaded) driveFile.forget();
    setBook(await state.store.load());
    persist();
    if (!loaded) {
      notify('warning', 'The sample data was not loaded',
        el('p', {}, 'This device already has a logbook. It has not been changed.'));
    }
  });
}

const action = (label, onclick, cls = 'button', name = label) => (
  el('button', { type: 'button', class: cls, 'data-action': name, disabled: state.busy, onclick }, label));

// Nothing at all unless Drive is set up.
function driveActions() {
  if (!state.drive) return null;
  const last = lastDriveFile();
  return el('div', { class: 'drive', role: 'group', 'aria-label': 'Google Drive' },
    state.waiting && el('p', { class: 'drive-waiting', role: 'status' }, 'Waiting for Google Drive… ',
      el('button', { type: 'button', class: 'button', 'data-action': 'drive-stop', onclick: state.drive.cancel }, 'Stop')),
    last && action(`Open ${last.name} from Drive`, () => openDrive(last), 'button', 'drive-reopen'),
    action(last ? 'Open another Drive file' : 'Open from Drive', () => openDrive(), 'button', 'drive-open'),
    state.book && action('Save to Drive', saveDrive, last ? 'button primary' : 'button', 'drive-save'),
    state.drive.signedIn() && action('Sign out of Google (all devices)', signOutOfDrive, 'button', 'drive-sign-out'));
}

function header() {
  const canShare = typeof navigator.share === 'function';
  const status = state.book && saveStatus({
    exported: state.store.hasExport(), unshared: state.store.unsharedCount(state.book), canShare,
  });
  return el('header', { class: 'top' },
    el('div', { class: 'brand-row' },
      el('h1', {}, 'Flightlog'),
      // In a tab of its own, as is the one on the start screen: nothing open or typed is left behind.
      el('a', { class: 'button help', href: 'help/', target: '_blank', rel: 'noopener', 'data-action': 'help' }, 'Help'),
      state.update && el('button', {
        type: 'button', class: 'button update', 'data-action': 'update', onclick: applyUpdate,
      }, 'Update ready'),
      status && el('p', { class: status.pending ? 'unshared pending' : 'unshared' }, status.text),
      state.handle && el('p', { class: 'target' }, `Saves to ${state.handle.name}`)),
    state.book && el('div', { class: canShare ? 'actions can-share' : 'actions' },
      action('Open', open),
      action('Add phone changes', addPhoneChanges),
      action('Save', save, canShare || (state.drive && lastDriveFile()) ? 'button' : 'button primary'),
      canShare && action('Share', share, 'button primary'),
      // In a tab of its own, so that the opened file and a half-typed flight stay as they are here.
      el('a', { class: 'button', href: 'exchange/', target: '_blank', rel: 'noopener', 'data-action': 'exchange' },
        'Import, export and convert'),
      el('a', { class: 'button', href: 'convert/', target: '_blank', rel: 'noopener', 'data-action': 'convert' },
        'Three-file converter')),
    state.book && driveActions(),
    state.book && el('nav', { 'aria-label': 'Pages' }, TABS.map(([view, label]) => el('button', {
      type: 'button', class: 'tab', 'data-tab': view,
      // Editing an old flight is part of the list, not a new flight.
      'aria-current': (state.view === 'entry' && state.params.id ? 'flights' : state.view) === view ? 'page' : false,
      onclick: () => go(view),
    }, label))));
}

// A reload for a new version must not take anything the pilot has open or typed.
// A page that could not be drawn has nothing open, and a stored draft survives the reload.
const canReload = () => state.broken || (!state.busy && !document.querySelector('dialog') && state.view !== 'entry'
  && !entry.hasUnsaved(state.book));

function applyUpdate() {
  if (state.update.apply()) return;
  notify('warning', 'Not updated yet', el('p', {},
    'Save or cancel the flight you are typing (see New flight), then press Update ready again.'));
}

// Only the header is drawn again, so that whoever is typing keeps their place.
function updateReady(update) {
  state.update = update;
  const drawn = root.querySelector('header');
  if (drawn) drawn.replaceWith(header());
}

function firstRun() {
  return el('section', { class: 'first-run' },
    el('h2', {}, 'Where is your logbook?'),
    el('p', {}, 'Open the logbook file you already have, or start an empty one on this device.'),
    el('div', { class: 'first-actions' },
      action('Open my logbook', open, 'button primary'),
      action('Start a new one', startNew),
      action('Try it with sample data', trySample, 'button', 'try-sample')),
    driveActions(),
    el('p', { class: 'note' }, 'Have the old program’s three CSV files? ',
      el('a', { href: 'convert/', target: '_blank', rel: 'noopener' }, 'Three-file converter')),
    el('p', { class: 'note' }, 'New here? ',
      el('a', { href: 'help/', target: '_blank', rel: 'noopener' }, 'Help')),
    el('p', { class: 'note' }, 'A new logbook cannot later be merged with another one. If you have a logbook '
      + 'anywhere else, open that instead.'));
}

const context = () => ({
  book: state.book, today: state.today, commit, go, refresh, notify, refreshView: render, removeBook,
});

// Stays on every page while the sample is what is loaded, however it came to be.
function sampleNotice() {
  return el('div', { class: 'notice notice-warning sample-notice', role: 'status' },
    el('h2', {}, 'Sample data'),
    el('p', {}, 'This is an invented logbook for trying the app out. Do not log real flights in it. Remove it '
      + 'before you start or open your own: press the button here, or “Remove logbook from this device…” on the '
      + 'Summary page.'),
    el('div', { class: 'notice-actions' },
      action('Remove sample data…', removeBook, 'button', 'remove-sample')));
}

function render() {
  state.today = localToday();
  const main = el('main', {});
  if (state.failure) {
    main.append(el('div', { class: 'notice notice-error', role: 'alert' },
      el('h2', {}, 'Your stored logbook could not be read'), el('p', {}, state.failure),
      el('p', {}, 'Nothing has been changed or deleted.')));
  }
  main.append(...state.notices.map(noticeBox));
  if (!state.failure && isSample(state.book)) main.append(sampleNotice());
  if (!state.failure) {
    if (!state.book) main.append(firstRun());
    else if (state.view === 'summary') summary.render(main, context());
    else if (state.view === '8710') form8710.render(main, context());
    else if (state.view === 'history') historyPage.render(main, context());
    else if (state.view === 'reports') reports.render(main, context());
    else if (state.view === 'entry') entry.render(main, context(), state.params);
    else flights.render(main, context(), state.params);
  }
  root.replaceChildren(header(), main);
}

function go(view, params = {}) {
  // A figure from the Summary covers every flight, so the list must too.
  if (params.figure) flights.resetFilter();
  state.notices = state.notices.filter(n => n.title !== 'Flight saved');
  state.view = view;
  state.params = params;
  history.pushState({ view, params }, '');
  render();
  window.scrollTo(0, 0);
}

window.addEventListener('popstate', event => {
  state.view = event.state?.view ?? 'summary';
  state.params = event.state?.params ?? {};
  render();
});

// Coming back to the tab: another may have saved, or the day may have changed.
document.addEventListener('visibilitychange', refresh);
window.addEventListener('focus', refresh);

// If the page cannot be drawn, a new version is the way out, so it must still be offered.
function renderFailure(error) {
  state.broken = true;
  root.replaceChildren(el('main', {}, el('div', { class: 'notice notice-error', role: 'alert' },
    el('h2', {}, 'The page could not be shown'), el('p', {}, error?.message ?? String(error)),
    el('p', {}, 'Nothing has been changed or deleted.'),
    el('button', {
      type: 'button', class: 'button', 'data-action': 'update',
      onclick: () => (state.update ? state.update.apply() : location.reload()),
    }, 'Reload'))));
}

// Drive's buttons, if it is set up. Not waited for, and only they are drawn, so nobody loses their place.
async function setUpDrive() {
  const config = await readConfig();
  if (!config) return;
  state.drive = createDrive(config);
  if (state.failure || state.broken) return;
  if (state.book) root.querySelector('header')?.replaceWith(header());
  else render();
}

async function start() {
  // Before anything that could fail, and not waited for. Without it the app works as before.
  watchForUpdate(navigator.serviceWorker, {
    onReady: updateReady, canReload, reload: () => location.reload(),
  }).catch(() => {});
  try {
    state.store = await openStore();
    state.book = await state.store.load();
    // A flight was being typed when the page went away: go back to it.
    if (state.book && entry.hasStoredDraft(state.book)) state.view = 'entry';
  } catch (error) {
    state.failure = error?.message ?? 'This browser did not allow the app to use its storage.';
  }
  try {
    render();
  } catch (error) {
    renderFailure(error);
  }
  setUpDrive().catch(() => {});
}

start();
