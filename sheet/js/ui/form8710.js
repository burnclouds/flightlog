// The FAA 8710 pilot time figures. Always from the whole logbook.

import { el } from './dom.js';
import { report8710View, dateText } from '../view.js';

export function render(root, ctx) {
  const { columns, warnings } = report8710View(ctx.book);
  const rows = [['airplanes', 'Airplanes'], ['device', 'Sim or device']];

  root.append(el('section', { class: 'form8710', 'aria-labelledby': 'form-title' },
    el('div', { class: 'section-head' },
      el('h2', { id: 'form-title' }, '8710 record of pilot time'),
      el('button', { type: 'button', class: 'button primary', 'data-action': 'print', onclick: () => window.print() },
        'Print')),
    el('p', { class: 'note' }, `Hours from the whole logbook as of ${dateText(ctx.today)}. Landings are counts.`),
    warnings.map(text => el('p', { class: 'warning' }, text)),
    // Wide screens and paper.
    el('table', { class: 'form-wide' },
      el('thead', {}, el('tr', {}, el('td', {}), columns.map(c => el('th', { scope: 'col' }, c.label)))),
      el('tbody', {}, rows.map(([key, label]) => el('tr', {},
        el('th', { scope: 'row' }, label), columns.map(c => el('td', { 'data-cell': `${key}:${c.key}` }, c[key])))))),
    // Phones: the same figures, one column of the form per line.
    el('table', { class: 'form-narrow' },
      el('thead', {}, el('tr', {}, el('td', {}), el('th', { scope: 'col' }, 'Airplanes'),
        el('th', { scope: 'col' }, 'Sim or device'))),
      el('tbody', {}, columns.map(c => el('tr', {},
        el('th', { scope: 'row' }, c.label), el('td', {}, c.airplanes), el('td', {}, c.device)))))));
}
