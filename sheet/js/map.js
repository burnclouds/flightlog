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

// Two decimals: a state view is zoomed into.
export const pathOf = rings => rings.map(ring => (
  `M${ring.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}Z`)).join('');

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
  plotted.sort(westToEast);
  return { plotted, outside, unknown, states: seen, stateCount: seen.size - (seen.has('DC') ? 1 : 0) };
}

const westToEast = (a, b) => a.x - b.x || a.y - b.y || a.code.localeCompare(b.code);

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

// The one-state view: the frame is as wide as the US map and as tall as the state needs, within
// limits, so that a narrow state does not make a very tall page.
const STATE_FRAME = { pad: 12, low: 200, high: 380 };
export const MAX_ZOOM = 8;

const extent = points => {
  const xs = points.map(p => p[0]);
  const ys = points.map(p => p[1]);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
};

// One state drawn large, on an equal-area conic of its own, with whatever of the other states
// falls inside the frame. `project(lat, lon)` gives a point, or null outside the frame.
export function stateLayout(states, code) {
  const own = states.find(s => s.code === code);
  if (!own) return null;
  const lonLat = extent(own.rings.flat());
  const sixth = (lonLat.bottom - lonLat.top) / 6;
  const conic = albers({
    parallels: [lonLat.top + sixth, lonLat.bottom - sixth],
    lon: (lonLat.left + lonLat.right) / 2,
    lat: lonLat.top,
  });
  const ring = points => points.map(([lon, lat]) => conic(lat, lon));
  const box = extent(own.rings.flatMap(ring));
  const { pad, low, high } = STATE_FRAME;
  const wide = box.right - box.left;
  const tall = box.bottom - box.top;
  const scale = Math.min((WIDTH - 2 * pad) / wide, (high - 2 * pad) / tall);
  const height = Math.round(Math.max(low, tall * scale + 2 * pad));
  const x0 = (WIDTH - wide * scale) / 2;
  const y0 = (height - tall * scale) / 2;
  const place = ([x, y]) => [x0 + (x - box.left) * scale, y0 + (y - box.top) * scale];
  const inFrame = ([x, y]) => x >= 0 && x <= WIDTH && y >= 0 && y <= height;
  const shapes = states.map(s => ({ code: s.code, name: s.name, rings: s.rings.map(r => ring(r).map(place)) }))
    .filter(s => s.code === code || s.rings.some(r => {
      const at = extent(r);
      return at.left < WIDTH && at.right > 0 && at.top < height && at.bottom > 0;
    }));
  const project = (lat, lon) => {
    const point = place(conic(lat, lon));
    return inFrame(point) ? point : null;
  };
  return { code, width: WIDTH, height, project, shapes, insets: [] };
}

// For a state view: every visited airport inside the frame is plotted, the neighbours' too, but
// only the state's own are listed and added up. A visit is counted at each airport.
export function stateData(states, drawn, visited, code) {
  const plotted = [];
  const airports = [];
  const outside = [];
  const unknown = [];
  for (const airport of visited) {
    const { state } = placeAirport(states, airport);
    const point = hasPosition(airport) ? drawn.project(airport.lat, airport.lon) : null;
    if (point) plotted.push({ ...airport, state, x: point[0], y: point[1] });
    if (state !== code) continue;
    airports.push({ ...airport, state });
    if (!hasPosition(airport)) unknown.push(airport);
    else if (!point) outside.push(airport);
  }
  plotted.sort(westToEast);
  const dates = airports.flatMap(a => [a.first, a.last]).filter(Boolean).sort();
  return {
    plotted, airports, outside, unknown,
    visits: airports.reduce((sum, a) => sum + a.flights, 0),
    first: dates[0] ?? '',
    last: dates.at(-1) ?? '',
  };
}

