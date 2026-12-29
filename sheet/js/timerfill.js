// What the flight timer put on a new flight and the pilot has not touched since: {date, total} as text and each
// time as its moment. A later log may take these off again, and they keep their moments. No DOM.

import { toZone } from './zones.js';

const isTime = key => key !== 'date' && key !== 'total';

// [box, what it shows] for a value in the form, whose times are in `zone`.
export function boxes(key, value, zone) {
  if (!isTime(key)) return [[key, value]];
  const shown = toZone(value, zone);
  return shown ? [[key, shown.hhmm], [`${key}Date`, shown.date]] : [];
}

const holds = (values, key, value, zone) => boxes(key, value, zone).every(([box, text]) => values[box] === text);

const offered = log => ({ date: log.date, ...log.total ? { total: log.total } : {}, ...log.moments });

// What the timer's own is once `log` is put on a form holding `values`: what that changes, and what was its
// own already. A box the pilot had filled the same stays the pilot's.
export function filledAfter(values, filled, log, zone) {
  return Object.fromEntries(Object.entries(offered(log)).filter(([key, value]) => (
    !holds(values, key, value, zone) || (key in filled && holds(values, key, filled[key], zone)))));
}

// Those still as the timer left them, which `log` no longer has.
export const toClear = (values, filled, log, zone) => Object.entries(filled)
  .filter(([key, value]) => !(key in offered(log)) && holds(values, key, value, zone))
  .map(([key]) => key);

// {timeOutAt: moment} and the like, so that the hour that comes twice is stored as the one timed.
export const exactMoments = (values, filled, zone) => Object.fromEntries(Object.entries(filled)
  .filter(([key, value]) => isTime(key) && holds(values, key, value, zone))
  .map(([key, value]) => [`${key}At`, value]));
