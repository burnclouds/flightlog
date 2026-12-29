// The calculators pinned to the header: at most three, kept on this device for this folder of the app, apart
// from the logbook. No DOM.

export const MAX_PINS = 3;

// The app's folder is the one above this file's, so the app and the calculator page come to the same key.
export const pinsKey = (url = import.meta.url) => `flightlog:calculator:pins:${new URL('../', url).pathname}`;

export function pinMemory(storage, tools, key = pinsKey()) {
  // What could not be written is only here.
  let held = null;
  const known = id => tools.some(tool => tool.id === id);

  function stored() {
    if (held) return held;
    try {
      const found = JSON.parse(storage().getItem(key));
      return Array.isArray(found) ? found.filter(id => typeof id === 'string') : [];
    } catch {
      return [];
    }
  }

  const read = () => [...new Set(stored())].filter(known).slice(0, MAX_PINS);

  // Pins or unpins. A full row is left as it is.
  function toggle(id) {
    const pins = read();
    const on = pins.includes(id);
    if (!on && pins.length >= MAX_PINS) return { refused: true, kept: true };
    const next = on ? pins.filter(x => x !== id) : [...pins, id];
    // Names this version does not know are kept for one that does.
    const all = [...next, ...new Set(stored().filter(x => !known(x)))];
    try {
      storage().setItem(key, JSON.stringify(all));
      held = null;
    } catch {
      held = all;
    }
    return { refused: false, kept: !held };
  }

  return { key, read, toggle };
}

export const refusal = (pins, tools) => `Not pinned: ${MAX_PINS} is the most. Pinned now: ${
  pins.map(id => tools.find(tool => tool.id === id).title).join(', ')}. Unpin one of them first.`;
