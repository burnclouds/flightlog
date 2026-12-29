// The flight list: filter, filtered totals, and editing or deleting a row.

import { el, dialog, hours } from './dom.js';
import { factGroup } from './facts.js';
import { dateText, FIGURES, figures, detailFacts, soloNote } from '../view.js';
import { listFlights, isFiltered, hiddenBy } from '../flightlist.js';
import { readZone } from '../zones.js';
import { remove } from '../merge.js';
import { discardDraft } from './entry.js';
import { offerAirport } from './records.js';
import { searchBox, aircraftFilter, aircraftProblem } from './searchbox.js';
import { matchAirports } from '../search.js';
import { aboardList } from '../people.js';
import { passengerWho, storePick } from './flightnames.js';
import { airportWarnings, isFlight } from '../model.js';

const PAGE = 50;
const SHOWN = [['total', 'Total'], ['pic', 'PIC'], ['night', 'Night'], ['xc', 'Cross-country'],
  ['instrument', 'Instrument']];
// Kept until cleared, while the pilot visits other pages and edits flights. The plain list and the list behind
// each figure have their own: {filter, limit, personLabel}.
const lists = new Map();
// The rows open, so that a change to the logbook does not close the one being worked on.
const opened = new Set();

function listState(figure = '') {
  if (!lists.has(figure)) lists.set(figure, { filter: {}, limit: PAGE, personLabel: '' });
  return lists.get(figure);
}

export function resetFilter() {
  lists.clear();
  opened.clear();
}

// One list only: a figure newly opened, or a filter the pilot clears from a message.
export function resetList(figure = '') {
  lists.delete(figure);
}

export const hides = (book, id, figure = '') => hiddenBy(book, id, listState(figure).filter, figure || null);

// Shows rows down to this flight, where it is further down than those shown.
export function reveal(book, id, figure = '') {
  const state = listState(figure);
  const at = listFlights(book, state.filter, figure || null).flights.findIndex(f => f.id === id);
  if (at >= state.limit) state.limit = at + 1;
  opened.add(id);
}

async function deleteFlight(ctx, flight, title) {
  const yes = await dialog({
    title: 'Delete this flight?',
    body: el('p', {}, `${title}, ${hours(flight.total)} h. It is removed from your totals, and from your other `
      + 'copies when you merge.'),
    actions: [['Keep it', null], ['Delete flight', true, 'button primary']],
  });
  if (!yes) return;
  discardDraft(flight.id);
  await ctx.commit(latest => (latest.flights.some(f => f.id === flight.id) ? remove(latest, flight.id) : null));
}

// Read at each use: reading the property itself can throw.
const storage = () => window.localStorage;

function row(ctx, flight, { unknown, figure, tails, sims }) {
  const tail = tails.get(flight.aircraftId) ?? 'Unknown aircraft';
  const route = `${flight.from || '?'} to ${flight.to || '?'}`;
  const title = `${dateText(flight.date)}, ${tail}, ${route}`;
  const more = el('div', { class: 'row-more' });
  const details = el('details', { 'data-flight': flight.id },
    el('summary', {},
      el('span', { class: 'row-date' }, dateText(flight.date)),
      el('span', { class: 'row-hours' }, `${hours(flight.total)} h`),
      el('span', { class: 'row-route' }, route),
      el('span', { class: 'row-tail' }, tail,
        figure && figure.kind === 'hours' && figure.key !== 'total' && ` · ${figure.label}`,
        sims.has(flight.aircraftId) && ' · Simulator',
        !isFlight(flight) && ' · Correction'),
      unknown && el('span', { class: 'row-flag' }, '! Unknown airport')),
    more);
  // Filled when first opened, which keeps a long list quick.
  const fill = () => {
    if (more.childElementCount) return;
    more.append(
      ...detailFacts(flight, ctx.book, readZone(storage)).map(factGroup),
      ...[passengerWho({ book: ctx.book, flight, add: async (pick, shown) => {
        if (await storePick(ctx, flight.id, pick, shown)) ctx.flightChanged(flight.id);
      } })].filter(Boolean),
      el('div', { class: 'row-actions' },
        [flight.from, flight.to].filter((airport, i, both) => airport && both.indexOf(airport) === i
          && airportWarnings({ from: airport }, ctx.book).length).map(airport => el('button', {
          type: 'button', class: 'button', 'data-add-airport': airport,
          onclick: () => offerAirport(ctx, airport),
        }, `Add ${airport}`)),
        el('button', {
          type: 'button', class: 'button', 'data-action': 'edit-flight',
          onclick: () => ctx.go('entry', { id: flight.id, back: { view: 'flights', params: figure ? { figure: figure.key } : {} } }),
        }, 'Edit'),
        el('button', {
          type: 'button', class: 'button', 'data-action': 'delete-flight',
          onclick: () => deleteFlight(ctx, flight, title),
        }, 'Delete')));
  };
  details.addEventListener('toggle', () => {
    if (details.open) {
      opened.add(flight.id);
      fill();
    } else opened.delete(flight.id);
  });
  if (opened.has(flight.id)) {
    details.open = true;
    fill();
  }
  return el('li', {}, details);
}

