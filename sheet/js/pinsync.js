// The pinned calculators as the logbook holds them: one record in its `deleted` list, beside the marks of keep.js,
// which every version of the app keeps through a save and a merge, the newest of one ID winning.
//   {id: 'pins:calculator', updated, removed: false, pins: [tool IDs]}
// calculator/pins.js keeps the working copy on the device, as {ids, updated}. No DOM or storage.

import { PINS_ID, isBlank } from './model.js';
import { isSample } from './sample.js';
import { TOOLS } from '../calculator/tools/index.js';
import { shownPins } from '../calculator/pins.js';

// The record, or null where there is none that can be read.
export const pinRecord = book => book?.deleted.find(mark => mark.id === PINS_ID && Array.isArray(mark.pins)) ?? null;

export const withPins = (book, { ids, updated }) => ({
  ...book,
  deleted: [...book.deleted.filter(mark => mark.id !== PINS_ID), { id: PINS_ID, updated, removed: false, pins: [...ids] }],
});

export const pinList = record => (record?.pins ?? []).filter(id => typeof id === 'string');

export const samePins = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

export const pinTitles = record => shownPins(pinList(record), TOOLS)
  .map(id => TOOLS.find(tool => tool.id === id)?.title ?? id).join(', ') || 'None';

export const pinFields = (was, now) => [{ label: 'Pinned', before: pinTitles(was), after: pinTitles(now) }];

// What brings the logbook and the device together, the newest change winning: {device: {ids, updated}} to be kept on
// the device, {book: {ids, updated}} to be written into the logbook, or null. `device` is null where nothing was ever
// pinned or unpinned there. At one moment the logbook's stand.
export function reconcile(book, device) {
  if (isSample(book)) return null;
  const record = pinRecord(book);
  const held = record && { ids: pinList(record), updated: record.updated };
  const later = held && device ? Date.parse(device.updated) - Date.parse(held.updated) : 0;
  if (held && (!device || later < 0 || (later === 0 && !samePins(device.ids, held.ids)))) return { device: held };
  // Not into a logbook with nothing in it, which an earlier version would then take for one in use.
  if (!device || isBlank(book)) return null;
  if (held) return later > 0 ? { book: device } : null;
  return device.ids.length || Date.parse(device.updated) > 0 ? { book: device } : null;
}
