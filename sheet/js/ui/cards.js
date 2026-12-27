// The cards of the History page and the table that goes with each chart.

import { el } from './dom.js';
import { openTable } from './open.js';
import { openDrill } from './drill.js';

export const card = (title, name, ...content) => el('section', { class: 'chart-card', 'data-chart': name },
  el('h3', {}, title), content);

export const none = message => el('p', { class: 'note' }, message);

// `rows` are {cells, node, nodes}, as openTable takes them.
export const table = (caption, heads, rows) => el('details', { class: 'data' },
  el('summary', {}, 'Show as table'), openTable(caption, heads, rows, openDrill));

// What a chart's mark takes to open a node.
export const opens = node => ({ node, run: openDrill });
