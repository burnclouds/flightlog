// Magnetic variation from the World Magnetic Model: its spherical harmonic series, worked at a place on the
// WGS 84 ellipsoid on a date. Latitude north and longitude east are positive, and so is variation East.

import { COEFFICIENTS, EPOCH, END } from './wmm-data.js';

export { MODEL, EPOCH, END } from './wmm-data.js';

const RAD = Math.PI / 180;
const A = 6378.137;
const F = 1 / 298.257223563;
// The radius the coefficients are given for.
const REFERENCE = 6371.2;
const DEGREE = 12;

// The year, and how far through it the day is.
export function decimalYear(date) {
  const year = date.getFullYear();
  const day = Math.round((Date.UTC(year, date.getMonth(), date.getDate()) - Date.UTC(year, 0, 1)) / 86400000);
  return year + day / ((Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000);
}

// Legendre functions of sin(latitude), Schmidt semi-normalised, and their slopes with latitude.
function legendre(sine, cosine) {
  const p = [[1]];
  const d = [[0]];
  for (let n = 1; n <= DEGREE; n += 1) {
    p[n] = [];
    d[n] = [];
    for (let m = 0; m <= n; m += 1) {
      if (m === n) {
        const k = n === 1 ? 1 : Math.sqrt(1 - 1 / (2 * n));
        p[n][n] = k * cosine * p[n - 1][n - 1];
        d[n][n] = k * (cosine * d[n - 1][n - 1] - sine * p[n - 1][n - 1]);
      } else {
        const under = Math.sqrt(n * n - m * m);
        const one = (2 * n - 1) / under;
        const two = n - 2 >= m ? Math.sqrt((n - 1) * (n - 1) - m * m) / under : 0;
        p[n][m] = one * sine * p[n - 1][m] - (two && two * p[n - 2][m]);
        d[n][m] = one * (sine * d[n - 1][m] + cosine * p[n - 1][m]) - (two && two * d[n - 2][m]);
      }
    }
  }
  return { p, d };
}

// The field in nT, north (x), east (y) and down (z), and the declination in degrees. Not for the poles
// themselves, where there is no east.
export function magneticField({ year, lat, lon, km = 0 }) {
  const e2 = F * (2 - F);
  const sine = Math.sin(lat * RAD);
  const normal = A / Math.sqrt(1 - e2 * sine * sine);
  // Where the place is from the Earth's centre.
  const out = (normal + km) * Math.cos(lat * RAD);
  const up = (normal * (1 - e2) + km) * sine;
  const radius = Math.hypot(out, up);
  const centric = Math.atan2(up, out);
  const cosine = Math.cos(centric);
  const { p, d } = legendre(Math.sin(centric), cosine);
  let north = 0;
  let east = 0;
  let down = 0;
  for (const [n, m, g0, h0, dg, dh] of COEFFICIENTS) {
    const g = g0 + dg * (year - EPOCH);
    const h = h0 + dh * (year - EPOCH);
    const scale = (REFERENCE / radius) ** (n + 2);
    const c = Math.cos(m * lon * RAD);
    const s = Math.sin(m * lon * RAD);
    north -= scale * (g * c + h * s) * d[n][m];
    east += scale * m * (g * s - h * c) * p[n][m] / cosine;
    down -= scale * (n + 1) * (g * c + h * s) * p[n][m];
  }
  // From north and down as seen from the centre to those on the ellipsoid.
  const turn = centric - lat * RAD;
  const x = north * Math.cos(turn) - down * Math.sin(turn);
  const z = north * Math.sin(turn) + down * Math.cos(turn);
  return { x, y: east, z, declination: Math.atan2(east, x) / RAD };
}

// The variation at sea level, or null for a date the model does not cover or a place that cannot be.
export function variationAt({ year, lat, lon }) {
  if (!(year >= EPOCH && year < END) || !(Math.abs(lat) < 90) || !(Math.abs(lon) <= 180)) return null;
  return magneticField({ year, lat, lon }).declination;
}
