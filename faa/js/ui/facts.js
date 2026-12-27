// The facts of one flight, in groups, as detailFacts of view.js gives them.

import { el } from './dom.js';

const factList = facts => el('dl', { class: 'facts' }, facts.map(([label, value]) => el('div', {},
  el('dt', {}, label), el('dd', {}, value))));

export const factGroup = ({ title, facts, closed }) => (closed
  ? el('details', { class: 'fact-group' }, el('summary', {}, title), factList(facts))
  : el('section', { class: 'fact-group' }, el('h3', {}, title), factList(facts)));
