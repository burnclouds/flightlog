// The map section of the History page. The sorting of airports and the drawing's geometry are in
// map.js; this turns them into SVG, a table and lists.

import { el } from './dom.js';
import { svg, swatch } from './charts.js';
import { opener } from './open.js';
import {
  decodeStates, layout, mapData, nearest, pathOf, sizeOf, SIZE_LABELS, rampPosition, rampColor, rampTicks, RAMP, OUTLINE,
  stateLayout, stateData, stateChoices, zoomView, busiestCentre, placeLabels, MAX_ZOOM,
} from '../map.js';
import { dateText } from '../view.js';

// Screen pixels around a tap that count as hitting a marker.
const REACH = 14;
// Marker radii and label text in screen pixels; the radii are those of app.css.
const RADII = [4, 5, 6.5, 8];
const PHONE_RADII = [3, 4, 5, 6];
const LABEL_SIZE = 11;
// How much further the ring of the chosen marker reaches.
const RING = 2;
// The zoom the "Busiest area" button goes to, if not already closer.
const BUSIEST_ZOOM = 4;
// The printed height of a state view, 140 mm as app.css has it, in CSS pixels.
const PRINT_HEIGHT = 140 * 96 / 25.4;
// And its widest: .map-card's 46rem.
const PRINT_WIDTH = 46 * 16;

// The outlines, once fetched. A failure is not remembered.
let states = null;
// The airport whose details are shown, kept while the pilot visits other pages.
let selected = null;
// The state shown large, or '' for the United States, and how far into it. Kept likewise.
let shown = '';
let zoom = 1;
let centre = null;

// Relabels the state view on the page for paper, whose size the screen's does not tell.
let forPrint = null;
let listening = false;
function onPrint(labels) {
  forPrint = labels;
  if (listening) return;
  listening = true;
  window.addEventListener('beforeprint', () => forPrint?.(true));
  window.addEventListener('afterprint', () => forPrint?.(false));
}

export function resetMap() {
  selected = null;
  shown = '';
  zoom = 1;
  centre = null;
}

