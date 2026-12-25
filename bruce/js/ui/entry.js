// The flight form. Its DOM is kept between draws, so nothing typed is lost when the page is drawn
// again: after a message, a change in another tab, or a visit to another page.

import { el, dialog, hours, field, textInput, ask } from './dom.js';
import { askAirport, airportList, describeAirport } from './airport.js';
import { askAircraft, editValues, changeRecord } from './records.js';
import { findListed, listedRecord, suggest } from '../airports.js';
import { dateText } from '../view.js';
import { airportWarnings, findAirport, correctionOffered, parseHours, ROLES } from '../model.js';
import {
  HOURS, COUNTS, code, formValues, newValues, readForm, candidate, editProblems, duplicatesOf, saveFlight, changedSince,
  makePerson, assumedDayLdg, pendingPerson, pickerRoles, passengerSuggestions,
  hasAdditions,
} from '../flightform.js';
import { writeDraft, readDraft, clearDraft, holdsDraft } from '../draft.js';
import { resetFilter } from './flights.js';

const NEW = 'new';

// Unfinished forms, by flight ID, or `new`.
const drafts = new Map();

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Looked up at each use: reading the property itself can throw.
const storage = () => window.localStorage;

export const hasStoredDraft = book => !!readDraft(storage, book);

// Leaving the page would lose what has been typed: an edit, or a new flight that could not be kept.
window.addEventListener('beforeunload', event => {
  if ([...drafts.values()].some(d => d.atRisk())) event.preventDefault();
});

// Whether anything typed has not been saved, here or kept from before.
export const hasUnsaved = book => [...drafts.values()].some(d => d.dirty()) || hasStoredDraft(book);

export const discardDraft = id => drafts.delete(id);
export const discardAll = () => drafts.clear();

const hoursInput = key => textInput(key, { inputmode: 'decimal' });
const codeInput = name => textInput(name, {
  class: 'code', autocapitalize: 'characters', spellcheck: 'false', list: 'airport-codes',
});

function askPerson(people) {
  const name = textInput('person', { list: 'person-names' });
  const names = el('datalist', { id: 'person-names' }, people.map(p => p.name)
    .sort((a, b) => a.localeCompare(b)).map(value => el('option', { value })));
  return ask('New person', [field('Name, such as Last, First', name), names], () => makePerson(name.value, people));
}

// Minus, the number, plus. A blank box stays blank until it is used.
function stepper(key, onChange) {
  const input = textInput(key, { inputmode: 'numeric', 'aria-label': COUNTS[key] });
  const step = by => {
    const now = /^\d+$/.test(input.value.trim()) ? Number(input.value) : 0;
    input.value = String(Math.max(0, now + (input.value.trim() === '' && by > 0 ? 1 : by)));
    onChange?.();
  };
  const button = (text, by, label) => el('button', {
    type: 'button', class: 'button step', 'aria-label': `${label} ${COUNTS[key].toLowerCase()}`,
    'data-step': `${key}:${by}`, onclick: () => step(by),
  }, text);
  input.addEventListener('input', () => onChange?.());
  return {
    input,
    node: el('div', { class: 'field count-field' }, el('span', {}, COUNTS[key]),
      el('div', { class: 'stepper' }, button('−', -1, 'Fewer'), input, button('+', 1, 'More'))),
  };
}

