// The two windows of an airport that was renamed: which airport it is now, then all that will change, which the
// pilot confirms. Nothing is written before that.

import { el, dialog } from './dom.js';
import { searchBox } from './searchbox.js';
import { airportList } from './airport.js';
import { findListed, listedFor } from '../airports.js';
import { distanceNm } from '../calc.js';
import { findAirport } from '../model.js';
import { garminCode, position as fullPosition, renameAirport, renamePlan } from '../rename.js';
import { matchAirports } from '../search.js';

const label = a => [a.code, a.name].filter(Boolean).join(' · ');
const squeeze = text => text.replace(/\s+/g, '').toUpperCase();
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const position = ({ lat, lon }) => [lat, lon].map(n => (Number.isFinite(n) ? n.toFixed(4) : 'none')).join(', ');

// Resolves to the airport chosen, a record of the book or one of the public list to be added, or to null.
async function choose(ctx, old) {
  const list = await airportList();
  const others = () => ctx.book.airports.filter(a => a.id !== old.id);
  const offered = new Map(others().map(a => [a.id, a]));
  // The airport a code stands for: the logbook's before the list's.
  const airportFor = code => {
    const own = findAirport(others(), code);
    const listed = own ? null : findListed(list, code);
    const found = own ?? (listed && listedFor(others(), listed));
    if (!found) return null;
    const record = others().find(a => a.id === found.id) ?? found;
    offered.set(record.id, record);
    return record;
  };
  const box = searchBox({
    name: 'renamed-to', label: 'The airport it is now',
    emptyText: 'No airport matches.', chooseText: 'Choose an airport from the list.',
    options: query => matchAirports(others(), list, query).flatMap(({ value }) => {
      const found = airportFor(value);
      if (!found) return [];
      const inBook = others().some(a => a.id === found.id);
      return [{ value: found.id, label: inBook ? label(found) : `${label(found)} (from the airport list)` }];
    }),
    resolve: text => {
      if (!text.trim()) return '';
      const line = others().filter(a => squeeze(label(a)) === squeeze(text));
      return (line.length === 1 ? line[0] : airportFor(squeeze(text)))?.id ?? null;
    },
    labelFor: id => (offered.has(id) ? label(offered.get(id)) : ''),
  });
  const problem = el('p', { class: 'warning', role: 'alert' });
  box.field.addEventListener('input', () => { problem.textContent = ''; });
  let plan = null;
  const chosen = await dialog({
    title: `${old.code} was renamed`,
    body: [
      el('p', {}, `Choose the airport that ${label(old)} is now, from your logbook or the public US airport list. `
        + 'Nothing changes until you confirm on the next window.'),
      box.node, problem,
    ],
    actions: [['Cancel', null], ['Show what will change', 'next', 'button primary']],
    check: () => {
      const target = offered.get(box.field.value);
      if (!target) {
        problem.textContent = box.unresolved() ? '' : 'Choose an airport from the list first.';
        return false;
      }
      plan = renamePlan(ctx.book, old.id, target);
      problem.textContent = plan.problem ?? '';
      if (plan.problem) problem.scrollIntoView({ block: 'nearest' });
      return !plan.problem;
    },
  });
  return chosen ? { target: offered.get(box.field.value), plan } : null;
}

const distanceText = ({ distance }) => (distance === null ? 'unknown distance' : `${distance.toFixed(1)} nm`);
const countsText = ({ isXc, xcUnknown }) => (xcUnknown ? 'cross-country unknown' : isXc ? 'cross-country' : 'not cross-country');

// A simulator session may have no total.
const timeText = ({ total, simTime }) => (Number.isFinite(total) ? `, ${total} h` : Number.isFinite(simTime) ? `, ${simTime} h simulator` : '');

// How to undo it, with all that must be typed again: the record is gone, and the public list may not have it.
function undoSteps({ old, target, moved, before, ends }) {
  const others = moved.filter(code => code !== old.code);
  const from = ends.includes(old.code) ? old.code : ends[0];
  const values = [['name', old.name], ['state', old.state], ['position', fullPosition(old)]]
    .map(([name, value]) => `${name} ${value || 'none'}`).join('; ');
  return el('div', { class: 'note', 'data-list': 'undo' },
    el('p', {}, 'To undo it later:'),
    el('ol', {},
      el('li', {}, `On the Summary, edit ${target.code} and take ${moved.join(', ')} out of Other codes.`),
      el('li', {}, from ? `Under Flights, open a flight logged as ${from} and press Add ${from}.${from === old.code ? '' : ` Change its code to ${old.code}.`}`
        : `No flight starts or ends at ${old.code}, so it can be added only with a new one: type ${old.code} as its airport, then press Add ${old.code}. It is stored when you save that flight.`),
      el('li', {}, `If the airport list has it, choose Enter it yourself. Type what it has now, so note this: ${values}.`),
      others.length > 0 && el('li', {}, `Put ${others.join(', ')} under its Other codes.`),
      before.length > 0 && el('li', {}, `${before.join(', ')} came with an earlier rename to ${old.code}. After these steps `
        + `flights logged so still find ${old.code}, but upload files have ${before.join(', ')} as logged, not ${old.code}.`)));
}

