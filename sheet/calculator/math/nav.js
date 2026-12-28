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

const RAD = Math.PI / 180;
const turned = degrees => ((degrees % 360) + 360) % 360;

// The other end of a radial or course.
export const reciprocal = degrees => (Number.isFinite(degrees) ? turned(degrees + 180) : null);

// The sectors of the AIM, by how far the heading to the fix is off the inbound course, for right turns:
// teardrop from 110 up to 180, parallel from 180 to 290, direct for the rest. Left turns mirror them.
const BOUNDARIES = [[110, 'direct', 'teardrop'], [180, 'teardrop', 'parallel'], [290, 'parallel', 'direct']];
const CLOSE = 5;

// The entry, or both within CLOSE degrees of a boundary, each with the heading to take up at the fix.
export function holdingEntry({ inbound, heading, turn }) {
  if (!Number.isFinite(inbound) || !Number.isFinite(heading) || !['right', 'left'].includes(turn)) return null;
  const side = turn === 'right' ? 1 : -1;
  const off = turned(side * (heading - inbound));
  const sector = off >= 110 && off < 180 ? 'teardrop' : off >= 180 && off <= 290 ? 'parallel' : 'direct';
  const names = [sector];
  for (const [at, ...beside] of BOUNDARIES) {
    if (Math.abs(off - at) <= CLOSE + 1e-9) names.push(beside.find(name => name !== sector));
  }
  const outbound = turned(inbound + 180);
  return {
    inbound: turned(inbound),
    outbound,
    entries: names.map(entry => ({ entry, heading: entry === 'teardrop' ? turned(outbound - side * 30) : outbound })),
  };
}

// Deviation is signed, East positive, as variation is: East is taken off.
export function compassHeading({ magnetic, deviation }) {
  return Number.isFinite(magnetic) && Number.isFinite(deviation) ? turned(magnetic - deviation) : null;
}

// Still air. Height in feet, distance in NM, ratio so many to one.
export function glide({ solve, height, ratio, distance }) {
  const given = { distance: { ratio, height }, height: { ratio, distance }, ratio: { height, distance } }[solve];
  if (!given || !Object.values(given).every(Number.isFinite)) return null;
  const wrong = Object.keys(given).find(name => given[name] <= 0);
  if (wrong) return { error: `The ${{ ratio: 'glide ratio', height: 'height', distance: 'distance' }[wrong]} must be more than zero.` };
  const found = {
    distance: () => height * ratio / FEET_PER_NM,
    height: () => distance * FEET_PER_NM / ratio,
    ratio: () => distance * FEET_PER_NM / height,
  }[solve]();
  return Number.isFinite(found) ? { [solve]: found } : null;
}

// The course that stays the same all the way, and its length, on a globe of 60 NM to a degree. North and
// East are positive.
export function rhumbLine({ lat1, lon1, lat2, lon2 }) {
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite) || Math.abs(lat1) >= 90 || Math.abs(lat2) >= 90) return null;
  // The shorter way round.
  const across = (turned(lon2 - lon1 + 180) - 180) * RAD;
  const up = (lat2 - lat1) * RAD;
  if (Math.abs(up) < 1e-9 && Math.abs(across) < 1e-9) return { error: 'The two points are the same.' };
  const stretched = Math.atanh(Math.sin(lat2 * RAD)) - Math.atanh(Math.sin(lat1 * RAD));
  // Along a parallel the stretch comes to nothing over nothing.
  const narrow = Math.abs(stretched) > 1e-9 ? up / stretched : Math.cos(lat1 * RAD);
  return {
    course: turned(Math.atan2(across, stretched) / RAD),
    distance: Math.hypot(up, narrow * across) / RAD * 60,
  };
}

// Degrees typed as 40.6, or with minutes as 40 38.4. The side is chosen apart, so there is no sign.
export function parseDegrees(text) {
  const written = String(text).trim();
  if (/^(\d+(\.\d*)?|\.\d+)$/.test(written)) return Number(written);
  const found = /^(\d+)(?:\s*°\s*|\s+)([0-5]?\d(?:\.\d+)?)\s*['’′]?$/.exec(written);
  return found ? Number(found[1]) + Number(found[2]) / 60 : null;
}
