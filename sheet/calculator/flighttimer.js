// The flight timer in the Timers pop-up: its figures, the button for the next step, and its times.

import {
  STEPS, readStamps, nextStep, advance, skip, undo, phase, edit, durations, problems, estimates, taxiTimes,
  typical, hm, tenths, logOf,
} from './math/flight.js';
import { readZone, toZone, zoneName } from '../js/zones.js';
import { dateText } from '../js/view.js';
import { el } from '../js/ui/dom.js';

const ID = 'flighttimer';
// The taxi times of earlier timed flights on this device, {out, in} in minutes. Clear all leaves them.
const TAXI = 'flightlog:flighttimer:taxi';
const KEPT = 20;
// A second tap this soon after one that moved a step is taken for the same tap.
const AGAIN = 1500;
const storage = () => window.localStorage;
const iso = at => new Date(at).toISOString();

function history() {
  try {
    return JSON.parse(storage().getItem(TAXI));
  } catch {
    return null;
  }
}

// Called as a flight's times are cleared.
export function rememberTaxi(stamps) {
  const found = taxiTimes(stamps);
  const before = history();
  const next = Object.fromEntries(['out', 'in'].map(name => [name, [
    ...(Array.isArray(before?.[name]) ? before[name] : []), ...name in found ? [found[name]] : [],
  ].slice(-KEPT)]));
  try {
    storage().setItem(TAXI, JSON.stringify(next));
  } catch {
    // Without it the guesses stay at their usual figures.
  }
}

