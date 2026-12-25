// The visited-airports map: projection, outlines, and which state each airport is in. No DOM or storage.

// Albers equal-area conic on a sphere of radius 1, degrees in, y downward as on a page.
export function albers({ parallels, lon: middle, lat: origin }) {
  const rad = degrees => degrees * Math.PI / 180;
  const [first, second] = parallels.map(rad);
  const n = (Math.sin(first) + Math.sin(second)) / 2;
  const c = Math.cos(first) ** 2 + 2 * n * Math.sin(first);
  const radius = lat => Math.sqrt(c - 2 * n * Math.sin(rad(lat))) / n;
  const base = radius(origin);
  return (lat, lon) => {
    // Kept within half a turn of the middle, for the far side of the antimeridian.
    const turn = ((lon - middle) % 360 + 540) % 360 - 180;
    const theta = n * rad(turn);
    return [radius(lat) * Math.sin(theta), radius(lat) * Math.cos(theta) - base];
  };
}

// The outlines of app/data/us-states.json, as rings of [longitude, latitude].
export function decodeStates(data) {
  if (!Array.isArray(data?.states)) return [];
  return data.states.map(({ code, name, rings }) => ({
    code,
    name,
    rings: rings.map(deltas => {
      let x = 0;
      let y = 0;
      const points = [];
      for (let i = 0; i + 1 < deltas.length; i += 2) {
        x += deltas[i];
        y += deltas[i + 1];
        points.push([x / data.scale, y / data.scale]);
      }
      return points;
    }),
  }));
}

export function inRings(rings, x, y) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[j];
      if ((ay > y) !== (by > y) && x < ax + (y - ay) / (by - ay) * (bx - ax)) inside = !inside;
    }
  }
  return inside;
}

// The outlines of the Aleutians run past -180.
const west = lon => (lon > 150 ? lon - 360 : lon);

export const contains = (state, lat, lon) => inRings(state.rings, west(lon), lat);

