// A trip of several legs: heading, ground speed, time and fuel for each, and the totals. The math is that of
// Heading and ground speed and of Time, speed and distance. A blank is asked for, never taken as zero.

import { headingGroundSpeed, convertDirection } from '../math/wind.js';
import { arrival } from '../math/fuel.js';
import { sixty } from '../math/convert.js';
import { readDeparture, clock } from './fuel.js';
import {
  read, readWind, readVariation, degrees, knots, tenths, tenthsUp, referenceName, REFERENCES, VARIATION_FIELDS,
  MAX_HOURS, TOO_LONG,
} from './common.js';

export const LEG_NAMES = ['course', 'distance', 'windDir', 'windSpeed', 'tas', 'flow'];
export const MAX_LEGS = 12;
const LABELS = {
  course: 'Course (°)', distance: 'Distance (NM)', windDir: 'Wind from (°)', windSpeed: 'Wind speed (kt)',
  tas: 'True airspeed (kt)', flow: 'Fuel flow (per hour)',
};
const NAMED = {
  course: 'course', distance: 'distance', windDir: 'wind direction', windSpeed: 'wind speed', tas: 'true airspeed',
  flow: 'fuel flow',
};

const LEG_FIELDS = Array.from({ length: MAX_LEGS }, (_, i) => i + 1).flatMap(row => (
  LEG_NAMES.map(base => ({ name: `${base}${row}`, base, row, label: LABELS[base] }))));

const listed = words => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]);

// One leg's figures and answer, with what is wanting. `shared` gathers what is wanted of the whole trip.
function leg(values, slot, place, shared) {
  const box = base => values[`${base}${slot}`];
  const problems = [];
  const input = {};
  const ref = values.courseRef.text === 'T' ? 'T' : 'M';
  const calm = /^0*\.?0+$|^0+\.?$/.test(box('windSpeed').text.trim());
  const missing = LEG_NAMES.filter(base => !box(base).text.trim() && !(base === 'windDir' && (calm || !box('windSpeed').text.trim())));
  if (missing.length) problems.push(`Enter the ${listed(missing.map(base => NAMED[base]))} for leg ${place}.`);
  const figure = (base, limits = {}) => (missing.includes(base) ? null
    : read(box(base), `${NAMED[base]} for leg ${place}`, problems, { min: 0, ...limits }));
  input.course = figure('course', { max: 360 });
  input.distance = figure('distance', { max: 20000 });
  if (input.distance === 0) problems.push(`The distance for leg ${place} must be more than zero.`);
  input.speed = figure('windSpeed');
  input.tas = figure('tas');
  input.flow = figure('flow');
  input.dir = input.speed > 0 ? figure('windDir', { max: 360 }) : null;
  // The wind in the courses' reference; the variation, if wanted, is the trip's.
  if (input.speed > 0 && input.dir !== null) {
    const wind = readWind({
      windDir: box('windDir'), windRef: values.windRef, windSpeed: box('windSpeed'),
      variation: values.variation, variationSide: values.variationSide,
    }, ref, shared);
    input.dir = wind.dir;
  }
  if (problems.length || (input.speed > 0 && input.dir === null)) return { problems };
  const found = headingGroundSpeed({ course: input.course, tas: input.tas, dir: input.dir, speed: input.speed });
  if (found.error) return { problems: [`Leg ${place}: ${found.error}`] };
  const hours = input.distance / found.groundSpeed;
  return { problems, ref, distance: input.distance, hours, fuel: hours * input.flow, ...found };
}

function legLines(values, found, unit) {
  const heading = [[`Heading (${referenceName(found.ref)})`, `${degrees(found.heading)}°`]];
  if (found.ref === 'T') {
    const missing = [];
    const variation = readVariation(values, missing);
    heading.push(['Heading (magnetic)',
      variation === null ? missing[0] : `${degrees(convertDirection(found.heading, 'T', 'M', variation))}°`]);
  }
  return [
    ...heading,
    ['Ground speed', knots(found.groundSpeed)],
    ['Time', sixty(found.hours)],
    ['Fuel', `${tenthsUp(found.fuel)} ${unit}`],
  ];
}

export const TRIP_TOOLS = [{
  id: 'trip',
  group: 'Navigation',
  short: 'Trip',
  title: 'Trip plan',
  note: 'Each leg is a course, a distance, the wind, the true airspeed and the fuel flow. Forecast winds are true; '
    + 'ATIS and tower winds are magnetic. One variation is used for every leg. No climb, descent, taxi or reserve '
    + 'fuel is added.',
  rows: { word: 'Leg', max: MAX_LEGS, start: 1 },
  fields: [
    { name: 'courseRef', label: 'Courses are', def: 'M', options: REFERENCES },
    { name: 'windRef', label: 'Wind directions are', def: 'M', options: REFERENCES },
    ...VARIATION_FIELDS,
    { name: 'unit', label: 'Fuel is measured in', def: 'gal', options: [['gal', 'US gallons'], ['lb', 'Pounds']] },
    { name: 'departure', label: 'Departure time (h:mm, optional)', keyboard: 'text' },
    ...LEG_FIELDS,
  ],
  compute(values, rows) {
    const unit = values.unit.text === 'lb' ? 'lb' : 'gal';
    const shared = [];
    const legs = rows.map((slot, i) => ({ slot, ...leg(values, slot, i + 1, shared) }));
    const rowLines = {};
    for (const found of legs) {
      if (found.hours !== undefined && found.hours <= MAX_HOURS) rowLines[found.slot] = legLines(values, found, unit);
    }
    const problems = [...new Set([...shared, ...legs.flatMap(l => l.problems)])];
    // An optional box half typed is told of beside the answer, not instead of it.
    const aside = [];
    const departure = readDeparture(values.departure, aside);
    const total = base => legs.reduce((sum, l) => sum + l[base], 0);
    if (!problems.length && total('hours') > MAX_HOURS) problems.push(TOO_LONG);
    if (problems.length || legs.some(l => l.hours === undefined)) return { lines: [], problems: [...problems, ...aside], rowLines };
    return {
      lines: [
        ['Total distance', `${tenths(total('distance'))} NM`],
        ['Total time', sixty(total('hours'))],
        ['Total fuel, no reserve', `${tenthsUp(total('fuel'))} ${unit}`],
        ...(departure === null || aside.length ? [] : [['Arrival', clock(arrival(departure, total('hours')))]]),
      ],
      problems: aside,
      rowLines,
    };
  },
}];
