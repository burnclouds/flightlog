// The flights a currency item rests on, in a window over the Summary. Nothing here writes anything.

import { el } from './dom.js';
import { openFlightContext } from './flightcontext.js';
import { analysis } from '../currencyanalysis.js';

// The window has a step in the browser's history, so that a phone's Back shuts it and goes no further.
const MARK = 'currencyAnalysis';

let shown = null; // {box, done()}
let stepping = false; // a step back of our own is on its way

// The "Staying current" table, from staying() in currencyanalysis.js.
export function stayingTable({ rows, notes }) {
  return [
    el('table', { class: 'staying' },
      el('thead', {}, el('tr', {}, ['To be current', 'You still need to log'].map(title => el('th', { scope: 'col' }, title)))),
      el('tbody', {}, rows.map(({ when, what }) => el('tr', {}, el('th', { scope: 'row' }, when), el('td', {}, what))))),
    notes.map(note => el('p', { class: 'note' }, note)),
  ];
}

// Opens the analysis of a currency item that has a basis. `opener` carries data-analysis, by which focus is
// returned if the page was drawn again meanwhile.
export function openCurrencyWindow({ book, item, opener }) {
  if (shown || stepping) return;
  const found = analysis(book, item);
  const key = opener.getAttribute('data-analysis');

  const row = ({ flightId, lines, mark }) => {
    const content = [...lines.map((line, n) => el('span', { class: n ? '' : 'context-flight' }, line)),
      mark && el('strong', { class: 'analysis-mark' }, mark)];
    if (!flightId) return el('li', {}, el('span', { class: 'context-summary analysis-ipc' }, content));
    const button = el('button', {
      type: 'button', class: 'context-head', 'data-analysis-flight': flightId,
      onclick: () => openFlightContext({ book, flightId, opener: button }),
    }, el('span', { class: 'context-summary' }, content));
    return el('li', {}, button);
  };

  const close = (label, action) => el('button', {
    type: 'button', class: 'button', 'data-action': action, onclick: () => box.close(),
  }, label);
  const body = el('div', { class: 'drill-body' },
    el('p', { class: 'analysis-summary' }, found.summary),
    el('section', {}, el('h3', {}, 'Staying current'), stayingTable(found.staying)),
    found.sections.map(section => el('section', {},
      el('h3', {}, section.title), el('ul', { class: 'context-list' }, section.rows.map(row)))),
    found.sections.length > 0 && el('p', { class: 'note' }, 'Press a flight for its details and the flights around it.'),
    found.notes.map(note => el('p', { class: 'note' }, note)));
  const box = el('dialog', { class: 'drill-dialog analysis-dialog', 'aria-labelledby': 'analysis-title' },
    el('div', { class: 'drill-head' },
      el('div', { class: 'section-head' }, close('Back', 'analysis-back'),
        el('h2', { id: 'analysis-title', tabindex: '-1', autofocus: true }, found.title),
        close('Close', 'analysis-close'))),
    body);

  const done = () => {
    box.remove();
    const target = opener.isConnected ? opener : document.querySelector(`[data-analysis='${CSS.escape(key)}']`);
    target?.focus({ preventScroll: true });
  };
  const mine = { box, done };
  box.addEventListener('close', () => {
    if (shown !== mine) return;
    shown = null;
    if (history.state?.[MARK]) {
      stepping = true;
      history.back();
    }
    done();
  });
  history.pushState({ ...history.state, [MARK]: true }, '');
  shown = mine;
  document.body.append(box);
  box.showModal();
}

// Called on every step through the browser's history that the window of a flight did not take. True when the
// step was only about this window.
export function currencyStep(state) {
  if (stepping) {
    stepping = false;
    return true;
  }
  if (!shown || state?.[MARK]) return false;
  const { box, done } = shown;
  shown = null;
  box.close();
  done();
  return true;
}
