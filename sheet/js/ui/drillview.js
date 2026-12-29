// The body of a History pop-up, drawn from what drill.js gives.

import { el, hours } from './dom.js';
import { opener, openTable } from './open.js';
import { dataTable } from './datatable.js';
import { factGroup } from './facts.js';
import { detailFacts } from '../view.js';
import { readZone } from '../zones.js';
import { passengerWho, storePick } from './flightnames.js';

const column = (key, label, type) => ({
  key,
  label,
  type,
  value: row => row[key],
  ...(type === 'hours' && { show: row => hours(row[key]) }),
});

// The figures of each flight that add up to the one tapped, then its total time.
const figureColumns = measure => {
  const total = column('total', 'Total', 'hours');
  if (measure === 'total') return [total];
  if (measure === 'landings') return [column('dayLdg', 'Day', 'count'), column('nightLdg', 'Night', 'count')];
  if (measure === 'flights') return [total];
  const label = { pic: 'PIC', given: 'Instr. given', night: 'Night', instrument: 'Instrument' }[measure];
  return [column('value', label, 'hours'), total];
};

function flightTable(view, state, open) {
  const figures = figureColumns(view.measure);
  const columns = [
    { key: 'date', label: 'Date', type: 'date', newestFirst: true, value: r => r.date, show: r => r.date || 'No date' },
    { key: 'tail', label: 'Aircraft', type: 'text', value: r => [r.tail, r.mark].filter(Boolean).join(', ') },
    { key: 'from', label: 'From', type: 'text', value: r => r.from },
    { key: 'to', label: 'To', type: 'text', value: r => r.to },
    ...figures,
  ];
  const node = r => ({ kind: 'flight', id: r.id });
  return dataTable({
    columns,
    rows: [...view.flights].reverse(),
    state,
    label: 'Flights',
    caption: shown => (shown.length === view.flights.length
      ? `${shown.length} ${shown.length === 1 ? 'entry' : 'entries'}`
      : `Shown: ${shown.length} of ${view.flights.length} entries`),
    footer: shown => el('tr', {},
      el('th', { colspan: '4', scope: 'row' }, 'Total of the entries shown'),
      figures.map(({ key, type }) => {
        const sum = shown.reduce((total, r) => total + r[key], 0);
        return el('td', { class: 'num' }, type === 'count' ? String(sum) : hours(sum));
      })),
    open: { column: 'date', key: r => JSON.stringify(node(r)), run: r => open(node(r)) },
  });
}

function flightFacts(ctx, id, edit) {
  const flight = ctx.book.flights.find(f => f.id === id);
  return [
    detailFacts(flight, ctx.book, readZone(() => window.localStorage)).map(factGroup),
    passengerWho({ book: ctx.book, flight, add: (pick, shown) => storePick(ctx, id, pick, shown) }),
    el('div', { class: 'row-actions' },
      el('button', { type: 'button', class: 'button', 'data-action': 'edit-flight', onclick: () => edit(id) }, 'Edit')),
  ];
}

export function drillBody(view, { ctx, state, open, edit }) {
  return [
    view.figure && el('p', { class: 'drill-figure' }, view.figure),
    view.lines.length > 0 && el('dl', { class: 'facts' }, view.lines.map(line => el('div', {},
      el('dt', {}, line.label),
      el('dd', {}, line.node ? opener(line.text, line.node, open) : line.text)))),
    view.notes.map(note => el('p', { class: 'note' }, note)),
    view.table && (view.table.rows.length
      ? openTable(view.title, view.table.heads,
        view.table.rows.map(row => ({ cells: [row.label, ...row.cells], node: row.node })), open)
      : el('p', { class: 'note' }, 'Nothing to list.')),
    view.flights && view.flights.length > 0 && flightTable(view, state, open),
    view.flights && view.flights.length === 0 && el('p', { class: 'note' }, 'No entries to list.'),
    view.flight && flightFacts(ctx, view.flight, edit),
  ].flat(2).filter(Boolean);
}
