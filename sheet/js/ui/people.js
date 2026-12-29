// People and names: passenger names still to be matched to a person, the flights of one name to be assigned one by
// one, and what is matched now. Matches are collected, shown with their counts, and only then stored. What was typed
// is never rewritten: see people.js.

import { el, dialog, ask, field, textInput } from './dom.js';
import {
  nameKey, passengerNames, matcher, aboard, aboardList, unmatchedNames, candidates, suggestionsFor, planMatches,
  matchedList, flightCount, asWritten, savedAs, shadowed, countsAs, asItIs,
} from '../people.js';
import { makePerson } from '../flightform.js';
import { dateText } from '../view.js';

const PAGE = 50;
const FLIGHT_PAGE = 100;

// Kept while the pilot visits other pages. Nothing here is stored until confirmed.
let staged = []; // changes for planMatches()
let choosing = null;
let query = '';
let limit = PAGE;
let matchedLimit = PAGE;
let said = '';

export function resetPage() {
  staged = [];
  choosing = null;
  query = '';
  limit = PAGE;
  matchedLimit = PAGE;
  said = '';
}

export const hasStaged = () => staged.length > 0;

const plural = (n, word) => `${n.toLocaleString('en-US')} ${n === 1 ? word : `${word}s`}`;
const button = (label, onclick, attrs = {}) => el('button', { type: 'button', class: 'button', onclick, ...attrs }, label);

// The people of the book, and those waiting to be added.
const known = book => [...book.people, ...staged.map(one => one.person)
  .filter((p, i, all) => !book.people.some(b => b.id === p.id) && all.findIndex(o => o.id === p.id) === i)];

// A saved person, or the record that a new one will have.
const personFor = (book, name) => makePerson(name, known(book)).record;

function stage(change) {
  const key = nameKey(change.name);
  if (!change.flights) {
    staged = staged.filter(one => one.flights || nameKey(one.name) !== key);
    staged.push(change);
    return;
  }
  // A flight goes to one person for a name: the latest choice.
  const taken = new Set(change.flights);
  let joined = change;
  staged = staged.flatMap(one => {
    if (!one.flights || nameKey(one.name) !== key) return [one];
    if (one.person.id === change.person.id) {
      joined = { ...change, flights: [...new Set([...one.flights, ...change.flights])] };
      return [];
    }
    const left = one.flights.filter(id => !taken.has(id));
    return left.length ? [{ ...one, flights: left }] : [];
  });
  staged.push(joined);
}

