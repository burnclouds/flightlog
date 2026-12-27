// The calculator page: a button to each tool, and its form in a pop-up, kept up to date as it is typed in.

import { TOOLS } from './tools/index.js';
import { createState, KEY } from './state.js';
import { MARK, hashFor, toolFor, groups, onClosed, used } from './menu.js';
import { fits, nudge } from './layout.js';
import { el } from '../js/ui/dom.js';
import { watchForUpdate } from '../js/update.js';

const state = createState(TOOLS, () => window.localStorage);
const popup = document.getElementById('tool');
const body = document.getElementById('tool-body');
const title = document.getElementById('tool-title');
const switcher = document.getElementById('tool-switch');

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
  // Above the boxes, so that a phone shows them while typing.
  const results = el('div', { class: 'calc-results', 'aria-live': 'polite' }, problems, lines);
  const section = el('section', { id: tool.id, hidden: true, 'aria-label': tool.title },
    results,
    el('div', { class: 'fields' }, boxes.map(box => box.node)),
    tool.note && el('p', { class: 'note' }, tool.note),
    // At the foot, well away from Close.
    el('button', {
      type: 'button', class: 'button calc-clear', 'data-action': `clear-${tool.id}`,
      onclick: () => {
        state.clear(tool.id);
        update();
      },
    }, `Clear ${tool.title.toLowerCase()}`));
  body.append(section);
  return { tool, section, results, boxes, problems, lines };
});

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

function update() {
  const view = state.view();
  const input = typing();
  const before = input?.getBoundingClientRect().top;
  for (const node of document.querySelectorAll('[data-notice="unkept"]')) node.hidden = state.kept();
  for (const { tool, boxes, problems, lines } of forms) {
    const found = view[tool.id];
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
  document.getElementById('cleared').hidden = false;
});
update();
render();

// What another tab stores is taken up, so that this one does not write old figures back over it.
function takeUp() {
  state.reload();
  update();
}
window.addEventListener('storage', event => {
  if (event.key === KEY || event.key === null) takeUp();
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
