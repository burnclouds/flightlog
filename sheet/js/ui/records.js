// Adding and editing aircraft, and editing what the book already holds.

import { el, dialog, field, textInput, ask } from './dom.js';
import { makeAircraft, aircraftEdit, addAircraft, addAirport, codesTaken } from '../flightform.js';
import { typedText } from '../labels.js';
import { editRecord } from '../view.js';
import { findListed, listedFor } from '../airports.js';
import { AIRCRAFT_GROUP, aircraftValues, readAircraft } from '../detailform.js';
import { askAirport, editAirport, airportList, describeAirport } from './airport.js';
import { renameRecord } from './rename.js';

const CATEGORIES = [['SEL', 'Single-engine land'], ['MEL', 'Multi-engine land'], ['SES', 'Single-engine sea'],
  ['MES', 'Multi-engine sea'], ['ROTO', 'Rotorcraft'], ['SIM', 'Simulator or training device']];

function aircraftFields(existing) {
  const record = existing ?? {};
  const model = textInput('model');
  model.value = record.model ?? '';
  const known = CATEGORIES.some(([value]) => value === (record.category ?? ''));
  const category = el('select', { name: 'category' }, el('option', { value: '' }, 'Choose…'),
    CATEGORIES.map(([value, label]) => el('option', { value }, label)),
    !known && record.category && el('option', { value: record.category }, record.category));
  category.value = record.category ?? '';
  const flags = [['rg', 'Retractable gear'], ['hp', 'High performance'], ['tw', 'Tailwheel']].map(([name, label]) => {
    const box = el('input', { type: 'checkbox', name });
    box.checked = !!record[name];
    return [name, label, box];
  });
  const details = detailFields(existing);
  // As the boxes themselves hold it: a box drops line breaks.
  const start = { model: model.value };
  return {
    nodes: [
      field('Model', model), field('Category and class', category),
      el('div', { class: 'checks' }, flags.map(([, label, box]) => el('label', { class: 'check' }, box, label))),
      details.node,
    ],
    values: () => {
      const read = details.read();
      // Opened, so that the box a refusal names can be seen.
      if (read.problems.length) details.node.open = true;
      return {
        model: model.value, category: category.value, start, details: read,
        ...Object.fromEntries(flags.map(([name, , box]) => [name, box.checked])),
      };
    },
  };
}

// The closed group of extra details of `record`, or of a new aircraft.
function detailFields(record) {
  const shown = aircraftValues(record ?? {});
  const controls = {};
  const nodes = AIRCRAFT_GROUP.fields.map(({ key, label, kind }) => {
    const control = kind === 'flag'
      ? el('select', { name: key }, [['', 'Not recorded'], ['yes', 'Yes'], ['no', 'No']]
        .map(([value, text]) => el('option', { value }, text)))
      : textInput(key, kind === 'number' ? { inputmode: 'decimal' } : {});
    control.value = shown[key];
    controls[key] = control;
    const stored = record?.[key];
    const odd = kind === 'flag' && stored !== undefined && stored !== null && typeof stored !== 'boolean';
    return [field(label, control), odd && el('p', { class: 'note wide', 'data-kept': key },
      `${label} holds “${typeof stored === 'object' ? JSON.stringify(stored) : stored}”, which is not Yes or No. `
      + 'It is kept unless you choose one.')];
  });
  const read = () => Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value]));
  const start = read();
  return {
    node: el('details', { class: 'group' }, el('summary', {}, AIRCRAFT_GROUP.title),
      el('div', { class: 'group-fields' }, nodes)),
    read: () => readAircraft(read(), start, record ?? null),
  };
}

// Resolves to the record, not yet in the book, to {existing} to be edited, or to null.
export function askAircraft(aircraft) {
  const tail = textInput('tail', { class: 'code', autocapitalize: 'characters' });
  const fields = aircraftFields();
  return ask('New aircraft', [field('Tail number', tail), ...fields.nodes],
    () => makeAircraft({ tail: tail.value, ...fields.values() }, aircraft), { offerEdit: true });
}

