// People and names: passenger names still to be matched to a person, the flights of one name each given their own
// person, and what is matched now. Matches are collected, shown with their counts, and only then stored. What was typed
// is never rewritten: see people.js.

import { el, dialog, ask, field, textInput } from './dom.js';
import {
  nameKey, passengerNames, matcher, aboard, aboardList, unmatchedNames, candidates, suggestionsFor, planMatches,
  matchedList, flightCount, asWritten, savedAs, shadowed, countsAs, asItIs, flightChoice, flightPicked, flightChanges,
  likelyFor, settled,
} from '../people.js';
import { makePerson } from '../flightform.js';
import { openFlightContext } from './flightcontext.js';
import { dateText } from '../view.js';

const PAGE = 50;
const FLIGHT_PAGE = 100;

// Kept while the pilot visits other pages. Nothing here is stored until confirmed.
let staged = []; // changes for planMatches(), each a whole name
// By name key: {name, picks, offered}, the person chosen for each flight (see people.js) and those with a button.
const chosenFlights = new Map();
let choosing = null;
let query = '';
let limit = PAGE;
let matchedLimit = PAGE;
let said = '';

export function resetPage() {
  staged = [];
  chosenFlights.clear();
  choosing = null;
  query = '';
  limit = PAGE;
  matchedLimit = PAGE;
  said = '';
}

export const hasStaged = () => staged.length > 0 || [...chosenFlights.values()].some(one => one.picks.size > 0);

const plural = (n, word) => `${n.toLocaleString('en-US')} ${n === 1 ? word : `${word}s`}`;
const button = (label, onclick, attrs = {}) => el('button', { type: 'button', class: 'button', onclick, ...attrs }, label);

// The people of the book, those waiting to be added, and those with a button on the flights of a name.
const known = (book, offered = []) => [...book.people, ...[...staged.map(one => one.person), ...offered]
  .filter((p, i, all) => !book.people.some(b => b.id === p.id) && all.findIndex(o => o.id === p.id) === i)];

// A saved person, or the record that a new one will have.
const personFor = (book, name, offered) => makePerson(name, known(book, offered)).record;

function stage(change) {
  const key = nameKey(change.name);
  staged = staged.filter(one => nameKey(one.name) !== key);
  staged.push(change);
}

// Asks who a name is: someone saved, a full name already written, or a new person.
export async function askWho(book, name, full, offered = [], title = `Who is “${name}”?`) {
  const input = textInput('match-person', { list: 'match-people' });
  // As the passenger box would have them, so that "Sample, Tam" is picked as Tam Sample and not added again.
  const names = new Map([...known(book, offered).map(p => p.name), ...full.map(one => one.name)].map(one => [asWritten(one), one]));
  names.delete(asWritten(name));
  const list = el('datalist', { id: 'match-people' }, [...names].sort(([a], [b]) => a.localeCompare(b))
    .map(([value, stored]) => el('option', { value }, stored)));
  const record = await ask(title, [
    field('Full name: choose one or type a new one', input), list,
  ], () => {
    const saved = savedAs(known(book, offered), input.value);
    return saved ? { record: { id: saved.id, name: saved.name } } : makePerson(input.value, known(book, offered));
  }, { action: 'Use this person' });
  return record?.id ? record : null;
}

const told = plan => JSON.stringify([plan.lines, plan.added.map(p => [p.id, p.name])]);

const lineText = line => [
  `“${line.name}” ${nameKey(line.name) === nameKey(line.to) ? 'is correct as it is' : `is ${line.to}`}: ${flightCount(line.count)}.`,
  line.kept > 0 && ` ${flightCount(line.kept)} ${line.kept === 1 ? 'keeps its' : 'keep their'} own assignment.`,
  line.moved.length > 0 && ` Taken from ${line.moved.join(', ')}.`,
  line.saved && ` The saved person “${line.saved}” stays, with any flights that have them as instructor, student or safety pilot.`,
].filter(Boolean).join('');

