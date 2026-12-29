// The calculators pinned to the header: at most three. This is the working copy, kept on this device for this folder
// of the app as {ids, updated}; the app brings it and the open logbook together (js/pinsync.js). No DOM.

import { wholeOf } from './menu.js';

export const MAX_PINS = 3;
const NEVER = new Date(0).toISOString();

// The app's folder is the one above this file's, so the app and the calculator page come to the same key.
// Unpinning a tool made of parts leaves the old pins of its parts stored, with this to say they no longer count.
const off = id => `${id}-off`;

// Stored ids as the tools they mean now: an old pin of a part counts as one of the whole. Unknown ids stay.
export function shownPins(ids, tools) {
  const found = ids.flatMap(id => {
    if (tools.some(tool => tool.parts && off(tool.id) === id)) return [];
    const whole = wholeOf(id, tools);
    return whole !== id && ids.includes(off(whole)) ? [] : [whole];
  });
  return [...new Set(found)];
}

export const pinsKey = (url = import.meta.url) => `flightlog:calculator:pins:${new URL('../', url).pathname}`;

export function pinMemory(storage, tools, key = pinsKey()) {
  // What could not be written is only here.
  let held = null;
  const known = id => tools.some(tool => tool.id === id);

  // What is stored, as {ids, updated}, or null where nothing was ever pinned or unpinned. A bare list, as the version
  // before wrote it, has no change time, and gives way to any that has one.
  function record() {
    if (held) return held;
    try {
      const found = JSON.parse(storage().getItem(key));
      const list = Array.isArray(found) ? found : found?.ids;
      if (!Array.isArray(list)) return null;
      const ids = list.filter(id => typeof id === 'string');
      const updated = Number.isNaN(Date.parse(found.updated)) ? NEVER : found.updated;
      return ids.length || updated !== NEVER ? { ids, updated } : null;
    } catch {
      return null;
    }
  }

  // Stores a record whole, the logbook's too. Says whether it could be written.
  function adopt(next) {
    try {
      storage().setItem(key, JSON.stringify({ ids: next.ids, updated: next.updated }));
      held = null;
    } catch {
      held = { ids: [...next.ids], updated: next.updated };
    }
    return !held;
  }

  const read = () => shownPins(record()?.ids ?? [], tools).filter(known).slice(0, MAX_PINS);

  // Pins or unpins. A full row is left as it is. Names this version does not know are kept for one that does.
  function toggle(id) {
    const pins = read();
    const on = pins.includes(id);
    if (!on && pins.length >= MAX_PINS) return { refused: true, kept: true };
    const before = record();
    const ids = before?.ids ?? [];
    // Later than the change before, even on a slow clock.
    const time = Math.max(Date.now(), before ? Date.parse(before.updated) + 1 : 0);
    // An old pin of a part is never removed: unpinning the whole marks it as off.
    const parts = ids.some(x => x !== id && wholeOf(x, tools) === id);
    const rest = ids.filter(x => x !== id && x !== off(id));
    const next = on ? [...rest, ...parts ? [off(id)] : []] : [...rest, id];
    const kept = adopt({ ids: next, updated: new Date(time).toISOString() });
    return { refused: false, kept };
  }

  return { key, read, record, adopt, toggle };
}

export const refusal = (pins, tools) => `Not pinned: ${MAX_PINS} is the most. Pinned now: ${
  pins.map(id => tools.find(tool => tool.id === id).title).join(', ')}. Unpin one of them first.`;