function editAircraft(record) {
  const fields = aircraftFields(record);
  return ask(`Edit ${record.tail}`, fields.nodes, () => {
    const edit = aircraftEdit(record, fields.values());
    return edit.problem ? edit : { record: { values: edit.values, unset: edit.unset } };
  }, { action: 'Keep changes' });
}

// The edit form for an aircraft or an airport. Resolves to {values, unset}, what was changed, or null.
// `airports` are those known, whose codes another cannot have, and `flights` the book's.
export async function editValues(list, record, airports, flights, options) {
  if (list !== 'airports') return editAircraft(record);
  const values = await editAirport(record, airports, flights, options);
  return values?.renamed ? values : values && { values, unset: [] };
}

// Edits a record of the book and writes it there. `canRename` offers to say that an airport was renamed.
export async function changeRecord(ctx, list, record, airports = ctx.book.airports, { canRename = false } = {}) {
  const edit = await editValues(list, record, airports, ctx.book.flights, { canRename });
  if (edit?.renamed) return renameRecord(ctx, record);
  if (edit && (Object.keys(edit.values).length || edit.unset.length)) {
    const { values, unset } = edit;
    const kept = await ctx.commit(latest => {
      // Another tab may have given one of the codes to another airport meanwhile.
      const taken = values.aliases && codesTaken(latest.airports, { ...record, ...values }, values.aliases, record.aliases);
      if (taken) {
        const lost = Object.entries(values).map(([key, value]) => typedText(key, value)).join('; ');
        throw new Error(`${taken} Not saved for ${record.code}: ${lost}.`);
      }
      return editRecord(latest, list, record.id, values, new Date(), { unset, from: record });
    });
    // Refused: the page is brought up to date, so that editing again starts from what is stored.
    if (!kept) await ctx.refresh();
  } else await ctx.refresh();
}

// A new aircraft or airport, not for any one flight: asked for, then written to the book. `chose` is told the ID of
// the record to show, before the page is drawn again.
export async function newRecord(ctx, list, chose) {
  const planes = list === 'aircraft';
  const record = planes ? await askAircraft(ctx.book.aircraft) : await askAirport('', ctx.book.airports, ctx.book.flights, { fromList: true });
  if (record?.existing) {
    chose(record.existing.id);
    // Shown in its box even if the edit is given up.
    ctx.refreshView();
    await changeRecord(ctx, list, record.existing, undefined, { canRename: !planes });
  } else if (record) {
    chose(record.id);
    const kept = await ctx.commit(latest => {
      const next = (planes ? addAircraft : addAirport)(latest, record);
      if (next) return next;
      // Another tab has added it meanwhile: what was typed here is not in that one.
      const typed = Object.entries(record).filter(([key, value]) => key !== 'id' && value !== '' && value !== false)
        .map(([key, value]) => typedText(key, value)).join('; ');
      throw new Error(`${record.tail ?? record.code} was added in another tab meanwhile. Not saved: ${typed}.`);
    });
    if (!kept) await ctx.refresh();
  } else await ctx.refresh();
  // The button pressed has been drawn over.
  document.querySelector(`[data-action="new-${list}"]`)?.focus({ preventScroll: true });
}

// For a flight already saved: offers the airport and, once confirmed, writes it to the book.
export async function offerAirport(ctx, airport) {
  const listed = findListed(await airportList(), airport);
  let record = null;
  let choice = 'enter';
  const found = listed && listedFor(ctx.book.airports, listed);
  if (listed) {
    choice = await dialog({
      title: `Add ${found.code}?`,
      body: el('p', {}, `In the airport list: ${describeAirport(found)}`),
      actions: [['Cancel', null], ['Enter it yourself', 'enter'], ['Add', 'add', 'button primary']],
    });
  }
  if (choice === 'add') record = found;
  else if (choice === 'enter') record = await askAirport(airport, ctx.book.airports, ctx.book.flights);
  if (record?.existing) await changeRecord(ctx, 'airports', record.existing);
  else if (record) await ctx.commit(latest => addAirport(latest, record));
}