async function review(ctx, done) {
  const changes = staged;
  const plan = planMatches(ctx.book, changes);
  if (plan.problem) {
    await dialog({ title: 'Not matched', body: el('p', {}, plan.problem), actions: [['Back', null]] });
    return;
  }
  const yes = await dialog({
    title: `Match ${plural(plan.lines.length, 'name')}?`,
    fromTop: true,
    body: [
      el('ul', { 'data-list': 'plan' }, plan.lines.map(line => el('li', {}, lineText(line)))),
      plan.added.length > 0 && el('p', {}, `New in your people: ${plan.added.map(p => p.name).join('; ')}.`),
      el('p', { class: 'note' }, 'Your flights are not rewritten. You can undo this under the unsaved changes until you save, '
        + 'and undo a match here at any time.'),
    ],
    actions: [['Cancel', null], ['Match', true, 'button primary']],
  });
  if (!yes) return;
  const kept = await ctx.commit(latest => {
    const now = planMatches(latest, changes);
    if (now.problem || told(now) !== told(plan)) {
      throw new Error('The logbook changed while this was open, so nothing was matched. Check it again.');
    }
    return now.book;
  });
  if (!kept) return;
  staged = staged.filter(one => !changes.includes(one));
  said = `Matched ${plural(plan.lines.length, 'name')}.`;
  done();
}

async function unmatch(ctx, entry, done) {
  const on = entry.flights ? ` on ${flightCount(entry.count)}` : '';
  const change = { name: entry.name, unmatch: true, flights: entry.flights };
  const after = planMatches(ctx.book, [change]).book;
  const still = after ? countsAs(after, entry.name, entry.flights) : 'unmatched';
  // A saved person's one-word name goes on counting as theirs, so it is only listed again.
  const outcome = still === entry.person.name
    ? `“${entry.name}”${on} goes back under Names not yet matched. Until you choose, it still counts as the saved person ${still}.`
    : `“${entry.name}”${on} will no longer count as ${entry.person.name}. `
      + (still === 'unmatched' ? 'It will not be matched to anyone.' : `It will then count as: ${still}.`);
  const yes = await dialog({
    title: `Undo the match of “${entry.name}”?`,
    body: [
      el('p', {}, outcome),
      el('p', {}, `${entry.person.name} stays in your people, and your flights are not changed.`),
    ],
    actions: [['Keep it', null], ['Undo this match', true, 'button primary']],
  });
  if (!yes) return;
  const kept = await ctx.commit(latest => planMatches(latest, [change]).book ?? null);
  if (!kept) return;
  said = `Undid the match of “${entry.name}”.`;
  done();
}

// ---- A person for each flight ----

function choose(name, done) {
  choosing = { name, key: nameKey(name), from: '', to: '', with: '', limit: FLIGHT_PAGE };
  done();
  window.scrollTo(0, 0);
  document.getElementById('people-title')?.focus({ preventScroll: true });
}

function choicesFor(name) {
  const key = nameKey(name);
  if (!chosenFlights.has(key)) chosenFlights.set(key, { name, picks: new Map(), offered: new Map() });
  return chosenFlights.get(key);
}

const changedFlights = (book, { name, picks }) => flightChanges(book, name, picks).reduce((sum, one) => sum + one.flights.length, 0);

const flightText = (flight, tails) => `${dateText(flight.date)}, ${tails.get(flight.aircraftId) ?? 'Unknown aircraft'}, ${flight.from || '?'} to ${flight.to || '?'}`;

// The book with all that is chosen and not yet stored, as far as it can be matched.
function pendingBook(book) {
  const picked = [...chosenFlights.values()].flatMap(one => flightChanges(book, one.name, one.picks));
  return planMatches(book, [...staged, ...picked]).book ?? planMatches(book, picked).book ?? book;
}

