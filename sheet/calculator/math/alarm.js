// What is told when a countdown ends, and what the header shows of a clock. All times in milliseconds.

import { elapsed, remaining, clockText } from './timer.js';
import { flightFace } from './flight.js';

// A countdown found this soon after its end still sounds; later than this it is only said.
export const FRESH = 60000;
// A page that is not on screen leaves this long for one that is, before it takes the alarm itself.
const HIDDEN_WAIT = 2000;

// The end a running countdown has still to be told of, as the time it falls, or null. It is the same however
// often it is looked at. One gone on with past zero has been told.
export const expiry = clock => (
  clock && clock.since !== null && clock.span !== null && clock.held < clock.span
    ? clock.since + clock.span - clock.held : null);

// Time past the end; less than nothing before it.
export const overdue = (clock, now) => elapsed(clock, now) - clock.span;

// Whether a page tells of the end `id` now, and with sound. `record` is what has been told on this device:
// {id, seen, sounded, stopped}.
export function decide({ record, id, overdue: late, visible }) {
  if (late < 0) return null;
  if (record?.id === id) {
    if (record.stopped || record.seen || !visible) return null;
    return { sound: !record.sounded && late < FRESH };
  }
  if (!visible && late < HIDDEN_WAIT) return null;
  return { sound: late < FRESH };
}

export function ago(ms) {
  const seconds = Math.floor(ms / 1000);
  const count = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${count(seconds, 'second')} ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${count(minutes, 'minute')} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 48) return `${count(Math.floor(hours / 24), 'day')} ago`;
  return `${count(hours, 'hour')}${minutes % 60 ? ` ${count(minutes % 60, 'minute')}` : ''} ago`;
}

export const SERIES = 5;
// Two short beeps a second, in seconds from the start of the series.
export const BEEPS = Array.from({ length: SERIES * 2 }, (_, i) => ({ at: i / 2, long: 0.3 }));

// What the header says of a clock ('up' or 'down'), or null where there is nothing to show.
export function face(kind, clock, now) {
  // A stopped countdown has its time left to show; a stopwatch stopped at nothing has none.
  if (!clock || (kind === 'up' && clock.since === null && !clock.held)) return null;
  const seconds = kind === 'up' ? Math.floor(elapsed(clock, now) / 1000) : remaining(clock, now);
  return { text: clockText(seconds), paused: clock.since === null, over: kind === 'down' && seconds <= 0 };
}

// The one header button: {parts, label} for every timer with something to show, or null. `clocks` is
// {flighttimer, stopwatch, countdown}. Each part is a face with its id and a short name; `label` says it all.
export function headerFace(clocks, now) {
  const parts = [
    ['flighttimer', 'Flight', flightFace(clocks.flighttimer ?? {}, now)],
    ['stopwatch', 'Stopwatch', face('up', clocks.stopwatch, now)],
    ['countdown', 'Countdown', face('down', clocks.countdown, now)],
  ].filter(([, , found]) => found).map(([id, name, found]) => ({ id, name, ...found }));
  if (!parts.length) return null;
  const word = part => (part.paused ? ` ${part.word ?? 'paused'}` : part.over ? ' past zero' : '');
  return { parts, label: `Timers: ${parts.map(part => `${part.name} ${part.text}${word(part)}`).join(', ')}` };
}

// Said wherever a countdown is set or goes off (owner's words).
export const ALARM_WARNING = 'This alarm cannot sound if your phone is locked or muted, or if Flightlog is closed. '
  + 'Do not rely on it for anything safety-critical.';
