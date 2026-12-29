// The Timers tool: the flight timer, the stopwatch and the countdown, each a part of it with its own section,
// stored under its own id. The page draws their faces and buttons (timer: 'flight', 'up' or 'down').

import { result } from './common.js';

const GROUP = 'Timers';
const NOTE = 'It keeps time while the screen sleeps or the page is closed.';
const SOUND = 'At zero it beeps and shows an alert while Flightlog is open.';

const stopwatch = {
  id: 'stopwatch',
  group: GROUP,
  short: 'Stopwatch',
  title: 'Stopwatch',
  timer: 'up',
  note: `${NOTE} It makes no sound.`,
  fields: [],
  compute: () => ({ lines: [], problems: [] }),
};

// Whole minutes and seconds in their own boxes: 2:30 typed as a time would be hours and minutes.
function part(box, label, max, problems) {
  const text = box.text.trim();
  if (!text) return 0;
  if (/^\d+$/.test(text) && Number(text) <= max) return Number(text);
  problems.push(`${label} must be a whole number from 0 to ${max}.`);
  return 0;
}

const countdown = {
  id: 'countdown',
  group: GROUP,
  short: 'Countdown',
  title: 'Countdown',
  timer: 'down',
  note: `${NOTE} ${SOUND} Past zero it goes on counting, with a minus sign. A new time counts after Reset.`,
  fields: [{ name: 'minutes', label: 'Minutes' }, { name: 'seconds', label: 'Seconds' }],
  compute(values) {
    const problems = [];
    const minutes = part(values.minutes, 'Minutes', 5999, problems);
    const seconds = part(values.seconds, 'Seconds', 59, problems);
    const total = minutes * 60 + seconds;
    if (!problems.length && !total) problems.push('Enter the minutes or the seconds to count down from.');
    const found = result(problems, () => [['Set to', `${minutes} min ${seconds} s`]]);
    return problems.length ? found : { ...found, span: total * 1000 };
  },
};

const flighttimer = {
  id: 'flighttimer',
  group: GROUP,
  short: 'Flight timer',
  title: 'Flight timer',
  timer: 'flight',
  note: `${NOTE} Times are whole minutes, shown in the zone chosen on the flight form.`,
  fields: [],
  compute: () => ({ lines: [], problems: [] }),
};

const timers = {
  id: 'timers',
  group: GROUP,
  short: 'Timers',
  title: 'Timers',
  parts: [flighttimer, stopwatch, countdown],
  fields: [],
  compute: () => ({ lines: [], problems: [] }),
};

export const TIMER_TOOLS = [timers];
