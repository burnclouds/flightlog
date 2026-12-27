// When the flying happens: each year's busiest month and week, and a typical year. Only flights in an
// aircraft with a date that exists are placed. No DOM or storage.

import { selection, datable, group, largest } from './history.js';
import { dayNumber, weekday, weekOf, weekStart, weeksIn, isoOf } from './weeks.js';

export const MEASURES = {
  hours: { label: 'Hours', of: t => t.total },
  flights: { label: 'Flights', of: t => t.flights },
  landings: { label: 'Landings', of: t => t.dayLdg + t.nightLdg },
};

// The flights patterns are made of. `impossible` counts those left out for a date such as 30 February.
export function placed(book, options) {
  const chosen = selection(book, options);
  const real = chosen.real.filter(f => datable(f.date, options.today));
  const flights = real.filter(f => dayNumber(f.date) !== null);
  return { ...chosen, flights, impossible: real.length - flights.length };
}

export const yearOfDate = flight => Number(flight.date.slice(0, 4));
export const monthOfDate = flight => flight.date.slice(0, 7);
export const weekKey = flight => {
  const { year, week } = weekOf(flight.date);
  return `${year}-${week}`;
};

const span = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

// The years an average is made of. The first year of the whole logbook, taken from what can be placed, and
// the one still running are left out, and so is a year that a date filter covers only in part. Week years begin and end on their own days.
function fullYears(book, { filter = {}, today }) {
  const all = placed(book, { today }).flights;
  if (!all.length) return { first: null, months: [], weeks: [], partly: false };
  const first = yearOfDate(all[0]);
  const covered = (from, to) => (!filter.from || filter.from <= from) && (!filter.to || filter.to >= to);
  const calendar = span(first + 1, Number(today.slice(0, 4)) - 1);
  const weekly = span(first + 1, weekOf(today).year - 1);
  const months = calendar.filter(y => covered(`${y}-01-01`, `${y}-12-31`));
  const weeks = weekly.filter(y => covered(isoOf(weekStart(y, 1)), isoOf(weekStart(y + 1, 1) - 1)));
  return { first, months, weeks, partly: months.length < calendar.length || weeks.length < weekly.length };
}

export function patternData(book, { filter = {}, today, measure = 'hours' }) {
  const { flights, add, impossible } = placed(book, { filter, today });
  const value = list => MEASURES[measure].of(add(list));
  const inMonth = group(flights, monthOfDate);
  const inWeek = group(flights, weekKey);
  const full = fullYears(book, { filter, today });

  const valued = groups => [...groups].map(([key, list]) => ({ key, value: value(list) }));
  const months = valued(inMonth);
  const weeks = valued(inWeek).map(({ key, value: v }) => {
    const [year, week] = key.split('-').map(Number);
    return { year, week, value: v };
  });
  const found = [...months.map(m => Number(m.key.slice(0, 4))), ...weeks.map(w => w.year)];
  const now = Number(today.slice(0, 4));
  const years = !found.length ? [] : span(Math.min(...found), Math.max(...found)).map(year => {
    const month = largest(months.filter(m => m.key.startsWith(`${year}-`)), m => m.value);
    const week = largest(weeks.filter(w => w.year === year), w => w.value);
    return {
      year,
      month: month && { key: month.key, value: month.value },
      week,
      // A week and no month: only the first days of the next January belong to it.
      left: (!month && week && 'early January') || (year === full.first && 'first year')
        || (year === now && 'this year') || null,
    };
  });

  // `of` gives the flights of one year in one row of a typical year.
  const rows = (numbers, list, of) => numbers.map(n => {
    const having = list.filter(year => of.has(year, n));
    const total = value(having.flatMap(year => of.flights(year, n)));
    return { n, total, count: having.length, average: having.length ? total / having.length : 0 };
  });
  const every = () => true;
  const byDay = group(flights, f => `${yearOfDate(f)}-${weekday(dayNumber(f.date))}`);
  const typical = !full.months.length && !full.weeks.length ? null : {
    months: full.months.length ? {
      years: full.months,
      rows: rows(span(1, 12), full.months,
        { has: every, flights: (y, n) => inMonth.get(`${y}-${String(n).padStart(2, '0')}`) ?? [] }),
    } : null,
    weeks: full.weeks.length ? {
      years: full.weeks,
      rows: rows(span(1, Math.max(...full.weeks.map(weeksIn))), full.weeks,
        { has: (y, n) => n <= weeksIn(y), flights: (y, n) => inWeek.get(`${y}-${n}`) ?? [] }),
    } : null,
    days: full.months.length ? {
      years: full.months,
      rows: rows(span(0, 6), full.months, { has: every, flights: (y, n) => byDay.get(`${y}-${n}`) ?? [] }),
    } : null,
  };
  return { measure, years, typical, partly: full.partly, impossible };
}