function build(ctx, id, original) {
  const isNew = !original;
  const initial = original ? formValues(original) : newValues(ctx.book, ctx.today);
  const restored = isNew ? readDraft(storage, ctx.book) : null;
  let flightId = original?.id ?? restored?.flightId ?? crypto.randomUUID();
  const added = restored?.added ?? { aircraft: [], airports: [], people: [] };
  const draft = { ctx, book: ctx.book, isNew };

  // The book with what has been added in this form.
  const known = list => [...draft.ctx.book[list], ...added[list]
    .filter(record => !draft.ctx.book[list].some(r => r.id === record.id))];

  const controls = {};
  const changedByHand = new Set();
  const input = (key, node) => {
    node.value = initial[key];
    node.addEventListener('input', () => changedByHand.add(key));
    controls[key] = node;
    return node;
  };

  // Aircraft
  const aircraft = el('select', { name: 'aircraftId' });
  let lastAircraft = initial.aircraftId;
  const fillAircraft = chosen => {
    const list = known('aircraft');
    aircraft.replaceChildren(
      el('option', { value: '' }, 'Choose…'),
      ...list.map(a => el('option', { value: a.id }, a.model ? `${a.tail} · ${a.model}` : a.tail)),
      ...(chosen && !list.some(a => a.id === chosen)
        ? [el('option', { value: chosen }, `${chosen.replace(/^ac:/, '')} (not in the logbook)`)] : []),
      el('option', { value: NEW }, 'New aircraft…'),
    );
    aircraft.value = chosen;
    const pending = added.aircraft.find(a => a.id === chosen && !draft.ctx.book.aircraft.some(b => b.id === a.id));
    pendingAircraft.replaceChildren(...pending ? [el('p', { class: 'note' },
      `${pending.tail} will be added to your logbook when you save. `,
      el('button', {
        type: 'button', class: 'link', 'data-action': 'edit-pending-aircraft',
        onclick: () => edit('aircraft', pending),
      }, `Edit ${pending.tail}`))] : []);
  };
  const pendingAircraft = el('div', {});
  // One already in the book is edited there; one waiting for this flight is changed here.
  const edit = async (list, record) => {
    if (draft.ctx.book[list].some(r => r.id === record.id)) {
      await changeRecord(draft.ctx, list, record);
    } else {
      const values = await editValues(list, record);
      if (values) added[list] = added[list].map(r => (r.id === record.id ? { ...r, ...values } : r));
    }
    fillAircraft(lastAircraft);
    showUnknown();
    keep();
  };
  fillAircraft(initial.aircraftId);
  controls.aircraftId = aircraft;
  aircraft.addEventListener('change', async () => {
    if (aircraft.value !== NEW) {
      lastAircraft = aircraft.value;
      fillAircraft(lastAircraft);
      return;
    }
    aircraft.value = lastAircraft;
    const record = await askAircraft(known('aircraft'));
    if (!record) return;
    if (record.existing) {
      // Chosen first, so that the form counts as used and is not rebuilt under the edit.
      lastAircraft = record.existing.id;
      fillAircraft(lastAircraft);
      await edit('aircraft', record.existing);
      return;
    }
    added.aircraft.push(record);
    lastAircraft = record.id;
    fillAircraft(record.id);
    keep();
  });

  // Airports
  const date = input('date', el('input', { type: 'date', name: 'date' }));
  const from = input('from', codeInput('from'));
  const to = input('to', codeInput('to'));
  const codes = el('datalist', { id: 'airport-codes' });
  // The public list, once it has loaded. Without it, only the book's airports are known.
  let list = [];
  const suggestCodes = prefix => codes.replaceChildren(...suggest(known('airports'), list, prefix)
    .map(({ value, label }) => el('option', { value }, label)));
  const unknown = el('div', { class: 'unknown', 'aria-live': 'polite' });
  // Kept with the form, and written to the book only when the flight is saved.
  const addHere = record => {
    // The code can be edited in the dialog, so the same airport may be given twice.
    added.airports = [...added.airports.filter(a => a.id !== record.id), record];
    showUnknown();
    keep();
  };
  const enterAirport = async airport => {
    const record = await askAirport(airport, known('airports'));
    if (record?.existing) await edit('airports', record.existing);
    else if (record) addHere(record);
  };
  const link = (text, attrs, onclick) => el('button', { type: 'button', class: 'link', ...attrs, onclick }, text);
  const showUnknown = () => {
    const flight = { from: code(from.value), to: code(to.value) };
    const missing = [...new Set([flight.from, flight.to])]
      .filter(airport => airport && airportWarnings({ from: airport }, { airports: known('airports') }).length);
    const pending = added.airports.filter(a => !findAirport(draft.ctx.book.airports, a.code)
      && [flight.from, flight.to].some(airport => findAirport([a], airport)));
    unknown.replaceChildren(...missing.map(airport => {
      const listed = findListed(list, airport);
      return el('div', { class: 'warning' },
        el('p', {}, `Unknown airport: ${airport}. The flight still saves.`),
        listed && el('p', {}, `In the airport list: ${describeAirport(listed)}`),
        el('p', { class: 'choices' },
          listed && link(`Add ${listed.code}`, { 'data-use-listed': airport }, () => addHere(listedRecord(listed))),
          link(listed ? 'Enter it yourself' : `Add ${airport}`, { 'data-add-airport': airport },
            () => enterAirport(airport))));
    }), ...pending.map(a => el('p', { class: 'note' }, `${a.code} will be added to your logbook when you save. `,
      link(`Edit ${a.code}`, { 'data-edit-pending': a.code }, () => edit('airports', a)))));
  };
  for (const box of [from, to]) {
    box.addEventListener('change', () => {
      box.value = code(box.value);
      showUnknown();
    });
    box.addEventListener('focus', () => suggestCodes(box.value));
    box.addEventListener('input', event => {
      suggestCodes(box.value);
      // Picking a suggestion is not always followed by a change until the box is left.
      if (!event.inputType || event.inputType === 'insertReplacementText') showUnknown();
    });
  }
  suggestCodes('');
  showUnknown();
  draft.refreshBook = () => {
    for (const redraw of draws) redraw();
    showSuggestions();
    fillAircraft(lastAircraft);
    showUnknown();
  };
  airportList().then(found => {
    list = found;
    showUnknown();
  });

  // Times. On a new flight PIC is the total until the pilot types in it.
  const total = input('total', hoursInput('total'));
  const pic = input('pic', hoursInput('pic'));
  const picHint = el('p', { class: 'note' });
  const followTotal = () => {
    if (isNew) {
      if (!changedByHand.has('pic')) pic.value = total.value;
    } else {
      picHint.textContent = initial.pic && initial.pic === initial.total && total.value !== initial.total
        && pic.value === initial.pic ? `PIC is still ${pic.value}. Change it too if needed.` : '';
    }
  };
  total.addEventListener('input', followTotal);
  pic.addEventListener('input', followTotal);

  // Landings. On a new flight the assumed day landing gives way while it has not been typed.
  let dayTouched = false;
  const day = stepper('dayLdg', () => { dayTouched = true; });
  const assumeDay = () => {
    if (!isNew || dayTouched) return;
    day.input.value = assumedDayLdg({
      nightLdg: controls.nightLdg.value, cfi: controls.cfi.value, correction: correction.checked,
    }, initial.dayLdg);
  };
  const nightLdg = stepper('nightLdg', assumeDay);
  const fullStop = stepper('nightFullStop');
  const approaches = stepper('approaches');
  for (const [key, s] of [['dayLdg', day], ['nightLdg', nightLdg], ['nightFullStop', fullStop],
    ['approaches', approaches]]) input(key, s.input);

  const answer = (key, label) => field(label, input(key, el('select', { name: key },
    el('option', { value: '' }, 'Not recorded'), el('option', { value: 'yes' }, 'Yes'),
    el('option', { value: 'no' }, 'No'))));
  const hoursField = key => field(HOURS[key], input(key, hoursInput(key)));
  const cfi = hoursField('cfi');
  controls.cfi.addEventListener('input', assumeDay);

  // Instructors, students and safety pilots
  const chosen = Object.fromEntries(Object.keys(ROLES).map(key => [key, [...initial[key]]]));
  const draws = [];
  const peopleField = (key, label) => {
    const list = el('div', { class: 'chips' });
    const select = el('select', { name: key, 'aria-label': `Add to ${label.toLowerCase()}` });
    const draw = () => {
      const people = known('people');
      const roles = pickerRoles(draft.ctx.book, added.people);
      const name = personId => people.find(p => p.id === personId)?.name ?? personId.replace(/^p:/, '');
      list.replaceChildren(...chosen[key].map(personId => el('button', {
        type: 'button', class: 'chip', 'aria-label': `Remove ${name(personId)}`,
        onclick: () => {
          chosen[key] = chosen[key].filter(other => other !== personId);
          draw();
          showSafety();
        },
      }, `${name(personId)} ✕`)));
      select.replaceChildren(el('option', { value: '' }, 'Add…'),
        ...people.filter(p => roles.get(p.id)?.[ROLES[key]] && !chosen[key].includes(p.id)).sort((a, b) => a.name.localeCompare(b.name))
          .map(p => el('option', { value: p.id }, p.name)),
        el('option', { value: NEW }, 'New person…'));
      select.value = '';
    };
    draws.push(draw);
    select.addEventListener('change', async () => {
      let personId = select.value;
      if (personId === NEW) {
        select.value = '';
        const record = await askPerson(known('people'));
        if (!record) return;
        added.people = pendingPerson(added.people, record, ROLES[key]);
        personId = record.id;
      }
      if (personId && !chosen[key].includes(personId)) chosen[key] = [...chosen[key], personId];
      // Every picker: a role just added may put the person in another list too.
      for (const redraw of draws) redraw();
      showSafety();
      keep();
    });
    draw();
    return el('div', { class: 'field wide' }, el('span', {}, label), list, select);
  };

  // Asked for while there is simulated instrument time, and never hidden once one is named.
  const simInst = hoursField('simInst');
  const safetyPilot = peopleField('safetyPilotIds', 'Safety pilot');
  safetyPilot.append(el('p', { class: 'note' }, 'Who was safety pilot while you flew under the hood.'));
  const showSafety = () => {
    safetyPilot.hidden = !(parseHours(controls.simInst.value) > 0 || chosen.safetyPilotIds.length
      || initial.safetyPilotIds.length);
  };
  controls.simInst.addEventListener('input', showSafety);
  showSafety();

  // Passengers stay free text; names used before are offered under the box.
  const passengers = input('passengers', textInput('passengers'));
  // Set from a keyboard pick until the box is typed in or left.
  let picked = false;
  const suggestions = el('div', { class: 'chips suggestions', role: 'group', 'aria-label': 'Passenger suggestions' });
  const showSuggestions = () => suggestions.replaceChildren(
    ...passengerSuggestions(draft.ctx.book.flights, passengers.value).map(({ name, text }) => el('button', {
      type: 'button', class: 'chip', 'data-passenger': name, 'aria-label': `Add passenger ${name}`,
      // The box keeps the focus, and a phone its keyboard.
      onmousedown: event => event.preventDefault(),
      onclick: event => {
        passengers.value = text;
        showSuggestions();
        // Pressed from the keyboard, the button is gone: back to the box.
        if (event.detail === 0) {
          passengers.focus();
          picked = true;
        }
      },
    }, `+ ${name}`)));
  passengers.addEventListener('input', () => {
    picked = false;
    showSuggestions();
  });
  passengers.addEventListener('blur', () => { picked = false; });
  // A held or second Enter after a pick must not go on to save the flight from the box, and a held one
  // must not press more names.
  for (const node of [passengers, suggestions]) {
    node.addEventListener('keydown', event => {
      if (event.key === 'Enter' && (event.repeat || picked)) event.preventDefault();
    });
  }
  showSuggestions();
  const notes = input('notes', el('textarea', { name: 'notes', rows: 3 }));
  // Shown only if the logbook file asks for it. Hidden, the flight keeps what it has.
  const offered = correctionOffered(ctx.book);
  // Not in `controls`: a checkbox's state is not its value.
  const correction = el('input', { type: 'checkbox', name: 'correction' });
  correction.checked = !!initial.correction;
  correction.addEventListener('change', assumeDay);

  // Extra groups stay closed unless they hold something.
  const groups = [];
  const group = (title, keys, ...children) => {
    const node = el('details', { class: 'group' },
      el('summary', {}, title), el('div', { class: 'group-fields' }, children));
    groups.push([node, keys]);
    return node;
  };
  const openGroups = values => {
    for (const [node, keys] of groups) {
      if (keys.some(key => values[key].length > 0 && values[key] !== '0')) node.open = true;
    }
  };

  const read = () => ({
    ...Object.fromEntries(Object.entries(controls).map(([key, node]) => [key, node.value])),
    ...Object.fromEntries(Object.entries(chosen).map(([key, ids]) => [key, [...ids]])),
    correction: correction.checked ? 'yes' : '',
  });
  let kept = true;
  // The stored draft as this form last wrote or restored it.
  let written = restored ? JSON.stringify(restored) : null;
  let done = false;
  let saving = false;
  // Another tab may have restored this entry and saved it: what is here now is another flight.
  const renewIfSaved = () => {
    if (!isNew || !draft.ctx.book.flights.some(f => f.id === flightId)) return;
    clearDraft(storage, flightId);
    flightId = crypto.randomUUID();
  };
  const keep = () => {
    showWarnings();
    if (!isNew || done) return;
    // During our own save the flight is in the book before the form is dropped.
    if (!saving) renewIfSaved();
    if (!draft.dirty()) {
      clearDraft(storage, flightId);
      kept = true;
      return;
    }
    const now = {
      bookId: draft.ctx.book.bookId, flightId, values: read(), added,
      picByHand: changedByHand.has('pic'), dayByHand: dayTouched,
    };
    kept = writeDraft(storage, now);
    if (kept) written = JSON.stringify(now);
  };
  draft.atRisk = () => draft.dirty() && (!isNew || !kept || !holdsDraft(storage, written));
  const forget = () => {
    done = true;
    clearDraft(storage, flightId);
    drafts.delete(id);
  };

  const stale = el('div', { class: 'warning stale', role: 'status' });
  draft.checkStale = () => {
    stale.replaceChildren(...original && changedSince(original, draft.ctx.book) ? [el('p', {},
      'This flight has changed since you began editing. Saving writes only what you changed. '
      + 'Cancel and open it again to see it as it is now.')] : []);
  };

  // What was already wrong with a flight being edited, and has not been made worse.
  const existing = el('div', { class: 'warning existing' });
  const showWarnings = () => {
    if (isNew) return;
    const found = editProblems(original, candidate(original, readForm(read(), start, original), flightId)).warnings;
    existing.replaceChildren(...found.length
      ? [el('p', {}, 'Already wrong on this flight. You can still save other changes.'),
        ...found.map(text => el('p', {}, text))]
      : []);
  };

  const problem = el('div', { class: 'warning problems', role: 'alert' });
  const showProblems = list => {
    problem.replaceChildren(...list.map(text => el('p', {}, text)));
    problem.scrollTop = 0;
  };
  const save = el('button', { type: 'submit', class: 'button primary', 'data-action': 'save-flight' },
    isNew ? 'Save flight' : 'Save changes');

  const submit = async () => {
    if (saving) return;
    saving = true;
    save.disabled = true;
    try {
      renewIfSaved();
      const form = readForm(read(), start, original);
      const problems = [...form.problems];
      // A half-typed date reads as blank.
      if (date.validity.badInput) problems.push('The date is incomplete or does not exist.');
      const old = original && (draft.ctx.book.flights.find(f => f.id === flightId) ?? original);
      const flight = candidate(old, form, flightId);
      if (!problems.length) problems.push(...editProblems(old, flight).blocking);
      showProblems(problems);
      if (problems.length) return;

      const matters = isNew || ['date', 'aircraftId', 'from', 'to', 'total'].some(key => key in form.patch);
      if (matters && duplicatesOf(flight, draft.ctx.book).length) {
        const go = await dialog({
          title: 'Possible duplicate',
          body: el('p', {}, `A flight on ${dateText(flight.date)} from ${flight.from} to ${flight.to} in the same `
            + 'aircraft with about the same time is already in the logbook.'),
          actions: [['Cancel', null], ['Save anyway', true, 'button primary']],
        });
        if (!go) return;
      }
      const stored = await draft.ctx.commit(latest => saveFlight(latest, {
        id: flightId, isNew, ...form, added,
      }));
      if (!stored) {
        // So that the next press sees what is really stored.
        await draft.ctx.refresh();
        return;
      }
      forget();
      // A filter left on could hide the flight just saved.
      resetFilter();
      draft.ctx.go('flights');
      draft.ctx.notify('info', 'Flight saved', el('p', {},
        `${dateText(flight.date)}, ${flight.from} to ${flight.to}, ${hours(flight.total)} h.`));
    } finally {
      saving = false;
      save.disabled = false;
    }
  };

  const cancel = async () => {
    if (draft.dirty()) {
      const discard = await dialog({
        title: isNew ? 'Discard this flight?' : 'Discard your changes?',
        body: el('p', {}, 'What you typed here will be lost.'),
        actions: [['Keep editing', null], ['Discard', true, 'button primary']],
      });
      if (!discard) return;
    }
    forget();
    draft.ctx.go('flights');
  };

  const discardRestored = async () => {
    const yes = await dialog({
      title: 'Discard this flight?',
      body: el('p', {}, 'What you typed here will be lost.'),
      actions: [['Keep editing', null], ['Discard', true, 'button primary']],
    });
    if (!yes) return;
    forget();
    draft.ctx.refreshView();
  };

  draft.node = el('section', { class: 'entry', 'aria-labelledby': 'entry-title' },
    el('h2', { id: 'entry-title' }, isNew ? 'New flight' : 'Edit flight'),
    restored && el('div', { class: 'restored', role: 'status' },
      el('p', {}, 'Restored unsaved entry. It is not in your logbook until you save it.'),
      el('button', { type: 'button', class: 'button', 'data-action': 'discard-draft', onclick: discardRestored },
        'Discard')),
    existing,
    stale,
    el('form', {
      novalidate: true,
      // Every way of changing the form ends in one of these, after the control's own handler.
      oninput: () => keep(),
      onchange: () => keep(),
      onclick: () => keep(),
      onsubmit: event => {
        event.preventDefault();
        submit();
      },
    },
    codes,
    el('div', { class: 'pair dated' }, field('Date', date), field('Aircraft', aircraft)),
    pendingAircraft,
    el('div', { class: 'pair' }, field('From', from), field('To', to)),
    unknown,
    el('div', { class: 'pair' }, field('Total hours', total, 'big'), field('PIC hours', pic, 'big')),
    picHint,
    el('div', { class: 'pair' }, day.node),
    group('Night', ['night', 'nightLdg', 'nightFullStop'],
      hoursField('night'), nightLdg.node, fullStop.node,
      el('p', { class: 'note wide' }, 'Night currency counts only landings recorded here as full stops.')),
    group('Instrument', ['actInst', 'simInst', 'safetyPilotIds', 'approaches', 'holding', 'tracking'],
      hoursField('actInst'), simInst, safetyPilot, approaches.node, answer('holding', 'Holding done'),
      answer('tracking', 'Course tracking done')),
    group('Instruction received', ['dual', 'instructorIds'],
      hoursField('dual'), peopleField('instructorIds', 'Instructors')),
    group('Instructing', ['cfi', 'studentIds'], cfi, peopleField('studentIds', 'Students')),
    group('SIC and safety pilot', ['sic', 'safety'], hoursField('sic'), hoursField('safety')),
    field('Passengers, separated by commas', passengers),
    suggestions,
    field('Notes', notes),
    offered && el('label', { class: 'check' }, correction, 'Correction entry (adds to totals, not a flight)'),
    // In the bar that is always on screen, so a refusal is never out of sight.
    el('div', { class: 'entry-actions' },
      problem,
      el('button', { type: 'button', class: 'button', 'data-action': 'cancel-flight', onclick: cancel }, 'Cancel'),
      save)));

  // As the controls hold it, so that only the pilot's own changes count. Read once the form is built:
  // several controls are made along with it.
  const start = read();
  draft.dirty = () => !same(read(), start) || hasAdditions(added, draft.ctx.book);

  // Put back after `start` was read, so that it counts as the pilot's typing.
  if (restored) {
    for (const [key, node] of Object.entries(controls)) {
      if (key !== 'aircraftId' && typeof restored.values[key] === 'string') node.value = restored.values[key];
    }
    lastAircraft = restored.values.aircraftId ?? lastAircraft;
    fillAircraft(lastAircraft);
    correction.checked = !!restored.values.correction;
    for (const key of Object.keys(chosen)) chosen[key] = [...restored.values[key] ?? []];
    for (const draw of draws) draw();
    showSafety();
    showSuggestions();
    if (restored.picByHand) changedByHand.add('pic');
    dayTouched = !!restored.dayByHand;
    showUnknown();
  }
  openGroups(read());
  showWarnings();
  return draft;
}

export function render(root, ctx, { id = NEW } = {}) {
  let draft = drafts.get(id);
  // An untouched form is made again from the book as it is now.
  if (!draft || (draft.book !== ctx.book && !draft.dirty())) {
    const original = id === NEW ? null : ctx.book.flights.find(f => f.id === id);
    if (id !== NEW && !original) {
      drafts.delete(id);
      root.append(el('section', { class: 'entry' },
        el('h2', {}, 'That flight is no longer in the logbook'),
        el('button', { type: 'button', class: 'button', onclick: () => ctx.go('flights') }, 'Show the flight list')));
      return;
    }
    draft = build(ctx, id, original);
    drafts.set(id, draft);
  }
  draft.ctx = ctx;
  draft.checkStale();
  // An edit, another tab or a merge may have changed the aircraft or airports.
  draft.refreshBook();
  root.append(draft.node);
}
