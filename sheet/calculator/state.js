// What has been typed into each tool, what each box therefore shows, and keeping it on this device.
// Only typed text is stored; a value offered from another tool is worked out afresh every time, so clearing
// its source clears it everywhere.

export const KEY = 'flightlog:calculator';

// Stored entries are read back only where they have the expected shape. Those of tools or boxes this version
// does not have are kept too, so that an older page cannot drop what a newer one stored. Null when storage
// cannot be read.
function readEntries(storage) {
  let text;
  try {
    text = storage().getItem(KEY);
  } catch {
    return null;
  }
  const shaped = (object, keep) => Object.fromEntries(Object.entries(object ?? {}).map(([k, v]) => [k, keep(v)]).filter(([, v]) => v));
  try {
    return shaped(JSON.parse(text)?.entries, fields => {
      const found = shaped(fields, e => (typeof e?.v === 'string' && Number.isFinite(e.n) ? { v: e.v, n: e.n } : null));
      return Object.keys(found).length ? found : null;
    });
  } catch {
    // Nothing readable in it: start empty.
    return {};
  }
}

// Fields with the same `share` are one value, such as a wind: they are offered, owned and typed over together,
// so that numbers from two of them are never combined. Those with choices only say how to read the numbers.
const members = (tool, key) => tool.fields.filter(f => f.share === key);
const numbers = (tool, key) => members(tool, key).filter(f => !f.options);

export function createState(tools, storage) {
  let entries = {};
  let seq = 0;
  // Whether what is on the page is also in storage.
  let kept = true;
  const own = (tool, name) => entries[tool.id]?.[name];
  const owns = (tool, key) => numbers(tool, key).some(f => own(tool, f.name));

  function reload() {
    // What could not be written is only here, so what is stored is older and is not taken up.
    if (!kept) return;
    const found = readEntries(storage);
    if (!found) {
      kept = false;
      return;
    }
    entries = found;
    seq = Math.max(seq, ...Object.values(entries).flatMap(tool => Object.values(tool).map(e => e.n)));
  }
  reload();

  function keep() {
    try {
      storage().setItem(KEY, JSON.stringify({ entries }));
      kept = true;
    } catch {
      // Not kept; the page goes on working.
      kept = false;
    }
  }

  // For each shared value, the one typed latest, whole.
  function typedOffers() {
    const offers = {};
    for (const tool of tools) {
      for (const key of new Set(tool.fields.map(f => f.share).filter(Boolean))) {
        if (!numbers(tool, key).some(f => own(tool, f.name)?.v.trim())) continue;
        const n = Math.max(...members(tool, key).map(f => own(tool, f.name)?.n ?? 0));
        if (offers[key]?.n > n) continue;
        offers[key] = {
          n, from: tool.title,
          values: Object.fromEntries(members(tool, key).map(f => [f.name, { text: own(tool, f.name)?.v ?? f.def ?? '' }])),
        };
      }
    }
    return offers;
  }

  function boxes(tool, offers) {
    return Object.fromEntries(tool.fields.map(field => {
      let offer = field.share && !owns(tool, field.share) ? offers[field.share] : undefined;
      // An offer with no number for this tool (a gust alone) does not undo a choice made here.
      if (offer && field.options && own(tool, field.name)
        && !numbers(tool, field.share).some(f => offer.values[f.name]?.text)) offer = undefined;
      let box = { text: own(tool, field.name)?.v ?? field.def ?? '' };
      if (offer) {
        const value = offer.values[field.name];
        // A blank part of an offer is blank here too: this tool's own E or W does not complete another's figure.
        box = value?.text ? { ...value, from: offer.from } : { text: '' };
      }
      return [field.name, box];
    }));
  }

  function offers() {
    const typed = typedOffers();
    const computed = {};
    for (const tool of tools.filter(t => t.provides)) {
      for (const [key, values] of Object.entries(tool.provides(boxes(tool, typed)))) {
        computed[key] = { values, from: tool.title };
      }
    }
    // A computed value never takes the place of a typed one.
    return { ...computed, ...typed };
  }

  function view() {
    const available = offers();
    return Object.fromEntries(tools.map(tool => {
      const fields = boxes(tool, available);
      return [tool.id, { fields, ...tool.compute(fields) }];
    }));
  }

  function set(id, name, text) {
    const tool = tools.find(t => t.id === id);
    const field = tool.fields.find(f => f.name === name);
    const n = ++seq;
    // Typing into an offered value makes the whole of it this tool's own, as shown: nothing typed here
    // earlier and no longer on the page comes back.
    if (field.share && !owns(tool, field.share)) {
      const shown = view()[id].fields;
      if (!field.options || numbers(tool, field.share).some(f => shown[f.name].text.trim())) {
        for (const { name: other } of members(tool, field.share)) (entries[id] ??= {})[other] = { v: shown[other].text, n };
      }
    }
    (entries[id] ??= {})[name] = { v: text, n };
    keep();
  }

  return {
    view,
    set,
    kept: () => kept,
    // Takes up what another tab has stored.
    reload,
    clear(id) {
      delete entries[id];
      keep();
    },
    clearAll() {
      entries = {};
      try {
        storage().removeItem(KEY);
        kept = true;
      } catch {
        kept = false;
      }
    },
  };
}
