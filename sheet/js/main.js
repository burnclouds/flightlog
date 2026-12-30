// Holds the open logbook, the header actions and the messages, and shows one view at a time.

import { openStore } from './store.js';
import { loadSample, isSample } from './sample.js';
import { openBooks, saveBook, canSaveOver, isPhoneCopy } from './files.js';
import { emptyBook, localToday, isFlight } from './model.js';
import { merge } from './merge.js';
import {
  place as placeFor, wantsDrive, choiceMemory, becomesTarget, targetText, deviceFileText, removalLines, planMerge,
  joinOptions,
} from './where.js';
import { el, dialog, hours } from './ui/dom.js';
import { fileMenu } from './filemenu.js';
import { startChoices } from './startscreen.js';
import { watchForUpdate, notUpdatedText } from './update.js';
import { discardAllDrafts } from './draft.js';
import { createDrive, readConfig } from './drive.js';
import {
  openFromDrive, saveToDrive, saveFirstToDrive, saveAsOnDrive, saveCopyToDrive, driveName, nameTaken, pendingName,
  freeName, driveMemory,
} from './drivebook.js';
import { describeChanges, droppedLines, strippedLines, newDuplicates, saveStatus, addNotice, dateText, onlyAdditions } from './view.js';
import * as summary from './ui/summary.js';
import * as allCurrency from './ui/allcurrency.js';
import * as form8710 from './ui/form8710.js';
import * as entry from './ui/entry.js';
import * as flights from './ui/flights.js';
// Not "history": that is the browser's, used by go().
import * as historyPage from './ui/history.js';
import { drillPopped, dropDrill, bindDrill, redrawDrill, reopenDrill, forgetDrill } from './ui/drill.js';
import * as reports from './ui/reports.js';
import * as peoplePage from './ui/people.js';
import { contextStep } from './ui/flightcontext.js';
import { currencyStep } from './ui/currencywindow.js';
import { planMatches, shadowed } from './people.js';
import * as unsavedList from './ui/unsaved.js';
import { undoChange } from './undo.js';
import { TOOLS as CALCULATORS } from '../calculator/tools/index.js';
import { pinMemory } from '../calculator/pins.js';
import { reconcile, withPins } from './pinsync.js';
import { MARK as TOOL_MARK, PAGE as CALC_MARK, onStep } from '../calculator/menu.js';
import { createFront } from '../calculator/front.js';
import { createToolPopup } from '../calculator/popup.js';
import { createTimerWatch } from '../calculator/alarm.js';
import { createNudge } from './nudge.js';
import { keptOver, overwritten } from './overwritten.js';
import { chooseDriveFile, confirmNewFile, askFileName } from './ui/drivefiles.js';

const TABS = [['summary', 'Summary'], ['flights', 'Flights'], ['8710', '8710'], ['history', 'History'], ['reports', 'Reports'], ['entry', 'New flight']];

const state = {
  store: null, book: null, handle: null, view: 'summary', params: {}, notices: [], busy: false,
  failure: '', today: localToday(), update: null, broken: false,
  // Google Drive: null while it cannot be used. `driveSetUp` is as place() in where.js takes it, and `waitedFor`
  // the action pressed before that was known. `newFile` is the first save's file, until it is made.
  drive: null, driveSetUp: undefined, waitedFor: null, waiting: false, newFile: {}, named: { as: {}, copy: {} },
  // What the page was last drawn from: the book, and in the header where Save goes and what it says is saved.
  drawnBook: null, shownWhere: '', shownSaved: '',
  // For the Save button: whether a save is under way, and when one to Drive last came through, in ms.
  saving: false, savedAt: 0,
};

const driveFile = driveMemory(() => window.localStorage);
// The remembered Drive file, unless it was for another logbook than the one open.
const lastDriveFile = () => driveFile.read(state.book?.bookId);
// The answer to "Google Drive or this device?".
const whereChoice = choiceMemory(() => window.localStorage);
const remembered = () => ({ choice: whereChoice.read(), file: lastDriveFile() });
// Where opening and Quick Save go now.
const place = () => placeFor({ driveSetUp: state.driveSetUp, ...remembered() });
const usesDrive = () => wantsDrive(remembered());
// The remembered Drive file as the store takes a place.
const inDrive = () => ({ drive: lastDriveFile()?.id ?? null });
// Whether what counts as saved is what Drive holds, even while Drive cannot be used, or files on this device.
const countsDrive = () => place() !== 'device' && usesDrive();
const savePlace = () => (countsDrive() ? inDrive() : undefined);
const unsaved = () => state.store.unsaved(state.book, savePlace()).count;
// What the header's count is made of.
const savedNow = () => {
  const { lines, count, rest } = state.store.unsaved(state.book, savePlace());
  return { exported: lines !== null, unshared: lines ? lines.length : count, drive: countsDrive(), rest };
};
// Where opening and Quick Save go, to tell whether that is still what the header shows. Two files may have one name.
const whereNow = () => JSON.stringify([place(), usesDrive(), lastDriveFile()?.id, lastDriveFile()?.name, state.handle?.name]);

const root = document.getElementById('app');

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// A message's body, and the label of a button in it, may be a function if what it says can change while it stands.
const now = value => (typeof value === 'function' ? value() : value);

// Messages stay until dismissed. `kind` is info, warning or error.
function notify(kind, title, body = [], actions = []) {
  const key = `${kind}|${title}|${el('div', {}, now(body)).textContent}`;
  state.notices = addNotice(state.notices, { key, kind, title, body, actions });
  render();
  // Messages sit at the top; the pilot may be far down the page. Behind the calculator, on the way back.
  if (calcFrom) calcFrom.y = 0;
  else window.scrollTo(0, 0);
}

const dismiss = notice => {
  state.notices = state.notices.filter(n => n !== notice);
  render();
};

const drawNotice = notice => el('div', { class: `notice notice-${notice.kind}`, role: notice.kind === 'error' ? 'alert' : 'status' },
  el('h2', {}, notice.title),
  now(notice.body),
  el('div', { class: 'notice-actions' },
    notice.actions.map(([label, run]) => el('button', {
      type: 'button', class: 'button primary',
      onclick: () => {
        dismiss(notice);
        run();
      },
    }, now(label))),
    el('button', { type: 'button', class: 'button', onclick: () => dismiss(notice) }, 'Dismiss')));

function noticeBox(notice) {
  notice.box = drawNotice(notice);
  return notice.box;
}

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
    changes.matches.length > 0 && el('section', { 'data-list': 'matches' },
      el('h3', {}, 'Names matched differently'),
      el('p', {}, 'A newer copy says otherwise of who these are. What was typed is not changed. To change it back, open People and names on the Summary.'),
      el('ul', {}, changes.matches.map(t => el('li', {}, t)))),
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

// Entries of the file that a save wrote over, or put back, though they were not as at the last save, as sections of a message.
const LONG_LIST = 20;
const long = (n, items) => (n > LONG_LIST ? el('details', {}, el('summary', {}, `Show all ${n}`), items) : items);
const titleList = (intro, titles) => titles.length > 0 && [el('p', {}, intro),
  long(titles.length, el('ul', {}, titles.map(t => el('li', {}, t))))];
function overwrittenList(result, before, saved, sure = true) {
  const { replaced, removed, restored } = overwritten(result, before, saved);
  if (!replaced.length && !removed.length && !restored.length) return [];
  return [el('section', { 'data-list': 'overwritten' },
    el('h3', {}, 'Written over in the file'),
    el('p', {}, saved ? 'The file did not hold these as they were at your last save: another device changed or deleted them, or an earlier save '
      + 'got there without an answer.' : 'Flightlog has no record of your last save there, so your own changes may be among these.',
    ` This device’s change or undo is newer, so ${sure ? 'it went in' : 'it went in if this save got there'}. `
      + `If you want the other values, enter them again.${restored.length ? ' If an entry should stay deleted, delete it again.' : ''}`),
    replaced.length > 0 && long(replaced.length, changeList(replaced, 'In the file before', 'Now')),
    titleList('Taken out of the file:', removed),
    titleList('Deleted in the file, but changed here later, so put back:', restored))];
}

// What opened files have that was not taken from them, as keptOver() gives it. `next` says what a save does to them.
const keptList = (kept, saved, next) => kept.length > 0 && el('section', { 'data-list': 'kept' },
  el('h3', {}, 'Not taken from the file'),
  el('p', {}, saved ? 'This is not as it was when you last saved or opened your logbook here: another device changed it, or the file is '
    + 'another copy.' : 'Flightlog has no record of your last save there, so your own changes may be among these.',
  ` This device’s change is newer, so it is kept. ${next} If you want what the file has, enter it again.`),
  kept.map(({ name, replaced, removed, restored }) => [
    kept.length > 1 && el('h4', {}, name),
    replaced.length > 0 && long(replaced.length, changeList(replaced, 'In the file', 'Kept here')),
    titleList('In the file, but deleted here later, so left out:', removed),
    titleList('Deleted in the file, but changed here later, so kept:', restored),
  ]));

const counts = ({ added, replaced, removed }) => (
  `${added} added, ${replaced.length} replaced, ${removed} removed.`);

// Said to a screen reader where no card is shown. On the body, as render() replaces everything in the app.
const live = el('div', { class: 'sr-only', role: 'status' });
document.body.append(live);
function announce(text) {
  // Cleared first, so that the same words said again are heard.
  live.textContent = '';
  // Behind a modal window nothing is read, so it goes into the one that is open.
  (document.querySelector('dialog[open]') ?? document.body).append(live);
  setTimeout(() => { live.textContent = text; }, 100);
}

const anything = parts => [parts].flat(Infinity).some(Boolean);

// Whether a save has waited too long, for the outline of Save and, on a phone, the bar at the foot of the page.
const nudge = createNudge();
let nudged = false;
const CHECK_NUDGE = 30000;
// How long Save takes to go from green back to blue after a save to Google Drive.
const SAVED_MS = 18000;
let savedTimer = null;

const sinceSaved = () => Date.now() - state.savedAt;

function flashSaved() {
  state.savedAt = Date.now();
  clearTimeout(savedTimer);
  // With no animation it would else stay green.
  savedTimer = setTimeout(() => root.querySelector('.save')?.classList.remove('saved'), SAVED_MS);
}

