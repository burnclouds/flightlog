// Unit conversions: one tool, with a box of its own for each kind, so that changing the kind loses nothing.

import { KINDS, convert, parseSixty, sixty } from '../math/convert.js';
import { read, result } from './common.js';

// [kind, its name, may it be less than nothing]
const LIST = [
  ['distance', 'Distance'], ['length', 'Height and length'], ['speed', 'Speed'], ['temp', 'Temperature', true],
  ['pressure', 'Pressure'], ['volume', 'Volume'], ['weight', 'Weight'], ['fluid', 'Fuel and oil by weight'],
  ['flow', 'Fuel flow'], ['vertical', 'Vertical speed', true], ['gradient', 'Climb gradient', true],
  ['moment', 'Moment', true], ['angle', 'Degrees, minutes, seconds', true], ['time', 'Hours and minutes', true],
];
const SIXTIES = {
  angle: { label: 'Angle (180.5 or 180:30:00)', names: ['Degrees, minutes, seconds', 'Decimal degrees'] },
  time: { label: 'Time (1.25 or 1:15)', names: ['Hours, minutes, seconds', 'Decimal hours'] },
};

const current = values => values.kind.text || 'distance';
const when = kind => values => current(values) === kind;

const fields = LIST.flatMap(([kind, name, signed]) => {
  const value = {
    name: `${kind}Value`, label: SIXTIES[kind]?.label ?? name, showIf: when(kind),
    ...(signed && { keyboard: 'text' }),
  };
  if (!KINDS[kind]) return [value];
  const unit = {
    name: `${kind}Unit`, label: `${name} is in`, def: KINDS[kind].units[0], showIf: when(kind),
    options: KINDS[kind].units.map(u => [u, u]),
  };
  const fluid = {
    name: 'fluidName', label: 'Which', def: 'avgas', showIf: when(kind),
    options: [['avgas', 'Avgas, 6 lb a gallon'], ['jetA', 'Jet A, 6.7 lb a gallon'],
      ['jetA684', 'Jet A, 6.84 lb a gallon'], ['oil', 'Oil, 7.5 lb a gallon']],
  };
  return kind === 'fluid' ? [fluid, value, unit] : [value, unit];
});

// Two places, and more for a small figure.
const written = value => (Number(value.toFixed(Math.abs(value) < 1 ? 4 : 2)) || 0).toLocaleString('en-US',
  { maximumFractionDigits: 4 });

function sexagesimal(box, kind, problems) {
  const { label, names } = SIXTIES[kind];
  const text = box.text.trim();
  const value = text ? parseSixty(text) : null;
  if (!text) problems.push(`Enter the ${kind}.`);
  else if (value === null) problems.push(`${label.split(' (')[0]} needs a number, such as ${label.split('(')[1].slice(0, -1)}.`);
  else if (!(Math.abs(value) <= 1e9)) problems.push('That number is too large to write out.');
  return result(problems, () => [[names[0], sixty(value)], [names[1], String(Number(value.toFixed(6)) || 0)]]);
}

export const CONVERT_TOOLS = [{
  id: 'convert',
  group: 'Conversions',
  short: 'Convert',
  title: 'Unit conversions',
  fields: [
    { name: 'kind', label: 'Convert', def: 'distance', options: LIST.map(([kind, name]) => [kind, name]) },
    ...fields,
  ],
  compute(values) {
    const problems = [];
    const kind = current(values);
    const box = values[`${kind}Value`];
    if (SIXTIES[kind]) return sexagesimal(box, kind, problems);
    const [, name, signed] = LIST.find(([k]) => k === kind);
    const value = read(box, name.toLowerCase(), problems, signed ? {} : { min: 0 });
    const from = values[`${kind}Unit`].text;
    if (kind === 'temp' && value !== null && value < (from === '°F' ? -459.67 : -273.15)) {
      problems.push('That is below absolute zero.');
    }
    const found = problems.length ? null : convert({ kind, value, from, fluid: values.fluidName.text });
    if (!found && !problems.length) problems.push('This cannot be converted.');
    return result(problems, () => found.map(([unit, figure]) => [unit, written(figure)]));
  },
}];
