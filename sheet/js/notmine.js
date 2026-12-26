// Another pilot's entries in a shared account, marked "Not mine" so that they are not offered again.
// No DOM or storage.
//
// A mark is a record in the logbook's `deleted` list, {id: 'skip:garmin:<entry key>', updated, hidden}. For
// ForeFlight the ID is 'skip:foreflight:<date>|<print of the row>', since its keys can change places between
// rows, with '#2' for the second of two rows that are the same in every cell.
// Every version of the app keeps that list through a save and a merge, the newer record winning, and
// ignores an ID that no flight has. So a restore must stay too, as hidden: false, or the next merge
// with an older copy would bring the mark back. Never clear out these records.

import { nextUpdated } from './merge.js';

// The services whose keys alone do not say which entry is meant.
const BY_ROW = new Set(['foreflight']);

// 53 bits (cyrb53), of the cells whatever their order. It cannot be read back: the row is another pilot's.
function printOf(row) {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (const char of JSON.stringify(Object.entries(row).sort(([x], [y]) => (x < y ? -1 : 1)))) {
    a = Math.imul(a ^ char.codePointAt(0), 2654435761);
    b = Math.imul(b ^ char.codePointAt(0), 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16);
}

const idOf = ({ service, key, row, date, nth = 1 }) => `skip:${service}:${
  BY_ROW.has(service) && row ? `${date}|${printOf(row)}${nth > 1 ? `#${nth}` : ''}` : key}`;
const recordOf = (book, entry) => book.deleted.find(d => d.id === idOf(entry));

export const isNotMine = (book, entry) => recordOf(book, entry)?.hidden === true;

// The book with each {entry, notMine} recorded. One that says what the book already says writes nothing.
export function withMarks(book, changes, now = new Date()) {
  let { deleted } = book;
  for (const { entry, notMine } of changes) {
    const id = idOf(entry);
    const old = deleted.find(d => d.id === id);
    if ((old?.hidden === true) === notMine) continue;
    // After the old record, or a slow clock would let the next merge undo this.
    deleted = [...deleted.filter(d => d !== old), { id, updated: nextUpdated(old?.updated, now), hidden: notMine }];
  }
  return { ...book, deleted };
}

// Whether the book, as read back from a file, has all of these changes.
export const holdsMarks = (book, changes) => changes.every(({ entry, notMine }) => isNotMine(book, entry) === notMine);