const nudgeText = el('span', {});
const nudgeBar = el('div', { class: 'save-nudge', role: 'status', hidden: true }, nudgeText,
  el('button', { type: 'button', class: 'button', 'data-action': 'nudge-later', onclick: () => {
    nudge.later(Date.now());
    showNudge();
  } }, 'Later'),
  // Just what the header's Quick Save does.
  el('button', { type: 'button', class: 'button primary', 'data-action': 'nudge-save', onclick: () => pressShown('save', state.shownWhere) }, 'Quick Save'));
document.body.append(nudgeBar);
// It grows with its text, and the page keeps that much free.
new ResizeObserver(() => document.documentElement.style.setProperty('--nudge', `${nudgeBar.offsetHeight}px`)).observe(nudgeBar);

// A save to a file on this device leaves the wait for one to Drive as it was.
const deviceSaved = () => {
  if (!countsDrive()) nudge.reset();
};

// Changes nothing but the outline and the bar, so that whoever is typing keeps their place.
function showNudge() {
  const time = Date.now();
  if (state.book && state.store) {
    const { lines, count } = state.store.unsaved(state.book, savePlace());
    // Those from before the page was opened are as old as the latest of them, at least.
    // Pins from before they had a time are at zero, which says nothing of how long.
    const began = (!nudged && lines?.length && Date.parse(lines[0].updated)) || time;
    nudged = true;
    nudge.update({ count: isSample(state.book) ? 0 : count, known: lines !== null }, time, began);
  } else if (state.store) {
    nudged = true;
    nudge.reset();
  }
  const overdue = !state.busy && !state.failure && !state.broken && nudge.overdue(time);
  root.querySelector('.save')?.classList.toggle('overdue', overdue);
  const text = overdue ? nudge.text(time) : '';
  if (nudgeText.textContent !== text) nudgeText.textContent = text;
  nudgeBar.hidden = !overdue;
  document.documentElement.classList.toggle('nudging', overdue);
}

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

// Whether the page still shows what is so. Compared with what was drawn, not with what was so a moment ago:
// where opening and Quick Save go is read afresh each time, and another tab may have changed it since.
const isStale = () => localToday() !== state.today || whereNow() !== state.shownWhere
  || (state.book && JSON.stringify(savedNow()) !== state.shownSaved)
  || (state.book !== state.drawnBook && JSON.stringify(state.book) !== JSON.stringify(state.drawnBook));

const UNREADABLE = 'The stored logbook could not be read again';

// Picks up what other tabs have done. Draws again only if something differs, so that a click
// which brought the window forward is not lost. Nothing is loaded under an open form, so that
// the page and the book it was drawn from stay alike.
async function refresh() {
  if (!state.store || state.failure || document.hidden || document.querySelector('dialog')) return;
  try {
    const stored = await state.store.load();
    // The one in hand is kept if it is the same, and with it what was worked out from it.
    if (stored && JSON.stringify(stored) !== JSON.stringify(state.book)) state.book = stored;
  } catch (error) {
    // Every return to the tab tries again: say it once.
    if (!state.notices.some(n => n.title === UNREADABLE)) notify('error', UNREADABLE, el('p', {}, error.message));
    return;
  }
  const failed = state.notices.some(n => n.title === UNREADABLE);
  state.notices = state.notices.filter(n => n.title !== UNREADABLE);
  if (failed || isStale()) render();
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
// `saving` is for what the Save button shows.
async function run(failureTitle, work, { saving = false } = {}) {
  if (state.busy) return;
  state.busy = true;
  state.saving = saving;
  const done = work();
  render();
  try {
    await done;
  } catch (error) {
    notify('error', failureTitle, el('p', {}, error.message));
  } finally {
    state.busy = false;
    state.saving = false;
    render();
  }
}

// Shows what merging `files` would change before anything is kept. Returns false if declined. `kept` is a keptList():
// it changes nothing here, so it is shown with the rest but is no reason to ask.
async function review(changes, kept, sides = MERGE_SIDES) {
  if (!changes.replaced.length && !changes.removed.length && !changes.conflicts.length
    && !changes.clashes.length && !changes.doubled.length && !changes.stripped.length
    && !changes.dropped.length && !changes.matches.length) return true;
  return await dialog({
    title: 'Review changes before merging',
    body: [kept, changeReport(changes, sides)],
    actions: [['Cancel', null], ['Merge', true, 'button primary']],
  }) === true;
}

// Says where Quick Save will put the logbook.
const targetNow = () => targetText({
  where: place(), driveFile: lastDriveFile(), handle: state.handle, saveOver: canSaveOver(),
  noDrive: state.driveSetUp === false && usesDrive(),
});

// For a message. Nothing while it is not yet known.
const targetLine = () => {
  const text = targetNow();
  return text && el('p', { class: 'target' }, `${text}.`);
};

// How to get at the files on this device. Quick Save does only while the device is what is used.
const TOOLS = 'in the File menu';
const deviceOpenWords = () => `choose “Open a file on this device” ${TOOLS}`;
const deviceSaveWords = () => (place() === 'device' ? 'press Quick Save'
  : `choose “This device” under “Quick Save goes to” ${TOOLS}, then press Quick Save`);

// The buttons that save to this device, naming the file. "Instead" downloads if no file was opened here.
const insteadLabel = saveOver => () => (
  `Save to this device instead (${deviceFileText({ handle: state.handle, saveOver })})`);

// For a message about a file on this device, to a pilot who saves to Drive, whether or not it can be used now.
const notInDrive = () => state.book && usesDrive() && state.store.unsaved(state.book, inDrive()).count > 0
  && el('p', { class: 'warning' }, `This does not change Google Drive. ${place() === 'drive'
    ? 'Press Quick Save to put your changes there.'
    : 'It cannot be used here now, so what is on this device may not be there yet.'}`);

// Merges an opened file in, after showing what that would change. `keep` makes it the file to save to.
// `from` is the place of a file in Drive, as the store takes it; without it the file is on this device.
async function bringIn(opened, keep, from = undefined) {
  const before = state.book;
  let changes = null;
  let result = null;
  // A phone's copy is something to merge in, not the file to keep up to date.
  const phone = isPhoneCopy(opened.name);
  // Before the file counts as the last save, or the next save would write over these without a word.
  let kept = [];
  const known = before && state.store.lastSaved(before, from);
  const notTaken = () => keptList(kept, known, phone ? 'Saving does not write into this copy, so it stays as it is.'
    : `The next save into ${opened.name} writes over what it has.`);
  if (before) {
    result = merge(before, opened.book);
    changes = describeChanges(result, before, opened.book);
    kept = keptOver(result.book, [opened], before, known);
    if (!await review(changes, notTaken())) return;
  }
  const saved = await state.store.save(opened.book, { fromFile: !phone });
  setBook(saved.book);
  // With nothing here before, nothing was merged.
  const duplicates = before ? newDuplicates(before, saved.book) : [];
  let failure = null;
  if (!phone) {
    // First, so that another tab told of the file finds the record.
    failure = await record(() => state.store.markExported(opened.book, from));
    keep();
  }
  persist();
  const loaded = saved.book.flights.filter(isFlight).length;
  const about = () => [
    phone && el('p', {}, `${opened.name} is a copy shared from a phone, so it is not used as the save target. `
      + 'Press Quick Save to write what it added to your logbook.'),
    el('p', {}, before ? counts(result) : `${plural(loaded, 'flight')} loaded.`),
    targetLine(),
    !from && notInDrive(),
    failure,
  ];
  notify(phone || failure || kept.length || duplicates.length ? 'warning' : 'info',
    before ? `${opened.name} opened and merged` : `${opened.name} opened`,
    () => [about(), duplicateList(duplicates), notTaken(), changes && changeReport(changes, MERGE_SIDES)]);
}

const NOT_OPENED = 'The logbook was not opened';

// One file or several from this device.
function openDevice() {
  run(NOT_OPENED, async () => {
    // Several only into a logbook. The start screen takes one.
    const files = await openBooks(globalThis, Boolean(state.book));
    if (files.length > 1) await mergeSeveral(files);
    else if (files.length) {
      const [opened] = files;
      try {
        if (opened.error) throw new Error(opened.error);
        await bringIn(opened, () => { if (becomesTarget(files)) state.handle = opened.handle; });
      } catch (error) {
        throw new Error(`${opened.name}: ${error.message}`);
      }
    }
  });
}

const refusedList = refused => refused.length > 0 && el('section', { 'data-list': 'refused' },
  el('h3', {}, 'Refused files'), el('ul', {}, refused.map(t => el('li', {}, t))));

// Merges all after one review. Which file Save writes to stays as it was.
async function mergeSeveral(files) {
  const before = state.book;
  const { book: planned, accepted, refused } = planMerge(before, files);
  const known = state.store.lastSaved(before);
  const notTaken = (book, list) => keptList(keptOver(book, list.map(({ file }) => file), before, known), known,
    'None of these files is changed now. If you save into one of them, that writes over what it has.');
  const changesOf = list => Object.fromEntries(['replaced', 'removed', 'conflicts', 'clashes', 'doubled', 'stripped', 'dropped', 'matches']
    .map(key => [key, list.flatMap(({ found }) => found[key])]));
  if (accepted.length && !await review(changesOf(accepted), notTaken(planned, accepted))) {
    if (refused.length) notify('warning', 'Nothing was merged', refusedList(refused));
    return;
  }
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
  const joined = joinOptions(after.options, merged.map(({ file }) => file));
  const optionsFailure = JSON.stringify(joined.options) !== JSON.stringify(after.options) && await record(async () => {
    after = (await state.store.save({ ...after, options: joined.options }, { fromFile: true })).book;
    setBook(after);
  });
  const total = {
    added: merged.reduce((sum, { result }) => sum + result.added, 0),
    replaced: merged.flatMap(({ result }) => result.replaced),
    removed: merged.reduce((sum, { result }) => sum + result.removed, 0),
  };
  const duplicates = newDuplicates(before, after);
  const left = notTaken(after, merged);
  if (merged.length) persist();
  notify(failed ? 'error' : optionsFailure || left || refused.length || duplicates.length ? 'warning' : 'info',
    merged.length ? `${plural(merged.length, 'file')} merged` : 'Nothing was merged', () => [
      failed && el('section', {},
        el('h3', {}, 'Not merged'),
        el('p', {}, `This device could not keep the changes: ${failed.message} Open these files again:`),
        el('ul', {}, accepted.slice(merged.length).map(({ file }) => el('li', {}, file.name)))),
      merged.length > 0 && el('p', {}, `${counts(total)} Press Quick Save to write them to your logbook.`),
      merged.length > 0 && targetLine(),
      merged.length > 0 && notInDrive(),
      optionsFailure,
      joined.differ.length > 0 && el('p', {}, 'The files do not all have the same options in them. This device now has '
        + `${joined.differ.map(key => `${key}: ${JSON.stringify(joined.options[key])}`).join(', ')}. A save into a file `
        + 'that is already there keeps that file’s options.'),
      refusedList(refused),
      duplicateList(duplicates),
      left,
      changeReport(changesOf(merged), MERGE_SIDES),
    ]);
}

// A download cannot be confirmed from the page, so the pilot says whether the file is there. It is on this
// device, wherever opening and Quick Save go by then.
function askAboutDownload(written, explanation) {
  notify('warning', 'Check the download', () => [el('p', {}, explanation()), notInDrive()], [['Yes, the file is saved', async () => {
    const failure = await record(async () => {
      await state.store.markExported(written);
      deviceSaved();
    });
    if (failure) notify('warning', 'Saved, but not recorded here', failure);
    else {
      if (!countsDrive()) flashSaved();
      announce('Marked as saved.');
      render();
    }
  }]]);
}

const NOT_SAVED = 'The logbook was not saved';
const OPEN_FIRST = 'Open your logbook file first?';

function writeFile() {
  run(NOT_SAVED, async () => {
    const before = state.book;
    const handle = state.handle;
    const saved = state.store.lastSaved(before);
    const result = await saveBook(before, handle);
    if (result.how === 'downloaded') {
      askAboutDownload(result.book, () => 'logbook.json was downloaded from this device’s copy. It does not include '
        + 'changes made to your logbook file since it was last opened here. If the file may have changed '
        + `elsewhere, ${deviceOpenWords()} first, then ${deviceSaveWords()} again. `
        + 'To let the download replace your original, turn on “Ask where to save each file” in your browser’s download settings.');
      return;
    }
    const changes = describeChanges(result, before);
    const over = overwrittenList(result, before, saved);
    // What is kept here may hold more than the file: another tab can merge in between.
    let kept = result.book;
    const failure = await record(async () => {
      kept = (await state.store.save(result.book, { fromFile: true })).book;
      setBook(kept);
      await state.store.markExported(result.book);
      deviceSaved();
    });
    const duplicates = newDuplicates(before, kept);
    persist();
    state.notices = state.notices.filter(n => ![NOT_SAVED, OPEN_FIRST].includes(n.title));
    if (!failure && !countsDrive()) flashSaved();
    const held = () => (result.added || result.replaced.length || result.removed) > 0
      && el('p', {}, `The file also held changes: ${counts(result)}`);
    const rest = () => [failure, notInDrive(), duplicateList(duplicates), over, changeReport(changes, SAVE_SIDES)];
    const body = () => {
      const [first, second, ...others] = rest();
      return [first, second, held(), ...others];
    };
    // A card only for what the pilot must know: the button and the header say that it saved.
    if (onlyAdditions(result, before, rest())) announce(`Saved to ${handle.name}. ${result.added} added from the file.`);
    else if (anything(body())) {
      notify(failure || over.length || changes.conflicts.length || changes.stripped.length || changes.dropped.length
        || changes.matches.length || duplicates.length ? 'warning' : 'info', `Saved to ${handle.name}`, body);
    } else announce(`Saved to ${handle.name}.`);
  }, { saving: true });
}


function save() {
  // A browser that can save over a file only needs to be shown which one.
  if (state.handle || !canSaveOver()) {
    writeFile();
    return;
  }
  state.notices = state.notices.filter(n => n.title !== OPEN_FIRST);
  notify('warning', OPEN_FIRST, () => el('p', {}, state.store.hasExport()
    ? `Open it, then ${deviceSaveWords()} to write straight into it, keeping any changes made elsewhere. `
      + 'A downloaded copy holds only what this device has.'
    : 'If you already have a file for this logbook, open it first. If not, download one now.'),
  [['Open my file', openDevice], ['Download a copy', writeFile]]);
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
// `ways` gives the buttons of the message shown if either fails, and `more` anything else to say in it.
function runDrive(failureTitle, ask, use, ways, { more, ...options } = {}) {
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
        more?.(error),
        state.book && unsaved() > 0
          && el('p', {}, 'Your changes are kept on this device and still count as unsaved. Trying again is safe.'),
        error.replaced && el('p', { class: 'warning' }, 'Your save went over one that someone else had just made: '
          + `${error.replaced.map(versionText).join('; ')}. ${KEPT_IN_DRIVE} The next save to Google Drive merges it back in.`),
        error.sent && strippedList(strippedLines(error.sent)),
        error.sent && droppedList(droppedLines(error.sent)),
        error.sent && overwrittenList(error.sent, state.book, state.store.lastSaved(state.book, inDrive()), false),
      ], ways(error));
    } finally {
      state.waiting = false;
    }
  }, options);
}

