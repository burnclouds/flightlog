// The calculator page: a button to each tool and each pinned one, opening its pop-up, and the address and Back
// that go with it.

import { TOOLS } from './tools/index.js';
import { MARK, hashFor, toolFor, groups, onClosed } from './menu.js';
import { pinMemory } from './pins.js';
import { createToolPopup } from './popup.js';
import { el } from '../js/ui/dom.js';
import { watchForUpdate } from '../js/update.js';

const pins = pinMemory(() => window.localStorage, TOOLS);
const pinned = document.getElementById('pins');
const openers = {};
// The pinned button a tool was opened from, to give the focus back to.
let fromPin = null;

const tools = createToolPopup({
  pins,
  // In place of the entry for the tool before, so that one Back closes.
  go: id => {
    history.replaceState(history.state, '', hashFor(id));
    render();
  },
  onShow: () => {
    document.getElementById('cleared').hidden = true;
  },
  // Close, Escape and a phone's Back gesture on the dialog all end here, as does Back through the history.
  onClose: shown => {
    const left = onClosed(location.hash, history.state, TOOLS);
    if (left === 'back') history.back();
    else if (left === 'replace') history.replaceState(null, '', location.pathname + location.search);
    const back = fromPin === shown && pinned.querySelector(`[data-pinned="${shown}"]`);
    fromPin = null;
    (back || openers[shown])?.focus();
  },
  onPins: paintPins,
});

function openTool(id) {
  history.pushState({ [MARK]: true }, '', hashFor(id));
  render();
}

function paintPins() {
  const ids = pins.read();
  pinned.hidden = !ids.length;
  pinned.replaceChildren(...ids.map(id => {
    const tool = TOOLS.find(t => t.id === id);
    return el('button', {
      type: 'button', class: 'button', 'data-pinned': id, 'aria-label': tool.title,
      onclick: () => {
        fromPin = id;
        openTool(id);
      },
    }, tool.short);
  }));
}

// A button for each tool on the front, under its heading.
document.getElementById('menu').append(...groups(TOOLS).map(([name, list]) => el('section', {},
  el('h2', {}, name),
  el('div', { class: 'calc-buttons' }, list.map(tool => {
    openers[tool.id] = el('button', {
      type: 'button', class: 'button', 'data-open': tool.id, onclick: () => openTool(tool.id),
    }, tool.title);
    return openers[tool.id];
  })))));

// Shows what the address names: a tool's pop-up, or the front alone.
function render() {
  const tool = toolFor(location.hash, TOOLS);
  if (tool) tools.show(tool.id);
  else if (tools.open) tools.close();
}
window.addEventListener('popstate', render);
window.addEventListener('hashchange', render);

document.getElementById('clear-all').addEventListener('click', () => {
  const kept = tools.clearAll();
  const cleared = document.getElementById('cleared');
  cleared.textContent = `Every tool is cleared.${kept ? ' Saved aircraft are kept.' : ''}`;
  cleared.hidden = false;
});
paintPins();
render();
tools.takeAirports();

window.addEventListener('storage', event => {
  if (event.key === null || event.key === pins.key) paintPins();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) paintPins();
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
      for (const node of [...document.querySelectorAll('[data-notice="update"]'),
        ...tools.node.querySelectorAll('[data-notice="update"]')]) node.hidden = false;
    },
    canReload: () => false,
    reload: () => {},
  });
}
keepOffline().catch(() => {});
