// The Summary page: currency, totals, and what the pilot holds.

import { currency } from '../currency.js';
import { cardLine } from '../currencyanalysis.js';
import { openCurrencyWindow } from './currencywindow.js';
import { el, dialog } from './dom.js';
import { changeRecord, newRecord } from './records.js';
import { searchBox, aircraftBox } from './searchbox.js';
import { matchAirports } from '../search.js';
import { findAirport } from '../model.js';
import {
  STATUS, FIGURE_GROUPS, figures, shownFigure, leftOutWarning, untilText, dateText, formatList, parseList, applyEdits, soloNote,
  untypedSoloNote, lastCurrentFact,
} from '../view.js';

const LISTS = [['certificates', 'Certificates'], ['ratings', 'Ratings'], ['endorsements', 'Endorsements']];
const DATES = [
  ['birthDate', 'Birth date'], ['medicalDate', 'Medical exam date'], ['flightReviewDate', 'Last flight review'],
  ['ipcDate', 'Last IPC'],
  ['cfiExpires', 'CFI recent experience: current through'], ['cfiRenewedDate', 'Last CFI renewal'],
];
const RENEWED_HOW = [
  'Refresher course (FIRC)', 'Practical test or added instructor rating', 'Student pass rate',
  'Checking or airline instructing role', 'Military check', 'FAA proficiency program', 'Other / first issue',
];

// A button that shows the flights a currency item rests on.
const analysisButton = (ctx, item, key, attrs, text) => el('button', {
  type: 'button', class: 'link', 'data-analysis': key, ...attrs,
  onclick: event => openCurrencyWindow({ book: ctx.book, item, opener: event.currentTarget }),
}, text);

function lamp(ctx, item) {
  const { symbol, word } = STATUS[item.status];
  const line = cardLine(item);
  return el('li', { class: `lamp lamp-${item.status}${item.basis ? ' lamp-opens' : ''}` },
    el('div', { class: 'lamp-light' },
      el('span', { class: 'lamp-symbol', 'aria-hidden': 'true' }, symbol),
      el('span', { class: 'lamp-word' }, word)),
    el('div', { class: 'lamp-text' },
      el('h3', {}, item.basis ? analysisButton(ctx, item, item.key, {}, item.label) : item.label),
      item.until && el('p', { class: 'lamp-until' }, untilText(item)),
      [item.note, item.device].filter(Boolean).map(text => el('p', { class: 'lamp-detail' }, text))),
    // Across the whole card, where it has room to stay short.
    line && el('p', { class: 'lamp-need' }, line));
}

function leftOut(book, also) {
  const text = leftOutWarning(book);
  return text && el('p', { class: 'warning left-out' }, `${text} ${also}`);
}

function currencyPanel(ctx) {
  return el('section', { class: 'panel', 'aria-labelledby': 'currency-title' },
    el('h2', { id: 'currency-title' }, 'Currency'),
    el('p', { class: 'panel-date' }, `As of ${dateText(ctx.today)}`),
    leftOut(ctx.book, 'This affects currency and the aircraft totals.'),
    el('ul', { class: 'lamps' }, currency(ctx.book, ctx.today).map(item => lamp(ctx, item))),
    el('p', { class: 'all-link' }, el('button', {
      type: 'button', class: 'link', 'data-action': 'all-currency', onclick: () => ctx.go('currency'),
    }, 'All currency')));
}

function figureButton(f, ctx, cls) {
  return el('button', {
    type: 'button', class: cls, 'data-figure': f.key,
    onclick: () => ctx.go('flights', { figure: f.key }),
  }, el('span', { class: 'figure-label' }, f.label), el('span', { class: 'figure-value' }, f.text));
}

