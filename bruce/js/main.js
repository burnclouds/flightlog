// Holds the open logbook, the header actions and the messages, and shows one view at a time.

import { openStore } from './store.js';
import { openBook, openBooks, saveBook, shareBook, canSaveOver, isPhoneCopy } from './files.js';
import { emptyBook, localToday } from './model.js';
import { merge } from './merge.js';
import { el, dialog } from './ui/dom.js';
import { watchForUpdate } from './update.js';
import { discardAllDrafts } from './draft.js';
import { describeChanges, newDuplicates, saveStatus, addNotice } from './view.js';
import * as summary from './ui/summary.js';
import * as form8710 from './ui/form8710.js';
import * as entry from './ui/entry.js';
import * as flights from './ui/flights.js';
// Not "history": that is the browser's, used by go().
import * as historyPage from './ui/history.js';
import * as reports from './ui/reports.js';

const TABS = [['summary', 'Summary'], ['flights', 'Flights'], ['8710', '8710'], ['history', 'History'], ['reports', 'Reports'], ['entry', 'New flight']];

const state = {
  store: null, book: null, handle: null, view: 'summary', params: {}, notices: [], busy: false,
  failure: '', today: localToday(), update: null, broken: false,
};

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

function changeReport(changes, { conflictBefore, conflictAfter, conflictNote }) {
  return [
    changes.replaced.length > 0 && el('section', {},
      el('h3', {}, 'Replaced by a newer change'), changeList(changes.replaced, 'Before', 'After')),
    changes.removed.length > 0 && el('section', {},
      el('h3', {}, 'Removed'), el('ul', {}, changes.removed.map(t => el('li', {}, t)))),
    changes.conflicts.length > 0 && el('section', {},
      el('h3', {}, 'Changed differently in two places at the same moment'),
      el('p', {}, conflictNote), changeList(changes.conflicts, conflictBefore, conflictAfter)),
  ];
}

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
  try {
    setBook((await state.store.change(edit)).book);
  } catch (error) {
    notify('error', NOT_KEPT, el('p', {}, error.message));
    return false;
  }
  // An earlier failure has been made good by now.
  state.notices = state.notices.filter(n => n.title !== NOT_KEPT);
  // Outside the try: a failure to draw is not a failure to keep.
  render();
  return true;
}

