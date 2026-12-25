// The Garmin page. Import: a logbook file and Garmin's entries go in, and the logbook file comes out with
// the ticked flights added and the entries that are another pilot's marked so. Export, from the same two
// files, is in export.js. It never reads or writes the logbook this browser stores for the app.

import { listLoader } from '../js/airports.js';
import { decodeText } from '../js/csv.js';
import { matchEntries } from '../js/exchange.js';
import {
  acceptedText, changeText, columnLabel, duplicateChecks, edited, hoursEdit, importRows, laterView, markChanges, moreDetails,
  notMineKeys, pendingMarks, savedText, splitChanges, summaryText, toAcceptText,
} from '../js/exchangeview.js';
import { isPhoneCopy, openBook, saveBook } from '../js/files.js';
import { addEntries, readEntries, toFlight } from '../js/garmin.js';
import { isFlight, parseBook } from '../js/model.js';
import { holdsMarks, withMarks } from '../js/notmine.js';
import { isSample } from '../js/sample.js';
import { copyField, dialog, el, field, hours, textInput } from '../js/ui/dom.js';
import { dateText } from '../js/view.js';
import { makeExport } from './export.js';
import { acceptance, alertText, differenceView, filePicker, plural, refusalBox } from './parts.js';

const HOURS = [['total', 'Total'], ['night', 'Night'], ['pic', 'PIC'], ['dual', 'Instruction received'],
  ['cfi', 'Instruction given']];

const state = {
  opened: null, // {book, handle, name}: the logbook file as last read
  entries: null, // Garmin's, or null with no usable file
  edits: new Map(), // what the pilot typed, by entry key; only the boxes they touched
  marks: new Map(), // entry key to true for "Not mine", false for restored; not saved yet
  list: [], // the public airport list
  rows: [], // on the page now
  skipped: [], // entries of this file that are not the pilot's, as the page now has it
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
let marksMoved = -Infinity;
review.addEventListener('click', event => {
  if (performance.now() - marksMoved >= DOUBLE_PRESS) return;
  event.preventDefault();
  event.stopPropagation();
}, { capture: true });
const problems = refusalBox();
const summary = el('p', { class: 'count', role: 'status' });
const accepting = acceptance({
  ticked: () => tickedRows().flatMap(row => row.changes),
  changed: () => {
    for (const row of state.rows) row.showAccepted();
    showSummary({ accepting: true });
  },
});
const addButton = el('button', { type: 'button', class: 'button primary', 'data-action': 'add', onclick: add },
  'Save to logbook…');
const exporter = makeExport();
const importSection = el('section', { class: 'exchange' },
  el('h2', {}, 'Tick the flights to add'),
  review,
  el('div', { class: 'entry-actions' }, problems.node, summary, accepting.status, accepting.button, addButton));

const MODES = { import: 'Import from Garmin', export: 'Export to Garmin' };
let mode = 'import';
const modeButtons = Object.entries(MODES).map(([key, label]) => el('button', {
  type: 'button', class: 'tab', 'data-mode': key, onclick: () => setMode(key),
}, label));
const saveHow = el('span', {});

const main = el('main', {},
  outcome,
  el('div', { class: 'modes', role: 'group', 'aria-label': 'What to do' }, modeButtons),
  el('section', { class: 'exchange' },
    el('h2', {}, 'Choose the two files'),
    el('p', {}, 'Before you start, press Save in Flightlog. Flights that are only in the app and not yet in your '
      + 'logbook file are not seen here, so they cannot be exported or checked for duplicates.'),
    el('div', { class: 'file-row' },
      el('button', { type: 'button', class: 'button', 'data-action': 'choose-book', onclick: chooseBook },
        'Choose logbook file'),
      bookStatus),
    el('div', { class: 'file-row' },
      filePicker({
        label: 'Choose Garmin’s log entries (CSV)', name: 'Garmin log entries file', action: 'choose-entries',
        onchoose: chooseEntries,
      }),
      entriesStatus),
    el('p', { class: 'note' }, 'Both files are read on this device only. Nothing is sent to Garmin or anywhere else.')),
  importSection, exporter.node);

document.getElementById('app').append(
  el('header', { class: 'top' },
    el('div', { class: 'brand-row' }, el('h1', {}, 'Garmin import and export'), el('p', {}, el('a', { href: '../' }, 'Flightlog')))),
  main);

function setMode(next) {
  mode = next;
  for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  importSection.hidden = mode !== 'import';
  // What it says is of an import.
  outcome.hidden = mode !== 'import';
  exporter.show(mode === 'export');
  showSaveHow();
}

function showSaveHow() {
  if (mode === 'export') saveHow.textContent = 'It is only read.';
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
  accepting.clear();
  state.marks.clear();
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
        + 'and do not send its flights to Garmin.') : '');
    showSaveHow();
  }
}

