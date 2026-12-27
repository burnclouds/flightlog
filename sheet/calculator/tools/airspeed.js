// True airspeed, calibrated airspeed and Mach. "Planned" takes the outside air temperature; "actual" takes the
// temperature the airplane's probe shows, which the air's own speed against it warms.

import { trueAirspeed, requiredCas, machAirspeed } from '../math/air.js';
import { read, result, grouped, offer, knots, celsius } from './common.js';

const PA = { name: 'pa', label: 'Pressure altitude (ft)', keyboard: 'text' };
const PLANNED_PA = { ...PA, share: 'air' };
const PLANNED_TEMP = {
  name: 'temp', label: 'Outside air temperature (°C)', keyboard: 'text', share: 'air', after: 'pa', cruise: true,
};
// A temperature for a cruise altitude, so only one typed beside one in an airspeed tool is offered here.
const MACH_TEMP = { name: 'temp', label: 'Outside air temperature (°C)', keyboard: 'text', share: 'cruise', takes: true };
const INDICATED = { name: 'iat', label: 'Indicated temperature (°C)', keyboard: 'text', share: 'iat' };
const CAS = { name: 'cas', label: 'Calibrated airspeed (kt)' };
const MACH = { name: 'mach', label: 'Mach number' };
const GROUP = 'Airspeed';
const NOTE = 'For speeds below the speed of sound. Density altitude is for dry air.';

const readPa = (values, problems) => read(values.pa, 'pressure altitude', problems, { min: -2000, max: 65000 });
const OAT = { min: -90, max: 57, above: 'is above 57 °C. Is it in °F?' };
const PROBE = { min: -90, max: 150 };
const readOat = (values, problems) => read(values.temp, 'outside air temperature', problems, OAT);
const readIndicated = (values, problems) => read(values.iat, 'indicated temperature', problems, PROBE);
const readMach = (values, problems) => read(values.mach, 'Mach number', problems, { min: 0, max: 10 });

const densityLine = found => ['Density altitude (dry air)',
  found.densityAltitude === null ? 'not given above 36,089 ft' : `${grouped(found.densityAltitude)} ft`];
const machLine = found => ['Mach', found.mach.toFixed(3)];
const expected = found => ['Indicated temperature to expect', celsius(found.indicated)];
const outside = found => ['Outside air temperature', celsius(found.temp)];

// Each tool works its answer once, for its lines and for what it offers.
function worked(problems, find) {
  const found = problems.length ? null : find();
  if (!found && !problems.length) problems.push('This cannot be worked out from these figures.');
  if (found?.error) problems.push(found.error);
  return { problems, found };
}

// The temperature boxes whose figure this tool refuses, so that it is offered nowhere else.
function refuses(solve, values) {
  const out = (name, limits) => {
    const problems = [];
    const box = values[name];
    if (box) read(box, name, problems, { ...limits, optional: true });
    return problems.length > 0;
  };
  // An indicated temperature can also be refused for the outside temperature it gives.
  const hot = values.iat && solve(values).found?.error?.startsWith('The outside air temperature');
  return [...(out('temp', OAT) ? ['temp'] : []), ...(out('iat', PROBE) || hot ? ['iat'] : [])];
}

function tool({ solve, lines, gives, ...rest }) {
  return {
    group: GROUP,
    note: NOTE,
    ...rest,
    refuses: values => refuses(solve, values),
    compute(values) {
      const { problems, found } = solve(values);
      return result(problems, () => lines(found));
    },
    ...(gives && {
      gives: [gives],
      provides(values) {
        const { problems, found } = solve(values);
        return problems.length ? {} : { [gives]: { tas: offer(found.tas) } };
      },
    }),
  };
}

export const AIRSPEED_TOOLS = [
  tool({
    id: 'plannedTas',
    short: 'Plan TAS',
    title: 'Planned true airspeed',
    gives: 'tasPlan',
    fields: [CAS, PLANNED_PA, PLANNED_TEMP],
    solve(values) {
      const problems = [];
      const input = {
        cas: read(values.cas, 'calibrated airspeed', problems, { min: 0, max: 1000 }),
        pressureAltitude: readPa(values, problems),
        temp: readOat(values, problems),
      };
      return worked(problems, () => trueAirspeed(input));
    },
    lines: found => [['True airspeed', knots(found.tas)], machLine(found), densityLine(found), expected(found)],
  }),
  tool({
    id: 'actualTas',
    short: 'Act. TAS',
    title: 'Actual true airspeed',
    gives: 'tasActual',
    fields: [CAS, { ...PA, share: 'paActual' }, INDICATED],
    solve(values) {
      const problems = [];
      const input = {
        cas: read(values.cas, 'calibrated airspeed', problems, { min: 0, max: 1000 }),
        pressureAltitude: readPa(values, problems),
        indicated: readIndicated(values, problems),
      };
      return worked(problems, () => trueAirspeed(input));
    },
    lines: found => [['True airspeed', knots(found.tas)], machLine(found), densityLine(found), outside(found)],
  }),
  tool({
    id: 'requiredCas',
    short: 'Req. CAS',
    title: 'Required calibrated airspeed',
    fields: [{ name: 'tas', label: 'True airspeed wanted (kt)', share: 'tasPlan' }, PLANNED_PA, PLANNED_TEMP],
    solve(values) {
      const problems = [];
      const input = {
        tas: read(values.tas, 'true airspeed', problems, { min: 0, max: 2000 }),
        pressureAltitude: readPa(values, problems),
        temp: readOat(values, problems),
      };
      return worked(problems, () => requiredCas(input));
    },
    lines: found => [['Calibrated airspeed', knots(found.cas)], machLine(found), densityLine(found)],
  }),
  tool({
    id: 'plannedMach',
    short: 'Plan Mach',
    title: 'Planned Mach number',
    gives: 'tasPlan',
    fields: [MACH, MACH_TEMP],
    solve(values) {
      const problems = [];
      const input = { mach: readMach(values, problems), temp: readOat(values, problems) };
      return worked(problems, () => machAirspeed(input));
    },
    lines: found => [['True airspeed', knots(found.tas)], expected(found)],
  }),
  tool({
    id: 'actualMach',
    short: 'Act. Mach',
    title: 'Actual Mach number',
    gives: 'tasActual',
    fields: [MACH, INDICATED],
    solve(values) {
      const problems = [];
      const input = { mach: readMach(values, problems), indicated: readIndicated(values, problems) };
      return worked(problems, () => machAirspeed(input));
    },
    lines: found => [['True airspeed', knots(found.tas)], outside(found)],
  }),
];
