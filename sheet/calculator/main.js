// The calculator page: a button to each tool, and its form in a pop-up, kept up to date as it is typed in.

import { TOOLS } from './tools/index.js';
import { createState, KEY } from './state.js';
import { MARK, hashFor, toolFor, groups, onClosed, used } from './menu.js';
import { fits, nudge } from './layout.js';
import { setAirports } from './tools/navigate.js';
import { createAircraft, planeFrom, fillFrom, loadedWords } from './aircraft.js';
import { start, stop, advance, elapsed, remaining, clockText, readClock } from './math/timer.js';
import { listLoader } from '../js/airports.js';
import { el } from '../js/ui/dom.js';
import { watchForUpdate } from '../js/update.js';

const state = createState(TOOLS, () => window.localStorage);
const popup = document.getElementById('tool');
const body = document.getElementById('tool-body');
const title = document.getElementById('tool-title');
const switcher = document.getElementById('tool-switch');
const aircraft = createAircraft(() => window.localStorage);

function control(tool, field) {
  const node = field.options
    ? el('select', { autocomplete: 'off' }, field.options.map(([value, label]) => el('option', { value }, label)))
    : el('input', { type: 'text', autocomplete: 'off', inputmode: field.keyboard === 'text' ? null : 'decimal' });
  node.id = `${tool.id}-${field.name}`;
  node.addEventListener('input', () => {
    state.set(tool.id, field.name, node.value);
    update();
  });
  return node;
}

// The line under a box saying that a newer value is to be had, with a button to take it.
function hint(tool, field, input) {
  const words = el('span', { id: `${input.id}-newer` });
  const button = el('button', {
    type: 'button', class: 'button', 'data-use': input.id,
    onclick: event => {
      state.use(tool.id, field.name);
      update();
      // The button has gone. A keyboard goes on to the box; a tap must not bring up the phone's keyboard.
      if (event.detail === 0) input.focus();
      else title.focus({ preventScroll: true });
    },
  }, 'Use');
  return { words, button, node: el('p', { class: 'calc-newer', hidden: true }, words, button) };
}

// A set of numbered rows: a fieldset for every row the tool can have, of which the listed ones are shown.
function rowSet(tool, boxes) {
  const { word, max } = tool.rows;
  const sets = Array.from({ length: max }, (_, i) => i + 1).map(slot => {
    const legend = el('legend', {});
    const facts = el('dl', { class: 'facts' });
    const remove = el('button', {
      type: 'button', class: 'button', 'data-remove': `${tool.id}-${slot}`,
      onclick: () => {
        state.removeRow(tool.id, slot);
        update();
        title.focus({ preventScroll: true });
      },
    });
    const own = boxes.filter(box => box.field.row === slot);
    const node = el('fieldset', { class: 'calc-row', hidden: true }, legend,
      el('div', { class: 'fields' }, own.map(box => box.node)), facts, remove);
    return { slot, node, legend, facts, remove, first: own[0].input };
  });
  const list = el('div', {}, sets.map(set => set.node));
  const add = el('button', {
    type: 'button', class: 'button', 'data-action': `add-${tool.id}`,
    onclick: event => {
      const slot = state.addRow(tool.id);
      update();
      if (slot !== null && event.detail === 0) sets[slot - 1].first.focus();
    },
  }, `Add ${word.toLowerCase()}`);
  const full = el('p', { class: 'note', hidden: true }, `That is the most this page takes: ${max} ${word.toLowerCase()}s.`);
  return { word, sets, list, add, full, order: '', node: el('div', {}, list, add, full) };
}

function paintRows(rows, listed, lines) {
  const order = listed.join(',');
  // Moved only when the order changes: moving a box takes the focus from it.
  if (order !== rows.order) {
    rows.order = order;
    for (const set of rows.sets) set.node.hidden = !listed.includes(set.slot);
    const wanted = listed.map(slot => rows.sets[slot - 1].node);
    wanted.forEach((node, i) => {
      const shown = [...rows.list.children].filter(child => !child.hidden);
      if (shown[i] !== node) rows.list.insertBefore(node, shown[i] ?? null);
    });
  }
  listed.forEach((slot, i) => {
    const { legend, facts, remove } = rows.sets[slot - 1];
    const name = `${rows.word} ${i + 1}`;
    if (legend.textContent !== name) {
      legend.textContent = name;
      remove.textContent = `Remove ${name.toLowerCase()}`;
    }
    remove.disabled = listed.length < 2;
    const found = lines[slot] ?? [];
    fill(facts, JSON.stringify(found), () => found.map(([label, value]) => (
      el('div', {}, el('dt', {}, label), el('dd', {}, value)))));
  });
  rows.add.disabled = listed.length >= rows.sets.length;
  rows.full.hidden = !rows.add.disabled;
}

