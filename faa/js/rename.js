// An airport that was renamed: what that will change, and the logbook changed. Flights are never rewritten:
// the airport of the new code gains the old codes, by which they are still found. Pure functions.

import { derive } from './calc.js';
import { codesTaken } from './flightform.js';
import { aliasesOf, codesOf, wasRenamed as renamedIn } from './carry.js';
import { codeId, renamedId, same } from './keep.js';
import { nextUpdated, remove, withCodeMarks, withMark } from './merge.js';
import { findAirport, isUS, kForm } from './model.js';

const markOf = (book, id) => book.deleted.find(d => d.id === id);
const named = airport => [airport.code, airport.name].filter(Boolean).join(', ');

const wasRenamed = (book, airport, alias) => renamedIn({ get: id => markOf(book, id) }, airport.id, alias);

// The code now in use for `written`, if that is a code the airport was renamed from; else null.
export function renamedCode(book, written) {
  const code = String(written ?? '').trim().toUpperCase();
  const airport = code ? findAirport(book.airports, code) : undefined;
  if (!airport || code === airport.code || code === kForm(airport.code)) return null;
  // Both forms may be listed, and either be the one renamed. Abroad the form with a K is another code.
  return [code, isUS(airport) && kForm(code)]
    .some(one => one && aliasesOf(airport).includes(one) && wasRenamed(book, airport, one)) ? airport.code : null;
}

// A function that writes a code of an airport that was renamed, old or new and with a K or not, as its code of now, and
// anything else as it is. Null if the book has no such airport.
export function currentCodes(book) {
  const renamed = new Set(book.airports.filter(a => aliasesOf(a).some(alias => wasRenamed(book, a, alias))));
  if (!renamed.size) return null;
  return written => {
    const code = String(written ?? '').trim().toUpperCase();
    const airport = code ? findAirport(book.airports, code) : undefined;
    if (!renamed.has(airport)) return written;
    return [airport.code, kForm(airport.code)].includes(code) || renamedCode(book, code) ? airport.code : written;
  };
}

// Where a three-letter code gets a K.
const CONTIGUOUS = new Set(('AL AZ AR CA CO CT DE DC FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ '
  + 'NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY').split(' '));

// A code as Garmin writes it. Here, since the Strict version tells of its files too.
export function garminCode(airports, text) {
  if (!/^[A-Z]{3}$/.test(text)) return text;
  const airport = findAirport(airports, text);
  // Not when the text is only another name for it, which with a K could be some other airport.
  const own = airport?.code === text || airport?.code === `K${text}`;
  // WA is Western Australia too, and CA Canada.
  return own && isUS(airport) && CONTIGUOUS.has(String(airport.state ?? '').trim().toUpperCase()) ? `K${text}` : text;
}

export const renamedWhy = (book, code) => (
  `${code} was renamed ${renamedCode(book, code)}. The file has the code the airport has now.`);

// The book with the old record `old` gone and its codes on `target`.
function applied(book, old, target, now) {
  const had = book.airports.find(a => a.id === target.id);
  const moved = [...new Set([old.code, ...aliasesOf(old)])].filter(code => code !== (had ?? target).code);
  const base = had ?? { ...target, aliases: aliasesOf(target) };
  const record = {
    ...base,
    aliases: [...aliasesOf(base), ...moved.filter(code => !aliasesOf(base).includes(code))],
    source: 'app',
    // Later than any removal of it, or the next merge would take it out again.
    updated: nextUpdated(had ? had.updated : markOf(book, target.id)?.updated, now),
  };
  const airports = had ? book.airports.map(a => (a === had ? record : a)) : [...book.airports, record];
  let next = withCodeMarks(book, { ...book, airports }, now);
  // What the old record had been renamed from is so still.
  const renamed = moved.filter(code => code === old.code || wasRenamed(book, old, code));
  for (const code of renamed) {
    const after = markOf(next, codeId(record.id, code))?.updated;
    next = { ...next, deleted: withMark(next.deleted, renamedId(record.id, code), false, now, after) };
  }
  return {
    book: remove(next, old.id, now), record, gains: moved.filter(code => !aliasesOf(base).includes(code)),
    moved, before: renamed.filter(code => code !== old.code), ordinary: moved.filter(code => !renamed.includes(code)),
  };
}

