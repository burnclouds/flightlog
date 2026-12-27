// Pressure and density altitude, cloud base and the standard atmosphere.

import { altitudes, pressureAltitudeFrom, cloudBase, standardAtmosphere, TROPOPAUSE } from '../math/air.js';
import { read, result, grouped, offer, tenths, whole } from './common.js';

const TEMPERATURE = { min: -90, max: 57, above: 'is above 57 °C. Is it in °F?' };
const GROUP = 'Altitude, climb and descent';

export const AIR_TOOLS = [{
  id: 'altitude',
  group: GROUP,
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
    const input = {
      altitude: read(values.altitude, 'altitude', problems, { min: -2000, max: 60000 }),
      altimeter: read(values.altimeter, 'altimeter setting', problems,
        { min: 25, max: 35, outside: 'must be from 25 to 35 inHg, not hPa.' }),
      temp: read(values.temp, 'temperature', problems, TEMPERATURE),
      dewpoint: read(values.dewpoint, 'dewpoint', problems, { ...TEMPERATURE, optional: true }),
    };
    if (!problems.length && input.dewpoint !== null && input.dewpoint > input.temp) problems.push('The dewpoint cannot be above the temperature.');
    const found = problems.length ? null : altitudes(input);
    if (!found && !problems.length) problems.push('The density altitude cannot be worked out from these figures.');
    return result(problems, () => [
      ['Pressure altitude', `${grouped(found.pressureAltitude)} ft`],
      [input.dewpoint === null ? 'Density altitude (dry air)' : 'Density altitude',
        Math.max(found.pressureAltitude, found.densityAltitude) > TROPOPAUSE
          ? 'not given above 36,089 ft' : `${grouped(found.densityAltitude)} ft`],
    ]);
  },
  // The pressure altitude is offered with the temperature that goes with it, and alone to the actual
  // airspeeds, which take an indicated temperature.
  gives: ['air', 'paActual'],
  provides(values) {
    const problems = [];
    const pressure = pressureAltitudeFrom({
      altitude: read(values.altitude, 'altitude', problems, { min: -2000, max: 60000 }),
      altimeter: read(values.altimeter, 'altimeter setting', problems, { min: 25, max: 35 }),
    });
    if (problems.length || pressure === null) return {};
    const temp = read(values.temp, 'temperature', [], TEMPERATURE);
    // `of` names the boxes each figure is only as new as.
    const pa = { ...offer(pressure), of: ['altitude', 'altimeter'] };
    return { air: { pa, temp: { text: temp === null ? '' : values.temp.text, of: ['temp'] } }, paActual: { pa } };
  },
}, {
  id: 'cloud',
  group: GROUP,
  short: 'Cloud base',
  title: 'Cloud base',
  note: 'For the base of cumulus cloud, from the temperature and dewpoint at the surface.',
  fields: [
    { name: 'temp', label: 'Surface temperature (°C)', keyboard: 'text' },
    { name: 'dewpoint', label: 'Surface dewpoint (°C)', keyboard: 'text' },
  ],
  compute(values) {
    const problems = [];
    const temp = read(values.temp, 'temperature', problems, TEMPERATURE);
    const dewpoint = read(values.dewpoint, 'dewpoint', problems, TEMPERATURE);
    const found = problems.length ? null : cloudBase({ temp, dewpoint });
    if (found?.error) problems.push(found.error);
    return result(problems, () => [['Cloud base', `${grouped(found.feet)} ft above the ground`]]);
  },
}, {
  id: 'atmosphere',
  group: GROUP,
  short: 'Std. atm.',
  title: 'Standard atmosphere',
  fields: [{ name: 'altitude', label: 'Altitude (ft)', keyboard: 'text' }],
  compute(values) {
    const problems = [];
    const altitude = read(values.altitude, 'altitude', problems, { min: -2000, max: 65000 });
    const found = problems.length ? null : standardAtmosphere(altitude);
    return result(problems, () => [
      ['Temperature', `${tenths(found.temp)} °C (${whole(found.temp * 1.8 + 32)} °F)`],
      ['Pressure', `${found.inHg.toFixed(2)} inHg`],
      ['Pressure in millibars', `${tenths(found.mb)} mb`],
    ]);
  },
}];
