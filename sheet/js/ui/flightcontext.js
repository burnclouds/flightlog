// A flight and those around it, in a window over the page that lists them. Nothing here writes anything, and the page
// under it is not drawn again, so what is chosen there, its scroll and its focus stay as they were.

import { el } from './dom.js';
import { factGroup } from './facts.js';
import { dateText, detailFacts } from '../view.js';
import { readZone } from '../zones.js';
import { contextFlights, flightPeople } from '../flightcontext.js';

// The window has a step in the browser's history, so that a phone's Back shuts it and goes no further.
const MARK = 'flightContext';

let shown = null; // {box, done()}
let stepping = false; // a step back of our own is on its way

// `view()` is the book with what is chosen and not yet stored. `control(changed)` gives the nodes by which a person is
// chosen for the flight, and calls `changed` when one is; `onClose` is told when the window goes.
export function openFlightContext({ book, view = () => book, flightId, opener, control, onClose }) {
  if (shown || stepping) return;
  const flights = contextFlights(book, flightId);
  if (!flights.length) return;
  const tails = new Map(book.aircraft.map(a => [a.id, a.tail]));
  const zone = readZone(() => window.localStorage);
  const summaries = [];

  const summary = (flight, node) => {
    const people = flightPeople(book, view(), flight);
    // replaceChildren would write out a false.
    node.replaceChildren(...[
      el('span', { class: 'context-flight' }, [dateText(flight.date), tails.get(flight.aircraftId) ?? 'Unknown aircraft',
        `${flight.from || '?'} to ${flight.to || '?'}`].join(', ')),
      flight.id === flightId && el('span', { class: 'context-mark' }, 'This flight'),
      ...(people.length ? people.map(one => el('span', {}, `${one.role}: ${one.name}`, one.counts && `, ${one.counts}`,
        one.pending && el('strong', {}, ` (chosen, not yet stored: ${one.pending})`)))
        : [el('span', {}, 'Nobody named.')]),
      flight.notes && el('span', { class: 'context-remarks' }, `Remarks: ${flight.notes}`),
    ].filter(Boolean));
  };

  const item = flight => {
    const chosen = flight.id === flightId;
    const text = el('span', { class: 'context-summary' });
    const facts = el('div', { class: 'context-facts' });
    const toggle = open => {
      if (open && !facts.childElementCount) facts.append(...detailFacts(flight, book, zone).map(factGroup));
      facts.hidden = !open;
      head.setAttribute('aria-expanded', String(open));
    };
    const head = el('button', { type: 'button', class: 'context-head', onclick: () => toggle(facts.hidden) }, text);
    summaries.push(() => summary(flight, text));
    summary(flight, text);
    toggle(chosen);
    return el('li', { 'data-context-flight': flight.id, 'aria-current': chosen && 'true' }, head,
      chosen && control && el('div', { class: 'context-control' }, control(() => summaries.forEach(draw => draw()))),
      facts);
  };

  const items = flights.map(item);
  const close = (label, action) => el('button', {
    type: 'button', class: 'button', 'data-action': action, onclick: () => box.close(),
  }, label);
  const body = el('div', { class: 'drill-body' },
    el('p', { class: 'note' }, 'The latest first. Press a flight for all its details. Nothing here changes your flights.'),
    el('ul', { class: 'context-list' }, items));
  const box = el('dialog', { class: 'drill-dialog context-dialog', 'aria-labelledby': 'context-title' },
    el('div', { class: 'drill-head' },
      el('div', { class: 'section-head' }, close('Back', 'context-back'),
        el('h2', { id: 'context-title', tabindex: '-1', autofocus: true }, 'Flight in context'),
        close('Close', 'context-close'))),
    body);

  const done = () => {
    box.remove();
    onClose?.();
    const target = opener?.isConnected ? opener : document.querySelector(`[data-context='${CSS.escape(flightId)}']`);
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
  // From the flight above the chosen one, so that it shows there are others.
  const at = items[Math.max(0, flights.findIndex(f => f.id === flightId) - 1)];
  body.scrollTop = at.offsetTop - body.offsetTop;
}

// Called first on every step through the browser's history. True when the step was only about this window.
export function contextStep() {
  if (stepping) {
    stepping = false;
    return true;
  }
  if (!shown) return false;
  const { box, done } = shown;
  shown = null;
  box.close();
  done();
  return true;
}
