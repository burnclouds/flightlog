// Where opening and Quick Save go, and what opening several files at once does. No DOM.

import { isPhoneCopy } from './files.js';
import { merge } from './merge.js';
import { emptyBook, sharedFolder } from './model.js';
import { describeChanges } from './view.js';

// Whether this device's pilot saves to Drive, as far as is remembered, and whether or not it can be used now.
export const wantsDrive = ({ choice, file }) => choice === 'drive' || (choice !== 'device' && Boolean(file));

// 'device', 'drive', 'ask', 'wait' while it is not yet known whether Drive is set up, or 'lost' if that could
// not be found out and this pilot saves to Drive. `driveSetUp` is true, false, undefined (not yet known) or
// null (the settings could not be read). `choice` is the remembered answer, and `file` the remembered Drive file.
export function place({ driveSetUp, choice, file }) {
  if (driveSetUp === false || choice === 'device') return 'device';
  if (driveSetUp === undefined) return 'wait';
  if (driveSetUp === null) return wantsDrive({ choice, file }) ? 'lost' : 'device';
  return wantsDrive({ choice, file }) ? 'drive' : 'ask';
}

// The answer to "Google Drive or this device?". One for the folder above, like the logbook.
export function choiceMemory(storage) {
  const folder = sharedFolder();
  const key = folder ? `flightlog-shared-where:${folder}` : 'flightlog-shared-where';
  let held = null;
  return {
    key,
    read() {
      if (held) return held;
      try {
        const found = storage().getItem(key);
        return found === 'drive' || found === 'device' ? found : null;
      } catch {
        return null;
      }
    },
    write(choice) {
      held = null;
      try {
        storage().setItem(key, choice);
      } catch {
        held = choice;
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

// Whether the files chosen on this device leave one for Quick Save to write to. A phone's copy never is.
export const becomesTarget = files => files.length === 1 && !files[0].error && !isPhoneCopy(files[0].name);

// `noDrive` is for a pilot who saves to Drive, where Drive is not set up.
export function targetText({ where, driveFile, handle, saveOver, noDrive = false }) {
  if (where === 'wait') return '';
  if (where === 'lost') return 'Google Drive cannot be used now: Quick Save will ask';
  if (where === 'ask') return 'Quick Save will ask: Google Drive or this device';
  if (where === 'drive') return driveFile ? `Saves to ${driveFile.name} in Google Drive` : 'Saves to Google Drive';
  const not = noDrive ? '. Google Drive is not set up here' : '';
  if (handle) return `Saves to ${handle.name}${not}`;
  return (saveOver ? 'Quick Save will ask for your file' : 'Quick Save downloads logbook.json') + not;
}

// What a save to this device does, for the buttons that make one.
export function deviceFileText({ handle, saveOver }) {
  if (handle) return handle.name;
  return saveOver ? 'asks which file' : 'downloads logbook.json';
}

const changes = (n, rest) => `${n} ${n === 1 ? 'change is' : 'changes are'} ${rest}`;

// For the question before the logbook is removed. `lost` changes are in no file, and `unsaved` are not where
// Quick Save writes: in Drive (`drive`, with the file's `name` if there is one) or on this device.
export function removalLines({ lost, unsaved, drive, name }) {
  const text = [];
  if (lost) text.push(changes(lost, 'not in any saved file and will be lost.'));
  if (unsaved > lost) {
    text.push(changes(unsaved - lost, drive
      ? `in another saved file, but not known to be in ${name ? `${name} in ` : ''}Google Drive.`
      : 'in Google Drive or another file, but not in a file saved on this device.'));
  }
  return { text: text.length ? text : ['No change is waiting to be saved.'], warn: text.length > 0 };
}

// Merges `files` ([{name, book}] or [{name, error}]) into the logbook `before`, keeping nothing.
// Returns {book, accepted: [{file, result, found}], refused: ['name: why']}.
export function planMerge(before, files) {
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
  return { book, accepted, refused };
}

// The options after several files are merged into a logbook whose own are `own`, as {options, differ}. A phone's
// copy has no say. The one logbook file among them does, as when it is opened alone. Nothing tells which of
// several is the main one, so an option that somebody set is kept over one left as it comes, and `differ`
// names it for the pilot.
export function joinOptions(own, files) {
  const given = files.filter(f => !isPhoneCopy(f.name)).map(f => f.book.options);
  if (!given.length) return { options: own, differ: [] };
  if (given.length === 1) return { options: given[0], differ: [] };
  const all = [...given, own].filter(Boolean);
  if (!all.length) return { options: own, differ: [] };
  const standard = emptyBook().options;
  const differ = [];
  const options = {};
  for (const key of new Set(all.flatMap(Object.keys))) {
    const usual = JSON.stringify(standard[key]);
    const values = [...given, own].map(o => o?.[key] ?? standard[key]);
    const set = values.filter(value => JSON.stringify(value) !== usual);
    options[key] = set.length ? set[0] : standard[key];
    if (new Set(values.map(value => JSON.stringify(value))).size > 1) differ.push(key);
  }
  return { options, differ };
}