// What the upload files will have.
function uploadText({ old, target, ordinary }) {
  return `The upload files for Garmin and ForeFlight, which the sheet version makes, will have the new code where ${old.code} was logged: `
    + `${garminCode([target], target.code)} for Garmin and ${target.code} for ForeFlight. The export page lists each. `
    + `Route and remarks go out as logged${ordinary.length ? `, and so ${ordinary.length === 1 ? 'does the other code' : 'do the other codes'} ${ordinary.join(', ')}` : ''}.`;
}

// All that will change, in words.
function said(plan) {
  const { old, target, added, gains, flights, loggedAs, changed, lost } = plan;
  // Those that change what counts as cross-country come first: they change totals.
  const flips = one => one.was.isXc !== one.now.isXc || one.was.xcUnknown !== one.now.xcUnknown;
  const counted = changed.filter(flips).length;
  const ordered = [...changed].sort((a, b) => flips(b) - flips(a));
  const apart = [old, target].every(a => Number.isFinite(a.lat) && Number.isFinite(a.lon))
    ? ` They are ${distanceNm(old, target).toFixed(1)} nm apart.` : '';
  return [
    el('p', {}, `${label(old)} will be removed from your airports. `
      + (added ? `${label(target)} will be added from the airport list` : `${label(target)} stays`)
      + (gains.length ? `, with ${gains.join(', ')} under Other codes.` : '. It has the old codes under Other codes already.')),
    el('p', {}, flights ? `${plural(flights, 'flight')} ${flights === 1 ? 'uses' : 'use'} ${loggedAs.join(', ')}. `
      + `Flights are not rewritten: these codes will find ${target.code}.` : 'No flight uses the old codes.'),
    el('p', {}, `Position of ${old.code}: ${position(old)}. Position of ${target.code}: ${position(target)}.${apart}`),
    lost.length ? el('div', {},
      el('p', { class: 'warning' }, `Only on ${old.code}, and gone with it (${target.code} is not changed to match):`),
      el('ul', { 'data-list': 'lost' }, lost.map(one => el('li', {}, `${one.label}: ${one.was} (${target.code}: ${one.now})`))))
      : el('p', {}, `${target.code} holds everything else that ${old.code} does.`),
    changed.length ? el('div', {},
      el('p', { class: 'warning' }, `Distance or cross-country changes for ${plural(changed.length, 'flight')}; `
        + `cross-country status changes for ${counted}:`),
      el('ul', { class: 'renamed-flights', 'data-list': 'changed' }, ordered.map(one => el('li', {},
        `${one.date} ${one.from}–${one.to}${timeText(one)}: ${distanceText(one.was)}, ${countsText(one.was)} → `
        + `${distanceText(one.now)}, ${countsText(one.now)}`))))
      : el('p', {}, 'No flight’s distance or cross-country changes.'),
    el('p', {}, uploadText(plan)),
    undoSteps(plan),
  ];
}

// What the pilot was told, without the times that the next reading of the plan gives anew.
const told = plan => JSON.stringify({ ...plan, target: { ...plan.target, updated: '', source: '' } });

export async function renameRecord(ctx, record) {
  const old = ctx.book.airports.find(a => a.id === record.id);
  const picked = old && await choose(ctx, old);
  if (picked) {
    const { target, plan } = picked;
    const answer = await dialog({
      title: `Rename ${old.code} to ${plan.target.code}?`,
      body: said(plan),
      fromTop: true,
      actions: [['Cancel', null], ['Rename airport', 'rename', 'button primary']],
    });
    if (answer) {
      const kept = await ctx.commit(latest => {
        const now = renamePlan(latest, old.id, target);
        if (now.problem) throw new Error(`${now.problem} Nothing was changed.`);
        if (told(now) !== told(plan)) {
          throw new Error('The logbook changed while this was open, so nothing was changed. Edit the airport to try again.');
        }
        return renameAirport(latest, old.id, target);
      });
      if (kept) return;
    }
  }
  // Other tabs were not looked at while a window was open.
  await ctx.refresh();
}
