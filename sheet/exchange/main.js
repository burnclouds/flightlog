// The converter page. Direct conversion, with no logbook, is in direct.js. Import: a logbook file and a service's entries go in, and the logbook file comes out with
// the ticked flights added and the entries that are another pilot's marked so. Export, from the same two
// files, is in export.js. It never reads or writes the logbook this browser stores for the app.

import { listLoader } from '../js/airports.js';
import { decodeText } from '../js/csv.js';
import { matchEntries } from '../js/exchange.js';
import {
  acceptedText, changeText, columnLabel, copiesOf, duplicateChecks, edited, flightChoices, heldText, hoursEdit, importRows, laterView,
  linkedFlights, markChanges, moreDetails, notMineKeys, pendingMarks, savedText, splitChanges, summaryText, toAcceptText,
} from '../js/exchangeview.js';
import { isPhoneCopy, openBook, saveBook } from '../js/files.js';
import { isLinked, planLinks, unlink } from '../js/links.js';
import { isFlight, parseBook } from '../js/model.js';
import { holdsMarks, withMarks } from '../js/notmine.js';
import { isSample } from '../js/sample.js';
import { SERVICES } from '../js/services.js';
import { copyField, dialog, el, field, hours, textInput } from '../js/ui/dom.js';
import { dateText, labelOf, shown, strippedLines } from '../js/view.js';
import { makeConvert } from './direct.js';
import { makeExport } from './export.js';
import { acceptance, alertText, differenceView, filePicker, plural, refusalBox } from './parts.js';

// The service whose files the page is for now. Only setService changes it.
let service = SERVICES.garmin;

const HOURS = [['total', 'Total'], ['night', 'Night'], ['pic', 'PIC'], ['dual', 'Instruction received'],
  ['cfi', 'Instruction given']];

const state = {
  opened: null, // {book, handle, name}: the logbook file as last read
  entries: null, // the service's, or null with no usable file
  aircraft: [], // those in the same file
  tails: new Map(), // the tail typed in for one of those without
  offers: [], // those aircraft as they are on the page, with a node and whether each is ticked
  planned: null, // the logbook's book with the ticked aircraft in it
  edits: new Map(), // what the pilot typed, by entry key; only the boxes they touched
  marks: new Map(), // entry key to true for "Not mine", false for restored; not saved yet
  links: new Map(), // entry key to the ID of the flight that the pilot says it is; not saved yet
  unlinks: new Set(), // flights whose link in the logbook is to be undone; not saved yet
  linkItems: new Map(), // entry key to its item in the list of links
  plan: null, // what planLinks makes of those two
  list: [], // the public airport list
  rows: [], // on the page now
  skipped: [], // entries of this file that are not the pilot's, as the page now has it
  hidden: 0, // how many of them were imported before
};

// The browser gives up on a server that does not answer, so that the page never waits on the list for good.
const loadList = listLoader(path => fetch(`../${path}`, { signal: AbortSignal.timeout(20000) }));

// The page

const outcome = el('div', {});
const bookStatus = el('div', { role: 'status' });
const entriesStatus = el('div', { role: 'status' });
const review = el('div', {});
// The second press of a double-click or double-tap would act on whatever has moved under it. A time and
// not event.detail, which touch may not raise.
const DOUBLE_PRESS = 500;
let marksMoved = -Infinity; // also by "Same flight"
review.addEventListener('click', event => {
  if (performance.now() - marksMoved >= DOUBLE_PRESS) return;
  event.preventDefault();
  event.stopPropagation();
}, { capture: true });
const problems = refusalBox();
const summary = el('p', { class: 'count', role: 'status' });
const accepting = acceptance({
  ticked: () => [...tickedOffers(), ...linkItemsNow(), ...tickedRows()].flatMap(row => row.changes),
  changed: () => {
    for (const row of [...state.offers, ...linkItemsNow(), ...state.rows]) row.showAccepted();
    showSummary({ accepting: true });
  },
});
const addButton = el('button', { type: 'button', class: 'button primary', 'data-action': 'add', onclick: add },
  'Save to logbook…');
// One for each service, so that each keeps what was made for it.
const exporters = new Map(Object.values(SERVICES).map(one => [one, makeExport(one)]));
const converters = new Map([['garmin-foreflight', makeConvert(SERVICES.garmin, SERVICES.foreflight)],
  ['foreflight-garmin', makeConvert(SERVICES.foreflight, SERVICES.garmin)]]);
const importHeading = el('h2', {});
const importSection = el('section', { class: 'exchange' },
  importHeading,
  review,
  el('div', { class: 'entry-actions' }, problems.node, summary, accepting.status, accepting.button, addButton));

const MODES = {
  import: { of: SERVICES.garmin, label: `Import from ${SERVICES.garmin.name}` },
  'import-foreflight': { of: SERVICES.foreflight, label: `Import from ${SERVICES.foreflight.name}` },
  export: { of: SERVICES.garmin, label: `Export to ${SERVICES.garmin.name}`, exports: true },
  'export-foreflight': { of: SERVICES.foreflight, label: `Export to ${SERVICES.foreflight.name}`, exports: true },
  'garmin-foreflight': { label: `${SERVICES.garmin.name} to ${SERVICES.foreflight.name}`, converts: true },
  'foreflight-garmin': { label: `${SERVICES.foreflight.name} to ${SERVICES.garmin.name}`, converts: true },
};
let mode = 'import';
// A conversion either way is ForeFlight's.
const experimental = ({ of, converts }) => !!(converts ? SERVICES.foreflight : of).text.unverified;
const mark = () => el('small', { class: 'experimental' }, 'Experimental');
const modeButtons = Object.entries(MODES).map(([key, one]) => el('button', {
  type: 'button', class: 'tab', 'data-mode': key, onclick: () => chooseMode(key),
}, one.label, experimental(one) && [' ', mark()]));
// Text that names the service, written again when that changes.
const texts = [];
const serviceText = make => {
  const node = el('span', {});
  texts.push(() => { node.textContent = make(); });
  return node;
};
const pageTitle = el('h1', {});
const unverified = el('p', { class: 'warning', 'data-unverified': true });
const picker = el('span', {});
const pickers = new Map(Object.values(SERVICES).map(one => [one, filePicker({
  label: `Choose ${one.name}’s ${one.text.file ?? 'log entries'} (CSV)`, name: `${one.name} ${one.text.file ?? 'log entries'} file`,
  action: 'choose-entries', onchoose: chooseEntries,
})]));
const saveHow = el('span', {});

