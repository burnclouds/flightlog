// The airport forms: a new one, typed with coordinates copied from AirNav, or an edit of one there.

import { el, field, textInput, ask } from './dom.js';
import { parseLatLon } from '../model.js';
import { code, makeAirport, airportEdit, aliasText } from '../flightform.js';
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
    values: () => Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value])),
  };
}

// What another code is looked for in. The public list may still be loading when the window opens.
function lookIn(flights) {
  const context = { list: [], flights };
  airportList().then(list => { context.list = list; });
  return context;
}

// Resolves to the record, not yet in the book, to {existing} to be edited, or to null. `flights` are the book's.
export function askAirport(entered, airports, flights) {
  const context = lookIn(flights);
  const codeBox = textInput('code', { class: 'code', autocapitalize: 'characters' });
  codeBox.value = entered;
  const fields = airportFields(() => code(codeBox.value));
  codeBox.addEventListener('input', fields.pointAtCode);
  return ask('New airport', [field('Code', codeBox), ...fields.nodes],
    () => makeAirport({ code: codeBox.value, ...fields.values() }, airports, context), { offerEdit: true });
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