const NOW_DRIVE = 'Quick Save now goes to Google Drive';
const DRIVE_NOT_OPENED = 'The logbook was not opened from Google Drive';
const DRIVE_NOT_SAVED = 'The logbook was not saved to Google Drive';
const COPY_NOT_SAVED = 'The copy was not saved to Google Drive';

// Questions and failures that a finished Drive action has settled. Their buttons must not linger.
const clearDriveNotices = () => {
  state.notices = state.notices.filter(n => ![DRIVE_NOT_OPENED, DRIVE_NOT_SAVED, NOW_DRIVE].includes(n.title));
};

function openDrive(last = null) {
  const choose = files => chooseDriveFile(files, { title: 'Open from Google Drive' });
  runDrive(DRIVE_NOT_OPENED, () => openFromDrive(state.drive, last, { choose }), async opened => {
    if (opened) await bringIn(opened, () => {
      driveFile.write({ ...opened, bookId: opened.book.bookId });
      whereChoice.write('drive');
      clearDriveNotices();
      // Chosen, so it is a copy no longer.
      if (opened.copy) {
        state.drive.unmarkCopy(opened.id).catch(() => {
          notify('warning', `${opened.name} is still marked as a copy`, el('p', {}, 'Google could not be told. The next '
            + 'Quick Save tries again; until then other devices do not use it by themselves.'));
          render();
        });
      }
    }, { drive: opened.id });
  }, () => [['Try again', () => openDrive(last)], last && ['Choose another file', () => openDrive()],
    state.book && saveHere].filter(Boolean));
}

// A version waiting to be merged into the file "Save as" read, that is not in the new one.
function notCarried(version, old) {
  const why = version.why === 'unread' ? 'Google would not give it out' : NOT_MERGED[version.why];
  const said = `${old.name} was written over ${versionText(version)}, which is not in the new file: ${why}.`;
  if (version.why === 'missing') return said;
  if (!version.kept) return `${said} Google could not be told to keep it, and drops old versions after about 30 days. ${KEPT_IN_DRIVE}`;
  return `${said} Google was told to keep it with ${old.name}. ${KEPT_IN_DRIVE}${version.why === 'unread'
    ? ` Choosing ${old.name} again and pressing Quick Save tries to merge it.` : ''}`;
}

