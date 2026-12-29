// The pop-up of History: one dialog for a trail of figures, each a step in the browser's history, so that
// Back goes up a step. Close and Escape shut it. The path is kept in history.state.drill and nowhere else.

import { el } from './dom.js';
import { drillBody } from './drillview.js';
import { drillView } from '../drill.js';

// What the History page is showing: {ctx, filter()}.
let page = null;
let box = null;
let parts = null;
// The levels drawn, so that Back finds the one above as it was left: its sort, filters, scroll and focus.
let levels = [];
let showing = 0;
// Set while a level is in history.state, so that the step that shuts the pop-up is known for ours.
let within = false;
let from = null;
let after = null;
let escaped = false;
let shutting = false;
// The pop-up as it was left for the flight form.
let stashed = null;

export const forgetDrill = () => { stashed = null; };

// Once History is drawn again: the same levels, one step in the browser's history each, as closing expects.
export function reopenDrill() {
  const was = stashed;
  stashed = null;
  if (!was || !page || box) return;
  from = { node: null, key: JSON.stringify(was.nodes[0]) };
  was.nodes.forEach((node, i) => history.pushState({ view: 'history', params: {}, drill: was.nodes.slice(0, i + 1) }, ''));
  within = true;
  levels = was.levels.map(one => ({ ...one, book: null, content: null, focus: null }));
  showing = levels.length - 1;
  draw();
}

const path = () => history.state?.drill ?? [];

// `next` is what History shows now, or null when a pop-up may not be drawn: another page, no logbook, or a
// filter that matches no aircraft.
export function bindDrill(next) {
  page = next;
}

const stale = level => level.book !== page.ctx.book || level.today !== page.ctx.today;

// After the whole page has been drawn again: an open pop-up is drawn from the logbook as it is now, or shut.
export function redrawDrill() {
  if (!box) return;
  if (!page) dropDrill();
  else if (levels.some(stale)) draw();
}

export function openDrill(node, opener = document.activeElement) {
  // Some browsers leave the focus on the page when a button is tapped: then it is found by what it opens.
  if (!path().length) from = { node: opener?.hasAttribute?.('data-drill') ? opener : null, key: JSON.stringify(node) };
  history.pushState({ view: 'history', params: {}, drill: [...path(), node] }, '');
  within = true;
  draw();
}

// Escape, Close, and leaving for the flight form.
function shut() {
  shutting = true;
  box.close();
}

function make() {
  const title = el('h2', { id: 'drill-title', tabindex: '-1' });
  const back = el('button', {
    type: 'button', class: 'button', 'data-action': 'drill-back', onclick: () => history.back(),
  }, 'Back');
  const trail = el('nav', { class: 'drill-trail', 'aria-label': 'Trail' });
  const body = el('div', { class: 'drill-body' });
  box = el('dialog', { class: 'drill-dialog', 'aria-labelledby': 'drill-title' },
    el('div', { class: 'drill-head' },
      el('div', { class: 'section-head' }, back, title,
        el('button', { type: 'button', class: 'button', 'data-action': 'drill-close', onclick: shut }, 'Close')),
      trail),
    body);
  parts = { title, back, trail, body };
  const mine = box;
  box.addEventListener('keydown', event => {
    escaped = event.key === 'Escape';
  });
  // A phone's Back gesture arrives here, with no key: it goes up one step, where the browser lets it.
  box.addEventListener('cancel', event => {
    if (escaped) shutting = true;
    else if (path().length > 1 && event.cancelable) {
      event.preventDefault();
      history.back();
    }
    escaped = false;
  });
  box.addEventListener('close', () => {
    mine.remove();
    // Shut by us, when history had already moved on.
    if (box !== mine) return;
    box = null;
    levels = [];
    const depth = path().length;
    // Shut by the browser without being asked: one step up, which draws the level above again.
    if (depth) history.go(shutting ? -depth : -1);
    shutting = false;
    refocus();
  });
  document.body.append(box);
  box.showModal();
}

function refocus() {
  const target = from?.node?.isConnected ? from.node
    : from?.key && document.querySelector(`[data-drill='${CSS.escape(from.key)}']`);
  target?.focus({ preventScroll: true });
}

const scrollers = () => [box, parts.body];

function remember() {
  const level = levels[showing];
  if (!level?.content || !box?.contains(level.content)) return;
  level.scroll = scrollers().map(node => node.scrollTop);
  level.focus = parts.body.contains(document.activeElement) ? document.activeElement : null;
}

function level(node, depth) {
  const key = JSON.stringify(node);
  const kept = levels[depth]?.key === key ? levels[depth] : null;
  if (kept && !stale(kept)) return kept;
  const { ctx } = page;
  const view = drillView(ctx.book, { filter: page.filter(), today: ctx.today }, node);
  // Its sort and filters outlast a change to the logbook.
  const state = kept?.state ?? { filters: {}, sort: null };
  const content = el('div', {}, drillBody(view, {
    ctx,
    state,
    open: openDrill,
    edit: id => {
      // What the pop-up is now, to be opened so again on coming back from the form.
      remember();
      stashed = { nodes: path(), levels: levels.slice(0, path().length).map(({ key, state, scroll }) => ({ key, state, scroll })) };
      after = () => ctx.go('entry', { id, back: { view: 'history', params: {}, drill: true } });
      shut();
    },
  }));
  const scroll = kept?.scroll ?? [0, 0];
  return { key, book: ctx.book, today: ctx.today, state, title: view.title, content, scroll, focus: null };
}

function draw() {
  const nodes = path();
  if (!box) make();
  else remember();
  // What had the focus, to be found again if the level is drawn afresh.
  const held = parts.body.contains(document.activeElement) && document.activeElement.getAttribute('data-drill');
  const depth = nodes.length - 1;
  // Levels reached by a jump are worked out too, for their names in the trail.
  nodes.forEach((node, i) => { levels[i] = level(node, i); });
  const current = levels[depth];
  const back = depth < showing && current.focus;
  showing = depth;
  parts.title.textContent = current.title;
  parts.back.hidden = depth === 0;
  parts.trail.hidden = depth === 0;
  parts.trail.replaceChildren(el('ol', {}, levels.slice(0, depth).map((above, i) => el('li', {},
    el('button', { type: 'button', class: 'row-link', onclick: () => history.go(i - depth) }, above.title)))));
  parts.body.replaceChildren(current.content);
  scrollers().forEach((node, i) => { node.scrollTop = current.scroll[i]; });
  const again = held && parts.body.querySelector(`[data-drill='${CSS.escape(held)}']`);
  if (back && current.focus.isConnected) current.focus.focus({ preventScroll: true });
  else (again || parts.title).focus({ preventScroll: true });
}

// Called on every step through the browser's history while History is, or is to be, on screen. True when
// the step was the pop-up's, and the page under it is to be left as it is.
export function drillPopped() {
  const nodes = path();
  const mine = within || nodes.length > 0;
  within = nodes.length > 0;
  if (nodes.length && page) draw();
  else if (box) {
    const old = box;
    box = null;
    levels = [];
    old.close();
    old.remove();
    refocus();
  }
  if (!nodes.length && after) {
    const run = after;
    after = null;
    run();
  }
  return mine;
}

// For a step to some other page.
export function dropDrill() {
  within = false;
  after = null;
  if (!box) return;
  const old = box;
  box = null;
  levels = [];
  old.close();
  old.remove();
}
