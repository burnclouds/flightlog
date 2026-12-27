// What has been typed into each tool, what each box therefore shows, and keeping it on this device.
// Only typed text and the choices made with Use are stored; a value offered from another tool is worked out
// afresh every time, so clearing its source clears it everywhere. A tool that works out a value for others has
// `provides` and `gives`.
//
// Fields with the same `share` are one value. A wind or a variation is offered, owned and typed over whole, so
// that numbers from two of them are never combined. In a pair where one box comes `after` another (the outside
// temperature after the pressure altitude) each box is its own, and the second is only filled of itself while
// the first is not typed. Field marks: `takes` is offered to and offers nothing; `cruise` is a temperature
// that, typed here beside an altitude, is offered to Planned Mach; `needed` must be there for a value to count.
// The second box of a pair keeps, as `at`, the figure the first showed when it was typed.

export const KEY = 'flightlog:calculator';

const FOLLOW = 'follow:';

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
      const found = shaped(fields, e => (typeof e?.v === 'string' && Number.isFinite(e.n)
        ? { v: e.v, n: e.n, ...(Number.isFinite(e.at) ? { at: e.at } : {}) } : null));
      return Object.keys(found).length ? found : null;
    });
  } catch {
    // Nothing readable in it: start empty.
    return {};
  }
}

const members = (tool, key) => tool.fields.filter(f => f.share === key);
const numbers = (tool, key) => members(tool, key).filter(f => !f.options);
const keys = tool => new Set(tool.fields.map(f => f.share).filter(Boolean));
const paired = (tool, key) => members(tool, key).some(f => f.after);
// What Use stores a choice under: a whole value, or one box of a pair.
const followName = (tool, field) => FOLLOW + (paired(tool, field.share) ? `${field.share}.${field.name}` : field.share);

const NUMBER = /^-?[\d,]*\.?\d+\.?$/;
const figure = text => (NUMBER.test(text.trim()) ? Number(text.trim().replaceAll(',', '')) : NaN);
const same = (a, b) => a === b || figure(a) === figure(b);

const feet = altitude => `${Math.round(altitude).toLocaleString('en-US')} ft`;

