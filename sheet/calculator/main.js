// The calculator page: one form to a tool, kept up to date as it is typed in.

import { TOOLS } from './tools/index.js';
import { createState, KEY } from './state.js';
import { el } from '../js/ui/dom.js';
import { watchForUpdate } from '../js/update.js';

const state = createState(TOOLS, () => window.localStorage);
const root = document.getElementById('tools');

function control(tool, field) {
  const node = field.options
    ? el('select', {}, field.options.map(([value, label]) => el('option', { value }, label)))
    : el('input', { type: 'text', autocomplete: 'off', inputmode: field.keyboard === 'text' ? null : 'decimal' });
  node.id = `${tool.id}-${field.name}`;
  node.addEventListener('input', () => {
    state.set(tool.id, field.name, node.value);
    update();
  });
  return node;
}

const forms = TOOLS.map(tool => {
  const boxes = tool.fields.map(field => {
    const input = control(tool, field);
    const label = el('span', {}, field.label);
    return { field, input, label, node: el('label', { class: 'field' }, label, input) };
  });
  const problems = el('div', {});
  const lines = el('dl', { class: 'facts' });
  const titleId = `${tool.id}-title`;
  root.append(el('section', { class: 'pilot', id: tool.id, 'aria-labelledby': titleId },
    el('div', { class: 'section-head' },
      el('h2', { id: titleId }, tool.title),
      el('button', {
        type: 'button', class: 'button', 'data-action': `clear-${tool.id}`, 'aria-label': `Clear ${tool.title}`,
        onclick: () => {
          state.clear(tool.id);
          update();
        },
      }, 'Clear')),
    el('div', { class: 'fields' }, boxes.map(b => b.node)),
    tool.note && el('p', { class: 'note' }, tool.note),
    el('div', { 'aria-live': 'polite' }, problems, lines)));
  return { tool, boxes, problems, lines };
});

// Replaced only when the words change, so that they are not read out again.
function fill(node, key, children) {
  if (node.dataset.shown === key) return;
  node.dataset.shown = key;
  node.replaceChildren(...children());
}

function update() {
  const view = state.view();
  for (const { tool, boxes, problems, lines } of forms) {
    const found = view[tool.id];
    for (const { field, input, label, node } of boxes) {
      const { text, from } = found.fields[field.name];
      if (input.value !== text) input.value = text;
      const named = from ? `${field.label} · from ${from}` : field.label;
      if (label.textContent !== named) label.textContent = named;
      node.hidden = Boolean(field.showIf && !field.showIf(found.fields));
    }
    fill(problems, found.problems.join('\n'), () => found.problems.map(text => (
      // A box not yet filled is a request, not a warning.
      el('p', { class: text.startsWith('Enter ') ? 'note' : 'warning' }, text))));
    fill(lines, JSON.stringify(found.lines), () => found.lines.map(([name, value]) => (
      el('div', {}, el('dt', {}, name), el('dd', {}, value)))));
  }
}

document.getElementById('clear-all').addEventListener('click', () => {
  state.clearAll();
  update();
});
update();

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
    onReady: () => { document.getElementById('update').hidden = false; },
    canReload: () => false,
    reload: () => {},
  });
}
keepOffline().catch(() => {});
