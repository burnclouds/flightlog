// Runway wind, heading and ground speed, and finding the wind.

import {
  parseRunway, runwayWind, headingGroundSpeed, findWind, convertDirection,
} from '../math/wind.js';
import {
  read, readWind, readVariation, result, headAndCross, knots, degrees, whole, referenceName,
  REFERENCES, WIND_FIELDS, VARIATION_FIELDS, windUsed,
} from './common.js';

const WIND_NOTE = 'METAR and forecasts are true; ATIS, AWOS or ASOS by radio, and tower are magnetic. '
  + 'The variation is needed only to change between the two.';

const runway = {
  id: 'runway',
  group: 'Wind',
  short: 'Runway',
  title: 'Runway wind',
  note: WIND_NOTE,
  fields: [
    { name: 'runway', label: 'Runway (23 or 230)', keyboard: 'text' },
    ...WIND_FIELDS,
    { name: 'gust', label: 'Gust (kt, optional)', share: 'wind' },
    ...VARIATION_FIELDS,
  ],
  compute(values) {
    const problems = [];
    const heading = parseRunway(values.runway.text);
    if (heading === null) {
      problems.push(values.runway.text.trim()
        ? 'Runway needs a number from 1 to 36, or a heading from 001 to 360.' : 'Enter the runway.');
    }
    // A runway is numbered by its magnetic heading.
    const wind = readWind(values, 'M', problems);
    const gust = read(values.gust, 'gust', problems, { min: 0, optional: true });
    if (gust !== null && wind.speed !== null && gust < wind.speed) problems.push('The gust is less than the wind speed.');
    // A gust on a calm wind still needs a direction.
    const gusting = gust > 0 && wind.speed === 0
      ? readWind({ ...values, windSpeed: { text: String(gust) } }, 'M', problems) : wind;
    return result(problems, () => {
      const steady = runwayWind({ runway: heading, dir: wind.dir, speed: wind.speed });
      return [
        windUsed(gusting.dir, 'M', wind.speed),
        ...headAndCross(steady),
        ...(gust === null ? [] : headAndCross(runwayWind({ runway: heading, dir: gusting.dir, speed: gust }), 'With the gust')),
      ];
    });
  },
};

const heading = {
  id: 'heading',
  group: 'Wind',
  short: 'Heading',
  title: 'Heading and ground speed',
  note: `${WIND_NOTE} Headwind, tailwind and crosswind here are relative to the course.`,
  fields: [
    { name: 'course', label: 'Course (°)' },
    { name: 'courseRef', label: 'Course is', options: REFERENCES, def: 'M' },
    { name: 'tas', label: 'True airspeed (kt)' },
    ...WIND_FIELDS,
    ...VARIATION_FIELDS,
  ],
  compute(values) {
    const problems = [];
    const ref = values.courseRef.text === 'T' ? 'T' : 'M';
    const course = read(values.course, 'course', problems, { min: 0, max: 360 });
    const tas = read(values.tas, 'true airspeed', problems, { min: 0 });
    const wind = readWind(values, ref, problems);
    const found = problems.length ? null : headingGroundSpeed({ course, tas, dir: wind.dir, speed: wind.speed });
    if (found?.error) problems.push(found.error);
    return result(problems, () => {
      const correction = whole(found.correction);
      return [
        windUsed(wind.dir, ref, wind.speed),
        [`Heading (${referenceName(ref)})`, `${degrees(found.heading)}°`],
        ['Ground speed', knots(found.groundSpeed)],
        ['Wind correction', correction ? `${Math.abs(correction)}° ${correction > 0 ? 'right' : 'left'}` : 'none'],
        ...headAndCross(found),
      ];
    });
  },
};

function flown(values) {
  const problems = [];
  const input = {
    heading: read(values.heading, 'heading', problems, { min: 0, max: 360 }),
    course: read(values.course, 'course', problems, { min: 0, max: 360 }),
    groundSpeed: read(values.groundSpeed, 'ground speed', problems, { min: 0 }),
    tas: read(values.tas, 'true airspeed', problems, { min: 0 }),
  };
  const wind = problems.length ? null : findWind(input);
  if (wind?.error) problems.push(wind.error);
  return { problems, wind, ref: values.courseRef.text === 'T' ? 'T' : 'M' };
}

const find = {
  id: 'find',
  group: 'Wind',
  short: 'Find wind',
  title: 'Find the wind',
  note: 'The variation is needed only to give the wind in the other reference.',
  fields: [
    { name: 'heading', label: 'Heading flown (°)' },
    { name: 'course', label: 'Course made good (°)' },
    { name: 'courseRef', label: 'Heading and course are', options: REFERENCES, def: 'M' },
    { name: 'groundSpeed', label: 'Ground speed (kt)' },
    { name: 'tas', label: 'True airspeed (kt)' },
    ...VARIATION_FIELDS,
  ],
  compute(values) {
    const { problems, wind, ref } = flown(values);
    return result(problems, () => {
      if (wind.dir === null) return [['Wind', 'calm']];
      const missing = [];
      const variation = readVariation(values, missing);
      const from = wanted => {
        const dir = wanted === ref ? wind.dir : convertDirection(wind.dir, ref, wanted, variation);
        return [`From (${referenceName(wanted)})`, dir === null ? missing[0] : `${degrees(dir)}°`];
      };
      return [['Wind speed', knots(wind.speed)], from('M'), from('T')];
    });
  },
  // Offered to the tools that take a wind, in the reference it was flown in.
  provides(values) {
    const { problems, wind, ref } = flown(values);
    if (problems.length) return {};
    const offered = { windSpeed: { exact: wind.speed, text: String(whole(wind.speed)) }, windRef: { text: ref } };
    if (wind.dir !== null) offered.windDir = { exact: wind.dir, text: degrees(wind.dir) };
    return { wind: offered };
  },
};

export const WIND_TOOLS = [runway, heading, find];