// Saving and loading whole aircraft for weight and balance.
function hangar(tool) {
  const name = el('input', { type: 'text', autocomplete: 'off', id: `${tool.id}-aircraft-name` });
  const chosen = el('select', { autocomplete: 'off', id: `${tool.id}-aircraft` });
  const said = el('p', { class: 'note', role: 'status' });
  const load = el('button', { type: 'button', class: 'button', 'data-action': 'load-aircraft' }, 'Load');
  const remove = el('button', { type: 'button', class: 'button', 'data-action': 'delete-aircraft' }, 'Delete');
  const save = el('button', { type: 'button', class: 'button', 'data-action': 'save-aircraft' }, 'Save');
  function list(pick = chosen.value) {
    const names = aircraft.names();
    chosen.replaceChildren(...(names.length ? names : ['']).map(n => el('option', { value: n }, n || 'None saved')));
    chosen.value = names.includes(pick) ? pick : names[0] ?? '';
    load.disabled = !names.length;
    remove.disabled = !names.length;
  }
  save.addEventListener('click', () => {
    const called = name.value.trim();
    const view = state.view()[tool.id];
    const { plane, problem, note } = planeFrom(view.fields, view.rows);
    if (!called) said.textContent = 'Enter a name for the aircraft.';
    else if (problem) said.textContent = problem;
    else if (aircraft.get(called) && !window.confirm(`Replace the saved aircraft ${called}?`)) return;
    else if (!aircraft.save(called, plane)) said.textContent = 'This browser would not save it.';
    else {
      said.textContent = `Saved ${called}.${note ? ` ${note}` : ''}`;
      list(called);
    }
  });
  load.addEventListener('click', () => {
    const plane = aircraft.get(chosen.value);
    if (!plane) {
      said.textContent = 'That aircraft is no longer saved.';
      list();
      return;
    }
    if (state.filled(tool.id) && !window.confirm(`Put ${chosen.value} in place of what is in ${tool.title.toLowerCase()}?`)) return;
    const { values, rows } = fillFrom(plane);
    state.fill(tool.id, values, rows);
    name.value = chosen.value;
    said.textContent = loadedWords(chosen.value, plane);
    update();
  });
  remove.addEventListener('click', () => {
    const called = chosen.value;
    if (!window.confirm(`Delete the saved aircraft ${called}?`)) return;
    said.textContent = aircraft.remove(called) ? `Deleted ${called}.` : 'This browser would not delete it.';
    list();
  });
  list();
  const node = el('fieldset', { class: 'calc-row calc-hangar' }, el('legend', {}, 'Saved aircraft'),
    el('p', { class: 'note' }, 'Kept on this device: item 1 as the empty aircraft, the name and arm of each other '
      + 'item, the reduction factor and your limits. Clear and Clear all leave them.'),
    el('label', { class: 'field' }, el('span', {}, 'Saved'), chosen),
    el('div', { class: 'calc-clock-buttons' }, load, remove),
    el('label', { class: 'field' }, el('span', {}, 'Save these as (name)'), name),
    el('div', { class: 'calc-clock-buttons' }, save),
    said);
  return { node, list: () => { said.textContent = ''; list(); } };
}