let reading = 0;

async function chooseEntries(file) {
  const turn = ++reading;
  state.entries = null;
  state.edits.clear();
  accepting.clear();
  state.marks.clear();
  outcome.replaceChildren();
  entriesStatus.replaceChildren(file ? el('p', {}, `Reading ${file.name}…`) : '');
  build();
  if (!file) return;
  let entries = null;
  let problem = null;
  try {
    entries = readEntries(decodeText(await file.arrayBuffer()));
  } catch (error) {
    problem = error.message;
  }
  // Another file has been chosen since.
  if (turn !== reading) return;
  entriesStatus.replaceChildren(problem ? alertText(`${file.name}: ${problem}`)
    : el('p', {}, `${file.name}: ${plural(entries.length, 'entry', 'entries')}.${
      entries.length ? ` The latest is of ${dateText(entries.at(-1).date)}.` : ''}`));
  state.entries = entries;
  await build();
}

// The list

const editsOf = entry => state.edits.get(entry.key) ?? {};
// For a row about to be drawn anew: hours that could not be read have no text to put back in their box.
const dropUnreadable = key => state.edits.set(key,
  Object.fromEntries(Object.entries(state.edits.get(key)).filter(([, value]) => !Number.isNaN(value))));
const setEdit = (entry, changes) => state.edits.set(entry.key, { ...editsOf(entry), ...changes });

const currentRows = () => {
  const { book } = state.opened;
  const entries = state.entries.map(entry => edited(entry, editsOf(entry)));
  return importRows(state.entries, matchEntries(entries, book, notMineKeys(state.entries, book, state.marks)), book);
};

let building = 0;

// Makes the list again from the files as they are now, with nothing ticked. Never throws: a list that
// cannot be made says so in its place.
async function build() {
  const turn = ++building;
  exporter.setFiles(state.opened?.book ?? null, state.entries);
  try {
    await drawList(turn);
  } catch (error) {
    if (turn !== building) return;
    state.rows = [];
    state.skipped = [];
    showSummary();
    review.replaceChildren(alertText('The files could not be compared, so nothing can be added. A value in one of '
      + `them may be damaged. Detail: ${error.message}`));
  }
}

async function drawList(turn) {
  state.rows = [];
  state.skipped = [];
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
  const { rows, hidden, skipped } = currentRows();
  state.rows = rows.map(makeRow);
  state.skipped = skipped;
  review.replaceChildren(...[
    count,
    hidden > 0 && el('p', {}, `${plural(hidden, 'more was', 'more were')} imported before and ${hidden === 1 ? 'is' : 'are'} not listed.`),
    ...laterCorrections(),
    !list.length && el('p', { class: 'warning' }, 'The public airport list could not be loaded, so any airport your '
      + 'logbook does not have is marked as unknown and will not be added to it. Choose a file again to retry.'),
    !state.opened.book.aircraft.length && el('p', { class: 'warning' },
      'Your logbook has no aircraft. Add them in Flightlog and save it before importing.'),
    notMine, aircraftForTicked(), imports,
  ].filter(Boolean));
  notMine.open = false;
  showRows();
  showSummary();
}

