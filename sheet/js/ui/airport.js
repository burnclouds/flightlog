// The airport forms: a new one, typed with coordinates copied from AirNav, or an edit of one there.

import { el, field, textInput, ask } from './dom.js';
import { parseLatLon } from '../model.js';
import { code, makeAirport, airportEdit, aliasText } from '../flightform.js';
import { listLoader, listedChoice, fillListed } from '../airports.js';
import { matchAirports } from '../search.js';
import { searchBox } from './searchbox.js';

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
    aliases: textInput('aliases', { class: 'code', autocapitalize: 'characters' }),
  };
  for (const [key, input] of Object.entries(inputs)) input.value = String(record[key] ?? '');
  inputs.aliases.value = aliasText(record.aliases);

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
      field('Other codes, such as PANC for ANC', inputs.aliases),
    ],
    pointAtCode,
    inputs,
    values: () => Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value])),
  };
}

// What another code is looked for in. The public list may still be loading when the window opens.
function lookIn(flights) {
  const context = { list: [], flights };
  airportList().then(list => { context.list = list; });
  return context;
}

// The code box of a new airport that is not for a flight: it offers the public list by code or name, and fills the
// boxes below from it.
function listedCode(airports, context) {
  let filled = {};
  let listed = null;
  const note = el('p', { class: 'note', role: 'status' });
  const box = searchBox({
    name: 'code', label: 'Code or name', free: true, attrs: { class: 'code', autocapitalize: 'characters' },
    options: query => (query.trim() ? matchAirports(airports, context.list, query) : []),
  });
  const follow = fields => {
    listed = listedChoice(airports, context.list, box.field.value);
    const made = fillListed(fields.values(), filled, listed);
    filled = made.filled;
    for (const key of ['name', 'state', 'lat', 'lon']) fields.inputs[key].value = made.values[key];
    note.textContent = listed ? `In the airport list: ${describeAirport(listed)}` : '';
  };
  return {
    node: el('div', { class: 'listed-code' }, box.node, note),
    field: box.field,
    follow,
    // The list's own code, as KORD is ORD there, unless the position has been changed since.
    code: ({ lat, lon }) => (listed && lat === String(listed.lat) && lon === String(listed.lon)
      ? listed.code : box.field.value),
    listReady: fields => {
      box.refresh();
      follow(fields);
    },
  };
}

// Resolves to the record, not yet in the book, to {existing} to be edited, or to null. `flights` are the book's.
// `fromList` offers the public list, where the flight form has not already done so.
export function askAirport(entered, airports, flights, { fromList = false } = {}) {
  const context = lookIn(flights);
  const codeBox = textInput('code', { class: 'code', autocapitalize: 'characters' });
  codeBox.value = entered;
  const search = fromList ? listedCode(airports, context) : null;
  const typed = () => (search ? search.field : codeBox).value;
  const fields = airportFields(() => code(typed()));
  codeBox.addEventListener('input', fields.pointAtCode);
  if (search) {
    search.field.addEventListener('input', () => {
      search.follow(fields);
      fields.pointAtCode();
    });
    airportList().then(() => search.listReady(fields));
  }
  return ask('New airport', [search ? search.node : field('Code', codeBox), ...fields.nodes], () => {
    const values = fields.values();
    return makeAirport({ code: search ? search.code(values) : codeBox.value, ...values }, airports, context);
  }, { offerEdit: true });
}

// Resolves to the changed values, {renamed: true} where the pilot says the airport was renamed, which `canRename`
// offers, or null. `airports` are the others, whose codes it cannot have.
export async function editAirport(record, airports, flights, { canRename = false } = {}) {
  const context = lookIn(flights);
  const fields = airportFields(() => record.code, record);
  // As the box itself holds it: a box drops line breaks.
  const start = { name: fields.values().name };
  const shown = JSON.stringify(fields.values());
  const unsaved = el('p', { class: 'warning', role: 'alert' });
  let renamed = false;
  const rename = canRename && el('div', { class: 'wide' }, el('button', {
    type: 'button', class: 'link', 'data-action': 'renamed-airport',
    onclick: event => {
      // Or what was typed here would be lost.
      if (JSON.stringify(fields.values()) !== shown) {
        unsaved.textContent = 'Keep or cancel your changes first, then press this again.';
        return;
      }
      renamed = true;
      event.target.closest('dialog').close();
    },
  }, 'This airport was renamed…'), unsaved);
  const made = await ask(`Edit ${record.code}`, [...fields.nodes, rename].filter(Boolean), () => {
    const edit = airportEdit(record, { ...fields.values(), start }, airports, context);
    return edit.problem ? edit : { record: edit.values, confirm: edit.confirm };
  }, { action: 'Keep changes' });
  return renamed ? { renamed } : made;
}
