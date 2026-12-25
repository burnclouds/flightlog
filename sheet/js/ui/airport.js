// The airport forms: a new one, typed with coordinates copied from AirNav, or an edit of one there.

import { el, field, textInput, ask } from './dom.js';
import { parseLatLon } from '../model.js';
import { code, makeAirport, airportEdit } from '../flightform.js';
import { listLoader } from '../airports.js';

export const airportList = listLoader(url => fetch(url));

export const describeAirport = a => (
  `${[a.code, a.name, a.state].filter(Boolean).join(', ')} (${a.lat.toFixed(4)}, ${a.lon.toFixed(4)})`);

// The fields below the code, and a way to read them. `codeNow` says which airport AirNav shows.
function airportFields(codeNow, record = {}) {
  const inputs = {
    name: textInput('name'),
    state: textInput('state', { class: 'code', maxlength: 2 }),
    lat: textInput('lat'),
    lon: textInput('lon'),
  };
  for (const [key, input] of Object.entries(inputs)) input.value = String(record[key] ?? '');

  // A plain link: the app cannot read the page, and asks AirNav for nothing itself.
  const airnav = el('a', { class: 'airnav', target: '_blank', rel: 'noopener noreferrer' });
  const pointAtCode = () => {
    const id = codeNow();
    airnav.hidden = !id;
    airnav.href = `https://www.airnav.com/airport/${encodeURIComponent(id)}`;
    airnav.textContent = `Open ${id} on AirNav (new tab)`;
  };
  pointAtCode();

  const paste = el('textarea', { name: 'paste', rows: 2 });
  const read = el('p', { class: 'note', role: 'status' });
  // What the boxes held before the last readable paste, and what it put there.
  let before = null;
  paste.addEventListener('input', () => {
    const found = parseLatLon(paste.value);
    if (found) {
      const filled = [found.lat.toFixed(6), found.lon.toFixed(6)];
      before = { filled, was: before?.was ?? [inputs.lat.value, inputs.lon.value] };
      [inputs.lat.value, inputs.lon.value] = filled;
    } else if (before && inputs.lat.value === before.filled[0] && inputs.lon.value === before.filled[1]) {
      // An unreadable paste must not leave an earlier position looking like its own.
      [inputs.lat.value, inputs.lon.value] = before.was;
      before = null;
    }
    read.textContent = !paste.value ? '' : found ? 'Position read. Check it below.' : 'No position found in that text.';
  });

  return {
    nodes: [
      field('Name', inputs.name), field('State', inputs.state), airnav,
      el('div', {}, field('Paste the coordinates line', paste), read),
      field('Latitude, such as 39.53', inputs.lat), field('Longitude, west is negative', inputs.lon),
    ],
    pointAtCode,
    values: () => Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value])),
  };
}

// Resolves to the record, not yet in the book, to {existing} to be edited, or to null.
export function askAirport(entered, airports) {
  const codeBox = textInput('code', { class: 'code', autocapitalize: 'characters' });
  codeBox.value = entered;
  const fields = airportFields(() => code(codeBox.value));
  codeBox.addEventListener('input', fields.pointAtCode);
  return ask('New airport', [field('Code', codeBox), ...fields.nodes],
    () => makeAirport({ code: codeBox.value, ...fields.values() }, airports), { offerEdit: true });
}

// Resolves to the changed values, or null.
export function editAirport(record) {
  const fields = airportFields(() => record.code, record);
  // As the box itself holds it: a box drops line breaks.
  const start = { name: fields.values().name };
  return ask(`Edit ${record.code}`, fields.nodes, () => {
    const edit = airportEdit(record, { ...fields.values(), start });
    return edit.problem ? edit : { record: edit.values, confirm: edit.confirm };
  }, { action: 'Keep changes' });
}
