// Another pilot's entries in a shared account, marked "Not mine" so that they are not offered again.
// No DOM or storage.
//
// A mark is a record in the logbook's `deleted` list, {id: 'skip:garmin:<entry key>', updated, hidden}.
// Every version of the app keeps that list through a save and a merge, the newer record winning, and
// ignores an ID that no flight has. So a restore must stay too, as hidden: false, or the next merge
// with an older copy would bring the mark back. Never clear out these records.

import { nextUpdated } from './merge.js';

const idOf = ({ service, key }) => `skip:${service}:${key}`;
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