const forms = TOOLS.map(tool => {
  const boxes = tool.fields.map(field => {
    const input = control(tool, field);
    const label = el('span', {}, field.label);
    const row = el('label', { class: 'field' }, label, input);
    const aside = field.after ? el('p', { class: 'calc-for', id: `${input.id}-for`, hidden: true }) : null;
    const newer = field.share ? hint(tool, field, input) : null;
    // Beside the label and not in it, so that the line is no part of the box's name.
    return { field, input, label, row, newer, aside, node: el('div', { class: 'calc-box' }, row, aside, newer?.node) };
  });
  const problems = el('div', {});
  const lines = el('dl', { class: 'facts' });
  const timer = tool.timer ? face(tool) : null;
  const rows = tool.rows ? rowSet(tool, boxes) : null;
  const saved = tool.id === 'balance' ? hangar(tool) : null;
  // Above the boxes, so that a phone shows them while typing. A running clock is kept out of what is read
  // aloud as it changes.
  const results = el('div', { class: 'calc-results', 'aria-live': timer ? null : 'polite' },
    timer ? [timer.node, el('div', { 'aria-live': 'polite' }, timer.said, problems, lines)] : [problems, lines]);
  const grid = wanted => el('div', { class: 'fields' }, boxes.filter(wanted).map(box => box.node));
  const section = el('section', { id: tool.id, hidden: true, 'aria-label': tool.title },
    results,
    grid(box => !box.field.row && !box.field.foot),
    rows?.node,
    boxes.some(box => box.field.foot) && grid(box => box.field.foot),
    tool.note && el('p', { class: 'note' }, tool.note),
    saved?.node,
    // At the foot, well away from Close.
    el('button', {
      type: 'button', class: 'button calc-clear', 'data-action': `clear-${tool.id}`,
      onclick: () => {
        state.clear(tool.id);
        saved?.list();
        update();
      },
    }, `Clear ${tool.title.toLowerCase()}`));
  body.append(section);
  return { tool, section, results, boxes, problems, lines, timer, rows, saved };
});

// What the page has seen of each running clock, counted by the page itself as well as by the device clock.
const seen = {};
const SAVE_EVERY = 15000;

// A tool's clock, brought up to now. `save` stores what has been seen at once, for a page about to go.
function running(id, save = false) {
  const clock = readClock(state.held(id));
  if (!clock || clock.since === null) return clock;
  const now = Date.now();
  const count = performance.now();
  const last = seen[id]?.since === clock.since ? seen[id] : null;
  const known = Math.max(clock.seen ?? clock.since, last?.seen ?? 0);
  const next = advance({ ...clock, seen: known }, now, last ? count - last.count : 0);
  seen[id] = { since: clock.since, seen: next.seen, count };
  if (save || next.seen - (clock.seen ?? clock.since) >= SAVE_EVERY) {
    // What another tab has done to it is taken up first, so that a stop there is not undone.
    state.reload();
    if (readClock(state.held(id))?.since === clock.since) state.hold(id, JSON.stringify(next));
  }
  return next;
}

// A stopwatch's or countdown's figure and buttons.
function face(tool) {
  const figure = el('p', { class: 'calc-clock', role: 'timer', 'aria-label': tool.title });
  const note = el('p', { class: 'calc-over', hidden: true }, 'Past zero');
  const old = el('p', { class: 'note', hidden: true });
  const go = el('button', { type: 'button', class: 'button primary', 'data-action': `go-${tool.id}` }, 'Start');
  const reset = el('button', { type: 'button', class: 'button', 'data-action': `reset-${tool.id}` }, 'Reset');
  // Read out: not every second, only when the countdown gets to nothing.
  const said = el('p', { class: 'calc-said' });
  go.addEventListener('click', () => {
    const clock = running(tool.id);
    const span = tool.timer === 'down' ? state.view()[tool.id].span : null;
    if (!clock && span === undefined) return;
    const next = clock && clock.since !== null ? stop(clock, Date.now()) : start(clock, Date.now(), span);
    state.hold(tool.id, JSON.stringify(next));
    update();
  });
  reset.addEventListener('click', () => {
    state.hold(tool.id, null);
    update();
    title.focus({ preventScroll: true });
  });
  return {
    node: el('div', {}, figure, note, el('div', { class: 'calc-clock-buttons' }, go, reset), old),
    figure, note, old, go, reset, said,
  };
}