// A flight's line, which opens the flight and those around it.
const flightButton = (book, flight, tails, extra = {}) => {
  const node = button(flightText(flight, tails), () => openFlightContext({
    book, view: () => pendingBook(book), flightId: flight.id, opener: node, ...extra,
  }), { class: 'row-link', 'data-context': flight.id, 'aria-haspopup': 'dialog' });
  return node;
};

// Shows what is chosen, a list of flights for each person, and stores it if confirmed.
async function reviewFlights(ctx, name, done) {
  const { picks } = choicesFor(name);
  const { book } = ctx;
  const changes = flightChanges(book, name, picks);
  const plan = planMatches(book, changes);
  if (plan.problem) {
    await dialog({ title: 'Not stored', body: el('p', {}, plan.problem), actions: [['Back', null]] });
    return;
  }
  const n = changes.reduce((sum, one) => sum + one.flights.length, 0);
  const tails = new Map(book.aircraft.map(a => [a.id, a.tail]));
  const flights = new Map(book.flights.map(f => [f.id, f]));
  const after = matcher(plan.book);
  const group = ({ person, unmatch, flights: ids }, line) => {
    const then = unmatch && countsAs(plan.book, name, ids);
    const items = el('ul', {}, ids.map(id => flights.get(id)).sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .map(f => el('li', {}, flightButton(book, f, tails))));
    return [
      el('h3', {}, `${unmatch ? 'Cleared' : after.people.get(person.id).name}: ${flightCount(ids.length)}`),
      unmatch && el('p', {}, then === 'unmatched' ? 'These will not be matched to anyone.' : `These will then count as: ${then}.`),
      !unmatch && line.moved.length > 0 && el('p', {}, `Taken from ${line.moved.join(', ')}.`),
      ids.length > 10 ? el('details', {}, el('summary', {}, `Show the ${ids.length} flights`), items) : items,
    ];
  };
  const yes = await dialog({
    title: `Store who was on ${flightCount(n)} of “${name}”?`,
    fromTop: true,
    body: [
      el('div', { 'data-list': 'plan' }, changes.map((change, i) => group(change, plan.lines[i]))),
      plan.added.length > 0 && el('p', {}, `New in your people: ${plan.added.map(p => p.name).join('; ')}.`),
      el('p', { class: 'note' }, 'Your flights are not rewritten. You can undo this under the unsaved changes until you save.'),
    ],
    actions: [['Cancel', null], ['Store', true, 'button primary']],
  });
  if (!yes) return;
  const kept = await ctx.commit(latest => {
    const now = planMatches(latest, flightChanges(latest, name, picks));
    if (now.problem || told(now) !== told(plan)) {
      throw new Error('The logbook changed while this was open, so nothing was stored. Check it again.');
    }
    return now.book;
  });
  if (!kept) return;
  chosenFlights.delete(nameKey(name));
  choosing = null;
  said = `Stored who was on ${flightCount(n)} of “${name}”.`;
  done();
}

