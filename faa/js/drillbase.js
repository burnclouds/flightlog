// What the History pop-ups are made with: the measures, their words, and the workings every one starts
// from. No DOM or storage.

import { isSimulator } from './calc.js';
import { isFlight } from './model.js';
import { hours, dateText } from './view.js';
import { selection } from './history.js';

export const MEASURES = {
  total: { label: 'Hours', of: t => t.total },
  pic: { label: 'PIC hours', of: t => t.pic },
  given: { label: 'Instruction given', of: t => t.given },
  night: { label: 'Night hours', of: t => t.night },
  instrument: { label: 'Instrument hours', of: t => t.instrument },
  flights: { label: 'Flights', of: t => t.flights, one: 'flight' },
  landings: { label: 'Landings', of: t => t.dayLdg + t.nightLdg, one: 'landing' },
};
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const monthText = month => dateText(`${month}-01`).slice(2);
export const monthName = n => monthText(`2001-${String(n).padStart(2, '0')}`).slice(0, 3);
export const weekText = (year, week) => `week ${week} of ${year}`;
export const rangeText = (from, to) => `${dateText(from)} to ${dateText(to)}`;

export function amount(measure, value) {
  const { one } = MEASURES[measure];
  return one ? `${value} ${value === 1 ? one : `${one}s`}` : `${hours(value)} h`;
}

// What every node is worked out from.
export function workings(book, { filter, today }) {
  const chosen = selection(book, { filter, today });
  const aircraft = new Map(book.aircraft.map(a => [a.id, a]));
  const of = (measure, list) => MEASURES[measure].of(chosen.add(list));
  const isReal = f => isFlight(f) && chosen.inAircraft(f);
  const row = (flight, measure) => {
    const t = chosen.add([flight]);
    return {
      id: flight.id,
      date: flight.date ?? '',
      tail: aircraft.get(flight.aircraftId)?.tail ?? 'Unknown',
      from: flight.from ?? '',
      to: flight.to ?? '',
      mark: (!isFlight(flight) && 'Correction') || (isSimulator(aircraft.get(flight.aircraftId)) && 'Simulator') || '',
      total: t.total,
      dayLdg: t.dayLdg,
      nightLdg: t.nightLdg,
      value: MEASURES[measure].of(t),
    };
  };
  // Those of a list that are part of a figure: any that add to it, and in hours or flights every flight.
  const listed = (list, measure) => list.map(f => [f, row(f, measure)])
    .filter(([f, r]) => r.value || ((measure === 'total' || measure === 'flights') && isReal(f)))
    .map(([, r]) => r);
  return { book, filter, today, ...chosen, aircraft, of, row, listed };
}

export const blank = { value: 0, lines: [], notes: [], table: null, flights: null, flight: null, unplaced: 0 };
export const shown = (title, measure, value, more) => ({
  ...blank, title, measure, value, figure: amount(measure, value), ...more,
});
export const flightsOf = (w, title, measure, list, more = {}) => (
  shown(title, measure, w.of(measure, list), { flights: w.listed(list, measure), ...more }));

// Rows of smaller figures, each [label, list, node].
export const tableOf = (w, head, measure, rows) => ({
  heads: [head, MEASURES[measure].label],
  rows: rows.map(([label, list, node]) => {
    const value = w.of(measure, list);
    return { label, value, cells: [amount(measure, value)], node };
  }),
});