// Why `target` cannot be the airport that `old` is now, or null.
function refusal(book, old, target) {
  if (!old) return 'That airport is no longer in the logbook.';
  if (target.id === old.id || target.code === old.code) return 'That is the same airport. Choose the one it is now.';
  const others = book.airports.filter(a => a.id !== old.id);
  if (!others.some(a => a.id === target.id)) {
    const holder = findAirport(others, target.code);
    if (holder) return `${target.code} is already a code of ${named(holder)}. Choose that airport.`;
  }
  const record = others.find(a => a.id === target.id) ?? target;
  const moved = [...new Set([old.code, ...aliasesOf(old)])].filter(code => code !== record.code);
  return codesTaken(others, record, moved);
}

const LOST_LABELS = { name: 'Name', state: 'State', position: 'Position' };
const OWN = new Set(['id', 'code', 'aliases', 'updated', 'source', 'name', 'state', 'lat', 'lon']);
const blank = value => value === undefined || value === null || value === '';
const shownValue = value => (blank(value) ? 'none' : typeof value === 'object' ? JSON.stringify(value) : String(value));
const hasPosition = ({ lat, lon }) => !blank(lat) || !blank(lon);
// With every digit, since it may have to be typed again.
export const position = airport => (hasPosition(airport) ? [airport.lat, airport.lon].map(shownValue).join(', ') : 'none');

// What the old record holds that the new one does not, and so will be gone with it.
export function lostWith(old, target) {
  const rows = ['name', 'state'].filter(key => !blank(old[key]) && old[key] !== target[key])
    .map(key => ({ key, was: shownValue(old[key]), now: shownValue(target[key]) }));
  if (hasPosition(old) && (old.lat !== target.lat || old.lon !== target.lon)) rows.push({ key: 'position', was: position(old), now: position(target) });
  for (const key of Object.keys(old)) {
    if (!OWN.has(key) && !blank(old[key]) && !same(old[key], target[key])) {
      rows.push({ key, was: shownValue(old[key]), now: shownValue(target[key]) });
    }
  }
  return rows.map(row => ({ ...row, label: LOST_LABELS[row.key] ?? row.key }));
}

// The Strict version has only the cross-country hours.
// An airport with no position gives no distance.
const facts = ({ distance, isXc, xc, xcUnknown }) => (
  { distance: Number.isFinite(distance) ? distance : null, isXc: isXc ?? xc > 0, xcUnknown });

const tenth = distance => (distance === null ? null : Math.round(distance * 10));

// What renaming the airport `oldId` to `target` will change, or {problem}. `target` is an airport of the book, or a
// record to add to it.
export function renamePlan(book, oldId, target, now = new Date()) {
  const old = book.airports.find(a => a.id === oldId);
  const problem = refusal(book, old, target);
  if (problem) return { problem };
  const { book: next, record, gains, moved, before, ordinary } = applied(book, old, target, now);

  const loggedAs = new Set();
  // Those at either end of a flight, from which the airport can be added again.
  const ends = new Set();
  let flights = 0;
  for (const flight of book.flights) {
    const used = codesOf(flight).filter(code => findAirport(book.airports, code) === old);
    if (!used.length) continue;
    flights += 1;
    for (const code of used) loggedAs.add(code);
    for (const code of [flight.from, flight.to]) if (used.includes(code)) ends.add(code);
  }
  const lostCodes = [...loggedAs].filter(code => findAirport(next.airports, code)?.id !== record.id);
  if (lostCodes.length) {
    return {
      problem: `Flights logged as ${lostCodes.join(', ')} would no longer find the airport, so it cannot be renamed `
        + `to ${record.code}.`,
    };
  }

  const changed = book.flights.flatMap(flight => {
    const [was, is] = [book, next].map(one => facts(derive(flight, one)));
    if (tenth(was.distance) === tenth(is.distance) && was.isXc === is.isXc && was.xcUnknown === is.xcUnknown) return [];
    const { id, date, from, to, total, simTime } = flight;
    return [{ id, date, from, to, total, simTime, was, now: is }];
  });
  return {
    old, target: record, added: !book.airports.some(a => a.id === record.id), gains, moved, before, ordinary, flights,
    loggedAs: [...loggedAs].sort(), ends: [...ends].sort(), changed, lost: lostWith(old, record),
  };
}

export function renameAirport(book, oldId, target, now = new Date()) {
  const old = book.airports.find(a => a.id === oldId);
  const { problem } = renamePlan(book, oldId, target, now);
  if (problem) throw new Error(problem);
  return applied(book, old, target, now).book;
}