async function loadStates() {
  if (!states) {
    const response = await fetch('data/us-states.json');
    if (!response.ok) throw new Error('not found');
    const found = decodeStates(await response.json());
    if (!found.length) throw new Error('empty');
    states = found;
  }
  return states;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = date => (date ? dateText(date) : 'not known');
const title = a => (a.name ? `${a.code}, ${a.name}` : a.code);

// The outline and the colour of one marker, at its place.
function disc(airport, most) {
  const at = `M${airport.x.toFixed(2)} ${airport.y.toFixed(2)}h0.001`;
  const size = sizeOf(airport.flights);
  return [
    svg('path', { class: `ring pin-${size}`, d: at, stroke: OUTLINE }),
    svg('path', { class: `pin pin-${size}`, d: at, stroke: rampColor(rampPosition(airport.flights, most)) }),
  ];
}

const marker = (airport, most) => svg('g', {
  class: 'marker', 'data-code': airport.code, 'data-state': airport.state, role: 'button', tabindex: -1,
  'aria-label': `${title(airport)}, ${plural(airport.flights, 'visit')}`,
}, disc(airport, most));

// The chosen marker again, ringed and above all the others.
function chosen(airport, most) {
  const [ring, pin] = disc(airport, most);
  const size = sizeOf(airport.flights);
  return svg('g', { class: 'chosen', 'data-chosen': airport.code, 'aria-hidden': 'true' },
    svg('path', { class: `halo pin-${size}`, d: pin.getAttribute('d') }), ring, pin);
}

// The colour scale as a bar with counts under it. rampColor runs straight between the colours of
// RAMP, as a gradient does, so the bar matches the markers.
function ramp(most) {
  const WIDTH = 200;
  return svg('svg', {
    viewBox: `-8 0 ${WIDTH + 16} 26`, class: 'ramp', role: 'img',
    'aria-label': `Color runs from light, 1 visit, to dark, ${most} visits, on a logarithmic scale.`,
  },
  svg('defs', {}, svg('linearGradient', { id: 'visit-ramp' }, RAMP.map((color, i) => (
    svg('stop', { offset: i / (RAMP.length - 1), 'stop-color': color }))))),
  svg('rect', { x: 0, y: 0, width: WIDTH, height: 10, class: 'ramp-bar', fill: 'url(#visit-ramp)' }),
  rampTicks(most).map(count => {
    const x = rampPosition(count, most) * WIDTH;
    return svg('text', { x, y: 22, 'text-anchor': x === 0 ? 'start' : x === WIDTH ? 'end' : 'middle' },
      count.toLocaleString('en-US'));
  }));
}

const legend = most => el('div', { class: 'map-legend' },
  el('ul', { class: 'legend' },
    el('li', {}, swatch('state visited'), 'State visited'),
    el('li', { class: 'note' }, 'Size:'),
    SIZE_LABELS.map((label, size) => el('li', {},
      svg('svg', { viewBox: '0 0 18 18', class: 'key', 'aria-hidden': 'true' },
        svg('path', { class: `pin pin-${size}`, d: 'M9 9h0.001', stroke: '#6b7a89' })), label))),
  most > 1 && el('div', { class: 'ramp-row' }, el('span', { class: 'note' }, 'Visits, by color:'), ramp(most)));

// The buttons that move about a state view. `change(zoom, centre)` redraws it.
function zoomControls(drawn, data, change) {
  const current = () => zoomView(drawn, zoom, centre);
  const closer = () => {
    if (zoom > 1) return current().centre;
    const marker = data.plotted.find(a => a.code === selected);
    return marker ? [marker.x, marker.y] : busiestCentre(data.plotted, drawn, 2);
  };
  const pan = (dx, dy) => {
    const view = current();
    change(zoom, [view.centre[0] + dx * view.width / 2, view.centre[1] + dy * view.height / 2]);
  };
  const controls = [
    ['out', '−', 'Zoom out', () => zoom <= 1, () => change(zoom / 2, current().centre)],
    ['in', '+', 'Zoom in', () => zoom >= MAX_ZOOM, () => change(zoom * 2, closer())],
    ['west', '←', 'Move west', () => zoom <= 1, () => pan(-1, 0)],
    ['north', '↑', 'Move north', () => zoom <= 1, () => pan(0, -1)],
    ['south', '↓', 'Move south', () => zoom <= 1, () => pan(0, 1)],
    ['east', '→', 'Move east', () => zoom <= 1, () => pan(1, 0)],
    ['busiest', 'Busiest area', null, () => !data.plotted.length,
      () => change(Math.max(zoom, BUSIEST_ZOOM), busiestCentre(data.plotted, drawn, Math.max(zoom, BUSIEST_ZOOM)))],
    ['whole', 'Whole state', null, () => zoom <= 1, () => change(1, null)],
  ];
  // Marked as unavailable rather than disabled, so that a button keeps the focus when it runs out.
  const buttons = controls.map(([key, text, name, off, run]) => ({
    off,
    node: el('button', {
      type: 'button', class: 'button', 'data-zoom': key, 'aria-label': name, onclick: () => !off() && run(),
    }, text),
  }));
  return {
    node: el('div', { class: 'map-zoom screen-only', role: 'group', 'aria-label': 'Zoom and move the map' },
      buttons.map(b => b.node)),
    update: () => buttons.forEach(b => b.node.setAttribute('aria-disabled', b.off() ? 'true' : 'false')),
  };
}

// Writes the airport codes beside their markers, for the size the drawing has on the screen.
function labeller(picture, layer, drawn, data) {
  let width = 0;
  const write = (printing = false) => {
    // Not yet on the page: the observer calls again once it is.
    width = picture.getBoundingClientRect().width;
    if (!width) return;
    const view = zoomView(drawn, zoom, centre);
    const pxPerUnit = printing
      ? Math.min(PRINT_HEIGHT / view.height, PRINT_WIDTH / view.width) : width / view.width;
    const radii = !printing && window.matchMedia('(max-width: 39.99rem)').matches ? PHONE_RADII : RADII;
    layer.replaceChildren(...placeLabels(data.plotted, view, pxPerUnit, a => radii[sizeOf(a.flights)] + (a.code === selected ? RING : 0), selected)
      .map(label => svg('text', {
        x: label.x.toFixed(2), y: label.y.toFixed(2), 'text-anchor': label.anchor,
        'font-size': (LABEL_SIZE / pxPerUnit).toFixed(3), 'stroke-width': (3 / pxPerUnit).toFixed(3),
      }, label.code)));
  };
  new ResizeObserver(() => {
    if (picture.getBoundingClientRect().width !== width) write();
  }).observe(picture);
  onPrint(printing => picture.isConnected && write(printing));
  return () => write();
}

// The drawing and the details of the marker chosen on it. In a state view, `drawn.code` is the
// state's; `open(code)` shows a state large.
function chart(drawn, data, most, { visited, name, names, open, flights }) {
  const single = drawn.code;
  const detail = el('div', { class: 'map-detail', 'aria-live': 'polite' });
  const shapeClass = code => [
    'state', visited.has(code) && 'visited', single && (code === single ? 'focus' : 'context'),
  ].filter(Boolean).join(' ');
  const picture = svg('svg', {
    viewBox: `0 0 ${drawn.width} ${drawn.height}`, class: single ? 'map one-state' : 'map', role: 'group',
    'aria-label': `Map of ${name} with ${plural(data.plotted.length, 'airport')} marked. `
      + 'Use the arrow keys to move between markers. All airports are in the table below.',
  },
  // The state shown last, so that its border lies over its neighbours'.
  [...drawn.shapes].sort((a, b) => (a.code === single) - (b.code === single)).map(s => svg('path', {
    class: shapeClass(s.code), 'data-state': s.code, d: pathOf(s.rings),
  }, svg('title', {}, visited.has(s.code) ? `${s.name}, visited` : s.name))),
  drawn.insets.map(frame => [
    svg('rect', { class: 'inset', x: frame.x, y: frame.y, width: frame.width, height: frame.height, rx: 3 }),
    svg('text', { class: 'inset-name', x: frame.x + 4, y: frame.y + frame.height - 4 }, frame.code),
  ]),
  // The busiest last, so that they lie on top.
  [...data.plotted].sort((a, b) => a.flights - b.flights).map(a => marker(a, most)));

  const nodes = new Map([...picture.querySelectorAll('.marker')].map(n => [n.getAttribute('data-code'), n]));
  let group = [];
  let overlay = null;
  const layer = single ? svg('g', { class: 'codes', 'aria-hidden': 'true' }) : null;
  if (layer) picture.append(layer);
  const write = layer ? labeller(picture, layer, drawn, data) : () => {};

  let controls = null;
  function move(to, at) {
    const view = zoomView(drawn, to, at);
    zoom = view.zoom;
    centre = zoom > 1 ? view.centre : null;
    picture.setAttribute('viewBox', [view.x, view.y, view.width, view.height].map(n => n.toFixed(2)).join(' '));
    controls.update();
    write();
  }
  // Brings a marker chosen out of sight back into it.
  function reveal(airport) {
    if (!single || !airport) return;
    const view = zoomView(drawn, zoom, centre);
    if (airport.x < view.x || airport.x > view.x + view.width || airport.y < view.y
      || airport.y > view.y + view.height) move(zoom, [airport.x, airport.y]);
  }

  function ringed(airport) {
    overlay?.remove();
    overlay = airport ? chosen(airport, most) : null;
    if (overlay) picture.append(overlay);
  }

  function show(airport) {
    selected = airport?.code ?? null;
    for (const [code, node] of nodes) {
      node.classList.toggle('selected', code === selected);
      node.setAttribute('aria-pressed', code === selected ? 'true' : 'false');
      // One tab stop for the whole map.
      node.setAttribute('tabindex', code === (nodes.has(selected) ? selected : data.plotted[0]?.code) ? '0' : '-1');
    }
    ringed(airport);
    write();
    if (!airport) {
      detail.replaceChildren(el('p', { class: 'note' }, data.plotted.length
        ? 'Tap a marker, or tab to the map and use the arrow keys.' : 'No airport to mark yet.'));
      return;
    }
    const others = group.filter(a => a.code !== airport.code);
    detail.replaceChildren(...[
      el('h4', {}, title(airport)),
      el('dl', { class: 'map-facts' }, [
        ['Visits', String(airport.flights)], ['First visit', day(airport.first)], ['Last visit', day(airport.last)],
      ].map(([term, value]) => el('div', {}, el('dt', {}, term), el('dd', {}, value)))),
      others.length > 0 && el('div', { class: 'map-near' },
        el('p', { class: 'note' }, 'Nearby on the map:'),
        others.map(other => el('button', {
          type: 'button', class: 'button', 'data-near': other.code,
          onclick: () => {
            reveal(other);
            show(other);
            nodes.get(other.code).focus();
          },
        }, other.code))),
      opener('Show flights', { kind: 'airport', code: airport.code }, () => flights(airport.code),
        { class: 'button screen-only' }),
      !single && airport.state && el('button', {
        type: 'button', class: 'button screen-only', 'data-open': airport.state, onclick: () => open(airport.state),
      }, `Show ${names.get(airport.state)} only`),
    ].filter(Boolean));
  }

  picture.addEventListener('click', event => {
    // From the screen to the drawing, whatever part of it is in view.
    const matrix = picture.getScreenCTM();
    const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    // Assistive technology may click a marker without saying where.
    let found = event.detail === 0 ? [] : nearest(data.plotted, at.x, at.y, REACH / matrix.a);
    // The marker on top where the pointer is comes before a nearer one hidden under it.
    const code = event.target.closest('.marker')?.getAttribute('data-code');
    const hit = data.plotted.find(a => a.code === code);
    if (hit) found = [hit, ...found.filter(a => a !== hit)];
    if (!found.length) {
      // On the US map, a tap on a visited state clear of every marker opens it.
      const state = event.target.getAttribute('data-state');
      if (!single && visited.has(state)) open(state);
      return;
    }
    group = found;
    show(found[0]);
  });
  // A marker reached by Tab may lie under others, so it is ringed on top too. Heard on each marker:
  // a focus listener on the drawing would make the drawing a tab stop of its own.
  for (const [code, node] of nodes) {
    node.addEventListener('focus', () => {
      const airport = data.plotted.find(a => a.code === code);
      // Not for a press of the pointer: moving the map under it would turn the click elsewhere.
      if (node.matches(':focus-visible')) reveal(airport);
      ringed(airport);
    });
    node.addEventListener('blur', () => ringed(data.plotted.find(a => a.code === selected)));
  }
  picture.addEventListener('keydown', event => {
    const at = data.plotted.findIndex(a => a.code === event.target.getAttribute?.('data-code'));
    if (at < 0) return;
    const last = data.plotted.length - 1;
    // West to east.
    const to = {
      ArrowRight: Math.min(at + 1, last), ArrowDown: Math.min(at + 1, last), ArrowLeft: Math.max(at - 1, 0),
      ArrowUp: Math.max(at - 1, 0), Home: 0, End: last, Enter: at, ' ': at,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    group = [];
    reveal(data.plotted[to]);
    show(data.plotted[to]);
    nodes.get(data.plotted[to].code).focus();
  });

  if (single) {
    controls = zoomControls(drawn, data, move);
    move(zoom, centre);
  }
  show(data.plotted.find(a => a.code === selected));
  return [controls?.node, picture, detail];
}

// The airport's code as a button to its flights.
const flightsOf = (a, open) => opener(a.code, { kind: 'airport', code: a.code }, () => open(a.code),
  { class: 'row-link visited-code' });

const listed = (heading, key, airports, open) => airports.length > 0 && el('details', { class: 'map-list', 'data-list': key },
  el('summary', {}, `${heading} (${airports.length})`),
  el('ul', {}, airports.map(a => el('li', {},
    flightsOf(a, open), a.name && ` ${a.name}`,
    ` — ${plural(a.flights, 'visit')}, first ${day(a.first)}, last ${day(a.last)}`))));

function table(visited, open, data, caption = 'Airports visited') {
  const where = new Map([
    ...(data?.plotted ?? []).map(a => [a.code, 'Marked']),
    ...(data?.outside ?? []).map(a => [a.code, 'Outside the map']),
    ...(data?.unknown ?? []).map(a => [a.code, 'Position not known']),
  ]);
  const inState = new Map((data?.plotted ?? []).map(a => [a.code, a.state]));
  return visited.length > 0 && el('details', { class: 'data' },
    el('summary', {}, 'Show as table'),
    el('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': caption },
      el('table', {},
        el('caption', {}, caption),
        el('thead', {}, el('tr', {}, ['Code', 'Name', 'State', 'Visits', 'First visit', 'Last visit', 'On the map']
          .map(h => el('th', { scope: 'col' }, h)))),
        el('tbody', {}, visited.map(a => el('tr', {
          class: 'opens',
          onclick: event => {
            if (!event.target.closest('button')) open(a.code);
          },
        },
          el('th', { scope: 'row' }, flightsOf(a, open)),
          [a.name, inState.get(a.code) ?? a.state, String(a.flights), day(a.first), day(a.last), where.get(a.code) ?? '']
            .map(cell => el('td', {}, cell))))))));
}

// The choice between the whole country and one state.
function picker(choices, choose) {
  const option = ({ code, name, count }) => el('option', { value: code },
    count ? `${name} (${plural(count, 'airport')})` : name);
  const select = el('select', { name: 'map-view', onchange: () => choose(select.value) },
    el('option', { value: '' }, 'United States'),
    choices.ohio && option(choices.ohio),
    choices.visited.length > 0 && el('optgroup', { label: 'Visited' }, choices.visited.map(option)),
    el('optgroup', { label: 'Not visited' }, choices.others.map(option)));
  select.value = shown;
  return el('label', { class: 'field map-view screen-only' }, el('span', {}, 'Map of'), select);
}

// `redraw(focus)` draws the card again and puts the focus on what `focus` selects.
function content(outlines, visited, failed, redraw, flights) {
  if (!outlines) {
    return [
      el('p', { class: failed ? 'warning' : 'note' },
        failed ? 'The state outlines could not be loaded, so there is no map. The airports are in the table below.'
          : 'Loading the map…'),
      el('p', { class: 'map-count' }, `${plural(visited.length, 'airport')} visited.`),
      table(visited, flights),
    ].filter(Boolean);
  }
  const country = layout(outlines);
  const national = mapData(outlines, country, visited);
  // The scale runs to the most visited of the airports on the US map, in every view, so that a
  // colour means the same number of visits in each.
  const most = Math.max(0, ...national.plotted.map(a => a.flights));
  const names = new Map(outlines.map(s => [s.code, s.name]));
  const open = code => {
    shown = code;
    zoom = 1;
    centre = null;
    redraw('[name=map-view]');
  };
  const select = picker(stateChoices(outlines, visited), open);
  const drawn = shown ? stateLayout(outlines, shown) : null;
  const shared = { visited: national.states, names, open, flights };

  if (!drawn) {
    return [
      select,
      el('p', { class: 'map-count' },
        `${plural(national.stateCount, 'state')} and ${plural(visited.length, 'airport')} visited.`
        + (national.states.has('DC') ? ' The District of Columbia too.' : '')),
      legend(most),
      chart(country, national, most, { ...shared, name: 'the United States' }),
      listed('Outside the map', 'outside', national.outside, flights),
      listed('Position not known', 'unknown', national.unknown, flights),
      table(visited, flights, national),
    ].flat().filter(Boolean);
  }

  const data = stateData(outlines, drawn, visited, shown);
  const name = names.get(shown);
  const count = data.airports.length
    ? `${name}: ${plural(data.airports.length, 'airport')} visited, ${plural(data.visits, 'visit')}. `
      + `First visit ${day(data.first)}, last ${day(data.last)}.`
    : `${name}: no airports visited.`;
  return [
    select,
    el('p', { class: 'map-count' }, count),
    legend(most),
    data.plotted.some(a => a.state !== shown) && el('p', { class: 'note' },
      `Airports nearby, outside ${name}, are marked too but not counted.`),
    chart(drawn, data, most, { ...shared, name }),
    listed('Outside the map', 'outside', data.outside, flights),
    listed('Position not known', 'unknown', data.unknown, flights),
    table(data.airports, flights, data, `Airports visited in ${name}`),
  ].flat().filter(Boolean);
}

// `open(code)` shows the flights of an airport.
export function mapCard(visited, open) {
  const body = el('div', {});
  const heading = el('h3', {}, 'Map');
  const fill = (failed = false) => {
    body.replaceChildren(...content(states, visited, failed, focus => {
      fill();
      body.querySelector(focus)?.focus();
    }, open));
    const name = states?.find(s => s.code === shown)?.name;
    heading.textContent = name ? `Map: ${name}` : 'Map';
  };
  fill();
  if (!states) {
    // A later filter may have replaced this card by the time the answer comes.
    loadStates().then(() => body.isConnected && fill(), () => body.isConnected && fill(true));
  }
  return el('section', { class: 'map-card', 'data-chart': 'map' }, heading, body);
}
