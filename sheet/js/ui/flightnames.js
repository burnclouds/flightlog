// The passengers of one flight, each with who the name counts as there, and a way to change that for this
// flight only. The typed text is never changed. The choice is a match record of people.js.

import { el, dialog } from './dom.js';
import { matcher, passengerNames, nameKey, planPicks, countedElsewhere, pickOutcome, stalePicks, asItIs, candidates, unmatchedNames } from '../people.js';
import { askWho } from './people.js';

// `book` with the flight as it is now, which for one being typed is not yet what is stored.
const holding = (book, flight) => ({
  ...book,
  flights: book.flights.some(f => f.id === flight.id)
    ? book.flights.map(f => (f.id === flight.id ? { ...f, passengers: flight.passengers } : f))
    : [...book.flights, flight],
});

// Stores a choice for a flight that is in the logbook, if it will still do what was shown. True if it was kept.
export async function storePick(ctx, flightId, pick, shown) {
  const seen = ctx.messages();
  const kept = await ctx.commit(latest => {
    const flight = latest.flights.find(f => f.id === flightId);
    if (flight && stalePicks(latest, flightId, [pick], passengerNames(flight).map(one => one.name).join(',')).length) {
      throw new Error(`Who “${pick.name}” is on this flight was changed elsewhere. Nothing was changed. `
        + 'Check it and choose again.');
    }
    const planned = planPicks(latest, flightId, [pick]);
    if (planned.problem) throw new Error(planned.problem);
    if (pickOutcome(latest, planned.book, flightId) !== shown) {
      throw new Error('The logbook changed while this was open, so nothing was changed. Check it again.');
    }
    return planned.book === latest ? null : planned.book;
  });
  const said = ctx.messages().filter(n => !seen.includes(n) && n.kind !== 'info');
  // So that what is shown is what is stored, and choosing again can work.
  if (!kept) await ctx.reload();
  sayInPopUp(said);
  return kept;
}

// The messages are on the page, behind a History pop-up: they are said in the pop-up too.
function sayInPopUp(notices) {
  const body = document.querySelector('dialog.drill-dialog[open] .drill-body');
  if (!body || !notices.length) return;
  body.querySelector('.pop-said')?.remove();
  body.prepend(el('div', { class: 'warning pop-said', role: 'alert' }, notices.map(notice => [
    el('h3', {}, notice.title), [notice.body].flat().filter(part => part?.cloneNode).map(part => part.cloneNode(true)),
  ])));
  body.scrollTop = 0;
}

// `picks` wait for the flight to be saved. `add(pick)` takes a new one: kept until then, or stored at once.
// `offered` are people not yet in the book. `later` is true while a pick waits for Save.
export function passengerWho({ book, flight, picks = [], offered = [], later = false, add }) {
  const names = passengerNames(flight);
  if (!names.length) return null;
  const now = holding(book, flight);
  const planned = planPicks(now, flight.id, picks).book ?? now;
  const match = matcher(planned);
  const row = ({ key, name }) => {
    const who = match.of(planned.flights.find(f => f.id === flight.id), name);
    const waiting = picks.some(one => nameKey(one.name) === key);
    return el('li', { 'data-name': key },
      el('span', {}, el('strong', {}, name), ' ',
        who ? `counts as ${who.person.name}` : 'is not matched to anyone',
        who?.how === 'flight' && ', on this flight only', waiting && ' (when you save)', '.'),
      el('button', {
        type: 'button', class: 'button', 'data-action': 'change-who', 'aria-haspopup': 'dialog',
        'aria-label': `Change who “${name}” is on this flight`,
        onclick: () => change({ book, flight, picks, offered, later, add }, name),
      }, 'Change…'));
  };
  return el('section', { class: 'pax-who', 'aria-label': 'Who the passenger names are' }, el('ul', {}, names.map(row)));
}

async function change({ book, flight, picks, offered, later, add }, name) {
  const now = holding(book, flight);
  const planned = planPicks(now, flight.id, picks).book ?? now;
  const there = planned.flights.find(f => f.id === flight.id);
  const who = matcher(planned).of(there, name);
  const people = [...planned.people, ...offered.filter(p => !planned.people.some(b => b.id === p.id))];
  const answer = await dialog({
    title: `Who is “${name}” on this flight?`,
    body: el('p', {}, who ? `Now: ${who.person.name}.` : 'Now: not matched to anyone.'),
    actions: [
      ['Cancel', null],
      who?.how === 'flight' && ['Take off this flight’s choice', 'off'],
      [`“${name}” as its own person`, 'itself'],
      ['Another or new person…', 'other', 'button primary'],
    ].filter(Boolean),
  });
  if (!answer) return;
  let pick = { name, unmatch: true };
  if (answer !== 'off') {
    const person = answer === 'itself' ? asItIs(people, name)
      : await askWho(planned, name, candidates(planned, unmatchedNames(planned)), offered, `Who is “${name}” on this flight?`);
    if (!person) return;
    if (person.id === who?.person.id) return;
    pick = { name, person: { id: person.id, name: person.name } };
  }
  // What is stored for it as this is chosen: a later answer from elsewhere is not written over.
  pick.was = matcher(book).of({ id: flight.id }, name)?.person.id ?? null;
  const next = planPicks(planned, flight.id, [pick]);
  if (next.problem) {
    await dialog({ title: 'Not changed', body: el('p', {}, next.problem), actions: [['Back', null]] });
    return;
  }
  if (next.book === planned && !picks.some(one => nameKey(one.name) === nameKey(name))) return;
  const after = matcher(next.book).of(next.book.flights.find(f => f.id === flight.id), name);
  const elsewhere = countedElsewhere(planned, next.book, flight.id);
  const isNew = pick.person && !planned.people.some(p => p.id === pick.person.id);
  const yes = await dialog({
    title: `Change who “${name}” is?`,
    fromTop: true,
    body: [
      el('p', {}, `On this flight “${name}” ${after ? `will count as ${after.person.name}` : 'will not be matched to anyone'}.`),
      isNew && el('p', {}, `New in your people: ${pick.person.name}.`),
      elsewhere
        ? el('p', { class: 'warning' }, `This also changes who a passenger counts as on ${elsewhere} other `
          + `${elsewhere === 1 ? 'flight' : 'flights'}, because a person of that name is added.`)
        : el('p', {}, 'Other flights stay as they are.'),
      el('p', { class: 'note' }, `The typed name is not changed. ${later ? 'It is stored when you save this flight.'
        : 'You can undo this under the unsaved changes until you save.'}`),
    ],
    actions: [['Cancel', null], ['Change', true, 'button primary']],
  });
  if (yes) await add(pick, pickOutcome(planned, next.book, flight.id));
}

// `picks` with `pick` in place of any other for its name.
export const picked = (picks, pick) => [...picks.filter(one => nameKey(one.name) !== nameKey(pick.name)), pick];
