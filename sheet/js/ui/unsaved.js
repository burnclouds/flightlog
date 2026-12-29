// The list "Changes since your last save", each with an Undo. What may be undone, and how, is in undo.js.

import { el, dialog } from './dom.js';
import { lineFields, lineTitles, stays, wouldDouble } from '../undo.js';

const PAGE = 50;
const KINDS = { added: 'Added', changed: 'Changed', deleted: 'Deleted', marks: 'Import page', matches: 'Names', pins: 'Changed' };
const LONG = 160;

// Kept while the pilot visits other pages, and while the page is drawn again after an undo.
let query = '';
let limit = PAGE;
// What the last press came to: {key, text}, with the key of a line that was not undone.
let said = null;
let pressed = false;

export function resetList() {
  query = '';
  limit = PAGE;
  said = null;
}

// On coming to the page: the search stays, what the last press said does not.
export const clearSaid = () => { said = null; };

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

// A long value, such as an imported entry, is closed until it is asked for.
const value = text => (text.length > LONG
  ? el('details', {}, el('summary', {}, `${text.slice(0, 40)}…`), text) : text);

const table = fields => el('div', { class: 'change' }, el('table', {},
  el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'Last save'), el('th', {}, 'Now'))),
  el('tbody', {}, fields.map(({ label, before, after }) => el('tr', {},
    el('th', { scope: 'row' }, label), el('td', {}, value(before)), el('td', {}, value(after)))))));

const facts = fields => el('dl', { class: 'facts' }, fields.map(({ label, after }) => el('div', {},
  el('dt', {}, label), el('dd', {}, value(after)))));

const REST = 'the next save records what you undid or removed, for any copy that still has it. There is nothing left to undo in that.';

function firstLine({ lines, count, drive, rest }) {
  if (lines) {
    if (!lines.length && rest) return `Your entries are as they were at your last save, but ${REST}`;
    if (!lines.length) return 'Nothing has changed since your last save.';
    const kinds = Object.entries({ added: 'added', changed: 'changed', deleted: 'deleted', marks: 'from the import page', matches: 'of names', pins: 'of pinned calculators' })
      .map(([kind, word]) => [lines.filter(line => line.kind === kind).length, word]).filter(([n]) => n);
    return `${kinds.map(([n, word]) => `${n.toLocaleString('en-US')} ${word}`).join(', ')}. The latest is first.${rest ? ` Also, ${REST}` : ''}`;
  }
  const where = drive ? 'what the file in Google Drive holds' : 'what was last saved to a file on this device';
  return count ? `${plural(count, 'entry', 'entries')} may not be saved. Flightlog has no record of ${where}, so it cannot tell which of `
    + 'them are changes, and offers no Undo. Press Quick Save once, and later changes are listed here.'
    : `Flightlog has no record of ${where}.`;
}

