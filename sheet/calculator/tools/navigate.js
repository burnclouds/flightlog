// Holding entry, to and from, compass heading, glide, course and distance, and an airport's variation.

import { holdingEntry, reciprocal, compassHeading, glide, rhumbLine, parseDegrees } from '../math/nav.js';
import { variationAt, decimalYear, EPOCH, END } from '../math/wmm.js';
import { findListed } from '../../js/airports.js';
import {
  read, readVariation, result, degrees, grouped, tenths, tenthsDown, offer, REFERENCES, VARIATION_FIELDS,
} from './common.js';

const GROUP = 'Navigation';
const BEARING = { min: 0, max: 360 };

// The public airport list, which the page hands over once it has it: null until then, empty if there is none.
let airports = null;
export const setAirports = list => { airports = list; };
let today = () => new Date();
export const setToday = clock => { today = clock; };

// The airport for a typed code, or null with the reason added to `problems`.
function listed(box, label, problems) {
  const code = box.text.replace(/\s+/g, '').toUpperCase();
  if (!code) problems.push(`Enter the ${label}.`);
  else if (!airports) problems.push('The airport list is still loading.');
  else if (!airports.length) problems.push('The airport list could not be loaded. Connect and open this page again.');
  else {
    const found = findListed(airports, code);
    if (found) return found;
    problems.push(`No airport ${code} is in the list of US airports.`);
  }
  return null;
}

const named = ({ name, state, code }) => `${name}, ${state} (${code})`;

const ENTRY = { direct: 'Direct', teardrop: 'Teardrop', parallel: 'Parallel' };

function atTheFix({ entry, heading }, turn) {
  const back = turn === 'right' ? 'left' : 'right';
  if (entry === 'direct') return `turn ${turn} to ${degrees(heading)}°`;
  if (entry === 'teardrop') return `fly ${degrees(heading)}°, then turn ${turn} to the inbound course`;
  return `fly ${degrees(heading)}° outbound, then turn ${back} back`;
}

const holding = {
  id: 'holding',
  group: GROUP,
  short: 'Holding',
  title: 'Holding entry',
  note: 'Enter headings and courses in magnetic. Wind is not allowed for. Standard turns are to the right. On a '
    + 'radial, the inbound leg usually flies toward the station. It flies away from it when the hold is between '
    + 'the station and the fix: “hold southwest of the fix on the 045 radial” is inbound 045.',
  fields: [
    {
      name: 'numberKind', label: 'The hold is given as a', def: 'radial',
      options: [['radial', 'Radial'], ['inbound', 'Inbound course']],
    },
    { name: 'number', label: 'Radial or inbound course (°)' },
    {
      name: 'leg', label: 'On the radial, the inbound leg flies', def: '',
      options: [['', 'Toward or away from the station?'], ['toward', 'Toward the station'], ['away', 'Away from the station']],
      showIf: values => values.numberKind.text !== 'inbound',
    },
    { name: 'heading', label: 'Your heading to the fix (°)' },
    { name: 'turn', label: 'Turns in the hold', def: 'right', options: [['right', 'Right'], ['left', 'Left']] },
  ],
  compute(values) {
    const problems = [];
    const number = read(values.number, 'radial or inbound course', problems, BEARING);
    const heading = read(values.heading, 'heading to the fix', problems, BEARING);
    const turn = values.turn.text === 'left' ? 'left' : 'right';
    const radial = values.numberKind.text !== 'inbound';
    const leg = values.leg.text;
    if (radial && leg !== 'toward' && leg !== 'away') {
      problems.push('Say whether the inbound leg flies toward the station or away from it.');
    }
    const inbound = number === null || !radial || leg === 'away' ? number : reciprocal(number);
    const found = problems.length ? null : holdingEntry({ inbound, heading, turn });
    return result(problems, () => {
      const [first, second] = found.entries;
      return [
        ...(second ? [
          ['Entry', `${ENTRY[first.entry]} or ${second.entry} (within 5° of the boundary)`],
          ...found.entries.map(e => [ENTRY[e.entry], atTheFix(e, turn)]),
        ] : [['Entry', ENTRY[first.entry]], ['At the fix', atTheFix(first, turn)]]),
        ['Inbound course', `${degrees(found.inbound)}°${radial ? `, ${leg === 'away' ? 'away from' : 'toward'} the station` : ''}`],
      ];
    });
  },
};

const tofrom = {
  id: 'tofrom',
  group: GROUP,
  short: 'To–From',
  title: 'To and from',
  fields: [
    {
      name: 'kind', label: 'The number is a', def: 'radial',
      options: [['radial', 'Radial'], ['course', 'Course to the station']],
    },
    { name: 'radial', label: 'Radial or course (°)' },
  ],
  compute(values) {
    const problems = [];
    const number = read(values.radial, 'radial or course', problems, BEARING);
    return result(problems, () => {
      const [to, from] = values.kind.text === 'course' ? [number, reciprocal(number)] : [reciprocal(number), number];
      return [['Course to the station', `${degrees(to)}°`], ['Radial from the station', `${degrees(from)}°`]];
    });
  },
};

