// The Reports page: printable logbook pages, students and instructors, and trips.

import { el, field, hours } from './dom.js';
import { dateText, soloNote } from '../view.js';
import { aircraftFilter, aircraftProblem } from './searchbox.js';
import { dataTable, isTableSet } from './datatable.js';
import {
  LOG_COLUMNS, TABLE_COLUMNS, PEOPLE_COLUMNS, ROUTE_COLUMNS, LOCAL_COLUMNS, personColumns, peopleTotals,
  logbookData, peopleReport, tripReport, flightTableData, flightTableTotals,
} from '../reports.js';

// Goes before each printed title. A version that names itself on its 8710 page puts the name here.
const TITLE_PREFIX = '';

const REPORTS = [['logbook', 'Logbook', 'Pilot logbook'], ['table', 'Flight table', 'Flight table'],
  ['people', 'Students', 'Students and instructors'], ['trips', 'Trips', 'Trips']];
// Each report table's own order, which is not a sort the pilot has set. People start in the order given: by
// name, the row with no name last.
const NEWEST = { key: 'date', dir: 'desc' };
const MOST_FLOWN = { key: 'flights', dir: 'desc' };
const TABLE_SORTS = { table: NEWEST, students: null, instructors: null, routes: MOST_FLOWN, locals: MOST_FLOWN };

// Kept while the pilot visits other pages.
let report = 'logbook';
let filter = {};
// The column filters and sort of every report table, each made when first shown.
let tables = {};
// The names whose flights are listed. Not a filter or a sort, so reset leaves them.
let opened = new Set();

// `own` is the table's own order. A table of one name's flights has a name of its own, and is newest first.
function tableState(name, own = TABLE_SORTS[name]) {
  tables[name] ??= { filters: {}, sort: own && { ...own }, own };
  return tables[name];
}

// Every filter and sort on the page, but not which report is open.
function clearAll() {
  filter = {};
  tables = {};
}

export function resetFilter() {
  report = 'logbook';
  opened = new Set();
  clearAll();
}

const anythingSet = () => !!(filter.from || filter.to || filter.aircraftId || filter.aircraftText
  || Object.values(tables).some(state => isTableSet(state, state.own)));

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
  return `${range()}, ${filter.aircraftText ? `aircraft “${filter.aircraftText}” not chosen` : tail ?? 'all aircraft'}`;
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

function logPage(page, number, of, book, aircraft, unknown, solo) {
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
      + `0.1.${unknown ? ' ? = unknown airport. Such legs, here or in the amount forwarded, have no cross-country counted.' : ''}`
      + `${solo ? ` ${solo}` : ''}`));
}

function logbook(book) {
  const data = logbookData(book, filter);
  if (data.reversed) return [el('p', { class: 'warning', role: 'alert' }, 'From is after To')];
  const aircraft = new Map(book.aircraft.map(a => [a.id, a]));
  const solo = soloNote(book);
  return [
    solo && el('p', { class: 'warning screen-only solo-note' }, solo),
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
      data.pages.map((page, i) => logPage(page, i + 1, data.pages.length, book, aircraft, data.xcUnknownLegs > 0, solo))),
  ];
}

// ---- Flight table ----

const TOTALLED = TABLE_COLUMNS.slice(5, -1);

function footRow(book, shown) {
  const sums = flightTableTotals(book, shown);
  return el('tr', { 'data-sum': 'shown' },
    el('th', { colspan: '5', scope: 'row' }, 'Totals of the flights shown'),
    TOTALLED.map(column => el('td', { class: 'num', 'data-col': column.key },
      column.type === 'count' ? count(sums[column.key]) : hours(sums[column.key]))),
    el('td', {}));
}

function tableReport(book, onChange) {
  const { rows } = flightTableData(book, filter);
  const solo = soloNote(book);
  return [solo && el('p', { class: 'warning solo-note' }, solo), dataTable({
    columns: TABLE_COLUMNS,
    rows,
    state: tableState('table'),
    label: title('table'),
    caption: shown => `Shown: ${shown.length} of ${plural(rows.length, 'flight')}. Prior experience is not included.`,
    note: shown => (shown.some(row => row.xcUnknown)
      ? '? = unknown airport. Such legs have no cross-country counted.' : ''),
    footer: shown => footRow(book, shown),
    onChange,
  })];
}

// ---- Students and instructors ----

function peopleSection(book, kind, heading, label, tails, onChange) {
  const data = peopleReport(book, kind, filter);
  const one = kind === 'students' ? 'student' : 'instructor';
  const rows = [...data.rows, ...(data.unnamed ? [{ ...data.unnamed, id: '', name: `No ${one} named` }] : [])];
  const columns = personColumns(label, tails);
  const key = row => `${kind}:${row.id}`;
  return el('section', { class: 'people', 'data-people': kind },
    el('h3', {}, heading),
    rows.length === 0 ? el('p', { class: 'note' }, `No ${one} in these flights.`) : dataTable({
      columns: PEOPLE_COLUMNS,
      rows,
      state: tableState(kind),
      label: kind === 'students' ? 'Students' : 'Instructors',
      note: shown => {
        if (!shown.some(row => row.id)) return '';
        const { summed, once } = peopleTotals(book, kind, shown);
        return `The ${kind} above add up to ${hours(summed)} h. Counting each flight once, it is ${hours(once)} h.`;
      },
      onChange,
      detail: {
        column: 'name',
        isOpen: row => opened.has(key(row)),
        setOpen: (row, open) => opened[open ? 'add' : 'delete'](key(row)),
        build: row => dataTable({
          columns,
          rows: row.flights,
          state: tableState(key(row), NEWEST),
          label: `flights with ${row.name}${row.id ? ` as ${one}` : ''}`,
          onChange,
        }),
      },
    }));
}

