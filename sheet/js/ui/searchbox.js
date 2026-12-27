// A box that is typed into, with a list of choices under it. The list is part of the page, so a dialog or a
// folded panel cannot cut it off. What is typed is never replaced unless the pilot picks a choice.

import { el } from './dom.js';
import { matchAircraft, resolveAircraft, typedValue } from '../search.js';

const MOST = 20;
let count = 0;

// Whether the mouse, or a finger's stand-in for it, is down on something that waits for a click. A right
// press has none, and a drop-down list may keep the mouseup to itself.
let pressed = false;
document.addEventListener('mousedown', event => {
  pressed = event.button === 0 && !(event.target instanceof HTMLSelectElement);
}, true);
// What would move the page, to be run once the press is over.
const waiting = new Set();
// A drag, a scroll or another window can take the mouseup away, so any of these ends the press.
const release = () => {
  pressed = false;
  // After the click there has landed.
  for (const run of waiting) setTimeout(run);
  waiting.clear();
};
for (const type of ['mouseup', 'dragend', 'pointercancel', 'keydown']) document.addEventListener(type, release, true);
window.addEventListener('blur', release);

// Runs `run` at once, or after the press under way, so that what is pressed does not move from under it.
export const afterPress = run => {
  if (pressed) waiting.add(run);
  else run();
};

// `field` holds the chosen value and is what other code reads and listens to; `text` is the box on screen.
// `options(query)` gives [{value, label}]; `actions` are listed last and go to `onAction(value)`.
// Where `free`, what is typed is the value, written as `tidy` gives it once the box is left. Otherwise `resolve(text)` gives the value, '' for no text, or
// null for text that names nothing, and `labelFor(value)` what the box shows for a value.
export function searchBox({
  name, label, value = '', options, free = false, tidy, resolve, labelFor, emptyText = '', chooseText = '',
  actions = [], onAction, attrs = {},
}) {
  const id = `search-${count += 1}`;
  const field = el('input', { type: 'hidden', name });
  const text = el('input', {
    type: 'text', id, name: `${name}-text`, role: 'combobox', autocomplete: 'off', spellcheck: 'false',
    'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': `${id}-list`, ...attrs,
  });
  const list = el('ul', { class: 'search-list', id: `${id}-list`, role: 'listbox', 'aria-label': label, hidden: true });
  const note = el('p', { class: 'note search-note', role: 'status' });
  // For a screen reader: how many matches the list holds.
  const tally = el('p', { class: 'search-count', role: 'status' });
  const problem = el('p', { class: 'search-problem', id: `${id}-problem`, role: 'status' });
  const node = el('div', { class: 'field search' },
    el('label', { for: id }, el('span', {}, label)), text, field, list, note, tally, problem);

  let open = false;
  let rows = [];
  // The highlighted row, only ever by an arrow key.
  let at = -1;
  // Text that names nothing. The value is then blank.
  let bad = false;
  // Typed in since a value was put in the box.
  let edited = false;
  // The last value put in the box, and its text.
  let choice = null;
  // What the last `input` and `change` events told of.
  let told = '';
  let settled = '';
  // Set by a pick, so that a second Enter does not go on to submit the form.
  let picked = false;
  // The next focus is a dialog handing it back.
  let quiet = false;
  let justFocused = false;

  const state = () => JSON.stringify([field.value, bad ? text.value : '']);
  const tellInput = () => {
    if (state() === told) return;
    told = state();
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const tellChange = () => {
    if (state() === settled) return;
    // Without closing the list: that would move what is below from under a click.
    if (tidy) {
      field.value = tidy(field.value);
      text.value = field.value;
      edited = false;
      told = state();
    }
    settled = state();
    field.dispatchEvent(new Event('change', { bubbles: true }));
  };
  // The status lines stay in the page, and only a change of text is announced.
  const say = (line, words) => {
    if (line.textContent !== words) line.textContent = words;
  };
  const highlight = index => {
    at = index;
    [...list.children].forEach((item, i) => item.setAttribute('aria-selected', String(i === at)));
    if (at < 0) {
      text.removeAttribute('aria-activedescendant');
      return;
    }
    text.setAttribute('aria-activedescendant', list.children[at].id);
    list.children[at].scrollIntoView({ block: 'nearest' });
  };

  // `found` is how many of the rows are matches, and `full` whether there may be more.
  const paint = (found = 0, full = false) => {
    list.replaceChildren(...open ? rows.map((row, i) => el('li', {
      role: 'option', id: `${id}-${i}`, 'aria-selected': 'false', class: row.action ? 'action' : false,
      'data-value': row.value, onclick: () => choose(row),
    }, free ? [el('strong', { class: 'code' }, row.value), ' ', el('span', {}, row.label)] : row.label)) : []);
    list.hidden = !list.childElementCount;
    text.setAttribute('aria-expanded', String(!list.hidden));
    say(note, !open ? '' : full ? 'Keep typing to narrow.' : found ? '' : emptyText);
    say(tally, !open || (!found && note.textContent) ? '' : full ? `First ${found} matches shown.` : `${found} ${found === 1 ? 'match' : 'matches'}.`);
    say(problem, !open && bad ? (options(text.value).length ? chooseText : emptyText) : '');
    // Not while the list is open: the text is still being typed.
    if (!open && bad) text.setAttribute('aria-invalid', 'true');
    else text.removeAttribute('aria-invalid');
    if (problem.textContent) text.setAttribute('aria-describedby', problem.id);
    else text.removeAttribute('aria-describedby');
    highlight(-1);
  };

  // A box holding a choice that has not been typed over offers everything.
  const show = () => {
    const query = edited || bad ? text.value : '';
    const all = options(query);
    const matches = query.trim() ? all.slice(0, MOST) : all;
    rows = [...matches, ...actions.map(action => ({ ...action, action: true }))];
    open = true;
    paint(matches.length, !!query.trim() && matches.length >= MOST);
  };
  // Clear of the flight form's bar of buttons, which stays at the foot of the screen.
  const reveal = () => {
    if (!list.hidden) list.scrollIntoView({ block: 'nearest' });
  };
  const close = () => {
    open = false;
    rows = [];
    paint();
  };

  // Puts a value in the box, without events.
  const set = next => {
    field.value = next ?? '';
    text.value = free || !field.value ? field.value : labelFor(field.value);
    choice = { value: field.value, text: text.value };
    bad = false;
    edited = false;
    told = state();
    settled = told;
    close();
  };
  // Puts back text that named nothing, as it was.
  const setTyped = typed => {
    text.value = typed;
    field.value = '';
    bad = true;
    edited = true;
    told = state();
    settled = told;
    close();
  };

  function choose(row) {
    if (row.action) {
      close();
      quiet = document.activeElement === text;
      onAction(row.value);
      return;
    }
    field.value = row.value;
    text.value = free ? row.value : row.label;
    choice = { value: field.value, text: text.value };
    bad = false;
    edited = false;
    close();
    tellInput();
    tellChange();
  }

  text.addEventListener('input', () => {
    edited = true;
    picked = false;
    quiet = false;
    if (free) {
      field.value = text.value;
    } else {
      const found = typedValue(text.value, choice, () => options(''), resolve);
      bad = found === null;
      field.value = found ?? '';
    }
    tellInput();
    show();
    reveal();
  });
  text.addEventListener('change', tellChange);
  const closeUnlessBack = () => {
    if (document.activeElement !== text) close();
  };
  text.addEventListener('focus', () => {
    if (quiet) {
      quiet = false;
      return;
    }
    if (!free && !bad) {
      // Typing takes the place of the choice.
      edited = false;
      text.select();
      justFocused = true;
    }
    show();
  });
  // Or the click that gave the focus would undo the selection.
  text.addEventListener('mouseup', event => {
    if (justFocused) event.preventDefault();
    justFocused = false;
  });
  text.addEventListener('click', () => {
    if (!open) show();
    reveal();
  });
  text.addEventListener('blur', () => {
    picked = false;
    justFocused = false;
    tellChange();
    if (!pressed) {
      close();
      return;
    }
    // Closing moves what is below: not until the click there has landed.
    waiting.add(closeUnlessBack);
  });
  text.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const shown = !list.hidden || !!note.textContent;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        show();
        reveal();
        return;
      }
      if (!rows.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      highlight(at < 0 && step < 0 ? rows.length - 1 : (at + step + rows.length) % rows.length);
    } else if (event.key === 'Enter') {
      if (at >= 0) {
        event.preventDefault();
        picked = true;
        choose(rows[at]);
      } else if (shown) {
        event.preventDefault();
        tellChange();
        close();
      } else if (event.repeat || picked) {
        event.preventDefault();
        picked = false;
      }
    } else if (event.key === 'Escape' && shown) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  // Pressing in the list leaves the focus, and a phone its keyboard, in the box.
  list.addEventListener('mousedown', event => event.preventDefault());

  set(value);
  return {
    node,
    field,
    text,
    set,
    setTyped,
    unresolved: () => bad,
    // After the records have changed.
    refresh() {
      if (!free && !bad && field.value && document.activeElement !== text) {
        text.value = labelFor(field.value);
        choice = { value: field.value, text: text.value };
      }
      if (open) show();
      else paint();
    },
  };
}

