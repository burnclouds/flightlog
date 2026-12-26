// What a search box offers for what has been typed. No DOM or storage, and nothing is changed.

import { findAirport, isUS, kForm } from './model.js';
import { listedFor } from './airports.js';

const squeeze = text => String(text ?? '').replace(/\s+/g, '').toUpperCase();
const words = text => String(text ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
const compare = (a, b) => String(a ?? '').localeCompare(String(b ?? ''));

// Exact tail first, then a tail that begins with the text, then the text anywhere in the tail or model.
export function matchAircraft(aircraft, query) {
  const wanted = squeeze(query);
  const rank = ({ tail, model }) => {
    const short = squeeze(tail);
    if (!wanted || short === wanted) return 0;
    if (short.startsWith(wanted)) return 1;
    return short.includes(wanted) || squeeze(model).includes(wanted) ? 2 : null;
  };
  return aircraft.map(record => ({ record, rank: rank(record) }))
    .filter(found => found.rank !== null)
    .sort((a, b) => a.rank - b.rank || compare(a.record.tail, b.record.tail))
    .map(found => found.record);
}

// The aircraft the text names: '' for no text, null unless it is exactly one. Never a guess.
export function resolveAircraft(aircraft, text) {
  const wanted = words(text);
  if (!wanted) return '';
  const found = aircraft.filter(({ tail, model }) => (
    words(tail) === wanted || (model && words(`${tail} · ${model}`) === wanted)));
  return found.length === 1 ? found[0].id : null;
}

// The value of text typed into a box that held `choice`, {value, text}: what `resolve` makes of it. The text of a
// choice that `offered()` does not have, as of an aircraft not in the logbook, names nothing, and gives that value
// back. The text of one it has is resolved like any other, or two that are written alike would be guessed between.
export function typedValue(text, choice, offered, resolve) {
  if (choice && text === choice.text && !offered().some(one => one.value === choice.value)) return choice.value;
  return resolve(text);
}

// 0 for an exact code or alias, 1 for the start of one, 2 for part of the name, null for none.
const rankAirport = (forms, name, code, part) => {
  if (forms.includes(code)) return 0;
  if (forms.some(form => form.startsWith(code))) return 1;
  return words(name).includes(part) ? 2 : null;
};

const formsOf = airport => {
  const codes = [airport.code, ...(airport.aliases ?? [])].filter(Boolean);
  return [...codes, ...(isUS(airport) ? codes.map(kForm).filter(Boolean) : [])];
};

// The code to put in the box: the one that matched, and the airport's own for a name.
const matched = (forms, rank, code) => {
  if (rank === 0) return forms.filter(form => form === code);
  if (rank === 1) return forms.filter(form => form.startsWith(code));
  return forms;
};

// Airports as { value, label }, the logbook's (`own`) before the list's within each rank. The list is
// searched from two characters. With no text, all of the logbook's by code.
export function matchAirports(own, list, query, limit = 20) {
  const code = squeeze(query);
  if (!code) {
    return [...own].sort((a, b) => compare(a.code, b.code))
      .map(a => ({ value: a.code, label: a.name ?? '' }));
  }
  const part = words(query);
  const found = [];
  const search = (airports, listed) => {
    for (const airport of airports) {
      const forms = formsOf(airport);
      let rank = rankAirport(forms, airport.name, code, part);
      // The code typed may be another logbook airport's, as MAN is when this one is KMAN.
      if (rank === 0 && !listed && findAirport(own, code) !== airport) rank = 1;
      if (rank !== null) found.push({ airport, forms, rank, listed });
    }
  };
  search(own, false);
  if (code.length >= 2) search(list ?? [], true);
  found.sort((a, b) => a.rank - b.rank || a.listed - b.listed || compare(a.airport.code, b.airport.code));

  const offered = [];
  for (const { airport, forms, rank, listed } of found) {
    if (offered.length >= limit) break;
    let values = matched(forms, rank, code);
    if (!listed) {
      // Only a code that leads back to this airport.
      values = values.filter(form => findAirport(own, form) === airport);
      if (!values.length) values = [airport.code];
    } else {
      // A form the logbook has is another airport there, or this one already. An airport abroad with the
      // code, as MAN, leaves the K form for this one.
      const free = form => !findAirport(own, form);
      const usual = listedFor(own, airport).code;
      if (!free(usual)) continue;
      values = rank === 2 ? [usual] : [...values.filter(free), usual];
    }
    offered.push({ value: values[0], label: airport.name ?? '' });
  }
  return offered;
}
