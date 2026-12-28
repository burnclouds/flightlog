// Time, speed and distance; fuel; and adding times.

import { timeSpeedDistance, fuel, range, arrival } from '../math/fuel.js';
import { sixty, parseSixty, addTimes } from '../math/convert.js';
import {
  read, readTime, result, timeUsed, knots, tenths, tenthsUp, tenthsDown, MAX_HOURS, TOO_LONG,
} from './common.js';

const GROUP = 'Time and fuel';
const notSolving = (name, def) => values => (values.solve.text || def) !== name;

const readDistance = (values, problems) => read(values.distance, 'distance', problems, { min: 0 });
const readSpeed = (values, problems, optional) => read(values.groundSpeed, 'ground speed', problems, { min: 0, optional });

// Blank is no departure; otherwise a time of day.
export function readDeparture(box, problems) {
  const text = box.text.trim();
  if (!text) return null;
  const value = /^\d{1,2}:\d\d$/.test(text) ? parseSixty(text) : null;
  if (value === null || value >= 24) problems.push('Departure time needs a clock time, such as 14:30.');
  return value;
}

export const clock = ({ minutes, days }) => {
  const two = n => String(n).padStart(2, '0');
  const later = days === 1 ? ', the next day' : `, ${days} days later`;
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}${days ? later : ''}`;
};

const time = {
  id: 'time',
  group: GROUP,
  short: 'Time–dist.',
  title: 'Time, speed and distance',
  note: 'A time is hours and minutes (1:15), with seconds (1:14:38), or decimal hours (1.25).',
  fields: [
    {
      name: 'solve', label: 'Work out', def: 'time',
      options: [['time', 'The time'], ['speed', 'The ground speed'], ['distance', 'The distance']],
    },
    // The distance between two places is offered here; one typed here goes nowhere else.
    {
      name: 'distance', label: 'Distance (NM)', share: 'legDistance', takes: true, needed: true,
      showIf: notSolving('distance', 'time'),
    },
    { name: 'groundSpeed', label: 'Ground speed (kt)', share: 'gsPlan', showIf: notSolving('speed', 'time') },
    { name: 'time', label: 'Time (h:mm, h:mm:ss or hours)', keyboard: 'text', showIf: notSolving('time', 'time') },
    { name: 'departure', label: 'Departure time (h:mm, optional)', keyboard: 'text' },
  ],
  compute(values) {
    const problems = [];
    const solve = values.solve.text;
    const input = { solve };
    if (solve !== 'distance') input.distance = readDistance(values, problems);
    if (solve !== 'speed') input.speed = readSpeed(values, problems);
    if (solve !== 'time') input.hours = readTime(values.time, 'time', problems);
    // An optional box half typed is told of beside the answer, not instead of it.
    const aside = [];
    const departure = readDeparture(values.departure, aside);
    const found = problems.length ? null : timeSpeedDistance(input);
    if (found?.error) problems.push(found.error);
    else if (found?.hours > MAX_HOURS) problems.push(TOO_LONG);
    const answered = result(problems, () => {
      const hours = input.hours ?? found.hours;
      const answer = {
        time: () => ['Time', sixty(found.hours)],
        speed: () => ['Ground speed', knots(found.speed)],
        distance: () => ['Distance', `${tenths(found.distance)} NM`],
      }[solve]();
      return [
        answer,
        ...(solve === 'time' ? [] : [timeUsed(hours)]),
        ...(departure === null || aside.length ? [] : [['Arrival', clock(arrival(departure, hours))]]),
      ];
    });
    return { lines: answered.lines, problems: [...problems, ...aside] };
  },
};

const fuelTool = {
  id: 'fuel',
  group: GROUP,
  short: 'Fuel',
  title: 'Fuel',
  note: 'No reserve is added or taken off. A time is hours and minutes (1:15), with seconds (1:14:38), or decimal '
    + 'hours (1.25).',
  fields: [
    {
      name: 'solve', label: 'Work out', def: 'fuel',
      options: [['fuel', 'The fuel used'], ['rate', 'The fuel flow'], ['time', 'The endurance']],
    },
    { name: 'unit', label: 'Fuel is measured in', def: 'gal', options: [['gal', 'US gallons'], ['lb', 'Pounds']] },
    { name: 'time', label: 'Time (h:mm, h:mm:ss or hours)', keyboard: 'text', showIf: notSolving('time', 'fuel') },
    { name: 'rate', label: 'Fuel flow (per hour)', showIf: notSolving('rate', 'fuel') },
    { name: 'fuel', label: 'Fuel', showIf: notSolving('fuel', 'fuel') },
    { name: 'groundSpeed', label: 'Ground speed (kt, optional)', share: 'gsPlan' },
  ],
  compute(values) {
    const problems = [];
    const solve = values.solve.text;
    const unit = values.unit.text === 'lb' ? 'lb' : 'gal';
    const input = { solve };
    if (solve !== 'time') input.hours = readTime(values.time, 'time', problems);
    if (solve !== 'rate') input.rate = read(values.rate, 'fuel flow', problems, { min: 0 });
    if (solve !== 'fuel') input.fuel = read(values.fuel, 'fuel', problems, { min: 0 });
    const aside = [];
    const groundSpeed = readSpeed(values, aside, true);
    const found = problems.length ? null : fuel(input);
    if (found?.error) problems.push(found.error);
    else if (found?.hours > MAX_HOURS) problems.push(TOO_LONG);
    const answered = result(problems, () => {
      const answer = {
        fuel: () => ['Fuel', `${tenthsUp(found.fuel)} ${unit}`],
        rate: () => ['Fuel flow', `${tenths(found.rate)} ${unit}/h`],
        time: () => ['Endurance', sixty(found.hours)],
      }[solve]();
      const all = { ...input, ...found };
      // No range where nothing flows.
      const goes = groundSpeed === null ? null : range({ groundSpeed, rate: all.rate, fuel: all.fuel });
      return [
        answer,
        ...(solve === 'time' ? [] : [timeUsed(input.hours)]),
        ...(goes ? [[`Distance per ${unit}`, `${goes.perUnit.toFixed(2)} NM`]] : []),
        ...(goes && solve !== 'fuel' ? [['Range on this fuel, no reserve', `${tenthsDown(goes.distance)} NM`]] : []),
      ];
    });
    return { lines: answered.lines, problems: [...problems, ...aside] };
  },
};

const times = {
  id: 'times',
  group: GROUP,
  short: 'Add times',
  title: 'Add and subtract time',
  note: 'A time is hours and minutes (1:15), with seconds (1:14:38), or decimal hours (1.25).',
  fields: [
    { name: 'first', label: 'First time', keyboard: 'text' },
    { name: 'how', label: 'Then', def: 'add', options: [['add', 'Add'], ['subtract', 'Subtract']] },
    { name: 'second', label: 'Second time', keyboard: 'text' },
  ],
  compute(values) {
    const problems = [];
    // Times added up may be a logbook's worth.
    const first = readTime(values.first, 'first time', problems, 100000);
    const second = readTime(values.second, 'second time', problems, 100000);
    return result(problems, () => {
      const total = addTimes(first, second, values.how.text);
      return [['Total', sixty(total)], ['Decimal hours', String(Number(total.toFixed(4)) || 0)]];
    });
  },
};

export const FUEL_TOOLS = [time, fuelTool, times];