export const aircraftLabel = ({ tail, model }) => (model ? `${tail} · ${model}` : tail);
export const aircraftChoices = (aircraft, query) => (
  matchAircraft(aircraft, query).map(a => ({ value: a.id, label: aircraftLabel(a) })));

export const NO_AIRCRAFT = 'No aircraft matches.';
export const CHOOSE_AIRCRAFT = 'Choose an aircraft from the list.';
// In a filter a blank box is all aircraft. On the flight form it is refused.
const CHOOSE_OR_CLEAR = 'Choose an aircraft from the list, or clear the box.';

// A search box for one of the `aircraft`. `records` and `name` of an aircraft not among them are what a
// flight or filter still holds.
export function aircraftBox(records, { name, value = '', chooseText = CHOOSE_AIRCRAFT, actions, onAction }) {
  return searchBox({
    name, label: 'Aircraft', value, actions, onAction, emptyText: NO_AIRCRAFT, chooseText,
    options: query => aircraftChoices(records(), query),
    resolve: typed => resolveAircraft(records(), typed),
    labelFor: id => {
      const found = records().find(a => a.id === id);
      return found ? aircraftLabel(found) : `${id.replace(/^ac:/, '')} (not in the logbook)`;
    },
  });
}

// The aircraft box of a filter: blank is all aircraft. `filter` holds `aircraftId`, or `aircraftText` for text
// that names none. `apply` gets both.
export function aircraftFilter(book, name, filter, apply) {
  const box = aircraftBox(() => book.aircraft, { name, value: filter.aircraftId, chooseText: CHOOSE_OR_CLEAR });
  if (filter.aircraftText) box.setTyped(filter.aircraftText);
  box.field.addEventListener('input', () => apply({
    aircraftId: box.field.value, aircraftText: box.unresolved() ? box.text.value : '',
  }));
  return box;
}

// What a page says in place of its flights while the aircraft text names none.
export const aircraftProblem = (book, typed) => (
  matchAircraft(book.aircraft, typed).length ? CHOOSE_OR_CLEAR : NO_AIRCRAFT);