function totalsPage(ctx) {
  const byKey = new Map(figures(ctx.book).map(f => [f.key, f]));
  const total = byKey.get('total');
  const waiting = byKey.get('xcUnknownLegs');
  const solo = soloNote(ctx.book);
  const untyped = untypedSoloNote(ctx.book);
  return el('section', { class: 'ledger', 'aria-labelledby': 'totals-title' },
    el('h2', { id: 'totals-title' }, 'Totals'),
    figureButton(total, ctx, 'grand-total'),
    leftOut(ctx.book, 'They still count in total time, but this affects currency and the aircraft totals.'),
    total.prior && el('p', { class: 'note' },
      `Includes ${total.prior} h of prior experience, which has no flights to list.`),
    solo && el('p', { class: 'warning solo-note' }, `${solo} `,
      el('button', { type: 'button', class: 'link', onclick: () => editProfile(ctx) }, 'Edit profile and dates')),
    untyped && el('p', { class: 'note untyped-solo' }, untyped),
    waiting.value > 0 && el('p', { class: 'warning' },
      `${waiting.text} ${waiting.value === 1 ? 'leg is' : 'legs are'} waiting on an unknown airport, `
      + 'so cross-country time may be short. ',
      el('button', { type: 'button', class: 'link', onclick: () => ctx.go('flights', { figure: 'xcUnknownLegs' }) },
        'Show them')),
    el('div', { class: 'ledger-groups' }, FIGURE_GROUPS.map(group => el('div', { class: 'ledger-group' },
      el('h3', {}, group.title),
      group.figures.map(f => byKey.get(f.key))
        .filter(f => f.key !== 'xcUnknownLegs' && shownFigure(f))
        .map(f => figureButton(f, ctx, 'figure'))))));
}

function pilotSection(ctx) {
  const { pilot, aircraft } = ctx.book;
  const facts = [
    ...DATES.map(([key, label]) => [label, dateText(pilot[key])]),
    ['How renewed', pilot.cfiRenewedHow ?? ''],
    ['Medical class', pilot.medicalClass ?? ''],
    ...aircraft.filter(a => a.category !== 'SIM').flatMap(a => [
      [`${a.tail} annual`, dateText(a.annualDate)], [`${a.tail} IFR certification`, dateText(a.ifrCertDate)],
    ]).filter(([, value]) => value),
  ];
  // Worked out from the flights, so no field in the form. After the last IPC.
  const instrument = currency(ctx.book, ctx.today).find(item => item.key === 'instrument');
  const last = lastCurrentFact(pilot, instrument);
  const open = analysisButton(ctx, instrument, 'instrument-row',
    { 'aria-label': `${last.value}: show what instrument currency rests on` }, last.value);
  facts.splice(DATES.findIndex(([key]) => key === 'ipcDate') + 1, 0, [last.label, open, last.notes]);
  return el('section', { class: 'pilot', 'aria-labelledby': 'pilot-title' },
    el('div', { class: 'section-head' },
      el('h2', { id: 'pilot-title' }, 'Certificates, ratings and endorsements'),
      el('button', { type: 'button', class: 'button', 'data-action': 'edit-profile', onclick: () => editProfile(ctx) },
        'Edit profile and dates')),
    el('div', { class: 'holdings' }, LISTS.map(([key, label]) => {
      const entries = Object.keys(pilot[key] ?? {}).length ? formatList(pilot[key]).split('\n') : [];
      return el('div', {},
        el('h3', {}, label),
        entries.length ? el('ul', {}, entries.map(line => el('li', {}, line)))
          : el('p', { class: 'note' }, `None listed. Use Edit to add your ${label.toLowerCase()}.`));
    })),
    el('dl', { class: 'facts' }, facts.map(([label, value, notes = []]) => el('div', notes.length ? { class: 'noted' } : {},
      el('dt', {}, label), el('dd', {}, value || 'Not entered'),
      notes.map(note => el('dd', { class: 'note' }, note))))));
}

// Fields remember how they started, so that only what the pilot changes is written.
function field(label, control, start) {
  control.value = start;
  return { control, start: control.value, node: el('label', { class: 'field' }, el('span', {}, label), control) };
}

