// The things on History that open a pop-up: buttons, table rows and chart marks. Each carries the node it
// opens in data-drill, by which the focus is found again after a redraw.

import { el } from './dom.js';

export function opener(content, node, open, attrs = {}) {
  const { class: cls, ...rest } = attrs;
  return el('button', {
    type: 'button', class: cls ?? 'row-link', 'data-drill': JSON.stringify(node), onclick: () => open(node), ...rest,
  }, content);
}

// A table whose rows open. `rows` are {cells, node, nodes}: a tap anywhere on the row opens `node`, whose
// button is the first cell. `nodes` gives some other cell, by its place, a button of its own.
export function openTable(caption, heads, rows, open) {
  return el('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': caption },
    el('table', { class: 'open-table' },
      el('caption', {}, caption),
      el('thead', {}, el('tr', {}, heads.map(h => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, rows.map(({ cells, node, nodes = {} }) => el('tr', {
        onclick: node && (event => {
          if (!event.target.closest('button')) open(node);
        }),
        class: node && 'opens',
      }, cells.map((cell, i) => {
        const target = i ? nodes[i] : node;
        return el(i ? 'td' : 'th', { scope: i ? false : 'row' }, target ? opener(cell, target, open) : cell);
      }))))));
}

// Gives the marks of one chart a single tab stop, moved by the arrow keys. `first` is where it starts.
export function roving(chart, marks, first = 0) {
  if (!marks.length) return chart;
  chart.setAttribute('role', 'group');
  const place = at => marks.forEach((mark, i) => mark.setAttribute('tabindex', i === at ? '0' : '-1'));
  place(first);
  chart.addEventListener('keydown', event => {
    const at = marks.indexOf(event.target);
    if (at < 0) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      marks[at].dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return;
    }
    const last = marks.length - 1;
    const to = {
      ArrowRight: Math.min(at + 1, last), ArrowDown: Math.min(at + 1, last), ArrowLeft: Math.max(at - 1, 0),
      ArrowUp: Math.max(at - 1, 0), Home: 0, End: last,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    place(to);
    marks[to].focus();
  });
  return chart;
}
