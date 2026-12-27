// Air and airspeed: pressure and density altitude, the standard atmosphere, cloud base and airspeeds.
// Altitudes in feet, altimeter in inHg, temperatures in °C, airspeeds in knots.

const STANDARD_INHG = 29.92126;
const isaAltitude = (ratio, power) => 145366.45 * (1 - ratio ** power);

const indicatedToPressure = (altitude, altimeter) => altitude + 145366.45 * (1 - (altimeter / STANDARD_INHG) ** 0.190284);

// Pressure altitude from an indicated altitude and the altimeter setting, which is all it needs.
export function pressureAltitudeFrom({ altitude, altimeter }) {
  const inRange = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;
  return inRange(altitude, -2000, 60000) && inRange(altimeter, 25, 35) ? indicatedToPressure(altitude, altimeter) : null;
}

// Dewpoint may be null: the air is then taken as dry. Bad input gives null.
export function altitudes({ altitude, altimeter, temp, dewpoint = null }) {
  const inRange = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;
  if (!inRange(altitude, -2000, 60000) || !inRange(altimeter, 25, 35) || !inRange(temp, -90, 70)
    || (dewpoint !== null && !inRange(dewpoint, -90, 70))) return null;
  const pressureAltitude = indicatedToPressure(altitude, altimeter);
  const station = 1013.25 * (1 - pressureAltitude / 145366.45) ** (1 / 0.190284);
  const vapor = dewpoint === null ? 0 : 6.1078 * 10 ** (7.5 * dewpoint / (237.3 + dewpoint));
  const virtual = (temp + 273.15) / (1 - 0.379 * vapor / station);
  const densityAltitude = isaAltitude((288.15 / 1013.25) * station / virtual, 0.235);
  if (!Number.isFinite(pressureAltitude) || !Number.isFinite(densityAltitude)) return null;
  return { pressureAltitude, densityAltitude };
}

const MB_PER_INHG = 33.8638866667;
const within = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;

// The ICAO standard atmosphere to 65,000 ft: the troposphere, and the constant temperature above 11 km.
export function standardAtmosphere(altitude) {
  if (!within(altitude, -2000, 65000)) return null;
  const metres = altitude * 0.3048;
  const lapsed = height => 288.15 - 0.0065 * height;
  const troposphere = height => 1013.25 * (lapsed(height) / 288.15) ** 5.2558797;
  const kelvin = lapsed(Math.min(metres, 11000));
  const mb = metres <= 11000 ? troposphere(metres)
    : troposphere(11000) * Math.exp(-9.80665 / (287.05287 * 216.65) * (metres - 11000));
  return { temp: kelvin - 273.15, mb, inHg: mb / MB_PER_INHG };
}

// Subsonic pitot formulas. The speed of sound at sea level in knots; a probe recovery factor of 1.
const SOUND = 661.4786;
const impact = mach => (1 + 0.2 * mach * mach) ** 3.5 - 1;
const machFor = ratio => Math.sqrt(5 * ((ratio + 1) ** (2 / 7) - 1));
const pressureRatio = altitude => standardAtmosphere(altitude).mb / 1013.25;
const soundAt = temp => SOUND * Math.sqrt((temp + 273.15) / 288.15);
const heating = mach => 1 + 0.2 * mach * mach;
const SUPERSONIC = { error: 'That is at or above the speed of sound, which these formulas do not cover.' };
export const TROPOPAUSE = 36089.24;

const temperature = value => within(value, -90, 70);
// A probe near the speed of sound reads far hotter than the air.
const usable = (temp, indicated) => (temp === undefined ? within(indicated, -90, 150) : temperature(temp));

// Of dry air; null where either altitude is above the troposphere, where the formula does not hold.
function dryDensityAltitude(pressureAltitude, temp) {
  if (pressureAltitude > TROPOPAUSE) return null;
  const found = altitudes({ altitude: pressureAltitude, altimeter: STANDARD_INHG, temp })?.densityAltitude;
  return found === undefined || found > TROPOPAUSE ? null : found;
}

// An outside temperature worked from an indicated one is held to what could be typed.
function unlikely(temp) {
  if (temp > 57) return { error: 'The outside air temperature works out above 57 °C. Is the indicated temperature in °F?' };
  if (temp < -90) return { error: 'The outside air temperature works out below -90 °C. Check the indicated temperature.' };
  return null;
}

// The outside and indicated temperatures from whichever of them is given.
function temperatures(mach, temp, indicated) {
  return temp === undefined
    ? { indicated, temp: (indicated + 273.15) / heating(mach) - 273.15 }
    : { temp, indicated: (temp + 273.15) * heating(mach) - 273.15 };
}

// Give the outside temperature for a planned airspeed, or the indicated one for an actual airspeed.
export function trueAirspeed({ cas, pressureAltitude, temp, indicated }) {
  if (!within(cas, 0, 1000) || !within(pressureAltitude, -2000, 65000) || !usable(temp, indicated)) return null;
  const mach = machFor(impact(cas / SOUND) / pressureRatio(pressureAltitude));
  if (mach >= 1) return SUPERSONIC;
  const both = temperatures(mach, temp, indicated);
  return unlikely(both.temp) ?? {
    tas: mach * soundAt(both.temp), mach, ...both,
    densityAltitude: dryDensityAltitude(pressureAltitude, both.temp),
  };
}

export function requiredCas({ tas, pressureAltitude, temp }) {
  if (!within(tas, 0, 2000) || !within(pressureAltitude, -2000, 65000) || !temperature(temp)) return null;
  const mach = tas / soundAt(temp);
  if (mach >= 1) return SUPERSONIC;
  return {
    cas: SOUND * machFor(impact(mach) * pressureRatio(pressureAltitude)), mach,
    indicated: temperatures(mach, temp).indicated,
    densityAltitude: dryDensityAltitude(pressureAltitude, temp),
  };
}

export function machAirspeed({ mach, temp, indicated }) {
  if (!within(mach, 0, 10) || !usable(temp, indicated)) return null;
  if (mach >= 1) return SUPERSONIC;
  const both = temperatures(mach, temp, indicated);
  return unlikely(both.temp) ?? { tas: mach * soundAt(both.temp), ...both };
}

// Cumulus base above the ground: the spread closes by about 2.444 °C for each 1000 ft.
export function cloudBase({ temp, dewpoint }) {
  if (!temperature(temp) || !temperature(dewpoint)) return null;
  if (dewpoint > temp) return { error: 'The dewpoint cannot be above the temperature.' };
  return { feet: (temp - dewpoint) * 1000 / 2.444 };
}
