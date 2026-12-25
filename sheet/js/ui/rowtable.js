// A table of rows on the flight form, each with Remove, and Add under them. What the rows mean is in
// rows.js. Each row keeps its boxes until it is removed, so typing is never interrupted.

import { el, field, textInput } from './dom.js';
import { code } from '../flightform.js';
import { rowsOf, newRow, otherKeys, hasBreak } from '../rows.js';

const isObject = value => value !== null && typeof value === 'object';
// The approach types met most. Any other can be typed.
const TYPES = ['ILS', 'LOC', 'RNAV (GPS)', 'GPS', 'VOR', 'NDB', 'Visual'];
const KEYPADS = { count: 'numeric', email: 'email', phone: 'tel' };

// {node, read, fill}: `read` gives the rows as text, `fill` adds rows out of a draft. `onEdit` is called
// after a cell or a tick changes, `onRemove` with the rows as they were after one goes.
export function rowTable(id, table, stored, { onEdit = () => {}, onRemove = () => {} } = {}) {
  const one = table.one.toLowerCase();
  const lines = [];
  const body = el('div', { class: 'row-list' });
  const add = el('button', {
    type: 'button', class: 'button', 'data-add-row': id,
    onclick: () => {
      append(newRow(table));
      lines.at(-1).cells[0].box.focus();
    },
  }, `Add ${one}`);

  const read = () => lines.map(({ at, cells }) => ({
    ...(at !== undefined && { at }), ...Object.fromEntries(cells.map(c => [c.key, c.read()])),
  }));
  const number = () => lines.forEach((line, i) => {
    line.title.textContent = `${table.one} ${i + 1}`;
    line.node.setAttribute('aria-label', line.title.textContent);
    line.remove.setAttribute('aria-label', `Remove ${one} ${i + 1}`);
  });

  const cellOf = (cell, row, before) => {
    const { key, label, kind } = cell;
    const name = `${id}-${key}`;
    if (kind === 'check') {
      const box = el('input', { type: 'checkbox', name });
      box.checked = row[key];
      box.addEventListener('change', () => onEdit());
      return { key, box, read: () => box.checked, node: el('label', { class: `check cell-${key}` }, box, label) };
    }
    // A one-line box would take line breaks out.
    const tall = hasBreak(row[key]);
    const attrs = {
      class: cell.code ? 'code' : false, autocapitalize: cell.code ? 'characters' : false,
      spellcheck: cell.code ? 'false' : false, inputmode: KEYPADS[key], list: key === 'type' ? 'approach-types' : false,
      // One that is not plain text or a number can only be looked at.
      readonly: isObject(before?.[key]) || (before !== undefined && before !== null && !isObject(before)),
    };
    const box = tall ? el('textarea', { name, rows: 2, ...attrs, list: false }) : textInput(name, attrs);
    box.value = row[key];
    box.addEventListener('input', () => onEdit());
    if (cell.code && !tall) box.addEventListener('change', () => { box.value = code(box.value); });
    return { key, box, read: () => box.value, node: field(label, box, `cell-${key}`) };
  };

  const append = row => {
    const before = row.at === undefined ? undefined : stored[row.at];
    const cells = table.cells.map(cell => cellOf(cell, row, before));
    const others = before === undefined ? [] : otherKeys(before, table);
    const title = el('p', { class: 'row-title' });
    const remove = el('button', {
      type: 'button', class: 'button', 'data-remove-row': id,
      onclick: () => {
        const before = read();
        const i = lines.indexOf(line);
        lines.splice(i, 1);
        line.node.remove();
        number();
        (lines[i] ?? lines[i - 1])?.remove.focus();
        if (!lines.length) add.focus();
        onRemove(before);
      },
    }, 'Remove');
    const line = {
      at: row.at, cells, title, remove,
      node: el('div', { class: `table-row ${id}`, role: 'group' }, title, cells.map(c => c.node), remove,
        others.length > 0 && el('p', { class: 'note others' },
          `Also in this row: ${others.join(', ')}. Removing the row removes this too.`)),
    };
    lines.push(line);
    body.append(line.node);
    number();
  };

  rowsOf(stored, table).forEach(append);
  const odd = stored !== undefined && stored !== null && !Array.isArray(stored);
  return {
    node: el('div', { class: 'wide row-table' },
      id === 'approachList' && el('datalist', { id: 'approach-types' }, TYPES.map(value => el('option', { value }))),
      body,
      odd ? el('p', { class: 'note' }, `This holds “${isObject(stored) ? JSON.stringify(stored) : stored}”, which is not `
        + 'a list. It is kept, and rows cannot be added.') : add),
    read,
    fill: rows => rows.forEach(append),
  };
}
