// Time, speed, distance and fuel. Hours, NM and knots; fuel in whatever unit its flow is per hour.
// Bad input gives null, an impossible case {error}.

const good = (...values) => values.every(v => Number.isFinite(v) && v >= 0);
const NO_TIME = { error: 'The time must be more than zero.' };

// `solve` names the one that is wanted: 'speed', 'distance' or 'time'.
export function timeSpeedDistance({ solve, distance, speed, hours }) {
  if (solve === 'speed') {
    if (!good(distance, hours)) return null;
    return hours > 0 ? { speed: distance / hours } : NO_TIME;
  }
  if (solve === 'distance') return good(speed, hours) ? { distance: speed * hours } : null;
  if (!good(distance, speed)) return null;
  return speed > 0 ? { hours: distance / speed } : { error: 'The speed must be more than zero.' };
}

// `solve` is 'fuel', 'rate' or 'time'.
export function fuel({ solve, fuel: amount, rate, hours }) {
  if (solve === 'fuel') return good(rate, hours) ? { fuel: rate * hours } : null;
  if (solve === 'rate') {
    if (!good(amount, hours)) return null;
    return hours > 0 ? { rate: amount / hours } : NO_TIME;
  }
  if (!good(amount, rate)) return null;
  return rate > 0 ? { hours: amount / rate } : { error: 'The fuel flow must be more than zero.' };
}

// Specific range, NM to a unit of fuel, and how far the fuel given goes with no reserve.
export function range({ groundSpeed, rate, fuel: amount = null }) {
  if (!good(groundSpeed, rate) || rate === 0 || (amount !== null && !good(amount))) return null;
  const perUnit = groundSpeed / rate;
  return { perUnit, distance: amount === null ? null : perUnit * amount };
}

// The clock time of arrival, in minutes after midnight, and how many midnights are passed.
export function arrival(departure, hours) {
  const total = Math.round((departure + hours) * 60);
  return { minutes: total % 1440, days: Math.floor(total / 1440) };
}
