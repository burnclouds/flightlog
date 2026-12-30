// All currency: every currency item with its full rule and assumptions, and, for instrument and passenger items,
// its "Staying current" table and the way to the flights behind it. Nothing here writes anything.

import { currency } from '../currency.js';
import { staying } from '../currencyanalysis.js';
import { dateText, leftOutWarning, STATUS, untilText } from '../view.js';
import { openCurrencyWindow, stayingTable } from './currencywindow.js';
import { el } from './dom.js';

function card(ctx, item) {
  const { symbol, word } = STATUS[item.status];
  return el('article', { class: 'all-item', 'data-item': item.key },
    el('h3', {}, item.label),
    el('p', { class: 'all-status' }, el('span', { 'aria-hidden': 'true' }, `${symbol} `),
      [word, untilText(item)].filter(Boolean).join(' · ')),
    item.basis && stayingTable(staying(item)),
    [item.note, item.more, item.device].filter(Boolean).map(text => el('p', {}, text)),
    el('p', { class: 'note' }, item.rule),
    item.basis && el('button', {
      type: 'button', class: 'button', 'data-analysis': item.key,
      'aria-label': `Flights behind ${item.label}`,
      onclick: event => openCurrencyWindow({ book: ctx.book, item, opener: event.currentTarget }),
    }, 'Flights behind it'));
}

export function render(root, ctx) {
  const items = currency(ctx.book, ctx.today);
  const leftOut = leftOutWarning(ctx.book);
  // Instrument first, then day passengers, then night, then the rest in the Summary's order.
  const kinds = ['instrument', 'passengers:', 'night:'];
  const [instrument, day, night] = kinds.map(kind => items.filter(item => item.key.startsWith(kind)));
  const rest = items.filter(item => !kinds.some(kind => item.key.startsWith(kind)));
  const cards = list => list.map(item => card(ctx, item));
  root.append(el('section', { class: 'pilot all-currency', 'aria-labelledby': 'all-currency-title' },
    el('h2', { id: 'all-currency-title' }, 'All currency'),
    el('p', { class: 'note' }, `As of ${dateText(ctx.today)}`),
    leftOut && el('p', { class: 'warning' }, `${leftOut} This affects currency.`),
    cards(instrument),
    day.length ? cards(day) : el('p', { class: 'note' }, 'Passengers: no airplane flights in the last 24 months.'),
    cards(night),
    cards(rest)));
}
