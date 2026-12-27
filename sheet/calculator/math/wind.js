// Wind math. Directions are in degrees, the wind's being where it comes from. The directions given to one
// function are all in the same reference, true or magnetic. Bad input gives null, an impossible case {error}.

const RAD = Math.PI / 180;
const finite = (...values) => values.every(Number.isFinite);
const norm = degrees => ((degrees % 360) + 360) % 360;

// One or two digits are a runway number, three are a heading. A side letter is ignored.
export function parseRunway(text) {
  const found = /^(\d{1,3})[LCR]?$/i.exec(String(text).trim());
  if (!found) return null;
  const [, digits] = found;
  const value = Number(digits);
  if (digits.length < 3) return value >= 1 && value <= 36 ? value * 10 : null;
  return value >= 1 && value <= 360 ? value : null;
}

// Variation is signed, east positive: magnetic is true less east variation.
export function convertDirection(direction, from, to, variation) {
  if (from === to) return direction;
  if (!finite(direction, variation)) return null;
  return norm(direction + (to === 'M' ? -variation : variation));
}

// Head positive is a headwind, cross positive is from the right. A calm wind has no direction.
function components(heading, dir, speed) {
  if (speed === 0) return { head: 0, cross: 0 };
  const angle = (dir - heading) * RAD;
  return { head: speed * Math.cos(angle), cross: speed * Math.sin(angle) };
}

const usableWind = (dir, speed) => finite(speed) && speed >= 0 && (speed === 0 || finite(dir));

export function runwayWind({ runway, dir, speed }) {
  return finite(runway) && usableWind(dir, speed) ? components(runway, dir, speed) : null;
}

export function headingGroundSpeed({ course, tas, dir, speed }) {
  if (!finite(course, tas) || !usableWind(dir, speed)) return null;
  if (tas <= 0) return { error: 'True airspeed must be more than zero.' };
  const { head, cross } = components(course, dir, speed);
  if (Math.abs(cross) > tas) return { error: 'The crosswind is more than the true airspeed, so the course cannot be held.' };
  const correction = Math.asin(cross / tas) / RAD;
  const groundSpeed = tas * Math.cos(correction * RAD) - head;
  // A headwind equal to the airspeed leaves a speck over zero from rounding.
  if (groundSpeed <= 1e-9) return { error: 'The headwind is as fast as the airplane or faster, so no ground is made.' };
  return { heading: norm(course + correction), groundSpeed, correction, head, cross };
}

// From what was flown: the air's movement is the difference between the two tracks.
export function findWind({ heading, course, groundSpeed, tas }) {
  if (!finite(heading, course, groundSpeed, tas) || groundSpeed < 0) return null;
  if (tas <= 0) return { error: 'True airspeed must be more than zero.' };
  const x = tas * Math.sin(heading * RAD) - groundSpeed * Math.sin(course * RAD);
  const y = tas * Math.cos(heading * RAD) - groundSpeed * Math.cos(course * RAD);
  const speed = Math.hypot(x, y);
  if (speed < 0.5) return { dir: null, speed: 0 };
  return { dir: norm(Math.atan2(x, y) / RAD), speed };
}

// Where a heading takes the airplane: its movement through the air less where the wind comes from.
export function groundTrack({ heading, tas, dir, speed }) {
  if (!finite(heading, tas) || !usableWind(dir, speed)) return null;
  if (tas <= 0) return { error: 'True airspeed must be more than zero.' };
  if (speed === 0) return { track: norm(heading), groundSpeed: tas, drift: 0 };
  const x = tas * Math.sin(heading * RAD) - speed * Math.sin(dir * RAD);
  const y = tas * Math.cos(heading * RAD) - speed * Math.cos(dir * RAD);
  const groundSpeed = Math.hypot(x, y);
  if (groundSpeed < 0.5) return { track: null, groundSpeed: 0, drift: null };
  const track = norm(Math.atan2(x, y) / RAD);
  return { track, groundSpeed, drift: norm(track - heading + 180) - 180 };
}

// The true airspeed and heading that give a ground speed along a course.
export function requiredAirspeed({ course, groundSpeed, dir, speed }) {
  if (!finite(course, groundSpeed) || !usableWind(dir, speed)) return null;
  if (groundSpeed <= 0) return { error: 'The wanted ground speed must be more than zero.' };
  const { head, cross } = components(course, dir, speed);
  const along = groundSpeed + head;
  if (along <= 1e-9) return { error: 'The tailwind alone is as fast as the ground speed wanted, or faster.' };
  const correction = Math.atan2(cross, along) / RAD;
  return { tas: Math.hypot(along, cross), heading: norm(course + correction), correction, head, cross };
}