const logbookFiles = el('section', { class: 'exchange' },
  el('h2', {}, 'Choose the two files'),
  el('p', {}, 'Before you start, press Save in Flightlog. Flights that are only in the app and not yet in your '
    + 'logbook file are not seen here, so they cannot be exported or checked for duplicates.'),
  el('div', { class: 'file-row' },
    el('button', { type: 'button', class: 'button', 'data-action': 'choose-book', onclick: chooseBook },
      'Choose logbook file'),
    bookStatus),
  el('div', { class: 'file-row' },
    picker,
    entriesStatus),
  el('p', { class: 'note' }, serviceText(() => (
    `Both files are read on this device only. Nothing is sent to ${service.name} or anywhere else.`))));

const main = el('main', {},
  outcome,
  el('div', { class: 'modes', role: 'group', 'aria-label': 'What to do' }, modeButtons),
  unverified,
  logbookFiles,
  importSection, [...exporters.values()].map(one => one.node), [...converters.values()].map(one => one.node));

document.getElementById('app').append(
  el('header', { class: 'top' },
    el('div', { class: 'brand-row' }, pageTitle, el('p', {}, el('a', { href: '../' }, 'Flightlog')))),
  main);

// Whether something on the page would be lost.
const unfinished = () => tickedRows().length > 0 || tickedOffers().length > 0 || changesNow().length > 0 || state.edits.size > 0
  || state.links.size > 0 || state.unlinks.size > 0
  || state.tails.size > 0 || [...exporters.values()].some(one => one.unfinished());
// A conversion stays as it is when another choice is made, so it counts only for leaving the page.
const converting = () => [...converters.values()].some(one => one.unfinished());

let switching = false;

// Another service needs another file, so what was done with the one here goes, and never without asking.
async function chooseMode(next) {
  if (switching || next === mode) return;
  const { of = service } = MODES[next];
  if (of !== service && unfinished()) {
    switching = true;
    const agreed = await dialog({
      title: `Close the ${service.name} file?`,
      body: [el('p', {}, 'What you ticked, typed, accepted or marked and have not saved is lost.')],
      actions: [['Stay', null], ['Close it', true, 'button primary']],
    });
    switching = false;
    if (agreed !== true) return;
  }
  if (of !== service) setService(of);
  setMode(next);
}

function setService(next) {
  service = next;
  // A file still being read is the other service's.
  reading += 1;
  clearEntries();
  entriesStatus.replaceChildren();
  build();
}

function setMode(next) {
  mode = next;
  const { exports: exporting, converts, label } = MODES[mode];
  const importing = !exporting && !converts;
  for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  picker.replaceChildren(...pickers.get(service));
  for (const write of texts) write();
  const title = converts ? label : `${service.name} import and export`;
  const marked = experimental(MODES[mode]);
  pageTitle.replaceChildren(title, ...marked ? [' ', mark()] : []);
  document.title = `${title}${marked ? ' (Experimental)' : ''} – Flightlog`;
  importHeading.textContent = service.aircraftOffers ? 'Tick the flights and aircraft to add' : 'Tick the flights to add';
  // The export side says its own.
  unverified.hidden = !service.text.unverified || !importing;
  unverified.replaceChildren(...service.text.unverified
    ? [el('strong', {}, `${service.text.unverified}. `), service.text.assumed] : []);
  importSection.hidden = !importing;
  // What it says is of an import.
  outcome.hidden = !importing;
  logbookFiles.hidden = !!converts;
  for (const [one, exporter] of exporters) exporter.show(!!exporting && one === service);
  for (const [key, converter] of converters) converter.show(key === mode);
  showSaveHow();
}

function showSaveHow() {
  if (MODES[mode].exports) saveHow.textContent = 'It is only read.';
  else saveHow.textContent = state.opened?.handle ? 'It will be saved over.' : 'The updated logbook will be downloaded.';
}

// What a save did, at the top of the page. `kind` is info, warning or error.
function report(kind, title, ...body) {
  outcome.replaceChildren(el('div', { class: `notice notice-${kind}`, role: kind === 'info' ? 'status' : 'alert' },
    el('h2', {}, title), body));
  window.scrollTo(0, 0);
}

// Choosing the files

// The save in progress. A file that arrives meanwhile waits for it.
let working = null;
let asked = 0;
let shownBook = 0;

async function chooseBook() {
  const turn = ++asked;
  let opened = null;
  let problem = null;
  try {
    opened = await openBook();
    if (!opened) return;
  } catch (error) {
    problem = error.message;
  }
  await working;
  // A file chosen after this one has already been shown.
  if (turn < shownBook) return;
  shownBook = turn;
  // A phone's copy is never saved over.
  const phone = isPhoneCopy(opened?.name);
  state.opened = opened && { ...opened, handle: phone ? null : opened.handle };
  state.edits.clear();
  state.tails.clear();
  accepting.clear();
  state.marks.clear();
  clearLinks();
  outcome.replaceChildren();
  showBook(problem);
  if (phone) {
    bookStatus.append(el('p', { class: 'warning' }, 'This is a copy shared from a phone. It may lack flights that '
      + 'are in your main logbook file, which then cannot be checked for duplicates. Choose the main file if you can.'));
  }
  await build();
}

function showBook(problem = null) {
  const { opened } = state;
  if (problem) bookStatus.replaceChildren(alertText(problem));
  else if (!opened) bookStatus.replaceChildren();
  else {
    bookStatus.replaceChildren(
      el('p', {}, `${opened.name}: ${plural(opened.book.flights.filter(isFlight).length, 'flight')}. `, saveHow),
      isSample(opened.book) ? el('p', { class: 'warning' }, 'This is the sample logbook. Do not add real flights to it, '
        + 'and do not send its flights to another logbook service.') : '');
    showSaveHow();
  }
}

let reading = 0;

function clearEntries() {
  state.entries = null;
  state.aircraft = [];
  state.tails.clear();
  state.edits.clear();
  accepting.clear();
  state.marks.clear();
  clearLinks();
}

function clearLinks() {
  state.links.clear();
  state.unlinks.clear();
  state.linkItems.clear();
}

async function chooseEntries(file) {
  const turn = ++reading;
  clearEntries();
  outcome.replaceChildren();
  entriesStatus.replaceChildren(file ? el('p', {}, `Reading ${file.name}…`) : '');
  build();
  if (!file) return;
  let entries = null;
  let aircraft = [];
  let problem = null;
  try {
    ({ entries, aircraft } = service.read(decodeText(await file.arrayBuffer())));
  } catch (error) {
    problem = error.message;
  }
  // Another file has been chosen since.
  if (turn !== reading) return;
  entriesStatus.replaceChildren(problem ? alertText(`${file.name}: ${problem}`)
    : el('p', {}, `${file.name}: ${plural(entries.length, 'entry', 'entries')}.${
      entries.length ? ` The latest is of ${dateText(entries.at(-1).date)}.` : ''}${
      aircraft.length ? ` ${aircraft.length} aircraft.` : ''}`));
  state.entries = entries;
  state.aircraft = aircraft;
  await build();
}

