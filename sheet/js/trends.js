// How the flying is going: this year against last, the twelve months behind each month, weeks in a row,
// routes and seasons. No DOM or storage.

import { selection, datable, group } from './history.js';
import { placed, yearOfDate } from './patterns.js';
import { tripReport } from './reports.js';
import { dayNumber, isoOf, sundayOf } from './weeks.js';

export const SEASONS = [
  { key: 'winter', label: 'Dec–Feb', months: ['12', '01', '02'] },
  { key: 'spring', label: 'Mar–May', months: ['03', '04', '05'] },
  { key: 'summer', label: 'Jun–Aug', months: ['06', '07', '08'] },
  { key: 'autumn', label: 'Sep–Nov', months: ['09', '10', '11'] },
];
const ROUTES_SHOWN = 3;

export const inSeason = (flight, season) => SEASONS.find(s => s.key === season).months.includes(flight.date.slice(5, 7));

const monthNumber = date => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
const firstOf = n => `${Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, '0')}-01`;
const lastOf = n => isoOf(dayNumber(firstOf(n + 1)) - 1);

// The same day a year before; 28 February for the 29th.
function yearBefore(date) {
  const last = Number(date.slice(0, 4)) - 1;
  const same = `${last}${date.slice(4)}`;
  return dayNumber(same) === null ? `${last}-02-28` : same;
}

export const between = (list, from, to) => list.filter(f => f.date >= from && f.date <= to);

function yearToDate(dated, add, filter, today) {
  const last = Number(today.slice(0, 4)) - 1;
  const side = (from, to) => {
    const t = add(between(dated, from, to));
    return { from, to, total: t.total, flights: t.flights, landings: t.dayLdg + t.nightLdg };
  };
  const now = side(`${last + 1}-01-01`, today);
  const before = side(`${last}-01-01`, yearBefore(today));
  // A date filter may leave only part of either period.
  const partly = (!!filter.from && filter.from > before.from) || (!!filter.to && filter.to < now.to);
  return { now, before, partly };
}

// One point to a month. This month's is of the twelve months that end today, not at the month's end.
function rollingYear(dated, add, end, today) {
  if (!dated.length) return [];
  // Each month is added up once, or a long logbook is slow to draw.
  const inMonth = new Map([...group(dated, f => monthNumber(f.date))].map(([n, list]) => [n, add(list).total]));
  const points = [];
  for (let n = monthNumber(dated[0].date) + 11; n <= end; n++) {
    let total = 0;
    for (let m = n - 11; m <= n; m++) total += inMonth.get(m) ?? 0;
    const month = firstOf(n).slice(0, 7);
    if (n === monthNumber(today)) {
      const from = isoOf(dayNumber(yearBefore(today)) + 1);
      points.push({ month, from, to: today, total: add(between(dated, from, today)).total, today: true });
    } else points.push({ month, from: firstOf(n - 11), to: lastOf(n), total, today: false });
  }
  return points;
}

// Weeks are numbered without regard to years: each by its Sunday.
function streaks(flights, last, running) {
  const weeks = [...new Set(flights.map(f => sundayOf(dayNumber(f.date))))].sort((a, b) => a - b);
  if (!weeks.length) return { run: null, gap: null };
  let run = { start: weeks[0], count: 1 };
  let now = run;
  let gap = null;
  const spare = (start, end, ongoing) => {
    const count = (end - start) / 7;
    if (count > (gap?.weeks ?? 0)) gap = { weeks: count, from: isoOf(start), to: isoOf(end - 1), ongoing };
  };
  weeks.slice(1).forEach((week, i) => {
    if (week === weeks[i] + 7) now = { start: now.start, count: now.count + 1 };
    else {
      spare(weeks[i] + 7, week, false);
      now = { start: week, count: 1 };
    }
    if (now.count > run.count) run = now;
  });
  // Since the last flight, up to the week still running, or the one a To date ends in.
  spare(weeks.at(-1) + 7, sundayOf(dayNumber(last)), running);
  return { run: { weeks: run.count, from: isoOf(run.start), to: isoOf(run.start + 7 * run.count - 1) }, gap };
}

// The newest year first.
function routesByYear(book, flights) {
  return [...group(flights, yearOfDate)].map(([year, list]) => ({
    year,
    rows: tripReport({ ...book, flights: list }).routes
      .sort((a, b) => b.flights - a.flights || b.hours - a.hours)
      .slice(0, ROUTES_SHOWN)
      .map(({ a, b, flights: count, hours }) => ({ a, b, flights: count, hours })),
  })).filter(year => year.rows.length).sort((a, b) => b.year - a.year);
}

export function trendData(book, { filter = {}, today }) {
  const { dated, add, inAircraft } = selection(book, { filter, today });
  const { flights } = placed(book, { filter, today });
  const end = datable(filter.to, today) ? filter.to : today;
  const entries = dated.filter(inAircraft);
  return {
    ytd: yearToDate(dated, add, filter, today),
    rolling: rollingYear(dated, add, monthNumber(end), today),
    ...streaks(flights, end, end === today),
    routes: routesByYear(book, flights),
    seasons: SEASONS.map(({ key, label }) => {
      const t = add(entries.filter(f => inSeason(f, key)));
      return { key, label, night: t.night, instrument: t.instrument };
    }),
  };
}
