// Descent, or climb, to pattern altitude or to another altitude; and climb gradients.

import { descent, climbGradient } from '../math/nav.js';
import { read, result, grouped, tenths } from './common.js';

const GROUP = 'Altitude, climb and descent';
const GROUND_SPEED = { name: 'groundSpeed', label: 'Ground speed (kt)', share: 'gsPlan' };

const toPattern = values => values.target.text !== 'altitude';
const forRate = values => values.solve.text !== 'distance';
// Rounded up, so that flying the figure shown is never too shallow.
const feetPerMinute = rate => (rate < 10 ? 'under 10 fpm' : `${grouped(Math.ceil(rate / 10 - 1e-9) * 10)} fpm`);

// Rounded up too, so as not to start late, and never nothing.
const miles = distance => (Math.max(1, Math.ceil(distance * 10 - 1e-9)) / 10).toFixed(1);

export const NAV_TOOLS = [{
  id: 'descent',
  group: GROUP,
  short: 'Descent',
  title: 'Descent',
  fields: [
    { name: 'current', label: 'Current altitude (ft)', keyboard: 'text' },
    {
      name: 'target', label: 'Descend to', def: 'pattern',
      options: [['pattern', 'Pattern altitude'], ['altitude', 'An altitude']],
    },
    { name: 'elevation', label: 'Field elevation (ft)', keyboard: 'text', showIf: toPattern },
    { name: 'patternHeight', label: 'Pattern height (ft)', def: '1000', showIf: toPattern },
    { name: 'targetAlt', label: 'Target altitude (ft)', keyboard: 'text', showIf: values => !toPattern(values) },
    {
      name: 'solve', label: 'Work out', def: 'rate',
      options: [['rate', 'The rate'], ['distance', 'Where to start']],
    },
    GROUND_SPEED,
    { name: 'distance', label: 'Distance (NM)', showIf: forRate },
    { name: 'rate', label: 'Rate (fpm)', showIf: values => !forRate(values) },
  ],
  compute(values) {
    const problems = [];
    const height = { min: -2000, max: 60000 };
    const from = read(values.current, 'current altitude', problems, height);
    let to;
    if (toPattern(values)) {
      const elevation = read(values.elevation, 'field elevation', problems, height);
      const above = read(values.patternHeight, 'pattern height', problems, { min: 0, max: 10000 });
      to = elevation === null || above === null ? null : elevation + above;
    } else to = read(values.targetAlt, 'target altitude', problems, height);
    const input = { from, to, groundSpeed: read(values.groundSpeed, 'ground speed', problems, { min: 0 }) };
    if (forRate(values)) input.distance = read(values.distance, 'distance', problems, { min: 0 });
    else input.rate = read(values.rate, 'rate', problems, { min: 0 });
    const found = problems.length ? null : descent(input);
    if (found?.error) problems.push(found.error);
    return result(problems, () => [
      [found.climb ? 'To gain' : 'To lose', `${grouped(found.feet)} ft`],
      // The pattern altitude is worked out here; a typed target is already in its own box.
      ...(toPattern(values) ? [['Level off at', `${grouped(to)} ft`]] : []),
      forRate(values)
        ? [found.climb ? 'Climb rate' : 'Descent rate', feetPerMinute(found.rate)]
        : [found.climb ? 'Start up' : 'Start down', `${miles(found.distance)} NM before the target`],
    ]);
  },
}, {
  id: 'climb',
  group: GROUP,
  short: 'Climb',
  title: 'Climb gradient',
  fields: [
    { name: 'gradient', label: 'Climb gradient (ft per NM)' },
    // A climb's speed over the ground is no cruise speed.
    { ...GROUND_SPEED, takes: true },
  ],
  compute(values) {
    const problems = [];
    const gradient = read(values.gradient, 'climb gradient', problems, { min: 0 });
    const groundSpeed = read(values.groundSpeed, 'ground speed', problems, { min: 0 });
    const found = problems.length ? null : climbGradient({ gradient, groundSpeed });
    if (found?.error) problems.push(found.error);
    return result(problems, () => [
      ['Climb rate', feetPerMinute(found.rate)],
      ['Climb gradient', `${tenths(found.percent)}%`],
    ]);
  },
}];