// The list

const editsOf = entry => state.edits.get(entry.key) ?? {};
// For a row about to be drawn anew: hours that could not be read have no text to put back in their box.
const dropUnreadable = key => state.edits.set(key,
  Object.fromEntries(Object.entries(state.edits.get(key)).filter(([, value]) => !Number.isNaN(value))));
const setEdit = (entry, changes) => state.edits.set(entry.key, { ...editsOf(entry), ...changes });

const linksNow = () => state.entries.filter(entry => state.links.has(entry.key))
  .map(entry => ({ entry, flightId: state.links.get(entry.key), copies: copiesOf(entry, state.entries), entries: state.entries }));
const choicesFor = (entry, flagged) => flightChoices(entry, flagged, unlink(state.opened.book, state.unlinks, service.id),
  new Set([...state.links].filter(([key]) => key !== entry.key).map(([, id]) => id)), state.entries);
// The flight that "Same flight" starts with, or none while the one beside the entry is given to another.
function firstChoice(entry, flagged) {
  if ([...state.links].some(([key, id]) => key !== entry.key && id === flagged)) return null;
  return choicesFor(entry, flagged)[0]?.id ?? null;
}
const linkItemsNow = () => [...state.linkItems.values()];

// Against the logbook as it would be with the links made, so that no other entry is offered their flights.
const currentRows = () => {
  state.plan = planLinks(state.opened.book, linksNow(), state.unlinks, service);
  const { book } = state.plan;
  const entries = state.entries.map(entry => edited(entry, editsOf(entry)));
  const { rows, skipped } = importRows(state.entries, matchEntries(entries, book, notMineKeys(state.entries, book, state.marks)), book);
  const open = rows.filter(({ entry }) => !state.links.has(entry.key));
  const others = skipped.filter(entry => !state.links.has(entry.key));
  return { rows: open, skipped: others, hidden: entries.length - open.length - others.length - state.links.size };
};

let building = 0;

// Makes the list again from the files as they are now, with nothing ticked. Never throws: a list that
// cannot be made says so in its place.
async function build() {
  const turn = ++building;
  for (const [one, exporter] of exporters) {
    exporter.setFiles(state.opened?.book ?? null, one === service ? state.entries : null);
  }
  try {
    await drawList(turn);
  } catch (error) {
    if (turn !== building) return;
    state.rows = [];
    state.offers = [];
    state.skipped = [];
    showSummary();
    review.replaceChildren(alertText('The files could not be compared, so nothing can be added. A value in one of '
      + `them may be damaged. Detail: ${error.message}`));
  }
}

async function drawList(turn) {
  state.rows = [];
  state.offers = [];
  state.planned = state.opened?.book ?? null;
  state.skipped = [];
  state.linkItems.clear();
  problems.clear();
  showSummary();
  if (!state.opened || !state.entries) {
    review.replaceChildren(el('p', { class: 'note' }, 'The flights are listed here once both files are chosen.'));
    return;
  }
  review.replaceChildren(el('p', { class: 'note' }, 'Comparing the files…'));
  const list = await loadList();
  if (turn !== building) return;
  state.list = list;
  for (const key of state.edits.keys()) dropUnreadable(key);
  state.marks = pendingMarks(state.marks, state.entries, state.opened.book);
  // The logbook may have been read again, with other flights in it.
  const flights = new Map(state.opened.book.flights.map(f => [f.id, f]));
  const keys = new Set(state.entries.map(({ key }) => key));
  for (const [key, id] of state.links) if (!keys.has(key) || !flights.has(id)) state.links.delete(key);
  for (const id of state.unlinks) if (!isLinked(flights.get(id), service.id)) state.unlinks.delete(id);
  const offers = service.aircraftOffers?.(state.aircraft, state.opened.book) ?? [];
  state.offers = offers.filter(offer => !offer.known).map(makeOffer);
  const { rows, hidden, skipped } = currentRows();
  state.rows = rows.map(makeRow);
  state.skipped = skipped;
  state.hidden = hidden;
  review.replaceChildren(...[
    count, hiddenCount, pendingLinks, later,
    !list.length && el('p', { class: 'warning' }, 'The public airport list could not be loaded, so any airport your '
      + 'logbook does not have is marked as unknown and will not be added to it. Choose a file again to retry.'),
    ...aircraftLists(offers.filter(offer => offer.known)),
    !state.opened.book.aircraft.length && !state.offers.length && el('p', { class: 'warning' },
      'Your logbook has no aircraft. Add them in Flightlog and save it before importing.'),
    savedLinks, notMine, aircraftForTicked(), imports,
  ].filter(Boolean));
  notMine.open = false;
  savedLinks.open = false;
  showRows();
  showLinks();
  showSummary();
}

// What the service's file now has otherwise for flights imported before. Only shown: the pilot corrects a flight
// in the app.
function laterCorrections() {
  const { corrected, unsure, missing, unchecked } = laterView(state.entries, state.plan.book, service);
  const values = corrected.reduce((sum, { changes }) => sum + changes.length, 0);
  const valuesOf = list => el('ul', { class: 'later' }, list.map(({ flight, entry, changes }) => el('li', {},
    el('div', { class: 'import-head' }, el('p', {}, el('strong', {}, flightText(flight))),
      firstChoice(entry, flight.id) !== null
        && sameFlightButton(() => setLink(entry, firstChoice(entry, flight.id)), entryText(entry))),
    changes.map(c => el('p', {}, `${columnLabel(c.column)}: ${changeText(c, 'at import', 'now')}`)))));
  const listOf = flights => el('ul', { class: 'later' }, flights.map(flight => el('li', {}, flightText(flight))));
  return [
    corrected.length > 0 && el('details', { open: true, 'data-later': 'corrected' },
      el('summary', {}, `Later corrections in ${service.name}: ${plural(values, 'value')} on ${plural(corrected.length, 'flight')} `
        + 'imported before'),
      el('p', { class: 'note' }, `Your logbook is not changed. If ${service.name} is right, correct the flight in Flightlog. `
        + `“Same flight” keeps ${service.name}’s new values beside your flight, so that they are not listed again.`),
      valuesOf(corrected)),
    unsure.length > 0 && el('details', { open: true, 'data-later': 'unsure' },
      el('summary', {}, `${plural(unsure.length, 'flight')} imported before may have another entry in this file`),
      el('p', { class: 'note' }, service.text.unsure),
      valuesOf(unsure)),
    missing.length > 0 && el('details', { 'data-later': 'missing' },
      el('summary', {}, `${plural(missing.length, 'flight')} imported before ${missing.length === 1 ? 'is' : 'are'} not in this file`),
      el('p', { class: 'note' }, service.text.missing),
      listOf(missing)),
    unchecked.length > 0 && el('details', { 'data-later': 'unchecked' },
      el('summary', {}, `${plural(unchecked.length, 'flight')} imported before cannot be checked for later corrections`),
      el('p', { class: 'note' }, `${service.name}’s own values were not kept when they were `
        + 'imported, or more than one entry in this file could be theirs.'),
      listOf(unchecked)),
  ];
}