const fromTrue = values => values.headingRef.text === 'T';

const compass = {
  id: 'compass',
  group: GROUP,
  short: 'Compass',
  title: 'Compass heading',
  note: 'The deviation is from the compass correction card: East is taken off, West is added.',
  fields: [
    { name: 'headingRef', label: 'Heading is', options: REFERENCES, def: 'M' },
    { name: 'heading', label: 'Heading (°)' },
    ...VARIATION_FIELDS.map(field => ({ ...field, showIf: fromTrue })),
    { name: 'deviation', label: 'Deviation (°)' },
    {
      name: 'deviationSide', label: 'Deviation is', def: '',
      options: [['', 'East or West?'], ['E', 'East'], ['W', 'West']],
    },
  ],
  compute(values) {
    const problems = [];
    const heading = read(values.heading, 'heading', problems, BEARING);
    const variation = fromTrue(values) ? readVariation(values, problems) : 0;
    const size = read(values.deviation, 'deviation', problems, { min: 0, max: 45 });
    const side = values.deviationSide.text;
    if (size > 0 && side !== 'E' && side !== 'W') problems.push('Say whether the deviation is East or West.');
    return result(problems, () => {
      // True less East variation is magnetic, the same way round as deviation.
      const magnetic = compassHeading({ magnetic: heading, deviation: variation });
      return [
        ['Magnetic heading', `${degrees(magnetic)}°`],
        ['Compass heading', `${degrees(compassHeading({ magnetic, deviation: side === 'W' ? -size : size }))}°`],
      ];
    });
  },
};

const solving = name => values => (values.solve.text || 'distance') !== name;

const glideTool = {
  id: 'glide',
  group: GROUP,
  short: 'Glide',
  title: 'Glide',
  note: 'Still air: wind is not allowed for. The height is what there is to lose, above the ground you will reach.',
  fields: [
    {
      name: 'solve', label: 'Work out', def: 'distance',
      options: [['distance', 'The distance'], ['height', 'The height needed'], ['ratio', 'The glide ratio']],
    },
    { name: 'height', label: 'Height to lose (ft)', showIf: solving('height') },
    { name: 'ratio', label: 'Glide ratio (to 1)', showIf: solving('ratio') },
    { name: 'distance', label: 'Distance (NM)', showIf: solving('distance') },
  ],
  compute(values) {
    const problems = [];
    const solve = values.solve.text;
    const input = { solve };
    if (solve !== 'height') input.height = read(values.height, 'height', problems, { min: 0, max: 60000 });
    if (solve !== 'ratio') input.ratio = read(values.ratio, 'glide ratio', problems, { min: 0, max: 100 });
    if (solve !== 'distance') input.distance = read(values.distance, 'distance', problems, { min: 0, max: 1000 });
    const found = problems.length ? null : glide(input);
    if (found?.error) problems.push(found.error);
    // Distance rounds down and height up, so as not to promise too much.
    return result(problems, () => [{
      distance: () => ['Distance', `${tenthsDown(found.distance)} NM`],
      height: () => ['Height needed', `${grouped(Math.ceil(found.height - 1e-9))} ft`],
      ratio: () => ['Glide ratio', `${tenths(found.ratio)} to 1`],
    }[solve]()]);
  },
};

const SIDES = {
  Lat: [['', 'North or South?'], ['N', 'North'], ['S', 'South']],
  Lon: [['', 'East or West?'], ['E', 'East'], ['W', 'West']],
};

function pointFields(prefix, word) {
  const byCode = values => values[`${prefix}Kind`].text !== 'position';
  const byPosition = values => !byCode(values);
  return [
    {
      name: `${prefix}Kind`, label: `${word} point by`, def: 'code',
      options: [['code', 'Airport code'], ['position', 'Latitude and longitude']],
    },
    { name: `${prefix}Code`, label: `${word} airport code`, keyboard: 'text', showIf: byCode },
    { name: `${prefix}Lat`, label: `${word} latitude (° or ° minutes)`, keyboard: 'text', showIf: byPosition },
    { name: `${prefix}LatSide`, label: `${word} latitude is`, def: '', options: SIDES.Lat, showIf: byPosition },
    { name: `${prefix}Lon`, label: `${word} longitude (° or ° minutes)`, keyboard: 'text', showIf: byPosition },
    { name: `${prefix}LonSide`, label: `${word} longitude is`, def: '', options: SIDES.Lon, showIf: byPosition },
  ];
}

