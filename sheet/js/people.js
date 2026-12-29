// One person under several names. What was typed is never rewritten, and no flight or person is changed: a match is
// a record in the logbook's `deleted` list (see keep.js), which every version of the app keeps through a save and a
// merge, the newest of one ID winning.
//   {id: 'match:name:<key>', updated, removed, name, person}                  the name is this person's, everywhere
//   {id: 'match:flight:<flight ID>:<key>', updated, removed, name, person, flight}   and on this one flight
// `key` is the name with spaces evened out, in small letters; `person` an ID of `people`. A match taken off keeps its
// record, with removed: true. A flight's own beats the name's, which beats a person's own name.

import { nextUpdated } from './merge.js';
import { ROLES } from './model.js';

const squash = text => String(text ?? '').trim().replace(/\s+/g, ' ');
export const nameKey = text => squash(text).toLowerCase();

const PREFIX = 'match:';
const NOTHING = 'Nothing would change.';
const markId = (key, flight) => (flight === undefined ? `${PREFIX}name:${key}` : `${PREFIX}flight:${flight}:${key}`);

// A record this module can use, or one it wrote and has taken off.
export const isMatch = mark => String(mark?.id).startsWith(PREFIX)
  && typeof mark.name === 'string' && typeof mark.person === 'string';
// Whom a record says, or null for none or one taken off.
export const saidBy = mark => (mark && mark.removed !== true ? mark.person : null);

// A name as it can be typed into the passenger box, where a comma separates names: "Sample, Tam" is Tam Sample.
export function asWritten(name) {
  const parts = squash(name).split(',').map(squash).filter(Boolean);
  return parts.length === 2 ? `${parts[1]} ${parts[0]}` : parts.join(' ');
}

const oneWord = name => !/[\s,]/.test(squash(name));

// The one saved person that `text` names, however their name is turned, or null.
export function savedAs(people, text) {
  const key = nameKey(text);
  const found = people.filter(p => key && [nameKey(p.name), nameKey(asWritten(p.name))].includes(key));
  return found.length === 1 ? found[0] : null;
}

// The person a name stands for when it is correct as it is: the saved one of that name, also turned "Last, First",
// or else a new one, who never takes the ID of a person with another name. {id, name}
export function asItIs(people, text) {
  const name = squash(text);
  const key = nameKey(name);
  const have = people.find(p => nameKey(p.name) === key) ?? people.find(p => nameKey(asWritten(p.name)) === key);
  if (have) return { id: have.id, name: have.name };
  let id = `p:${key}`;
  for (let n = 2; people.some(p => p.id === id); n += 1) id = `p:${key} ${n}`;
  return { id, name };
}

// The names of a flight's passengers, each once, as written. The box reads a comma as separating names, so a stored
// entry holding several is read the same way.
export function passengerNames(flight) {
  const names = new Map();
  for (const entry of Array.isArray(flight.passengers) ? flight.passengers : []) {
    for (const part of String(entry).split(',')) {
      const name = squash(part);
      if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
    }
  }
  return [...names].map(([key, name]) => ({ key, name }));
}

const made = new WeakMap();