const count = el('p', {});
const hiddenCount = el('p', {});
const later = el('div', {});
const pendingList = el('ul', { class: 'imports' });
const pendingLinks = el('section', { 'data-links': 'new' }, el('h3', {}, 'Same flight as one you have'), pendingList);
const savedCount = el('summary', {});
const savedList = el('ul', { class: 'not-mine' });
const savedLinks = el('details', { 'data-links': 'saved' }, savedCount, savedList);
const imports = el('ul', { class: 'imports' });
const notMineCount = el('summary', {});
const notMineList = el('ul', { class: 'not-mine' });
const notMine = el('details', {}, notMineCount, notMineList);

// Puts the rows in the list, and the entries that are not the pilot's below their count.
function showRows() {
  const { rows, skipped } = state;
  const unsaved = new Set(changesNow().map(({ entry }) => entry));
  count.textContent = `${plural(rows.length, 'entry', 'entries')} not yet in your logbook.`;
  hiddenCount.hidden = !state.hidden;
  hiddenCount.textContent = `${plural(state.hidden, 'more was', 'more were')} imported or matched before and ${
    state.hidden === 1 ? 'is' : 'are'} not listed.`;
  imports.replaceChildren(...rows.map(row => row.node));
  imports.hidden = !rows.length;
  review.querySelector('.picker').hidden = !rows.length;
  notMine.hidden = !skipped.length;
  notMineCount.textContent = `${plural(skipped.length, 'entry', 'entries')} marked as not yours`;
  notMineList.replaceChildren(...skipped.map(entry => {
    const text = entryText(entry);
    return el('li', {},
      el('span', {}, [text, entry.tail].filter(Boolean).join(', '), unsaved.has(entry) && ' (not saved yet)'),
      el('button', {
        type: 'button', class: 'button', 'data-action': 'restore', 'aria-label': `Restore ${text}`,
        onclick: () => setNotMine(entry, false),
      }, 'Restore'));
  }));
}

// Takes one entry out of the list or puts it back. The other rows keep their ticks and typing.
function setNotMine(entry, value) {
  const at = state.rows.findIndex(row => row.entry === entry);
  const { scrollX, scrollY } = window;
  state.marks = pendingMarks(new Map(state.marks).set(entry.key, value), state.entries, state.opened.book);
  if (!value && state.edits.has(entry.key)) dropUnreadable(entry.key);
  listAgain();
  // The button pressed is gone. Never to another "Not mine", which a key held down would press too.
  const next = value ? state.rows[Math.min(at, state.rows.length - 1)] : state.rows.find(row => row.entry === entry);
  (next ? next.node.querySelector('input') : notMineCount).focus({ preventScroll: true });
  // Some browsers scroll along with a row that moves.
  window.scrollTo(scrollX, scrollY);
  marksMoved = performance.now();
}

// After an entry was taken out of the list or put back.
function listAgain() {
  problems.clear();
  const old = new Map(state.rows.map(row => [row.entry, row]));
  const { rows, skipped, hidden } = currentRows();
  // A row put back is made anew, so it is never ticked.
  state.rows = rows.map(data => old.get(data.entry) ?? makeRow(data));
  state.skipped = skipped;
  state.hidden = hidden;
  compareAgain();
  showRows();
  showLinks();
  showSummary();
}

// "Same flight": an entry goes with a flight that is in the logbook.

const entryText = entry => `${dateText(entry.date)}, ${entry.from || '?'}–${entry.to || '?'}, ${hours(entry.total)} h`;
const sameFlightButton = (onclick, name) => el('button', {
  type: 'button', class: 'button', 'data-action': 'same-flight', 'aria-label': `Same flight: ${name}`, onclick,
}, 'Same flight');

// `flightId` is the flight it is, or null to take that back.
function setLink(entry, flightId) {
  const { scrollX, scrollY } = window;
  if (flightId === null) {
    state.links.delete(entry.key);
    if (state.edits.has(entry.key)) dropUnreadable(entry.key);
  } else state.links.set(entry.key, flightId);
  listAgain();
  if (flightId !== null) {
    // Which flight it is, and what differs, is for the pilot to look at now.
    state.linkItems.get(entry.key).select.focus();
  } else {
    (state.rows.find(row => row.entry === entry)?.node.querySelector('input:not(:disabled), button') ?? addButton).focus({ preventScroll: true });
    window.scrollTo(scrollX, scrollY);
  }
  marksMoved = performance.now();
}

function setUnlink(id, value) {
  const { scrollX, scrollY } = window;
  if (value) state.unlinks.add(id);
  else state.unlinks.delete(id);
  listAgain();
  savedList.querySelector(`[data-flight="${CSS.escape(id)}"] button`)?.focus({ preventScroll: true });
  window.scrollTo(scrollX, scrollY);
  marksMoved = performance.now();
}

function makeLink(entry) {
  // The flight it is listed with stays the first choice, whatever is chosen after.
  const flagged = state.links.get(entry.key);
  const differences = differenceView({ accepting, name: () => entryText(entry), text: change => changeText(change, service.name) });
  const wrong = el('div', {});
  const select = el('select', {
    name: 'same-flight', autocomplete: 'off',
    onchange: () => {
      state.links.set(entry.key, select.value);
      listAgain();
    },
  });
  const item = {
    changes: [], select,
    showAccepted: () => differences.show(item.changes),
    show() {
      const choices = choicesFor(entry, flagged);
      select.replaceChildren(...choices.map(flight => el('option', { value: flight.id },
        flightText(flight) + (flight.has ? ` (has an entry from ${service.name})` : ''))));
      select.value = state.links.get(entry.key);
      item.changes = state.plan.changes.get(entry.key) ?? [];
      wrong.replaceChildren(...(state.plan.problems.get(entry.key) ?? []).map(text => el('p', { class: 'warning' }, text)));
      item.showAccepted();
    },
  };
  item.node = el('li', { 'data-link': entry.key },
    el('div', { class: 'import-head' }, el('strong', {}, entryText(entry)),
      el('button', {
        type: 'button', class: 'button', 'data-action': 'undo-link', 'aria-label': `Undo: ${entryText(entry)}`, onclick: () => setLink(entry, null),
      }, 'Undo')),
    entry.tail && el('p', { class: 'note' }, `${service.name}’s aircraft: ${entry.tail}`),
    field('Your flight', select),
    el('p', { class: 'note' }, `Not saved yet. No flight is added. ${service.name}’s original values are kept with your flight, and `
      + 'nothing else of it changes.'),
    wrong, differences.nodes);
  return item;
}

