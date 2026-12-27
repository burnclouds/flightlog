// The Patterns and Trends parts of the History page, drawn from patterns.js and trends.js.

import { el, hours } from './dom.js';
import { rowBars, namedBars, columns, line } from './charts.js';
import { card, none, table, opens } from './cards.js';
import { openTable, opener } from './open.js';
import { openDrill } from './drill.js';
import { patternData, MEASURES } from '../patterns.js';
import { trendData } from '../trends.js';
import { dateText } from '../view.js';
import { monthText, monthName, rangeText, DAYS } from '../drill.js';
import { amount } from '../drillbase.js';

const YEARS_SHOWN = 3;
// Kept while the pilot visits other pages.
let measure = 'hours';

export function resetPatterns() {
  measure = 'hours';
}

// The pop-ups call the hours measure after the totals' own key.
const keyOf = () => (measure === 'hours' ? 'total' : measure);
const shown = value => amount(keyOf(), value);
const average = value => (measure === 'hours' ? `${hours(value)} h` : `${hours(value)} ${measure}`);

const together = text => text.replaceAll(' ', '\u00a0');

function perYear({ years }) {
  if (!years.length) return none('No flights with a usable date.');
  const key = keyOf();
  const rows = years.map(({ year, month, week, left }) => ({
    cells: [
      String(year) + (left ? ` (${left})` : ''),
      // Held together, so that a narrow column breaks only after the colon.
      month ? `${together(monthText(month.key))}: ${together(shown(month.value))}` : '—',
      week ? `${together(`Week ${week.week}`)}: ${together(shown(week.value))}` : '—',
    ],
    // With only a week, the row opens that: the year has no flights of its own to show.
    node: left === 'early January' ? week && { kind: 'week', year, week: week.week, measure: key }
      : { kind: 'year', year, measure: key, only: 'placed' },
    nodes: {
      1: month && { kind: 'month', month: month.key, measure: key, only: 'placed' },
      2: week && { kind: 'week', year: week.year, week: week.week, measure: key },
    },
  }));
  return openTable('Busiest month and week of each year', ['Year', 'Busiest month', 'Busiest week'], rows, openDrill);
}

// One chart of the typical year. `unit` is month, week or day.
function typicalCard(title, name, unit, part, label) {
  const node = n => ({ kind: 'typical', unit, n, measure: keyOf() });
  const bars = part.rows.map(row => ({
    value: row.average,
    tip: `${label(row.n)}: ${average(row.average)} on average`,
    open: opens(node(row.n)),
    label: label(row.n),
    tick: unit === 'week' ? (row.n % 13 === 1 ? String(row.n) : '') : label(row.n),
  }));
  const some = part.rows.some(row => row.total > 0);
  const chart = () => {
    const words = `${title}. The figures are in the table below.`;
    if (unit === 'week') return columns(words, bars);
    return rowBars(words, bars.map(bar => ({ ...bar, parts: [[bar.value, 's-total']], value: average(bar.value) })));
  };
  return card(title, name, some ? [
    chart(),
    table(title, [unit === 'week' ? 'Week' : unit === 'day' ? 'Day' : 'Month', 'Average', 'All years'],
      part.rows.map(row => ({
        cells: [label(row.n), average(row.average), shown(row.total)], node: node(row.n),
      }))),
  ] : none(`No ${measure} in these years.`));
}

const yearsText = years => (years.length === 1 ? String(years[0])
  : `${years.length} years, ${years[0]} to ${years.at(-1)}`);

function typical(data) {
  const { typical: found, partly } = data;
  if (!found) {
    return [el('p', { class: 'note' }, 'Not enough to average: there is no full year yet. The first year of the '
      + 'logbook and the current year are left out' + (partly ? ', and so are years the filter covers only in part.' : '.'))];
  }
  const { months, weeks, days } = found;
  return [
    el('p', { class: 'note' }, `Averages over ${yearsText((months ?? weeks).years)}`
      + (months && weeks && String(months.years) !== String(weeks.years) ? ` (weeks: ${yearsText(weeks.years)})` : '')
      + '. The first year of the logbook and the current year are left out; a year with no flying counts as zero.'
      + (partly ? ' Years the date filter covers only in part are left out too.' : '')),
    el('div', { class: 'charts' },
      months && typicalCard('Average by month', 'typical-month', 'month', months, monthName),
      weeks && typicalCard('Average by week of year', 'typical-week', 'week', weeks, n => `Week ${n}`),
      days && typicalCard('Average by day of week', 'typical-day', 'day', days, n => DAYS[n].slice(0, 3))),
  ];
}

export function patternsSection(book, options) {
  const body = el('div', {});
  const draw = () => {
    const data = patternData(book, { ...options, measure });
    body.replaceChildren(...[
      card('Busiest month and week', 'per-year', perYear(data)),
      el('h4', {}, 'A typical year'),
      typical(data),
      data.impossible > 0 && el('p', { class: 'warning' },
        `${data.impossible} ${data.impossible === 1 ? 'flight has' : 'flights have'} a date that does not exist, `
        + 'and is not placed here.'),
    ].flat().filter(Boolean));
  };
  const buttons = Object.entries(MEASURES).map(([key, { label }]) => el('button', {
    type: 'button', class: 'button', 'data-measure': key, 'aria-pressed': String(key === measure),
    onclick: () => {
      measure = key;
      for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.measure === key));
      draw();
    },
  }, label));
  draw();
  return el('section', { class: 'patterns', 'aria-labelledby': 'patterns-title' },
    el('h3', { id: 'patterns-title' }, 'Patterns'),
    el('p', { class: 'note' }, 'Flights in an aircraft with a date. Prior experience, corrections and simulator '
      + 'sessions are not placed. Weeks run Sunday to Saturday; week 1 starts on the first Sunday of the year.'),
    el('div', { class: 'measures screen-only', role: 'group', 'aria-label': 'Measure' }, buttons),
    body);
}