// Who a name is. `of(flight, name)` gives {person, how: 'flight' | 'name' | 'own'} or null. A logbook in hand is never
// changed, only replaced, so it is worked out once.
export function matcher(book) {
  let found = made.get(book);
  if (found) return found;
  const people = new Map(book.people.map(p => [p.id, p]));
  const own = new Map(); // key to person, or to null where two have the name
  for (const person of book.people) {
    for (const key of new Set([nameKey(person.name), nameKey(asWritten(person.name))])) {
      if (key) own.set(key, own.has(key) && own.get(key) !== person ? null : person);
    }
  }
  const names = new Map();
  const flights = new Map();
  for (const mark of book.deleted) {
    if (!isMatch(mark)) continue;
    // A full name whose match to its own person was undone no longer counts as theirs by itself.
    if (mark.removed === true && mark.flight === undefined && !oneWord(mark.name)
      && own.get(nameKey(mark.name))?.id === mark.person) own.set(nameKey(mark.name), null);
    const person = mark.removed !== true && people.get(mark.person);
    if (!person) continue;
    if (mark.flight === undefined) names.set(nameKey(mark.name), person);
    else flights.set(JSON.stringify([mark.flight, nameKey(mark.name)]), person);
  }
  const everywhere = key => (names.has(key) ? { person: names.get(key), how: 'name' }
    : own.get(key) ? { person: own.get(key), how: 'own' } : null);
  found = {
    people,
    own: key => own.get(key) ?? null,
    everywhere,
    of(flight, name) {
      const key = nameKey(name);
      const person = flights.size ? flights.get(JSON.stringify([flight.id, key])) : undefined;
      return person ? { person, how: 'flight' } : everywhere(key);
    },
  };
  made.set(book, found);
  return found;
}

// The passengers of a flight as shown: the full name of who is matched, each person once, with every other name that
// was written for them, and else as written.
export function matchFacts(flight, book) {
  const match = matcher(book);
  const shown = new Map(); // by person, or by the name of nobody
  for (const { key, name } of passengerNames(flight)) {
    const person = match.of(flight, name)?.person;
    const id = person ? person.id : ` ${key}`;
    if (!shown.has(id)) shown.set(id, { person, first: name, others: [] });
    if (person && ![nameKey(person.name), nameKey(asWritten(person.name))].includes(key)) shown.get(id).others.push(name);
  }
  return [...shown.values()].map(({ person, first, others }) => {
    if (!others.length) return first;
    return `${asWritten(person.name)} (written ${others.map(one => `“${one}”`).join(', ')})`;
  });
}

export const paxText = book => {
  const match = matcher(book);
  return flight => [...new Set(passengerNames(flight)
    .map(({ name }) => { const person = match.of(flight, name)?.person; return person ? asWritten(person.name) : name; }))]
    .join(', ');
};

// Who was aboard a flight, as a Map of key to label: 'id:<person ID>' or, for a name of nobody known, 'name:<key>'.
export function aboard(book, flight) {
  const match = matcher(book);
  const found = new Map();
  for (const role of Object.keys(ROLES)) {
    for (const id of flight[role] ?? []) {
      const person = match.people.get(id);
      if (person) found.set(`id:${id}`, person.name);
    }
  }
  const crew = (Array.isArray(flight.crew) ? flight.crew : []).map(one => squash(one?.name)).filter(Boolean)
    .map(name => ({ name }));
  for (const { name } of [...passengerNames(flight), ...crew]) {
    const person = match.of(flight, name)?.person;
    if (person) found.set(`id:${person.id}`, person.name);
    else found.set(`name:${nameKey(name)}`, name);
  }
  return found;
}

// Everyone aboard any flight, as [{key, label, count}] by label.
export function aboardList(book) {
  const found = new Map();
  for (const flight of book.flights) {
    for (const [key, label] of aboard(book, flight)) {
      const entry = found.get(key) ?? { key, label, count: 0 };
      entry.count += 1;
      found.set(key, entry);
    }
  }
  return [...found.values()].sort((a, b) => a.label.localeCompare(b.label));
}

// Whether a name on a flight needs nobody chosen: not one of nobody, nor only a saved person's one-word name, who may
// be someone with a full name.
export const settled = who => !!who && !(who.how === 'own' && oneWord(who.person.name));