function showLinks() {
  for (const key of state.linkItems.keys()) if (!state.links.has(key)) state.linkItems.delete(key);
  for (const { entry } of linksNow()) if (!state.linkItems.has(entry.key)) state.linkItems.set(entry.key, makeLink(entry));
  // One that stays is not taken out of the page, which would lose the keyboard its place.
  const nodes = linkItemsNow().map(item => item.node);
  for (const node of [...pendingList.children]) if (!nodes.includes(node)) node.remove();
  for (const node of nodes) if (!node.parentNode) pendingList.append(node);
  for (const item of linkItemsNow()) item.show();
  pendingLinks.hidden = !nodes.length;

  later.replaceChildren(...laterCorrections().filter(Boolean));

  const saved = linkedFlights(state.opened.book, service);
  savedLinks.hidden = !saved.length;
  savedCount.textContent = `${plural(saved.length, 'flight')} matched to an entry from ${service.name}`;
  savedList.replaceChildren(...saved.map(flight => {
    const undone = state.unlinks.has(flight.id);
    const { theirs } = flight;
    return el('li', { 'data-flight': flight.id },
      el('span', {}, flightText(flight), theirs && `. ${service.name}: ${dateText(theirs.date)}, ${theirs.route}, ${hours(theirs.total)} h`,
        undone && ' (undone, not saved yet)'),
      el('button', {
        type: 'button', class: 'button', 'data-action': 'unlink', 'aria-label': `${undone ? 'Keep' : 'Undo'}: ${flightText(flight)}`,
        onclick: () => setUnlink(flight.id, !undone),
      }, undone ? 'Keep' : 'Undo'));
  }));
}

// Aircraft

const tickedOffers = () => state.offers.filter(offer => offer.ticked);
const detailList = items => el('dl', { class: 'facts' }, items.map(({ label, text }) => (
  el('div', {}, el('dt', {}, label), el('dd', {}, text)))));

// A new aircraft on the page.
function makeOffer(data) {
  const { aircraft } = data;
  const title = [aircraft.tail || 'No tail number', aircraft.fields.model].filter(Boolean).join(', ');
  const offer = { ...data, ticked: false, typedTail: state.tails.get(aircraft) ?? '' };
  const differences = differenceView({ accepting, name: () => title, text: change => changeText(change, service.name) });
  offer.showAccepted = () => differences.show(offer.changes);
  const box = el('input', {
    type: 'checkbox', autocomplete: 'off',
    onchange: () => {
      offer.ticked = box.checked;
      planAircraft();
    },
  });
  const tail = !aircraft.tail && textInput('tail', {
    class: 'code', autocapitalize: 'characters', spellcheck: 'false',
    oninput: () => {
      offer.typedTail = tail.value;
      if (tail.value) state.tails.set(aircraft, tail.value);
      else state.tails.delete(aircraft);
    },
    onchange: planAircraft,
  });
  if (tail) tail.value = offer.typedTail;
  offer.node = el('li', { 'data-aircraft': aircraft.tail },
    el('label', { class: 'check' }, box, el('span', {}, title)),
    data.copies > 1 && el('p', { class: 'note' }, `The file has this ${data.copies} times, each the same.`),
    tail && field('Tail number (the file has none)', tail),
    detailList(Object.entries(aircraft.fields).map(([key, value]) => (
      { label: labelOf(key), text: shown(key, value, [state.opened.book]) }))), differences.nodes);
  offer.showAccepted();
  return offer;
}

function aircraftLists(known) {
  const differing = known.filter(offer => offer.changes.length);
  const alike = known.length - differing.length;
  return [
    state.offers.length > 0 && el('details', { open: true, 'data-aircraft-list': 'new' },
      el('summary', {}, `${state.offers.length} aircraft in this file ${state.offers.length === 1 ? 'is' : 'are'} not in your logbook`),
      el('p', { class: 'note' }, 'Tick those to add. They are then set as the aircraft of the flights flown in them.'),
      el('ul', { class: 'imports' }, state.offers.map(offer => offer.node))),
    differing.length > 0 && el('details', { open: true, 'data-aircraft-list': 'known' },
      el('summary', {}, `${differing.length} aircraft in your logbook ${differing.length === 1 ? 'has' : 'have'} other details in this file`),
      el('p', { class: 'note' }, 'Your logbook is not changed, and these are not kept. If '
        + `${service.name} is right, correct the aircraft in Flightlog.`),
      el('ul', { class: 'later' }, differing.map(({ known: own, changes }) => el('li', {},
        el('p', {}, el('strong', {}, own.tail)),
        changes.map(c => el('p', {}, `${columnLabel(c.column)}: ${changeText(c, service.name)}`)))))),
    alike > 0 && el('p', { class: 'note' }, `${alike} aircraft in this file ${alike === 1 ? 'is' : 'are'} in your logbook with the `
      + 'same details.'),
  ];
}

// The ticked aircraft can be chosen for flights at once. Those that cannot be added are told of on saving.
function planAircraft() {
  const { book } = state.opened;
  const ticked = tickedOffers();
  const wrong = service.aircraftProblems(book, ticked);
  state.planned = service.addAircraft(book, ticked.filter((offer, i) => !wrong[i]));
  const known = new Set(state.planned.aircraft.map(({ id }) => id));
  for (const [key, { aircraftId, ...rest }] of state.edits) {
    if (aircraftId && !known.has(aircraftId)) {
      if (Object.keys(rest).length) state.edits.set(key, rest);
      else state.edits.delete(key);
    }
  }
  for (const row of state.rows) row.fillAircraft();
  const all = review.querySelector('[name="all-aircraft"]');
  if (all) fillSelect(all, all.value);
  showSummary();
}

function fillSelect(select, value) {
  select.replaceChildren(el('option', { value: '' }, 'Choose…'),
    ...state.planned.aircraft.map(({ id, tail, model }) => el('option', { value: id }, [tail, model].filter(Boolean).join(', '))));
  select.value = value;
  // Set to one that is not there, it would show nothing at all.
  if (select.selectedIndex < 0) select.value = '';
}
function aircraftSelect(attrs) {
  const select = el('select', { autocomplete: 'off', ...attrs });
  fillSelect(select, '');
  return select;
}

