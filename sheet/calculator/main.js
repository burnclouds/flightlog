// The calculator page: the front, the tools' pop-up, and the address and Back that go with them.

import { TOOLS } from './tools/index.js';
import { MARK, hashFor, toolFor, onClosed } from './menu.js';
import { createFront } from './front.js';
import { pinMemory } from './pins.js';
import { createToolPopup } from './popup.js';
import { createTimerWatch } from './alarm.js';
import { el } from '../js/ui/dom.js';
import { watchForUpdate } from '../js/update.js';

const pins = pinMemory(() => window.localStorage, TOOLS);
// The pinned button a tool was opened from, to give the focus back to.
let fromPin = null;
// The header's timer button it was opened from, the same.
let fromChip = null;

const tools = createToolPopup({
  pins,
  // In place of the entry for the tool before, so that one Back closes.
  go: id => {
    history.replaceState(history.state, '', hashFor(id));
    render();
  },
  onShow: () => front.forgetCleared(),
  // Close, Escape and a phone's Back gesture on the dialog all end here, as does Back through the history.
  onClose: shown => {
    const left = onClosed(location.hash, history.state, TOOLS);
    if (left === 'back') history.back();
    else if (left === 'replace') history.replaceState(null, '', location.pathname + location.search);
    const chip = fromChip && !fromChip.closest('[hidden]') ? fromChip : null;
    // A timer pinned or unpinned in the pop-up has its button in the other place.
    const pinButton = (fromPin === shown || fromChip) && front.pin(shown);
    const own = fromPin === shown && document.querySelector(`[data-action="show-${shown}"]:not([hidden])`);
    const back = chip || pinButton || own;
    fromPin = null;
    fromChip = null;
    (back || front.opener(shown))?.focus();
  },
  onPins: () => paintPins(),
});

// The pinned buttons, and the header's own for the timers that have none.
function paintPins() {
  front.paintPins();
  watch.paint();
}

function openTool(id) {
  history.pushState({ [MARK]: true }, '', hashFor(id));
  render();
}

const watch = createTimerWatch({
  clock: id => tools.clock(id),
  pinned: () => pins.read(),
  open: id => {
    fromChip = document.activeElement;
    openTool(id);
  },
});
const front = createFront({
  pins,
  paintTimers: watch.paintPins,
  popup: () => tools,
  open: id => {
    fromPin = document.activeElement?.dataset.pinned ?? null;
    openTool(id);
  },
  update: el('p', { id: 'update', class: 'warning', role: 'status', 'data-notice': 'update', hidden: true },
    'Update ready: ', el('a', { href: '../' }, 'open Flightlog'), ' to update.'),
});
document.querySelector('main').append(front.node);

document.querySelector('header .brand-row').append(watch.chips());

// Shows what the address names: a tool's pop-up, or the front alone.
function render() {
  const tool = toolFor(location.hash, TOOLS);
  if (tool) tools.show(tool.id);
  else if (tools.open) tools.close();
}
window.addEventListener('popstate', render);
window.addEventListener('hashchange', render);

render();
watch.tick();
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
