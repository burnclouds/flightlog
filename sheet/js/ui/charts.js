// SVG charts. They draw the numbers they are given and work nothing out about flying.
// Every chart is 320 units wide, so that its text stays readable on a phone, and takes its colours
// from classes in app.css: the content security policy allows no inline styles.

import { niceMax } from '../history.js';
import { roving } from './open.js';

const WIDTH = 320;
// Room left of a plot for the numbers of its scale.
const GUTTER = 44;

export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children.flat(Infinity).filter(c => c !== false && c !== null && c !== undefined));
  return node;
}

const text = (x, y, content, cls = 'tick', anchor = 'start') => (
  svg('text', { x, y, class: cls, 'text-anchor': anchor }, content));

// A mark with the words shown when the pointer rests on it. With `open`, {node, run}, it opens a pop-up.
function tipped(tip, open, ...marks) {
  const mark = svg('g', { class: open ? 'mark opens' : 'mark' }, svg('title', {}, tip), marks);
  if (open) {
    mark.setAttribute('role', 'button');
    mark.setAttribute('aria-label', `${tip}. Details`);
    mark.setAttribute('data-drill', JSON.stringify(open.node));
    mark.addEventListener('click', () => open.run(open.node, mark));
  }
  return mark;
}

function chart(label, height, ...children) {
  return svg('svg', { viewBox: `0 0 ${WIDTH} ${height}`, class: 'chart', role: 'img', 'aria-label': label }, children);
}

const marks = node => [...node.querySelectorAll('.opens')];

// Bars are rounded at the end that carries the value and square where they start.
function barRight(x, y, w, h, cls) {
  const r = Math.min(4, w, h / 2);
  return svg('path', { class: cls, d: `M${x} ${y}h${w - r}q${r} 0 ${r} ${r}v${h - 2 * r}q0 ${r} ${-r} ${r}h${r - w}z` });
}

function barUp(x, base, w, h, cls) {
  const r = Math.min(4, h, w / 2);
  return svg('path', { class: cls, d: `M${x} ${base}v${r - h}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z` });
}

export const swatch = cls => svg('svg', { viewBox: '0 0 10 10', class: 'swatch', 'aria-hidden': 'true' },
  svg('rect', { width: 10, height: 10, rx: 2, class: cls }));

// One row per year. `parts` are [value, class] laid end to end; `value` is written after them.
// `most` sets the scale, so that charts to be compared can share one. A row may have `open`, as tipped takes.
export function rowBars(label, rows, most = 0) {
  const ROW = 20;
  // Room after the longest bar for the longest value, about 8 units to a character.
  const room = WIDTH - GUTTER - 8 - 8 * Math.max(...rows.map(r => r.value.length));
  const sum = row => row.parts.reduce((total, [value]) => total + value, 0);
  const top = Math.max(most, ...rows.map(sum)) || 1;
  const node = chart(label, rows.length * ROW + 2, rows.map((row, i) => {
    const y = i * ROW + 4;
    let x = GUTTER;
    const shown = row.parts.filter(([value]) => value > 0);
    const bars = shown.map(([value, cls], at) => {
      // Two units of white between the parts of a stack.
      const w = Math.max(1, value / top * room - (at < shown.length - 1 ? 2 : 0));
      const bar = at < shown.length - 1 ? svg('rect', { x, y, width: w, height: 12, class: cls })
        : barRight(x, y, w, 12, cls);
      x += w + 2;
      return bar;
    });
    return tipped(row.tip, row.open,
      svg('rect', { x: 0, y: i * ROW, width: WIDTH, height: ROW, class: 'hit' }),
      text(GUTTER - 6, y + 10, row.label, 'tick', 'end'),
      bars,
      text(shown.length ? x + 2 : GUTTER + 4, y + 10, row.value, 'value'));
  }), svg('line', { x1: GUTTER, x2: GUTTER, y1: 0, y2: rows.length * ROW + 2, class: 'axis' }));
  return roving(node, marks(node));
}