function aircraftForTicked() {
  const select = aircraftSelect({ name: 'all-aircraft' });
  return el('div', { class: 'picker' }, field('Set aircraft for ticked rows', select),
    el('button', {
      type: 'button', class: 'button', 'data-action': 'set-aircraft',
      onclick: () => {
        if (!select.value) return;
        for (const row of tickedRows()) if (row.attachTo === null) row.setAircraft(select.value);
        showSummary();
      },
    }, 'Set'));
}

const flightText = ({ date, route, total, aircraft }) => `${dateText(date)}, ${route}, ${hours(total)} h, ${aircraft}`;

function matchText(row) {
  const { entry, partner, sameDay, dayOff } = row;
  const { from, to } = edited(entry, editsOf(entry));
  return [
    heldText(row) && el('p', { class: 'warning' }, heldText(row)),
    !partner && !(from && to) && el('p', { class: 'warning' },
      'An airport is blank, so this entry cannot be fully checked for duplicates.'),
    sameDay.length > 0 && el('p', { class: 'note' },
      `${partner ? 'Also' : 'Already'} in your logbook that day: ${sameDay.map(flightText).join('; ')}`),
    dayOff.length > 0 && el('p', { class: 'note' },
      `In your logbook on this route a day before or after: ${dayOff.map(flightText).join('; ')}`),
  ].filter(Boolean);
}

// One entry on the page. Only its own parts are drawn again after a change, so whoever is typing keeps
// their place.
function makeRow(data) {
  const { entry } = data;
  const flightNow = () => service.toFlight(entry, state.planned, state.list, editsOf(entry));
  const { flight } = flightNow();
  const match = el('div', {});
  const heading = el('span', {});
  const notMineButton = el('button', {
    type: 'button', class: 'button', 'data-action': 'not-mine', onclick: () => setNotMine(entry, true),
  }, 'Not mine');
  // Only beside a flight that the entry may be.
  const sameButton = sameFlightButton(() => setLink(entry, firstChoice(entry, row.partner.id)), entryText(entry));
  const facts = el('dl', { class: 'facts' });
  // `attachTo` is the ID of the flight that the entry goes with, or null to add a flight.
  const row = { ...data, node: null, changes: [], checks: [], attachTo: null };
  let own = []; // the changes of the flight itself
  const differences = differenceView({ accepting, name: () => heading.textContent, text: change => changeText(change, service.name) });

  const box = el('input', {
    type: 'checkbox', autocomplete: 'off',
    onchange: () => {
      row.ticked = box.checked;
      showSummary();
    },
  });
  const aircraft = aircraftSelect({
    name: 'aircraft',
    onchange: () => {
      setEdit(entry, { aircraftId: aircraft.value });
      draw();
      showSummary();
    },
  });
  aircraft.value = flight.aircraftId;
  row.fillAircraft = () => {
    fillSelect(aircraft, flightNow().flight.aircraftId);
    draw();
  };
  row.setAircraft = id => {
    aircraft.value = id;
    setEdit(entry, { aircraftId: id });
    draw();
  };

  const codeBox = key => {
    const input = textInput(key, {
      class: 'code', autocapitalize: 'characters', spellcheck: 'false',
      oninput: () => setEdit(entry, { [key]: input.value }),
      onchange: () => {
        draw();
        compareAgain();
        showSummary();
      },
    });
    input.value = flight[key];
    return input;
  };
  const hourBoxes = Object.fromEntries(HOURS.map(([key]) => {
    const input = textInput(key, {
      inputmode: 'decimal',
      oninput: () => {
        setEdit(entry, { [key]: hoursEdit(input.value) });
        draw();
        showSummary();
      },
      onchange: key === 'total' && (() => {
        compareAgain();
        showSummary();
      }),
    });
    // As the file has it, not rounded.
    input.value = flight[key] ? String(flight[key]) : '';
    return [key, input];
  }));

  const drawDetails = () => facts.replaceChildren(...moreDetails(flightNow().flight, state.opened.book)
    .map(({ label, text }) => el('div', {}, el('dt', {}, label), el('dd', {}, text))));
  const details = el('details', { ontoggle: drawDetails }, el('summary', {}, 'More details'), facts);

  function draw() {
    const now = flightNow();
    heading.textContent = `${dateText(entry.date)}, ${now.flight.from || '?'}–${now.flight.to || '?'}`;
    notMineButton.setAttribute('aria-label', `Not mine: ${heading.textContent}`);
    // The file's night, up to the total in use, until the pilot types their own.
    if (editsOf(entry).night === undefined) hourBoxes.night.value = now.flight.night ? String(now.flight.night) : '';
    own = now.changes;
    row.showAccepted();
    if (details.open) drawDetails();
  }
  row.showAccepted = () => {
    row.changes = row.attachTo === null ? [...row.checks, ...own]
      : service.attachChanges(entry, state.opened.book.flights.find(f => f.id === row.attachTo), state.opened.book);
    differences.show(row.changes);
  };

  // Whether the entry is the flight it looks like. What can be typed is of a flight to add, so it goes away.
  const choice = el('div', { class: 'same-flight', role: 'radiogroup', 'aria-label': 'What to do with this entry' });
  const showChoice = () => {
    for (const node of [fields, details]) node.hidden = row.attachTo !== null;
    if (!row.attachable) {
      choice.replaceChildren();
      return;
    }
    const option = (value, ...label) => {
      const radio = el('input', {
        type: 'radio', name: `same-${entry.key}`, value: value === null ? 'add' : 'attach', autocomplete: 'off',
        onchange: () => {
          row.attachTo = value;
          for (const node of [fields, details]) node.hidden = value !== null;
          row.showAccepted();
          showSummary();
        },
      });
      radio.checked = row.attachTo === value;
      return el('label', { class: 'check' }, radio, el('span', {}, label));
    };
    choice.replaceChildren(
      option(row.partner.id, `The same flight as ${flightText(row.partner)}. No flight is added. ${service.name}’s original values are `
        + 'kept with it, and nothing else of it changes.'),
      option(null, 'Another flight. Add it.'));
  };
  // What was typed is for a flight to add, so then only the pilot can choose otherwise.
  const chosenFor = ({ attachable, level, partner }) => (
    attachable && level === 'likely' && !Object.keys(editsOf(entry)).length ? partner.id : null);
  row.refresh = draw;
  row.showMatch = found => {
    const { level, partner, sameDay, dayOff, attachable, standing, copies, twin } = found;
    // Only while the flight beside it is the same does what the pilot chose still hold.
    const before = [row.partner?.id, row.attachable];
    Object.assign(row, { level, partner, sameDay, dayOff, attachable, standing, copies, twin });
    box.disabled = heldText(row) !== '';
    sameButton.hidden = !partner || firstChoice(entry, partner.id) === null;
    if (!row.node || before[0] !== partner?.id || before[1] !== attachable) {
      const { attachTo } = row;
      row.attachTo = chosenFor(row);
      // The tick was for something else.
      if (row.node && attachTo !== row.attachTo) row.ticked = box.checked = false;
    }
    row.checks = duplicateChecks({ ...row, entry: edited(entry, editsOf(entry)) });
    showChoice();
    row.showAccepted();
    match.replaceChildren(...matchText(row));
  };
  const fields = el('div', { class: 'import-fields' },
    field('Aircraft', aircraft), field('From', codeBox('from')), field('To', codeBox('to')),
    HOURS.map(([key, label]) => (key === 'total' ? field(label, hourBoxes[key])
      : copyField(label, hourBoxes[key], hourBoxes.total))));

  row.showMatch(data);
  row.node = el('li', { 'data-level': data.level },
    el('div', { class: 'import-head' },
      el('label', { class: 'check' }, box, heading), el('div', { class: 'head-actions' }, sameButton, notMineButton)),
    entry.tail && el('p', { class: 'note' }, `${service.name}’s aircraft: ${entry.tail}`),
    match, choice, fields,
    differences.nodes, details);
  draw();
  return row;
}