export function render(root, ctx, params) {
  const { book } = ctx;
  const figure = FIGURES.find(f => f.key === params.figure);
  const state = listState(figure?.key);
  const tails = new Map(book.aircraft.map(a => [a.id, a.tail]));
  const sims = new Set(book.aircraft.filter(a => a.category === 'SIM').map(a => a.id));
  const results = el('div', { class: 'results' });
  const heading = el('summary', {}, 'Filter');

  const reset = el('button', {
    type: 'button', class: 'button', 'data-action': 'reset-all',
    onclick: () => {
      Object.assign(state, { filter: {}, limit: PAGE, personLabel: '' });
      for (const node of [dateFrom, dateTo]) node.value = '';
      for (const box of [aircraft, airport]) box.set('');
      person.value = '';
      unknownOnly.checked = false;
      draw();
      // The button is now hidden, and would take the focus with it.
      heading.focus({ preventScroll: true });
    },
  }, 'Reset filters and sorting');

  const draw = () => {
    const { filter, limit } = state;
    const filtered = isFiltered(filter);
    reset.hidden = !filtered;
    heading.textContent = filtered ? 'Filter (on)' : 'Filter';
    // Aircraft text that names none shows no flights, rather than all of them.
    if (filter.aircraftText) {
      results.replaceChildren(el('p', { class: 'count', role: 'status' }, aircraftProblem(book, filter.aircraftText)));
      return;
    }
    const list = listFlights(book, filter, figure?.key);
    const prior = figure ? figures(book).find(f => f.key === figure.key).prior
      : figures(book).find(f => f.key === 'total').prior;
    const n = list.flights.length;
    const counted = list.totals.flights;
    const solo = figure?.key === 'solo' && soloNote(book);
    results.replaceChildren(...[
      solo && el('p', { class: 'warning solo-note' }, solo),
      el('p', { class: 'count', role: 'status' },
        `${counted} ${counted === 1 ? 'flight' : 'flights'}${filtered ? ' matching the filter' : ''}, `
        + `${hours(list.totals.total)} h total time`
        + (list.totals.sim ? `, and ${hours(list.totals.sim)} h simulator time (not flight time)` : '')),
      el('dl', { class: 'sums' }, [...SHOWN.slice(1), ['landings', 'Landings']].map(([key, label]) => el('div', {},
        el('dt', {}, label),
        el('dd', { 'data-sum': key }, key === 'landings' ? String(list.totals[key]) : hours(list.totals[key]))))),
      prior && el('p', { class: 'note' }, `Not included: ${prior}${figure?.kind === 'count' ? '' : ' h'} of prior `
        + 'experience, which has no flights to list.'),
      n === 0 && el('p', {}, filtered ? 'No flight matches this filter.' : 'No flights yet. Use New flight to add one.'),
      el('ul', { class: 'rows' }, list.flights.slice(0, limit).map(flight => row(ctx, flight, {
        unknown: list.unknown.has(flight.id), figure, tails, sims,
      }))),
      n > limit && el('button', {
        type: 'button', class: 'button more', 'data-action': 'show-more',
        onclick: () => {
          state.limit += PAGE * 2;
          draw();
        },
      }, `Show more (${n - limit} older)`),
    ].filter(Boolean));
  };

  const applyAll = changes => {
    state.filter = { ...state.filter, ...changes };
    state.limit = PAGE;
    draw();
  };
  const apply = (key, value) => applyAll({ [key]: value });
  const bound = (key, node, event = 'input') => {
    node.value = state.filter[key] ?? '';
    node.addEventListener(event, () => apply(key, node.value));
    return node;
  };
  const dateFrom = bound('from', el('input', { type: 'date', name: 'filter-from' }));
  const dateTo = bound('to', el('input', { type: 'date', name: 'filter-to' }));
  const aircraft = aircraftFilter(book, 'filter-aircraft', state.filter, applyAll);
  aircraft.text.placeholder = 'All aircraft';
  const airport = searchBox({
    name: 'filter-airport', label: 'Airport', value: state.filter.airport, free: true, attrs: { class: 'code' },
    options: query => matchAirports(book.airports, null, query),
  });
  airport.field.addEventListener('input', () => apply('airport', airport.field.value));
  const aboard = aboardList(book);
  // A person filtered on stays chosen when no flight has them any more, until the pilot clears it.
  const chosen = state.filter.person;
  const there = aboard.find(one => one.key === chosen);
  if (there) state.personLabel = there.label;
  const person = bound('person', el('select', { name: 'filter-person' }, el('option', { value: '' }, 'Anyone'),
    aboard.map(one => el('option', { value: one.key }, one.label)),
    chosen && !there && el('option', { value: chosen }, `${state.personLabel || 'Someone'} (on no flight now)`)), 'change');
  person.addEventListener('change', () => { state.personLabel = person.selectedOptions[0]?.textContent ?? ''; });
  const unknownOnly = el('input', { type: 'checkbox', name: 'filter-unknown' });
  unknownOnly.checked = !!state.filter.unknownOnly;
  unknownOnly.addEventListener('change', () => apply('unknownOnly', unknownOnly.checked));
  const field = (label, control) => el('label', { class: 'field' }, el('span', {}, label), control);

  const bar = el('details', { class: 'filter', open: isFiltered(state.filter) },
    heading,
    el('div', { class: 'fields' }, field('From date', dateFrom), field('To date', dateTo),
      aircraft.node, airport.node, field('Person aboard', person)),
    el('div', { class: 'filter-foot' },
      el('label', { class: 'check' }, unknownOnly, 'Unknown airports only')));

  draw();
  root.append(el('section', { class: 'flights', 'aria-labelledby': 'flights-title' },
    el('div', { class: 'section-head' },
      el('h2', { id: 'flights-title' }, figure ? `Flights behind ${figure.label.toLowerCase()}` : 'Flights'),
      reset,
      figure && el('button', { type: 'button', class: 'button', onclick: () => ctx.go('flights') }, 'Show all flights')),
    bar, results));
}