// What a save into Drive did, once Google has confirmed it. `startedWith` is the ID of the remembered file when
// the save began. `saveAs` is {old}, after "Save as", with the remembered file: `result.old` is the file read for
// it, and nothing was written over.
async function savedToDrive(before, result, startedWith, saveAs = null) {
  flashSaved();
  const changes = describeChanges(result, before);
  const old = saveAs && (result.old ?? saveAs.old);
  const known = state.store.lastSaved(before, { drive: saveAs ? old?.id ?? null : result.file.id });
  const notTaken = old && overwritten(result, before, known);
  const over = !saveAs ? overwrittenList(result, before, known)
    : notTaken && Object.values(notTaken).some(list => list.length)
      ? [keptList([{ name: old.name, ...notTaken }], known, `${old.name} itself is not changed.`)] : [];
  // What is kept here may hold more than the file: another tab can merge in between.
  let kept = result.book;
  // Another tab may have saved as, or opened another file, meanwhile: that choice stands.
  const unchangedFile = () => driveFile.read(result.book.bookId)?.id === startedWith;
  let moved = false;
  const failure = await record(async () => {
    // Removed in another tab while Google was working: do not put it back.
    if ((await state.store.load())?.bookId !== result.book.bookId) {
      throw new Error('the logbook was removed from it meanwhile.');
    }
    kept = (await state.store.save(result.book, { fromFile: true })).book;
    setBook(kept);
    moved = !unchangedFile();
    if (moved) return;
    await state.store.markExported(result.book, { drive: result.file.id });
    nudge.reset();
    moved = !unchangedFile();
    if (moved) return;
    // A file still remembered here is one that could not be used.
    if (result.unsettled) driveFile.forget();
    else driveFile.write({ ...result.file, bookId: result.book.bookId });
    whereChoice.write('drive');
  });
  const duplicates = newDuplicates(before, kept);
  persist();
  clearDriveNotices();
  const using = lastDriveFile();
  const switched = using?.id === result.file.id && !failure && !moved;
  const still = () => (countsDrive() && using ? `Quick Save still uses ${using.name}.` : `${targetNow()}.`);
  const warn = failure || moved || result.unreadable?.length || result.oldGone || over.length || result.unmerged.length || result.unchecked || changes.conflicts.length || changes.stripped.length
    || changes.dropped.length || changes.matches.length
    || result.doubled || result.unsearched || duplicates.length;
  const held = (result.added || result.replaced.length || result.removed) > 0
    && el('p', {}, `${old ? old.name : 'The file'} also held changes: ${counts(result)}`);
  const body = [
    saveAs && switched && el('p', {}, `Quick Save and Open now use ${result.file.name}.`
      + (old ? ` ${old.name} stays in Drive unchanged, and other devices keep using it until they choose the new one.` : '')),
    saveAs && !switched && el('p', { class: 'warning' }, `${result.file.name} was made in Google Drive, but this device `
      + `did not change over to it. ${still()}`),
    !saveAs && moved && el('p', { class: 'warning' }, 'The file Quick Save uses was changed while this save was under '
      + `way, so that was left as it is. ${still()} What was saved is also kept on this device; press Quick Save to `
      + 'put it there.'),
    result.oldGone && el('p', { class: 'warning' }, `${saveAs.old.name} ${result.oldGone === 'trashed'
      ? 'is in Google Drive’s trash' : 'was not found'}, so it was not read. The new file holds what is on this device`
      + `${old.id === saveAs.old.id ? '.' : ` and in ${old.name}.`}`),
    result.unreadable?.length > 0 && el('p', { class: 'warning' },
      `Could not be read, so it is not known what is in: ${result.unreadable.join(', ')}.`),
    result.unmerged.map(version => el('p', { class: 'warning' }, version.old ? notCarried(version, old)
      : 'The file was written over '
        + `${versionText(version)}, which could not be merged: ${NOT_MERGED[version.why]}.`
        + `${version.why === 'missing' ? '' : ` ${KEPT_IN_DRIVE}`}`)),
    result.unchecked && el('p', { class: 'warning' }, 'Your changes are in the file, but it could not be checked '
      + `whether someone else saved ${saveAs && old ? old.name : 'it'} at the same moment. If somebody may have, look in `
      + 'Google Drive: right-click the file, then Manage versions.'),
    result.doubled && el('p', { class: 'warning' }, 'Google Drive now holds more than one file for this logbook, '
      + 'perhaps because another device saved for the first time just now. Nothing was deleted. '
      + (result.unsettled
        ? 'No file was chosen, so the next Quick Save asks again. '
        : `This device now saves to ${result.file.name}. `)
      + 'Use the same file on every device. If one holds entries the other lacks: with “Choose another Drive '
      + `file…” ${TOOLS}, open the one you do not want to keep, then the one to keep, then press Quick Save, which `
      + 'writes to the last one opened. Only then move the other to the trash in Google Drive. Their times of last change tell them apart.'),
    result.unsearched && el('p', { class: 'warning' }, 'It could not be checked whether another device made a '
      + 'file for this logbook at the same moment. If one may have, look in Google Drive for a second logbook.json.'),
    failure,
    result.found && el('p', {}, 'This logbook was already in Google Drive, so it was saved into that file.'),
    held,
    !result.pinned && el('p', { class: 'note' },
      'Google was not told to keep this version for good. That is tried again at the next save.'),
    duplicateList(duplicates),
    over,
    changeReport(changes, SAVE_SIDES),
  ];
  // As above. A file newly made, or one Quick Save did not use before, is said too.
  const newTarget = startedWith !== result.file.id;
  const title = `Saved to ${result.file.name} in Google Drive`;
  const rest = body.filter(part => part !== held);
  if (newTarget && !anything(rest)) body.push(el('p', {}, `Quick Save and Open now use ${result.file.name}.`));
  if (!newTarget && onlyAdditions(result, before, rest)) announce(`${title}. ${result.added} added from the file.`);
  else if (anything(body)) notify(warn ? 'warning' : 'info', title, body);
  else announce(`${title}.`);
}

const saveHere = [insteadLabel(false), writeFile];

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
    async result => { if (result) await savedToDrive(before, result, file?.id); },
    () => [['Try again', () => createDriveFile(insteadOf)], saveHere], { saving: true });
}

// "Save as" (`kind` 'as') and "Save a copy" ('copy'): the files are listed, then a name is asked for.
function nameDriveFile(kind) {
  const failure = kind === 'as' ? DRIVE_NOT_SAVED : COPY_NOT_SAVED;
  runDrive(failure, async () => {
    await state.drive.connect();
    return state.drive.list();
  }, files => askName(kind, files), () => [['Try again', () => nameDriveFile(kind)]]);
}

function askName(kind, files, taken = '') {
  const current = lastDriveFile();
  const as = kind === 'as';
  const inUse = name => `A file named ${name} is already in Google Drive. Choose another name.`;
  const attempt = state.named[kind];
  const pending = !taken && attempt.sent && attempt.bookId === state.book.bookId ? attempt.name : undefined;
  askFileName({
    title: as ? 'Save as to Google Drive' : 'Save a copy to Google Drive',
    intro: as ? [
      'A new file is made holding the whole logbook. Quick Save and Open use it from then on.',
      current && `${current.name} stays in Drive unchanged from then on, and other devices keep using it until they `
        + 'choose the new one.',
    ].filter(Boolean) : [
      'A new file is made holding the logbook as it is on this device. Quick Save and Open go on as before, and '
        + 'nothing counts as saved because of it.',
    ],
    // After a try that may have made the file, the same name finds it again.
    suggestion: pending ?? freeName(files, taken || (as ? current?.name ?? 'logbook.json' : `logbook-copy-${localToday()}.json`)),
    problem: taken && inUse(taken),
    action: as ? 'Save as' : 'Save a copy',
    problemWith: typed => {
      const made = driveName(typed);
      const own = made.name && pendingName(state.named[kind], state.book, made.name);
      return made.name && nameTaken(files, made.name, own) ? { problem: inUse(made.name) } : made;
    },
    save: name => (as ? saveAsDrive : saveDriveCopy)(name),
  });
}

function saveAsDrive(name) {
  // Read now: another tab may have changed which file is current.
  const old = lastDriveFile();
  const before = state.book;
  const save = () => saveAsOnDrive(state.drive, before, state.named.as, {
    name, from: old?.id, checks: state.store.driveChecks,
    choose: files => chooseDriveFile(files, {
      title: 'Which file should the new one start from?', intro: 'More than one file holds this logbook. Choose one.',
    }),
    confirm: merged => review(describeChanges(merged, before), null, SAVE_SIDES),
  });
  runDrive(DRIVE_NOT_SAVED, save, async result => {
    if (!result) return;
    // Made by someone else since the files were listed.
    if (result.inUse) askName('as', await state.drive.list(), name);
    else await savedToDrive(before, result, old?.id, { old });
  }, () => [['Try again', () => saveAsDrive(name)], saveHere], { saving: true, more: mayBeThere(state.named.as, name) });
}

// After a failure that says nothing of whether Drive made the file.
const mayBeThere = (attempt, name) => error => attempt.sent && ['offline', 'busy', 'signin', 'cancelled'].includes(error.kind)
  && el('p', { class: 'warning' }, `A file named ${name} may already be in Google Drive. Trying again with the same `
    + 'name finds it, and does not make a second one.');

// Changes nothing about saving: no record, no remembered file.
function saveDriveCopy(name) {
  const before = state.book;
  runDrive(COPY_NOT_SAVED, () => saveCopyToDrive(state.drive, before, state.named.copy, { name }), async result => {
    if (result.inUse) {
      askName('copy', await state.drive.list(), name);
      return;
    }
    state.notices = state.notices.filter(n => n.title !== COPY_NOT_SAVED);
    notify(result.stale ? 'warning' : 'info', `A copy was saved as ${result.file.name} in Google Drive`, [
      result.stale && el('p', { class: 'warning' }, 'It was made at the earlier try and does not hold what has '
        + 'changed since. To keep that too, save another copy under a new name.'),
      el('p', {}, 'Quick Save goes on as before, and what counts as unsaved has not changed.'),
    ]);
  }, () => [['Try again', () => saveDriveCopy(name)]], { more: mayBeThere(state.named.copy, name) });
}

// A download with a name of its own. No file is written over, and nothing counts as saved because of it.
function saveDeviceCopy() {
  run('The copy was not saved', async () => {
    const name = `logbook-copy-${localToday()}.json`;
    await saveBook(state.book, null, globalThis, name);
    notify('info', 'A copy was downloaded', el('p', {}, `${name} holds the logbook as it is on this device. Check that `
      + 'it arrived. Quick Save goes on as before, and what counts as unsaved has not changed.'));
  });
}

function saveDrive() {
  // Read now: another tab or version may have opened another file, or removed the logbook.
  const file = lastDriveFile();
  if (!file) {
    createDriveFile();
    return;
  }
  const before = state.book;
  const save = () => saveToDrive(state.drive, file.id, before, { checks: state.store.driveChecks, unmark: true });
  runDrive(DRIVE_NOT_SAVED, save, result => savedToDrive(before, result, file.id), error => {
    const again = ['Try again', saveDrive];
    const other = ['Choose another file', () => openDrive()];
    const create = ['Make a new file', () => createDriveFile(file.id)];
    if (['missing', 'trashed'].includes(error.kind)) return [other, create, again, saveHere];
    // No kind: the file could be read but is not this logbook, or cannot be used as it.
    if (!error.kind) return [other, create, saveHere];
    if (error.kind === 'refused') return [other, saveHere];
    return [again, saveHere];
  }, { saving: true });
}

function signOutOfDrive() {
  state.drive.signOut();
  state.newFile = {};
  state.named = { as: {}, copy: {} };
  notify('info', 'Signed out of Google', el('p', {},
    'Google has been asked to withdraw Flightlog’s access on all your devices. Each asks again when next used.'));
}

const NOT_READY = 'Google Drive is not ready yet';
const LOST = 'Google Drive cannot be used now';
const READY = 'Google Drive can be used now';
const MOVED = 'Nothing was opened or saved yet';
// What says how things stand with Drive, and is over once opening or saving is asked for or changed.
const clearWhereNotices = () => {
  state.notices = state.notices.filter(n => ![NOT_READY, LOST, READY, MOVED, NOW_DRIVE].includes(n.title));
};

// The File menu's Open and the header's Quick Save: to Drive or to this device, asking if that has not been settled.
function press(action) {
  if (state.busy) return;
  clearWhereNotices();
  const where = place();
  const saving = action === 'save';
  const here = saving ? [insteadLabel(canSaveOver()), save] : ['Open a file on this device', openDevice];
  if (where === 'device') (saving ? save : openDevice)();
  else if (where === 'drive') {
    if (saving) saveDrive();
    else openDrive(lastDriveFile());
  } else if (where === 'ask') askWhere(action);
  else if (where === 'lost') {
    notify('error', LOST, [
      el('p', {}, `Nothing was ${saving ? 'saved' : 'opened'}. Flightlog could not read its Google Drive settings `
        + 'from this site. Check that this device is online, then try again.'),
      el('p', {}, 'Your logbook is kept on this device. You can use a file on this device meanwhile. That does not change Google Drive.'),
    ], [['Try again', () => {
      state.driveSetUp = undefined;
      press(action);
      setUpDrive();
    }], here]);
  } else {
    state.waitedFor = action;
    notify('warning', NOT_READY, el('p', {}, 'It is still being looked into. Try again in a moment.'),
      [['Try again', () => press(action)], here]);
  }
}

