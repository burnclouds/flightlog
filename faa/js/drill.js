// What a History pop-up shows: a serializable node names the figure tapped, and drillView gives its title,
// its amount, and the smaller figures or the flights that add up to it. This has the pop-ups about a time,
// and drillentity.js those about a thing. No DOM or storage.

import { totals, derive, findAircraft } from './calc.js';
import { isFlight } from './model.js';
import { hours, dateText } from './view.js';
import { historyData, datable } from './history.js';
import { placed, patternData, weekKey, yearOfDate, monthOfDate } from './patterns.js';
import { between } from './trends.js';
import { dayNumber, weekday, weekStart, weeksIn, isoOf } from './weeks.js';
import { MEASURES, DAYS, monthText, monthName, rangeText, amount, blank, shown, flightsOf, tableOf, workings }
  from './drillbase.js';
import { ENTITY_VIEWS } from './drillentity.js';

export { DAYS, monthText, monthName, rangeText };

// A run or a gap is tapped as a number of weeks, so that heads it; its flights and dates follow.
const byWeeks = (view, from, to, lines) => {
  const weeks = (dayNumber(to) - dayNumber(from) + 1) / 7;
  return { ...view, figure: `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`, lines };
};

const landingLines = (w, list) => {
  const t = w.add(list);
  return [{ label: 'Day', text: String(t.dayLdg) }, { label: 'Night', text: String(t.nightLdg) }];
};

const population = (w, only) => {
  if (only === 'placed') return placed(w.book, w).flights;
  return only === 'flights' ? w.real.filter(f => datable(f.date, w.today)) : w.dated;
};

// Said where a figure leaves corrections out, as busiest year and month do.
function correctionNote(w, list, only) {
  if (only !== 'flights' && only !== 'placed') return [];
  const left = w.of('total', list.filter(f => !isFlight(f) && w.inAircraft(f)));
  return left ? [`Corrections of ${hours(left)} h are not flights, and are not counted here.`] : [];
}