// What Garmin's file now has otherwise for flights imported before. Only shown: the pilot corrects a flight
// in the app.
function laterCorrections() {
  const { corrected, unsure, missing, unchecked } = laterView(state.entries, state.opened.book);
  const values = corrected.reduce((sum, { changes }) => sum + changes.length, 0);
  const valuesOf = list => el('ul', { class: 'later' }, list.map(({ flight, changes }) => el('li', {},
    el('p', {}, el('strong', {}, flightText(flight))),
    changes.map(c => el('p', {}, `${columnLabel(c.column)}: ${changeText(c, 'at import', 'now')}`)))));
  const listOf = flights => el('ul', { class: 'later' }, flights.map(flight => el('li', {}, flightText(flight))));
  return [
    corrected.length > 0 && el('details', { open: true, 'data-later': 'corrected' },
      el('summary', {}, `Later corrections in Garmin: ${plural(values, 'value')} on ${plural(corrected.length, 'flight')} `
        + 'imported before'),
      el('p', { class: 'note' }, 'Your logbook is not changed. If Garmin is right, correct the flight in Flightlog.'),
      valuesOf(corrected)),
    unsure.length > 0 && el('details', { open: true, 'data-later': 'unsure' },
      el('summary', {}, `${plural(unsure.length, 'flight')} imported before may have another entry in this file`),
      el('p', { class: 'note' }, 'An entry with the same takeoff time differs as shown. It may be the same entry, changed '
        + 'in Garmin, or a different one. It is listed below as a possible duplicate.'),
      valuesOf(unsure)),
    missing.length > 0 && el('details', { 'data-later': 'missing' },
      el('summary', {}, `${plural(missing.length, 'flight')} imported before ${missing.length === 1 ? 'is' : 'are'} not in this file`),
      el('p', { class: 'note' }, 'The file may hold only part of your Garmin logbook, or the takeoff time was changed '
        + 'there. In that case the entry is listed below as if it were new.'),
      listOf(missing)),
    unchecked.length > 0 && el('details', { 'data-later': 'unchecked' },
      el('summary', {}, `${plural(unchecked.length, 'flight')} imported before cannot be checked for later corrections`),
      el('p', { class: 'note' }, 'Garmin’s own values were not kept when they were '
        + 'imported, or more than one entry in this file could be theirs.'),
      listOf(unchecked)),
  ];
}

const count = el('p', {});
const imports = el('ul', { class: 'imports' });
const notMineCount = el('summary', {});
const notMineList = el('ul', { class: 'not-mine' });
const notMine = el('details', {}, notMineCount, notMineList);