// The clocks as they stand, from the time now.
function paint(view) {
  const now = Date.now();
  for (const { tool, timer } of forms) {
    if (!timer) continue;
    const clock = running(tool.id);
    const going = Boolean(clock) && clock.since !== null;
    const down = tool.timer === 'down';
    const span = down ? clock?.span ?? view?.[tool.id].span : null;
    const seconds = !down ? Math.floor((clock ? elapsed(clock, now) : 0) / 1000)
      : clock ? remaining(clock, now) : Math.ceil((span ?? 0) / 1000);
    const over = Boolean(clock) && down && seconds <= 0;
    const text = clockText(seconds);
    if (timer.figure.textContent !== text) timer.figure.textContent = text;
    timer.figure.classList.toggle('calc-clock-over', over);
    timer.note.hidden = !(over && seconds < 0);
    // A time changed in the box does not change the countdown already started.
    const other = down && Boolean(clock) && Boolean(view) && view[tool.id].span !== clock.span;
    timer.old.hidden = !other;
    const from = other ? `Counting down from ${clockText(clock.span / 1000)}. Reset to use a new time.` : '';
    if (timer.old.textContent !== from) timer.old.textContent = from;
    const said = over ? 'The countdown has reached zero.' : '';
    if (timer.said.textContent !== said) timer.said.textContent = said;
    const label = going ? 'Stop' : clock ? 'Go on' : 'Start';
    if (timer.go.textContent !== label) timer.go.textContent = label;
    // With nothing to count down from there is nothing to start.
    if (view) timer.go.disabled = down && !clock && view[tool.id].span === undefined;
    timer.reset.disabled = !clock || going;
  }
}

// A button for each tool on the front, under its heading. In the pop-up, one to each of the tools used last,
// and All tools, which lists every tool there in place of the form.
const openers = {};
const switches = {};
const listed = {};
document.getElementById('menu').append(...groups(TOOLS).map(([name, tools]) => el('section', {},
  el('h2', {}, name),
  el('div', { class: 'calc-buttons' }, tools.map(tool => {
    openers[tool.id] = el('button', {
      type: 'button', class: 'button', 'data-open': tool.id,
      onclick: () => {
        history.pushState({ [MARK]: true }, '', hashFor(tool.id));
        render();
      },
    }, tool.title);
    return openers[tool.id];
  })))));
// In place of the entry for the tool before, so that one Back closes.
function goTo(tool) {
  history.replaceState(history.state, '', hashFor(tool.id));
  render();
}

const list = el('div', { id: 'tool-list', class: 'calc-menu', hidden: true }, groups(TOOLS).map(([name, tools]) => (
  el('section', {},
    el('h3', {}, name),
    el('div', { class: 'calc-list' }, tools.map(tool => {
      listed[tool.id] = el('button', { type: 'button', class: 'button', 'data-switch': tool.id, onclick: () => goTo(tool) },
        tool.title);
      return listed[tool.id];
    }))))));
body.append(list);

const allTools = el('button', {
  type: 'button', class: 'button', id: 'all-tools', 'aria-expanded': 'false', 'aria-controls': 'tool-list',
  onclick: () => {
    showList(list.hidden);
    title.focus({ preventScroll: true });
  },
}, 'All tools');
for (const tool of TOOLS) {
  switches[tool.id] = el('button', {
    type: 'button', class: 'button', 'data-recent': tool.id, 'aria-label': tool.title, onclick: () => goTo(tool),
  }, tool.short);
}

const RECENT = `${KEY}:recent`;
let recent;
try {
  recent = JSON.parse(window.localStorage.getItem(RECENT));
} catch {
  // Blocked or unreadable: the row starts empty.
}
function remember(id) {
  recent = used(recent, id, TOOLS);
  try {
    window.localStorage.setItem(RECENT, JSON.stringify(recent));
  } catch {
    // The row lasts while the page does.
  }
}

// One row: where the names will not go in it, the tool used longest ago is left out until there is room.
function fitRow() {
  if (!popup.open) return;
  const buttons = recent.row.map(id => switches[id]);
  switcher.replaceChildren(...buttons, allTools);
  for (const button of buttons) button.hidden = false;
  const wraps = () => allTools.offsetTop > switcher.firstElementChild.offsetTop
    || buttons.some(b => !b.hidden && b.offsetTop !== allTools.offsetTop);
  for (const id of [...recent.order].reverse()) {
    if (!wraps()) return;
    if (id !== shown) switches[id].hidden = true;
  }
}

let shown = null;

// The part of the pop-up that scrolls: all of it on a screen too short to hold the top still.
const scroller = () => (getComputedStyle(body).overflowY === 'visible' ? popup : body);
// Undefined while All tools is up.
const current = () => forms.find(form => !form.section.hidden);