// For a button that goes where the page said it would: `shown` is whereNow() from then. Where opening and Quick Save go is
// shared by every tab, so it may have changed under the page.
function pressShown(action, shown) {
  if (state.busy) return;
  if (shown === whereNow()) {
    press(action);
    return;
  }
  clearWhereNotices();
  notify('warning', MOVED, () => [
    el('p', {}, 'What opening and Quick Save use was changed in another tab of Flightlog. If this is right, '
      + (action === 'save' ? 'press Quick Save again.' : 'open it again from the File menu.')),
    targetLine(),
  ]);
}

function askWhere(action) {
  dialog({
    title: action === 'save' ? 'Save where?' : 'Open from where?',
    body: el('p', {}, 'This device remembers your answer. It can be changed in the File menu.'),
    actions: [['Cancel', null], ['A file on this device', 'device'], ['Google Drive', 'drive', 'button primary']],
    // Acted on within the click itself: a file picker or Google's window opens only while that counts.
    check: where => {
      whereChoice.write(where);
      press(action);
      render();
      return true;
    },
  });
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
  const { text, warn } = removalLines({
    lost: state.store.inNoFile(book), unsaved: unsaved(), drive: countsDrive(), name: lastDriveFile()?.name,
  });
  const shown = whereNow();
  const answer = await dialog({
    title: 'Remove the logbook from this device?',
    body: [
      text.map(line => el('p', { class: warn ? 'warning' : 'note' }, line)),
      el('p', {}, 'This removes the copy kept in this browser and any half-typed flight. Files you have saved are not '
        + 'touched.'),
      el('p', {}, 'Close other Flightlog tabs first: saving in one of them can put the logbook back.'),
    ],
    actions: [['Cancel', null], ['Save first', 'save'], ['Remove from this device', 'remove']],
  });
  if (answer === 'save') pressShown('save', shown);
  if (answer !== 'remove') return;
  run('The logbook was not removed', async () => {
    await state.store.remove(book);
    discardAllDrafts(() => window.localStorage);
    driveFile.forget();
    whereChoice.forget();
    // Not signed out: that would reach the pilot's other devices.
    state.drive?.forget();
    entry.discardAll();
    resetPages();
    warned.clear();
    Object.assign(state, { book: null, handle: null, view: 'summary', params: {}, notices: [], newFile: {}, named: { as: {}, copy: {} }, menuOpen: false });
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

const waitingLine = () => state.waiting && el('p', { class: 'drive-waiting', role: 'status' }, 'Waiting for Google Drive… ',
  el('button', { type: 'button', class: 'button', 'data-action': 'drive-stop', onclick: state.drive.cancel }, 'Stop'));

// The File menu in the header. Whether it is open is kept here, as the header is drawn anew.
const MENU = '.file-menu, [data-action="file-menu"]';
const fileButton = () => root.querySelector('[data-action="file-menu"]');

function closeMenu() {
  state.menuOpen = false;
  root.querySelector('.file-menu')?.remove();
  fileButton()?.setAttribute('aria-expanded', 'false');
}

// After a choice. `act` runs within the click itself: a file picker or Google's window opens only while that counts.
function choose(act) {
  closeMenu();
  fileButton()?.focus({ preventScroll: true });
  act();
  // The button is disabled while the choice is at work, so it gets the focus back afterwards.
  if (state.busy) state.returnFocus = true;
}

// `shown` is whereNow() as the menu was drawn.
function menuActions(shown) {
  const use = to => () => {
    whereChoice.write(to);
    clearWhereNotices();
    if (to === 'drive' && unsaved() > 0) {
      notify('warning', NOW_DRIVE, el('p', {}, 'The header now counts what is not known to be in Google Drive. Press '
        + 'Quick Save to put it there.'));
    } else render();
  };
  const here = place();
  return {
    // Where Quick Save goes elsewhere, or would ask, this entry still means Drive.
    Open: () => {
      if (here !== 'device' && here !== 'ask') pressShown('open', shown);
      else if (!state.busy) {
        clearWhereNotices();
        openDrive(lastDriveFile());
      }
    },
    'device-open': openDevice,
    calculator: openCalculator,
    'device-copy': saveDeviceCopy,
    'drive-save-as': () => nameDriveFile('as'),
    'drive-copy': () => nameDriveFile('copy'),
    'drive-other': () => openDrive(),
    'drive-sign-out': signOutOfDrive,
    'use-drive': use('drive'),
    'use-device': use('device'),
    'remove-book': removeBook,
  };
}

function menuPanel() {
  const acts = menuActions(whereNow());
  const { notes, open, save, choice, more, last } = fileMenu({
    where: place(), drive: Boolean(state.drive), signedIn: Boolean(state.drive?.signedIn()),
    driveSetUp: state.driveSetUp, usesDrive: usesDrive(),
  });
  const item = ({ action: name, label, href }) => (href
    // Closed after the link has been followed: one taken out of the page goes nowhere.
    ? el('a', {
      class: 'button', href, target: '_blank', rel: 'noopener', 'data-action': name,
      onclick: () => setTimeout(() => choose(() => {})),
    }, label)
    : action(label, () => choose(acts[name]), 'button', name));
  const group = items => el('div', { class: 'file-menu-group' }, items.map(item));
  // A setting, so the menu stays open: the arrow keys change it too.
  const radio = (value, label) => el('label', {}, el('input', {
    type: 'radio', name: 'quick-save-place', value, 'data-action': `use-${value}`, checked: choice.value === value,
    disabled: state.busy || (value === 'drive' && !choice.drive), onchange: () => acts[`use-${value}`](),
  }), label);
  return el('div', { class: 'file-menu', id: 'file-menu', role: 'group', 'aria-label': 'File' },
    notes.map(note => el('p', {}, note)),
    group(open),
    group(save),
    choice && el('fieldset', { class: 'file-menu-group' }, el('legend', {}, 'Quick Save goes to:'),
      radio('drive', 'Google Drive'), radio('device', 'This device')),
    group(more),
    el('div', { class: 'file-menu-last' }, item(last)));
}

function fileButtonAndMenu() {
  if (state.busy) state.menuOpen = false;
  const button = action('File', () => {
    if (state.menuOpen) {
      closeMenu();
      return;
    }
    state.menuOpen = true;
    button.setAttribute('aria-expanded', 'true');
    button.after(menuPanel());
  }, 'button', 'file-menu');
  button.setAttribute('aria-expanded', String(Boolean(state.menuOpen)));
  button.setAttribute('aria-controls', 'file-menu');
  return [button, state.menuOpen && menuPanel()];
}

// Drawing the header again must not lose the place in the menu, nor take the focus from elsewhere.
function keepingMenu(draw) {
  const held = document.activeElement?.closest?.(MENU) && document.activeElement.dataset.action;
  const scroll = root.querySelector('.file-menu')?.scrollTop;
  draw();
  const menu = root.querySelector('.file-menu');
  if (menu && scroll) menu.scrollTop = scroll;
  if (held) (root.querySelector(`header [data-action="${held}"]`) ?? fileButton())?.focus({ preventScroll: true });
  if (state.returnFocus && !state.busy) {
    state.returnFocus = false;
    if (document.activeElement === document.body) fileButton()?.focus({ preventScroll: true });
  }
}

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !state.menuOpen || document.querySelector('dialog')) return;
  event.preventDefault();
  closeMenu();
  fileButton()?.focus({ preventScroll: true });
});
document.addEventListener('pointerdown', event => {
  // A target already drawn over tells nothing of where the press was.
  if (!state.menuOpen || !event.target.isConnected || event.target.closest(MENU)) return;
  closeMenu();
  // A press on nothing that takes the focus leaves it on the page: File has it then.
  document.addEventListener('click', () => {
    if (document.activeElement === document.body) fileButton()?.focus({ preventScroll: true });
  }, { once: true });
});

// Blue when nothing is unsaved, yellow when something is, green during a save and fading to blue after one to Drive.
function saveButton(status) {
  const elapsed = sinceSaved();
  const looks = state.saving ? 'saving' : status.pending ? 'unsaved' : elapsed < SAVED_MS ? 'saved' : '';
  const button = action('Quick Save', () => pressShown('save', state.shownWhere), `button primary save ${looks}`.trim(), 'Save');
  if (state.saving) {
    button.setAttribute('aria-busy', 'true');
    button.setAttribute('aria-label', 'Saving');
  } else if (status.pending) {
    button.setAttribute('aria-label', `Quick Save, ${status.text}`);
    button.title = `${status.text}: press to save`;
  }
  // The header is drawn anew each time, so the fade goes on from where it was.
  if (looks === 'saved') button.style.animationDelay = `-${elapsed}ms`;
  return button;
}

// The one thing that says there are unsaved changes, and opens the list of them.
const unsavedChip = ({ pending, text }) => pending && el('button', {
  type: 'button', class: 'unsaved-chip', 'data-action': 'unsaved', disabled: state.busy,
  'aria-current': state.view === 'changes' ? 'page' : false, 'aria-label': `${text}: show the list`, onclick: () => go('changes'),
}, text);

const offlineChip = () => countsDrive() && navigator.onLine === false
  && el('p', { class: 'offline-chip', role: 'status' }, 'Offline. Saving to Google Drive needs a connection.');

