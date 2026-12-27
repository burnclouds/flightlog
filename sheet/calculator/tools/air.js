// Pressure and density altitude.

import { altitudes } from '../math/air.js';
import { read, result, grouped } from './common.js';

export const AIR_TOOLS = [{
  id: 'altitude',
  group: 'Altitude and descent',
  short: 'Altitude',
  title: 'Pressure and density altitude',
  fields: [
    { name: 'altitude', label: 'Indicated altitude, or field elevation (ft)', keyboard: 'text' },
    { name: 'altimeter', label: 'Altimeter setting (inHg)' },
    { name: 'temp', label: 'Temperature (°C)', keyboard: 'text' },
    { name: 'dewpoint', label: 'Dewpoint (°C, optional)', keyboard: 'text' },
  ],
  compute(values) {
    const problems = [];
    const temperature = { min: -90, max: 57, above: 'is above 57 °C. Is it in °F?' };
    const input = {
      altitude: read(values.altitude, 'altitude', problems, { min: -2000, max: 60000 }),
      altimeter: read(values.altimeter, 'altimeter setting', problems,
        { min: 25, max: 35, outside: 'must be from 25 to 35 inHg, not hPa.' }),
      temp: read(values.temp, 'temperature', problems, temperature),
      dewpoint: read(values.dewpoint, 'dewpoint', problems, { ...temperature, optional: true }),
    };
    if (!problems.length && input.dewpoint !== null && input.dewpoint > input.temp) problems.push('The dewpoint cannot be above the temperature.');
    const found = problems.length ? null : altitudes(input);
    if (!found && !problems.length) problems.push('The density altitude cannot be worked out from these figures.');
    return result(problems, () => [
      ['Pressure altitude', `${grouped(found.pressureAltitude)} ft`],
      [input.dewpoint === null ? 'Density altitude (dry air)' : 'Density altitude', `${grouped(found.densityAltitude)} ft`],
    ]);
  },
}];