// `takeUp` reads what another tab has stored before a change is made to it. `onLog` puts the times on a new
// flight, and may give back why it could not; without it, as on the calculator's own page, the pilot is told
// where to do that. `app` is the app's address.
export function createFlightFace({ state, takeUp, update, onLog, app }) {
  const held = () => readStamps(state.held(ID));
  const store = stamps => state.hold(ID, Object.keys(stamps).length ? JSON.stringify(stamps) : null);
  const clockAt = at => toZone(iso(at), readZone(storage)).hhmm;
  const said = el('p', { class: 'note', role: 'status' });
  const refused = el('p', { class: 'warning', role: 'alert' });
  const wrong = el('div', { role: 'alert' });

  const figure = (id, label) => {
    const value = el('dd', { class: 'flight-figure', 'data-figure': id });
    const hours = el('dd', { class: 'flight-hours' });
    return { value, hours, node: el('div', {}, el('dt', {}, label), value, hours) };
  };
  const block = figure('block', 'Block');
  const air = figure('airborne', 'Airborne');

  function change(make) {
    takeUp();
    const next = make(held());
    refused.textContent = next.problem ?? '';
    if (next.stamps) store(next.stamps);
    update();
    return next;
  }

  const button = (action, words, cls = 'button') => el('button', { type: 'button', class: cls, 'data-action': action }, words);
  const phaseName = el('strong', {});
  const main = button('flight-next', '', 'button primary flight-next');
  const passOver = button('flight-skip', '');
  const shutNow = button('flight-shutdown', 'Shutdown');
  const back = button('flight-undo', '');

  // One tap moves one step: a second one straight after, or a key held down, is not another.
  let moved = -Infinity;
  let undone = -Infinity;
  function move(make, words) {
    if (performance.now() - moved < AGAIN) return;
    takeUp();
    const before = held();
    const next = make(before);
    if (next === before) return;
    moved = performance.now();
    refused.textContent = '';
    store(next);
    said.textContent = words(before, next);
    update();
  }
  const stamped = key => `${STEPS.find(s => s.key === key).label} at`;
  main.addEventListener('click', () => {
    const { key } = nextStep(held()) ?? {};
    if (key) move(before => advance(before, Date.now()), (_, next) => `${stamped(key)} ${clockAt(next[key])}.`);
  });
  shutNow.addEventListener('click', () => move(before => advance(before, Date.now(), 'shutdown'),
    (_, next) => `${stamped('shutdown')} ${clockAt(next.shutdown)}.`));
  passOver.addEventListener('click', () => move(skip, before => (
    `${nextStep(before).label} skipped. Type its time below if you have it.`)));
  back.addEventListener('click', () => {
    if (performance.now() - undone < AGAIN) return;
    takeUp();
    const found = undo(held());
    if (!found.step) return;
    undone = performance.now();
    moved = -Infinity;
    refused.textContent = '';
    store(found.stamps);
    said.textContent = found.at === undefined ? `Skip of ${found.step.label} undone.`
      : `${found.step.label} at ${clockAt(found.at)} undone.`;
    update();
  });
  for (const node of [main, passOver, shutNow, back]) {
    node.addEventListener('keydown', event => {
      if (event.repeat && event.key === 'Enter') event.preventDefault();
    });
  }

  const rows = STEPS.map(({ key, label }) => {
    const words = el('span', {});
    const input = el('input', {
      type: 'text', id: `${ID}-${key}`, autocomplete: 'off', inputmode: 'numeric', maxlength: '5',
    });
    const on = el('p', { class: 'on-date' });
    input.addEventListener('change', () => {
      const next = change(before => edit(before, key, input.value, readZone(storage), Date.now()));
      // Still focused after Enter, so painting leaves it alone.
      const at = held()[key];
      if (!next.problem) input.value = at === undefined ? '' : clockAt(at);
    });
    return { key, label, words, input, on, node: el('div', { class: 'flight-step' }, el('label', { class: 'field' }, words, input), on) };
  });

  const log = onLog && button('log-flight', 'Log this flight', 'button primary');
  const logNote = el('p', { class: 'note' });
  log?.addEventListener('click', async () => {
    takeUp();
    update();
    const stamps = held();
    if (log.disabled) return;
    const why = await onLog({ ...logOf(stamps), stamps: state.held(ID) });
    refused.textContent = why ?? '';
  });
  const reset = button(`reset-${ID}`, 'Reset');
  reset.addEventListener('click', () => {
    if (!window.confirm('Clear all the flight timer’s times? They cannot be brought back.')) return;
    takeUp();
    rememberTaxi(held());
    store({});
    moved = -Infinity;
    said.textContent = 'The flight timer is cleared.';
    refused.textContent = '';
    update();
  });

  // Text is changed only when it differs, so that it is not read out again.
  const write = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };

  function paint() {
    const stamps = held();
    const zone = readZone(storage);
    const now = Date.now();
    const taxi = typical(history());
    const guess = estimates(stamps, taxi, now);
    const found = durations(stamps, now);
    const guessed = Object.keys(guess).length > 0;
    const worked = guessed ? durations({ ...stamps, ...guess }, now).airborne : found.airborne;
    const about = guessed && worked ? '≈' : '';
    write(block.value, found.block?.text ?? '–');
    write(block.hours, found.block ? `${found.block.hours} h${found.block.running ? ', running' : ''}` : '');
    write(air.value, worked ? `${about}${worked.text}` : '–');
    write(air.hours, worked ? `${about}${worked.hours} h${about ? ', estimated' : ''}${worked.running ? ', running' : ''}` : '');

    const next = nextStep(stamps);
    write(phaseName, phase(stamps));
    write(main, next?.label ?? 'Flight done');
    // Not disabled, which would take the focus from it.
    main.setAttribute('aria-disabled', String(!next));
    passOver.hidden = !next?.skips;
    if (next?.skips) write(passOver, `Skip ${next.label.toLowerCase()}`);
    shutNow.hidden = next?.key !== 'landing';
    const last = undo(stamps).step;
    back.hidden = !last;
    if (last) write(back, `Undo ${last.label.toLowerCase()}`);

    for (const { key, label, words, input, on } of rows) {
      const at = stamps[key];
      const shown = at === undefined ? null : toZone(iso(at), zone);
      const about = guess[key] === undefined ? null : toZone(iso(guess[key]), zone);
      write(words, `${label} time (${zoneName(zone)})`);
      if (document.activeElement !== input && input.value !== (shown?.hhmm ?? '')) input.value = shown?.hhmm ?? '';
      input.placeholder = about ? `≈${about.hhmm}` : 'HH:MM';
      const from = key === 'takeoff' ? 'out' : 'in';
      const basis = !about ? '' : taxi.measured[from] ? `your usual ${taxi[from]} min taxi ${from}`
        : `${taxi[from]} min taxi ${from} assumed`;
      write(on, shown ? `On ${dateText(shown.date)}`
        : about ? `≈ ${about.hhmm}, estimated (${basis}). Not logged. Type the real time to replace it.` : '');
    }
    const bad = problems(stamps, now);
    if (wrong.dataset.shown !== bad.join('\n')) {
      wrong.dataset.shown = bad.join('\n');
      wrong.replaceChildren(...bad.map(text => el('p', { class: 'warning' }, text)));
    }
    const any = STEPS.some(s => stamps[s.key] !== undefined);
    reset.disabled = !Object.keys(stamps).length;
    if (!log) return;
    log.disabled = !any || bad.length > 0;
    write(logNote, !any ? '' : `${logOf(stamps).total ? 'Total hours will be the block time.'
      : 'Total hours is left as it is: it needs both Engine start and Shutdown.'}${guessed ? ' Estimates are not logged.' : ''}`);
  }

  return {
    // The figures, then the buttons and times.
    node: el('div', {}, el('dl', { class: 'flight-figures' }, block.node, air.node), wrong,
      el('p', { class: 'flight-phase' }, 'Phase: ', phaseName),
      main, el('div', { class: 'calc-clock-buttons' }, passOver, shutNow, back), said, refused,
      rows.map(row => row.node),
      onLog ? el('div', {}, el('div', { class: 'calc-clock-buttons' }, log), logNote)
        : el('p', { class: 'note' }, 'To log this flight, open the Flight timer in Flightlog. ',
          el('a', { href: app }, 'Open Flightlog')),
      el('div', { class: 'calc-clock-buttons' }, reset)),
    paint,
  };
}