// Degrees of latitude from a point to the nearest border of a state.
function offBorder(state, lat, lon) {
  const k = Math.cos(lat * Math.PI / 180);
  const x = west(lon);
  let best = Infinity;
  for (const ring of state.rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = (ring[i][0] - x) * k;
      const ay = ring[i][1] - lat;
      const dx = (ring[j][0] - x) * k - ax;
      const dy = ring[j][1] - lat - ay;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

// How far outside a simplified outline a shore or river airport may fall: for the state its record
// names, and for a record that names none (small, so that Canada across a river is not claimed).
const NAMED_MARGIN = 0.15;
const BLANK_MARGIN = 0.02;
// Small islands are left out of the outlines. A named state is believed this far out to sea if no
// other state holds the position; Alaska's islands lie farthest.
const ISLAND_MARGIN = { AK: 4 };
const OTHER_ISLANDS = 0.7;

const hasPosition = ({ lat, lon }) => Number.isFinite(lat) && Number.isFinite(lon);

// The postal code of the state an airport is in, or null. The record's state is believed if the
// position agrees with it, or if there is no position.
export function placeAirport(states, airport) {
  const written = String(airport.state ?? '').trim().toUpperCase();
  const named = states.find(s => s.code === written);
  if (!hasPosition(airport)) return { state: named?.code ?? null };
  const { lat, lon } = airport;
  if (named && (contains(named, lat, lon) || offBorder(named, lat, lon) <= NAMED_MARGIN)) {
    return { state: named.code };
  }
  let found = states.find(s => contains(s, lat, lon));
  // Some other state or province was written: do not guess from nearness.
  if (!found && !written) found = states.find(s => offBorder(s, lat, lon) <= BLANK_MARGIN);
  if (!found && named && offBorder(named, lat, lon) <= (ISLAND_MARGIN[named.code] ?? OTHER_ISLANDS)) found = named;
  return { state: found?.code ?? null };
}

const PROJECTIONS = {
  main: albers({ parallels: [29.5, 45.5], lon: -96, lat: 23 }),
  AK: albers({ parallels: [55, 65], lon: -154, lat: 50 }),
  HI: albers({ parallels: [8, 18], lon: -157, lat: 13 }),
};

const WIDTH = 320;
// Room for the outlines, and then the two insets under them.
const MAIN = { x: 4, y: 4, width: 312, height: 200 };
const INSETS = { AK: { width: 130, height: 84 }, HI: { width: 84, height: 56 } };
const GAP = 8;

const regionOf = state => (state === 'AK' || state === 'HI' ? state : 'main');

// Fits the projected rings into a box, keeping their shape. The box's height shrinks to them.
function fit(project, rings, box) {
  const points = rings.flat().map(([lon, lat]) => project(lat, lon));
  const xs = points.map(p => p[0]);
  const ys = points.map(p => p[1]);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const scale = Math.min(box.width / (Math.max(...xs) - left), box.height / (Math.max(...ys) - top));
  const x0 = box.x + (box.width - (Math.max(...xs) - left) * scale) / 2;
  return {
    bottom: box.y + (Math.max(...ys) - top) * scale,
    place: (lat, lon) => {
      const [x, y] = project(lat, lon);
      return [x0 + (x - left) * scale, box.y + (y - top) * scale];
    },
  };
}

// Where everything is drawn. `project(state, lat, lon)` gives the point of an airport in that state;
// `shapes` are the outlines in the same units; `insets` are the frames of Alaska and Hawaii.
export function layout(states) {
  const of = region => states.filter(s => regionOf(s.code) === region).flatMap(s => s.rings);
  const places = {};
  const insets = [];
  let height = 0;
  if (of('main').length) {
    places.main = fit(PROJECTIONS.main, of('main'), MAIN);
    height = places.main.bottom + 4;
  }
  let x = 2;
  const top = height + GAP;
  for (const [region, size] of Object.entries(INSETS)) {
    if (!of(region).length) continue;
    places[region] = fit(PROJECTIONS[region], of(region), { x: x + 4, y: top + 4, ...size });
    insets.push({ code: region, x, y: top, width: size.width + 8, height: size.height + 8 });
    x += size.width + 8 + GAP;
    height = Math.max(height, top + size.height + 10);
  }
  const at = (state, lat, lon) => places[regionOf(state)]?.place(lat, lon) ?? null;
  // Null for a point off the drawing, such as the north-western Hawaiian islands.
  const project = (state, lat, lon) => {
    const point = at(state, lat, lon);
    const frame = insets.find(i => i.code === state) ?? { x: 0, y: 0, width: WIDTH, height };
    return point && point[0] >= frame.x && point[0] <= frame.x + frame.width
      && point[1] >= frame.y && point[1] <= frame.y + frame.height ? point : null;
  };
  const shapes = states.filter(s => places[regionOf(s.code)]).map(s => ({
    code: s.code,
    name: s.name,
    rings: s.rings.map(ring => ring.map(([lon, lat]) => at(s.code, lat, lon))),
  }));
  return { width: WIDTH, height: Math.ceil(height) || 1, project, shapes, insets };
}

export const pathOf = rings => rings.map(ring => (
  `M${ring.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`)).join('');

// 1 visit, 2 to 5, 6 to 20, and more.
export const SIZE_LABELS = ['1', '2 to 5', '6 to 20', 'over 20'];
export const sizeOf = flights => (flights > 20 ? 3 : flights > 5 ? 2 : flights > 1 ? 1 : 0);

// Sorts the visited airports of history.js into those plotted, those outside the map and those whose
// position is not known, and names the states they are in.
export function mapData(states, drawn, visited) {
  const plotted = [];
  const outside = [];
  const unknown = [];
  const seen = new Set();
  for (const airport of visited) {
    const { state } = placeAirport(states, airport);
    if (state) seen.add(state);
    if (!hasPosition(airport)) unknown.push(airport);
    else {
      const point = state && drawn.project(state, airport.lat, airport.lon);
      if (point) plotted.push({ ...airport, state, x: point[0], y: point[1] });
      else outside.push(airport);
    }
  }
  plotted.sort((a, b) => a.x - b.x || a.y - b.y || a.code.localeCompare(b.code));
  return { plotted, outside, unknown, states: seen, stateCount: seen.size - (seen.has('DC') ? 1 : 0) };
}

export function nearest(markers, x, y, radius) {
  return markers.map(marker => ({ marker, away: Math.hypot(marker.x - x, marker.y - y) }))
    .filter(m => m.away <= radius)
    .sort((a, b) => a.away - b.away)
    .map(m => m.marker);
}

// Marker colour by visits: one hue, light to dark, and a dark outline that carries the light end.
export const RAMP = ['#da68a9', '#bc448e', '#962a72', '#681354', '#38062e'];
export const OUTLINE = '#22021b';

// Where a count falls between 1 (0) and the most in view (1), by logarithm: most counts are small.
export function rampPosition(count, most) {
  if (!(most > 1) || !(count > 1)) return 0;
  return Math.min(1, Math.log(count) / Math.log(most));
}

export function rampColor(position) {
  const at = Math.max(0, Math.min(1, position)) * (RAMP.length - 1);
  const low = Math.min(Math.floor(at), RAMP.length - 2);
  const part = i => {
    const [from, to] = [RAMP[low], RAMP[low + 1]].map(hex => parseInt(hex.slice(i, i + 2), 16));
    return Math.round(from + (to - from) * (at - low)).toString(16).padStart(2, '0');
  };
  return `#${part(1)}${part(3)}${part(5)}`;
}

// The counts written under the legend: 1, the powers of ten, and the most in view.
export function rampTicks(most) {
  if (!(most > 1)) return [1];
  const ticks = [1];
  // A power close to the end would run into it.
  for (let power = 10; rampPosition(power, most) < 0.79; power *= 10) ticks.push(power);
  if (ticks.length === 1 && most >= 4) ticks.push(Math.round(Math.sqrt(most)));
  return [...ticks, most];
}