// Puts the rows in the list, and the entries that are not the pilot's below their count.
function showRows() {
  const { rows, skipped } = state;
  const unsaved = new Set(changesNow().map(({ entry }) => entry));
  count.textContent = `${plural(rows.length, 'entry', 'entries')} not yet in your logbook.`;
  imports.replaceChildren(...rows.map(row => row.node));
  imports.hidden = !rows.length;
  review.querySelector('.picker').hidden = !rows.length;
  notMine.hidden = !skipped.length;
  notMineCount.textContent = `${plural(skipped.length, 'entry', 'entries')} marked as not yours`;
  notMineList.replaceChildren(...skipped.map(entry => {
    const text = `${dateText(entry.date)}, ${entry.from || '?'}–${entry.to || '?'}, ${hours(entry.total)} h`;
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
  problems.clear();
  const old = new Map(state.rows.map(row => [row.entry, row]));
  const { rows, skipped } = currentRows();
  // A row put back is made anew, so it is never ticked.
  state.rows = rows.map(data => old.get(data.entry) ?? makeRow(data));
  state.skipped = skipped;
  compareAgain();
  showRows();
  showSummary();
  // The button pressed is gone. Never to another "Not mine", which a key held down would press too.
  const next = value ? state.rows[Math.min(at, state.rows.length - 1)] : state.rows.find(row => row.entry === entry);
  (next ? next.node.querySelector('input') : notMineCount).focus({ preventScroll: true });
  // Some browsers scroll along with a row that moves.
  window.scrollTo(scrollX, scrollY);
  marksMoved = performance.now();
}

const aircraftSelect = attrs => el('select', { autocomplete: 'off', ...attrs },
  el('option', { value: '' }, 'Choose…'),
  state.opened.book.aircraft.map(({ id, tail, model }) => el('option', { value: id }, [tail, model].filter(Boolean).join(', '))));

function aircraftForTicked() {
  const select = aircraftSelect({ name: 'all-aircraft' });
  return el('div', { class: 'picker' }, field('Set aircraft for ticked rows', select),
    el('button', {
      type: 'button', class: 'button', 'data-action': 'set-aircraft',
      onclick: () => {
        if (!select.value) return;
        for (const row of tickedRows()) row.setAircraft(select.value);
        showSummary();
      },
    }, 'Set'));
}

const flightText = ({ date, route, total, aircraft }) => `${dateText(date)}, ${route}, ${hours(total)} h, ${aircraft}`;

function matchText({ entry, partner, sameDay, dayOff }) {
  const { from, to } = edited(entry, editsOf(entry));
  return [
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
  const flightNow = () => toFlight(entry, state.opened.book, state.list, editsOf(entry));
  const { flight } = flightNow();
  const match = el('div', {});
  const heading = el('span', {});
  const notMineButton = el('button', {
    type: 'button', class: 'button', 'data-action': 'not-mine', onclick: () => setNotMine(entry, true),
  }, 'Not mine');
  const facts = el('dl', { class: 'facts' });
  const row = { ...data, node: null, changes: [], checks: [] };
  let own = []; // the changes of the flight itself
  const differences = differenceView({ accepting, name: () => heading.textContent, text: change => changeText(change) });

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
    // Garmin's night, up to the total in use, until the pilot types their own.
    if (editsOf(entry).night === undefined) hourBoxes.night.value = now.flight.night ? String(now.flight.night) : '';
    own = now.changes;
    row.showAccepted();
    if (details.open) drawDetails();
  }
  row.showAccepted = () => {
    row.changes = [...row.checks, ...own];
    differences.show(row.changes);
  };
  row.refresh = draw;
  row.showMatch = found => {
    Object.assign(row, { level: found.level, partner: found.partner, sameDay: found.sameDay, dayOff: found.dayOff });
    row.checks = duplicateChecks({ ...row, entry: edited(entry, editsOf(entry)) });
    row.showAccepted();
    match.replaceChildren(...matchText(row));
  };

  row.node = el('li', { 'data-level': data.level },
    el('div', { class: 'import-head' },
      el('label', { class: 'check' }, box, heading), notMineButton),
    entry.tail && el('p', { class: 'note' }, `Garmin’s aircraft: ${entry.tail}`),
    match,
    el('div', { class: 'import-fields' },
      field('Aircraft', aircraft), field('From', codeBox('from')), field('To', codeBox('to')),
      HOURS.map(([key, label]) => (key === 'total' ? field(label, hourBoxes[key])
        : copyField(label, hourBoxes[key], hourBoxes.total)))),
    differences.nodes, details);
  row.showMatch(data);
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
const changesNow = () => (state.opened ? markChanges(state, state.opened.book) : []);
const countsOf = changes => {
  const marked = changes.filter(c => c.notMine).length;
  return [marked, changes.length - marked];
};

function showSummary({ accepting: byAccepting = false } = {}) {
  const ticked = tickedRows();
  const total = ticked.reduce((sum, { entry }) => sum + (editsOf(entry).total ?? entry.total), 0);
  const changes = changesNow();
  const some = ticked.length > 0 || changes.length > 0;
  const waiting = accepting.pending(ticked.flatMap(row => row.changes)).length;
  summary.textContent = [some ? summaryText(ticked.length, total, ...countsOf(changes)) : 'No flight is ticked.',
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
  const changes = changesNow();
  outcome.replaceChildren();
  for (const row of ticked) row.refresh();
  showSummary();
  const { book: withFlights, problems: found, changes: altered } = addEntries(opened.book,
    ticked.map(({ entry }) => ({ entry, edits: editsOf(entry) })), state.list);
  // By the flights as they would be saved, and not by what the page shows.
  const toAccept = [...ticked.flatMap(row => row.checks), ...altered];
  const waiting = accepting.pending(toAccept);
  if (waiting.length && !found.length) ticked.find(row => accepting.pending(row.changes).length)?.node.scrollIntoView();
  if (problems.show('Nothing was saved.', found, waiting.length)) return;

  const book = withMarks(withFlights, changes);
  const added = book.flights.slice(opened.book.flights.length);
  const airports = book.airports.length - opened.book.airports.length;
  const different = ticked.filter(row => row.level === 'different').length;
  const doubtful = ticked.filter(row => row.partner).length - different;
  const accepted = splitChanges(toAccept).differences.length;
  const text = summaryText(added.length, totalOf(added), ...countsOf(changes));
  const agreed = await dialog({
    title: `${text}?`,
    body: [
      doubtful > 0 && el('p', { class: 'warning' }, `${doubtful} of the flights to add ${doubtful === 1 ? 'looks' : 'look'} like `
        + `${doubtful === 1 ? 'a flight' : 'flights'} already in your logbook.`),
      different > 0 && el('p', { class: 'warning' }, `${different} of the flights to add ${different === 1 ? 'has' : 'have'} the date `
        + 'and airports of a flight already in your logbook, with another total time.'),
      accepted > 0 && el('p', {}, `${acceptedText(accepted)}. Garmin’s own values are kept with each flight as well.`),
      airports > 0 && el('p', {}, `${plural(airports, 'airport')} from the public list will be added too.`),
      changes.some(c => c.notMine) && el('p', {}, 'Entries marked as not yours are not listed again unless you '
        + 'restore them. No flight is removed.'),
      el('p', {}, opened.handle ? `This will be written into ${opened.name}. The flights already in it are not changed.`
        : 'A new logbook file with this in it will be downloaded. The file you chose is not changed.'),
    ],
    actions: [['Cancel', null], [text, true, 'button primary']],
  });
  if (agreed !== true) return;
  if (opened.handle) await writeOver(opened, book, added, changes);
  else await downloadCopy(book, added, changes);
}

async function writeOver(opened, book, added, changes) {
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
      + 'and what you marked as not yours or restored are kept; tick the flights again.'));
    showBook();
    build();
    return;
  }

  await saveBook(book, handle);
  written = true;
  for (const { imported } of added) state.edits.delete(imported.garmin);
  for (const { entry, notMine: gone } of changes) if (gone) state.edits.delete(entry.key);
  state.marks.clear();

  // From the file itself, so that what is listed next is what it really holds.
  const saved = await readAgain(handle).catch(() => null);
  const held = new Set(saved?.flights.map(f => f.id));
  const whole = saved !== null && added.every(f => held.has(f.id)) && holdsMarks(saved, changes);
  state.opened = whole ? { ...opened, book: saved } : null;
  // The outcome first: making the list may wait for the airport list.
  if (whole) {
    report('info', `Saved in ${name}: ${savedText(added.length, ...countsOf(changes))}`, el('p', {},
      'To bring this into Flightlog, press Open there and choose this file.'));
  } else {
    report('error', 'The save could not be checked', el('p', {}, `${name} was written, but reading it back did not show `
      + 'everything that was saved. Choose the logbook file again to see what it holds before saving anything more.'));
  }
  showBook();
  build();
}

async function downloadCopy(book, added, changes) {
  await saveBook(book, null);
  written = true;
  // The file that was chosen lacks these changes, so nothing more may be added to it.
  state.opened = null;
  state.edits.clear();
  accepting.clear();
  state.marks.clear();
  report('warning', 'Check the download',
    el('p', {}, `The downloaded file is your updated logbook: ${savedText(added.length, ...countsOf(changes))}. `
      + 'The file you chose has not changed. Your browser may have named the new one something like logbook (1).json.'),
    el('p', {}, 'To bring this into Flightlog, press Open there and choose the downloaded file. Use it from now on, '
      + 'here too.'),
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
  if (working || tickedRows().length || changesNow().length || state.edits.size || exporter.unfinished()) event.preventDefault();
});

setMode(mode);
build();