function choosePage(ctx, done) {
  const { book } = ctx;
  const state = choosing;
  const mine = choicesFor(state.name);
  // As it will be once what is collected is matched, so that "also aboard" finds those too.
  const view = (staged.length && planMatches(book, staged).book) || book;
  const match = matcher(book);
  const tails = new Map(book.aircraft.map(a => [a.id, a.tail]));
  const flights = book.flights.filter(f => passengerNames(f).some(one => one.key === state.key))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const rows = flights.map(flight => {
    const who = match.of(flight, state.name);
    const self = who ? `id:${who.person.id}` : `name:${state.key}`;
    const all = aboard(view, flight);
    return { flight, who, all, others: [...all].filter(([key]) => key !== self).map(([, label]) => label) };
  });
  const inOthers = new Set(rows.flatMap(row => [...row.all.keys()]));
  const options = aboardList(view).filter(one => inOthers.has(one.key) && one.key !== `name:${state.key}`);
  if (!options.some(one => one.key === state.with)) state.with = '';
  const shownRows = () => rows.filter(({ flight, all }) => (!state.from || flight.date >= state.from)
    && (!state.to || flight.date <= state.to) && (!state.with || all.has(state.with)));

  // Who has a button on every row: the likely ones, then anyone else chosen here.
  const full = candidates(book, unmatchedNames(book));
  const offer = ({ id, name }) => {
    if (!mine.offered.has(id)) mine.offered.set(id, { id, name });
    return mine.offered.get(id);
  };
  for (const { name, person } of likelyFor(book, state.name, full)) offer(person ?? personFor(book, name, [...mine.offered.values()]));
  const isNew = id => !book.people.some(p => p.id === id);

  const everywhere = match.everywhere(state.key)?.person.name ?? null;
  const unassigned = row => !settled(row.who) && !mine.picks.has(row.flight.id);
  const list = el('ul', { class: 'people-flights' });
  const count = el('p', { class: 'count', role: 'status' });
  const more = el('div', {});
  const waiting = el('p', { class: 'staged', role: 'status' });
  const drawn = new Map(); // flight ID to {row, item, note, buttons, other, actions}
  let copy = null; // the same controls, for the flight shown in context
  const controlled = () => [...drawn.values(), ...(copy ? [copy] : [])];
  const repaint = id => controlled().filter(one => one.row.flight.id === id).forEach(paint);
  // After a choice, also one made in the window over the page.
  function chose(one) {
    repaint(one.row.flight.id);
    tally();
    one.changed?.();
    // The page was drawn again behind the window.
    if (!list.isConnected) done();
  }

  function paint({ row, note, buttons }) {
    const { flight, who, others } = row;
    const { id } = flightChoice(book, state.name, mine.picks, flight.id);
    for (const [person, node] of buttons) node.setAttribute('aria-pressed', String(person === id));
    const cleared = mine.picks.get(flight.id) === null;
    note.textContent = [others.length ? `With ${others.join(', ')}.` : 'Nobody else named.',
      who && (!settled(who) ? `Not yet matched; counts as the saved person ${who.person.name}.`
        : who.how === 'flight' ? `Now ${who.person.name}.` : `Now ${who.person.name}, from the name.`),
      cleared && `To be cleared${everywhere ? `: then ${everywhere}, from the name` : ''}.`].filter(Boolean).join(' ');
  }

  // The counts, not the rows.
  const bulk = button('', () => setRest(), { 'data-action': 'set-rest' });
  const confirm = button('', () => reviewFlights(ctx, state.name, done), { class: 'button primary', 'data-action': 'confirm-flights' });
  const clear = button('Clear choices', () => {
    mine.picks.clear();
    for (const one of drawn.values()) paint(one);
    tally();
    bulk.focus({ preventScroll: true });
  }, { 'data-action': 'clear-choices' });
  function tally() {
    const shown = shownRows();
    const rest = shown.filter(unassigned).length;
    const n = changedFlights(book, mine);
    count.textContent = `${flightCount(shown.length)} shown of ${rows.length}.`;
    bulk.textContent = `Set all ${rest} unassigned to…`;
    bulk.disabled = !rest;
    waiting.textContent = n ? `${flightCount(n)} chosen, not yet stored.` : 'Nothing chosen yet.';
    confirm.textContent = `Check and confirm ${flightCount(n)}`;
    confirm.disabled = !n;
    clear.disabled = !mine.picks.size;
  }

  const personButton = (one, person) => {
    const { flight } = one.row;
    const node = button(`${person.name}${isNew(person.id) ? ' (new)' : ''}`, () => {
      flightPicked(book, state.name, mine.picks, flight.id, person);
      chose(one);
    }, { 'data-person': person.id, 'aria-label': `${person.name} for ${flightText(flight, tails)}` });
    one.buttons.set(person.id, node);
    return node;
  };

  // A new person gets a button on every row drawn, and the row acted on stays where it was on the screen.
  function add(record, from) {
    const top = from?.getBoundingClientRect().top;
    const person = offer(record);
    for (const one of controlled()) {
      if (!one.buttons.has(person.id)) one.other.before(personButton(one, person));
    }
    if (from) window.scrollBy(0, from.getBoundingClientRect().top - top);
    return person;
  }

  async function other(one) {
    const { flight } = one.row;
    const record = await askWho(book, state.name, full, [...mine.offered.values()]);
    if (!record) return;
    const person = add(record, drawn.get(flight.id)?.item);
    if (flightChoice(book, state.name, mine.picks, flight.id).id !== person.id) {
      flightPicked(book, state.name, mine.picks, flight.id, person);
    }
    chose(one);
    // The window may have been shut behind the question, and the button is then only on the row.
    (copy === one || drawn.get(flight.id) === one ? one : drawn.get(flight.id))?.buttons.get(person.id)
      ?.focus({ preventScroll: true });
  }

  async function setRest() {
    const record = await askWho(book, state.name, full, [...mine.offered.values()], `Who is “${state.name}” on the rest?`);
    if (!record) return;
    const rest = shownRows().filter(unassigned);
    const person = add(record);
    for (const { flight } of rest) flightPicked(book, state.name, mine.picks, flight.id, person);
    for (const one of drawn.values()) paint(one);
    tally();
    confirm.focus({ preventScroll: true });
  }

  function controls(row) {
    const { flight } = row;
    const one = { row, note: el('span', { class: 'note' }), buttons: new Map() };
    one.other = button('Other…', () => other(one), { 'data-action': 'other', 'aria-label': `Other person for ${flightText(flight, tails)}` });
    one.actions = el('div', { class: 'people-actions', role: 'group', 'aria-label': `Who, on ${flightText(flight, tails)}` }, one.other);
    for (const person of mine.offered.values()) one.other.before(personButton(one, person));
    paint(one);
    return one;
  }

  function item(row) {
    const { flight } = row;
    const one = controls(row);
    const line = flightButton(book, flight, tails, {
      control: changed => {
        copy = controls(row);
        copy.changed = changed;
        return [el('p', {}, `Who is “${state.name}” here?`, copy.note), copy.actions];
      },
      onClose: () => { copy = null; },
    });
    one.item = el('li', { 'data-flight': flight.id }, el('p', {}, line, one.note), one.actions);
    drawn.set(flight.id, one);
    return one.item;
  }

  // Appends what is not there yet, so that the rows that are stay put.
  function extend() {
    const shown = shownRows();
    list.append(...shown.slice(list.childElementCount, state.limit).map(item));
    more.replaceChildren(...shown.length > state.limit ? [button(`Show more (${shown.length - state.limit})`, () => {
      const next = state.limit;
      state.limit += FLIGHT_PAGE;
      extend();
      list.children[next]?.querySelector('button')?.focus({ preventScroll: true });
    }, { 'data-action': 'more-flights' })] : []);
  }
  function draw() {
    drawn.clear();
    list.replaceChildren();
    extend();
    tally();
  }

  const bound = (key, node, event) => {
    node.value = state[key];
    node.addEventListener(event, () => {
      state[key] = node.value;
      state.limit = FLIGHT_PAGE;
      draw();
    });
    return node;
  };
  draw();
  return el('section', { class: 'pilot people-page', 'aria-labelledby': 'people-title' },
    el('div', { class: 'section-head' },
      el('h2', { id: 'people-title', tabindex: '-1' }, `Which flights of “${state.name}”?`),
      button('Back to names', () => {
        choosing = null;
        done();
      }, { 'data-action': 'back-names' })),
    el('p', {}, 'Choose a person on each flight, then check and confirm. Press a chosen one again to clear it. Flights you '
      + 'leave alone stay as they are.'),
    el('div', { class: 'fields' },
      field('From date', bound('from', el('input', { type: 'date', name: 'people-from' }), 'input')),
      field('To date', bound('to', el('input', { type: 'date', name: 'people-to' }), 'input')),
      field('Also aboard', bound('with', el('select', { name: 'people-with' }, el('option', { value: '' }, 'Anyone or nobody'),
        options.map(one => el('option', { value: one.key }, one.label))), 'change'))),
    el('div', { class: 'people-actions' }, bulk, clear),
    count, list, more,
    el('div', { class: 'people-bar' }, waiting, confirm));
}

