// The converter page: reads the three chosen files, shows what they hold, and saves the logbook.

import { convert, decode } from './convert.js';
import { el } from '../js/ui/dom.js';
import { report8710View } from '../js/view.js';
import { saveBook } from '../js/files.js';

const NAMES = ['logbook', 'airports', 'planes'];
const inputs = NAMES.map(name => document.getElementById(name));
const result = document.getElementById('result');

// A slow read of files since replaced must not be shown.
let latest = 0;

const section = (title, ...children) => el('section', { class: 'pilot' }, el('h2', {}, title), children);

const table = (heads, rows) => el('table', {},
  el('thead', {}, el('tr', {}, heads.map(head => el('th', { scope: 'col' }, head)))),
  el('tbody', {}, rows.map(row => el('tr', {}, row.map(cell => el('td', {}, cell))))));

function show({ book, counts, doubtful, blockers, warnings }) {
  const report = report8710View(book);
  const status = el('p', { role: 'status' });
  const save = el('button', {
    type: 'button', class: 'button primary', disabled: blockers.length > 0,
    onclick: async () => {
      try {
        await saveBook(book, null, globalThis, 'logbook-converted.json');
        status.textContent = 'Downloaded as logbook-converted.json. In Flightlog, open it with “Open a file on this device”.';
      } catch (error) {
        status.textContent = `Not saved: ${error.message}`;
      }
    },
  }, 'Save Flightlog file');

  result.replaceChildren(
    section('What was read',
      el('p', {}, `Flights: ${counts.flights}. Aircraft: ${counts.aircraft}. Airports: ${counts.airports}. `
        + `People: ${counts.people}.`),
      blockers.length > 0 && el('div', { class: 'warning', role: 'alert' },
        el('p', {}, 'Nothing can be saved until these are fixed in the files:'),
        el('ul', {}, blockers.map(text => el('li', {}, text)))),
      warnings.map(text => el('p', { class: 'warning' }, text)),
      save, status),
    section('8710 record of pilot time',
      blockers.length > 0 && el('p', { class: 'warning' }, 'Incomplete until the problems above are fixed.'),
      report.warnings.map(text => el('p', { class: 'warning' }, text)),
      table(['', 'Airplanes', 'Sim or device'], report.columns.map(c => [c.label, c.airplanes, c.device]))),
    section(`Doubtful rows (${doubtful.length})`,
      doubtful.length
        ? table(['Flight', 'Date', 'Route', 'Problem'], doubtful.map(d => [d.flight, d.date, d.route, d.reason]))
        : el('p', {}, 'None found.')),
  );
}

async function update() {
  latest += 1;
  const run = latest;
  result.replaceChildren();
  const files = inputs.map(input => input.files[0]);
  if (!files.every(Boolean)) return;
  try {
    const texts = await Promise.all(files.map(async file => decode(await file.arrayBuffer())));
    if (run !== latest) return;
    show(convert(Object.fromEntries(NAMES.map((name, i) => [name, texts[i]]))));
  } catch (error) {
    if (run === latest) result.replaceChildren(el('p', { class: 'warning', role: 'alert' }, error.message));
  }
}

for (const input of inputs) input.addEventListener('change', update);
// A reload can keep the chosen files.
update();