function showList(on) {
  list.hidden = !on;
  allTools.setAttribute('aria-expanded', String(on));
  const tool = toolFor(location.hash, TOOLS);
  title.textContent = on ? 'All tools' : tool.title;
  for (const form of forms) form.section.hidden = on || form.tool !== tool;
  body.scrollTop = 0;
  popup.scrollTop = 0;
  pin();
}

// What can be seen of the scrolling part; a phone's keyboard may lie over the foot of it.
function viewport() {
  const area = scroller().getBoundingClientRect();
  const seen = window.visualViewport;
  const top = seen ? seen.offsetTop : 0;
  const bottom = top + (seen ? seen.height : window.innerHeight);
  return { top: Math.max(area.top, top), bottom: Math.min(area.bottom, bottom) };
}

function pin() {
  if (!popup.open) return;
  // With large text the top can take much of the screen: then it scrolls away with the rest.
  popup.classList.toggle('calc-flow', popup.querySelector('.calc-head').offsetHeight > popup.clientHeight * 0.4);
  if (!current()) return;
  const { results, boxes } = current();
  const { top, bottom } = viewport();
  const tallest = Math.max(0, ...boxes.map(box => box.row.offsetHeight));
  const pinned = fits(results.offsetHeight, tallest + 16, bottom - top);
  results.classList.toggle('calc-pinned', pinned);
  // So that a box the browser scrolls to does not end up under them.
  for (const area of [popup, body]) area.style.scrollPaddingTop = '';
  if (pinned) scroller().style.scrollPaddingTop = `${results.offsetHeight}px`;
}

const typing = () => (popup.open && document.activeElement?.matches('.calc-body input, .calc-body select')
  ? document.activeElement : null);

// Brings the box being typed in, with its label, clear of pinned results and the foot of the screen.
function reveal() {
  const input = typing();
  if (!input || !current()) return;
  const { results } = current();
  const view = viewport();
  if (results.classList.contains('calc-pinned')) view.top += results.offsetHeight;
  const { top, bottom } = input.closest('label').getBoundingClientRect();
  // A little over, for the focus ring.
  scroller().scrollTop += nudge({ top: top - 6, bottom: bottom + 6 }, view);
}

function settle() {
  fitRow();
  pin();
  reveal();
}

