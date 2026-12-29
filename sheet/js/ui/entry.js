// The flight form. Its DOM is kept between draws, so nothing typed is lost when the page is drawn
// again: after a message, a change in another tab, or a visit to another page.

import { el, dialog, hours, field, textInput, ask, copyField } from './dom.js';
import { askAirport, airportList, describeAirport } from './airport.js';
import { askAircraft, editValues, changeRecord } from './records.js';
import { findListed, listedFor } from '../airports.js';
import { matchAirports } from '../search.js';
import { dateText, withValues, overwritten } from '../view.js';
import { airportWarnings, findAirport, correctionOffered, parseHours, ROLES } from '../model.js';
import {
  HOURS, COUNTS, code, formValues, newValues, readForm, candidate, editProblems, duplicatesOf, saveFlight, changedSince,
  makePerson, assumedDayLdg, pendingPerson, pickerRoles, passengerSuggestions,
  hasAdditions, nightWithoutTime, nightRaisedFrom, notStored, rolesOverTotal, unreadableSolo,
  holdingTicked, holdingPressed, fullStopsShown,
} from '../flightform.js';
import { matcher, nameKey, planPicks, readPicks, stalePicks } from '../people.js';
import { passengerWho, picked as withPick } from './flightnames.js';
import {
  GROUPS, SIGNED, detailValues, readDetails, timeLabel, shownDates, switchZone, datedBy, stillExact,
} from '../detailform.js';
import { customValues, readCustom } from '../customform.js';
import { typedText } from '../labels.js';
import { TABLES, approachCount, undetailed, approachCounter, readTable, writeRows, restoreRows, movedOn } from '../rows.js';
import { ZONES, knownZone, zoneName, readZone, writeZone, toZone } from '../zones.js';
import { writeDraft, readDraft, clearDraft, holdsDraft } from '../draft.js';
import { boxes, filledAfter, toClear, exactMoments } from '../timerfill.js';
import { rowTable } from './rowtable.js';
import { searchBox, aircraftBox, afterPress } from './searchbox.js';

const NEW = 'new';

// Unfinished forms, by flight ID, or `new`.
const drafts = new Map();

const DETAILS = new Map(GROUPS.map(g => [g.id, g]));
const DETAIL_FIELDS = GROUPS.flatMap(g => g.fields);
const TIMES = DETAIL_FIELDS.filter(f => f.kind === 'time').map(f => f.key);
const FLAGS = new Set(DETAIL_FIELDS.filter(f => f.kind === 'flag').map(f => f.key));
// Hours that are often the whole flight.
const COPIED = new Set(['nvg', 'picus', 'ifr', 'examiner', 'simTime']);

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

// Whether the form of that flight holds an edit that is not saved.
export const isTyping = id => drafts.get(id)?.dirty() === true;

export const discardDraft = id => drafts.delete(id);
export const discardAll = () => drafts.clear();

// Puts the flight timer's {date, moments, total, stamps} on the new flight already drawn, asking first if
// one is half typed.
export const fillNew = log => drafts.get(NEW)?.fillTimer(log);

const hoursInput = key => textInput(key, { inputmode: 'decimal' });

function askPerson(people) {
  const name = textInput('person', { list: 'person-names' });
  const names = el('datalist', { id: 'person-names' }, people.map(p => p.name)
    .sort((a, b) => a.localeCompare(b)).map(value => el('option', { value })));
  return ask('New person', [field('Name, such as Last, First', name), names], () => makePerson(name.value, people));
}

