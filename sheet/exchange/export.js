// The export side of the converter page: the ticked flights of the logbook go into files for a service's import
// page. It may keep every copy it is given, so the flights are first compared with its current entries.
// Nothing here writes the logbook file.

import { decodeText } from '../js/csv.js';
import { acceptedText, exportChangeText, exportRows, exportText, notSentText, toAcceptText } from '../js/exchangeview.js';
import { download } from '../js/files.js';
import { localToday } from '../js/model.js';
import { dialog, el, field, hours } from '../js/ui/dom.js';
import { dateText, soloNote } from '../js/view.js';
import { acceptance, alertText, differenceView, filePicker, plural, refusalBox } from './parts.js';

const flightText = ({ date, route, total, aircraft }) => `${dateText(date) || 'No date'}, ${route}, ${hours(total)} h, ${aircraft}`;

// `service` is one of SERVICES.
export function makeExport(service) {
  const { name: theirs } = service;
  // One file holds the flights and their aircraft, where the service has no types file of its own.
  const hasTypes = !!service.writeTypes;
  const theirFile = service.text.file ?? 'log entries';
  const fileTitle = hasTypes ? 'log entries' : 'logbook';
  // The files carry solo as counted, so say so where the date that ends it is missing.
  const soloWarning = () => {
    const text = soloNote(book);
    return text && el('p', { class: 'warning solo-note' }, text);
  };
  const unverified = () => service.text.unverified && el('p', { class: 'warning' }, `${service.text.unverified}.`);
  let book = null;
  let entries = null; // the service's, or null with no usable file
  let known = null; // the names of the service's own types, or null with no usable file
  let readingTypes = false;
  let spent = null; // the entries that the last files were compared with
  let made = null; // the files last made, as {count, added, ticks, names, parts: [{title, name, csv,
  // types, done}]}: `added` are the flights that were in no file before, and `ticks` those of then
  let rows = [];
  let typeChanges = [];
  let leftOut = ''; // on the corrections and prior hours
  let shown = false;
  let stale = true;
  const ticks = new Map(); // flight ID to what the pilot chose; only the boxes they touched
  const sent = new Set(); // the flights in the files made on this page
  const typesGiven = new Set(); // the names in the aircraft types files downloaded from this page

  const result = el('div', {});
  const review = el('div', {});
  const list = el('ul', { class: 'imports' });
  const types = el('div', { 'data-types': true });
  const typesStatus = el('div', { role: 'status' });
  const problems = refusalBox();
  const summary = el('p', { class: 'count', role: 'status' });
  const accepting = acceptance({
    ticked: changesNow,
    changed: () => {
      for (const row of rows) row.show();
      for (const { view, changes } of aircraftViews.values()) view.show(changes);
      showSummary({ accepting: true });
    },
  });
  const makeButton = el('button', { type: 'button', class: 'button primary', 'data-action': 'make', onclick: make },
    'Make upload files…');
  const day = name => el('input', { type: 'date', name, autocomplete: 'off', onchange: build });
  const [first, last] = [day('range-from'), day('range-to')];
  const names = el('input', {
    type: 'checkbox', name: 'names', checked: true, autocomplete: 'off',
    onchange: () => {
      namesChanged();
      for (const row of rows) row.refresh();
      problems.clear();
      showSummary();
    },
  });

  const node = el('div', { class: 'export' },
    result,
    service.text.unverified && el('p', { class: 'warning', 'data-unverified': true },
      el('strong', {}, `${service.text.unverified}. `), service.text.assumedExport),
    el('section', { class: 'exchange' },
      el('h2', {}, 'Before you export'),
      el('p', { class: 'warning' }, el('strong', {}, `${service.text.duplicates} `),
        `Whatever you upload twice ${hasTypes ? 'is' : 'may be'} there twice. Export your ${theirFile} from ${theirs} again each time before you make an upload file, and choose that new file `
        + 'above. Flights that are already in it are not ticked.'),
      hasTypes && el('div', { class: 'file-row' },
        filePicker({
          label: `Choose ${theirs}’s aircraft types (CSV)`, name: `${theirs} aircraft types file`, action: 'choose-types',
          onchoose: chooseTypes,
        }),
        typesStatus),
      hasTypes && el('p', { class: 'note' }, `Optional. With it, only the types that ${theirs} does not have are put in a file.`),
      el('div', { class: 'range' }, field('First date', first), field('Last date', last)),
      el('p', { class: 'note' }, 'Both days are included. Blank means no limit.'),
      el('label', { class: 'check' }, names, el('span', {}, 'Include names and notes')),
      el('p', { class: 'note' }, service.text.withoutNames)),
    el('section', { class: 'exchange' },
      el('h2', {}, 'Tick the flights to send'),
      review,
      el('div', { class: 'entry-actions' }, problems.node, summary, accepting.status, accepting.button, makeButton)));

  // Files

  let reading = 0;

  async function chooseTypes(file) {
    const turn = ++reading;
    known = null;
    readingTypes = !!file;
    typesStatus.replaceChildren(file ? el('p', {}, `Reading ${file.name}…`) : '');
    if (file) {
      let names = null;
      let problem = null;
      try {
        names = service.typeNames(decodeText(await file.arrayBuffer()));
      } catch (error) {
        problem = error.message;
      }
      if (turn !== reading) return;
      known = names;
      readingTypes = false;
      typesStatus.replaceChildren(problem ? alertText(`${file.name}: ${problem} It is not used, so the type of every `
        + 'ticked flight goes in the file.')
        : el('p', {}, `${file.name}: ${plural(names.length, 'aircraft type')}.`));
    }
    // The list does not depend on it, so the ticks stay.
    problems.clear();
    showSummary();
  }

  // The list

  const idsNow = () => rows.filter(row => row.ticked).map(row => row.id);
  function changesNow() {
    return [...rows.filter(row => row.ticked).flatMap(row => row.changes), ...typeChanges];
  }

  // Makes the list again from the files as they are now. Never throws: a list that cannot be made says so
  // in its place.
  function build() {
    stale = !shown;
    if (!shown) return;
    rows = [];
    aircraftViews.clear();
    typeAircraft.replaceChildren();
    problems.clear();
    try {
      drawList();
    } catch (error) {
      rows = [];
      review.replaceChildren(alertText('The files could not be compared, so nothing can be sent. A value in one of '
        + `them may be damaged. Detail: ${error.message}`));
    }
    showSummary();
  }

  function drawList() {
    const say = text => review.replaceChildren(el('p', { class: 'note' }, text));
    if (entries && entries === spent) {
      review.replaceChildren(el('p', { class: 'warning' }, 'Upload files were made from this file. Before you make more, '
        + `upload them, export your ${theirFile} from ${theirs} again and choose the new file above.`));
      return;
    }
    if (!book || !entries) return void say('The flights are listed here once both files are chosen.');
    // A date typed in part reads as blank, which would mean no limit.
    if (first.validity.badInput || last.validity.badInput) {
      return void review.replaceChildren(alertText('A date is not complete.'));
    }
    if (first.value && last.value && first.value > last.value) {
      return void review.replaceChildren(alertText('The first date is after the last.'));
    }
    const found = exportRows(book, entries, { from: first.value, to: last.value, sent, service });
    leftOut = notSentText(found, theirs, service.text);
    const imported = found.rows.filter(row => row.level === 'imported' && !row.linked);
    const refused = found.rows.filter(row => !imported.includes(row) && row.reason);
    rows = found.rows.filter(row => !imported.includes(row) && !row.reason).map(makeRow);
    const listed = (key, title, items, open, lines) => items.length > 0 && el('details', { open, 'data-list': key },
      el('summary', {}, title), el('ul', { class: 'later' }, items.map(item => el('li', {}, lines(item)))));
    list.replaceChildren(...rows.map(row => row.node));
    list.hidden = !rows.length;
    review.replaceChildren(...[
      el('p', {}, `${plural(rows.length, 'flight')} to choose from. Those that ${theirs} does not seem to have are ticked.`),
      !entries.length && el('p', { class: 'warning' }, `${theirs}’s file has no entries, so there is nothing to find `
        + `duplicates with. Go on only if your ${theirs} logbook is empty.`),
      found.absent > 0 && el('p', { class: 'warning' }, `${plural(found.absent, 'flight')} that came from ${theirs} `
        + `${found.absent === 1 ? 'is' : 'are'} not in ${theirs}’s file. It may be old or hold only part of your ${theirs} `
        + `logbook, and then flights that are in ${theirs} can be ticked here. Export it from ${theirs} again if you are not sure.`),
      found.outside > 0 && el('p', {}, `${plural(found.outside, 'flight is', 'flights are')} outside the dates and not listed.`),
      listed('imported', `${plural(imported.length, 'flight')} from ${theirs} ${imported.length === 1 ? 'is' : 'are'} still there and `
        + 'cannot be sent again', imported, false, flightText),
      listed('refused', `${plural(refused.length, 'flight')} cannot be sent`, refused, true,
        row => [el('p', {}, el('strong', {}, flightText(row))), el('p', {}, row.reason)]),
      el('p', { 'data-not-sent': true }, leftOut),
      list, types,
    ].filter(Boolean));
  }

  const wordsOf = change => exportChangeText(change, theirs);

  const matchText = ({ partners, sameDay }) => sameDay.length > 0 && el('p', { class: 'note' },
    `${partners.length ? 'Also in' : 'In'} ${theirs} around that day: ${sameDay.map(flightText).join('; ')}`);

  function makeRow(data) {
    const heading = `${dateText(data.date)}, ${data.route}`;
    const row = { ...data, ticked: ticks.get(data.id) ?? data.ticked, changes: [] };
    const view = differenceView({ accepting, name: () => heading, text: wordsOf });
    const box = el('input', {
      type: 'checkbox', autocomplete: 'off', checked: row.ticked,
      onchange: () => {
        row.ticked = box.checked;
        ticks.set(row.id, box.checked);
        problems.clear();
        showSummary();
      },
    });
    row.show = () => view.show(row.changes);
    row.refresh = () => {
      row.changes = [...row.checks, ...service.writeEntries(book, [row.id], { names: names.checked }).changes];
      row.show();
    };
    row.node = el('li', { 'data-level': row.level, 'data-flight': row.id },
      el('label', { class: 'check' }, box, el('span', {}, heading)),
      el('p', { class: 'note' }, `${hours(row.total)} h, ${row.aircraft}`),
      matchText(row), view.nodes);
    row.refresh();
    return row;
  }

  const aircraftViews = new Map(); // aircraft ID to {node, view, changes}
  const typeAircraft = el('ul', { class: 'imports' });
  const typeAdvice = el('div', {});
  types.append(el('h3', {}, hasTypes ? 'Aircraft types' : 'Aircraft'), typeAdvice, typeAircraft);

  // The types file for these flights, without the types in one made here before, which are in `again`.
  function typesOf(ids) {
    if (!hasTypes) {
      const notSent = service.writeEntries(book, ids, { names: names.checked }).aircraftChanges;
      return { csv: null, names: [], problems: [], notSent, again: [] };
    }
    const { names: wanted } = service.writeTypes(book, ids, known ?? []);
    const again = wanted.filter(name => typesGiven.has(name));
    return { ...service.writeTypes(book, ids, [...known ?? [], ...again]), again };
  }

  const againText = again => `Already in an aircraft types file you downloaded from this page, so not put in another: ${
    again.join(', ')}. If you did not upload that file, do so before the log entries.`;

  // What the types file for the ticked flights would leave out or fill in, which depends on all of them.
  function showTypes() {
    const ids = idsNow();
    const { names: going, problems: wrong, notSent, again } = typesOf(ids);
    types.hidden = !ids.length || (!hasTypes && !notSent.length);
    typeChanges = notSent;
    typeAdvice.replaceChildren(...!hasTypes ? [] : [
      going.length > 0 && el('p', { 'data-going': true }, 'In the aircraft types file: ', el('strong', {}, going.join(', ')), '.'),
      going.length > 0 && !known && el('p', {}, `You did not choose ${theirs}’s aircraft types, so ${theirs} may have some of these `
        + 'already: choose its types file above, or take those out before you upload.'),
      again.length > 0 && el('p', { 'data-again': true }, againText(again)),
      !going.length && !again.length && el('p', {}, known && !wrong.length
        ? `${theirs} has the types of all ticked flights, so there is no aircraft types file to upload.`
        : 'There is no aircraft types file to upload.'),
      ...wrong.map(text => el('p', { class: 'warning' }, text)),
    ].filter(Boolean));
    const byAircraft = new Map();
    for (const c of notSent) byAircraft.set(c.aircraftId, [...byAircraft.get(c.aircraftId) ?? [], c]);
    for (const [id, { node: old }] of aircraftViews) {
      if (byAircraft.has(id)) continue;
      old.remove();
      aircraftViews.delete(id);
    }
    for (const [id, changes] of byAircraft) {
      if (!aircraftViews.has(id)) {
        const { tail, model } = book.aircraft.find(a => a.id === id);
        const title = [tail, model].filter(Boolean).join(', ');
        const view = differenceView({ accepting, name: () => title, text: wordsOf });
        aircraftViews.set(id, { node: el('li', {}, el('p', {}, el('strong', {}, title)), view.nodes), view });
        typeAircraft.append(aircraftViews.get(id).node);
      }
      const item = aircraftViews.get(id);
      item.changes = changes;
      item.view.show(changes);
    }
    typeAircraft.hidden = !byAircraft.size;
  }

  function showSummary({ accepting: byAccepting = false } = {}) {
    if (!byAccepting) showTypes();
    const ticked = rows.filter(row => row.ticked);
    const waiting = accepting.pending(changesNow()).length;
    summary.textContent = ticked.length
      ? [exportText(ticked.length, ticked.reduce((sum, { total }) => sum + total, 0)), waiting > 0 && toAcceptText(waiting)]
        .filter(Boolean).join('. ')
      : 'No flight is ticked.';
    accepting.status.textContent = '';
    problems.waitingNow(waiting, byAccepting);
    accepting.button.setAttribute('aria-disabled', String(!waiting));
    makeButton.disabled = !ticked.length;
  }

  // Making the files

  let asking = false;

  async function make() {
    if (asking) return;
    asking = true;
    try {
      await makeFiles();
    } catch (error) {
      problems.show('No file was made.', [error.message], 0);
    } finally {
      asking = false;
    }
  }

  async function makeFiles() {
    const ids = idsNow();
    // Files that arrive while the question is open must not change what was agreed to.
    const compared = entries;
    const flights = service.writeEntries(book, ids, { names: names.checked });
    const typesFile = typesOf(ids);
    // By the files as they are, and not by what the page shows.
    const all = [...rows.filter(row => row.ticked).flatMap(row => row.checks), ...flights.changes, ...typesFile.notSent];
    const waiting = accepting.pending(all).length;
    const wrong = [
      readingTypes && 'The aircraft types file is still being read.',
      ...typesFile.problems.map(text => `${text} Give it one in Flightlog, or untick its flights.`),
      ...flights.skipped.map(({ id, reason }) => {
        const row = rows.find(r => r.id === id);
        return `${flightText(row)}: ${reason} Untick it.`;
      }),
    ].filter(Boolean);
    if (waiting && !wrong.length) {
      const row = rows.find(r => r.ticked && accepting.pending(r.changes).length);
      (row?.node ?? types).scrollIntoView();
    }
    if (problems.show('No file was made.', wrong, waiting)) return;

    const ticked = rows.filter(row => row.ticked);
    const total = ticked.reduce((sum, row) => sum + row.total, 0);
    const different = ticked.filter(row => row.level === 'different').length;
    const doubtful = ticked.filter(row => row.level !== 'none').length - different;
    const accepted = all.filter(c => !c.format).length;
    const text = exportText(ticked.length, total);
    const agreed = await dialog({
      title: `${text}?`,
      body: [
        unverified(),
        soloWarning(),
        doubtful > 0 && el('p', { class: 'warning' }, `${plural(doubtful, 'ticked flight')} may already be in ${theirs}, or `
          + `${doubtful === 1 ? 'looks' : 'look'} like another. If so, ${theirs} ${service.text.twice} `
          + `${doubtful === 1 ? 'it' : 'them'} twice.`),
        different > 0 && el('p', { class: 'warning' }, `${plural(different, 'ticked flight')} ${different === 1 ? 'has' : 'have'} the date `
          + `and airports of an entry in ${theirs}, with another total time.`),
        accepted > 0 && el('p', {}, `${acceptedText(accepted)}.`),
        !names.checked && el('p', {}, 'Names and notes are left out.'),
        el('p', {}, leftOut),
        el('p', {}, !hasTypes ? 'There is one file, with these flights and their aircraft.'
          : typesFile.csv === null ? 'There is one file, with the log entries.'
          : `There are two files: aircraft types (${typesFile.names.join(', ')}), to be uploaded first, and log entries.`),
        typesFile.again.length > 0 && el('p', {}, againText(typesFile.again)),
        el('p', {}, 'Your logbook file is not changed.'),
      ],
      actions: [['Cancel', null], ['Make files', true, 'button primary']],
    });
    if (agreed !== true) return;

    const today = localToday();
    made = {
      count: ticked.length, added: ids.filter(id => !sent.has(id)), ticks: new Map(ticks), names: names.checked,
      parts: [
        typesFile.csv !== null && { title: 'aircraft types', name: `${service.id}-aircraft-types-${today}.csv`, csv: typesFile.csv, types: typesFile.names },
        { title: fileTitle, name: `${service.id}-${fileTitle.replace(' ', '-')}-${today}.csv`, csv: flights.csv },
      ].filter(Boolean),
    };
    for (const id of ids) sent.add(id);
    spent = compared;
    ticks.clear();
    accepting.clear();
    showMade();
    build();
    window.scrollTo(0, 0);
    result.querySelector('button').focus({ preventScroll: true });
  }

  // A button to each file: a browser may block the second of two downloads from one press.
  function showMade() {
    const several = made.parts.length > 1;
    result.replaceChildren(el('div', { class: 'notice notice-info', role: 'status' },
      el('h2', {}, `${several ? 'Files' : 'File'} made for ${plural(made.count, 'flight')}, `
        + `${made.names ? 'with' : 'without'} names and notes`),
      unverified(),
      soloWarning(),
      made.names !== names.checked && el('p', { class: 'warning', 'data-outdated': true }, 'You have changed “Include names and '
        + `notes” since. ${several ? 'These files were' : 'This file was'} made ${made.names ? 'with' : 'without'} them.`),
      el('div', { class: 'notice-actions' }, made.parts.map(part => {
        const button = el('button', {
          type: 'button', class: 'button primary', 'data-download': part.title,
          onclick: () => {
            download(globalThis, part.name, part.csv, 'text/csv');
            part.done = true;
            if (part.types) {
              for (const name of part.types) typesGiven.add(name);
              showSummary();
            }
            button.textContent = `Download ${part.title} again`;
          },
        }, `Download ${part.title}${part.done ? ' again' : ''}`);
        return button;
      })),
      el('ol', {},
        el('li', {}, `Download the ${several ? 'files' : 'file'}.`),
        el('li', {}, service.text.whereToUpload),
        several && el('li', {}, 'Upload the aircraft types first, then the log entries.'),
        el('li', {}, service.text.uploadOnce),
        el('li', {}, `Before you make another upload file, export your ${theirFile} from ${theirs} again and choose that file here.`))));
  }

  // Files not downloaded yet are taken back, as if never made. One that was may be in use, so it is only marked.
  function namesChanged() {
    if (!made) return;
    if (made.parts.some(part => part.done)) {
      showMade();
      return;
    }
    for (const id of made.added) sent.delete(id);
    // Unless other files were chosen since, the list is that of then, and so is what the pilot unticked.
    if (entries === spent) for (const [id, ticked] of made.ticks) ticks.set(id, ticked);
    made = null;
    spent = null;
    build();
    result.replaceChildren(el('p', { class: 'warning', role: 'status' }, 'The files you made were not downloaded and have been '
      + 'cleared, because you changed “Include names and notes”. Make them again.'));
  }

  const unsaved = () => !!made && made.parts.some(part => !part.done);

  return {
    node,
    // Whether leaving the page would lose something.
    unfinished: () => unsaved() || accepting.any(),
    show(active) {
      shown = active;
      node.hidden = !active;
      if (active && stale) build();
    },
    // The files that both sides of the page use.
    setFiles(nextBook, nextEntries) {
      if (nextBook === book && nextEntries === entries) return;
      if (nextEntries && nextEntries !== spent && nextEntries !== entries && made && !unsaved()) {
        made = null;
      }
      if (!made) result.replaceChildren();
      book = nextBook;
      entries = nextEntries;
      ticks.clear();
      accepting.clear();
      build();
    },
  };
}
