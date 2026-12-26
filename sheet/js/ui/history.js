// The History page: metrics and graphs, drawn from the figures of history.js.

import { el, field, hours } from './dom.js';
import { rowBars, namedBars, columns, line, swatch } from './charts.js';
import { mapCard, resetMap } from './map.js';
import { historyData } from '../history.js';
import { dateText } from '../view.js';
import { aircraftFilter, aircraftProblem } from './searchbox.js';

// Kept while the pilot visits other pages.
let filter = {};

export function resetFilter() {
  filter = {};
  resetMap();
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// "Mar 2019", from "2019-03".
const monthText = month => dateText(`${month}-01`).slice(2);

const table = (caption, heads, rows) => el('details', { class: 'data' },
  el('summary', {}, 'Show as table'),
  el('table', {},
    el('caption', {}, caption),
    el('thead', {}, el('tr', {}, heads.map(h => el('th', { scope: 'col' }, h)))),
    el('tbody', {}, rows.map(([first, ...rest]) => el('tr', {},
      el('th', { scope: 'row' }, first), rest.map(cell => el('td', {}, cell)))))));

const card = (title, name, ...content) => el('section', { class: 'chart-card', 'data-chart': name },
  el('h3', {}, title), content);

const none = message => el('p', { class: 'note' }, message);

const YEAR_SERIES = [
  ['total', 'Total hours per year', 's-total', 'None of these flights has a total time.'],
  ['pic', 'PIC hours per year', 's-pic', 'No PIC time in these years.'],
  ['given', 'Instruction given per year', 's-given', 'No instruction given in these years.'],
];

function yearCard({ years }, [key, title, cls, empty]) {
  return card(title, key,
    years.some(y => y[key] > 0) ? [
      rowBars(`${title}, ${years[0].year} to ${years.at(-1).year}. The figures are in the table below.`,
        years.map(y => ({
          label: y.year, parts: [[y[key], cls]], value: hours(y[key]), tip: `${y.year}: ${hours(y[key])} h`,
        })), Math.max(...years.map(y => y.total))),
      table(title, ['Year', 'Hours'], years.map(y => [y.year, hours(y[key])])),
    ] : none(empty));
}

function landingsCard({ years }) {
  const title = 'Landings per year';
  if (!years.some(y => y.dayLdg + y.nightLdg > 0)) {
    return card(title, 'landings', none('No landings in these years.'));
  }
  return card(title, 'landings',
    el('ul', { class: 'legend' },
      el('li', {}, swatch('s-day'), 'Day'), el('li', {}, swatch('s-night'), 'Night'),
      el('li', { class: 'note' }, 'Written as day / night')),
    rowBars(`Day and night landings per year, ${years[0].year} to ${years.at(-1).year}. `
      + 'The figures are in the table below.', years.map(y => ({
      label: y.year, parts: [[y.dayLdg, 's-day'], [y.nightLdg, 's-night']], value: `${y.dayLdg} / ${y.nightLdg}`,
      tip: `${y.year}: ${y.dayLdg} day, ${y.nightLdg} night`,
    }))),
    table(title, ['Year', 'Day', 'Night'], years.map(y => [y.year, String(y.dayLdg), String(y.nightLdg)])));
}

// Says what the running total begins with, or '' if it begins at zero.
function startText({ cumulativeStart, hours: { prior } }) {
  if (!cumulativeStart) return '';
  const reasons = [
    hours(prior) !== '0.0' && 'prior experience',
    hours(cumulativeStart - prior) !== '0.0' && 'flights without a usable date',
  ].filter(Boolean).join(' and ');
  return `Starts at ${hours(cumulativeStart)} h not tied to a date (${reasons}).`;
}

function cumulativeCard(data) {
  const { cumulative } = data;
  const start = startText(data);
  const title = 'Cumulative flight hours';
  const [first, last] = [cumulative[0], cumulative.at(-1)];
  const firstYear = Number(first.month.slice(0, 4));
  // At most about five year labels.
  const every = Math.max(1, Math.ceil((Number(last.month.slice(0, 4)) - firstYear + 1) / 5));
  const points = cumulative.map(({ month, total }) => ({
    value: total,
    tip: `${monthText(month)}: ${hours(total)} h`,
    tick: month.endsWith('-01') && (Number(month.slice(0, 4)) - firstYear) % every === 0 ? month.slice(0, 4) : '',
  }));
  if (!points.some(p => p.tick)) points[0].tick = monthText(first.month);
  // The last month of each year.
  const ends = [...new Map(cumulative.map(p => [p.month.slice(0, 4), p])).entries()];
  return card(title, 'cumulative',
    start && el('p', { class: 'note' }, start),
    line(`Cumulative flight hours from ${monthText(first.month)} to ${monthText(last.month)}, `
      + `reaching ${hours(last.total)} hours. ${start ? `${start} ` : ''}`
      + 'Year-end figures are in the table below.', points,
    `${hours(last.total)} h`),
    table(`Total hours by the end of each year${start ? `. ${start}` : ''}`, ['Year', 'Hours'],
      ends.map(([year, p]) => [year, hours(p.total)])));
}

function monthsCard({ months }) {
  const title = 'Hours per month';
  const range = `${monthText(months[0].month)} to ${monthText(months.at(-1).month)}`;
  return card(title, 'months',
    el('p', { class: 'note' }, `24 months, ${range}.`),
    months.some(m => m.total > 0) ? [
      columns(`Hours per month, ${range}. The figures are in the table below.`, months.map(m => ({
        value: m.total,
        tip: `${monthText(m.month)}: ${hours(m.total)} h`,
        tick: /-(01|07)$/.test(m.month) ? `${monthText(m.month).slice(0, 3)} ${m.month.slice(2, 4)}` : '',
      }))),
      table(title, ['Month', 'Hours'], months.map(m => [monthText(m.month), hours(m.total)])),
    ] : none('No flying in these months.'));
}

function modelsCard({ models }) {
  const title = 'Hours by aircraft model';
  return card(title, 'models',
    namedBars(`${title}. The figures are in the table below.`, models.map(m => ({
      label: m.model, value: m.total, text: `${hours(m.total)} h`, tip: `${m.model}: ${hours(m.total)} h`,
    }))),
    table(title, ['Model', 'Hours'], models.map(m => [m.model, hours(m.total)])));
}

function airportsCard({ airports }) {
  return card('Most visited airports', 'airports',
    el('p', { class: 'note' }, 'Flights to or from each.'),
    el('ol', { class: 'visited' }, airports.map(a => el('li', {},
      el('div', { class: 'visited-row' },
        el('span', { class: 'visited-code' }, a.code),
        el('span', { class: 'visited-name' }, a.name),
        el('span', { class: 'visited-count' }, plural(a.flights, 'flight')))))));
}

function tiles(data, book) {
  const { busiestYear, busiestMonth, longestFlight, longestLeg, unknownLegs } = data.tiles;
  const tails = new Map(book.aircraft.map(a => [a.id, a.tail]));
  const about = ({ date, aircraftId, from, to }) => (
    `${dateText(date) || 'No date'}, ${tails.get(aircraftId) ?? 'Unknown aircraft'}, ${from || '?'} to ${to || '?'}`);
  const tile = (key, label, value, detail) => el('div', { 'data-tile': key },
    el('dt', {}, label), el('dd', {}, value), detail && el('dd', { class: 'tile-detail' }, detail));
  return el('dl', { class: 'tiles' },
    tile('total', 'Total time', `${hours(data.hours.total)} h`),
    data.hours.sim > 0 && tile('sim', 'Simulator time', `${hours(data.hours.sim)} h`, 'Not flight time'),
    tile('flights', 'Flights', String(data.tiles.flights)),
    tile('airports', 'Airports visited', String(data.tiles.airports)),
    tile('aircraft', 'Aircraft flown', String(data.tiles.aircraft), 'Simulators not counted'),
    tile('busiest-year', 'Busiest year', busiestYear?.key ?? '—', busiestYear && `${hours(busiestYear.hours)} h`),
    tile('busiest-month', 'Busiest month', busiestMonth ? monthText(busiestMonth.key) : '—',
      busiestMonth && `${hours(busiestMonth.hours)} h`),
    tile('longest-flight', 'Longest flight', longestFlight ? `${hours(longestFlight.hours)} h` : '—',
      longestFlight && about(longestFlight.flight)),
    tile('longest-leg', 'Longest leg', longestLeg ? `${Math.round(longestLeg.distance)} nm` : '—', [
      longestLeg && about(longestLeg.flight),
      unknownLegs > 0 && el('span', { class: 'tile-note' },
        `${plural(unknownLegs, 'leg')} with an unknown airport not measured`),
    ].filter(Boolean)));
}

function notes(data, book) {
  const tail = book.aircraft.find(a => a.id === filter.aircraftId)?.tail;
  const shown = [filter.from && `from ${dateText(filter.from)}`, filter.to && `to ${dateText(filter.to)}`, tail]
    .filter(Boolean).join(', ');
  return [
    data.filtered && el('p', { class: 'note filtered' },
      `Filtered: ${shown}. Prior experience has no date, so it is left out while a filter is on.`),
    data.hours.prior > 0 && el('p', { class: 'note reconcile' },
      `Total time is ${hours(data.hours.logged)} h of logged flights plus ${hours(data.hours.prior)} h of prior `
      + 'experience. Prior experience counts in totals, by model and in cumulative hours, but has no dates, so it '
      + 'is not in the per-year or per-month charts, busiest year or month, or flight counts.'),
    data.undated > 0 && el('p', { class: 'warning' },
      `${plural(data.undated, 'flight has', 'flights have')} a missing, impossible or future date, and `
      + `${data.undated === 1 ? 'is' : 'are'} left out of the per-year and per-month charts. Cumulative hours `
      + `include ${data.undated === 1 ? 'it' : 'them'} in the starting amount.`),
  ];
}

export function render(root, ctx) {
  const { book, today } = ctx;
  if (!book.aircraft.some(a => a.id === filter.aircraftId)) delete filter.aircraftId;
  const results = el('div', { class: 'history-results' });
  const heading = el('summary', {}, 'Filter');
  const reset = el('button', {
    type: 'button', class: 'button', 'data-action': 'reset-all',
    onclick: () => {
      filter = {};
      for (const node of [from, to]) node.value = '';
      aircraft.set('');
      draw();
      // The button is now hidden, and would take the focus with it.
      heading.focus({ preventScroll: true });
    },
  }, 'Reset filters and sorting');

  const draw = () => {
    reset.hidden = !Object.values(filter).some(Boolean);
    // Aircraft text that names none shows no flights, rather than all of them.
    if (filter.aircraftText) {
      heading.textContent = 'Filter (on)';
      results.replaceChildren(el('p', { role: 'status' }, aircraftProblem(book, filter.aircraftText)));
      return;
    }
    const data = historyData(book, { filter, today });
    heading.textContent = data.filtered ? 'Filter (on)' : 'Filter';
    const dated = data.years.length > 0;
    results.replaceChildren(...[
      notes(data, book),
      tiles(data, book),
      data.tiles.flights === 0 && data.hours.logged === 0 && el('p', {},
        data.filtered ? 'No flight matches this filter.' : 'No flights yet. Use New flight to add one.'),
      mapCard(data.visited),
      el('div', { class: 'charts' },
        dated && [
          YEAR_SERIES.map(series => yearCard(data, series)),
          cumulativeCard(data),
          monthsCard(data),
        ],
        data.models.length > 0 && modelsCard(data),
        dated && landingsCard(data),
        data.airports.length > 0 && airportsCard(data)),
    ].flat().filter(Boolean));
  };

  const bound = (key, node, event) => {
    node.value = filter[key] ?? '';
    node.addEventListener(event, () => {
      filter = { ...filter, [key]: node.value };
      draw();
    });
    return node;
  };
  const from = bound('from', el('input', { type: 'date', name: 'history-from' }), 'input');
  const to = bound('to', el('input', { type: 'date', name: 'history-to' }), 'input');
  const aircraft = aircraftFilter(book, 'history-aircraft', filter, changes => {
    filter = { ...filter, ...changes };
    draw();
  });
  aircraft.text.placeholder = 'All aircraft';

  draw();
  root.append(el('section', { class: 'history', 'aria-labelledby': 'history-title' },
    el('div', { class: 'section-head' },
      el('h2', { id: 'history-title' }, 'History'),
      reset,
      el('button', { type: 'button', class: 'button', 'data-action': 'print', onclick: () => window.print() },
        'Print')),
    el('details', { class: 'filter', open: Object.values(filter).some(Boolean) },
      heading,
      el('div', { class: 'fields' }, field('From date', from), field('To date', to), aircraft.node)),
    results));
}