// The passenger names still to be matched, the most flown first: those of nobody, and those that are only a saved
// person's one-word name, who may be someone with a full name. [{key, name, count, flights: [IDs], saved}]
export function unmatchedNames(book) {
  const match = matcher(book);
  const found = new Map();
  for (const flight of book.flights) {
    for (const { key, name } of passengerNames(flight)) {
      const who = match.of(flight, name);
      if (settled(who)) continue;
      const entry = found.get(key)
        ?? { key, name, count: 0, flights: [], saved: who?.person ?? null, written: new Map() };
      entry.written.set(name, (entry.written.get(name) ?? 0) + 1);
      entry.count += 1;
      entry.flights.push(flight.id);
      found.set(key, entry);
    }
  }
  // Spelled as most often written; the sort keeps the first of two equally often.
  return [...found.values()]
    .map(({ written, ...entry }) => ({ ...entry, name: [...written].sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// Whole names to choose from: saved people, and passenger names of more than one word that are nobody's yet.
function fullNames(book, entries) {
  const people = book.people.filter(p => !oneWord(p.name)).map(person => ({ name: person.name, person }));
  const loose = entries.filter(e => !e.saved && !oneWord(e.name)).map(e => ({ name: e.name, person: null }));
  return [...people, ...loose];
}

// Who a name of `unmatchedNames` may be, as [{name, person}]; person is null for one not saved yet. Only offered:
// nothing is matched unasked. `full` may be given, made by candidates(), where many names are asked about.
export const candidates = (book, entries) => fullNames(book, entries).map(one => {
  const words = nameKey(asWritten(one.name)).split(' ');
  return { ...one, words, whole: words.join(' ') };
});

export function suggestionsFor(book, entry, full = candidates(book, unmatchedNames(book)), limit = 3) {
  const key = nameKey(asWritten(entry.name));
  const [first] = key.split(' ');
  const short = !key.includes(' ');
  const rank = ({ words, whole, person }) => {
    if (whole === key) return person && person !== entry.saved ? 0 : null;
    if (!short) return null;
    if (words[0] === first) return 1;
    return first.length >= 3 && words[0].startsWith(first) ? 2 : null;
  };
  return full.map(one => ({ one, rank: rank(one.words ? one : { words: [], whole: '' }) }))
    .filter(found => found.rank !== null)
    .sort((a, b) => a.rank - b.rank || !a.one.person - !b.one.person || a.one.name.localeCompare(b.one.name))
    .slice(0, limit)
    .map(({ one: { name, person } }) => ({ name, person }));
}

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
export const flightCount = n => plural(n, 'flight');

// `book` with `changes` made, each {name, person, flights?} or {name, unmatch: true, flights?}; without `flights` it is
// the name itself. A person not in the book, {id, name}, is added with no role. Returns {problem}, or {book, lines,
// added}: a line is {name, to, count, kept, moved, saved}, where `to` is null for one taken off, `kept` counts the
// flights that keep their own assignment, `moved` names those it is taken from, and `saved` a saved person of that name.
export function planMatches(book, changes, now = new Date()) {
  const marks = new Map(book.deleted.filter(isMatch).map(mark => [mark.id, mark]));
  const match = matcher(book);
  const people = new Map(match.people);
  const added = [];
  const flightsById = new Map(book.flights.map(f => [f.id, f]));
  const onFlights = new Map(); // key to the IDs of the flights with that name
  for (const flight of book.flights) {
    for (const { key } of passengerNames(flight)) {
      if (!onFlights.has(key)) onFlights.set(key, []);
      onFlights.get(key).push(flight.id);
    }
  }
  const set = new Map();
  const lines = [];
  const whole = []; // the lines of names, counted once every record is made
  for (const { name: typed, person, flights, unmatch } of changes) {
    const name = squash(typed);
    const key = nameKey(name);
    if (!key) return { problem: 'There is no name to match.' };
    let target = null;
    if (!unmatch) {
      target = people.get(person?.id);
      if (!target) {
        if (!person?.id || !squash(person.name)) return { problem: `Choose who “${name}” is.` };
        const gone = book.deleted.find(d => d.id === person.id)?.updated;
        target = {
          id: person.id, name: squash(person.name), student: false, instructor: false, safetyPilot: false,
          source: 'app', updated: nextUpdated(gone, now),
        };
        people.set(target.id, target);
        added.push(target);
      }
      const holder = match.own(key);
      if (!flights && holder && holder.id !== target.id && !oneWord(holder.name)) {
        return { problem: `“${name}” is the name of ${holder.name}, so it cannot be listed for ${target.name}. Use “Different people on different flights…” instead.` };
      }
    }
    const from = new Set();
    const line = { name, to: target?.name ?? null, count: 0, kept: 0, moved: [], saved: null };
    const put = flight => {
      const id = markId(key, flight);
      const old = marks.get(id);
      const had = saidBy(old);
      if (unmatch && had === null) return false;
      if (!unmatch && had === target.id) return true;
      if (had !== null && people.has(had)) from.add(people.get(had).name);
      set.set(id, {
        id, updated: nextUpdated(old?.updated, now), removed: !!unmatch, name: old?.name ?? name,
        person: target?.id ?? old.person, ...(flight !== undefined && { flight }),
      });
      return true;
    };
    if (flights) {
      for (const id of flights) {
        const flight = flightsById.get(id);
        if (!flight) continue;
        const before = match.of(flight, name);
        if (put(id)) line.count += 1;
        if (!unmatch && before && before.person.id !== target.id && before.how !== 'flight') from.add(before.person.name);
      }
    } else {
      put(undefined);
      const holder = match.own(key);
      if (!unmatch && holder && holder.id !== target.id) line.saved = holder.name;
      whole.push([line, key]);
    }
    line.moved = [...from].filter(one => one !== line.to).sort();
    lines.push(line);
  }
  for (const { name, flights, unmatch, person } of changes) {
    const holder = !flights && !unmatch && added.find(p => nameKey(p.name) === nameKey(name));
    if (holder && holder.id !== person.id && !oneWord(holder.name)) {
      return { problem: `“${squash(name)}” is the name of ${holder.name}, who is being added. Use “Different people on different flights…” instead.` };
    }
  }
  for (const [line, key] of whole) {
    for (const id of onFlights.get(key) ?? []) {
      const own = set.get(markId(key, id)) ?? marks.get(markId(key, id));
      if (saidBy(own) !== null && people.has(own.person)) line.kept += 1;
      else line.count += 1;
    }
  }
  if (!set.size && !added.length) return { problem: NOTHING };
  return {
    lines, added,
    book: {
      ...book,
      ...(added.length && { people: [...book.people, ...added] }),
      deleted: [...book.deleted.filter(d => !set.has(d.id)), ...set.values()],
    },
  };
}

// What is matched now, to people in the book: [{name, key, person, flights, count}], `flights` the IDs for matches of
// single flights, one line for each name and person, and undefined for a name listed.
export function matchedList(book) {
  const match = matcher(book);
  const flights = new Map(book.flights.map(f => [f.id, f]));
  const uses = new Map(); // how many flights go by the name itself
  for (const flight of book.flights) {
    for (const { key, name } of passengerNames(flight)) {
      if (match.of(flight, name)?.how === 'name') uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }
  const found = new Map();
  for (const mark of book.deleted) {
    const person = isMatch(mark) && mark.removed !== true && match.people.get(mark.person);
    if (!person) continue;
    const key = nameKey(mark.name);
    const whole = mark.flight === undefined;
    const id = JSON.stringify([key, person.id, whole]);
    const entry = found.get(id) ?? { name: mark.name, key, person, flights: whole ? undefined : [], count: whole ? uses.get(key) ?? 0 : 0 };
    // One of a flight that is gone, or no longer has the name, waits unused.
    const flight = !whole && flights.get(mark.flight);
    if (flight && passengerNames(flight).some(one => one.key === key)) {
      entry.flights.push(mark.flight);
      entry.count += 1;
    }
    if (whole || entry.flights.length) found.set(id, entry);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || !!a.flights - !!b.flights
    || a.person.name.localeCompare(b.person.name));
}

// The full names of saved people that are listed for somebody else, as happens when such a person is added, or comes
// in by a merge, after the match: [{name, holder, person}]. A one-word name may be matched so on purpose.
export function shadowed(book) {
  const people = new Map(book.people.map(p => [p.id, p]));
  const holders = new Map();
  for (const person of book.people) {
    if (oneWord(person.name)) continue;
    for (const key of [nameKey(person.name), nameKey(asWritten(person.name))]) {
      if (!holders.has(key)) holders.set(key, []);
      holders.get(key).push(person);
    }
  }
  return book.deleted.flatMap(mark => {
    const person = isMatch(mark) && mark.removed !== true && mark.flight === undefined && people.get(mark.person);
    const found = person ? holders.get(nameKey(mark.name)) : undefined;
    return found && !found.includes(person) ? [{ name: mark.name, holder: found[0], person }] : [];
  });
}

// Who the name counts as in `book`, on the flights `ids` or else wherever no flight says otherwise, in words: a name,
// 'unmatched', or each with its number of flights.
export function countsAs(book, name, ids) {
  const match = matcher(book);
  const key = nameKey(name);
  if (!ids) return match.everywhere(key)?.person.name ?? 'unmatched';
  const wanted = new Set(ids);
  const found = new Map();
  for (const flight of book.flights) {
    if (!wanted.has(flight.id)) continue;
    const who = match.of(flight, name)?.person.name ?? 'unmatched';
    found.set(who, (found.get(who) ?? 0) + 1);
  }
  if (found.size < 2) return found.keys().next().value ?? 'unmatched';
  return [...found].map(([who, n]) => `${who} on ${flightCount(n)}`).join(', ');
}

// What a name counts as after a match to `from` is taken off, where it may be a saved person's own name.
export const afterOff = (from, still) => (still === from ? `${still}, as the saved name` : still);

// What `next` says of names otherwise than `book` did, as [{name, whole, from, to, ids}], one for each name and pair
// of people; `from` and `to` are IDs or null. `ids` are those of the records, and `flights` those of the flights.
export function matchChanges(book, next) {
  const [was, is] = [book, next].map(one => new Map(one.deleted.filter(isMatch).map(mark => [mark.id, mark])));
  const found = new Map();
  for (const id of new Set([...was.keys(), ...is.keys()])) {
    const [from, to] = [saidBy(was.get(id)), saidBy(is.get(id))];
    if (from === to) continue;
    const mark = is.get(id) ?? was.get(id);
    const whole = mark.flight === undefined;
    const group = JSON.stringify([nameKey(mark.name), whole, from, to]);
    if (!found.has(group)) found.set(group, { group, name: mark.name, whole, from, to, ids: [], flights: whole ? undefined : [] });
    found.get(group).ids.push(id);
    if (!whole) found.get(group).flights.push(mark.flight);
  }
  return [...found.values()];
}

// ---- A person for each flight of one name ----
// `picks` is a Map of flight ID to the person chosen there, {id, name}, or to null where the stored one is to be taken
// off. A flight not in it stays as it is.

// The ID of the person stored for the name on this flight itself, or null. One who is not in the book counts as none.
function storedOn(book, key, flight) {
  const made = matcher(book);
  made.marks ??= new Map(book.deleted.filter(isMatch).map(mark => [mark.id, mark]));
  const id = saidBy(made.marks.get(markId(key, flight)));
  return made.people.has(id) ? id : null;
}

// {id, stored}: the person who will have this flight, as far as a choice for the flight itself says, and the stored one.
export function flightChoice(book, name, picks, flight) {
  const stored = storedOn(book, nameKey(name), flight);
  return { id: picks.has(flight) ? picks.get(flight)?.id ?? null : stored, stored };
}

// Takes a press on a person's button for a flight into `picks`. Pressing the chosen one again clears it.
export function flightPicked(book, name, picks, flight, record) {
  const { id, stored } = flightChoice(book, name, picks, flight);
  if (id === record.id && record.id === stored) picks.set(flight, null);
  else if (id === record.id || record.id === stored) picks.delete(flight);
  else picks.set(flight, record);
}

// The picks that would change something, as changes for planMatches(): one for each person, and one for what is cleared.
export function flightChanges(book, name, picks) {
  const key = nameKey(name);
  const has = new Set(book.flights.filter(f => passengerNames(f).some(one => one.key === key)).map(f => f.id));
  const people = new Map();
  const off = [];
  for (const [flight, person] of picks) {
    const stored = storedOn(book, key, flight);
    if (!has.has(flight) || (person?.id ?? null) === stored) continue;
    if (!person) off.push(flight);
    else if (people.has(person.id)) people.get(person.id).flights.push(flight);
    else people.set(person.id, { name, person, flights: [flight] });
  }
  return [...people.values(), ...(off.length ? [{ name, unmatch: true, flights: off }] : [])];
}

// Who may be on the flights of a name, as [{name, person}]: the suggestions of the names list, and whoever has one of
// its flights already.
export function likelyFor(book, name, full) {
  const key = nameKey(name);
  const match = matcher(book);
  const who = match.everywhere(key);
  const found = suggestionsFor(book, { name, saved: who?.how === 'own' ? who.person : null }, full);
  for (const flight of book.flights) {
    const id = passengerNames(flight).some(one => one.key === key) ? storedOn(book, key, flight.id) : null;
    const person = id && match.people.get(id);
    if (person && !found.some(one => one.person?.id === id)) found.push({ name: person.name, person });
  }
  return found;
}

// ---- A choice made on a flight itself ----
// A pick is {name, person} with person {id, name}, or {name, unmatch: true} to take the flight's own choice off.

const isPick = one => typeof one?.name === 'string'
  && (one.unmatch === true || (typeof one.person?.id === 'string' && typeof one.person.name === 'string'));

// The picks kept as text with a half-typed flight.
export function readPicks(text) {
  try {
    const picks = JSON.parse(text);
    return Array.isArray(picks) && picks.every(isPick) ? picks : [];
  } catch {
    return [];
  }
}

// `book` with the picks of one flight stored, those for names it no longer has left out: {book}, or {problem}.
export function planPicks(book, flightId, picks, now = new Date()) {
  const flight = book.flights.find(f => f.id === flightId);
  const has = new Set(flight ? passengerNames(flight).map(one => one.key) : []);
  const changes = picks.filter(one => has.has(nameKey(one.name))).map(one => ({ ...one, flights: [flightId] }));
  if (!changes.length) return { book };
  const plan = planMatches(book, changes, now);
  if (plan.problem === NOTHING) return { book };
  return plan.problem ? { problem: plan.problem } : { book: plan.book };
}

// The names whose stored answer on the flight is no longer the one a pick was made from, `was`, as when another tab
// has chosen since. A pick that asks for what is now stored is not one. `passengers` is what the flight is to hold.
export function stalePicks(book, flightId, picks, passengers) {
  const has = new Set(passengerNames({ passengers: [passengers] }).map(one => one.key));
  const match = matcher(book);
  return picks.filter(one => {
    if (one.was === undefined || !has.has(nameKey(one.name))) return false;
    const stored = match.of({ id: flightId }, one.name)?.person.id ?? null;
    return stored !== one.was && stored !== one.person?.id;
  }).map(one => one.name);
}

// On how many other flights a passenger name counts as someone else in `next` than in `book`.
export function countedElsewhere(book, next, flightId) {
  const [was, is] = [matcher(book), matcher(next)];
  return book.flights.filter(f => f.id !== flightId
    && passengerNames(f).some(({ name }) => was.of(f, name)?.person.id !== is.of(f, name)?.person.id)).length;
}

// All that a choice on a flight does, to tell whether it is still what the pilot was shown.
export function pickOutcome(book, next, flightId) {
  const match = matcher(next);
  const flight = next.flights.find(f => f.id === flightId);
  return JSON.stringify([
    flight && passengerNames(flight).map(({ key, name }) => [key, match.of(flight, name)?.person.id ?? null]),
    countedElsewhere(book, next, flightId),
    next.people.filter(p => !book.people.some(b => b.id === p.id)).map(p => [p.id, p.name]),
  ]);
}
