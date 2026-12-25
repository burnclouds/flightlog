// The columns kept from an import that have no field of their own, as form text and back. No DOM or storage.

import { same } from './merge.js';
import { changedElsewhere, nowAndMine } from './view.js';

const columns = custom => (
  custom !== null && typeof custom === 'object' && !Array.isArray(custom) ? Object.entries(custom) : []);

const shown = value => (value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value ?? ''));

// {customName0, customValue0, customName1, ...}, in the order stored.
export const customValues = custom => Object.fromEntries(columns(custom).flatMap(([name, value], i) => [
  [`customName${i}`, name], [`customValue${i}`, shown(value)]]));

// A plain decimal, short enough to be held exactly.
const PLAIN = /^-?(0|[1-9]\d*)(\.\d+)?$/;
const isPlain = text => PLAIN.test(text) && text.replace(/\D/g, '').length <= 15;

// What is typed over a number stays one if it can.
const typed = (text, before) => (typeof before === 'number' && isPlain(text.trim()) ? Number(text) : text);

// {patch, problems}. Only what the pilot changed is written, onto `latest`: the columns as stored now. A
// column is never taken away; one emptied stays, blank. One that was changed, renamed or taken away elsewhere
// is not written over or put back.
export function readCustom(values, start, custom, latest) {
  const problems = [];
  const moved = [];
  const before = new Map(columns(custom));
  const stored = new Map(columns(latest));
  const edits = new Map();
  columns(custom).forEach(([name, value], i) => {
    const [nameKey, valueKey] = [`customName${i}`, `customValue${i}`];
    const renamed = values[nameKey] !== start[nameKey];
    const changed = values[valueKey] !== start[valueKey];
    if (!renamed && !changed) return;
    const next = renamed ? values[nameKey].trim() : name;
    if (!next) problems.push(`Other columns: “${name}” needs a name.`);
    const mine = changed ? typed(values[valueKey], value) : value;
    const now = stored.get(name);
    if (!stored.has(name)) {
      // Given the same name elsewhere, and the same value if that was changed here: nothing is left to do.
      const done = renamed && !before.has(next) && stored.has(next) && (!changed || same(stored.get(next), mine));
      if (done) return;
      moved.push(`the column “${name}” is no longer there, yours is ${renamed ? `“${next}” with ` : ''}“${shown(mine)}”`);
    } else if (changed && !same(now, value) && !same(now, mine)) {
      moved.push(`the column “${name}” ${nowAndMine(null, now, mine)}`);
    }
    edits.set(name, { name: next, changed, value: mine });
  });
  if (moved.length) problems.push(changedElsewhere(moved));
  if (!edits.size || problems.length) return { patch: {}, problems };

  const found = columns(latest).map(([name, value]) => {
    const edit = edits.get(name);
    return edit ? [edit.name, edit.changed ? edit.value : value] : [name, value];
  });
  const names = found.map(([name]) => name);
  for (const twice of new Set(names.filter((name, i) => name && names.indexOf(name) !== i))) {
    problems.push(`Other columns: two are named “${twice}”.`);
  }
  return problems.length ? { patch: {}, problems } : { patch: { custom: Object.fromEntries(found) }, problems };
}