// ---- The names ----

function namesPage(ctx, done) {
  const { book } = ctx;
  const entries = unmatchedNames(book);
  const full = candidates(book, entries);
  const matched = matchedList(book);
  const clashes = new Map(shadowed(book).map(one => [nameKey(one.name), one.holder]));
  const list = el('ul', { class: 'people-names' });
  const more = el('div', {});
  const matchedBox = el('ul', { class: 'people-names', 'data-list': 'matched' });
  const matchedMore = el('div', {});
  const wanted = () => query.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (...texts) => wanted().every(word => texts.join(' ').toLowerCase().includes(word));

  const chosen = (change, redraw) => el('p', { class: 'staged' },
    `Waiting: ${change.person.name} `,
    button('Clear', () => {
      staged = staged.filter(one => one !== change);
      done();
      redraw?.();
    }, { 'aria-label': `Clear the choice of ${change.person.name} for ${change.name}` }));

  // The row acted on keeps the focus when the page is drawn again.
  const act = (key, change) => {
    stage(change);
    said = '';
    done();
    document.querySelector(`[data-name="${CSS.escape(key)}"] button`)?.focus({ preventScroll: true });
  };

  function item(entry) {
    const mine = staged.filter(one => nameKey(one.name) === entry.key);
    const [whole] = mine;
    const itself = asItIs(known(book), entry.name);
    return el('li', { 'data-name': entry.key },
      el('p', {}, el('strong', {}, entry.name), ` ${flightCount(entry.count)}`,
        entry.saved && el('span', { class: 'note' }, ' Saved as a person by this one word.')),
      mine.map(change => chosen(change)),
      el('div', { class: 'people-actions' },
        !whole && button('Correct as it is', () => act(entry.key, { name: entry.name, person: itself }),
          { 'data-action': 'accept', 'aria-label': `Correct as it is: ${entry.name}` }),
        // A suggestion of the person that button gives would do the same, so it is left out.
        !whole && suggestionsFor(book, entry, full).filter(one => one.person?.id !== itself.id).map(({ name, person }) => button(`This is ${name}${person ? '' : ' (new person)'}`,
          () => act(entry.key, { name: entry.name, person: person ?? personFor(book, name) }),
          { 'data-suggestion': name })),
        button(whole ? 'Change person…' : 'Someone else…', async () => {
          const record = await askWho(book, entry.name, full);
          if (record) act(entry.key, { name: entry.name, person: record });
        }, { 'data-action': 'pick', 'aria-label': `${whole ? 'Change person' : 'Someone else'} for ${entry.name}` }),
        button('Different people on different flights…', () => choose(entry.name, done),
          { 'data-action': 'choose-flights', 'aria-label': `Different people on different flights: ${entry.name}` })));
  }

  const matchedItem = entry => el('li', {},
    el('p', {}, el('strong', {}, `“${entry.name}”`), entry.flights ? ` on ${flightCount(entry.count)}` : ` ${flightCount(entry.count)}`,
      ` → ${entry.person.name}`),
    !entry.flights && clashes.has(entry.key)
      && el('p', { class: 'warning' }, `“${entry.name}” is also the saved person ${clashes.get(entry.key).name}.`),
    el('div', { class: 'people-actions' },
      button('Undo this match', () => unmatch(ctx, entry, done),
        { 'data-action': 'unmatch', 'aria-label': `Undo this match: ${entry.name} is ${entry.person.name}` }),
      !entry.flights && button('Different people on different flights…', () => choose(entry.name, done),
        { 'aria-label': `Different people on different flights: ${entry.name}` })));

  function draw() {
    const found = entries.filter(entry => has(entry.name));
    list.replaceChildren(...found.slice(0, limit).map(item));
    more.replaceChildren(...[
      found.length > limit && button(`Show more (${found.length - limit})`, () => {
        limit += PAGE;
        draw();
      }, { 'data-action': 'more-names' }),
      !found.length && el('p', { class: 'note' }, entries.length ? 'No name matches.' : 'Every passenger name is matched.'),
    ].filter(Boolean));
    const listed = matched.filter(entry => has(entry.name, entry.person.name));
    matchedBox.replaceChildren(...listed.slice(0, matchedLimit).map(matchedItem));
    matchedMore.replaceChildren(...listed.length > matchedLimit ? [button(`Show more (${listed.length - matchedLimit})`, () => {
      matchedLimit += PAGE;
      draw();
    }, { 'data-action': 'more-matched' })] : []);
  }

  // Flights chosen for a name and left without confirming.
  const unconfirmed = [...chosenFlights.values()].map(one => ({ ...one, n: changedFlights(book, one) })).filter(one => one.n);

  const find = el('input', { type: 'search', name: 'find-name', autocomplete: 'off', value: query });
  find.addEventListener('input', () => {
    query = find.value;
    limit = PAGE;
    matchedLimit = PAGE;
    draw();
  });
  draw();
  return el('section', { class: 'pilot people-page', 'aria-labelledby': 'people-title' },
    el('div', { class: 'section-head' },
      el('h2', { id: 'people-title', tabindex: '-1' }, 'People and names'),
      button('Back to Summary', () => ctx.go('summary'), { 'data-action': 'back-summary' })),
    el('p', {}, 'Your flights keep names as you typed them. One person can appear as “Sam” and “Sam Example”. Here you '
      + 'say which names are the same person.'),
    el('ol', {},
      el('li', {}, 'Choose the person for each name. If the name is already the person’s right name, press Correct as it is.'),
      el('li', {}, 'Press the check button, which appears at the foot of the list once you have chosen.'),
      el('li', {}, 'Confirm, then Quick Save.')),
    el('p', { class: 'undone', role: 'status' }, said),
    unconfirmed.length > 0 && el('ul', { class: 'people-names', 'data-list': 'unconfirmed' }, unconfirmed.map(({ name, n }) => el('li', {},
      el('p', { class: 'staged' }, `“${name}”: ${flightCount(n)} chosen, not yet stored.`),
      el('div', { class: 'people-actions' },
        button('Continue', () => choose(name, done), { 'aria-label': `Continue with the flights of ${name}` }),
        button('Clear', () => {
          chosenFlights.delete(nameKey(name));
          done();
        }, { 'aria-label': `Clear the flights chosen for ${name}` }))))),
    field('Find a name', find),
    el('h3', {}, `Names not yet matched (${entries.length.toLocaleString('en-US')})`),
    list, more,
    matched.length > 0 && el('h3', {}, `Already matched (${matched.length.toLocaleString('en-US')})`),
    matchedBox, matchedMore,
    staged.length > 0 && el('div', { class: 'people-bar' },
      el('p', { class: 'staged', role: 'status' }, `${plural(staged.length, 'choice')} waiting, not yet stored.`),
      button(`Check and confirm ${staged.length} ${staged.length === 1 ? 'match' : 'matches'}`, () => review(ctx, done),
        { class: 'button primary', 'data-action': 'review' })));
}

export function render(root, ctx) {
  // The whole page is drawn again, from the book as it is then: a change kept has already done that once.
  const done = () => {
    const at = window.scrollY;
    ctx.refreshView();
    window.scrollTo(0, at);
  };
  root.append((choosing ? choosePage : namesPage)(ctx, done));
}
