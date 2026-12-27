// Small DOM helpers. Text always goes in as text nodes, never as markup.

export { hours } from '../view.js';

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (value === false || value === null || value === undefined) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter(c => c !== false && c !== null && c !== undefined));
  return node;
}

// A modal window. `actions` are [label, value, className]; resolves to the chosen value,
// or null if closed. An action may check the content first: return false from `check` to stay open.
// `fromTop` is for a window to be read before answering: the title takes the focus, or the first control
// that can have it, which may be far down, scrolls the window to itself.
export function dialog({ title, body, actions, check, fromTop = false }) {
  return new Promise(resolve => {
    let chosen = null;
    const box = el('dialog', { 'aria-labelledby': 'dialog-title' });
    box.append(
      el('h2', { id: 'dialog-title', tabindex: fromTop && '-1', autofocus: fromTop }, title),
      el('div', { class: 'dialog-body' }, body),
      el('div', { class: 'dialog-actions' }, actions.map(([label, value, cls]) => el('button', {
        type: 'button', class: cls ?? 'button',
        onclick: () => {
          if (value !== null && check && !check(value)) return;
          chosen = value;
          box.close();
        },
      }, label))),
    );
    box.addEventListener('close', () => {
      box.remove();
      resolve(chosen);
    });
    document.body.append(box);
    box.showModal();
  });
}

export const field = (label, control, cls = '') => (
  el('label', { class: `field ${cls}` }, el('span', {}, label), control));

export const textInput = (name, attrs = {}) => el('input', { type: 'text', name, autocomplete: 'off', ...attrs });

// Puts the total's text in another hours box, with the event typing would raise. An empty total does nothing.
export function copyTotal(total, input) {
  if (total.value.trim() === '') return;
  input.value = total.value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

// An hours field with a button beside it that copies the total into it. The button is outside the field's
// label, which would otherwise take it for the thing labelled.
export const copyField = (label, input, total, cls = '') => el('div', { class: `copy-field ${cls}` },
  field(label, input, cls),
  el('button', {
    type: 'button', class: 'button copy', 'data-copy-total': input.name, 'aria-label': `Copy total to ${label}`,
    title: 'Copy total', onclick: () => copyTotal(total, input),
  }, '←'));

// A small form in a window of its own. `make` returns {record}, {problem} or both a record and a
// reason to `confirm`, which takes a second press. A problem naming an `existing` record offers to
// edit it, if `offerEdit`. Resolves to the record, {existing}, or null.
export async function ask(title, fields, make, { offerEdit = false, action = 'Add' } = {}) {
  const problem = el('p', { class: 'warning', role: 'alert' });
  let record = null;
  let existing = null;
  let confirmed = '';
  const check = () => {
    const made = make();
    record = made.record ?? null;
    problem.textContent = made.problem ?? '';
    if (made.problem) {
      if (offerEdit && made.existing) {
        problem.append(' ', el('button', {
          type: 'button', class: 'link', 'data-action': 'edit-existing',
          onclick: () => {
            existing = made.existing;
            problem.closest('dialog').close();
          },
        }, `Edit ${made.existing.code ?? made.existing.tail}`));
      }
      problem.scrollIntoView({ block: 'nearest' });
      return false;
    }
    if (made.confirm && confirmed !== JSON.stringify(record)) {
      confirmed = JSON.stringify(record);
      problem.textContent = `${made.confirm} Press ${action} again if that is right.`;
      problem.scrollIntoView({ block: 'nearest' });
      return false;
    }
    return true;
  };
  const chosen = await dialog({
    title, body: [problem, el('div', { class: 'fields' }, fields)],
    actions: [['Cancel', null], [action, 'add', 'button primary']], check,
  });
  if (existing) return { existing };
  return chosen ? record : null;
}
