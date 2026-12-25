// The map section of the History page. The sorting of airports and the drawing's geometry are in
// map.js; this turns them into SVG, a table and lists.

import { el } from './dom.js';
import { svg, swatch } from './charts.js';
import {
  decodeStates, layout, mapData, nearest, pathOf, sizeOf, SIZE_LABELS, rampPosition, rampColor, rampTicks, RAMP, OUTLINE,
} from '../map.js';
import { dateText } from '../view.js';

// Screen pixels around a tap that count as hitting a marker.
const REACH = 14;

// The outlines, once fetched. A failure is not remembered.
let states = null;
// The airport whose details are shown, kept while the pilot visits other pages.
let selected = null;

export function resetMap() {
  selected = null;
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
    'aria-label': `Colour runs from light, 1 visit, to dark, ${most} visits, on a logarithmic scale.`,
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
  most > 1 && el('div', { class: 'ramp-row' }, el('span', { class: 'note' }, 'Visits, by colour:'), ramp(most)));

// The drawing and the details of the marker chosen on it.
function chart(drawn, data, most) {
  const detail = el('div', { class: 'map-detail', 'aria-live': 'polite' });
  const picture = svg('svg', {
    viewBox: `0 0 ${drawn.width} ${drawn.height}`, class: 'map', role: 'group',
    'aria-label': `Map of the United States with ${plural(data.plotted.length, 'airport')} marked. `
      + 'Use the arrow keys to move between markers. All airports are in the table below.',
  },
  drawn.shapes.map(s => svg('path', {
    class: data.states.has(s.code) ? 'state visited' : 'state', 'data-state': s.code, d: pathOf(s.rings),
  }, svg('title', {}, data.states.has(s.code) ? `${s.name}, visited` : s.name))),
  drawn.insets.map(frame => [
    svg('rect', { class: 'inset', x: frame.x, y: frame.y, width: frame.width, height: frame.height, rx: 3 }),
    svg('text', { class: 'inset-name', x: frame.x + 4, y: frame.y + frame.height - 4 }, frame.code),
  ]),
  // The busiest last, so that they lie on top.
  [...data.plotted].sort((a, b) => a.flights - b.flights).map(a => marker(a, most)));

  const nodes = new Map([...picture.querySelectorAll('.marker')].map(n => [n.getAttribute('data-code'), n]));
  let group = [];
  let overlay = null;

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
      node.setAttribute('tabindex', code === (selected ?? data.plotted[0]?.code) ? '0' : '-1');
    }
    ringed(airport);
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
      ].map(([name, value]) => el('div', {}, el('dt', {}, name), el('dd', {}, value)))),
      others.length > 0 && el('div', { class: 'map-near' },
        el('p', { class: 'note' }, 'Nearby on the map:'),
        others.map(other => el('button', {
          type: 'button', class: 'button', 'data-near': other.code,
          onclick: () => {
            show(other);
            nodes.get(other.code).focus();
          },
        }, other.code))),
    ].filter(Boolean));
  }

  picture.addEventListener('click', event => {
    const box = picture.getBoundingClientRect();
    const scale = drawn.width / box.width;
    // Assistive technology may click a marker without saying where.
    let found = event.detail === 0 ? [] : nearest(data.plotted, (event.clientX - box.left) * scale,
      (event.clientY - box.top) * scale, REACH * scale);
    // The marker on top where the pointer is comes before a nearer one hidden under it.
    const code = event.target.closest('.marker')?.getAttribute('data-code');
    const hit = data.plotted.find(a => a.code === code);
    if (hit) found = [hit, ...found.filter(a => a !== hit)];
    if (!found.length) return;
    group = found;
    show(found[0]);
  });
  // A marker reached by Tab may lie under others, so it is ringed on top too. Heard on each marker:
  // a focus listener on the drawing would make the drawing a tab stop of its own.
  for (const [code, node] of nodes) {
    node.addEventListener('focus', () => ringed(data.plotted.find(a => a.code === code)));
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
    show(data.plotted[to]);
    nodes.get(data.plotted[to].code).focus();
  });

  show(data.plotted.find(a => a.code === selected));
  return [picture, detail];
}

const listed = (heading, key, airports) => airports.length > 0 && el('details', { class: 'map-list', 'data-list': key },
  el('summary', {}, `${heading} (${airports.length})`),
  el('ul', {}, airports.map(a => el('li', {},
    el('span', { class: 'visited-code' }, a.code), a.name && ` ${a.name}`,
    ` — ${plural(a.flights, 'visit')}, first ${day(a.first)}, last ${day(a.last)}`))));

function table(visited, data) {
  const where = new Map([
    ...(data?.plotted ?? []).map(a => [a.code, 'Marked']),
    ...(data?.outside ?? []).map(a => [a.code, 'Outside the map']),
    ...(data?.unknown ?? []).map(a => [a.code, 'Position not known']),
  ]);
  const inState = new Map((data?.plotted ?? []).map(a => [a.code, a.state]));
  return visited.length > 0 && el('details', { class: 'data' },
    el('summary', {}, 'Show as table'),
    el('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Airports visited' },
      el('table', {},
        el('caption', {}, 'Airports visited'),
        el('thead', {}, el('tr', {}, ['Code', 'Name', 'State', 'Visits', 'First visit', 'Last visit', 'On the map']
          .map(h => el('th', { scope: 'col' }, h)))),
        el('tbody', {}, visited.map(a => el('tr', {},
          el('th', { scope: 'row' }, a.code),
          [a.name, inState.get(a.code) ?? a.state, String(a.flights), day(a.first), day(a.last), where.get(a.code) ?? '']
            .map(cell => el('td', {}, cell))))))));
}

function content(outlines, visited, failed) {
  if (!outlines) {
    return [
      el('p', { class: failed ? 'warning' : 'note' },
        failed ? 'The state outlines could not be loaded, so there is no map. The airports are in the table below.'
          : 'Loading the map…'),
      el('p', { class: 'map-count' }, `${plural(visited.length, 'airport')} visited.`),
      table(visited),
    ].filter(Boolean);
  }
  const drawn = layout(outlines);
  const data = mapData(outlines, drawn, visited);
  // The scale runs to the most visited of the airports on the map.
  const most = Math.max(0, ...data.plotted.map(a => a.flights));
  return [
    el('p', { class: 'map-count' },
      `${plural(data.stateCount, 'state')} and ${plural(visited.length, 'airport')} visited.`
      + (data.states.has('DC') ? ' The District of Columbia too.' : '')),
    legend(most),
    chart(drawn, data, most),
    listed('Outside the map', 'outside', data.outside),
    listed('Position not known', 'unknown', data.unknown),
    table(visited, data),
  ].flat().filter(Boolean);
}

export function mapCard(visited) {
  const body = el('div', {});
  const fill = (failed = false) => body.replaceChildren(...content(states, visited, failed));
  fill();
  if (!states) {
    // A later filter may have replaced this card by the time the answer comes.
    loadStates().then(() => body.isConnected && fill(), () => body.isConnected && fill(true));
  }
  return el('section', { class: 'map-card', 'data-chart': 'map' }, el('h3', {}, 'Map'), body);
}
