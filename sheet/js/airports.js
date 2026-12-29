// The public airport list: rows of [code, name, state, lat, lon]. No DOM or storage. The list is
// optional, and it never changes what the book holds.

import { findAirport, isUS, kForm } from './model.js';

const isText = value => typeof value === 'string';

export function parseList(data) {
  if (!Array.isArray(data)) return [];
  return data.filter(row => Array.isArray(row) && row.slice(0, 3).every(isText) && row[0] !== ''
    && Number.isFinite(row[3]) && Math.abs(row[3]) <= 90 && Number.isFinite(row[4]) && Math.abs(row[4]) <= 180)
    .map(([code, name, state, lat, lon]) => ({ code, name, state, lat, lon }));
}

// All of the list is in the US, so any of its codes may be written with a K.
export const findListed = (list, code) => (
  list.find(a => a.code === code) ?? list.find(a => a.code === kForm(code)));

// What the book gets, under the importer's ID.
export const listedRecord = ({ code, name, state, lat, lon }) => (
  { id: `ap:${code}`, code, name, state, lat, lon, aliases: [] });

// The same for a book, or for the airports known on a form, in which an airport abroad may have the code
// already, as MAN: then this one goes in as KMAN.
export function listedFor(airports, listed) {
  const long = listed.code.length === 3 && findAirport(airports, listed.code) ? kForm(listed.code) : null;
  return listedRecord(long && !findAirport(airports, long) ? { ...listed, code: long } : listed);
}

// For the New airport form: the listed airport that the typed code names, or null if there is none or the logbook
// has the code.
export function listedChoice(airports, list, typed) {
  const wanted = String(typed ?? '').replace(/\s+/g, '').toUpperCase();
  if (!wanted || findAirport(airports, wanted)) return null;
  const found = findListed(list, wanted);
  return found ? listedFor(airports, found) : null;
}

// What that form's boxes should hold. `values` are what they hold, `filled` what was put there from the list before,
// `record` the listed airport now named, or null. Only an empty box, or one still as it was filled, is changed.
export function fillListed(values, filled, record) {
  const next = { ...values };
  const put = {};
  for (const keys of [['name'], ['state'], ['lat', 'lon']]) {
    if (!keys.every(key => values[key] === '' || values[key] === filled[key])) continue;
    for (const key of keys) {
      next[key] = record ? String(record[key]) : '';
      if (record) put[key] = next[key];
    }
  }
  return { values: next, filled: put };
}

// Codes to offer for what has been typed: the book's airports, then the list's others. Each value
// begins with the typed text, or the browser would not show it.
export function suggest(own, list, typed, limit = 20) {
  const prefix = String(typed ?? '').replace(/\s+/g, '').toUpperCase();
  const option = airport => {
    const codes = [airport.code, ...(airport.aliases ?? [])];
    const value = [...codes, ...(isUS(airport) ? codes.map(kForm) : [])].find(c => c?.startsWith(prefix));
    return value && { value, label: airport.name ?? '' };
  };
  if (!prefix) return own.map(a => ({ value: a.code, label: a.name ?? '' }));
  const found = own.map(option).filter(Boolean);
  // One letter would match thousands.
  if (prefix.length >= 2) {
    for (const airport of list) {
      if (found.length >= limit) break;
      const match = option(airport);
      if (match && !findAirport(own, match.value)) found.push(match);
    }
  }
  return found.slice(0, limit);
}

// Returns a function that resolves to the list, or to an empty one if there is none to be had.
// A failure is not remembered.
export function listLoader(fetchFile) {
  let loaded = null;
  return async () => {
    if (loaded) return loaded;
    try {
      const response = await fetchFile('data/airports.json');
      if (!response.ok) return [];
      loaded = parseList(await response.json());
      return loaded;
    } catch {
      return [];
    }
  };
}
