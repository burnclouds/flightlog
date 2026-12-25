// The approaches and the people aboard as rows of form text, and back. No DOM or storage.
// A form row is {at, type: 'ILS', count: '1', ...}, `at` being its place in the stored list, which a new
// row does not have. Only the cells the pilot changed are written, onto the stored row, so that what the
// form does not show stays as it was.

import { labelOf } from './labels.js';
import { code } from './flightform.js';

const text = (key, label, more) => ({ key, label, kind: 'text', ...more });

// `optional` cells are left out of a stored row when blank; the others are blank text, as an import has them.
export const APPROACHES = {
  one: 'Approach',
  // The order an import stores them in, which is not that of the form: lists are compared as text.
  keys: ['airport', 'type', 'runway', 'count', 'suffix', 'circling'],
  cells: [
    text('type', 'Type'), text('airport', 'Airport', { code: true }), text('runway', 'Runway', { code: true }),
    { key: 'count', label: 'Count', kind: 'count' }, text('suffix', 'Suffix', { code: true, optional: true }),
    { key: 'circling', label: 'Circling', kind: 'check' },
  ],
};
export const PEOPLE = {
  one: 'Person',
  keys: ['name', 'role', 'email', 'phone'],
  cells: [text('name', 'Name'), text('role', 'Role'), text('email', 'Email'), text('phone', 'Phone')],
};
export const TABLES = { approachList: APPROACHES, crew: PEOPLE };

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const isStored = row => row.at !== undefined;
const written = value => (value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value ?? ''));

// As a box holds it: one with line breaks is a taller box, which writes them all as \n.
const shown = (stored, { key, kind }) => {
  const value = isObject(stored) ? stored[key] : undefined;
  return kind === 'check' ? value === true : written(value).replace(/\r\n?/g, '\n');
};

// Space around a value is no change; a line break is.
export const hasBreak = value => typeof value === 'string' && /[\r\n]/.test(value);
const isSame = (a, b) => a === b || (typeof a === 'string' && !hasBreak(a) && !hasBreak(b) && a.trim() === b.trim());

export const rowsOf = (stored, { cells }) => (Array.isArray(stored) ? stored : [])
  .map((row, at) => ({ at, ...Object.fromEntries(cells.map(cell => [cell.key, shown(row, cell)])) }));

const FIRST = { text: '', count: '1', check: false };
export const newRow = ({ cells }) => Object.fromEntries(cells.map(({ key, kind }) => [key, FIRST[kind]]));

const emptyCells = (row, cells) => cells.every(({ key, kind }) => kind === 'count'
  || (kind === 'check' ? !row[key] : written(row[key]).trim() === ''));

// The 1 a new row begins with says nothing by itself.
export function isBlankRow(row, { cells }) {
  const count = written(row.count).trim();
  return emptyCells(row, cells) && (count === '' || (count === '1' && !isStored(row)));
}

const whole = value => (/^\d+$/.test(written(value).trim()) ? Number(value) : 0);
const sum = rows => rows.reduce((n, row) => n + (isBlankRow(row, APPROACHES) ? 0 : whole(row.count)), 0);

// The flight's number of approaches, which currency reads: never less than its rows add up to.
export const approachCount = (count, rows) => Math.max(whole(count), sum(rows));
export const undetailed = (count, rows) => Math.max(0, whole(count) - sum(rows));

// The approach count box. `own` is the pilot's own count; `shown` is that, or the sum of the rows if it is
// more, so that a row typed wrong and put right does not leave the count too high. Both are text.
export function approachCounter(initial, rowsOpened) {
  const opened = writeRows(rowsOpened, APPROACHES);
  // The sum of the rows when a count below it was typed: the count stays as typed while that is the sum.
  let typedUnder = null;
  const under = (count, rows) => (whole(count) < sum(rows) ? sum(rows) : null);
  const counter = {
    own: initial,
    shown: initial,
    // Whether the count now holds approaches of a row since removed.
    removed: false,
    type(count, rows) {
      counter.own = count;
      counter.shown = count;
      typedUnder = under(count, rows);
    },
    step(by, rows) {
      const now = whole(counter.shown);
      // At the sum, or already below it, there is nothing to take away.
      if (by < 0 && now > 0 && now <= sum(rows)) return;
      counter.own = String(Math.max(0, now + by));
      counter.shown = by < 0 ? counter.own : String(approachCount(counter.own, rows));
      typedUnder = null;
    },
    rowsChanged(rows) {
      // A stored count below its rows stays while both are as they were opened, or put back so.
      const untouched = counter.own === initial && writeRows(rows, APPROACHES) === opened;
      // Text that is no number is refused on saving, not replaced.
      const unreadable = !/^\d*$/.test(counter.own.trim());
      if (typedUnder !== null && typedUnder === sum(rows)) return;
      typedUnder = null;
      counter.shown = !untouched && !unreadable && sum(rows) > whole(counter.own) ? String(sum(rows)) : counter.own;
    },
    // Removing a row leaves the count for the pilot to lower, if the row was in it.
    rowRemoved(before, after) {
      if (sum(after) < sum(before)) {
        counter.own = counter.shown;
        counter.removed = true;
      }
      counter.rowsChanged(after);
    },
    restore(own, shown, rows) {
      counter.own = own;
      counter.shown = shown;
      typedUnder = under(shown, rows);
    },
  };
  return counter;
}