function people(book, onChange) {
  const tails = new Map(book.aircraft.map(a => [a.id, a.tail]));
  return [
    el('p', { class: 'note' }, 'A flight with several names counts in full for each of them, so the names can add up '
      + 'to more than the logbook total. Prior experience names nobody, so it is not here. '
      + 'Open a name to list its flights; only open lists are printed.'),
    peopleSection(book, 'students', 'Students: instruction given', 'Instr. given', tails, onChange),
    peopleSection(book, 'instructors', 'Instructors: instruction received', 'Instr. received', tails, onChange),
  ];
}

// ---- Trips ----

function tripTable(name, heading, columns, rows, onChange) {
  return el('section', { class: 'trips', 'data-trips': name === 'locals' ? 'local' : 'routes' },
    el('h3', {}, heading),
    rows.length === 0 ? el('p', { class: 'note' }, 'None in these flights.')
      : dataTable({ columns, rows, state: tableState(name), label: heading, onChange }));
}

function trips(book, onChange) {
  const data = tripReport(book, filter);
  return [
    el('p', { class: 'note' },
      'One way is the great circle between the two airports, and Total dist is that times the flights. '
      + 'Fastest and Slowest are the shortest and longest logged time of a single flight, either way. '
      + 'Each leg is one flight; prior experience has none.'),
    data.skipped > 0 && el('p', { class: 'warning' },
      `${plural(data.skipped, 'flight has', 'flights have')} no departure or destination, and `
      + `${data.skipped === 1 ? 'is' : 'are'} not listed.`),
    tripTable('routes', 'Routes', ROUTE_COLUMNS, data.routes, onChange),
    tripTable('locals', 'Local flights', LOCAL_COLUMNS, data.locals, onChange),
  ];
}

const VIEWS = { logbook, table: tableReport, people, trips };

export function render(root, ctx) {
  const { book } = ctx;
  if (!book.aircraft.some(a => a.id === filter.aircraftId)) delete filter.aircraftId;
  const results = el('div', { class: 'report-results' });
  const heading = el('summary', {}, 'Filter');
  const printHead = el('div', { class: 'print-head' });

  const from = el('input', { type: 'date', name: 'report-from' });
  const to = el('input', { type: 'date', name: 'report-to' });
  const aircraft = aircraftFilter(book, 'report-aircraft', filter, changes => {
    filter = { ...filter, ...changes };
    draw();
  });
  aircraft.text.placeholder = 'All aircraft';

  const picker = el('div', { class: 'report-picker', role: 'group', 'aria-label': 'Report' },
    REPORTS.map(([key, label]) => el('button', {
      type: 'button', class: 'button', 'data-report': key,
      onclick: () => {
        report = key;
        draw();
      },
    }, label)));

  const reset = el('button', {
    type: 'button', class: 'button', 'data-action': 'reset-all',
    onclick: () => {
      clearAll();
      for (const node of [from, to]) node.value = '';
      aircraft.set('');
      draw();
      // The button is now hidden, and would take the focus with it.
      heading.focus({ preventScroll: true });
    },
  }, 'Reset filters and sorting');

  const tableChanged = () => {
    reset.hidden = !anythingSet();
  };

  function draw() {
    for (const button of picker.children) {
      button.setAttribute('aria-pressed', String(button.dataset.report === report));
    }
    aircraft.node.hidden = report === 'logbook';
    const on = filter.from || filter.to || (report !== 'logbook' && (filter.aircraftId || filter.aircraftText));
    heading.textContent = on ? 'Filter (on)' : 'Filter';
    // Each logbook page carries its own heading.
    printHead.hidden = report === 'logbook';
    printHead.replaceChildren(el('h2', {}, title(report)), el('p', {}, filterText(book)));
    reset.hidden = !anythingSet();
    // Aircraft text that names none shows no flights, rather than all of them. The logbook has no such filter.
    const unnamed = report !== 'logbook' && filter.aircraftText;
    results.replaceChildren(...unnamed ? [el('p', { role: 'status' }, aircraftProblem(book, unnamed))]
      : VIEWS[report](book, tableChanged).flat().filter(Boolean));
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

  draw();
  root.append(el('section', { class: 'reports', 'aria-labelledby': 'reports-title' },
    el('div', { class: 'section-head screen-only' },
      el('h2', { id: 'reports-title' }, 'Reports'),
      reset,
      el('button', { type: 'button', class: 'button primary', 'data-action': 'print', onclick: () => window.print() },
        'Print')),
    picker,
    el('details', { class: 'filter', open: !!(filter.from || filter.to || filter.aircraftId || filter.aircraftText) },
      heading,
      el('div', { class: 'fields' }, field('From date', from), field('To date', to), aircraft.node)),
    printHead,
    results));
}