function yearToDateCard({ ytd }) {
  const rows = [['This year', ytd.now], ['Last year', ytd.before]].map(([label, side]) => ({
    cells: [label, `${hours(side.total)} h`, String(side.flights), String(side.landings)],
    node: { kind: 'range', from: side.from, to: side.to },
  }));
  return card('This year against last', 'ytd',
    el('p', { class: 'note' },
      `1 January to ${dateText(ytd.now.to)}, against 1 January to ${dateText(ytd.before.to)}.`
      + (ytd.partly ? ' The date filter leaves only part of these periods.' : '')),
    openTable('This year against last', ['Period', 'Hours', 'Flights', 'Landings'], rows, openDrill));
}

function rollingCard({ rolling }) {
  const title = 'Hours in the last 12 months';
  if (rolling.length < 2) return card(title, 'rolling', none('Needs more than twelve months of flying.'));
  // The point for today covers part of two months, so it opens to its entries, not to whole months.
  const node = p => ({ kind: 'range', from: p.from, to: p.to, ...(!p.today && { by: 'month' }) });
  const until = p => (p.today ? dateText(p.to) : monthText(p.month));
  const points = rolling.map(p => ({
    value: p.total,
    tip: `12 months to ${until(p)}: ${hours(p.total)} h`,
    tick: p.month.endsWith('-01') && (rolling.length < 72 || Number(p.month.slice(0, 4)) % 5 === 0)
      ? p.month.slice(0, 4) : '',
    open: opens(node(p)),
  }));
  const decembers = rolling.filter((p, i) => p.month.endsWith('-12') || i === rolling.length - 1);
  return card(title, 'rolling',
    el('p', { class: 'note' }, 'Each point is the twelve months ending there.'),
    line(`Rolling 12-month hours from ${monthText(rolling[0].month)} to ${monthText(rolling.at(-1).month)}. `
      + 'Year-end figures are in the table below.', points, `${hours(rolling.at(-1).total)} h`),
    table(title, ['12 months to', 'Hours'], decembers.map(p => ({
      cells: [until(p), `${hours(p.total)} h`], node: node(p),
    }))));
}

const weeksText = n => `${n} ${n === 1 ? 'week' : 'weeks'}`;

function streakCard({ run, gap }) {
  const tile = (key, label, found, node, detail) => el('div', { 'data-tile': key },
    el('dt', {}, label),
    el('dd', {}, found ? opener(weeksText(found.weeks), node, openDrill, { class: 'tile-open' }) : '—'),
    found && el('dd', { class: 'tile-detail' }, detail));
  return card('Weeks', 'streaks', el('dl', { class: 'tiles' },
    tile('run', 'Longest run with a flight', run, run && { kind: 'run', from: run.from, to: run.to },
      run && rangeText(run.from, run.to)),
    tile('gap', 'Longest gap without one', gap, gap && { kind: 'gap', from: gap.from, to: gap.to },
      gap && `${rangeText(gap.from, gap.to)}${gap.ongoing ? ', not yet ended' : ''}`)));
}

function routesCard({ routes }) {
  const title = 'Most-flown routes by year';
  if (!routes.length) return card(title, 'routes', none('No route between two airports.'));
  const list = (caption, years) => openTable(caption, ['Route', 'Year', 'Flights', 'Hours'],
    years.flatMap(({ year, rows }) => rows.map(r => ({
      cells: [`${r.a} – ${r.b}`, String(year), String(r.flights), `${hours(r.hours)} h`],
      node: { kind: 'route', year, a: r.a, b: r.b },
    }))), openDrill);
  const earlier = routes.slice(YEARS_SHOWN);
  return card(title, 'routes',
    el('p', { class: 'note' }, 'Either direction, up to three a year. Local flights are not routes.'),
    list(title, routes.slice(0, YEARS_SHOWN)),
    earlier.length > 0 && el('details', { class: 'data' },
      el('summary', {}, 'Earlier years'), list(`${title}, earlier years`, earlier)));
}

function seasonCard({ seasons }, key, title) {
  if (!seasons.some(s => s[key] > 0)) return card(title, `season-${key}`, none(`No ${key} time.`));
  const node = s => ({ kind: 'season', season: s.key, measure: key });
  return card(title, `season-${key}`,
    namedBars(`${title}. The figures are in the table below.`, seasons.map(s => ({
      label: s.label,
      value: s[key],
      cls: key === 'night' ? 's-night' : 's-pic',
      text: `${hours(s[key])} h`,
      tip: `${s.label}: ${hours(s[key])} h`,
      open: opens(node(s)),
    }))),
    table(title, ['Season', 'Hours'], seasons.map(s => ({ cells: [s.label, hours(s[key])], node: node(s) }))));
}

export function trendsSection(book, options) {
  const data = trendData(book, options);
  return el('section', { class: 'patterns', 'aria-labelledby': 'trends-title' },
    el('h3', { id: 'trends-title' }, 'Trends'),
    el('p', { class: 'note' }, 'Dated corrections count in the hours and landings of this year against last, in '
      + 'the twelve-month line and in the seasons. They are not flights: they are left out of its flight counts, '
      + 'and of the weeks and routes.'),
    el('div', { class: 'charts' },
      yearToDateCard(data),
      rollingCard(data),
      streakCard(data),
      routesCard(data),
      seasonCard(data, 'night', 'Night hours by season'),
      seasonCard(data, 'instrument', 'Instrument hours by season')));
}
