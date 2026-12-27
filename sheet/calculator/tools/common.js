// What the tools share: reading a box, the fields that appear in several, and how figures are written.

import { convertDirection } from '../math/wind.js';

// Commas are taken only where they mark thousands.
const NUMBER = /^-?((\d+|[1-9]\d{0,2}(,\d{3})+)(\.\d*)?|\.\d+)$/;

// The number in a box, or null with the reason added to `problems`. A blank optional box is null without one.
// `above` and `outside` word a figure that is out of range.
export function read(box, label, problems, { min = -Infinity, max = Infinity, optional = false, above, outside } = {}) {
  const text = box.text.trim().replace('−', '-');
  if (!text) {
    if (!optional) problems.push(`Enter the ${label}.`);
    return null;
  }
  const value = box.exact ?? (NUMBER.test(text) ? Number(text.replaceAll(',', '')) : NaN);
  const named = label[0].toUpperCase() + label.slice(1);
  if (!Number.isFinite(value)) problems.push(`${named} needs a number.`);
  else if (value > max && above) problems.push(`${named} ${above}`);
  else if (value < min || value > max) {
    problems.push(outside ? `${named} ${outside}` : max === Infinity ? `${named} cannot be less than ${min}.` : `${named} must be from ${min} to ${max}.`);
  } else return value;
  return null;
}

export const REFERENCES = [['M', 'Magnetic'], ['T', 'True']];
export const referenceName = ref => (ref === 'T' ? 'true' : 'magnetic');

export const WIND_FIELDS = [
  { name: 'windDir', label: 'Wind from (°)', share: 'wind' },
  { name: 'windRef', label: 'Wind direction is', options: REFERENCES, def: 'M', share: 'wind' },
  { name: 'windSpeed', label: 'Wind speed (kt)', share: 'wind' },
];

export const VARIATION_FIELDS = [
  { name: 'variation', label: 'Variation (°)', share: 'variation' },
  {
    name: 'variationSide', label: 'Variation is', def: '', share: 'variation',
    options: [['', 'East or West?'], ['E', 'East'], ['W', 'West']],
  },
];

// Signed, east positive; null with the reason when it cannot be told.
export function readVariation(values, problems) {
  const size = read(values.variation, 'variation', problems, { min: 0, max: 180 });
  if (size === null || size === 0) return size;
  const side = values.variationSide.text;
  if (side !== 'E' && side !== 'W') {
    problems.push('Say whether the variation is East or West.');
    return null;
  }
  return side === 'E' ? size : -size;
}

// The wind with its direction in the reference wanted. A calm wind needs no direction.
export function readWind(values, wanted, problems) {
  const speed = read(values.windSpeed, 'wind speed', problems, { min: 0 });
  if (speed === 0) return { dir: null, speed };
  const given = read(values.windDir, 'wind direction', problems, { min: 0, max: 360 });
  const from = values.windRef.text === 'T' ? 'T' : 'M';
  if (from === wanted) return { dir: given, speed };
  const variation = readVariation(values, problems);
  const dir = given === null || variation === null ? null : convertDirection(given, from, wanted, variation);
  return { dir, speed };
}

export const whole = value => Math.round(value) || 0;
export const grouped = value => whole(value).toLocaleString('en-US');
export const knots = value => `${whole(value)} kt`;
// Rounded first, then wrapped, so that north reads 360.
export const degrees = value => `${String(((Math.round(value) % 360) + 360) % 360 || 360).padStart(3, '0')}`;

export const windUsed = (dir, ref, speed) => (
  ['Wind used', dir === null ? 'calm' : `${degrees(dir)}° ${referenceName(ref)} at ${knots(speed)}`]);

export function headAndCross({ head, cross }, prefix = '') {
  const named = word => (prefix ? `${prefix}, ${word.toLowerCase()}` : word);
  const side = whole(cross);
  return [
    [named(whole(head) < 0 ? 'Tailwind' : 'Headwind'), knots(Math.abs(head))],
    [named('Crosswind'), side ? `${knots(Math.abs(side))} from the ${side > 0 ? 'right' : 'left'}` : 'none'],
  ];
}

// Nothing is shown while anything is wanting.
export const result = (problems, lines) => (
  problems.length ? { lines: [], problems } : { lines: lines(), problems });