// Shows what the address names: a tool's pop-up, or the front alone.
function render() {
  const tool = toolFor(location.hash, TOOLS);
  if (!tool) {
    if (popup.open) popup.close();
    return;
  }
  const changed = !popup.open || shown !== tool.id || !list.hidden;
  shown = tool.id;
  for (const buttons of [switches, listed]) {
    for (const [id, button] of Object.entries(buttons)) {
      if (id === tool.id) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
  }
  document.getElementById('cleared').hidden = true;
  if (!popup.open) popup.showModal();
  if (!changed) {
    pin();
    return;
  }
  remember(tool.id);
  fitRow();
  showList(false);
  // The title and not a box, which would bring up a phone's keyboard.
  title.focus({ preventScroll: true });
}

document.getElementById('close').addEventListener('click', () => popup.close());
// Close, Escape and a phone's Back gesture on the dialog all end here, as does Back through the history.
popup.addEventListener('close', () => {
  if (popup.open) return;
  const left = onClosed(location.hash, history.state, TOOLS);
  if (left === 'back') history.back();
  else if (left === 'replace') history.replaceState(null, '', location.pathname + location.search);
  openers[shown]?.focus();
});
window.addEventListener('popstate', render);
window.addEventListener('hashchange', render);
// After the browser's own scrolling to the box. Not while a finger or the mouse is still on it: moving it
// then puts the caret, or the tap, somewhere else. Those are seen to at the click. And again when the keyboard or a turned phone changes the room.
let pressed = false;
body.addEventListener('pointerdown', () => { pressed = true; });
for (const type of ['pointercancel', 'keydown']) body.addEventListener(type, () => { pressed = false; });
body.addEventListener('focusin', () => {
  if (!pressed) requestAnimationFrame(reveal);
});
body.addEventListener('click', () => {
  pressed = false;
  requestAnimationFrame(reveal);
});
window.addEventListener('resize', settle);
window.visualViewport?.addEventListener('resize', settle);

// Replaced only when the words change, so that they are not read out again.
function fill(node, key, children) {
  if (node.dataset.shown === key) return;
  node.dataset.shown = key;
  node.replaceChildren(...children());
}

// What the boxes say, for the ticking clocks to go by between changes.
let latest;

function update() {
  const view = state.view();
  latest = view;
  const input = typing();
  const before = input?.getBoundingClientRect().top;
  for (const node of document.querySelectorAll('[data-notice="unkept"]')) node.hidden = state.kept();
  for (const { tool, boxes, problems, lines, rows } of forms) {
    const found = view[tool.id];
    if (rows) paintRows(rows, found.rows, found.rowLines);
    for (const { field, input, label, node, newer, aside } of boxes) {
      const { text, from } = found.fields[field.name];
      if (input.value !== text) input.value = text;
      const named = from ? `${field.label} · from ${from}` : field.label;
      if (label.textContent !== named) label.textContent = named;
      node.hidden = Boolean(field.showIf && !field.showIf(found.fields));
      if (aside) {
        const line = found.asides[field.name] ?? '';
        aside.hidden = !line;
        if (aside.textContent !== line) aside.textContent = line;
      }
      if (!newer) continue;
      const note = found.notes[field.name];
      newer.node.hidden = !note;
      const words = note?.text ?? '';
      if (newer.words.textContent !== words) newer.words.textContent = words;
      if (note) {
        newer.button.setAttribute('aria-label', `Use: ${words}`);
      }
      const described = [aside?.hidden === false && aside.id, note && newer.words.id].filter(Boolean).join(' ');
      if (described) input.setAttribute('aria-describedby', described);
      else input.removeAttribute('aria-describedby');
    }
    fill(problems, found.problems.join('\n'), () => found.problems.map(text => (
      // A box not yet filled is a request, not a warning.
      el('p', { class: text.startsWith('Enter ') ? 'note' : 'warning' }, text))));
    fill(lines, JSON.stringify(found.lines), () => found.lines.map(([name, value]) => (
      el('div', {}, el('dt', {}, name), el('dd', {}, value)))));
  }
  paint(view);
  pin();
  if (!input) return;
  // The results above grow and shrink: the box being typed in stays where it is while they are in view
  // because they are pinned, or out of view altogether.
  const { results } = current();
  if (results.classList.contains('calc-pinned') || results.getBoundingClientRect().bottom <= viewport().top) {
    scroller().scrollTop += input.getBoundingClientRect().top - before;
  }
  reveal();
}

document.getElementById('clear-all').addEventListener('click', () => {
  state.clearAll();
  update();
  const cleared = document.getElementById('cleared');
  cleared.textContent = `Every tool is cleared.${aircraft.names().length ? ' Saved aircraft are kept.' : ''}`;
  cleared.hidden = false;
});
update();
render();

// The airport list is optional and may be slow: the tools that use it say so until it comes.
const loadAirports = listLoader(path => fetch(`../${path}`));
let asked = null;
function takeAirports() {
  asked ??= loadAirports().then(list => {
    setAirports(list);
    if (!list.length) asked = null;
    update();
  });
}
takeAirports();
// Asked for again when a tool is opened, if it could not be had.
window.addEventListener('popstate', takeAirports);
window.addEventListener('online', takeAirports);
document.getElementById('menu').addEventListener('click', takeAirports);

// Worked from the time now each time, so a sleep or a reload loses nothing.
setInterval(() => paint(latest), 200);
// The forms too: a day may have passed, and an airport chosen before it is no longer filled in by itself.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveClocks();
  else update();
});
window.addEventListener('pagehide', saveClocks);
function saveClocks() {
  for (const { tool } of forms) if (tool.timer) running(tool.id, true);
}

// What another tab stores is taken up, so that this one does not write old figures back over it.
function takeUp() {
  state.reload();
  for (const form of forms) form.saved?.list();
  update();
}
window.addEventListener('storage', event => {
  if (event.key === null || event.key.startsWith(KEY)) takeUp();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) takeUp();
});

// The app's own offline copy, so that a calculator opened from the front page works offline too. Taking a
// new version is left to the app.
async function keepOffline() {
  const worker = navigator.serviceWorker;
  if (!worker) return;
  await watchForUpdate({
    addEventListener: () => {},
    register: (_, options) => worker.register('../sw.js', options),
  }, {
    onReady: () => {
      for (const node of document.querySelectorAll('[data-notice="update"]')) node.hidden = false;
    },
    canReload: () => false,
    reload: () => {},
  });
}
keepOffline().catch(() => {});
