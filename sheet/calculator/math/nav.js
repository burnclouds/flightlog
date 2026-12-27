// Descent (or climb) to an altitude, and climb gradients. Feet, NM, knots and feet per minute.

// Give a distance to find the rate, or a rate to find the distance. A target above is a climb.
export function descent({ from, to, groundSpeed, distance, rate }) {
  const given = distance ?? rate;
  if (![from, to, groundSpeed, given].every(Number.isFinite)) return null;
  if (groundSpeed <= 0) return { error: 'The ground speed must be more than zero.' };
  if (distance !== undefined && distance <= 0) return { error: 'The distance must be more than zero.' };
  if (distance === undefined && rate <= 0) return { error: 'The rate must be more than zero.' };
  const climb = to > from;
  const feet = Math.abs(from - to);
  if (feet === 0) return { error: 'You are already at that altitude.' };
  const result = distance === undefined
    ? { distance: feet / rate * groundSpeed / 60, rate }
    : { distance, rate: feet / (distance / groundSpeed * 60) };
  if (!Number.isFinite(result.distance) || !Number.isFinite(result.rate)) return null;
  return { ...result, feet, climb };
}

const FEET_PER_NM = 1852 / 0.3048;

// A gradient in feet per NM, as a rate at a ground speed and as a percentage.
export function climbGradient({ gradient, groundSpeed }) {
  if (!Number.isFinite(gradient) || !Number.isFinite(groundSpeed) || gradient < 0) return null;
  if (groundSpeed <= 0) return { error: 'The ground speed must be more than zero.' };
  return { rate: gradient * groundSpeed / 60, percent: gradient / FEET_PER_NM * 100 };
}