async function editProfile(ctx) {
  const from = ctx.book;
  const { pilot, aircraft } = from;
  const pilotFields = DATES.map(([key, label]) => [key, field(label, el('input', { type: 'date', name: key }), pilot[key] ?? '')]);

  const classes = ['', '1', '2', '3', 'BasicMed'];
  if (!classes.includes(pilot.medicalClass ?? '')) classes.push(pilot.medicalClass);
  pilotFields.splice(2, 0, ['medicalClass', field('Medical class',
    el('select', { name: 'medicalClass' }, classes.map(c => el('option', { value: c }, c || 'Not entered'))),
    pilot.medicalClass ?? '')]);

  // After the dates, so that it sits beside the last renewal. A value not in the list stays a choice.
  const hows = ['', ...RENEWED_HOW];
  if (!hows.includes(pilot.cfiRenewedHow ?? '')) hows.push(pilot.cfiRenewedHow);
  pilotFields.push(['cfiRenewedHow', field('How renewed',
    el('select', { name: 'cfiRenewedHow' }, hows.map(h => el('option', { value: h }, h || 'Not entered'))),
    pilot.cfiRenewedHow ?? '')]);

  const listFields = LISTS.map(([key, label]) => [key, field(`${label}, one per line as “name: date or note”`,
    el('textarea', { name: key, rows: 3 }), formatList(pilot[key]))]);

  const planes = aircraft.filter(a => a.category !== 'SIM').map(a => [a, [
    ['annualDate', field('Annual', el('input', { type: 'date', name: `annualDate:${a.tail}` }), a.annualDate ?? '')],
    ['ifrCertDate', field('IFR certification', el('input', { type: 'date', name: `ifrCertDate:${a.tail}` }), a.ifrCertDate ?? '')],
  ]]);

  const problem = el('p', { class: 'warning', role: 'alert' });
  const changedIn = fields => Object.fromEntries(fields.filter(([, f]) => f.control.value !== f.start));
  const fail = (message, control) => {
    problem.textContent = message;
    control.focus();
    problem.scrollIntoView({ block: 'nearest' });
    return false;
  };
  let changes = null;
  const check = () => {
    // A half-typed date reads as blank, which would erase the stored one.
    const dates = [...pilotFields, ...planes.flatMap(([a, fields]) => fields.map(([key, f]) => [`${a.tail} ${key}`, f]))];
    const bad = dates.find(([, f]) => f.control.validity.badInput);
    if (bad) {
      const label = bad[1].node.querySelector('span').textContent;
      return fail(`${label}: the date is incomplete or does not exist. Finish it, or clear it.`, bad[1].control);
    }
    const edits = { pilot: {}, aircraft: {} };
    for (const [key, f] of Object.entries(changedIn(pilotFields))) edits.pilot[key] = f.control.value;
    for (const [key, f] of Object.entries(changedIn(listFields))) {
      const parsed = parseList(f.control.value, pilot[key]);
      if (parsed.problem) {
        return fail(`${parsed.problem} Give each line its own name.`, f.control);
      }
      edits.pilot[key] = parsed.value;
    }
    for (const [a, fields] of planes) {
      const values = Object.entries(changedIn(fields)).map(([key, f]) => [key, f.control.value]);
      if (values.length) edits.aircraft[a.id] = Object.fromEntries(values);
    }
    changes = edits;
    return true;
  };

  const body = [
    problem,
    el('div', { class: 'fields' }, pilotFields.map(([, f]) => f.node)),
    listFields.map(([, f]) => f.node),
    planes.map(([a, fields]) => el('fieldset', {},
      el('legend', {}, a.tail), el('div', { class: 'fields' }, fields.map(([, f]) => f.node)))),
  ];
  let refused = '';
  for (;;) {
    const answer = dialog({
      title: 'Profile and dates', body, actions: [['Cancel', null], ['Keep changes', 'ok', 'button primary']], check,
    });
    // Once the window is open, so that it is announced.
    problem.textContent = refused;
    if (!await answer) break;
    refused = 'The changes could not be stored on this device. Try again.';
    // Applied to the stored book as it is by then, not as it was when the form opened.
    const kept = await ctx.commit(latest => {
      try {
        return applyEdits(latest, changes, new Date(), { from });
      } catch (error) {
        refused = error.message;
        throw error;
      }
    });
    if (kept) return;
    // Not kept: the window comes back with all that was typed.
  }
  // Other tabs were not looked at while the form was open.
  await ctx.refresh();
}

