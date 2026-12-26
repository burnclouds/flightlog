// Direct conversion on the converter page: one service's file goes in, the other's upload file comes out. No
// logbook is read or written, so nothing says which entries are the pilot's: none starts ticked.

import { convert } from '../js/convert.js';
import { decodeText } from '../js/csv.js';
import { acceptedText, changeText, toAcceptText } from '../js/exchangeview.js';
import { download } from '../js/files.js';
import { readTypes } from '../js/garmin.js';
import { localToday } from '../js/model.js';
import { dialog, el, field, hours, textInput } from '../js/ui/dom.js';
import { change } from '../js/importer.js';
import { dateText } from '../js/view.js';
import { acceptance, alertText, differenceView, filePicker, plural, refusalBox } from './parts.js';

// `from` and `to` are of SERVICES.
export function makeConvert(from, to) {
  const toForeflight = to.id === 'foreflight';
  const unverified = from.text.unverified ?? to.text.unverified;
  const fileOf = service => service.text.file ?? 'log entries';
  // The three files that may be chosen: the one to convert, Garmin's types, and the receiving service's own.
  const given = { entries: null, types: null, theirs: null };
  let aircraft = [];
  let rows = [];
  let planes = []; // the aircraft that have differences, as {tail, changes}
  let problems = []; // of the ticked entries
  let made = null; // {count, keys, parts: [{title, name, csv, types, done}]}
  // What was downloaded from this page: how often each flight, by its key, and the aircraft types by name.
  const sent = new Map();
  const typesGiven = new Set();
  const tails = new Map(); // entry key to the tail number typed for it alone

  const result = el('div', {});
  const review = el('div', {});
  const list = el('ul', { class: 'imports' });
  const planeList = el('ul', { class: 'imports' });
  const planeSection = el('div', { 'data-aircraft-changes': true }, el('h3', {}, 'Aircraft'), planeList);
  const advice = el('div', {});
  const refusal = refusalBox();
  const summary = el('p', { class: 'count', role: 'status' });
  const accepting = acceptance({
    ticked: changesNow,
    changed: () => {
      for (const row of rows) row.show();
      for (const { view, changes } of planeViews.values()) view.show(changes);
      showSummary({ accepting: true });
    },
  });
  const makeButton = el('button', { type: 'button', class: 'button primary', 'data-action': 'convert', onclick: make },
    'Make upload files…');
  const names = el('input', { type: 'checkbox', name: 'convert-names', checked: true, autocomplete: 'off', onchange: () => build() });

  const tailBox = attrs => textInput('tail', { class: 'code', autocapitalize: 'characters', spellcheck: 'false', ...attrs });
  // ForeFlight goes by the tail number, so an entry without one needs the pilot's.
  const allTail = toForeflight && tailBox({ name: 'all-tails', onchange: () => build() });

  // A picker with what was said of the file chosen.
  function chooser({ key, label, name, note, read, said }) {
    const status = el('div', { role: 'status' });
    let reading = 0;
    const onchoose = async file => {
      const turn = ++reading;
      given[key] = null;
      if (key === 'entries') {
        aircraft = [];
        rows = [];
        accepting.clear();
        tails.clear();
        if (allTail) allTail.value = '';
      }
      status.replaceChildren(file ? el('p', {}, `Reading ${file.name}…`) : '');
      build();
      if (!file) return;
      let found = null;
      let problem = null;
      try {
        found = read(decodeText(await file.arrayBuffer()));
      } catch (error) {
        problem = error.message;
      }
      if (turn !== reading) return;
      status.replaceChildren(problem ? alertText(`${file.name}: ${problem}`) : el('p', {}, `${file.name}: ${said(found)}`));
      if (found && key === 'entries') {
        given.entries = found.entries;
        aircraft = found.aircraft;
      } else if (found) given[key] = key === 'theirs' ? found.entries : found;
      build();
    };
    return [el('div', { class: 'file-row' }, filePicker({ label, name, action: `choose-${key}`, onchoose }), status),
      note && el('p', { class: 'note' }, note)].filter(Boolean);
  }
  const entriesSaid = ({ entries }) => `${plural(entries.length, 'entry', 'entries')}.`;

  const node = el('div', { class: 'convert', hidden: true },
    result,
    el('p', { class: 'warning', 'data-unverified': true }, el('strong', {}, `${unverified}. `),
      'The layout of its file is known only from an example made by others. Distances are taken as nautical miles, and times '
      + 'as UTC. Check the flights after you upload them.'),
    el('section', { class: 'exchange' },
      el('h2', {}, 'Choose the files'),
      el('p', {}, `No logbook is read or changed. The files are read on this device only, and nothing is sent to ${from.name}, `
        + `${to.name} or anywhere else.`),
      chooser({
        key: 'entries', label: `Choose ${from.name}’s ${fileOf(from)} to convert (CSV)`, name: `${from.name} file to convert`,
        read: from.read, said: entriesSaid,
      }),
      chooser({
        key: 'types', label: 'Choose Garmin’s aircraft types (CSV)', name: 'Garmin aircraft types file', read: readTypes,
        said: types => `${plural(types.length, 'aircraft type')}.`,
        note: toForeflight ? 'Optional. With it, the aircraft get their details. Without it they are left blank.'
          : 'Optional. With it, only the types that Garmin does not have are put in a file, and details of the others are not sent.',
      }),
      chooser({
        key: 'theirs', label: `Choose ${to.name}’s current ${fileOf(to)} (CSV)`, name: `${to.name} current file`, read: to.read,
        said: entriesSaid,
        note: `Optional. Export it from ${to.name} now, and likely duplicates are shown.`,
      }),
      allTail && field('Tail number for entries that have none', allTail),
      allTail && el('p', { class: 'note' }, 'Optional. It is shown with each such flight, to be accepted, and a flight can be '
        + 'given another below. It goes only in the file made here.'),
      el('label', { class: 'check' }, names, el('span', {}, 'Include names and notes')),
      el('p', { class: 'note' }, to.text.withoutNames)),
    el('section', { class: 'exchange' },
      el('h2', {}, 'Tick the flights to convert'),
      review,
      el('div', { class: 'entry-actions' }, refusal.node, summary, accepting.status, accepting.button, makeButton)));

  const ticked = () => rows.filter(row => row.ticked);
  function changesNow() {
    return [...ticked().flatMap(row => row.changes), ...planes.flatMap(plane => plane.changes)];
  }
  // Looking for duplicates is slow with a long file, so it is done for the whole of it only.
  const convertNow = (entries, theirs = null) => convert(entries, from, to, {
    types: given.types, names: names.checked, aircraft, theirs, tail: allTail ? allTail.value : '', tails, have: [...typesGiven],
  });
  // One downloaded before is not sent again without a word. The count makes each time one more to accept.
  const sentCheck = ({ key, entry }) => ({
    entryKey: key, ...change([key, 'sent', sent.get(key)], 'Already in a downloaded file',
      `${dateText(entry.date)}, ${entry.from || '?'}–${entry.to || '?'}`, 'downloaded from this page',
      `You downloaded a file with this flight here. If you uploaded it, ${to.name} may have it twice.`),
    whose: [from.name, 'it was'], check: true, sent: true,
  });
  function markSent() {
    for (const row of rows.filter(one => sent.has(one.key))) {
      const check = sentCheck(row);
      row.all = [...row.all.filter(c => !c.sent), check];
      row.changes = [...row.changes.filter(c => !c.sent), check];
    }
  }
  const forget = () => {
    made = null;
    result.replaceChildren();
  };

  function makeRow({ key, entry, changes, reason, duplicate }) {
    const heading = `${dateText(entry.date)}, ${entry.from || '?'}–${entry.to || '?'}`;
    const row = { key, entry, all: changes, changes, ticked: false, duplicate };
    const view = differenceView({ accepting, name: () => heading, text: change => changeText(change) });
    row.show = () => view.show(row.changes);
    row.box = el('input', {
      type: 'checkbox', autocomplete: 'off',
      onchange: () => {
        row.ticked = row.box.checked;
        ticksChanged();
      },
    });
    const refused = el('p', { class: 'warning' });
    const refuse = why => {
      row.reason = why;
      row.box.disabled = !!why;
      if (why) row.ticked = row.box.checked = false;
      refused.hidden = !why;
      refused.textContent = `Cannot be converted: ${why}`;
    };
    refuse(reason);
    const own = allTail && !entry.tail && tailBox({
      name: 'row-tail',
      onchange: () => {
        tails.set(key, own.value);
        const [now] = convertNow([entry]).rows;
        // Those of the row as a whole were found among the whole file.
        row.all = [...row.all.filter(c => c.check), ...now.changes.filter(c => !c.check)];
        row.changes = row.all;
        refuse(now.reason);
        ticksChanged();
      },
    });
    if (own) own.value = tails.get(key) ?? '';
    row.node = el('li', { 'data-convert': key },
      el('label', { class: 'check' }, row.box, el('span', {}, heading)),
      // A blank total is not zero.
      el('p', { class: 'note' }, `${entry.row[from.id === 'garmin' ? 'Total Duration' : 'TotalTime'] === undefined ? 'No total time'
        : `${hours(entry.total)} h`}, ${entry.tail || 'no aircraft'}`),
      own && field('Tail number for this entry', own), refused, view.nodes);
    row.show();
    return row;
  }

  const planeViews = new Map();
  function showPlanes() {
    for (const [tail, { node: old }] of planeViews) {
      if (planes.some(plane => plane.tail === tail)) continue;
      old.remove();
      planeViews.delete(tail);
    }
    for (const { tail, changes } of planes) {
      if (!planeViews.has(tail)) {
        const title = tail || 'No tail number';
        const view = differenceView({ accepting, name: () => title, text: change => changeText(change) });
        planeViews.set(tail, { node: el('li', {}, el('p', {}, el('strong', {}, title)), view.nodes), view });
        planeList.append(planeViews.get(tail).node);
      }
      const item = planeViews.get(tail);
      item.changes = changes;
      item.view.show(changes);
    }
    planeSection.hidden = !planes.length;
  }

  function ticksChanged() {
    forget();
    refresh();
  }

  // The aircraft, and what a flight says of its aircraft, go by all the ticked flights together.
  function refresh() {
    refusal.clear();
    const found = ticked().length ? convertNow(ticked().map(row => row.entry)) : null;
    const byKey = new Map(found?.rows.map(row => [row.key, row]));
    for (const row of rows) {
      const now = byKey.get(row.key);
      // Duplicates are those found among the whole file.
      row.changes = now ? [...row.all.filter(c => c.check), ...now.changes.filter(c => !c.check)] : row.all;
      row.show();
    }
    planes = found?.aircraft ?? [];
    problems = found?.problems ?? [];
    showPlanes();
    advice.replaceChildren(...problems.map(text => el('p', { class: 'warning' },
      `${text} Its type is left blank in the file.`)), ...typesGiven.size ? [el('p', { 'data-again': true },
      `Already in an aircraft types file you downloaded from this page, so not put in another: ${[...typesGiven].join(', ')}. `
      + 'If you did not upload that file, do so before the log entries.')] : []);
    showSummary();
  }

  // Makes the list again from the files as they are now. Never throws: a list that cannot be made says so
  // in its place.
  function build() {
    const was = new Set(ticked().map(row => row.key));
    forget();
    refusal.clear();
    rows = [];
    planes = [];
    planeViews.clear();
    planeList.replaceChildren();
    advice.replaceChildren();
    showPlanes();
    try {
      if (!given.entries) {
        review.replaceChildren(el('p', { class: 'note' }, 'The flights are listed here once the file to convert is chosen.'));
        showSummary();
        return;
      }
      rows = convertNow(given.entries, given.theirs).rows.map(makeRow);
      for (const row of rows) {
        row.ticked = row.box.checked = was.has(row.key) && !row.reason;
      }
      markSent();
      for (const row of rows) row.show();
      list.replaceChildren(...rows.map(row => row.node));
      const tickAll = (value, label) => el('button', {
        type: 'button', class: 'button', 'data-action': value ? 'tick-all' : 'untick-all',
        onclick: () => {
          for (const row of rows) if (!row.reason) row.ticked = row.box.checked = value;
          ticksChanged();
        },
      }, label);
      const doubtful = rows.filter(row => row.duplicate).length;
      review.replaceChildren(
        el('p', {}, `${plural(rows.length, 'entry', 'entries')}. None is ticked for you: the page cannot know which are yours.`),
        given.theirs
          ? el('p', {}, doubtful ? `${plural(doubtful, 'entry', 'entries')} may already be in ${to.name}.`
            : `None of these looks like an entry of ${to.name}’s file.`)
          : el('p', { class: 'warning', 'data-no-duplicates': true }, `Duplicates cannot be checked without ${to.name}’s current `
            + `file. Entries that ${to.name} already has may be there twice.`),
        el('p', {}, tickAll(true, 'Tick all'), ' ', tickAll(false, 'Untick all')),
        list, planeSection, advice);
      if (was.size) ticksChanged();
      else showSummary();
    } catch (error) {
      rows = [];
      planes = [];
      review.replaceChildren(alertText(`The file could not be converted. Detail: ${error.message}`));
      showSummary();
    }
  }

  function showSummary({ accepting: byAccepting = false } = {}) {
    const chosen = ticked();
    const waiting = accepting.pending(changesNow()).length;
    summary.textContent = chosen.length
      ? [`Convert ${plural(chosen.length, 'flight')}`, waiting > 0 && toAcceptText(waiting)].filter(Boolean).join('. ')
      : 'No flight is ticked.';
    accepting.status.textContent = '';
    refusal.waitingNow(waiting, byAccepting);
    accepting.button.setAttribute('aria-disabled', String(!waiting));
    makeButton.disabled = !chosen.length;
  }

  let asking = false;

  async function make() {
    if (asking || !ticked().length) return;
    asking = true;
    try {
      const chosen = ticked();
      const checked = names.checked;
      const found = convertNow(chosen.map(row => row.entry));
      // By the files as they are, and not by what the page shows.
      const all = [...chosen.flatMap(row => row.changes), ...found.aircraft.flatMap(plane => plane.changes)];
      const waiting = accepting.pending(all).length;
      if (refusal.show('No file was made.', found.skipped.map(({ reason }) => `${reason} Untick it.`), waiting)) return;
      const accepted = new Set(all.filter(c => !c.format).map(c => c.id)).size;
      const different = chosen.filter(row => row.changes.some(c => c.different)).length;
      const doubtful = chosen.filter(row => row.changes.some(c => c.check && !c.different)).length;
      const agreed = await dialog({
        title: `Make files for ${plural(chosen.length, 'flight')}?`,
        body: [
          el('p', { class: 'warning' }, `${unverified}.`),
          !given.theirs && el('p', { class: 'warning' }, 'Duplicates were not checked.'),
          doubtful > 0 && el('p', { class: 'warning' }, `${plural(doubtful, 'ticked flight')} may already be in ${to.name}, or `
            + `${doubtful === 1 ? 'looks' : 'look'} like another. If so, ${to.name} ${to.text.twice} `
            + `${doubtful === 1 ? 'it' : 'them'} twice.`),
          different > 0 && el('p', { class: 'warning' }, `${plural(different, 'ticked flight')} ${different === 1 ? 'has' : 'have'} the `
            + `date and airports of an entry in ${to.name}, with another total time.`),
          accepted > 0 && el('p', {}, `${acceptedText(accepted)}.`),
          found.notSent.length > 0 && el('p', {}, `Not sent, in some or all of these: ${found.notSent.join(', ')}.`),
          !checked && el('p', {}, 'Names and notes are left out.'),
          el('p', {}, to.text.uploadOnce),
        ],
        actions: [['Cancel', null], ['Make files', true, 'button primary']],
      });
      if (agreed !== true) return;
      const today = localToday();
      made = {
        count: chosen.length,
        keys: chosen.map(row => row.key),
        parts: found.files.map(file => ({ ...file, name: `${to.id}-${file.title.replaceAll(' ', '-')}-${today}.csv` })),
      };
      showMade();
      window.scrollTo(0, 0);
      result.querySelector('button')?.focus({ preventScroll: true });
    } catch (error) {
      refusal.show('No file was made.', [error.message], 0);
    } finally {
      asking = false;
    }
  }

  // A button to each file: a browser may block the second of two downloads from one press.
  function showMade() {
    const several = made.parts.length > 1;
    result.replaceChildren(el('div', { class: 'notice notice-info', role: 'status' },
      el('h2', {}, `${several ? 'Files' : 'File'} made for ${plural(made.count, 'flight')}`),
      el('p', { class: 'warning' }, `${unverified}.`),
      el('div', { class: 'notice-actions' }, made.parts.map(part => {
        const button = el('button', {
          type: 'button', class: 'button primary', 'data-download': part.title,
          onclick: () => {
            download(globalThis, part.name, part.csv, 'text/csv');
            if (!part.done) {
              part.done = true;
              if (part.types) for (const name of part.types) typesGiven.add(name);
              else for (const key of made.keys) sent.set(key, (sent.get(key) ?? 0) + 1);
              // What was made stays on the page, to be downloaded.
              markSent();
              refresh();
            }
            button.textContent = `Download ${part.title} again`;
          },
        }, `Download ${part.title}`);
        return button;
      })),
      el('ol', {},
        el('li', {}, to.text.whereToUpload),
        several && el('li', {}, 'Upload the aircraft types first, then the log entries.'),
        el('li', {}, to.text.uploadOnce))));
  }

  build();
  return {
    node,
    unfinished: () => ticked().length > 0 || accepting.any() || tails.size > 0 || !!allTail?.value
      || !!made?.parts.some(part => !part.done),
    show(active) {
      node.hidden = !active;
    },
  };
}
