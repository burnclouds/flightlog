// Runway wind, heading and ground speed, finding the wind, ground track and required airspeed.

import {
  parseRunway, runwayWind, headingGroundSpeed, findWind, convertDirection, groundTrack, requiredAirspeed,
} from '../math/wind.js';
import {
  read, readWind, readVariation, result, headAndCross, knots, degrees, whole, referenceName,
  REFERENCES, WIND_FIELDS, VARIATION_FIELDS, windUsed, offer,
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

// The course, speed and wind, and the answer or what is wanting.
function headed(values) {
  const problems = [];
  const { ref, course } = readCourse(values, problems);
  const tas = read(values.tas, 'true airspeed', problems, { min: 0 });
  const wind = readWind(values, ref, problems);
  const found = problems.length ? null : headingGroundSpeed({ course, tas, dir: wind.dir, speed: wind.speed });
  if (found?.error) problems.push(found.error);
  return { problems, ref, wind, found };
}

const groundSpeedOffer = ({ problems, found }) => (
  problems.length ? {} : { gsPlan: { groundSpeed: offer(found.groundSpeed) } });

const TAS_FIELD = { name: 'tas', label: 'True airspeed (kt)', share: 'tasPlan' };

// A course worked out from two places is offered here; one typed here goes nowhere else. A number typed
// over an offered one has no reference until it is chosen.
const COURSE_FIELDS = [
  { name: 'course', label: 'Course (°)', share: 'course', takes: true, needed: true },
  {
    name: 'courseRef', label: 'Course is', def: 'M', share: 'course', takes: true,
    options: [...REFERENCES, ['', 'Magnetic or True?']],
  },
];

// The reference of the course and the course itself, or why there is neither.
function readCourse(values, problems) {
  const ref = values.courseRef.text;
  const { unturned } = values.course;
  if (unturned) problems.push(`Enter the variation, to use the true course ${unturned.split(' ')[0]} as magnetic.`);
  const course = unturned ? null : read(values.course, 'course', problems, { min: 0, max: 360 });
  if (ref !== 'M' && ref !== 'T') problems.push('Say whether the course is magnetic or true.');
  return { ref: ref === 'T' ? 'T' : 'M', course };
}

// Beside a true heading, the magnetic one to be flown, or what is wanted for it.
function magneticHeading(values, heading) {
  const missing = [];
  const variation = readVariation(values, missing);
  return ['Heading (magnetic)',
    variation === null ? missing[0] : `${degrees(convertDirection(heading, 'T', 'M', variation))}°`];
}

const heading = {
  id: 'heading',
  group: 'Wind',
  short: 'Heading',
  title: 'Heading and ground speed',
  note: `${WIND_NOTE} Headwind, tailwind and crosswind here are relative to the course.`,
  fields: [
    ...COURSE_FIELDS,
    TAS_FIELD,
    ...WIND_FIELDS,
    ...VARIATION_FIELDS,
  ],
  compute(values) {
    const { problems, ref, wind, found } = headed(values);
    return result(problems, () => {
      const correction = whole(found.correction);
      return [
        windUsed(wind.dir, ref, wind.speed),
        [`Heading (${referenceName(ref)})`, `${degrees(found.heading)}°`],
        ...(ref === 'T' ? [magneticHeading(values, found.heading)] : []),
        ['Ground speed', knots(found.groundSpeed)],
        ['Wind correction', correction ? `${Math.abs(correction)}° ${correction > 0 ? 'right' : 'left'}` : 'none'],
        ...headAndCross(found),
      ];
    });
  },
  gives: ['gsPlan'],
  provides: values => groundSpeedOffer(headed(values)),
};

function tracked(values) {
  const problems = [];
  const ref = values.headingRef.text === 'T' ? 'T' : 'M';
  const flownHeading = read(values.heading, 'heading', problems, { min: 0, max: 360 });
  const tas = read(values.tas, 'true airspeed', problems, { min: 0 });
  const wind = readWind(values, ref, problems);
  const found = problems.length ? null
    : groundTrack({ heading: flownHeading, tas, dir: wind.dir, speed: wind.speed });
  if (found?.error) problems.push(found.error);
  else if (Math.abs(found?.drift ?? 0) > 90) {
    problems.push('The wind is faster than the airplane along this heading: it is carried backwards.');
  }
  return { problems, ref, wind, found };
}

const track = {
  id: 'track',
  group: 'Wind',
  short: 'Track',
  title: 'Ground track',
  note: WIND_NOTE,
  fields: [
    { name: 'heading', label: 'Heading (°)' },
    { name: 'headingRef', label: 'Heading is', options: REFERENCES, def: 'M' },
    TAS_FIELD,
    ...WIND_FIELDS,
    ...VARIATION_FIELDS,
  ],
  compute(values) {
    const { problems, ref, wind, found } = tracked(values);
    return result(problems, () => {
      const drift = found.drift === null ? 0 : whole(found.drift);
      return [
        windUsed(wind.dir, ref, wind.speed),
        [`Track (${referenceName(ref)})`, found.track === null ? 'none' : `${degrees(found.track)}°`],
        ['Ground speed', knots(found.groundSpeed)],
        ['Drift', drift ? `${Math.abs(drift)}° ${drift > 0 ? 'right' : 'left'}` : 'none'],
      ];
    });
  },
  gives: ['gsPlan'],
  // Standing still is no ground speed to plan with.
  provides(values) {
    const worked = tracked(values);
    return worked.found?.track === null ? {} : groundSpeedOffer(worked);
  },
};

function wanted(values) {
  const problems = [];
  const { ref, course } = readCourse(values, problems);
  const groundSpeed = read(values.wantedGs, 'wanted ground speed', problems, { min: 0 });
  const wind = readWind(values, ref, problems);
  const found = problems.length ? null
    : requiredAirspeed({ course, groundSpeed, dir: wind.dir, speed: wind.speed });
  if (found?.error) problems.push(found.error);
  else if (found && found.tas < 1) problems.push('No airspeed is needed: the wind alone gives that ground speed.');
  return { problems, ref, wind, found };
}

const required = {
  id: 'required',
  group: 'Wind',
  short: 'Req. TAS',
  title: 'Required airspeed',
  note: WIND_NOTE,
  fields: [
    ...COURSE_FIELDS,
    { name: 'wantedGs', label: 'Wanted ground speed (kt)' },
    ...WIND_FIELDS,
    ...VARIATION_FIELDS,
  ],
  compute(values) {
    const { problems, ref, wind, found } = wanted(values);
    return result(problems, () => [
      windUsed(wind.dir, ref, wind.speed),
      ['True airspeed', knots(found.tas)],
      [`Heading (${referenceName(ref)})`, `${degrees(found.heading)}°`],
      ...(ref === 'T' ? [magneticHeading(values, found.heading)] : []),
      ...headAndCross(found),
    ]);
  },
  gives: ['tasPlan'],
  provides(values) {
    const { problems, found } = wanted(values);
    return problems.length ? {} : { tasPlan: { tas: offer(found.tas) } };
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
    { name: 'tas', label: 'True airspeed (kt)', share: 'tasActual' },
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
  gives: ['wind'],
  provides(values) {
    const { problems, wind, ref } = flown(values);
    if (problems.length) return {};
    const offered = { windSpeed: { exact: wind.speed, text: String(whole(wind.speed)) }, windRef: { text: ref } };
    if (wind.dir !== null) offered.windDir = { exact: wind.dir, text: degrees(wind.dir) };
    return { wind: offered };
  },
};

export const WIND_TOOLS = [runway, heading, find, track, required];
