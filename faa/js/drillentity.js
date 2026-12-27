// The pop-ups about a thing rather than a time: airports, aircraft, models, routes, seasons and simulators.
// No DOM or storage.

import { totals } from './calc.js';
import { findAirport } from './model.js';
import { hours, dateText } from './view.js';
import { airportVisits, touched, modelOf } from './history.js';
import { placed, yearOfDate } from './patterns.js';
import { SEASONS, inSeason } from './trends.js';
import { routeOf } from './reports.js';
import { MEASURES, amount, blank, shown, flightsOf } from './drillbase.js';

export const ENTITY_VIEWS = {
  airports(w) {
    const visits = airportVisits(w.book, w.real, w.today);
    return {
      ...blank,
      title: 'Airports visited',
      value: visits.length,
      figure: String(visits.length),
      table: {
        counted: 'rows',
        heads: ['Airport', 'Flights', 'First', 'Last'],
        rows: visits.map(a => ({
          label: a.name ? `${a.code}, ${a.name}` : a.code,
          value: 1,
          cells: [String(a.flights), dateText(a.first) || '—', dateText(a.last) || '—'],
          node: { kind: 'airport', code: a.code },
        })),
      },
    };
  },

  airport(w, { code }) {
    const list = w.real.filter(f => touched(w.book, f).has(code));
    const name = findAirport(w.book.airports, code)?.name;
    return flightsOf(w, name ? `${code}, ${name}` : code, 'flights', list, {
      lines: [{ label: 'Hours', text: amount('total', w.of('total', list)) }],
    });
  },

  fleet(w) {
    const byId = new Map();
    for (const f of w.real) {
      if (!f.aircraftId) continue;
      if (!byId.has(f.aircraftId)) byId.set(f.aircraftId, []);
      byId.get(f.aircraftId).push(f);
    }
    const rows = [...byId].map(([id, list]) => ({
      label: w.aircraft.get(id)?.tail ?? 'Unknown aircraft',
      value: 1,
      flights: list.length,
      cells: [String(list.length), `${hours(w.of('total', list))} h`],
      node: { kind: 'aircraft', id },
    })).sort((a, b) => b.flights - a.flights || a.label.localeCompare(b.label));
    return {
      ...blank,
      title: 'Aircraft flown',
      value: rows.length,
      figure: String(rows.length),
      notes: ['Simulators are not counted.'],
      table: { counted: 'rows', heads: ['Aircraft', 'Flights', 'Hours'], rows },
    };
  },

  aircraft(w, { id }) {
    const list = w.real.filter(f => f.aircraftId === id);
    return flightsOf(w, w.aircraft.get(id)?.tail ?? 'Unknown aircraft', 'flights', list, {
      lines: [{ label: 'Hours', text: amount('total', w.of('total', list)) }],
    });
  },

  model(w, { model }) {
    const name = modelOf(w.book);
    const same = entry => name(entry).toUpperCase() === model && w.inAircraft(entry);
    const flights = w.flights.filter(same);
    const earlier = w.prior.filter(same);
    const value = totals({ ...w.book, prior: earlier }, flights).total;
    const prior = value - w.of('total', flights);
    const first = flights[0] ?? earlier[0];
    return shown(first ? name(first) : model, 'total', value, {
      unplaced: prior,
      flights: w.listed(flights, 'total'),
      lines: hours(prior) !== '0.0' ? [{ label: 'Prior experience', text: amount('total', prior) }] : [],
    });
  },

  sim(w) {
    const value = totals({ ...w.book, prior: w.prior }, w.flights).sim;
    const rows = w.flights.map(f => ({ ...w.row(f, 'total'), value: w.add([f]).sim })).filter(r => r.value);
    const prior = value - w.add(w.flights).sim;
    return {
      ...blank,
      title: 'Simulator time',
      measure: 'total',
      value,
      figure: `${hours(value)} h`,
      flights: rows.map(r => ({ ...r, total: r.value })),
      unplaced: prior,
      lines: hours(prior) !== '0.0' ? [{ label: 'Prior experience', text: `${hours(prior)} h` }] : [],
      notes: ['Simulator time is not flight time.'],
    };
  },

  route(w, { year, a, b }) {
    const list = placed(w.book, w).flights.filter(f => {
      const ends = yearOfDate(f) === year && routeOf(w.book, f);
      return ends && ends[0] === a && ends[1] === b;
    });
    return flightsOf(w, `${a} and ${b}, ${year}`, 'flights', list, {
      lines: [{ label: 'Hours', text: amount('total', w.of('total', list)) }],
    });
  },

  season(w, { season, measure }) {
    const list = w.dated.filter(f => w.inAircraft(f) && inSeason(f, season));
    const { label } = SEASONS.find(s => s.key === season);
    return flightsOf(w, `${MEASURES[measure].label}, ${label}`, measure, list,
      { notes: ['Every year taken together. Simulator sessions are not flight time.'] });
  },
};
