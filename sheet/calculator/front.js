// The calculator's front: the pinned tools, a button to each tool, and Clear all. The calculator page and the
// app share it; each says for itself what a button does.

import { TOOLS } from './tools/index.js';
import { groups } from './menu.js';
import { el } from '../js/ui/dom.js';

// `popup()` is the tools' pop-up, `open(id)` opens one. `update` is a notice to go above the tools, if any.
// `paintTimers` puts a running timer's count on its pinned button.
export function createFront({ pins, popup, open, paintTimers, update = null }) {
  const pinned = el('nav', { id: 'pins', class: 'calc-pins', 'aria-label': 'Pinned tools', hidden: true });
  const cleared = el('p', { id: 'cleared', role: 'status', hidden: true });
  const openers = {};

  const menu = el('div', { id: 'menu', class: 'calc-menu' }, groups(TOOLS).map(([name, list]) => el('section', {},
    el('h2', {}, name),
    el('div', { class: 'calc-buttons' }, list.map(tool => {
      openers[tool.id] = el('button', {
        type: 'button', class: 'button', 'data-open': tool.id, onclick: () => open(tool.id),
      }, tool.title);
      return openers[tool.id];
    })))));

  const clear = el('button', {
    type: 'button', class: 'button', id: 'clear-all',
    onclick: () => {
      const kept = popup().clearAll();
      if (kept === null) return;
      cleared.textContent = `Every tool is cleared.${kept ? ' Saved aircraft are kept.' : ''}`;
      cleared.hidden = false;
    },
  }, 'Clear all');

  const node = el('section', { class: 'pilot' },
    pinned,
    el('p', {}, 'A planning aid. Check against your aircraft’s handbook and current weather.'),
    update,
    el('p', { class: 'warning', role: 'status', 'data-notice': 'unkept', hidden: true },
      'This browser is not keeping what you enter: it will be gone if you reload or leave this page.'),
    menu,
    el('p', { class: 'note' }, 'Results change as you type. What you enter is kept on this device until you clear it; '
      + 'nothing is sent anywhere, and your logbook is not read or changed.'),
    el('div', { class: 'calc-all' }, clear, cleared));

  const pin = id => pinned.querySelector(`[data-pinned="${id}"]`);

  function paintPins() {
    const ids = pins.read();
    pinned.hidden = !ids.length;
    pinned.replaceChildren(...ids.map(id => {
      const tool = TOOLS.find(t => t.id === id);
      return el('button', {
        type: 'button', class: 'button', 'data-pinned': id, 'aria-label': tool.title,
        onclick: () => open(id),
      }, tool.short);
    }));
    paintTimers(pinned);
  }
  paintPins();

  return {
    node,
    paintPins,
    pin,
    opener: id => openers[id],
    forgetCleared: () => {
      cleared.hidden = true;
    },
  };
}