// An airport or total typed in may pair the entries with other flights than before.
function compareAgain() {
  const found = new Map(currentRows().rows.map(row => [row.entry.key, row]));
  for (const row of state.rows) {
    row.showMatch(found.get(row.entry.key));
    row.node.setAttribute('data-level', row.level);
  }
}

const tickedRows = () => state.rows.filter(row => row.ticked);
// An entry marked as not the pilot's, restored and then linked, is no row any more, but is restored all the same.
const changesNow = () => (state.opened ? markChanges(
  { rows: [...state.rows, ...(state.entries && state.links.size ? linksNow() : [])], skipped: state.skipped }, state.opened.book) : []);
const countsOf = changes => {
  const marked = changes.filter(c => c.notMine).length;
  return [marked, changes.length - marked];
};

function showSummary({ accepting: byAccepting = false } = {}) {
  const ticked = tickedRows();
  const offers = tickedOffers();
  const adding = ticked.filter(row => row.attachTo === null);
  const total = adding.reduce((sum, { entry }) => sum + (editsOf(entry).total ?? entry.total), 0);
  const changes = changesNow();
  const items = linkItemsNow();
  const unlinked = state.unlinks.size;
  const some = ticked.length > 0 || offers.length > 0 || changes.length > 0 || items.length > 0 || unlinked > 0;
  const waiting = accepting.pending([...offers, ...items, ...ticked].flatMap(row => row.changes)).length;
  const others = { matched: ticked.length - adding.length + items.length, aircraft: offers.length, unlinked };
  summary.textContent = [some ? summaryText(adding.length, total, ...countsOf(changes), others) : 'No flight is ticked.',
    waiting > 0 && toAcceptText(waiting)].filter(Boolean).join('. ');
  accepting.status.textContent = '';
  problems.waitingNow(waiting, byAccepting);
  accepting.button.setAttribute('aria-disabled', String(!waiting));
  addButton.disabled = !some;
}

// Saving

const readAgain = async handle => parseBook(await (await handle.getFile()).text());
const totalOf = flights => flights.reduce((sum, f) => sum + f.total, 0);

// Whether the add in progress has written its file, after which no failure may be told as "not saved".
let written = false;

// One at a time: adding the same rows twice would make them two flights each.
async function add() {
  if (working) return;
  written = false;
  let done;
  working = new Promise(resolve => { done = resolve; });
  main.inert = true;
  try {
    await saveChanges();
  } catch (error) {
    if (written) {
      // What the file holds now is not certain, so nothing more goes into it until it is chosen again.
      state.opened = null;
      build();
      report('error', 'Your logbook was saved, but this page could not go on', el('p', {},
        `Choose the updated logbook file again before saving anything more. Detail: ${error.message}`));
    } else {
      report('error', 'Nothing was saved', el('p', {}, error.message));
    }
  } finally {
    main.inert = false;
    working = null;
    done();
  }
}

async function saveChanges() {
  const { opened } = state;
  const ticked = tickedRows();
  const offers = tickedOffers();
  const changes = changesNow();
  const links = linksNow();
  const unlinks = [...state.unlinks];
  outcome.replaceChildren();
  for (const row of ticked) row.refresh();
  showSummary();
  const wrong = [...new Set(service.aircraftProblems?.(opened.book, offers).filter(Boolean))];
  // With one of them refused nothing is saved, and the rest are only there so that no flight is refused for them.
  const withAircraft = wrong.length ? state.planned : offers.length ? service.addAircraft(opened.book, offers) : opened.book;
  const adding = ticked.filter(row => row.attachTo === null);
  const attaching = [...links, ...ticked.filter(row => row.attachTo !== null).map(({ entry, attachTo }) => ({ entry, flightId: attachTo }))];
  const { book: withFlights, problems: refused, changes: altered } = service.addEntries(unlink(withAircraft, unlinks, service.id),
    // Its check, which has to be accepted, says that it will be a second flight.
    [...links.map(({ entry, copies, entries, flightId }) => ({ entry, copies, entries, attachTo: flightId })), ...ticked.map(({ entry, attachTo, copies, standing }) => (attachTo === null
      ? { entry, copies, edits: editsOf(entry), second: standing === 'second' } : { entry, copies, entries: state.entries, attachTo }))], state.list);
  const found = [...wrong, ...refused];
  // By the flights as they would be saved, and not by what the page shows.
  const toAccept = [...offers.flatMap(offer => offer.changes), ...adding.flatMap(row => row.checks), ...altered];
  const waiting = accepting.pending(toAccept);
  if (waiting.length && !found.length) [...offers, ...linkItemsNow(), ...ticked].find(row => accepting.pending(row.changes).length)?.node.scrollIntoView();
  if (problems.show('Nothing was saved.', found, waiting.length)) return;

  const book = withMarks(withFlights, changes);
  const added = book.flights.slice(opened.book.flights.length);
  const airports = book.airports.length - opened.book.airports.length;
  const others = { matched: attaching.length, aircraft: offers.length, unlinked: unlinks.length };
  const touched = new Set([...attaching.map(({ flightId }) => flightId), ...unlinks]);
  const different = adding.filter(row => row.level === 'different').length;
  const doubtful = adding.filter(row => row.partner).length - different;
  const accepted = splitChanges(toAccept).differences.length;
  const text = summaryText(added.length, totalOf(added), ...countsOf(changes), others);
  const agreed = await dialog({
    title: `${text}?`,
    body: [
      service.text.unverified && el('p', { class: 'warning' }, `${service.text.unverified}.`),
      doubtful > 0 && el('p', { class: 'warning' }, `${doubtful} of the flights to add ${doubtful === 1 ? 'looks' : 'look'} like `
        + `${doubtful === 1 ? 'a flight' : 'flights'} already in your logbook.`),
      different > 0 && el('p', { class: 'warning' }, `${different} of the flights to add ${different === 1 ? 'has' : 'have'} the date `
        + 'and airports of a flight already in your logbook, with another total time.'),
      accepted > 0 && el('p', {}, `${acceptedText(accepted)}. ${service.name}’s own values are kept with each flight as well.`),
      attaching.length > 0 && el('p', {}, `${plural(attaching.length, 'flight')} you already have ${attaching.length === 1 ? 'gets' : 'get'} `
        + `${service.name}’s original values, kept beside your own. No hours and no other details are changed.`),
      unlinks.length > 0 && el('p', {}, `${plural(unlinks.length, 'flight')} no longer ${unlinks.length === 1 ? 'goes' : 'go'} with an entry from `
        + `${service.name}. ${service.name}’s values that came with the match are taken out of your logbook, and an earlier original is put `
        + 'back. Your own values stay as they are.'),
      touched.size > 0 && el('p', { class: 'warning' }, `${touched.size === 1 ? 'That flight gets' : 'Those flights get'} a new change `
        + 'time. An edit of one in Flightlog that is not saved in this file yet will be replaced when the file is opened there. '
        + 'If you have any, press Cancel and save them first.'),
      airports > 0 && el('p', {}, `${plural(airports, 'airport')} from the public list will be added too.`),
      changes.some(c => c.notMine) && el('p', {}, 'Entries marked as not yours are not listed again unless you '
        + 'restore them. No flight is removed.'),
      el('p', {}, opened.handle ? `This will be written into ${opened.name}. ${touched.size ? 'The other flights' : 'The flights'} `
        + 'already in it are not changed.'
        : 'A new logbook file with this in it will be downloaded. The file you chose is not changed.'),
    ],
    actions: [['Cancel', null], [text, true, 'button primary']],
  });
  if (agreed !== true) return;
  // What the save does, and how to find it again in the file.
  const done = {
    added, changes, entries: [...links, ...ticked].map(({ entry }) => entry), aircraft: book.aircraft.slice(opened.book.aircraft.length),
    touched: book.flights.filter(({ id }) => touched.has(id)),
    text: savedText(added.length, ...countsOf(changes), others),
  };
  if (opened.handle) await writeOver(opened, book, done);
  else await downloadCopy(book, done);
}

