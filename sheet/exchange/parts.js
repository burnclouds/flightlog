// What both sides of the converter page use: showing where values differ, accepting that, and refusing to go on
// until it is done.

import { acceptAll, acceptedText, changeLabel, pendingChanges, splitChanges, toAcceptText } from '../js/exchangeview.js';
import { el } from '../js/ui/dom.js';

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const alertText = message => el('p', { class: 'warning', role: 'alert' }, message);

// A button that chooses a file, and its hidden input.
export function filePicker({ label, name, action, onchoose }) {
  const input = el('input', { type: 'file', hidden: true, 'aria-label': name, onchange: () => onchoose(input.files[0]) });
  const button = el('button', {
    type: 'button', class: 'button', 'data-action': action,
    onclick: () => {
      // So that the same file, exported again, counts as a new choice.
      input.value = '';
      input.click();
    },
  }, label);
  return [button, input];
}

// What the pilot has accepted, by ID, which holds the values. `ticked` gives the changes of the ticked
// flights, and `changed` runs after something was accepted.
export function acceptance({ ticked, changed }) {
  let accepted = new Set();
  const pending = changes => pendingChanges(changes, accepted);
  const status = el('p', { class: 'count', role: 'status' });
  // How many were accepted that were not before.
  const accept = changes => {
    const { accepted: next, count } = acceptAll(changes, accepted);
    accepted = next;
    changed();
    return count;
  };
  // Always in its place: if it went away once used, the second press of a double-click would land on the
  // button after it.
  const button = el('button', {
    type: 'button', class: 'button', 'data-action': 'accept-all',
    onclick: () => {
      const changes = ticked();
      // A second press has nothing to accept, and leaves what the first one said.
      if (!pending(changes).length) return;
      const added = accept(changes);
      status.textContent = `${acceptedText(added)}.`;
    },
  }, 'Accept all');
  return {
    button, status, accept, pending,
    has: id => accepted.has(id),
    any: () => accepted.size > 0,
    clear: () => { accepted = new Set(); },
  };
}

// Shows one item to a change. One that stays is never taken out of the page, not even to be put back: an
// airport typed in draws the row again in the middle of a press on Accept, which would then be lost.
function changeList(makeItem) {
  const node = el('ul', { class: 'differences' });
  let items = new Map();
  return {
    node,
    show(changes) {
      const next = new Map(changes.map(c => [c.id, items.get(c.id) ?? makeItem(c)]));
      for (const [id, item] of items) if (!next.has(id)) item.node.remove();
      [...next.values()].forEach((item, i) => {
        if (node.children[i] !== item.node) node.insertBefore(item.node, node.children[i] ?? null);
      });
      items = next;
      for (const item of items.values()) item.update?.();
    },
  };
}

// The changes of one flight or aircraft: each with its Accept, and those of format alone behind a line of
// their own. `name` gives what the changes are of, as it is now, and `text` puts one into words.
export function differenceView({ accepting, name, text }) {
  const words = change => el('div', {},
    el('p', {}, el('strong', {}, `${changeLabel(change)}: `), text(change)),
    el('p', { class: 'note' }, change.why));
  const differences = changeList(change => {
    // Never disabled, which would lose the keyboard its place, and never undone by a second press.
    const button = el('button', {
      type: 'button', class: 'button', 'data-action': 'accept', onclick: () => accepting.accept([change]),
    });
    return {
      node: el('li', {}, words(change), button),
      update() {
        const done = accepting.has(change.id);
        button.textContent = done ? 'Accepted' : 'Accept';
        button.setAttribute('aria-label', `${button.textContent}: ${changeLabel(change)}, ${name()}`);
        button.setAttribute('aria-disabled', String(done));
      },
    };
  });
  const formats = changeList(change => ({ node: el('li', {}, words(change)) }));
  const formatCount = el('summary', {});
  const formatDetails = el('details', { 'data-formats': true }, formatCount, formats.node);
  return {
    nodes: [differences.node, formatDetails],
    show(changes) {
      const split = splitChanges(changes);
      differences.show(split.differences);
      formats.show(split.formats);
      formatDetails.hidden = !split.formats.length;
      formatCount.textContent = `Format differences (${split.formats.length})`;
    },
  };
}

// Why a press on the main button was refused.
export function refusalBox() {
  const node = el('div', { class: 'problems' });
  // How many differences were left to accept when that was last shown.
  let waitingShown = 0;
  return {
    node,
    clear: () => node.replaceChildren(),
    // Whether there was anything to refuse for.
    show(title, messages, waiting) {
      const refusals = messages.map(message => el('p', {}, message));
      if (waiting) {
        refusals.push(el('p', { 'data-waiting': true },
          `${toAcceptText(waiting)} They are under the flights and aircraft you chose. Accept each, or press Accept all.`));
      }
      node.replaceChildren(...refusals.length
        ? [el('div', { class: 'warning', role: 'alert' }, el('p', {}, title), refusals)] : []);
      return refusals.length > 0;
    },
    // What was refused is said of how things were then.
    waitingNow(waiting, accepting) {
      if (waiting !== waitingShown) {
        const count = node.querySelector('[data-waiting]');
        // Accepting puts right only the number, and not what else is wrong with a row.
        if (accepting && !(count && node.querySelectorAll('p').length === 2)) count?.remove();
        else node.replaceChildren();
      }
      waitingShown = waiting;
    },
  };
}