const VIEWS = {
  ...ENTITY_VIEWS,
  all(w, { measure }) {
    const value = MEASURES[measure].of(totals({ ...w.book, prior: w.prior }, w.flights));
    const usable = new Set(w.dated);
    const undated = w.flights.filter(f => !usable.has(f));
    const years = w.dated.length ? [yearOfDate(w.dated[0]), yearOfDate(w.dated.at(-1))] : null;
    const byYear = years && Array.from({ length: years[1] - years[0] + 1 }, (_, i) => years[0] + i);
    const prior = value - w.of(measure, w.flights);
    const late = w.of(measure, undated);
    return shown(measure === 'flights' ? 'Flights' : 'Total time', measure, value, {
      unplaced: prior + late,
      lines: [
        hours(prior) !== '0.0' && { label: 'Prior experience', text: amount(measure, prior) },
        undated.length > 0 && { label: 'Without a usable date', text: amount(measure, late), node: { kind: 'undated', measure } },
      ].filter(Boolean),
      notes: [[hours(prior) !== '0.0', 'Prior experience has no date, so it is in no year.'],
        [undated.length > 0, 'Flights without a usable date are in no year.']]
        .filter(([said]) => said).map(([, note]) => note),
      table: tableOf(w, 'Year', measure, (byYear ?? []).map(year => [String(year),
        w.dated.filter(f => yearOfDate(f) === year), { kind: 'year', year, measure }])),
    });
  },

  undated(w, { measure }) {
    const usable = new Set(w.dated);
    return flightsOf(w, 'Without a usable date', measure, w.flights.filter(f => !usable.has(f)));
  },

  year(w, { year, measure, only }) {
    const list = population(w, only).filter(f => yearOfDate(f) === year);
    // The year chart writes landings as day and night; Patterns, which has `only`, as one number.
    const split = measure === 'landings' && !only;
    const t = w.add(list);
    return shown(String(year), measure, w.of(measure, list), {
      ...(split && { figure: `${t.dayLdg} day, ${t.nightLdg} night` }),
      lines: split ? [{ label: 'Landings', text: String(t.dayLdg + t.nightLdg) }]
        : measure === 'landings' ? landingLines(w, list) : [],
      notes: correctionNote(w, w.dated.filter(f => yearOfDate(f) === year), only),
      table: tableOf(w, 'Month', measure, Array.from({ length: 12 }, (_, i) => {
        const month = `${year}-${String(i + 1).padStart(2, '0')}`;
        return [monthName(i + 1), list.filter(f => monthOfDate(f) === month),
          { kind: 'month', month, measure, ...(only && { only }) }];
      })),
    });
  },

  month(w, { month, measure, only }) {
    const list = population(w, only).filter(f => monthOfDate(f) === month);
    return flightsOf(w, monthText(month), measure, list, {
      lines: measure === 'landings' ? landingLines(w, list) : [],
      notes: correctionNote(w, w.dated.filter(f => monthOfDate(f) === month), only),
    });
  },

  week(w, { year, week, measure }) {
    const list = placed(w.book, w).flights.filter(f => weekKey(f) === `${year}-${week}`);
    const start = weekStart(year, week);
    return flightsOf(w, `Week ${week} of ${year}`, measure, list, { notes: [rangeText(isoOf(start), isoOf(start + 6))] });
  },

  weekday(w, { year, day, measure }) {
    const list = placed(w.book, w).flights
      .filter(f => yearOfDate(f) === year && weekday(dayNumber(f.date)) === day);
    return flightsOf(w, `${DAYS[day]}s of ${year}`, measure, list);
  },

  // One row of a typical year, year by year.
  typical(w, { unit, n, measure }) {
    const name = { month: 'months', week: 'weeks', day: 'days' }[unit];
    const { typical } = patternData(w.book, { filter: w.filter, today: w.today });
    const years = (typical?.[name]?.years ?? []).filter(year => unit !== 'week' || n <= weeksIn(year));
    const flights = placed(w.book, w).flights;
    const keyed = {
      month: year => {
        const month = `${year}-${String(n).padStart(2, '0')}`;
        return [f => monthOfDate(f) === month, { kind: 'month', month, measure, only: 'placed' }];
      },
      week: year => [f => weekKey(f) === `${year}-${n}`, { kind: 'week', year, week: n, measure }],
      day: year => [f => yearOfDate(f) === year && weekday(dayNumber(f.date)) === n,
        { kind: 'weekday', year, day: n, measure }],
    }[unit];
    const table = tableOf(w, 'Year', measure, years.map(year => {
      const [match, node] = keyed(year);
      return [String(year), flights.filter(match), node];
    }));
    const total = table.rows.reduce((sum, row) => sum + row.value, 0);
    const title = unit === 'month' ? monthName(n) : unit === 'week' ? `Week ${n}` : `${DAYS[n]}s`;
    const average = years.length ? total / years.length : 0;
    // Headed by the average, which is what was tapped; the rows add up to the total under it.
    return shown(`${title} in a typical year`, measure, total, {
      table,
      figure: measure === 'total' ? amount(measure, average) : `${hours(average)} ${measure}`,
      notes: ['The figure is the average of the years listed.'],
      lines: [{ label: years.length === 1 ? '1 year' : `All ${years.length} years`, text: amount(measure, total) }],
    });
  },

  range(w, { from, to, by }) {
    // By month, whole months count, with a date such as 30 February in its month, as the rolling total has it.
    const list = by === 'month'
      ? w.dated.filter(f => monthOfDate(f) >= from.slice(0, 7) && monthOfDate(f) <= to.slice(0, 7))
      : between(w.dated, from, to);
    const t = w.add(list);
    const more = {
      lines: [{ label: 'Flights', text: String(t.flights) }, { label: 'Landings', text: String(t.dayLdg + t.nightLdg) }],
    };
    if (by !== 'month') return flightsOf(w, rangeText(from, to), 'total', list, more);
    const months = [...new Set(list.map(monthOfDate))];
    return shown(rangeText(from, to), 'total', t.total, {
      ...more,
      table: tableOf(w, 'Month', 'total', months.map(month => [monthText(month),
        list.filter(f => monthOfDate(f) === month), { kind: 'month', month, measure: 'total' }])),
    });
  },

  run(w, { from, to }) {
    const list = between(placed(w.book, w).flights, from, to);
    return byWeeks(flightsOf(w, `Weeks in a row: ${rangeText(from, to)}`, 'flights', list), from, to,
      [{ label: 'Flights', text: String(list.length) }]);
  },

  gap(w, { from, to }) {
    const flights = placed(w.book, w).flights;
    const before = flights.filter(f => f.date < from).at(-1);
    const after = flights.find(f => f.date > to);
    const line = (label, f) => f && { label, text: dateText(f.date), node: { kind: 'flight', id: f.id } };
    const none = shown(`No flight: ${rangeText(from, to)}`, 'flights', 0, { flights: [] });
    return byWeeks(none, from, to, [{ label: 'Flights', text: '0' },
      line('Last flight before', before), line('Next flight', after)].filter(Boolean));
  },


  running(w, { month }) {
    const point = historyData(w.book, w).cumulative.find(p => p.month === month);
    const list = w.dated.filter(f => monthOfDate(f) === month);
    const inMonth = w.of('total', list);
    const value = point?.total ?? 0;
    return shown(`Total by the end of ${monthText(month)}`, 'total', value, {
      unplaced: value - inMonth,
      flights: w.listed(list, 'total'),
      lines: [{ label: 'Before this month', text: amount('total', value - inMonth) },
        { label: 'In this month', text: amount('total', inMonth) }],
    });
  },

  runningYear(w, { year }) {
    const value = historyData(w.book, w).cumulative.filter(p => p.month.startsWith(`${year}-`)).at(-1)?.total ?? 0;
    const inYear = VIEWS.year(w, { year, measure: 'total' });
    return shown(`Total by the end of ${year}`, 'total', value, {
      unplaced: value - inYear.value,
      table: inYear.table,
      lines: [{ label: `Before ${year}`, text: amount('total', value - inYear.value) },
        { label: `In ${year}`, text: amount('total', inYear.value) }],
    });
  },



  // `headline` is 'distance' where it was the distance that was tapped.
  flight(w, { id, headline }) {
    const flight = w.book.flights.find(f => f.id === id);
    if (!flight) return { ...blank, title: 'Flight', figure: '', notes: ['This flight is no longer in the logbook.'] };
    const { date, tail, from, to, total } = w.row(flight, 'total');
    const { distance } = derive(flight, w.book);
    const far = distance === null || !findAircraft(w.book, flight.aircraftId) ? null : `${Math.round(distance)} nm`;
    const byDistance = headline === 'distance' && distance !== null;
    return {
      ...blank,
      title: `${dateText(date) || 'No date'}, ${tail}, ${from || '?'} to ${to || '?'}`,
      value: total,
      figure: byDistance ? `${Math.round(distance)} nm` : `${hours(total)} h`,
      lines: byDistance ? [{ label: 'Hours', text: `${hours(total)} h` }] : far ? [{ label: 'Distance', text: far }] : [],
      flight: id,
    };
  },
};

export const drillView = (book, options, node) => VIEWS[node.kind](workings(book, options), node);
