// Which flights the list shows, in what order, and their totals. No DOM or storage.

import { derive, filterFlights, totals } from './calc.js';
import { flightsBehind } from './view.js';
import { code } from './flightform.js';

const newestFirst = (a, b) => b.date.localeCompare(a.date) || Date.parse(b.updated) - Date.parse(a.updated);

export const isFiltered = filter => Object.entries(filter)
  .some(([key, value]) => (key === 'airport' ? code(value) : value));

// `filter` is {from, to, aircraftId, airport, unknownOnly}; `figure` is a key of the totals.
export function listFlights(book, filter = {}, figure = null) {
  let flights = filterFlights(book, { ...filter, airport: code(filter.airport) });
  if (figure) flights = flightsBehind({ ...book, flights }, figure);
  const unknown = new Set(flights.filter(f => derive(f, book).xcUnknown).map(f => f.id));
  if (filter.unknownOnly) flights = flights.filter(f => unknown.has(f.id));
  return {
    // Reversed first: of two that tie, the later one in the book comes first.
    flights: [...flights].reverse().sort(newestFirst),
    unknown,
    totals: totals(book, flights, { prior: false }),
  };
}