// `ctx.unsaved` is {lines, count, saved, drive}, and `ctx.undo(line)` resolves to why it was not done, or to null.
// `ctx.typing(line)` says why a form with something typed in it stands in the way, or is null.
export function render(root, ctx) {
  const { book, unsaved } = ctx;
  const { lines, saved } = unsaved;
  const titleOf = lines && lineTitles(book, saved);
  const named = (lines ?? []).map(line => ({ line, title: titleOf(line) }));
  const list = el('ul', { class: 'changes' });
  const foot = el('div', { class: 'changes-foot' });

  async function press(line, title) {
    if (pressed) return;
    pressed = true;
    try {
      await undo(line, title);
    } finally {
      pressed = false;
    }
  }

  async function undo(line, title) {
    said = null;
    const stop = ctx.typing(line);
    if (stop) said = { key: line.key, text: stop };
    else {
      const doubles = wouldDouble(book, line, saved);
      if (line.kind !== 'deleted' || doubles.length) {
        const yes = await dialog({
          fromTop: true,
          ...question(line, title, doubles),
        });
        if (!yes) {
          focusOn(line.key);
          return;
        }
      }
      const problem = await ctx.undo(line);
      said = problem ? { key: line.key, text: problem } : { key: null, text: `Undone: ${title}.` };
    }
    // Where the line was in the list, so that the next one takes the focus once it is gone.
    const at = shown().findIndex(one => one.line.key === line.key);
    ctx.refreshView();
    focusOn(line.key, at);
  }

  // What the pilot is asked before anything is taken out of the logbook. A deleted entry only comes back, and is asked
  // about if that leaves a flight there twice.
  function question(line, title, doubles) {
    const fields = lineFields(line, book, saved);
    if (line.kind === 'added') {
      return {
        title: 'Undo this and take it out?',
        body: [el('p', {}, `${title}. It was added after your last save. This takes it out of the logbook with all of the below, and out of `
          + 'your other copies when you merge. It cannot be brought back here.'), facts(fields)],
        actions: [['Keep it', null], ['Take it out', true, 'button primary']],
      };
    }
    const actions = [['Keep it', null], ['Put it back', true, 'button primary']];
    if (line.kind === 'matches') {
      return { title: 'Undo this match of a name?', actions, body: el('p', {}, `${title}. It goes back to how it was at your last save. What you typed is not changed.`) };
    }
    if (line.kind === 'pins') {
      return { title: 'Undo this change of the pinned calculators?', actions, body: [el('p', {}, 'They go back to what they were at your last save.'), table(fields)] };
    }
    if (line.kind === 'marks') {
      return { title: 'Undo these marks?', actions, body: el('p', {}, `${title}. These go back to what they were at your last save.`) };
    }
    const twice = doubles.length > 0 && el('p', { class: 'warning' }, `This may leave the flight in your logbook twice, and it then counts twice in `
      + `every total. The other is ${doubles.slice(0, 3).join('; ')}${doubles.length > 3 ? `; and ${doubles.length - 3} more` : ''}.`);
    if (line.kind === 'deleted') return { title: 'Put it back, though it may be there twice?', actions, body: [el('p', {}, `${title}.`), twice] };
    const never = line.list === 'pilot' && Date.parse(line.was.updated) === 0;
    return {
      title: 'Put the saved values back?',
      actions,
      body: [el('p', {}, `${title}. The values under “Now” will be gone, also from your other copies when you merge. They cannot be brought back here.`),
        twice,
        never && el('p', { class: 'warning' }, 'No pilot details were in your last save, so this leaves them blank. A merge can then blank older '
          + 'pilot details in another copy too.'),
        table(fields)],
    };
  }

  // Of the page as drawn now, which may be another than the one the press was on.
  function focusOn(key, at = -1) {
    const buttons = [...document.querySelectorAll('.changes [data-undo]')];
    const button = buttons.find(one => one.dataset.undo === key) ?? buttons[Math.min(at, buttons.length - 1)]
      ?? document.getElementById('changes-title');
    button?.focus({ preventScroll: true });
    button?.closest('li')?.scrollIntoView({ block: 'nearest' });
  }

  function item({ line, title }) {
    const { kind, key, rename } = line;
    const why = stays(line);
    const refused = said?.key === key && el('p', { class: 'warning', role: 'alert' }, said.text);
    return el('li', { 'data-change': kind },
      el('div', { class: 'change-head' },
        el('p', {}, el('span', { class: `kind kind-${kind}` }, rename ? 'Renamed' : KINDS[kind]), ' ', title),
        !why && el('button', { type: 'button', class: 'button', 'data-undo': key, 'aria-label': `Undo: ${title}`, onclick: () => press(line, title) }, 'Undo')),
      (kind === 'changed' || kind === 'pins') && table(lineFields(line, book, saved)),
      kind === 'marks' && el('p', { class: 'note' }, 'Undo sets these marks back to what they were at your last save.'),
      kind === 'matches' && el('p', { class: 'note' }, 'Undo makes this name count as it did at your last save. What you typed is not changed.'),
      rename && el('p', { class: 'note' }, 'A rename changes more than one airport, so it is not undone here. ',
        el('a', { href: ctx.renameHelp, target: '_blank', rel: 'noopener' }, 'How to undo a rename')),
      why && !rename && el('p', { class: 'note' }, why),
      refused);
  }

  const shown = () => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return named.filter(({ line, title }) => {
      const text = `${KINDS[line.kind]} ${title}`.toLowerCase();
      return words.every(word => text.includes(word));
    });
  };
  function draw() {
    const found = shown();
    list.replaceChildren(...found.slice(0, limit).map(item));
    foot.replaceChildren(...[
      found.length > limit && el('button', {
        type: 'button', class: 'button', 'data-action': 'more-changes',
        onclick: () => {
          const next = limit;
          limit += PAGE;
          draw();
          list.children[next]?.querySelector('button, a')?.focus();
        },
      }, `Show ${Math.min(PAGE, found.length - limit)} more`),
      named.length > PAGE && el('p', { class: 'note', role: 'status' }, `${Math.min(limit, found.length).toLocaleString('en-US')} of ${plural(found.length, 'change')} shown.`),
    ].filter(Boolean));
  }

  // On its line, unless that has gone from the list.
  const apart = said && !lines?.some(line => line.key === said.key);
  if (named.length <= PAGE) query = '';
  const find = (named.length > PAGE || query) && el('input', { type: 'search', name: 'find-change', autocomplete: 'off', value: query, oninput: event => {
    query = event.target.value;
    limit = PAGE;
    draw();
  } });
  draw();
  root.append(el('section', { class: 'pilot unsaved-list', 'aria-labelledby': 'changes-title' },
    el('h2', { id: 'changes-title', tabindex: '-1' }, 'Changes since your last save'),
    el('p', {}, firstLine(unsaved)),
    el('p', { class: said?.key ? 'warning' : 'undone', role: 'status' }, apart ? said.text : ''),
    find && el('label', { class: 'field' }, el('span', {}, 'Find a change (date, airport, tail number, Added…)'), find),
    list, foot));
}