function header() {
  const saved = state.book && savedNow();
  state.shownWhere = whereNow();
  state.shownSaved = JSON.stringify(saved);
  const status = saved && saveStatus(saved);
  const target = state.book && targetNow();
  return el('header', { class: 'top' },
    el('div', { class: 'brand-row' },
      el('h1', {}, 'Flightlog'),
      // The calculator is shown over the page, and Help opens in a tab of its own: nothing open or typed is left behind.
      el('span', { class: 'brand-tools' },
        el('button', {
          type: 'button', class: 'button', 'data-action': 'e6b', 'aria-label': 'E6B+ flight calculator',
          onclick: openCalculator,
        }, 'E6B+'),
        pinButtons(),
        el('a', { class: 'button help', href: 'help/', target: '_blank', rel: 'noopener', 'data-action': 'help' }, 'Help')),
      state.update && el('button', {
        type: 'button', class: 'button update', 'data-action': 'update', onclick: applyUpdate,
      }, 'Update ready'),
      status && !status.pending && el('p', { class: 'unshared' }, status.text),
      target && el('p', { class: 'target' }, target),
      watch.chips()),
    state.book && el('div', { class: 'actions' },
      fileButtonAndMenu(),
      saveButton(status),
      unsavedChip(status),
      offlineChip()),
    state.book && state.waiting && el('div', { class: 'drive' }, waitingLine()),
    state.book && el('nav', { 'aria-label': 'Pages' }, TABS.map(([view, label]) => el('button', {
      type: 'button', class: 'tab', 'data-tab': view,
      // Editing an old flight is part of the list, not a new flight.
      'aria-current': (state.view === 'entry' && state.params.id ? 'flights' : state.view) === view ? 'page' : false,
      onclick: () => go(view),
    }, label))));
}

// The pinned calculators, beside E6B+. Each opens in a pop-up over the page, which is left as it is: nothing is
// drawn again, and no address is changed. An entry is added to the history so that Back closes the pop-up.
const pins = pinMemory(() => window.localStorage, CALCULATORS);
let calculator = null;
// What the pin was pressed from, to go back to, and whether the next step in the history is our own.
let toolFrom = null;
let toolBack = false;
// The running timers, in both headers, and the alarm when a countdown ends.
const watch = createTimerWatch({
  clock: id => calculator?.clock(id) ?? null, open: openTool, pinned: () => pins.read(),
});

const pinButtons = () => pins.read().map(id => {
  const tool = CALCULATORS.find(t => t.id === id);
  const button = el('button', {
    type: 'button', class: 'button pinned', 'data-pin': id, 'aria-label': tool.title, 'aria-haspopup': 'dialog',
    onclick: () => openTool(id),
  }, tool.short);
  // A running timer's count is on it from the start, with no plain name shown first.
  const holder = el('span', {}, button);
  watch.paintPins(holder);
  return button;
});

function toolPopup() {
  calculator ??= createToolPopup({
    pins, go: other => calculator.show(other), onClose: toolClosed, onPins: redrawPins,
    onShow: () => front?.forgetCleared(), onLog: logFlight,
  });
  return calculator;
}

const nextPop = () => new Promise(resolve => window.addEventListener('popstate', resolve, { once: true }));

// The flight timer's times, onto a new flight. Gives back why not, to be said in the pop-up.
async function logFlight(log) {
  if (!state.book || state.failure) return 'Open or start a logbook first, then press Log this flight again.';
  // The pop-up and the calculator are left first, each by its step back in the history.
  if (calculator.open) {
    const stepped = history.state?.[TOOL_MARK] ? nextPop() : null;
    calculator.close();
    await stepped;
  }
  if (calcFrom) {
    const stepped = nextPop();
    leaveCalculator();
    await stepped;
  }
  // An untouched form is made again, from what may have been stored by another tab.
  if (!entry.isTyping('new')) entry.discardDraft('new');
  if (state.view !== 'entry' || state.params.id) go('entry', { back: { view: state.view, params: state.params } });
  else render();
  await entry.fillNew(log);
}

function timerSaved(stamps, flight) {
  const found = toolPopup().logged(stamps, flight);
  if (found === 'cleared') {
    watch.paint();
    notify('info', 'Flight timer cleared', el('p', {}, 'Its times are on the flight you saved.'));
  } else if (found === 'kept') {
    notify('warning', 'Flight timer kept', el('p', {}, 'The flight you saved does not hold all its times, or they have '
      + 'changed or are still running. Press Reset on the flight timer when you have finished with them.'));
  }
}

function openTool(id) {
  toolPopup().takeUp();
  toolFrom = { id, node: document.activeElement, scrolling: history.scrollRestoration, onPage: Boolean(calcFrom) };
  // Back must not move the page.
  history.scrollRestoration = 'manual';
  history.pushState({ ...history.state, [TOOL_MARK]: true }, '');
  calculator.show(id);
}

function toolClosed() {
  calculator.node.remove();
  if (history.state?.[TOOL_MARK]) {
    toolBack = true;
    history.back();
  }
  const { id, node, onPage } = toolFrom;
  // Back has left the calculator too: the focus is already where the pilot came from.
  if (onPage !== Boolean(calcFrom)) return;
  // A timer pinned or unpinned in the pop-up has its button in the other place.
  const chip = (onPage ? calcBox : root).querySelector(`[data-action="show-${id}"]:not([hidden])`);
  const back = node?.isConnected && node !== document.body && !node.closest('[hidden]') ? node
    : onPage ? front.pin(id) ?? chip ?? front.opener(id)
      : root.querySelector(`[data-pin="${id}"]`) ?? chip ?? root.querySelector('[data-action="e6b"]');
  back?.focus({ preventScroll: true });
}

// The whole calculator, shown in place of the page. The page is hidden and not drawn over, so that what is
// open, unsaved or half typed stays as it is. An entry in the history lets Back return to it.
let calcBox = null;
let front = null;
// While the calculator shows: what the pilot came from. `moved` is set if another page was drawn under it.
let calcFrom = null;
let calcLeaving = false;

function calculatorBox() {
  if (calcBox) return calcBox;
  front = createFront({ pins, popup: toolPopup, open: openTool, paintTimers: watch.paintPins });
  calcBox = el('div', { id: 'calculator', hidden: true },
    el('header', { class: 'top' },
      el('div', { class: 'brand-row' },
        el('h1', { tabindex: '-1' }, 'Flight calculator'),
        el('button', {
          type: 'button', class: 'button back', 'data-action': 'calc-back', onclick: leaveCalculator,
        }, 'Back to app'),
        watch.chips())),
    el('main', { class: 'calc' }, front.node));
  document.body.append(calcBox);
  return calcBox;
}

// The page under the calculator, to be found again if it is drawn anew meanwhile.
function sameControl(node) {
  if (node?.isConnected && node !== document.body) return node;
  const { action: name, pin, tab } = node?.dataset ?? {};
  const selector = pin ? `[data-pin="${pin}"]` : tab ? `[data-tab="${tab}"]` : name ? `[data-action="${name}"]`
    : node?.id ? `#${CSS.escape(node.id)}` : node?.name ? `main [name="${CSS.escape(node.name)}"]` : null;
  return selector && root.querySelector(selector);
}

function showCalculator() {
  if (calcFrom) return;
  const box = calculatorBox();
  calcFrom = {
    node: document.activeElement,
    y: window.scrollY,
    // Hiding the page forgets where its own scrolling parts were.
    scrolled: [...root.querySelectorAll('*')].filter(n => n.scrollTop || n.scrollLeft)
      .map(n => [n, n.scrollTop, n.scrollLeft]),
  };
  history.scrollRestoration = 'manual';
  toolPopup();
  root.hidden = true;
  box.hidden = false;
  document.documentElement.classList.add('calculating');
  front.paintPins();
  watch.paint();
  front.forgetCleared();
  calculator.takeUp();
  calculator.takeAirports();
  window.scrollTo(0, 0);
  box.querySelector('h1').focus({ preventScroll: true });
}

function openCalculator() {
  if (calcFrom) return;
  // Written out, as the entry the app was opened with says nothing, and Back must find this page.
  history.replaceState({ ...history.state, view: state.view, params: state.params }, '');
  showCalculator();
  history.pushState({ ...history.state, [CALC_MARK]: true }, '');
}

function hideCalculator() {
  const from = calcFrom;
  calcFrom = null;
  calcLeaving = false;
  calcBox.hidden = true;
  root.hidden = false;
  document.documentElement.classList.remove('calculating');
  // Not what it was on the way in: after Forward or a reload that was already the calculator's own.
  history.scrollRestoration = 'manual';
  for (const [node, top, left] of from.scrolled) {
    node.scrollTop = top;
    node.scrollLeft = left;
  }
  window.scrollTo(0, from.moved ? 0 : from.y);
  sameControl(from.node)?.focus({ preventScroll: true });
}

// The button: the same as Back, which may have a tool's entry to pass as well.
function leaveCalculator() {
  if (calcLeaving) return;
  calcLeaving = true;
  history.go(history.state?.[TOOL_MARK] ? -2 : -1);
}

// Whether a step in the history was only about the pop-up, so that the page is not to be drawn again.
function toolStep(entry) {
  const restore = () => {
    if (toolFrom) history.scrollRestoration = toolFrom.scrolling;
  };
  if (toolBack) {
    toolBack = false;
    restore();
    return true;
  }
  // Back with the pop-up open.
  if (calculator?.open) {
    calculator.close();
    restore();
    return !entry?.[TOOL_MARK];
  }
  // Forward again onto the entry the pop-up had, with the same page under it.
  return Boolean(entry?.[TOOL_MARK]) && (entry.view ?? 'summary') === state.view
    && JSON.stringify(entry.params ?? {}) === JSON.stringify(state.params ?? {});
}

// Brings the pins on this device and in the logbook together, the newest change winning. Only the header is drawn
// again, so that whatever is open or being typed stays.
let syncing = false;
async function syncPins() {
  if (syncing || state.busy || !state.book || !state.store || state.failure || state.broken) return;
  const action = reconcile(state.book, pins.record());
  if (!action) return;
  if (action.device) {
    pins.adopt(action.device);
    paintPinButtons();
    return;
  }
  syncing = true;
  let kept = false;
  try {
    // Whether the page showed the book in hand. Another tab may have saved more than pins, which it is yet to show.
    const drawn = state.book === state.drawnBook && state.book;
    // Asked again of what is stored at this moment: another tab may have saved.
    const { book } = await state.store.change(latest => {
      const still = reconcile(latest, pins.record());
      return still?.book ? withPins(latest, still.book) : null;
    });
    setBook(book);
    if (drawn && samePinsApart(drawn, book)) state.drawnBook = book;
    kept = true;
  } catch {
    // They stay on the device, and go in at the next chance.
  } finally {
    syncing = false;
  }
  if (!kept) return;
  if (state.view === 'changes') render();
  else redrawHeader();
  // What is stored may have held a newer change.
  if (reconcile(state.book, pins.record())?.device) syncPins();
}

