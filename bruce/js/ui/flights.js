// The flight list: filter, filtered totals, and editing or deleting a row.

import { el, dialog, hours } from './dom.js';
import { dateText, FIGURES, figures } from '../view.js';
import { listFlights, isFiltered } from '../flightlist.js';
import { remove } from '../merge.js';
import { discardDraft } from './entry.js';
import { offerAirport } from './records.js';
import { airportWarnings, isFlight } from '../model.js';

const PAGE = 50;
const SHOWN = [['total', 'Total'], ['pic', 'PIC'], ['night', 'Night'], ['xc', 'Cross-country'],
  ['instrument', 'Instrument']];
const DETAILS = [['night', 'Night'], ['pic', 'PIC'], ['sic', 'SIC'], ['safety', 'Safety pilot'],
  ['actInst', 'Actual instrument'], ['simInst', 'Simulated instrument'], ['dual', 'Instruction received'],
  ['cfi', 'Instruction given']];
const COUNTED = [['dayLdg', 'Day landings'], ['nightLdg', 'Night landings'], ['nightFullStop', 'Night full stops'],
  ['approaches', 'Approaches']];

// Kept while the pilot visits other pages.
let filter = {};
let limit = PAGE;

export function resetFilter() {
  filter = {};
  limit = PAGE;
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

function row(ctx, flight, { unknown, figure, tails, names }) {
  const tail = tails.get(flight.aircraftId) ?? 'Unknown aircraft';
  const route = `${flight.from || '?'} to ${flight.to || '?'}`;
  const title = `${dateText(flight.date)}, ${tail}, ${route}`;
  const facts = () => [
    ...DETAILS.filter(([key]) => flight[key]).map(([key, label]) => [label, hours(flight[key])]),
    ...COUNTED.filter(([key]) => flight[key]).map(([key, label]) => [label, String(flight[key])]),
    ...[['Holding', flight.holding], ['Course tracking', flight.tracking]]
      .filter(([, value]) => value).map(([label]) => [label, 'Yes']),
    ['Instructors', (flight.instructorIds ?? []).map(id => names.get(id) ?? id).join('; ')],
    ['Students', (flight.studentIds ?? []).map(id => names.get(id) ?? id).join('; ')],
    ['Safety pilot name', (flight.safetyPilotIds ?? []).map(id => names.get(id) ?? id).join('; ')],
    ['Passengers', (flight.passengers ?? []).join(', ')],
    ['Notes', flight.notes],
  ].filter(([, value]) => value);
  const more = el('div', { class: 'row-more' });
  const details = el('details', { 'data-flight': flight.id },
    el('summary', {},
      el('span', { class: 'row-date' }, dateText(flight.date)),
      el('span', { class: 'row-hours' }, `${hours(flight.total)} h`),
      el('span', { class: 'row-route' }, route),
      el('span', { class: 'row-tail' }, tail,
        figure && figure.kind === 'hours' && figure.key !== 'total' && ` · ${figure.label}`,
        !isFlight(flight) && ' · Correction'),
      unknown && el('span', { class: 'row-flag' }, '! Unknown airport')),
    more);
  // Filled when first opened, which keeps a long list quick.
  details.addEventListener('toggle', () => {
    if (!details.open || more.childElementCount) return;
    more.append(
      el('dl', { class: 'facts' }, facts().map(([label, value]) => el('div', {},
        el('dt', {}, label), el('dd', {}, value)))),
      el('div', { class: 'row-actions' },
        [flight.from, flight.to].filter((airport, i, both) => airport && both.indexOf(airport) === i
          && airportWarnings({ from: airport }, ctx.book).length).map(airport => el('button', {
          type: 'button', class: 'button', 'data-add-airport': airport,
          onclick: () => offerAirport(ctx, airport),
        }, `Add ${airport}`)),
        el('button', {
          type: 'button', class: 'button', 'data-action': 'edit-flight',
          onclick: () => ctx.go('entry', { id: flight.id }),
        }, 'Edit'),
        el('button', {
          type: 'button', class: 'button', 'data-action': 'delete-flight',
          onclick: () => deleteFlight(ctx, flight, title),
        }, 'Delete')));
  });
  return el('li', {}, details);
}

export function render(root, ctx, params) {
  const { book } = ctx;
  const figure = FIGURES.find(f => f.key === params.figure);
  const tails = new Map(book.aircraft.map(a => [a.id, a.tail]));
  const names = new Map(book.people.map(p => [p.id, p.name]));
  const results = el('div', { class: 'results' });
  const heading = el('summary', {}, 'Filter');

  const draw = () => {
    const list = listFlights(book, filter, figure?.key);
    const filtered = isFiltered(filter);
    heading.textContent = filtered ? 'Filter (on)' : 'Filter';
    const prior = figure ? figures(book).find(f => f.key === figure.key).prior
      : figures(book).find(f => f.key === 'total').prior;
    const n = list.flights.length;
    const counted = list.totals.flights;
    results.replaceChildren(...[
      el('p', { class: 'count', role: 'status' },
        `${counted} ${counted === 1 ? 'flight' : 'flights'}${filtered ? ' matching the filter' : ''}, `
        + `${hours(list.totals.total)} h total time`),
      el('dl', { class: 'sums' }, [...SHOWN.slice(1), ['landings', 'Landings']].map(([key, label]) => el('div', {},
        el('dt', {}, label),
        el('dd', { 'data-sum': key }, key === 'landings' ? String(list.totals[key]) : hours(list.totals[key]))))),
      prior && el('p', { class: 'note' }, `Not included: ${prior}${figure?.kind === 'count' ? '' : ' h'} of prior `
        + 'experience, which has no flights to list.'),
      n === 0 && el('p', {}, filtered ? 'No flight matches this filter.' : 'No flights yet. Use New flight to add one.'),
      el('ul', { class: 'rows' }, list.flights.slice(0, limit).map(flight => row(ctx, flight, {
        unknown: list.unknown.has(flight.id), figure, tails, names,
      }))),
      n > limit && el('button', {
        type: 'button', class: 'button more', 'data-action': 'show-more',
        onclick: () => {
          limit += PAGE * 2;
          draw();
        },
      }, `Show more (${n - limit} older)`),
    ].filter(Boolean));
  };

  const apply = (key, value) => {
    filter = { ...filter, [key]: value };
    limit = PAGE;
    draw();
  };
  const bound = (key, node, event = 'input') => {
    node.value = filter[key] ?? '';
    node.addEventListener(event, () => apply(key, node.value));
    return node;
  };
  const dateFrom = bound('from', el('input', { type: 'date', name: 'filter-from' }));
  const dateTo = bound('to', el('input', { type: 'date', name: 'filter-to' }));
  const aircraft = bound('aircraftId', el('select', { name: 'filter-aircraft' },
    el('option', { value: '' }, 'All aircraft'), book.aircraft.map(a => el('option', { value: a.id }, a.tail))), 'change');
  const airport = bound('airport', el('input', { type: 'text', name: 'filter-airport', class: 'code', autocomplete: 'off' }));
  const unknownOnly = el('input', { type: 'checkbox', name: 'filter-unknown' });
  unknownOnly.checked = !!filter.unknownOnly;
  unknownOnly.addEventListener('change', () => apply('unknownOnly', unknownOnly.checked));
  const field = (label, control) => el('label', { class: 'field' }, el('span', {}, label), control);

  const bar = el('details', { class: 'filter', open: isFiltered(filter) },
    heading,
    el('div', { class: 'fields' }, field('From date', dateFrom), field('To date', dateTo),
      field('Aircraft', aircraft), field('Airport', airport)),
    el('div', { class: 'filter-foot' },
      el('label', { class: 'check' }, unknownOnly, 'Unknown airports only'),
      el('button', {
        type: 'button', class: 'button', 'data-action': 'clear-filter',
        onclick: () => {
          resetFilter();
          for (const node of [dateFrom, dateTo, aircraft, airport]) node.value = '';
          unknownOnly.checked = false;
          draw();
        },
      }, 'Clear filter')));

  draw();
  root.append(el('section', { class: 'flights', 'aria-labelledby': 'flights-title' },
    el('div', { class: 'section-head' },
      el('h2', { id: 'flights-title' }, figure ? `Flights behind ${figure.label.toLowerCase()}` : 'Flights'),
      figure && el('button', { type: 'button', class: 'button', onclick: () => ctx.go('flights') }, 'Show all flights')),
    bar, results));
}
