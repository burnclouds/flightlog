// Pressure and density altitude. Altitudes in feet, altimeter in inHg, temperatures in °C.

const STANDARD_INHG = 29.92126;
const isaAltitude = (ratio, power) => 145366.45 * (1 - ratio ** power);

// Dewpoint may be null: the air is then taken as dry. Bad input gives null.
export function altitudes({ altitude, altimeter, temp, dewpoint = null }) {
  const inRange = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;
  if (!inRange(altitude, -2000, 60000) || !inRange(altimeter, 25, 35) || !inRange(temp, -90, 70)
    || (dewpoint !== null && !inRange(dewpoint, -90, 70))) return null;
  const pressureAltitude = altitude + 145366.45 * (1 - (altimeter / STANDARD_INHG) ** 0.190284);
  const station = 1013.25 * (1 - pressureAltitude / 145366.45) ** (1 / 0.190284);
  const vapor = dewpoint === null ? 0 : 6.1078 * 10 ** (7.5 * dewpoint / (237.3 + dewpoint));
  const virtual = (temp + 273.15) / (1 - 0.379 * vapor / station);
  const densityAltitude = isaAltitude((288.15 / 1013.25) * station / virtual, 0.235);
  if (!Number.isFinite(pressureAltitude) || !Number.isFinite(densityAltitude)) return null;
  return { pressureAltitude, densityAltitude };
}
