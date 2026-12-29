// The flights around one flight, and who the names on each count as. No DOM or storage.

import { logbookOrder } from './flightlist.js';
import { isFlight, ROLES } from './model.js';
import { matcher, passengerNames, settled } from './people.js';

const ROLE_NAMES = { student: 'Student', instructor: 'Instructor', safetyPilot: 'Safety pilot' };

// The flight and up to `each` flights on either side of it, the latest first. Correction entries are not flights,
// so only one asked for is among them.
export function contextFlights(book, id, each = 3) {
  const ordered = logbookOrder(book.flights.filter(f => isFlight(f) || f.id === id));
  const at = ordered.findIndex(f => f.id === id);
  return at < 0 ? [] : ordered.slice(Math.max(0, at - each), at + each + 1);
}

const countsText = who => {
  if (!who) return 'not matched to anyone';
  const { name } = who.person;
  if (who.how === 'own' && !settled(who)) return `counts as the saved person ${name}, not yet matched`;
  return `counts as ${name}${who.how === 'flight' ? ', on this flight only' : ''}`;
};

// Everyone named on a flight, as [{role, name, counts, pending}]. `counts` says who a typed name is in `book`, and
// `pending` who it would be in `view`, the book with what is chosen and not yet stored, where that differs.
export function flightPeople(book, view, flight) {
  const [stored, chosen] = [matcher(book), matcher(view)];
  const typed = (role, name) => {
    const [now, next] = [stored.of(flight, name), chosen.of(flight, name)];
    const same = now?.person.id === next?.person.id && now?.how === next?.how;
    return { role, name, counts: countsText(now), pending: same ? '' : countsText(next) };
  };
  return [
    ...Object.entries(ROLES).flatMap(([key, role]) => (flight[key] ?? []).map(id => ({
      role: ROLE_NAMES[role], name: stored.people.get(id)?.name ?? 'Unknown person', counts: '', pending: '',
    }))),
    ...passengerNames(flight).map(({ name }) => typed('Passenger', name)),
    ...(Array.isArray(flight.crew) ? flight.crew : []).filter(one => String(one?.name ?? '').trim())
      .map(one => typed(String(one.role || 'On board'), String(one.name).trim())),
  ];
}