// Whether two books differ in nothing but the pins.
const samePinsApart = (a, b) => {
  const without = book => JSON.stringify(withPins(book, { ids: [], updated: '' }));
  return without(a) === without(b);
};

// The header alone, with the focus where it was in it.
function redrawHeader() {
  const drawn = root.querySelector('header');
  if (!drawn || state.broken) return;
  const held = drawn.contains(document.activeElement) ? document.activeElement : null;
  const { pin, action: name, tab } = held?.dataset ?? {};
  keepingMenu(() => drawn.replaceWith(header()));
  const selector = pin ? `[data-pin="${pin}"]` : name ? `[data-action="${name}"]` : tab ? `[data-tab="${tab}"]` : null;
  if (selector) root.querySelector(`header ${selector}`)?.focus({ preventScroll: true });
  showNudge();
}

// Changes only the pinned buttons, so that the focus and whatever is being typed stay where they are.
function redrawPins() {
  paintPinButtons();
  syncPins();
}

function paintPinButtons() {
  front?.paintPins();
  paintHeaderPins();
  // The header's own timer buttons make way for pinned ones, or come back.
  watch.paint();
}

function paintHeaderPins() {
  const tools = root.querySelector('.brand-tools');
  if (!tools) return;
  const drawn = [...tools.querySelectorAll('[data-pin]')];
  if (drawn.map(button => button.dataset.pin).join() === pins.read().join()) return;
  const held = drawn.includes(document.activeElement) ? document.activeElement.dataset.pin : null;
  for (const button of drawn) button.remove();
  const buttons = pinButtons();
  tools.querySelector('.help').before(...buttons);
  if (held) {
    (buttons.find(button => button.dataset.pin === held) ?? tools.querySelector('[data-action="e6b"]'))
      .focus({ preventScroll: true });
  }
}
window.addEventListener('storage', ({ key }) => {
  if (key === null || key === pins.key) redrawPins();
});
window.addEventListener('focus', redrawPins);

// A reload for a new version must not take anything the pilot has open or typed.
// A page that could not be drawn has nothing open, and a stored draft survives the reload.
const canReload = () => state.broken || (!state.busy && !calcFrom && !watch.counting && !document.querySelector('dialog') && state.view !== 'entry'
  && !entry.hasUnsaved(state.book) && !peoplePage.hasStaged());

function applyUpdate() {
  if (state.update.apply()) return;
  notify('warning', 'Not updated yet', el('p', {}, notUpdatedText({ counting: watch.counting })));
}

// Draws again only what depends on where opening and Quick Save go, so that whoever is typing keeps their place.
function redrawFiles() {
  const drawn = root.querySelector('header');
  if (!drawn || state.broken) return;
  if (!state.book) {
    render();
    return;
  }
  if (state.view === 'changes') {
    render();
    return;
  }
  keepingMenu(() => drawn.replaceWith(header()));
  showNudge();
  for (const notice of state.notices) {
    if ([notice.body, ...notice.actions.map(([label]) => label)].some(part => typeof part === 'function')) {
      notice.box?.replaceWith(noticeBox(notice));
    }
  }
}

function updateReady(update) {
  state.update = update;
  redrawFiles();
}

// A button of the start screen, with the line that explains it, if it has one.
function startButton({ action: name, label, primary, hint }, onclick) {
  const button = action(label, onclick, primary ? 'button primary' : 'button', name);
  if (!hint) return button;
  button.setAttribute('aria-describedby', `${button.dataset.action.replaceAll(' ', '-')}-hint`);
  return [button, el('p', { class: 'note', id: button.getAttribute('aria-describedby') }, hint)];
}

function openChoices({ drive, device }, last) {
  const acts = { 'drive-reopen': () => openDrive(last), 'drive-open': () => openDrive(), 'drive-sign-out': signOutOfDrive };
  return el('div', { class: 'first-actions' },
    drive.length > 0 && el('div', { class: 'start-group', role: 'group', 'aria-label': 'Google Drive' },
      waitingLine(),
      drive.map(item => startButton(item, acts[item.action]))),
    el('div', { class: 'start-group' }, startButton(device, openDevice)));
}

function firstRun() {
  const last = state.drive ? lastDriveFile() : null;
  const choices = startChoices({
    known: state.driveSetUp !== undefined, drive: Boolean(state.drive), signedIn: Boolean(state.drive?.signedIn()), last,
  });
  // Drawn once the Drive settings have been read or given up on, so that no button moves under a finger.
  if (!choices) return el('section', { class: 'first-run' }, el('p', { role: 'status' }, 'Loading…'));
  return el('section', { class: 'first-run' },
    el('h2', {}, 'Open your logbook'),
    el('p', {}, 'If you already have a logbook, open it here.'),
    openChoices(choices, last),
    el('h2', {}, 'No logbook yet?'),
    el('p', { class: 'note' }, 'A new logbook cannot later be merged with another one. If you have a logbook '
      + 'anywhere else, open that instead.'),
    el('div', { class: 'first-actions' },
      action('Start a new one', startNew),
      action('Try it with sample data', trySample, 'button', 'try-sample')),
    el('p', { class: 'note' }, 'Have the old program’s three CSV files? ',
      el('a', { href: 'convert/', target: '_blank', rel: 'noopener' }, 'Three-file converter')),
    el('p', { class: 'note' }, 'New here? ',
      el('a', { href: 'help/', target: '_blank', rel: 'noopener' }, 'Help')));
}

// Undoes one change of the list as the logbook is now stored, which another tab may have changed since the list was
// drawn. Resolves to why it was not done, or to null.
async function undoLine(line) {
  if (state.busy) return 'Something is still being opened or saved. Nothing was undone. Try again when it is done.';
  try {
    // Another tab may have saved since, too, or changed where Quick Save goes.
    await state.store.readRecords();
    if (whereNow() !== state.shownWhere) {
      throw new Error('What opening and Quick Save use was changed in another tab of Flightlog, and the list with it. Nothing was undone.');
    }
    const saved = state.store.lastSaved(state.book, savePlace());
    setBook((await state.store.change(latest => undoChange(latest, saved, line))).book);
    if (line.list === 'flights') entry.discardDraft(line.id);
    return null;
  } catch (error) {
    // So that the list is drawn from what is stored.
    try {
      setBook(await state.store.load() ?? state.book);
    } catch {
      // The reason stands.
    }
    return error.message;
  }
}

// Why something typed and not saved stands in the way of an undo, or null.
function typingAt({ list, id }) {
  return list === 'flights' && entry.isTyping(id)
    ? 'You have begun to edit this flight and not saved that. Open it under Flights and save or cancel it, then undo this.'
    : null;
}

const changesContext = () => ({
  book: state.book, refreshView: render, undo: undoLine, typing: typingAt, renameHelp: 'help/airports.html#renamed-airports',
  unsaved: { ...state.store.unsaved(state.book, savePlace()), saved: state.store.lastSaved(state.book, savePlace()), drive: countsDrive() },
});

// Reads the stored logbook again, also with a window open, which refresh() leaves alone.
async function reload() {
  try {
    const stored = await state.store.load();
    if (stored) setBook(stored);
  } catch {
    // The one in hand stays; the next return to the tab says so.
    return;
  }
  render();
}

const context = () => ({
  book: state.book, today: state.today, commit, go, goBack, flightSaved, flightChanged, refresh, notify, refreshView: render,
  messages: () => [...state.notices],
  reload,
  timerSaved,
});

// Stays on every page while the sample is what is loaded, however it came to be.
function sampleNotice() {
  return el('div', { class: 'notice notice-warning sample-notice', role: 'status' },
    el('h2', {}, 'Sample data'),
    el('p', {}, 'This is an invented logbook for trying the app out. Do not log real flights in it. Remove it '
      + 'before you start or open your own: press the button here, or “Remove logbook from this device…” in the '
      + 'File menu.'),
    el('div', { class: 'notice-actions' },
      action('Remove sample data…', removeBook, 'button', 'remove-sample')));
}

const SHADOWED = 'A saved person’s name is matched to someone else';
const warned = new Set();

// Said once, however it came about: a person added here or in another tab, a merge, or a save. It goes once resolved.
function warnShadowed() {
  const found = new Map((state.book ? shadowed(state.book) : [])
    .map(one => [JSON.stringify([one.name, one.holder.id, one.person.id]), one]));
  state.notices = state.notices.filter(n => n.title !== SHADOWED || found.has(n.key));
  for (const key of warned) if (!found.has(key)) warned.delete(key);
  for (const [key, { name, holder, person }] of found) {
    if (warned.has(key)) continue;
    warned.add(key);
    state.notices = addNotice(state.notices, {
      key, kind: 'warning', title: SHADOWED,
      body: el('p', {}, `${holder.name} is a saved person, but passengers written “${name}” count as ${person.name}. `
        + 'If they are two people, undo the match.'),
      actions: [[`Undo this match (“${name}”)`, () => commit(latest => planMatches(latest, [{ name, unmatch: true }]).book ?? null)]],
    });
  }
}

function render() {
  state.today = localToday();
  if (state.book && state.book.bookId !== filtersFor) {
    if (filtersFor) resetPages();
    filtersFor = state.book.bookId;
  }
  warnShadowed();
  state.drawnBook = state.book;
  // Bound again by History, if that is what is drawn.
  bindDrill(null);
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
    else if (state.view === 'currency') allCurrency.render(main, context());
    else if (state.view === '8710') form8710.render(main, context());
    else if (state.view === 'history') historyPage.render(main, context());
    else if (state.view === 'reports') reports.render(main, context());
    else if (state.view === 'people') peoplePage.render(main, context());
    else if (state.view === 'changes') unsavedList.render(main, changesContext());
    else if (state.view === 'entry') entry.render(main, context(), state.params);
    else flights.render(main, context(), state.params);
  }
  // Behind the calculator, a page that scrolls itself into place must not move the calculator.
  const at = calcFrom ? window.scrollY : null;
  const key = pageKey(state.view, state.params);
  const place = key === drawnPage && !calcFrom ? placeNow() : null;
  drawnPage = key;
  keepingMenu(() => root.replaceChildren(header(), main));
  if (place?.rows.length) placeAt(place);
  redrawDrill();
  showNudge();
  if (at !== null) window.scrollTo(0, at);
  // The logbook may hold other pins than this device now: opened, merged, saved or undone.
  syncPins();
}