// Asks who a name is: someone saved, a full name already written, or a new person.
async function askWho(book, name, full) {
  const input = textInput('match-person', { list: 'match-people' });
  // As the passenger box would have them, so that "Sample, Tam" is picked as Tam Sample and not added again.
  const names = new Map([...known(book).map(p => p.name), ...full.map(one => one.name)].map(one => [asWritten(one), one]));
  names.delete(asWritten(name));
  const list = el('datalist', { id: 'match-people' }, [...names].sort(([a], [b]) => a.localeCompare(b))
    .map(([value, stored]) => el('option', { value }, stored)));
  const record = await ask(`Who is “${name}”?`, [
    field('Full name: choose one or type a new one', input), list,
  ], () => {
    const saved = savedAs(known(book), input.value);
    return saved ? { record: { id: saved.id, name: saved.name } } : makePerson(input.value, known(book));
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

// ---- Choosing flights ----

function choose(name, done) {
  choosing = { name, key: nameKey(name), person: null, from: '', to: '', with: '', selected: new Set(), limit: FLIGHT_PAGE };
  done();
  window.scrollTo(0, 0);
  document.getElementById('people-title')?.focus({ preventScroll: true });
}

function choosePage(ctx, done) {
  const { book } = ctx;
  const state = choosing;
  // As it will be once what is collected is matched, so that "also aboard" finds those too.
  const view = (staged.length && planMatches(book, staged).book) || book;
  const match = matcher(view);
  const tails = new Map(book.aircraft.map(a => [a.id, a.tail]));
  const flights = book.flights.filter(f => passengerNames(f).some(one => one.key === state.key))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const present = new Set(flights.map(f => f.id));
  for (const id of state.selected) if (!present.has(id)) state.selected.delete(id);
  const rows = flights.map(flight => {
    const who = match.of(flight, state.name)?.person ?? null;
    const self = who ? `id:${who.id}` : `name:${state.key}`;
    const all = aboard(view, flight);
    return { flight, who, all, others: [...all].filter(([key]) => key !== self).map(([, label]) => label) };
  });
  const inOthers = new Set(rows.flatMap(row => [...row.all.keys()]));
  const options = aboardList(view).filter(one => inOthers.has(one.key) && one.key !== `name:${state.key}`);
  if (!options.some(one => one.key === state.with)) state.with = '';
  const shownRows = () => rows.filter(({ flight, all }) => (!state.from || flight.date >= state.from)
    && (!state.to || flight.date <= state.to) && (!state.with || all.has(state.with)));

  const list = el('ul', { class: 'people-flights' });
  const count = el('p', { class: 'count', role: 'status' });
  const more = el('div', {});
  const who = el('strong', {}, state.person?.name ?? 'not chosen');
  const problem = el('p', { class: 'warning', role: 'alert' });
  const all = button('', () => {
    for (const row of shownRows()) state.selected.add(row.flight.id);
    draw();
  }, { 'data-action': 'select-shown' });

  const tally = shown => {
    const visible = shown.filter(row => state.selected.has(row.flight.id)).length;
    const hidden = state.selected.size - visible;
    count.textContent = `${flightCount(shown.length)} shown of ${rows.length}. ${state.selected.size} selected`
      + `${hidden ? `, ${hidden} of them not shown` : ''}.`;
  };
  function draw() {
    const shown = shownRows();
    all.textContent = `Select all ${shown.length} shown`;
    all.disabled = !shown.length;
    list.replaceChildren(...shown.slice(0, state.limit).map(({ flight, who: person, others }) => {
      const box = el('input', { type: 'checkbox', 'data-flight': flight.id });
      box.checked = state.selected.has(flight.id);
      box.addEventListener('change', () => {
        state.selected[box.checked ? 'add' : 'delete'](flight.id);
        problem.textContent = '';
        tally(shown);
      });
      return el('li', {}, el('label', { class: 'check' }, box, el('span', {},
        `${dateText(flight.date)}, ${tails.get(flight.aircraftId) ?? 'Unknown aircraft'}, ${flight.from || '?'} to ${flight.to || '?'}`,
        el('span', { class: 'note' }, [others.length ? ` With ${others.join(', ')}.` : ' Nobody else named.',
          person && ` Now ${person.name}.`].filter(Boolean).join('')))));
    }));
    more.replaceChildren(...shown.length > state.limit ? [button(`Show more (${shown.length - state.limit})`, () => {
      state.limit += FLIGHT_PAGE;
      draw();
    }, { 'data-action': 'more-flights' })] : []);
    tally(shown);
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
  const back = () => {
    choosing = null;
    done();
  };
  draw();
  return el('section', { class: 'pilot people-page', 'aria-labelledby': 'people-title' },
    el('div', { class: 'section-head' },
      el('h2', { id: 'people-title', tabindex: '-1' }, `Which flights of “${state.name}”?`),
      button('Back to names', back, { 'data-action': 'back-names' })),
    el('p', {}, 'Who they are on these flights: ', who, ' ', button('Choose person…', async () => {
      const record = await askWho(book, state.name, candidates(book, unmatchedNames(book)));
      if (!record) return;
      state.person = record;
      who.textContent = record.name;
      problem.textContent = '';
    }, { 'data-action': 'choose-person' })),
    el('div', { class: 'fields' },
      field('From date', bound('from', el('input', { type: 'date', name: 'people-from' }), 'input')),
      field('To date', bound('to', el('input', { type: 'date', name: 'people-to' }), 'input')),
      field('Also aboard', bound('with', el('select', { name: 'people-with' }, el('option', { value: '' }, 'Anyone or nobody'),
        options.map(one => el('option', { value: one.key }, one.label))), 'change'))),
    el('div', { class: 'people-actions' }, all, button('Clear selection', () => {
      state.selected.clear();
      draw();
    }, { 'data-action': 'select-none' })),
    count, list, more,
    el('div', { class: 'people-bar' }, problem, button('Add these flights', () => {
      problem.textContent = !state.person ? 'Choose the person first.' : !state.selected.size ? 'Select some flights first.' : '';
      if (problem.textContent) return;
      stage({ name: state.name, person: state.person, flights: [...state.selected] });
      back();
    }, { class: 'button primary', 'data-action': 'add-flights' })));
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
    `Waiting: ${change.person.name}${change.flights ? ` on ${flightCount(change.flights.length)}` : ''} `,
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
    const whole = mine.find(one => !one.flights);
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