const short = (name, most) => (name.length > most ? `${name.slice(0, most - 1)}…` : name);

// A bar under its name, for names too long to stand beside it.
export function namedBars(label, rows) {
  const ROW = 34;
  const top = Math.max(...rows.map(r => r.value), 0) || 1;
  const node = chart(label, rows.length * ROW, rows.map((row, i) => {
    const y = i * ROW;
    return tipped(row.tip, row.open,
      svg('rect', { x: 0, y, width: WIDTH, height: ROW, class: 'hit' }),
      text(1, y + 13, short(row.label, 32), 'name'),
      text(WIDTH, y + 13, row.text, 'value', 'end'),
      row.value > 0 && barRight(0, y + 18, Math.max(1, row.value / top * WIDTH), 10, row.cls ?? 's-total'));
  }));
  return roving(node, marks(node));
}

// The scale: hairlines at half and at the top, over a baseline.
function scale(top, base, height) {
  return [0.5, 1].map(part => {
    const y = base - part * height;
    return [
      svg('line', { x1: GUTTER, x2: WIDTH, y1: y, y2: y, class: 'grid' }),
      text(GUTTER - 4, y + 4, Number((top * part).toFixed(2)).toLocaleString('en-US'), 'tick', 'end'),
    ];
  }).concat(svg('line', { x1: GUTTER, x2: WIDTH, y1: base, y2: base, class: 'axis' }));
}

// One column per month or week. `tick` is the text under a column, or ''.
export function columns(label, rows) {
  const BASE = 130;
  const HEIGHT = 116;
  const top = niceMax(Math.max(...rows.map(r => r.value), 0));
  const slot = (WIDTH - GUTTER) / rows.length;
  const node = chart(label, 150, scale(top, BASE, HEIGHT), rows.map((row, i) => {
    const x = GUTTER + i * slot;
    return [
      tipped(row.tip, row.open,
        svg('rect', { x, y: 0, width: slot, height: BASE, class: 'hit' }),
        // Narrow columns keep a gap in proportion.
        row.value > 0 && barUp(x + Math.min(1.5, slot / 5), BASE, slot - Math.min(3, slot * 0.4),
          Math.max(1, row.value / top * HEIGHT), 's-total')),
      row.tick && text(Math.min(x, WIDTH - 36), BASE + 15, row.tick),
    ];
  }));
  return roving(node, marks(node), rows.length - 1);
}

// A running total, one point per month. `tick` is the text under a point, or ''.
export function line(label, points, endText) {
  const BASE = 150;
  const HEIGHT = 128;
  const top = niceMax(Math.max(...points.map(p => p.value), 0));
  const step = points.length > 1 ? (WIDTH - GUTTER - 6) / (points.length - 1) : 0;
  const at = points.map((p, i) => [points.length > 1 ? GUTTER + i * step : (GUTTER + WIDTH) / 2,
    BASE - p.value / top * HEIGHT]);
  const path = at.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join('');
  const [endX, endY] = at.at(-1);
  const hit = step || WIDTH - GUTTER;
  const node = chart(label, 170, scale(top, BASE, HEIGHT),
    points.length > 1 && [
      svg('path', { class: 'wash', d: `${path}L${endX} ${BASE}L${at[0][0]} ${BASE}z` }),
      svg('path', { class: 'trend', d: path }),
    ],
    svg('circle', { cx: endX, cy: endY, r: 4, class: 'dot' }),
    text(Math.min(endX + 4, WIDTH), Math.max(endY - 9, 11), endText, 'value', points.length > 1 ? 'end' : 'middle'),
    points.map((p, i) => [
      tipped(p.tip, p.open, svg('rect', { x: at[i][0] - hit / 2, y: 0, width: hit, height: BASE, class: 'hit' })),
      p.tick && text(Math.min(at[i][0], WIDTH - 28), BASE + 15, p.tick, 'tick', points.length > 1 ? 'start' : 'middle'),
    ]));
  return roving(node, marks(node), points.length - 1);
}