// A value in words, for the line under a box.
function words(field, values) {
  if (field.share === 'wind') {
    const speed = `${values.windSpeed.text} kt`;
    const from = values.windDir?.text
      ? `${values.windDir.text}° ${values.windRef?.text === 'T' ? 'true' : 'magnetic'} at ${speed}` : speed;
    return values.gust?.text ? `${from}, gust ${values.gust.text} kt` : from;
  }
  if (field.share === 'variation') {
    const side = { E: ' East', W: ' West' }[values.variationSide?.text] ?? '';
    return `${values.variation.text}°${side}`;
  }
  const { text } = values[field.name];
  const unit = /\(([^,)]+)/.exec(field.label)?.[1];
  const shown = /^-?\d{4,}$/.test(text) ? Number(text).toLocaleString('en-US') : text;
  return unit ? `${shown} ${unit}` : shown;
}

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

  // What a tool's own boxes hold, to tell which of them are on the page.
  const typedBoxes = tool => Object.fromEntries(
    tool.fields.map(f => [f.name, { text: own(tool, f.name)?.v ?? f.def ?? '' }]));
  const latest = (tool, fields) => Math.max(0, ...fields.map(f => own(tool, f.name)?.n ?? 0));

  // The age of one box of an offer: each box of a pair has its own.
  const ageOf = (candidate, name) => candidate.ages?.[name] ?? candidate.n;

  // Every value typed somewhere, and the half pairs: a second box typed with the first left to follow. A
  // tool judges what it refuses by what its boxes show, offered values among them.
  function typedCandidates(all) {
    const found = {};
    const halves = [];
    for (const tool of tools) {
      const boxed = typedBoxes(tool);
      const refused = tool.refuses?.(boxes(tool, all)) ?? [];
      // A box that is not on the page, or holds a temperature the tool refuses, offers nothing.
      const text = f => ((f.showIf && !f.showIf(boxed)) || refused.includes(f.name) ? '' : boxed[f.name].text);
      const typed = f => Boolean(own(tool, f.name) && text(f).trim());
      for (const key of keys(tool)) {
        if (numbers(tool, key).some(f => f.takes)) continue;
        const fields = members(tool, key);
        const pair = paired(tool, key);
        const values = Object.fromEntries(fields.map(f => [f.name, { text: !pair || own(tool, f.name) ? text(f) : '' }]));
        const candidate = { tool: tool.id, from: tool.title, typed: true, n: latest(tool, fields), values };
        if (pair) {
          candidate.ages = Object.fromEntries(fields.map(f => [f.name, latest(tool, [f])]));
          candidate.typedFor = fields.map(f => (f.after ? own(tool, f.name)?.at : undefined)).find(Number.isFinite);
        }
        if (numbers(tool, key).filter(f => !f.after).some(typed)) (found[key] ??= []).push(candidate);
        else if (pair && numbers(tool, key).some(typed)) halves.push({ key, candidate, anchor: fields.find(f => !f.after).name });
      }
    }
    return { found, halves };
  }

  // The value offered to a tool: the latest typed, or else the one worked out by the tool typed in latest.
  function winner(candidates, tool, key, allowed = () => true) {
    let best;
    for (const c of candidates[key] ?? []) {
      if (c.tool === tool.id || !allowed(c)) continue;
      const better = !best || (c.typed !== best.typed ? c.typed
        : c.typed ? c.n >= best.n : c.mine > best.mine || (c.mine === best.mine && c.n >= best.n));
      if (better) best = c;
    }
    return best;
  }

  // What one box shows, and the age of the value where it is not the tool's own.
  function box(tool, field, candidates) {
    const ownText = () => ({ box: { text: own(tool, field.name)?.v ?? field.def ?? '' } });
    const key = field.share;
    if (!key) return ownText();
    const from = c => {
      const value = c.values[field.name];
      // A blank part of an offer is blank here too: this tool's own E or W does not complete another's figure.
      return {
        box: value?.text ? { ...value, from: c.from } : { text: '' }, source: c, age: ageOf(c, field.name),
        typedFor: field.after && value?.text ? c.typedFor : undefined,
      };
    };
    const follow = own(tool, followName(tool, field));
    if (follow) {
      const source = (candidates[key] ?? []).find(c => c.tool === follow.v);
      return source ? from(source) : { box: { text: field.options ? field.def ?? '' : '' } };
    }
    if (paired(tool, key)) {
      if (own(tool, field.name)) return { ...ownText(), typedFor: own(tool, field.name).at };
      if (!field.after) {
        // Beside a temperature of its own, the altitude comes from where there is one, not from another half.
        const half = members(tool, key).some(f => f.after && own(tool, f.name));
        const offer = winner(candidates, tool, key, c => !(half && c.half));
        return offer ? from(offer) : ownText();
      }
      const first = members(tool, key).find(f => f.name === field.after);
      // A typed altitude is not given a temperature from somewhere else.
      if (own(tool, first.name)) return { box: { text: '' }, withheld: true };
      const source = box(tool, first, candidates).source;
      return source ? from(source) : ownText();
    }
    let offer = owns(tool, key) ? undefined : winner(candidates, tool, key);
    // An offer with no number for this tool (a gust alone) does not undo a choice made here.
    if (offer && field.options && own(tool, field.name)
      && !numbers(tool, key).some(f => offer.values[f.name]?.text)) offer = undefined;
    return offer ? from(offer) : ownText();
  }

  const boxes = (tool, candidates) => Object.fromEntries(
    tool.fields.map(field => [field.name, box(tool, field, candidates).box]));

  // The values worked out from what `candidates` holds, one for each tool that can. A value that says which
  // boxes it is `of` is only as new as they are.
  function computedFrom(candidates, halves) {
    const found = {};
    for (const tool of tools.filter(t => t.provides)) {
      const mine = latest(tool, tool.fields);
      const n = Math.max(mine, ...tool.fields.map(f => box(tool, f, candidates).age ?? 0));
      for (const [key, values] of Object.entries(tool.provides(boxes(tool, candidates)))) {
        const ages = Object.fromEntries(Object.entries(values).filter(([, v]) => v.of)
          .map(([name, v]) => [name, latest(tool, tool.fields.filter(f => v.of.includes(f.name)))]));
        (found[key] ??= []).push({ tool: tool.id, from: tool.title, typed: false, values, n, mine, ages });
      }
    }
    // A half pair is completed with the altitude worked out for it, so that it offers what its tool shows.
    for (const { key, candidate, anchor } of halves) {
      const source = winner(candidates, { id: candidate.tool }, key, c => !c.half);
      if (source) {
        const age = ageOf(source, anchor);
        (found[key] ??= []).push({
          ...candidate, half: true, n: Math.max(candidate.n, age),
          values: { ...candidate.values, [anchor]: source.values[anchor] },
          ages: { ...candidate.ages, [anchor]: age },
        });
      }
    }
    // A temperature typed beside an altitude, for Planned Mach.
    for (const tool of tools) {
      for (const field of tool.fields.filter(f => f.cruise)) {
        const shown = boxes(tool, candidates);
        const altitude = figure(shown[field.after].text);
        const typed = own(tool, field.name);
        if (!typed || shown[field.name].from || !Number.isFinite(figure(typed.v))
          || tool.refuses?.(shown).includes(field.name) || !Number.isFinite(altitude)) continue;
        // The altitude it was typed for, where that is known, not one it has moved to since.
        const at = `at ${feet(typed.at ?? altitude)}`;
        (found.cruise ??= []).push({
          tool: tool.id, from: `${tool.title}, ${at}`, by: tool.title, at, typed: true, n: typed.n,
          values: { [field.name]: { text: typed.v } },
        });
      }
    }
    return found;
  }

  function candidates() {
    // One worked-out value can feed the next, so this is gone over until nothing changes; no tool is fed by
    // itself, so it cannot go round.
    let all = typedCandidates({}).found;
    for (let pass = 0; pass <= tools.length; pass += 1) {
      const { found: typed, halves } = typedCandidates(all);
      const next = computedFrom(all, halves);
      for (const [key, list] of Object.entries(typed)) next[key] = [...list, ...(next[key] ?? [])];
      const settled = JSON.stringify(next) === JSON.stringify(all);
      all = next;
      if (settled) break;
    }
    return all;
  }

  // Newer values than the ones shown, by the box each is told under. A typed box is never changed for them.
  function notes(tool, all) {
    const found = {};
    const done = new Set();
    for (const field of tool.fields) {
      if (!field.share) continue;
      const name = followName(tool, field);
      if (done.has(name)) continue;
      done.add(name);
      const pair = paired(tool, field.share);
      const fields = pair ? [field] : members(tool, field.share);
      const shown = Object.fromEntries(fields.map(f => [f.name, box(tool, f, all)]));
      const follow = own(tool, name);
      const source = fields.map(f => shown[f.name].source).find(Boolean);
      const typedHere = !follow && fields.some(f => !f.options && own(tool, f.name));
      // Between two worked-out values there is nothing to tell.
      const worked = !typedHere && source && !source.typed;
      let since = 0;
      const age = c => Math.max(...fields.map(f => ageOf(c, f.name)));
      if (follow) since = Math.max(follow.n, source?.typed ? age(source) : 0);
      else if (typedHere) since = latest(tool, fields);
      else if (source && fields.some(f => shown[f.name].box.text)) since = age(source);
      const complete = c => {
        const given = fields.filter(f => !f.options).map(f => [f, c.values[f.name]?.text ?? '']);
        // A wind that blows has to say where from.
        if (field.share === 'wind' && figure(c.values.windSpeed?.text ?? '') > 0 && !c.values.windDir?.text) return false;
        return given.some(([, t]) => t) && given.every(([f, t]) => (t ? Number.isFinite(figure(t)) : !f.needed));
      };
      const newest = (all[field.share] ?? [])
        // A half pair's altitude is another tool's, so it is not told as this one's.
        .filter(c => c.tool !== tool.id && c.tool !== follow?.v && !(worked && !c.typed) && !(c.half && pair && !field.after)
          && age(c) > since && complete(c))
        .sort((a, b) => age(b) - age(a))[0];
      if (!newest) continue;
      // Only what the source has a box for can differ: a wind from a tool with no gust is the same wind.
      const differs = f => f.name in newest.values && !same(shown[f.name].box.text, newest.values[f.name].text);
      const at = fields.filter(f => !f.options).find(differs) ?? (fields.some(differs) ? fields.find(f => !f.options) : null);
      if (!at) continue;
      // A temperature goes with an altitude.
      const altitude = at.after ? newest.typedFor ?? figure(newest.values[at.after]?.text ?? '') : NaN;
      const where = newest.at ?? (Number.isFinite(altitude) ? `at ${feet(altitude)}` : '');
      // Use takes the wind whole, so a gust typed here that the newer wind has not got goes with it.
      const lost = fields.some(f => f.name === 'gust' && own(tool, f.name)?.v.trim() && !newest.values.gust?.text);
      found[at.name] = {
        tool: newest.tool,
        text: `${newest.by ?? newest.from} now gives ${words(at, newest.values)}${where ? ` ${where}` : ''}`
          + `${lost ? '; the gust will be removed' : ''}`,
      };
    }
    return found;
  }

  // Said under a temperature once the altitude beside it is no longer the one it was typed for.
  function asides(tool, all) {
    const found = {};
    for (const field of tool.fields.filter(f => f.after)) {
      const first = members(tool, field.share).find(f => f.name === field.after);
      const altitude = figure(box(tool, first, all).box.text);
      const { typedFor, box: { text } } = box(tool, field, all);
      if (text.trim() && Number.isFinite(typedFor) && Number.isFinite(altitude) && Math.round(altitude) !== Math.round(typedFor)) {
        found[field.name] = `Temperature typed for ${feet(typedFor)}`;
      }
    }
    return found;
  }

  function view() {
    const all = candidates();
    return Object.fromEntries(tools.map(tool => {
      const fields = boxes(tool, all);
      return [tool.id, { fields, notes: notes(tool, all), asides: asides(tool, all), ...tool.compute(fields) }];
    }));
  }

  const find = (id, name) => {
    const tool = tools.find(t => t.id === id);
    return { tool, field: tool.fields.find(f => f.name === name) };
  };

  function set(id, name, text) {
    const { tool, field } = find(id, name);
    const n = ++seq;
    const beside = field.after ? figure(view()[id].fields[field.after].text) : NaN;
    if (field.share) {
      // Typing into an offered value makes the whole of it this tool's own, as shown: nothing typed here
      // earlier and no longer on the page comes back. The boxes of a pair are each their own.
      const whole = !paired(tool, field.share) && !owns(tool, field.share);
      const shown = whole ? view()[id].fields : null;
      delete entries[id]?.[followName(tool, field)];
      if (whole && (!field.options || numbers(tool, field.share).some(f => shown[f.name].text.trim()))) {
        for (const { name: other } of members(tool, field.share)) (entries[id] ??= {})[other] = { v: shown[other].text, n };
      }
    }
    (entries[id] ??= {})[name] = { v: text, n, ...(Number.isFinite(beside) ? { at: beside } : {}) };
    keep();
  }

  // Takes the newer value told under a box: the box then follows the tool it came from.
  function use(id, name) {
    const note = view()[id].notes[name];
    if (!note) return;
    const { tool, field } = find(id, name);
    const mine = paired(tool, field.share) ? [field] : members(tool, field.share);
    for (const f of mine) delete entries[id]?.[f.name];
    (entries[id] ??= {})[followName(tool, field)] = { v: note.tool, n: ++seq };
    keep();
  }

  return {
    view,
    set,
    use,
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
