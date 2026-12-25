// The Reports page: printable logbook pages, students and instructors, and trips.

import { el, field, hours } from './dom.js';
import { dateText } from '../view.js';
import { LOG_COLUMNS, logbookData, peopleReport, tripReport } from '../reports.js';

// Goes before each printed title. A version that names itself on its 8710 page puts the name here.
const TITLE_PREFIX = 'Flightlog Classic: ';

const REPORTS = [['logbook', 'Logbook', 'Pilot logbook'], ['people', 'Students', 'Students and instructors'],
  ['trips', 'Trips', 'Trips']];
const SORT_NAMES = [['flown', 'Most flown'], ['longest', 'Longest'], ['hours', 'Most hours'], ['code', 'Airport code']];

// Kept while the pilot visits other pages.
let report = 'logbook';
let filter = {};
let sort = 'flown';

export function resetFilter() {
  report = 'logbook';
  filter = {};
  sort = 'flown';
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const title = name => TITLE_PREFIX + REPORTS.find(([key]) => key === name)[2];
const count = n => String(Math.round(n));

const range = () => {
  if (filter.from && filter.to) return `${dateText(filter.from)} to ${dateText(filter.to)}`;
  if (filter.from) return `From ${dateText(filter.from)}`;
  if (filter.to) return `To ${dateText(filter.to)}`;
  return 'All dates';
};

// The logbook has no aircraft filter, so its filter line does not mention one.
const filterText = book => {
  if (report === 'logbook') return range();
  const tail = book.aircraft.find(a => a.id === filter.aircraftId)?.tail;
  return `${range()}, ${tail ?? 'all aircraft'}`;
};

// ---- Logbook pages ----

const LOG_HEADS = ['Date', 'Model', 'Tail', 'From', 'To'];
const LOG_CLASSES = ['c-date', 'c-model', 'c-tail', 'c-apt', 'c-apt',
  ...LOG_COLUMNS.map(c => (c.kind === 'count' ? 'c-count' : 'c-hours')), 'c-remarks'];

const clip = (text, cls = '') => el('div', { class: `clip ${cls}` }, text);
const figureText = (column, value) => (column.kind === 'count' ? count(value) : hours(value));
// A row leaves what is zero blank, as a written logbook does.
const rowText = (column, value) => (value ? figureText(column, value) : '');

function logRow(row, aircraft) {
  const { flight, continued, values, xcUnknown, remarks } = row;
  const plane = flight && !continued ? aircraft.get(flight.aircraftId) : null;
  const identity = flight && !continued
    ? [flight.date || 'No date', plane?.model ?? '', plane?.tail ?? 'Unknown', flight.from, flight.to]
    : ['', '', '', '', ''];
  return el('tr', { class: continued ? 'continued' : false },
    // A model name may take both lines.
    identity.map((text, i) => el('td', {}, clip(text, i === 1 ? 'wrap' : ''))),
    LOG_COLUMNS.map(column => el('td', { class: 'num', 'data-col': column.key },
      clip(!values ? '' : column.key === 'xc' && xcUnknown ? '?' : rowText(column, values[column.key])))),
    el('td', { class: 'remarks' }, remarks.map(line => el('div', { class: 'clip' }, line))));
}

function logPage(page, number, of, book, aircraft, unknown) {
  const sumRow = (key, label, figures, first) => el('tr', { 'data-sum': key },
    el('th', { colspan: '5', scope: 'row' }, label),
    LOG_COLUMNS.map(column => el('td', { class: 'num', 'data-col': column.key }, figureText(column, figures[column.key]))),
    first && el('td', { class: 'certify', rowspan: '3' },
      el('p', {}, 'I certify that the entries in this log are true.'),
      el('div', { class: 'sign' }, el('span', {}, 'Signature'), el('span', { class: 'date-line' }, 'Date'))));
  return el('section', { class: 'log-page', 'data-page': String(number) },
    el('div', { class: 'log-head' },
      el('strong', {}, title('logbook')),
      el('span', {}, filterText(book)),
      el('span', {}, `Page ${number} of ${of}`)),
    el('table', { class: 'log' },
      el('colgroup', {}, LOG_CLASSES.map(cls => el('col', { class: cls }))),
      el('thead', {}, el('tr', {}, [...LOG_HEADS, ...LOG_COLUMNS.map(c => c.label), 'Remarks']
        .map(text => el('th', { scope: 'col' }, text)))),
      el('tbody', {}, page.rows.map(row => logRow(row, aircraft))),
      el('tfoot', {},
        sumRow('total', 'Totals this page', page.total, true),
        sumRow('forwarded', 'Amount forwarded', page.forwarded),
        sumRow('toDate', 'Total to date', page.toDate))),
    el('p', { class: 'log-foot' }, 'Totals are added before rounding, so printed figures may differ from their sum by '
      + `0.1.${unknown ? ' ? = unknown airport. Such legs, here or in the amount forwarded, have no cross-country counted.' : ''}`));
}

function logbook(book) {
  const data = logbookData(book, filter);
  if (data.reversed) return [el('p', { class: 'warning', role: 'alert' }, 'From is after To')];
  const aircraft = new Map(book.aircraft.map(a => [a.id, a]));
  return [
    el('p', { class: 'note screen-only', role: 'status' },
      `${plural(data.count, 'flight')} on ${plural(data.pages.length, 'page')}. Print on landscape paper, `
      + 'at 100% scale. Prior experience and every flight before the From date are in the first amount forwarded.'
      + (filter.to ? ' With a To date, the last total to date stops there and can differ from the Summary.' : '')),
    data.undated > 0 && el('p', { class: 'warning screen-only' },
      `${plural(data.undated, 'flight has', 'flights have')} no date, and ${data.undated === 1 ? 'is' : 'are'} `
      + 'counted as the earliest.'),
    data.xcUnknownLegs > 0 && el('p', { class: 'warning screen-only' },
      `${plural(data.xcUnknownLegs, 'leg has', 'legs have')} an unknown airport, counting those in the amount `
      + 'forwarded. Any cross-country time on such a leg is not counted.'),
    data.cut > 0 && el('p', { class: 'warning screen-only' },
      `${plural(data.cut, 'flight has', 'flights have')} remarks longer than a page, cut off with "…" in print.`),
    el('div', { class: 'log-scroll', tabindex: '0', role: 'region', 'aria-label': 'Logbook pages' },
      data.pages.map((page, i) => logPage(page, i + 1, data.pages.length, book, aircraft, data.xcUnknownLegs > 0))),
  ];
}

// ---- Students and instructors ----

const scrolled = table => el('div', { class: 'scroll' }, table);

function flightTable(entry, label, tails) {
  return scrolled(el('table', {},
    el('thead', {}, el('tr', {}, ['Date', 'Aircraft', 'Route', label].map(h => el('th', { scope: 'col' }, h)))),
    el('tbody', {}, entry.flights.map(({ flight, hours: given }) => el('tr', {},
      el('td', {}, dateText(flight.date) || 'No date'),
      el('td', {}, tails.get(flight.aircraftId) ?? 'Unknown'),
      el('td', {}, `${flight.from || '?'} to ${flight.to || '?'}`),
      el('td', {}, hours(given)))))));
}

// The flights are listed when asked for, and print only then.
function personItem(entry, name, label, tails) {
  const list = el('div', {});
  const details = el('details', { class: 'person', 'data-person': name },
    el('summary', {},
      el('span', { class: 'person-name' }, name),
      el('span', { class: 'person-hours' }, `${hours(entry.hours)} h`),
      el('span', { class: 'person-detail' }, `${plural(entry.count, 'flight')}, `
        + `${dateText(entry.first) || 'no date'} to ${dateText(entry.last) || 'no date'}`)),
    list);
  details.addEventListener('toggle', () => {
    if (details.open && !list.childElementCount) list.append(flightTable(entry, label, tails));
  });
  return details;
}

function peopleSection(book, kind, heading, label, tails) {
  const data = peopleReport(book, kind, filter);
  const one = kind === 'students' ? 'student' : 'instructor';
  return el('section', { class: 'people', 'data-people': kind },
    el('h3', {}, heading),
    data.rows.length === 0 && !data.unnamed && el('p', { class: 'note' }, `No ${one} in these flights.`),
    data.rows.map(row => personItem(row, row.name, label, tails)),
    data.unnamed && personItem(data.unnamed, `No ${one} named`, label, tails),
    data.rows.length > 0 && el('p', { class: 'note reconcile' },
      `The ${kind} above add up to ${hours(data.summed)} h. Counting each flight once, it is ${hours(data.once)} h.`));
}

function people(book) {
  const tails = new Map(book.aircraft.map(a => [a.id, a.tail]));
  return [
    el('p', { class: 'note' }, 'A flight with several names counts in full for each of them, so the names can add up '
      + 'to more than the logbook total. Prior experience names nobody, so it is not here. '
      + 'Open a name to list its flights; only open lists are printed.'),
    peopleSection(book, 'students', 'Students: instruction given', 'Instr. given', tails),
    peopleSection(book, 'instructors', 'Instructors: instruction received', 'Instr. received', tails),
  ];
}

// ---- Trips ----

const distanceText = nm => (nm === null ? 'unknown' : `${Math.round(nm)} nm`);

function tripTable(heading, rows, local) {
  const heads = local
    ? ['Airport', 'First', 'Last', 'Flights', 'Hours', 'Average']
    : ['Route', 'Each way', 'Distance', 'First', 'Last', 'Flights', 'Hours', 'Average'];
  return el('section', { class: 'trips', 'data-trips': local ? 'local' : 'routes' },
    el('h3', {}, heading),
    rows.length === 0 ? el('p', { class: 'note' }, 'None in these flights.') : scrolled(el('table', {},
      el('thead', {}, el('tr', {}, heads.map(h => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, rows.map(r => el('tr', {},
        el('th', { scope: 'row' }, local ? r.a : `${r.a} – ${r.b}`),
        [
          !local && `${r.a} to ${r.b}: ${r.there}, back: ${r.back}`,
          !local && distanceText(r.distance),
          dateText(r.first) || 'No date', dateText(r.last) || 'No date',
          String(r.flights), hours(r.hours), hours(r.average),
        ].filter(Boolean).map(text => el('td', {}, text))))))));
}

function trips(book) {
  const data = tripReport(book, filter, sort);
  return [
    el('p', { class: 'note' }, `Sorted by ${SORT_NAMES.find(([key]) => key === sort)[1].toLowerCase()}. `
      + 'Distance is the great circle between the two airports. Each leg is one flight; prior experience has none.'),
    data.skipped > 0 && el('p', { class: 'warning' },
      `${plural(data.skipped, 'flight has', 'flights have')} no departure or destination, and `
      + `${data.skipped === 1 ? 'is' : 'are'} not listed.`),
    tripTable('Routes', data.routes, false),
    tripTable('Local flights', data.locals, true),
  ];
}

const VIEWS = { logbook, people, trips };

export function render(root, ctx) {
  const { book } = ctx;
  if (!book.aircraft.some(a => a.id === filter.aircraftId)) delete filter.aircraftId;
  const results = el('div', { class: 'report-results' });
  const heading = el('summary', {}, 'Filter');
  const printHead = el('div', { class: 'print-head' });

  const from = el('input', { type: 'date', name: 'report-from' });
  const to = el('input', { type: 'date', name: 'report-to' });
  const aircraft = el('select', { name: 'report-aircraft' },
    el('option', { value: '' }, 'All aircraft'), book.aircraft.map(a => el('option', { value: a.id }, a.tail)));
  const order = el('select', { name: 'report-sort' }, SORT_NAMES.map(([key, label]) => el('option', { value: key }, label)));
  const aircraftField = field('Aircraft', aircraft);
  const sortField = field('Sort by', order, 'sort-field');

  const picker = el('div', { class: 'report-picker', role: 'group', 'aria-label': 'Report' },
    REPORTS.map(([key, label]) => el('button', {
      type: 'button', class: 'button', 'data-report': key,
      onclick: () => {
        report = key;
        draw();
      },
    }, label)));

  function draw() {
    for (const button of picker.children) {
      button.setAttribute('aria-pressed', String(button.dataset.report === report));
    }
    aircraftField.hidden = report === 'logbook';
    sortField.hidden = report !== 'trips';
    const on = filter.from || filter.to || (report !== 'logbook' && filter.aircraftId);
    heading.textContent = on ? 'Filter (on)' : 'Filter';
    // Each logbook page carries its own heading.
    printHead.hidden = report === 'logbook';
    printHead.replaceChildren(el('h2', {}, title(report)), el('p', {}, filterText(book)));
    results.replaceChildren(...VIEWS[report](book).flat().filter(Boolean));
  }

  const bind = (key, node, event) => {
    node.value = filter[key] ?? '';
    node.addEventListener(event, () => {
      filter = { ...filter, [key]: node.value };
      draw();
    });
  };
  bind('from', from, 'change');
  bind('to', to, 'change');
  bind('aircraftId', aircraft, 'change');
  order.value = sort;
  order.addEventListener('change', () => {
    sort = order.value;
    draw();
  });

  draw();
  root.append(el('section', { class: 'reports', 'aria-labelledby': 'reports-title' },
    el('div', { class: 'section-head screen-only' },
      el('h2', { id: 'reports-title' }, 'Reports'),
      el('button', { type: 'button', class: 'button primary', 'data-action': 'print', onclick: () => window.print() },
        'Print')),
    picker,
    el('details', { class: 'filter', open: !!(filter.from || filter.to || filter.aircraftId) },
      heading,
      el('div', { class: 'fields' }, field('From date', from), field('To date', to), aircraftField),
      el('div', { class: 'filter-foot' }, el('button', {
        type: 'button', class: 'button', 'data-action': 'clear-filter',
        onclick: () => {
          filter = {};
          for (const node of [from, to, aircraft]) node.value = '';
          draw();
        },
      }, 'Clear filter'))),
    el('div', { class: 'fields sort-row' }, sortField),
    printHead,
    results));
}