// Minus, the number, plus. A blank box stays blank until it is used. `onStep`, if given,
// takes a step in place of that.
function stepper(key, onChange, onStep) {
  const input = textInput(key, { inputmode: 'numeric', 'aria-label': COUNTS[key] });
  const step = by => {
    if (onStep) {
      onStep(by);
      return;
    }
    const now = /^\d+$/.test(input.value.trim()) ? Number(input.value) : 0;
    input.value = String(Math.max(0, now + by));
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
  const restored = isNew ? readDraft(storage, ctx.book) : null;
  // A draft is read in the zone it was typed in.
  let zone = restored?.zone ? knownZone(restored.zone) : readZone(storage);
  const initial = {
    ...(original ? formValues(original) : newValues(ctx.book, ctx.today)),
    ...detailValues(original ?? {}, zone),
    // Blank unless the pilot picks a date.
    ...Object.fromEntries(TIMES.map(key => [`${key}Date`, ''])),
    ...customValues(original?.custom),
  };
  // {timeOutAt: moment} for times whose text in the zone now shown would be read as another moment.
  // They hold while the flight date and the departure airport's position are those of `exactFor`.
  let exact = {};
  let exactFor = {};
  const datedNow = () => datedBy({ date: date.value, from: from.field.value }, bookNow());
  let flightId = original?.id ?? restored?.flightId ?? crypto.randomUUID();
  const added = restored?.added ?? { aircraft: [], airports: [], people: [] };
  // `deviceZone` is the device's choice as this form last saw it.
  const draft = { ctx, book: ctx.book, isNew, deviceZone: readZone(storage) };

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
  const pendingAircraft = el('div', {});
  // Says that the chosen aircraft is one waiting for this flight to be saved.
  const showPending = () => {
    const chosen = aircraft.field.value;
    const pending = added.aircraft.find(a => a.id === chosen && !draft.ctx.book.aircraft.some(b => b.id === a.id));
    pendingAircraft.replaceChildren(...pending ? [el('p', { class: 'note' },
      `${pending.tail} will be added to your logbook when you save. `,
      el('button', {
        type: 'button', class: 'link', 'data-action': 'edit-pending-aircraft',
        onclick: () => edit('aircraft', pending),
      }, `Edit ${pending.tail}`))] : []);
  };
  const newAircraft = async () => {
    const record = await askAircraft(known('aircraft'));
    // Cancelled, the box stays as it was.
    if (!record) return;
    if (record.existing) {
      // Chosen first, so that the form counts as used and is not rebuilt under the edit.
      aircraft.set(record.existing.id);
      await edit('aircraft', record.existing);
      return;
    }
    added.aircraft.push(record);
    aircraft.set(record.id);
    showPending();
    keep();
  };
  const aircraft = aircraftBox(() => known('aircraft'), {
    name: 'aircraftId', value: initial.aircraftId,
    actions: [{ value: 'new', label: 'New aircraft…' }], onAction: newAircraft,
  });
  // One already in the book is edited there; one waiting for this flight is changed here.
  const edit = async (list, record) => {
    const stored = draft.ctx.book[list].find(r => r.id === record.id);
    if (stored) {
      await changeRecord(draft.ctx, list, stored, known('airports'));
    } else {
      const changes = await editValues(list, record, known('airports'), draft.ctx.book.flights);
      if (changes) {
        added[list] = added[list].map(r => (r.id === record.id ? withValues(r, changes.values, changes.unset) : r));
        if (list === 'airports' && Object.keys(changes.values).length) noteListed(record.id, false);
      }
    }
    aircraft.refresh();
    showPending();
    showUnknown();
    keep();
  };
  showPending();
  controls.aircraftId = aircraft.field;
  aircraft.field.addEventListener('input', showPending);

  // Airports
  const date = input('date', el('input', { type: 'date', name: 'date' }));
  // The public list, once it has loaded. Without it, only the book's airports are known.
  let list = [];
  // What is typed is kept: a choice replaces it only when picked.
  const airportBox = (name, label) => {
    const box = searchBox({
      name, label, value: initial[name], free: true, tidy: code, attrs: { class: 'code', autocapitalize: 'characters' },
      options: query => matchAirports(known('airports'), list, query),
    });
    controls[name] = box.field;
    return box;
  };
  const from = airportBox('from', 'From');
  const to = airportBox('to', 'To');
  const unknown = el('div', { class: 'unknown', 'aria-live': 'polite' });
  // Which of them came from the public list with nothing typed.
  const noteListed = (id, listed) => {
    added.listed = [...(added.listed ?? []).filter(other => other !== id), ...listed ? [id] : []];
  };
  // Kept with the form, and written to the book only when the flight is saved.
  const addHere = (record, listed = false) => {
    // The code can be edited in the dialog, so the same airport may be given twice.
    added.airports = [...added.airports.filter(a => a.id !== record.id), record];
    noteListed(record.id, listed);
    showUnknown();
    keep();
  };
  const enterAirport = async airport => {
    const record = await askAirport(airport, known('airports'), draft.ctx.book.flights);
    if (record?.existing) await edit('airports', record.existing);
    else if (record) addHere(record);
  };
  const link = (text, attrs, onclick) => el('button', { type: 'button', class: 'link', ...attrs, onclick }, text);
  const showUnknown = () => {
    const flight = { from: code(from.field.value), to: code(to.field.value) };
    const missing = [...new Set([flight.from, flight.to])]
      .filter(airport => airport && airportWarnings({ from: airport }, { airports: known('airports') }).length);
    const pending = added.airports.filter(a => !findAirport(draft.ctx.book.airports, a.code)
      && [flight.from, flight.to].some(airport => findAirport([a], airport)));
    unknown.replaceChildren(...missing.map(airport => {
      const inList = findListed(list, airport);
      const listed = inList && listedFor(known('airports'), inList);
      return el('div', { class: 'warning' },
        el('p', {}, `Unknown airport: ${airport}. The flight still saves.`),
        listed && el('p', {}, `In the airport list: ${describeAirport(listed)}`),
        el('p', { class: 'choices' },
          listed && link(`Add ${listed.code}`, { 'data-use-listed': airport }, () => addHere(listed, true)),
          link(listed ? 'Enter it yourself' : `Add ${airport}`, { 'data-add-airport': airport },
            () => enterAirport(airport))));
    }), ...pending.map(a => el('p', { class: 'note' }, `${a.code} will be added to your logbook when you save. `,
      link(`Edit ${a.code}`, { 'data-edit-pending': a.code }, () => edit('airports', a)))));
  };
  for (const box of [from, to]) {
    // Leaving a box by pressing below it must not move the button before the click lands.
    box.field.addEventListener('change', () => afterPress(showUnknown));
  }
  showUnknown();
  draft.refreshBook = () => {
    for (const redraw of draws) redraw();
    showSuggestions();
    for (const box of [aircraft, from, to]) box.refresh();
    showPending();
    showUnknown();
    showTimes();
    showFullStops();
  };
  airportList().then(found => {
    list = found;
    for (const box of [from, to]) box.refresh();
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
  const tables = {};
  const approachRows = () => tables.approachList.read();
  const approaches = stepper('approaches', () => {
    counter.type(approaches.input.value, approachRows());
    showApproaches();
  }, by => {
    counter.step(by, approachRows());
    showApproaches();
  });
  const approachNote = el('p', { class: 'note wide', role: 'status' });
  // The same words beside the rows, which are far below the count. Announced once, by the one above.
  const rowsNote = el('p', { class: 'note wide' });
  const showApproaches = () => {
    const { own, shown: count, removed } = counter;
    if (approaches.input.value !== count) approaches.input.value = count;
    const rows = approachRows();
    const missing = undetailed(count, rows);
    const least = approachCount(0, rows);
    let text = '';
    if (least > approachCount(count, [])) {
      text = `The rows add up to ${least}, more than the approaches counted. Currency goes by the count.`;
    } else if (count !== own) {
      text = `The count is now ${count}: the rows add up to that.`;
    } else if (missing && (rows.length || removed)) {
      text = `${missing} of ${Number(count)} not detailed below.`;
      if (removed) text += ' Removing a row does not lower the count: lower it above if it is too high.';
    }
    if (approachNote.textContent !== text) approachNote.textContent = rowsNote.textContent = text;
  };
  tables.approachList = rowTable('approachList', TABLES.approachList, original?.approachList, {
    onEdit: () => {
      counter.rowsChanged(approachRows());
      showApproaches();
    },
    onRemove: before => {
      counter.rowRemoved(before, approachRows());
      showApproaches();
    },
  });
  const counter = approachCounter(initial.approaches, approachRows());
  tables.crew = rowTable('crew', TABLES.crew, original?.crew);
  for (const [key, s] of [['dayLdg', day], ['nightLdg', nightLdg], ['nightFullStop', fullStop],
    ['approaches', approaches]]) input(key, s.input);

  const answer = (key, label) => field(label, input(key, el('select', { name: key },
    el('option', { value: '' }, 'Not recorded'), el('option', { value: 'yes' }, 'Yes'),
    el('option', { value: 'no' }, 'No'))));
  // Holding is a box, never ticked unless the pilot says so. Its answer is kept apart from it, so that an
  // unticked box records nothing. Tracking has no control: what the flight or draft holds goes through as it is.
  let holdingValue = initial.holding;
  let heldTracking = initial.tracking;
  // Solo is worked out, so it has no box either. A typed one goes through as it is.
  let heldSolo = initial.solo;
  // The flight timer's times this flight was filled from, so that saving it can clear the timer.
  let timer = '';
  // What of the form is the timer's, until the pilot types in it. See timerfill.js.
  let filled = {};
  const holdingBox = el('input', { type: 'checkbox', name: 'holding' });
  const showHolding = () => { holdingBox.checked = holdingTicked(holdingValue); };
  // On `click`, which the form hears too, after this and before `change`.
  holdingBox.addEventListener('click', () => {
    holdingValue = holdingPressed(holdingBox.checked, initial.holding);
  });
  const hoursField = key => copyField(HOURS[key], input(key, hoursInput(key)), total);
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
  // Who each name counts as, with choices that wait for Save. Not in `controls`: it is no box.
  let picks = [];
  const who = el('div', {});
  const showWho = () => {
    const list = passengerWho({
      book: draft.ctx.book, flight: { id: flightId, passengers: [passengers.value] }, picks, later: true,
      offered: [...added.people, ...picks.flatMap(one => (one.person ? [one.person] : []))],
      add: pick => {
        picks = withPick(picks, pick);
        showWho();
        keep();
        [...who.querySelectorAll('li')].find(li => li.dataset.name === pick.name.toLowerCase())?.querySelector('button').focus();
      },
    });
    who.replaceChildren(...list ? [list] : []);
  };
  const showSuggestions = () => (showWho(), suggestions.replaceChildren(
    ...passengerSuggestions(draft.ctx.book.flights, passengers.value, 6, matcher(draft.ctx.book)).map(({ name, text }) => el('button', {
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
    }, `+ ${name}`))));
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

  // The newer fields, all optional. A box that has to hold line breaks is a taller one: the other kind
  // would take them out.
  const textBox = (key, attrs = {}) => (/[\r\n]/.test(initial[key])
    ? el('textarea', { name: key, rows: 2, ...attrs }) : textInput(key, attrs));
  const timeRows = [];
  const timeField = key => {
    const box = input(key, textBox(key, { placeholder: 'HH:MM' }));
    const picked = input(`${key}Date`, el('input', { type: 'date', name: `${key}Date` }));
    const label = el('span', {});
    const on = el('span', { class: 'on-date' });
    const change = el('button', {
      type: 'button', class: 'link', 'data-change-date': key,
      onclick: () => {
        picked.hidden = false;
        change.hidden = true;
        picked.focus();
      },
    }, 'Change date');
    picked.hidden = true;
    for (const node of [box, picked]) {
      node.addEventListener('input', () => {
        delete exact[`${key}At`];
      });
    }
    const side = el('div', { class: 'time-date' }, on, change, picked);
    timeRows.push({ key, box, picked, label, on, change, side });
    return el('div', { class: 'time-row wide' }, el('label', { class: 'field' }, label, box), side);
  };
  const detailField = ({ key, label, kind }) => {
    if (kind === 'time') return timeField(key);
    if (kind === 'long') return field(label, input(key, el('textarea', { name: key, rows: 2 })), 'wide');
    if (kind === 'flag') {
      const stored = original?.[key];
      const odd = stored !== undefined && stored !== null && typeof stored !== 'boolean';
      return [answer(key, label), odd && el('p', { class: 'note wide', 'data-kept': key },
        `${label} holds “${typeof stored === 'object' ? JSON.stringify(stored) : stored}”, which is not Yes or No. `
        + 'It is kept unless you choose one.')];
    }
    // A decimal keypad may have no minus sign.
    const box = input(key, textBox(key, kind === 'number' && !SIGNED.has(key) ? { inputmode: 'decimal' } : {}));
    return COPIED.has(key) ? copyField(label, box, total) : field(label, box, key === 'route' ? 'wide' : '');
  };
  const detailFields = groupId => DETAILS.get(groupId).fields.map(detailField);
  const detailKeys = groupId => DETAILS.get(groupId).fields.map(f => f.key);
  const detailGroup = (groupId, ...before) => (
    group(DETAILS.get(groupId).title, detailKeys(groupId), before, detailFields(groupId)));

  // Columns of an import that have no field.
  const customKeys = Object.keys(customValues(original?.custom));
  const customFields = Object.values(original?.custom ?? {}).slice(0, customKeys.length / 2).map((value, i) => {
    const [nameKey, valueKey] = [`customName${i}`, `customValue${i}`];
    // One that is not plain text or a number can only be looked at.
    const readonly = value !== null && typeof value === 'object';
    return el('div', { class: 'pair wide' }, field('Column', input(nameKey, textBox(nameKey))),
      field('Value', input(valueKey, textBox(valueKey, { readonly }))));
  });

  // Which zone the times are shown and typed in. Not in `controls`: it is no part of the flight.
  const zoneProblem = el('p', { class: 'warning wide', role: 'alert' });
  const zoneList = el('select', { name: 'zone' },
    [...ZONES, ...ZONES.some(z => z.id === zone) ? [] : [{ id: zone, name: zoneName(zone) }]]
      .map(({ id: value, name }) => el('option', { value }, name)));
  zoneList.value = zone;
  const shownIn = wanted => {
    // A half-typed date reads as blank.
    const half = timeRows.find(row => row.picked.validity.badInput);
    return half
      ? { problem: `The time zone was not changed. Complete or clear the date of ${half.label.textContent} first.` }
      : switchZone(read(), start, original, bookNow(), zone, wanted);
  };
  // The zone last refused, until what stood in its way is put right.
  let refused = null;
  const showRefusal = () => {
    const why = refused ? shownIn(refused).problem ?? '' : '';
    if (!why) refused = null;
    if (zoneProblem.textContent !== why) zoneProblem.textContent = why;
  };
  zoneList.addEventListener('change', () => {
    const next = shownIn(zoneList.value);
    refused = next.problem ? zoneList.value : null;
    if (next.problem) {
      zoneList.value = zone;
      return;
    }
    zone = zoneList.value;
    writeZone(storage, zone);
    draft.deviceZone = readZone(storage);
    exact = {};
    exactFor = datedNow();
    for (const { key, box, picked } of timeRows) {
      // As the box itself holds it.
      box.value = next.start[key];
      start[key] = box.value;
      box.value = next.values[key];
      picked.value = next.values[`${key}Date`];
      if (next.values[`${key}At`]) exact[`${key}At`] = next.values[`${key}At`];
    }
  });

  const timeWarnings = el('div', { class: 'warning wide', role: 'status' });
  // Says the zone of each time and the date it falls on, and what is odd about them. Changed only when the
  // answer changes, so that it is not announced again at each keystroke.
  const showTimes = () => {
    showRefusal();
    const values = read();
    const details = readDetails(values, start, original, bookNow(), zone);
    const dates = shownDates(values, start, original, details, zone);
    for (const { key, box, picked, label, on, change, side } of timeRows) {
      label.textContent = timeLabel(key, zone, original?.[key]);
      on.textContent = dates[key] ? `On ${dateText(dates[key])}` : 'No date';
      change.setAttribute('aria-label', `Change the date of ${label.textContent}`);
      picked.setAttribute('aria-label', `Date of ${label.textContent}`);
      const inUse = !!picked.value || picked.validity.badInput;
      if (inUse) {
        picked.hidden = false;
        change.hidden = true;
      }
      side.hidden = box.value.trim() === '' && !inUse;
    }
    if (same([...timeWarnings.children].map(p => p.textContent), details.warnings)) return;
    timeWarnings.replaceChildren(...details.warnings.map(text => el('p', {}, text)));
  };

  // Extra groups stay closed unless they hold something.
  const groups = [];
  const group = (title, keys, ...children) => {
    const node = el('details', { class: 'group' },
      el('summary', {}, title), el('div', { class: 'group-fields' }, children));
    groups.push([node, keys]);
    return node;
  };
  // An import records many a 0 and No, which alone do not open a group.
  const openGroups = values => {
    const odd = key => FLAGS.has(key) && values[key] === ''
      && !['', null, undefined, true, false].includes(original?.[key]);
    for (const [node, keys] of groups) {
      if (keys.some(key => (values[key].length > 0 && values[key] !== '0' && !(FLAGS.has(key) && values[key] === 'no'))
        || odd(key))) node.open = true;
    }
  };

  const read = () => ({
    ...Object.fromEntries(Object.entries(controls).map(([key, node]) => [key, node.value])),
    // Aircraft text that names none, so that it counts as typing and is kept with the draft.
    aircraftText: aircraft.unresolved() ? aircraft.text.value : '',
    ...Object.fromEntries(Object.entries(chosen).map(([key, ids]) => [key, [...ids]])),
    correction: correction.checked ? 'yes' : '',
    matches: picks.length ? JSON.stringify(picks) : '',
    holding: holdingValue,
    tracking: heldTracking,
    solo: heldSolo,
    timer,
    timerFilled: Object.keys(filled).length ? JSON.stringify(filled) : '',
    ...Object.fromEntries(Object.entries(tables).map(([key, table]) => [key, writeRows(table.read(), TABLES[key])])),
    ...stillExact(exact, original, exactFor, datedNow()),
    // The timer's moments hold whatever the flight date and airport become.
    ...exactMoments(Object.fromEntries(Object.entries(controls).map(([key, node]) => [key, node.value])), filled, zone),
  });
  // With the airports added in this form, which date a time as well.
  const bookNow = () => ({ ...draft.ctx.book, airports: known('airports') });
  // Where the records a refusal names are looked up.
  const named = () => [{ ...bookNow(), aircraft: known('aircraft'), people: known('people') }];
  // All that saving would write, onto the flight as it is stored now.
  const readAll = (values, latest) => {
    const form = readForm(values, start, original);
    const details = readDetails(values, start, original, bookNow(), zone);
    const custom = readCustom(values, start, original?.custom, latest?.custom);
    const lists = Object.entries(tables)
      .map(([key, table]) => readTable(key, table.read(), original?.[key], TABLES[key]));
    const patch = Object.assign({}, form.patch, details.patch, custom.patch, ...lists.map(list => list.patch));
    const unset = [...form.unset, ...details.unset, ...lists.flatMap(list => list.unset)];
    const least = approachCount(0, approachRows());
    const short = ('approaches' in patch || 'approachList' in patch)
      && (patch.approaches ?? latest?.approaches ?? 0) < least;
    return {
      patch,
      unset,
      problems: [...form.problems, ...details.problems, ...custom.problems, ...lists.flatMap(list => list.problems),
        ...short ? [`Approaches: the rows add up to ${least}, so the count cannot be less.`] : [],
        ...movedOn({ patch, unset }, original, latest), ...overwritten({ patch, unset }, original, latest, named())],
      warnings: details.warnings,
    };
  };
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
    showFullStops();
    showRoleTimes();
    showNightTime();
    showNightStops();
    showTimes();
    showHolding();
    if (!isNew || done) return;
    // During our own save the flight is in the book before the form is dropped.
    if (!saving) renewIfSaved();
    if (!draft.dirty()) {
      clearDraft(storage, flightId);
      kept = true;
      return;
    }
    const now = {
      bookId: draft.ctx.book.bookId, flightId, values: read(), added, zone,
      picByHand: changedByHand.has('pic'), dayByHand: dayTouched, ownApproaches: counter.own,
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

  // Only a warning. Changed when the answer changes, so that it is not announced again at each keystroke.
  const nightTime = el('div', { class: 'warning night-time wide', role: 'status' });
  const showNightTime = () => {
    const wanted = nightWithoutTime({ nightLdg: controls.nightLdg.value, night: controls.night.value });
    if (wanted === nightTime.childElementCount > 0) return;
    nightTime.replaceChildren(...wanted ? [el('p', {},
      'Night landings with no night time: check the night hours.')] : []);
  };

  // Also only a warning, for an imported flight whose blank full stops would take in the landings added.
  const nightStops = el('div', { class: 'warning night-stops wide', role: 'status' });
  const showNightStops = () => {
    const nightLdg = controls.nightLdg.value;
    const had = nightRaisedFrom(original, { nightLdg, nightFullStop: controls.nightFullStop.value });
    const text = had === null ? '' : `Night landings were ${had}. Night full stops is blank, so all `
      + `${Number(nightLdg)} will count as full stops. If fewer were, enter that number in Night full stops.`;
    if (text === nightStops.textContent) return;
    nightStops.replaceChildren(...text ? [el('p', {}, text)] : []);
  };

  // Also only a warning. Outside the groups, which may be closed over the hours it is about.
  const roleTimes = el('div', { class: 'warning role-times wide', role: 'status' });
  const showRoleTimes = () => {
    const { total, dual, sic, safety } = controls;
    const text = rolesOverTotal({ total: total.value, dual: dual.value, sic: sic.value, safety: safety.value });
    if (text === roleTimes.textContent) return;
    roleTimes.replaceChildren(...text ? [el('p', {}, text)] : []);
  };

  // Once shown it stays, so that a box being cleared does not go from under the pilot.
  const fullStops = el('div', { class: 'full-stops' }, fullStop.node,
    el('p', { class: 'note wide' }, 'Leave night full stops blank if every night landing was one. Enter a number '
        + 'only if fewer were: 0 means none, and night currency then counts none from this flight. '
        + 'Pressing minus on a blank box writes 0.'));
  fullStops.hidden = true;
  const showFullStops = () => {
    if (!fullStops.hidden) return;
    fullStops.hidden = !fullStopsShown({ nightLdg: controls.nightLdg.value, nightFullStop: controls.nightFullStop.value,
      tailwheel: !!known('aircraft').find(a => a.id === controls.aircraftId.value)?.tw });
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
      const old = original && (draft.ctx.book.flights.find(f => f.id === flightId) ?? original);
      const values = read();
      const form = readAll(values, old);
      const problems = [...form.problems];
      // Never saved as blank, or as the aircraft chosen before.
      if (aircraft.unresolved()) {
        problems.push(`Aircraft: “${aircraft.text.value}” does not name one aircraft. Choose one from the list.`);
      }
      // A half-typed date reads as blank.
      if (date.validity.badInput) problems.push('The date is incomplete or does not exist.');
      for (const { picked, label } of timeRows) {
        if (picked.validity.badInput) problems.push(`${label.textContent}: the date is incomplete or does not exist.`);
      }
      const flight = candidate(old, form, flightId);
      if (!problems.length) problems.push(...editProblems(old, flight).blocking);
      showProblems(problems);
      if (problems.length) return;

      if (form.warnings.length) {
        const go = await dialog({
          title: 'Check the times',
          body: form.warnings.map(text => el('p', {}, text)),
          actions: [['Keep editing', null], ['Save anyway', true, 'button primary']],
        });
        if (!go) return;
      }

      const matters = isNew || ['date', 'aircraftId', 'from', 'to', 'total', 'timeOut', 'timeOff', 'timeOn', 'timeIn'].some(key => key in form.patch);
      if (matters && duplicatesOf(flight, draft.ctx.book).length) {
        const go = await dialog({
          title: 'Possible duplicate',
          body: el('p', {}, `A flight on ${dateText(flight.date)} from ${flight.from} to ${flight.to} may be `
            + 'in the logbook already: another one has the same date, aircraft and airports and about the same time, '
            + 'or has the same date with an identical time out, off, on or in, or came from the same imported entry.'),
          actions: [['Cancel', null], ['Save anyway', true, 'button primary']],
        });
        if (!go) return;
      }
      let lost = [];
      let changed = true;
      const seen = draft.ctx.messages();
      let stale = [];
      const changedElsewhere = () => `Who ${stale.map(name => `“${name}”`).join(' and ')} is on this flight was `
        + 'changed elsewhere after you chose. Nothing was saved, and your choice was taken off. Check the name, '
        + 'choose again if needed, and save.';
      const stored = await draft.ctx.commit(latest => {
        stale = stalePicks(latest, flightId, readPicks(values.matches), values.passengers);
        if (stale.length) throw new Error(changedElsewhere());
        // Another tab may have changed the flight since. The other columns are stored as one, so they are
        // put together again from what is there now.
        const now = latest.flights.find(f => f.id === flightId);
        const custom = readCustom(values, start, original?.custom, (now ?? original)?.custom);
        const problems = [...custom.problems, ...movedOn(form, original, now),
          ...overwritten(form, original, now, [latest, ...named()])];
        if (problems.length) throw new Error(problems.join(' '));
        const { custom: earlier, ...patch } = form.patch;
        const entry = { id: flightId, isNew, ...form, patch: { ...patch, ...custom.patch }, added };
        lost = notStored(latest, entry);
        const saved = saveFlight(latest, entry);
        // After the flight is in the book. Who the names are may be all that changed.
        const withNames = planPicks(saved ?? latest, flightId, readPicks(values.matches));
        if (withNames.problem) throw new Error(withNames.problem);
        const next = withNames.book === (saved ?? latest) ? saved : withNames.book;
        changed = next !== null || isNew;
        return next;
      });
      if (!stored) {
        // So that the next press sees what is really stored.
        await draft.ctx.refresh();
        if (stale.length) {
          const off = new Set(stale.map(nameKey));
          picks = picks.filter(one => !off.has(nameKey(one.name)));
          draft.refreshBook();
          keep();
          showProblems([changedElsewhere()]);
        }
        return;
      }
      // Read before the draft goes.
      const unsaved = unreadableSolo(values.solo);
      forget();
      const warnings = [];
      if (unsaved) warnings.push(['Solo not saved', el('p', {}, unsaved)]);
      if (lost.length) {
        warnings.push(['Not everything typed was stored', lost.map(({ name, held, fields }) => el('p', {},
          held ? `${name} was already in your logbook and was kept as it is. `
            : `${name} was not added, because this flight does not use it. `,
          `Not stored: ${fields.map(([key, value]) => typedText(key, value)).join('; ')}.`))]);
      }
      draft.ctx.flightSaved(flight, draft.back, changed, { seen, warnings });
      if (values.timer) draft.ctx.timerSaved?.(values.timer, flight);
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
    draft.ctx.goBack(draft.back);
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
    restored && unreadableSolo(restored.values.solo)
      && el('div', { class: 'warning old-solo' }, el('p', {}, unreadableSolo(restored.values.solo))),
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
    el('div', { class: 'pair dated' }, field('Date', date), aircraft.node),
    pendingAircraft,
    el('div', { class: 'pair' }, from.node, to.node),
    unknown,
    el('div', { class: 'pair' }, field('Total hours', total, 'big'), copyField('PIC hours', pic, total, 'big')),
    picHint,
    roleTimes,
    el('div', { class: 'pair steps' }, day.node, nightLdg.node),
    fullStops, nightTime, nightStops,
    el('div', { class: 'pair steps ends' }, approaches.node, el('label', { class: 'check' }, holdingBox, 'Holding done')),
    approachNote,
    detailGroup('route', field('Show times in', zoneList, 'wide'), zoneProblem,
      el('p', { class: 'note wide' }, 'Times are stored in UTC. This list only changes how they are shown and typed.'),
      timeWarnings),
    detailGroup('meters'),
    detailGroup('takeoffs'),
    group('Night', ['night', ...detailKeys('night')], hoursField('night'), detailFields('night')),
    group('Instrument', ['actInst', 'simInst', 'safetyPilotIds', 'approachList', ...detailKeys('instrument')],
      hoursField('actInst'), simInst, safetyPilot, rowsNote, tables.approachList.node, detailFields('instrument')),
    group('Instruction received', ['dual', 'instructorIds', ...detailKeys('received')],
      hoursField('dual'), peopleField('instructorIds', 'Instructors'), detailFields('received')),
    group('Instructing', ['cfi', 'studentIds', ...detailKeys('instructing')], cfi,
      peopleField('studentIds', 'Students'), detailFields('instructing')),
    group('SIC and safety pilot', ['sic', 'safety', ...detailKeys('sic')], hoursField('sic'), hoursField('safety'),
      detailFields('sic')),
    group(DETAILS.get('people').title, ['crew'], tables.crew.node),
    detailGroup('events'),
    detailGroup('fuel'),
    detailGroup('performance'),
    group(DETAILS.get('other').title, [...detailKeys('other'), ...customKeys], detailFields('other'),
      customFields.length > 0 && el('p', { class: 'note wide' },
        'Columns that came with an import and have no box of their own. An emptied one is kept, blank.'),
      customFields),
    field('Passengers, separated by commas', passengers),
    suggestions,
    who,
    field('Notes', notes),
    offered && el('label', { class: 'check' }, correction, 'Correction entry (adds to totals, not a flight)'),
    // In the bar that is always on screen, so a refusal is never out of sight.
    el('div', { class: 'entry-actions' },
      problem,
      el('button', { type: 'button', class: 'button', 'data-action': 'cancel-flight', onclick: cancel }, 'Cancel'),
      save)));

  // As typing would: the date, the total, and each time with its date, in the zone this form shows.
  draft.fillTimer = async log => {
    const node = key => controls[key];
    const values = Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value]));
    const wanted = Object.entries({ date: log.date, ...log.total ? { total: log.total } : {}, ...log.moments })
      .flatMap(([key, value]) => boxes(key, value, zone));
    // What it filled before and no longer has, such as a time since removed from it.
    const gone = toClear(values, filled, log, zone)
      .flatMap(key => (key === 'total' ? [[key, '']] : [[key, ''], [`${key}Date`, '']]));
    const differing = [...wanted, ...gone].filter(([key, value]) => node(key).value !== value);
    if (differing.length && draft.dirty()) {
      const name = key => {
        const time = key.replace(/Date$/, '');
        if (key === 'date') return 'Date';
        if (key === 'total') return 'Total hours';
        return `${time === key ? '' : 'Date of '}${timeLabel(time, zone)}`;
      };
      const listed = list => {
        const found = list.filter(([key]) => node(key).value !== '')
          .map(([key]) => `${name(key)}: ${node(key).type === 'date' ? dateText(node(key).value) : node(key).value}`);
        // PIC that follows the total goes where it goes.
        if (list.some(([key]) => key === 'total') && !changedByHand.has('pic') && pic.value !== '') {
          found.push(`PIC hours: ${pic.value}`);
        }
        return found.join('; ');
      };
      const replaced = listed(differing.filter(([, value]) => value !== ''));
      const cleared = listed(differing.filter(([, value]) => value === ''));
      const yes = await dialog({
        title: 'Put the flight timer’s times in this flight?',
        body: [el('p', {}, 'A new flight is already half typed. The rest of it stays as it is.'),
          replaced && el('p', {}, `These would be replaced: ${replaced}.`),
          cleared && el('p', {}, `These would be cleared, as the timer filled them and no longer has them: ${cleared}.`)],
        actions: [['Leave it as it is', null], ['Put the times in it', true, 'button primary']],
      });
      if (!yes) return;
    }
    filled = filledAfter(values, filled, log, zone);
    for (const [key, value] of [...wanted, ...gone]) {
      node(key).value = value;
      changedByHand.add(key);
      delete exact[`${key}At`];
    }
    followTotal();
    timer = log.stamps;
    openGroups(read());
    keep();
  };

  for (const [key, control] of Object.entries(controls)) {
    control.addEventListener('input', () => {
      delete filled[key.replace(/Date$/, '')];
    });
  }

  // As the controls hold it, so that only the pilot's own changes count. Read once the form is built:
  // several controls are made along with it.
  const start = read();
  draft.dirty = () => !same(read(), start) || hasAdditions(added, draft.ctx.book);

  // Put back after `start` was read, so that it counts as the pilot's typing.
  if (restored) {
    for (const [key, node] of Object.entries(controls)) {
      if (['aircraftId', 'from', 'to'].includes(key) || typeof restored.values[key] !== 'string') continue;
      node.value = restored.values[key];
    }
    for (const [key, box] of [['from', from], ['to', to]]) {
      if (typeof restored.values[key] === 'string') box.set(restored.values[key]);
    }
    exact = Object.fromEntries(TIMES.map(key => `${key}At`).filter(at => typeof restored.values[at] === 'string')
      .map(at => [at, restored.values[at]]));
    if (restored.values.aircraftText) aircraft.setTyped(restored.values.aircraftText);
    else aircraft.set(restored.values.aircraftId ?? initial.aircraftId);
    showPending();
    correction.checked = !!restored.values.correction;
    holdingValue = restored.values.holding ?? '';
    heldTracking = restored.values.tracking ?? '';
    heldSolo = restored.values.solo ?? heldSolo;
    timer = restored.values.timer ?? '';
    filled = restored.values.timerFilled ? JSON.parse(restored.values.timerFilled) : {};
    for (const key of Object.keys(chosen)) chosen[key] = [...restored.values[key] ?? []];
    for (const draw of draws) draw();
    showSafety();
    showSuggestions();
    picks = readPicks(restored.values.matches);
    showSuggestions();
    for (const [key, table] of Object.entries(tables)) table.fill(restoreRows(restored.values[key], TABLES[key]));
    counter.restore(typeof restored.ownApproaches === 'string' ? restored.ownApproaches : approaches.input.value,
      approaches.input.value, approachRows());
    if (restored.picByHand) changedByHand.add('pic');
    dayTouched = !!restored.dayByHand;
    showUnknown();
  }
  if (restored) exactFor = datedNow();
  openGroups(read());
  showFullStops();
  showWarnings();
  showRoleTimes();
  showNightTime();
  showNightStops();
  showTimes();
  showApproaches();
  showHolding();
  return draft;
}

// `back` is where the form was opened from, to return to: {view, params, drill}.
export function render(root, ctx, { id = NEW, back = { view: 'flights', params: {} } } = {}) {
  let draft = drafts.get(id);
  // An untouched form is made again from the book, and in the zone, as they are now.
  if (!draft || ((draft.book !== ctx.book || draft.deviceZone !== readZone(storage)) && !draft.dirty())) {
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
  draft.back = back;
  draft.checkStale();
  // An edit, another tab or a merge may have changed the aircraft or airports.
  draft.refreshBook();
  root.append(draft.node);
}