const snapshot = () => JSON.stringify([
  state.book, state.book && state.store.unsharedCount(state.book), state.store.hasExport(), localToday(),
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
  if (!changes.replaced.length && !changes.removed.length && !changes.conflicts.length) return true;
  return await dialog({
    title: 'Review changes before merging',
    body: changeReport(changes, MERGE_SIDES),
    actions: [['Cancel', null], ['Merge', true, 'button primary']],
  }) === true;
}

// Says where Save will put the logbook.
const target = () => (state.handle ? `Save writes to ${state.handle.name}.` : 'Save downloads logbook.json.');

function open() {
  run('The logbook was not opened', async () => {
    const opened = await openBook();
    if (!opened) return;
    const before = state.book;
    let changes = null;
    let result = null;
    if (before) {
      result = merge(before, opened.book);
      changes = describeChanges(result, before, opened.book);
      if (!await review(changes)) return;
    }
    const saved = await state.store.save(opened.book);
    setBook(saved.book);
    // A phone's copy is something to merge in, not the file to keep up to date.
    const phone = isPhoneCopy(opened.name);
    let failure = null;
    if (!phone) {
      state.handle = opened.handle;
      failure = await record(() => state.store.markExported(opened.book));
    }
    persist();
    const about = [
      phone && el('p', {}, `${opened.name} is a copy shared from a phone, so it is not used as the save target. `
        + 'To bring later phone entries in, use “Add phone changes”.'),
      el('p', {}, before ? counts(result) : `${plural(saved.book.flights.length, 'flight')} loaded.`),
      el('p', { class: 'target' }, target()),
      failure,
    ];
    notify(phone || failure ? 'warning' : 'info',
      before ? `${opened.name} opened and merged` : `${opened.name} opened`,
      [about, changes && changeReport(changes, MERGE_SIDES)]);
  });
}

function addPhoneChanges() {
  run('The files were not merged', async () => {
    const files = await openBooks();
    if (!files.length) return;
    const before = state.book;
    let book = before;
    const total = { added: 0, replaced: [], removed: 0 };
    const changes = { replaced: [], removed: [], conflicts: [] };
    const accepted = [];
    const refused = [];
    for (const file of files) {
      try {
        if (file.error) throw new Error(file.error);
        const result = merge(book, file.book);
        const found = describeChanges(result, book, file.book);
        for (const key of Object.keys(changes)) changes[key].push(...found[key]);
        total.added += result.added;
        total.removed += result.removed;
        total.replaced.push(...result.replaced);
        book = result.book;
        accepted.push(file);
      } catch (error) {
        refused.push(`${file.name}: ${error.message}`);
      }
    }
    if (accepted.length && !await review(changes)) return;
    for (const file of accepted) setBook((await state.store.save(file.book)).book);
    const duplicates = newDuplicates(before, state.book);
    notify(refused.length ? 'warning' : 'info',
      accepted.length ? `${plural(accepted.length, 'file')} merged` : 'Nothing was merged', [
        accepted.length > 0 && el('p', {}, `${counts(total)} Press Save to write them to your logbook file.`),
        refused.length > 0 && el('section', {},
          el('h3', {}, 'Refused files'), el('ul', {}, refused.map(t => el('li', {}, t)))),
        duplicates.length > 0 && el('section', {},
          el('h3', {}, 'Possible duplicates'), el('ul', {}, duplicates.map(t => el('li', {}, t)))),
        changeReport(changes, MERGE_SIDES),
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
    const failure = await record(async () => {
      setBook((await state.store.save(result.book)).book);
      await state.store.markExported(result.book);
    });
    persist();
    notify(failure || changes.conflicts.length ? 'warning' : 'info', `Saved to ${handle.name}`, [
      failure,
      (result.added || result.replaced.length || result.removed) > 0
        && el('p', {}, `The file also held changes: ${counts(result)}`),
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

// Only this device's copy, its record of exports and the unfinished flight. Files are not touched.
async function removeBook() {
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
      el('p', {}, 'This removes the copy kept in this browser and any half-typed flight, for all versions: '
        + 'current, Bruce and FAA share them. Files you have saved or shared are not touched.'),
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
    entry.discardAll();
    flights.resetFilter();
    historyPage.resetFilter();
    reports.resetFilter();
    Object.assign(state, { book: null, handle: null, view: 'summary', params: {}, notices: [] });
  });
}

function startNew() {
  run('A new logbook was not started', async () => {
    await state.store.start(emptyBook());
    // Read back, with its record of exports: another version may have started it.
    setBook(await state.store.load());
    persist();
  });
}

const action = (label, onclick, cls = 'button') => (
  el('button', { type: 'button', class: cls, 'data-action': label, disabled: state.busy, onclick }, label));

function header() {
  const canShare = typeof navigator.share === 'function';
  const status = state.book && saveStatus({
    exported: state.store.hasExport(), unshared: state.store.unsharedCount(state.book), canShare,
  });
  return el('header', { class: 'top' },
    el('div', { class: 'brand-row' },
      el('h1', {}, 'Flightlog Bruce'),
      state.update && el('button', {
        type: 'button', class: 'button update', 'data-action': 'update', onclick: applyUpdate,
      }, 'Update ready'),
      status && el('p', { class: status.pending ? 'unshared pending' : 'unshared' }, status.text),
      state.handle && el('p', { class: 'target' }, `Saves to ${state.handle.name}`)),
    state.book && el('div', { class: canShare ? 'actions can-share' : 'actions' },
      action('Open', open),
      action('Add phone changes', addPhoneChanges),
      action('Save', save, canShare ? 'button' : 'button primary'),
      canShare && action('Share', share, 'button primary')),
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
      action('Start a new one', startNew)),
    el('p', { class: 'note' }, 'A new logbook cannot later be merged with another one. If you have a logbook '
      + 'anywhere else, open that instead.'));
}

const context = () => ({
  book: state.book, today: state.today, commit, go, refresh, notify, refreshView: render, removeBook,
});

function render() {
  state.today = localToday();
  const main = el('main', {});
  if (state.failure) {
    main.append(el('div', { class: 'notice notice-error', role: 'alert' },
      el('h2', {}, 'Your stored logbook could not be read'), el('p', {}, state.failure),
      el('p', {}, 'Nothing has been changed or deleted.')));
  }
  main.append(...state.notices.map(noticeBox));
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
}

start();