// Where each page was scrolled to. The form and the list of changes always start at the top.
const scrolls = new Map();
const pageKey = (view, params) => (view === 'flights' ? `flights:${params.figure ?? ''}` : view);
// A place is the scroll position and the flight rows then on screen. The rows are what is gone back to: a row not yet
// shown is only given an estimated height, so in a list drawn anew the same position is another flight.
function placeNow() {
  const rows = [...root.querySelectorAll('main details[data-flight]')].map(node => [node.dataset.flight, node.getBoundingClientRect()])
    .filter(([, box]) => box.bottom > 0 && box.top < window.innerHeight).map(([id, box]) => [id, box.top]);
  return { y: window.scrollY, rows };
}

function placeAt({ y, rows }) {
  // The first of them still in the list.
  const [node, top] = rows.map(([id, at]) => [root.querySelector(`main details[data-flight="${CSS.escape(id)}"]`), at])
    .find(([found]) => found) ?? [];
  // Every row at its real height, or the page is too short, or too long, for the place to be found.
  if (node && y) node.closest('ul').classList.add('placed');
  window.scrollTo(0, y);
  if (node && y) window.scrollBy(0, node.getBoundingClientRect().top - top);
}

const keepScroll = () => scrolls.set(pageKey(state.view, state.params), calcFrom ? { y: calcFrom.y, rows: [] } : placeNow());
const placeOf = (view, params) => (['entry', 'changes'].includes(view) ? null : scrolls.get(pageKey(view, params)))
  ?? { y: 0, rows: [] };
// The page last drawn, to keep its place when it is drawn again.
let drawnPage = '';

// The filters, sorts and places kept belong to one logbook.
let filtersFor = null;
function resetPages() {
  flights.resetFilter();
  historyPage.resetFilter();
  reports.resetFilter();
  peoplePage.resetPage();
  unsavedList.resetList();
  forgetDrill();
  scrolls.clear();
}

const HIDDEN = 'That flight is outside the current filter';
const NOT_LISTED = 'That flight is not in this list';
const NO_CHANGES = 'No changes to the flight';

// After the reset: the row is brought to where it is seen.
function showRow(id) {
  const node = root.querySelector(`main details[data-flight="${CSS.escape(id)}"]`);
  if (!node) return;
  node.closest('ul').classList.add('placed');
  node.scrollIntoView({ block: 'start' });
  node.querySelector('summary').focus({ preventScroll: true });
}

// A flight just saved or changed must not seem to be gone. `view` is the page now drawn.
function sayIfHidden(flight, view, params = {}) {
  const figure = params.figure ?? '';
  const onList = view === 'flights';
  if (!onList && view !== 'history') return;
  if (!(onList ? flights.hides(state.book, flight.id, figure) : historyPage.hides(state.book, flight.id))) return;
  // A figure's list may leave it out with no filter set.
  const listed = onList && figure;
  notify('info', listed ? NOT_LISTED : HIDDEN, el('p', {}, `The flight of ${dateText(flight.date)}, ${flight.from} to ${flight.to}, `
    + `${hours(flight.total)} h, is saved. ${listed ? 'This list' : 'Your filter'} does not show it.`),
  [[listed ? 'Show it' : 'Reset filters and show it', () => {
    if (!onList) {
      historyPage.clearFilter();
      render();
      return;
    }
    let shown = figure;
    flights.resetList(figure);
    // Not behind this figure at all: it is shown in the list of all flights.
    if (figure && flights.hides(state.book, flight.id, figure)) {
      shown = '';
      if (flights.hides(state.book, flight.id)) flights.resetList();
      flights.reveal(state.book, flight.id);
      go('flights');
    } else {
      flights.reveal(state.book, flight.id, shown);
      render();
    }
    showRow(flight.id);
  }]]);
}

// From the flight form to where it was opened from.
function goBack(back = { view: 'flights', params: {} }) {
  go(back.view, back.params, true);
  if (back.drill) reopenDrill();
}

// `notes.seen` are the messages there before the save, and `notes.warnings` what the form has to say of it, as
// [title, body]. A History pop-up is not opened again over a message, which could not be read behind it.
function flightSaved(flight, back, changed, { seen, warnings }) {
  const { view = 'flights', params = {}, drill } = back ?? {};
  // Further down than the rows shown is not a filter's doing.
  if (view === 'flights' && !flights.hides(state.book, flight.id, params.figure)) flights.reveal(state.book, flight.id, params.figure);
  go(view, params, true);
  if (!changed) notify('info', NO_CHANGES, el('p', {}, `${dateText(flight.date)}, ${flight.from} to ${flight.to}.`));
  for (const [title, body] of warnings) notify('warning', title, body);
  sayIfHidden(flight, view, params);
  if (drill && state.notices.every(n => seen.includes(n) || n.title === NO_CHANGES)) reopenDrill();
  else forgetDrill();
  if (changed) announce('Flight saved.');
}

function flightChanged(id) {
  const flight = state.book.flights.find(f => f.id === id);
  if (flight) sayIfHidden(flight, state.view, state.params);
}

function go(view, params = {}, returning = false) {
  // A figure newly opened covers every flight, so its list must too.
  if (params.figure && !returning) {
    flights.resetList(params.figure);
    scrolls.delete(pageKey(view, params));
  }
  keepScroll();
  // Pressing the tab of the page shown goes to its top.
  const again = pageKey(view, params) === pageKey(state.view, state.params);
  if (view === 'changes') unsavedList.clearSaid();
  if (view === 'entry' ? !params.back?.drill : view !== 'history') forgetDrill();
  state.notices = state.notices.filter(n => ![HIDDEN, NOT_LISTED, NO_CHANGES].includes(n.title));
  state.menuOpen = false;
  state.view = view;
  state.params = params;
  // Work finished behind the calculator: the history is the calculator's until the pilot goes back.
  if (calcFrom) calcFrom.moved = true;
  else history.pushState({ view, params }, '');
  render();
  if (!calcFrom) {
    if (again) window.scrollTo(0, 0);
    else placeAt(placeOf(view, params));
  }
}

window.addEventListener('popstate', event => {
  // Shutting the window of a flight in context, or of a currency item, leaves the page under it as it is.
  const samePage = (event.state?.view ?? 'summary') === state.view;
  if (contextStep() && samePage) return;
  if (currencyStep(event.state) && samePage) return;
  const popupOnly = toolStep(event.state);
  const showing = Boolean(calcFrom);
  const { page, draw } = onStep(event.state, showing, state);
  if (page) {
    showCalculator();
    return;
  }
  if (showing) {
    const { moved } = calcFrom;
    hideCalculator();
    // The entry gone back to is the page as it was; what is drawn has moved on since.
    if (moved && !event.state?.[TOOL_MARK]) {
      history.replaceState({ view: state.view, params: state.params }, '');
      return;
    }
    if (!draw) return;
  } else if (popupOnly) return;
  const view = event.state?.view ?? 'summary';
  // A step within a History pop-up, or out of it, leaves the page under it as it is.
  if (view === 'history' && state.view === 'history' && drillPopped()) return;
  if (view !== 'history') dropDrill();
  state.menuOpen = false;
  keepScroll();
  const fromForm = state.view === 'entry';
  state.view = view;
  state.params = event.state?.params ?? {};
  render();
  placeAt(placeOf(view, state.params));
  if (view === 'history') {
    drillPopped();
    // Back from the form is Cancel: the pop-up it was opened from comes back.
    if (fromForm) reopenDrill();
  }
});

// Coming back to the tab: another may have saved, or the day may have changed.
document.addEventListener('visibilitychange', refresh);
window.addEventListener('focus', refresh);
// Another tab or version, perhaps beside this one, has changed where opening and Quick Save go. No key: all was cleared.
window.addEventListener('storage', async ({ key }) => {
  if (!state.store || state.failure || ![null, driveFile.key, whereChoice.key].includes(key)) return;
  // Unread, the records in hand only count more as not saved.
  await state.store.readRecords().catch(() => {});
  redrawFiles();
});

for (const change of ['online', 'offline']) {
  window.addEventListener(change, () => {
    if (state.store && !state.failure) redrawFiles();
  });
}
setInterval(showNudge, CHECK_NUDGE);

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

// Whether Drive is set up. Not waited for, and only what depends on it is drawn, so nobody loses their place.
async function setUpDrive() {
  try {
    const config = await readConfig();
    if (config) state.drive = createDrive(config);
    state.driveSetUp = Boolean(config);
  } catch {
    // Not the same as not being set up: a pilot who saves to Drive must be told.
    state.driveSetUp = null;
  }
  const waited = state.notices.some(n => n.title === NOT_READY) ? state.waitedFor : null;
  state.waitedFor = null;
  state.notices = state.notices.filter(n => n.title !== NOT_READY);
  if (state.failure || state.broken) return;
  if (waited && place() === 'lost') press(waited);
  else if (waited && place() === 'drive') {
    notify('info', READY, el('p', {}, waited === 'save' ? 'Press Quick Save again.'
      : 'To open, choose “Open from Google Drive” in the File menu.'));
  } else if (waited) render();
  else redrawFiles();
}

async function start() {
  // Each page's place is kept here, and not by the browser.
  history.scrollRestoration = 'manual';
  // Before anything that could fail, and not waited for. Without it the app works as before.
  watchForUpdate(navigator.serviceWorker, {
    onReady: updateReady, canReload, reload: () => location.reload(),
  }).catch(() => {});
  try {
    state.store = await openStore(undefined, { driveFile: lastDriveFile });
    state.book = await state.store.load();
    // A flight was being typed when the page went away: go back to it.
    if (state.book && entry.hasStoredDraft(state.book)) state.view = 'entry';
  } catch (error) {
    state.failure = error?.message ?? 'This browser did not allow the app to use its storage.';
  }
  // Made at once, and not at the first pin pressed, as a timer may be running.
  try {
    toolPopup();
  } catch {
    // The calculator will say so when it is opened; the logbook does not wait on it.
  }
  try {
    render();
    watch.tick();
    // Reloaded while the calculator showed.
    if (history.state?.[CALC_MARK]) showCalculator();
  } catch (error) {
    renderFailure(error);
  }
  setUpDrive().catch(() => {});
}

start();