// The position of one end, or null with the reasons.
function point(values, prefix, word, problems) {
  if (values[`${prefix}Kind`].text !== 'position') {
    const airport = listed(values[`${prefix}Code`], `${word} airport code`, problems);
    return airport && { lat: airport.lat, lon: airport.lon, name: named(airport) };
  }
  const part = (name, side, label, most, sides) => {
    const text = values[`${prefix}${name}`].text.trim();
    const value = parseDegrees(text);
    const chosen = values[`${prefix}${side}`].text;
    if (!text) problems.push(`Enter the ${word} ${label}.`);
    else if (value === null) problems.push(`The ${word} ${label} needs degrees, such as 40.5 or 40 30, with no minus sign.`);
    else if (value > most) problems.push(`The ${word} ${label} cannot be more than ${most}°.`);
    else if (!sides.includes(chosen)) problems.push(`Say whether the ${word} ${label} is ${sides[0] === 'N' ? 'North or South' : 'East or West'}.`);
    else return chosen === sides[0] ? value : -value;
    return null;
  };
  const lat = part('Lat', 'LatSide', 'latitude', 89.9, ['N', 'S']);
  const lon = part('Lon', 'LonSide', 'longitude', 180, ['E', 'W']);
  return lat === null || lon === null ? null : { lat, lon };
}

function routed(values) {
  const problems = [];
  const from = point(values, 'from', 'first', problems);
  const to = point(values, 'to', 'second', problems);
  const found = from && to ? rhumbLine({ lat1: from.lat, lon1: from.lon, lat2: to.lat, lon2: to.lon }) : null;
  if (found?.error) problems.push(found.error);
  return { problems: [...new Set(problems)], from, to, found };
}

const route = {
  id: 'route',
  group: GROUP,
  short: 'Course',
  title: 'Course and distance',
  note: 'A rhumb line: one true course all the way. A great circle is a little shorter over long distances.',
  fields: [...pointFields('from', 'First'), ...pointFields('to', 'Second')],
  compute(values) {
    const { problems, from, to, found } = routed(values);
    return result(problems, () => [
      ['True course', `${degrees(found.course)}°`],
      ['Distance', `${tenths(found.distance)} NM`],
      ...(from.name ? [['From', from.name]] : []),
      ...(to.name ? [['To', to.name]] : []),
    ]);
  },
  gives: ['course', 'legDistance'],
  provides(values) {
    const { problems, found } = routed(values);
    if (problems.length) return {};
    return {
      course: { course: offer(found.course, degrees(found.course)), courseRef: { text: 'T' } },
      legDistance: { distance: offer(found.distance, found.distance.toFixed(1)) },
    };
  },
};

const day = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map(n => String(n).padStart(2, '0')).join('-');

function varied(values) {
  const problems = [];
  const date = today();
  const airport = listed(values.airport, 'airport code', problems);
  const year = decimalYear(date);
  if (!(year >= EPOCH && year < END)) {
    problems.push(`The magnetic model here covers ${EPOCH} to the end of ${END - 1}, and this device’s date is `
      + `${day(date)}. No variation is given.`);
  }
  const value = problems.length ? null : variationAt({ year, lat: airport.lat, lon: airport.lon });
  return { problems, airport, value, date: day(date) };
}

// To a tenth; nothing at all is East.
const size = value => Math.abs(value).toFixed(1);
const sideOf = value => (value < 0 && size(value) !== '0.0' ? 'W' : 'E');

const variation = {
  id: 'variation',
  group: GROUP,
  short: 'Variation',
  title: 'Magnetic variation',
  note: 'Worked out from NOAA’s World Magnetic Model for today’s date. Charts and the airport’s published figure '
    + 'can differ. It is for near that airport.',
  fields: [{ name: 'airport', label: 'Airport code', keyboard: 'text' }],
  compute(values) {
    const { problems, airport, value, date } = varied(values);
    return result(problems, () => [
      ['Variation', `${size(value)}° ${sideOf(value) === 'W' ? 'West' : 'East'}`],
      ['Airport', named(airport)],
      ['Date', date],
    ]);
  },
  gives: ['variation'],
  // An airport chosen on an earlier day is not filled into other tools by itself.
  daily: () => day(today()),
  tag: values => varied(values).airport?.code,
  provides(values) {
    const { problems, value } = varied(values);
    if (problems.length) return {};
    return { variation: { variation: offer(Math.abs(value), size(value)), variationSide: { text: sideOf(value) } } };
  },
  // Where an offered variation is from: the airport and the date it was worked out for.
  named(values) {
    const { airport, date } = varied(values);
    return airport ? `Magnetic variation: ${airport.code}, ${date}` : undefined;
  },
};

export const NAVIGATE_TOOLS = [holding, tofrom, compass, glideTool, route, variation];