// What a stored row holds that no cell shows.
export function otherKeys(stored, { cells }) {
  if (!isObject(stored)) return stored === null || stored === undefined ? [] : [written(stored)];
  const label = key => cells.find(cell => cell.key === key)?.label ?? key;
  const hidden = ([key, value]) => {
    const cell = cells.find(c => c.key === key);
    return cell ? cell.kind === 'check' && ![true, false, null, undefined, ''].includes(value) : true;
  };
  return Object.entries(stored).filter(hidden).map(([key, value]) => `${label(key)}: ${written(value)}`);
}

// The list to store, {rows, problems}: `stored` with the pilot's changes. A row goes only if the pilot
// removed it, emptied it, or added it and wrote nothing in it.
export function readRows(rows, stored, table) {
  const problems = [];
  const found = [];
  rows.forEach((row, i) => {
    const before = isStored(row) ? stored[row.at] : undefined;
    const changed = table.cells.filter(cell => !isStored(row) || !isSame(row[cell.key], shown(before, cell)));
    // One that is not a row at all can only be removed.
    if (!changed.length || (isStored(row) && before !== null && !isObject(before))) {
      found.push(before);
      return;
    }
    const name = `${table.one} ${i + 1}`;
    if (isBlankRow(row, table)) {
      const kept = isStored(row) ? otherKeys(before, table) : [];
      if (kept.length) problems.push(`${name} is empty but still holds ${kept.join(', ')}. Remove it if it should go.`);
      return;
    }
    const next = { ...before };
    for (const { key, label, kind, code: isCode, optional } of changed) {
      const kept = kind === 'text' && hasBreak(row[key]) && row[key].trim() !== '';
      const value = kind === 'check' || kept ? row[key] : row[key].trim();
      if (kind === 'count') {
        if (/^\d{1,3}$/.test(value)) next[key] = Number(value);
        else if (value === '') problems.push(`${name}: enter the count, or remove the row.`);
        else problems.push(`${name}, ${label.toLowerCase()}: “${value}” is not a whole number of up to three digits.`);
      } else if (kind === 'check') {
        // Not ticked on a new row is not recorded, which is not a no.
        if (value || isStored(row)) next[key] = value;
      } else if (value === '' && optional) {
        delete next[key];
      } else {
        next[key] = isCode && !kept ? code(value) : value;
      }
    }
    found.push(isStored(row) ? next
      : Object.fromEntries(table.keys.filter(key => key in next).map(key => [key, next[key]])));
  });
  return { rows: found, problems };
}

// {patch, unset, problems} for the list under `key`, as readForm in flightform.js gives them.
export function readTable(key, rows, stored, table) {
  const read = readRows(rows, stored, table);
  const nothing = { patch: {}, unset: [], problems: read.problems };
  if (read.problems.length || same(read.rows, Array.isArray(stored) ? stored : [])) return nothing;
  if (!Array.isArray(stored) && !same(stored, null)) {
    return {
      ...nothing,
      problems: [`${labelOf(key)} holds “${written(stored)}”, which is not a list, so no row can be added.`],
    };
  }
  return read.rows.length ? { ...nothing, patch: { [key]: read.rows } } : { ...nothing, unset: [key] };
}

// The rows as one text, for a draft and to tell whether anything changed. '' for none.
export function writeRows(rows, table) {
  const held = rows.filter(row => isStored(row) || !isBlankRow(row, table));
  return held.length ? JSON.stringify(held) : '';
}

// New rows out of a draft. What cannot be read is left out.
export function restoreRows(written, { cells }) {
  let rows;
  try {
    rows = JSON.parse(written || '[]');
  } catch {
    return [];
  }
  return (Array.isArray(rows) ? rows : []).filter(isObject).map(row => Object.fromEntries(cells.map(({ key, kind }) => [
    key, kind === 'check' ? row[key] === true : typeof row[key] === 'string' ? row[key] : ''])));
}

// Lists are stored whole, and the count goes with its list: why an edit begun from `original` cannot be
// written onto `latest`, which another tab or a merge has changed since.
export function movedOn({ patch, unset }, original, latest) {
  if (!original || !latest) return [];
  const edits = key => Object.hasOwn(patch, key) || unset.includes(key);
  const moved = key => !same(original[key], latest[key]);
  const why = what => `The ${what} of this flight changed in another tab or by a merge since you began editing. `
    + 'Nothing was saved. Note what you changed, then cancel and open the flight again.';
  return [
    ((edits('approachList') && (moved('approachList') || moved('approaches')))
      || (edits('approaches') && moved('approachList'))) && why('approaches'),
    edits('crew') && moved('crew') && why('people aboard'),
  ].filter(Boolean);
}
