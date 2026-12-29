// Which flights the list shows, in what order, and their totals. No DOM or storage.

import { derive, filterFlights, totals } from './calc.js';
import { flightsBehind } from './view.js';
import { code } from './flightform.js';
import { aboard } from './people.js';

const newestFirst = (a, b) => b.date.localeCompare(a.date) || Date.parse(b.updated) - Date.parse(a.updated);

// The order of the logbook as listed: reversed first, so that of two that tie, the later one in the book comes first.
export const logbookOrder = flights => [...flights].reverse().sort(newestFirst);

export const isFiltered = filter => Object.entries(filter)
  .some(([key, value]) => (key === 'airport' ? code(value) : value));

// Whether the list under `filter` and `figure` leaves a flight out. Aircraft text that names none shows no flights.
export const hiddenBy = (book, id, filter = {}, figure = null) => !!filter.aircraftText
  || !listFlights(book, filter, figure).flights.some(f => f.id === id);

// `filter` is {from, to, aircraftId, airport, unknownOnly, person}, the last a key of aboard() in people.js; `figure` is a key of the totals.
export function listFlights(book, filter = {}, figure = null) {
  let flights = filterFlights(book, { ...filter, airport: code(filter.airport) });
  if (filter.person) flights = flights.filter(f => aboard(book, f).has(filter.person));
  if (figure) flights = flightsBehind({ ...book, flights }, figure);
  const unknown = new Set(flights.filter(f => derive(f, book).xcUnknown).map(f => f.id));
  if (filter.unknownOnly) flights = flights.filter(f => unknown.has(f.id));
  return {
    flights: logbookOrder(flights),
    unknown,
    totals: totals(book, flights, { prior: false }),
  };
}
