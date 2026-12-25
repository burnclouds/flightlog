// Adding and editing aircraft, and editing what the book already holds.

import { el, dialog, field, textInput, ask } from './dom.js';
import { makeAircraft, aircraftEdit, addAirport } from '../flightform.js';
import { editRecord } from '../view.js';
import { findListed, listedRecord } from '../airports.js';
import { askAirport, editAirport, airportList, describeAirport } from './airport.js';

const CATEGORIES = [['SEL', 'Single-engine land'], ['MEL', 'Multi-engine land'], ['SES', 'Single-engine sea'],
  ['MES', 'Multi-engine sea'], ['ROTO', 'Rotorcraft'], ['SIM', 'Simulator or training device']];

function aircraftFields(record = {}) {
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
  return {
    nodes: [
      field('Model', model), field('Category and class', category),
      el('div', { class: 'checks' }, flags.map(([, label, box]) => el('label', { class: 'check' }, box, label))),
    ],
    values: () => ({
      model: model.value, category: category.value,
      ...Object.fromEntries(flags.map(([name, , box]) => [name, box.checked])),
    }),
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
    return edit.problem ? edit : { record: edit.values };
  }, { action: 'Keep changes' });
}

// The edit form for an aircraft or an airport. Resolves to the changed values, or null.
export const editValues = (list, record) => (list === 'airports' ? editAirport : editAircraft)(record);

// Edits a record of the book and writes it there.
export async function changeRecord(ctx, list, record) {
  const values = await editValues(list, record);
  if (values && Object.keys(values).length) await ctx.commit(latest => editRecord(latest, list, record.id, values));
  else await ctx.refresh();
}

// For a flight already saved: offers the airport and, once confirmed, writes it to the book.
export async function offerAirport(ctx, airport) {
  const listed = findListed(await airportList(), airport);
  let record = null;
  let choice = 'enter';
  if (listed) {
    choice = await dialog({
      title: `Add ${listed.code}?`,
      body: el('p', {}, `In the airport list: ${describeAirport(listed)}`),
      actions: [['Cancel', null], ['Enter it yourself', 'enter'], ['Add', 'add', 'button primary']],
    });
  }
  if (choice === 'add') record = listedRecord(listed);
  else if (choice === 'enter') record = await askAirport(airport, ctx.book.airports);
  if (record?.existing) await changeRecord(ctx, 'airports', record.existing);
  else if (record) await ctx.commit(latest => addAirport(latest, record));
}
