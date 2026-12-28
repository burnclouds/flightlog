// Filtering and sorting of a report table. No DOM or storage.
//
// A column is { key, label, type: 'text' | 'hours' | 'count' | 'date', value(row), show?(row) }.
// value gives null for unknown: it sorts last both ways, as blank text does, and matches no number or
// date filter. A column whose order is not that of its text has compare(rowA, rowB), and orderAs, the type
// whose words describe that order. fold(text) evens out what a text filter need not match exactly, and
// newestFirst marks a date column whose rows arrive newest first, and find(row) gives what a filter searches, where
// that is more than value(row).

import { hours } from './view.js';

const NUMBER = String.raw`-?\d+(?:\.\d*)?|-?\.\d+`;
const COMPARED = new RegExp(String.raw`^([<>=])\s*(${NUMBER})$`);
const SINGLE = new RegExp(`^(${NUMBER})$`);
const RANGE = new RegExp(String.raw`^(${NUMBER})\s*(?:\.\.|-)\s*(${NUMBER})$`);

const NUMBER_HELP = {
  hours: 'Type hours as 4, 4.1, 2-5, >4 or <4.',
  count: 'Type a number as 4, 2-5, >4 or <4.',
};
const DATE_HELP = 'Type a date as 2026, 2026-06, 2026-01..2026-06 or >2026-06.';

const unknown = (value, type) => value === null || (type === 'date' && !value);

// Hours as whole tenths, rounded the way they are shown.
const tenths = value => Math.round(Number(hours(value).replace(/,/g, '')) * 10);
const asShown = { hours: tenths, count: value => Number(value) || 0 };

// The least and most that a typed number stands for. A whole number of hours takes in its tenths.
function span(typed, type) {
  const [, decimals = ''] = typed.split('.');
  const number = Number(typed);
  if (type === 'count') return { at: number, lo: number, hi: number };
  if (decimals.length > 1) return null;
  const at = Math.round(number * 10);
  if (decimals) return { at, lo: at, hi: at };
  return typed.startsWith('-') ? { at, lo: at - 9, hi: at } : { at, lo: at, hi: at + 9 };
}

function numberTest(typed, type) {
  // Phone keyboards may type a dash for a hyphen. Totals are shown with thousands separators, so
  // they may be typed that way.
  const text = typed.replace(/[\u2013\u2014]/g, '-').replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
  const compared = COMPARED.exec(text);
  const single = compared ?? SINGLE.exec(text);
  if (single) {
    const sign = compared ? compared[1] : '=';
    const limit = span(single[compared ? 2 : 1], type);
    if (!limit) return null;
    if (sign === '>') return n => n > limit.at;
    if (sign === '<') return n => n < limit.at;
    return n => n >= limit.lo && n <= limit.hi;
  }
  const range = RANGE.exec(text);
  if (!range) return null;
  const from = span(range[1], type);
  const to = span(range[2], type);
  if (!from || !to || from.lo > to.hi) return null;
  return n => n >= from.lo && n <= to.hi;
}

const DATE = /^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/;
// A date still being typed is a prefix too, so that it raises no message on the way.
const PARTIAL_DATE = /^(?:\d{1,4}|\d{4}-(?:[01]|0[1-9]|1[0-2])?|\d{4}-(?:0[1-9]|1[0-2])-(?:[0-3]|0[1-9]|[12]\d|3[01])?)$/;

function dateTest(text) {
  const [, sign, rest] = /^([<>=]?)\s*(.*)$/.exec(text);
  if (sign === '>' || sign === '<') {
    if (!DATE.test(rest)) return null;
    const part = date => date.slice(0, rest.length);
    return sign === '>' ? date => part(date) > rest : date => part(date) < rest;
  }
  if (PARTIAL_DATE.test(rest)) return date => date.startsWith(rest);
  const ends = rest.split('..').map(end => end.trim());
  if (sign || ends.length !== 2 || !ends.every(end => DATE.test(end))) return null;
  const [from, to] = ends;
  const common = Math.min(from.length, to.length);
  if (from.slice(0, common) > to.slice(0, common)) return null;
  return date => date.slice(0, from.length) >= from && date.slice(0, to.length) <= to;
}

// null for a blank filter, { error } for one that cannot be read, otherwise { test(value) }.
export function parseFilter(text, type, fold = part => part) {
  const typed = String(text ?? '').trim();
  if (!typed) return null;
  if (type === 'text') {
    const part = fold(typed.toLowerCase());
    return { test: value => fold(String(value ?? '').toLowerCase()).includes(part) };
  }
  if (type === 'date') {
    const test = dateTest(typed);
    return test ? { test: value => !unknown(value, type) && test(String(value)) } : { error: DATE_HELP };
  }
  const test = numberTest(typed, type);
  return test
    ? { test: value => !unknown(value, type) && test(asShown[type](value)) }
    : { error: NUMBER_HELP[type] };
}

// Blank text has nothing to put in order, so it goes last with the unknown.
const unsorted = (value, type) => (type === 'text' ? !String(value ?? '').trim() : unknown(value, type));

function compare(a, b, type) {
  if (asShown[type]) return asShown[type](a) - asShown[type](b);
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

// The rows that pass every readable filter, in the order asked for; rows that tie keep theirs, except that
// oldest first turns those of one date round in a newestFirst column, so that a day's legs read in order.
export function applyTable(rows, columns, filters = {}, sort = null) {
  const errors = {};
  const tests = [];
  for (const column of columns) {
    const filter = parseFilter(filters[column.key], column.type, column.fold);
    if (filter?.error) errors[column.key] = filter.error;
    else if (filter) tests.push(row => filter.test((column.find ?? column.value)(row)));
  }
  const kept = rows.filter(row => tests.every(test => test(row)));
  const column = columns.find(c => c.key === sort?.key);
  if (!column) return { rows: kept, errors };
  const direction = sort.dir === 'desc' ? -1 : 1;
  if (column.newestFirst && direction === 1) kept.reverse();
  const values = new Map(kept.map(row => [row, column.value(row)]));
  kept.sort((first, second) => {
    const a = values.get(first);
    const b = values.get(second);
    const lost = [unsorted(a, column.type), unsorted(b, column.type)];
    if (lost[0] || lost[1]) return lost[0] - lost[1];
    return direction * (column.compare ? column.compare(first, second) : compare(a, b, column.type));
  });
  return { rows: kept, errors };
}

const ORDER = {
  text: { asc: 'A to Z', desc: 'Z to A' },
  date: { asc: 'oldest first', desc: 'newest first' },
  hours: { asc: 'smallest first', desc: 'largest first' },
  count: { asc: 'smallest first', desc: 'largest first' },
};

// What is filtered and sorted, in words, for a printout. A filter that cannot be read is left out.
export function describeState(columns, filters = {}, sort = null) {
  const active = columns.flatMap(({ key, label, type }) => {
    const filter = parseFilter(filters[key], type);
    return filter && !filter.error ? [`${label} “${filters[key].trim()}”`] : [];
  });
  const column = columns.find(c => c.key === sort?.key);
  const parts = [];
  if (active.length) parts.push(`Filters: ${active.join(', ')}.`);
  if (column) parts.push(`Sorted by ${column.label}, ${ORDER[column.orderAs ?? column.type][sort.dir === 'desc' ? 'desc' : 'asc']}.`);
  return parts.join(' ');
}