const airportLabel = a => [a.code, a.name].filter(Boolean).join(' · ');

function airportPicker(ctx, value) {
  const airports = () => ctx.book.airports;
  const squeeze = text => text.replace(/\s+/g, '').toUpperCase();
  return searchBox({
    name: 'pick-airports', label: 'Airport', value,
    emptyText: 'No airport matches.', chooseText: 'Choose an airport from the list.',
    options: query => matchAirports(airports(), null, query).map(found => {
      const airport = findAirport(airports(), found.value);
      return { value: airport.id, label: airportLabel(airport) };
    }),
    // A whole code, or a whole line of the list.
    resolve: text => {
      if (!text.trim()) return '';
      const line = airports().filter(a => squeeze(airportLabel(a)) === squeeze(text));
      return (line.length === 1 ? line[0] : findAirport(airports(), squeeze(text)))?.id ?? null;
    },
    labelFor: id => {
      const found = airports().find(a => a.id === id);
      return found ? airportLabel(found) : `${id.replace(/^ap:/, '')} (not in the logbook)`;
    },
  });
}

// The record last added here, which its box then shows.
const chosen = {};

// Choose one and edit it, or add one. The tail number or code is what it is known by, and stays.
function picker(ctx, list, name) {
  const records = [...ctx.book[list]].sort((a, b) => a[name].localeCompare(b[name]));
  const add = el('button', {
    type: 'button', class: 'button', 'data-action': `new-${list}`,
    onclick: () => newRecord(ctx, list, id => { chosen[list] = id; }),
  }, list === 'aircraft' ? 'New aircraft…' : 'New airport…');
  if (!records.length) return el('p', {}, add);
  const value = (records.find(r => r.id === chosen[list]) ?? records[0]).id;
  const box = list === 'aircraft'
    ? aircraftBox(() => ctx.book.aircraft, { name: `pick-${list}`, value })
    : airportPicker(ctx, value);
  const none = el('p', { class: 'search-problem', role: 'alert' });
  box.field.addEventListener('input', () => {
    none.textContent = '';
    // Kept, so that the page drawn again shows the same one.
    chosen[list] = box.field.value;
  });
  return el('div', {}, el('div', { class: 'picker' },
    box.node,
    el('button', {
      type: 'button', class: 'button', 'data-action': `edit-${list}`,
      onclick: () => {
        // Unresolved text says so under its box.
        const record = ctx.book[list].find(r => r.id === box.field.value);
        none.textContent = !record && !box.unresolved() ? 'Choose one from the list first.' : '';
        if (record) changeRecord(ctx, list, record, undefined, { canRename: list === 'airports' });
      },
    }, 'Edit'), add), none);
}

function settings(ctx) {
  return el('section', { class: 'pilot settings', 'aria-labelledby': 'settings-title' },
    el('h2', { id: 'settings-title' }, 'Aircraft, airports and people'),
    picker(ctx, 'aircraft', 'tail'),
    picker(ctx, 'airports', 'code'),
    el('p', {}, el('button', { type: 'button', class: 'button', 'data-action': 'people', onclick: () => ctx.go('people') },
      'People and names')));
}

export function render(root, ctx) {
  root.append(currencyPanel(ctx), totalsPage(ctx), pilotSection(ctx), settings(ctx));
}
