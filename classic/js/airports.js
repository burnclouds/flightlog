// The public airport list: rows of [code, name, state, lat, lon]. No DOM or storage. The list is
// optional, and it never changes what the book holds.

import { findAirport, kForm } from './model.js';

const isText = value => typeof value === 'string';

export function parseList(data) {
  if (!Array.isArray(data)) return [];
  return data.filter(row => Array.isArray(row) && row.slice(0, 3).every(isText) && row[0] !== ''
    && Number.isFinite(row[3]) && Math.abs(row[3]) <= 90 && Number.isFinite(row[4]) && Math.abs(row[4]) <= 180)
    .map(([code, name, state, lat, lon]) => ({ code, name, state, lat, lon }));
}

export const findListed = (list, code) => findAirport(list, code);

// What the book gets, under the importer's ID.
export const listedRecord = ({ code, name, state, lat, lon }) => (
  { id: `ap:${code}`, code, name, state, lat, lon, aliases: [] });

// Codes to offer for what has been typed: the book's airports, then the list's others. Each value
// begins with the typed text, or the browser would not show it.
export function suggest(own, list, typed, limit = 20) {
  const prefix = String(typed ?? '').replace(/\s+/g, '').toUpperCase();
  const option = airport => {
    const codes = [airport.code, ...(airport.aliases ?? [])];
    const value = [...codes, ...codes.map(kForm)].find(c => c?.startsWith(prefix));
    return value && { value, label: airport.name ?? '' };
  };
  if (!prefix) return own.map(a => ({ value: a.code, label: a.name ?? '' }));
  const found = own.map(option).filter(Boolean);
  // One letter would match thousands.
  if (prefix.length >= 2) {
    for (const airport of list) {
      if (found.length >= limit) break;
      const match = option(airport);
      if (match && !findAirport(own, airport.code)) found.push(match);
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