const importedText = flight => JSON.stringify(flight?.imported ?? null);
const holdsDone = (book, { added, changes, aircraft, touched }) => {
  const held = new Map([...book.flights, ...book.aircraft].map(record => [record.id, record]));
  return [...added, ...aircraft].every(({ id }) => held.has(id)) && holdsMarks(book, changes)
    && touched.every(flight => held.has(flight.id) && importedText(held.get(flight.id)) === importedText(flight));
};

async function writeOver(opened, book, done) {
  const { handle, name } = opened;
  // Before anything else, while the click still counts.
  const permission = await handle.requestPermission?.({ mode: 'readwrite' }).catch(() => 'denied');
  if (permission && permission !== 'granted') {
    throw new Error('Saving over the file was not allowed, so nothing was saved.');
  }
  let now;
  try {
    now = await readAgain(handle);
  } catch (error) {
    throw new Error(`${name} could not be read again, so nothing was saved. ${error.message}`);
  }
  // The list was made from what the file held then. It may hold some of these flights by now.
  if (JSON.stringify(now) !== JSON.stringify(opened.book)) {
    state.opened = { ...opened, book: now };
    report('warning', 'Your logbook file has changed', el('p', {}, `${name} was saved from somewhere else after you `
      + 'chose it, so nothing was saved. The list below has been made again from the file as it is now. What you typed '
      + 'and what you marked as not yours, restored or matched are kept; tick the flights again.'));
    showBook();
    build();
    return;
  }

  const lost = strippedLines(await saveBook(book, handle));
  written = true;
  for (const { key } of done.entries) state.edits.delete(key);
  for (const { aircraft } of tickedOffers()) state.tails.delete(aircraft);
  for (const { entry, notMine: gone } of done.changes) if (gone) state.edits.delete(entry.key);
  state.marks.clear();
  clearLinks();

  // From the file itself, so that what is listed next is what it really holds.
  const saved = await readAgain(handle).catch(() => null);
  const whole = saved !== null && holdsDone(saved, done);
  state.opened = whole ? { ...opened, book: saved } : null;
  const lostNote = lost.length ? [el('p', {}, 'Taken out again: each of these was taken out before, but was in the file on a flight or airport '
    + 'changed after that. If you want it, put it back.'), el('ul', {}, lost.map(line => el('li', {}, line)))] : [];
  // The outcome first: making the list may wait for the airport list.
  if (whole) {
    report(lost.length ? 'warning' : 'info', `Saved in ${name}: ${done.text}`, el('p', {},
      'To bring this into Flightlog, open this file there: Summary, Files and tools, “Open a file from this device”.'), ...lostNote);
  } else {
    report('error', 'The save could not be checked', el('p', {}, `${name} was written, but reading it back did not show `
      + 'everything that was saved. Choose the logbook file again to see what it holds before saving anything more.'), ...lostNote);
  }
  showBook();
  build();
}

async function downloadCopy(book, done) {
  await saveBook(book, null);
  written = true;
  // The file that was chosen lacks these changes, so nothing more may be added to it.
  state.opened = null;
  state.edits.clear();
  state.tails.clear();
  accepting.clear();
  state.marks.clear();
  clearLinks();
  report('warning', 'Check the download',
    el('p', {}, `The downloaded file is your updated logbook: ${done.text}. `
      + 'The file you chose has not changed. Your browser may have named the new one something like logbook (1).json.'),
    el('p', {}, 'To bring this into Flightlog, open the downloaded file there: Summary, Files and tools, “Open a '
      + 'file from this device”. Use it from now on, here too.'),
    el('div', { class: 'notice-actions' }, el('button', {
      type: 'button', class: 'button', 'data-action': 'download-again',
      // The same records with the same IDs, so a second copy does no harm.
      onclick: () => saveBook(book, null).catch(error => report('error', 'The file was not downloaded', el('p', {}, error.message))),
    }, 'Download it again')));
  bookStatus.replaceChildren(el('p', {}, 'To go on, choose the downloaded file.'));
  build();
}

// Ticks, marks and typing are nowhere but on this page.
window.addEventListener('beforeunload', event => {
  if (working || unfinished() || converting()) event.preventDefault();
});

setMode(mode);
build();