// The states to choose from, each with the number of airports visited in it. Ohio is first.
export function stateChoices(states, visited) {
  const counts = new Map();
  for (const airport of visited) {
    const { state } = placeAirport(states, airport);
    if (state) counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  const all = states.map(({ code, name }) => ({ code, name, count: counts.get(code) ?? 0 }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const rest = all.filter(s => s.code !== 'OH');
  return {
    ohio: all.find(s => s.code === 'OH') ?? null,
    visited: rest.filter(s => s.count > 0),
    others: rest.filter(s => !s.count),
  };
}

// The part of the drawing shown at a zoom: its viewBox, kept on the drawing.
export function zoomView(drawn, zoom, centre) {
  const z = Math.max(1, Math.min(MAX_ZOOM, zoom));
  const width = drawn.width / z;
  const height = drawn.height / z;
  const [cx, cy] = centre ?? [drawn.width / 2, drawn.height / 2];
  const x = Math.max(0, Math.min(drawn.width - width, cx - width / 2));
  const y = Math.max(0, Math.min(drawn.height - height, cy - height / 2));
  return { x, y, width, height, zoom: z, centre: [x + width / 2, y + height / 2] };
}

// The centre of the window, at this zoom and centred on an airport, that holds the most visits.
export function busiestCentre(markers, drawn, zoom) {
  let best = zoomView(drawn, zoom, null).centre;
  let most = 0;
  for (const marker of markers) {
    const view = zoomView(drawn, zoom, [marker.x, marker.y]);
    const sum = markers.reduce((total, other) => (total + (other.x >= view.x && other.x <= view.x + view.width
      && other.y >= view.y && other.y <= view.y + view.height ? other.flights : 0)), 0);
    if (sum > most) {
      most = sum;
      best = view.centre;
    }
  }
  return best;
}

// Room for a code, in screen pixels: a character, and the height above and below the baseline.
const CHARACTER = 8;
const RISE = 9;
const DROP = 2;
// A marker with no more visits than this may be written over, if there is no clear place.
export const FEW_VISITS = 3;

// Which codes to write beside which markers. `view` is the part of the drawing shown, `pxPerUnit`
// its size on the screen, `radius(marker)` a marker's size there. The most visited are placed
// first, the chosen one before them all. Each takes the place beside its marker that covers no
// other marker, or else the fewest visits, and goes without rather than cover a marker of more
// than FEW_VISITS, or be nearer to a marker left showing than to its own. Positions returned are
// in drawing units.
export function placeLabels(markers, view, pxPerUnit, radius, chosen = null) {
  const wide = view.width * pxPerUnit;
  const high = view.height * pxPerUnit;
  // All of them stand in the way, those only partly in view too.
  const discs = markers.map(marker => ({
    marker, x: (marker.x - view.x) * pxPerUnit, y: (marker.y - view.y) * pxPerUnit, r: radius(marker),
  }));
  const order = discs.filter(d => d.x >= 0 && d.x <= wide && d.y >= 0 && d.y <= high)
    .sort((a, b) => (b.marker.code === chosen) - (a.marker.code === chosen)
      || b.marker.flights - a.marker.flights || a.marker.code.localeCompare(b.marker.code));
  const taken = [];
  const labels = [];
  // Markers with a label, and those a label lies over: the two are kept apart.
  const named = new Set();
  const hidden = new Set();
  // From the edge of a marker to a box; below zero if the box covers some of it.
  const gap = (box, disc) => Math.hypot(disc.x - Math.max(box.left, Math.min(disc.x, box.right)),
    disc.y - Math.max(box.top, Math.min(disc.y, box.bottom))) - disc.r;
  // The visits a label there would cover, or null if it may not go there.
  const cost = (box, own) => {
    const toOwn = gap(box, own);
    let covered = 0;
    for (const disc of discs) {
      if (disc === own) continue;
      const away = gap(box, disc);
      if (away < 0) {
        if (disc.marker.flights > FEW_VISITS || named.has(disc)) return null;
        covered += disc.marker.flights;
      } else if (away < toOwn - 0.01) return null;
    }
    return covered;
  };
  for (const disc of order) {
    if (hidden.has(disc)) continue;
    const { x, y, r, marker } = disc;
    const width = marker.code.length * CHARACTER;
    const beside = r + 2;
    let found = null;
    let least = Infinity;
    // [anchor, left edge, baseline]: right, left, above, below and the corners, then each side
    // slid up or down and above and below slid along, to thread between close neighbors.
    for (const [anchor, left, base] of [
      ['start', x + beside, y + 4], ['end', x - beside - width, y + 4],
      ['middle', x - width / 2, y - r - DROP - 1], ['middle', x - width / 2, y + r + RISE + 1],
      ['start', x + r, y - r], ['start', x + r, y + r + 7], ['end', x - r - width, y - r], ['end', x - r - width, y + r + 7],
      ['start', x + beside, y], ['start', x + beside, y + 8], ['end', x - beside - width, y], ['end', x - beside - width, y + 8],
      ['start', x - r, y - r - DROP - 1], ['end', x + r - width, y - r - DROP - 1],
      ['start', x - r, y + r + RISE + 1], ['end', x + r - width, y + r + RISE + 1],
    ]) {
      const box = { left, right: left + width, top: base - RISE, bottom: base + DROP };
      if (box.left < 0 || box.right > wide || box.top < 0 || box.bottom > high
        || taken.some(t => box.left < t.right && t.left < box.right && box.top < t.bottom && t.top < box.bottom)) continue;
      const covered = cost(box, disc);
      if (covered !== null && covered < least) {
        least = covered;
        found = { anchor, base, box };
      }
    }
    if (!found) continue;
    taken.push(found.box);
    named.add(disc);
    for (const other of discs) if (other !== disc && gap(found.box, other) < 0) hidden.add(other);
    const { anchor, base, box } = found;
    const at = anchor === 'start' ? box.left : anchor === 'end' ? box.right : (box.left + box.right) / 2;
    labels.push({ code: marker.code, anchor, x: view.x + at / pxPerUnit, y: view.y + base / pxPerUnit });
  }
  return labels;
}
