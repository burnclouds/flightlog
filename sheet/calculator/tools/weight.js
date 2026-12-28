// Weight and balance, weight shift and percent MAC. No aircraft data is built in, and a blank is never zero.

import { balance, completeItem, checkLimits, weightToShift, shiftChange, changeWeight, percentMac } from '../math/weight.js';
import { read, result, offer, tenths } from './common.js';

const GROUP = 'Weight and balance';
export const ROW_NAMES = ['name', 'weight', 'arm', 'moment'];
export const MAX_ITEMS = 20;

// To two places at most, with thousands marked.
const figure = value => (Math.round(value * 100) / 100 || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const inches = value => `${(Number(value.toFixed(2)) || 0).toFixed(2)} in`;
const pounds = value => `${figure(value)} lb`;
// A figure the pilot typed, as typed: not rounded to two places.
const typed = value => value.toLocaleString('en-US', { maximumFractionDigits: 6 });

const ITEM_FIELDS = Array.from({ length: MAX_ITEMS }, (_, i) => i + 1).flatMap(row => [
  { name: `name${row}`, base: 'name', row, label: 'Name (optional)', keyboard: 'text' },
  // A text keyboard where a figure may be negative: a phone's number pad has no minus sign.
  { name: `weight${row}`, base: 'weight', row, label: 'Weight (lb)', keyboard: 'text' },
  { name: `arm${row}`, base: 'arm', row, label: 'Arm (in)', keyboard: 'text' },
  { name: `moment${row}`, base: 'moment', row, label: 'Moment (lb-in ÷ reduction factor)', keyboard: 'text' },
]);

const LIMITS = [
  { name: 'maxWeight', label: 'Maximum weight (lb, optional)', foot: true },
  { name: 'forward', label: 'Forward CG limit (in, optional)', keyboard: 'text', foot: true },
  { name: 'aft', label: 'Aft CG limit (in, optional)', keyboard: 'text', foot: true },
];

// One row: what to work with, or what is wanting. Null for a row left wholly blank.
function readItem(values, slot, place) {
  const text = base => values[`${base}${slot}`].text.trim();
  if (!ROW_NAMES.some(text)) return null;
  const named = text('name') || `item ${place}`;
  const problems = [];
  const item = {};
  for (const base of ['weight', 'arm', 'moment']) {
    item[base] = read(values[`${base}${slot}`], `${base} for ${named}`, problems, { optional: true });
  }
  if (!problems.length) {
    const given = ['weight', 'arm', 'moment'].filter(text).length;
    if (given === 3) problems.push(`Leave one of weight, arm and moment blank for ${named}.`);
    else if (given < 2) problems.push(`Enter ${given ? 'one more' : 'two'} of weight, arm and moment for ${named}.`);
  }
  return { slot, named, item, problems };
}

function loading(values, rows) {
  const problems = [];
  const factor = read(values.factor, 'reduction factor', problems, { min: 0 });
  if (factor === 0) problems.push('The reduction factor must be more than zero.');
  const items = rows.map((slot, i) => readItem(values, slot, i + 1)).filter(Boolean);
  problems.push(...items.flatMap(i => i.problems));
  if (!items.length) problems.push('Enter the weight and arm or moment of at least one item.');
  const limits = {};
  for (const [name, label] of [['maxWeight', 'maximum weight'], ['forward', 'forward CG limit'], ['aft', 'aft CG limit']]) {
    limits[name] = read(values[name], label, problems, { optional: true, ...(name === 'maxWeight' ? { min: 0 } : {}) });
  }
  if (limits.forward !== null && limits.aft !== null && limits.forward > limits.aft) {
    problems.push('The forward limit is aft of the aft limit. Check the two.');
  }
  // Each row that is complete shows its third figure, whatever the others are like.
  const rowLines = {};
  for (const { slot, item, problems: wanting } of items) {
    if (wanting.length || !(factor > 0)) continue;
    const found = completeItem(item, factor);
    if (found.error) continue;
    const moment = factor === 1 ? 'Moment (lb-in)' : `Moment (lb-in ÷ ${typed(factor)})`;
    if (item.weight === null) rowLines[slot] = [['Weight', pounds(found.weight)]];
    else if (item.moment === null) rowLines[slot] = [[moment, figure(found.moment)]];
    else if (found.arm !== null) rowLines[slot] = [['Arm', inches(found.arm)]];
  }
  let total = null;
  if (!problems.length) {
    total = balance({ items: items.map(i => i.item), factor });
    if (total.error) problems.push(total.at === undefined ? total.error : `${items[total.at].named}: ${total.error}`);
  }
  return { problems, factor, limits, items, rowLines, total };
}

const LIMIT_WORDS = {
  maxWeight: { named: 'Maximum weight', unit: 'lb', passed: 'OVER it', kept: 'within', unchecked: 'maximum weight' },
  forward: { named: 'Forward CG limit', unit: 'in', passed: 'forward of it', kept: 'not forward of it', unchecked: 'forward CG limit' },
  aft: { named: 'Aft CG limit', unit: 'in', passed: 'aft of it', kept: 'not aft of it', unchecked: 'aft CG limit' },
};

// What is said of the limits typed, and the warnings where one is passed.
function limited(total, limits) {
  const found = checkLimits({ weight: total.weight, cg: total.cg, ...limits });
  const lines = [];
  const warnings = [];
  for (const [name, words] of Object.entries(LIMIT_WORDS)) {
    if (!(name in found)) continue;
    lines.push([`${words.named} ${typed(limits[name])} ${words.unit}`, found[name] ? words.passed : words.kept]);
    if (!found[name]) continue;
    if (name === 'maxWeight') {
      const by = Math.ceil((total.weight - limits.maxWeight) * 100 - 1e-6) / 100;
      warnings.push(`The weight is over the maximum you entered by ${figure(by)} lb.`);
    } else {
      warnings.push(`The CG is ${name === 'aft' ? 'aft' : 'forward'} of the ${name === 'aft' ? 'aft' : 'forward'} limit you entered.`);
    }
  }
  const unchecked = Object.entries(LIMIT_WORDS).filter(([name]) => !(name in found)).map(([, w]) => w.unchecked);
  if (unchecked.length === 3) lines.push(['Limits', 'none entered, so nothing is checked']);
  else if (unchecked.length) lines.push(['Not checked', `${unchecked.join(', ')} (not entered)`]);
  return { lines, warnings };
}

const balanceTool = {
  id: 'balance',
  group: GROUP,
  short: 'W&B',
  title: 'Weight and balance',
  note: 'No aircraft figures are built in: use your aircraft’s own, from its handbook and weighing record. For each '
    + 'item give two of weight, arm and moment. Only the limits you type are checked, and CG limits often change '
    + 'with weight: type the ones for this weight. A negative weight takes weight off. Fuel weighs about 6 lb a '
    + 'US gallon (avgas) or 6.7 (Jet A), oil 7.5.',
  rows: { word: 'Item', max: MAX_ITEMS, start: 2 },
  fields: [
    { name: 'factor', label: 'Moment reduction factor', def: '1' },
    ...ITEM_FIELDS,
    ...LIMITS,
  ],
  compute(values, rows) {
    const { problems, factor, limits, rowLines, total } = loading(values, rows);
    if (problems.length) return { lines: [], problems, rowLines };
    const checked = limited(total, limits);
    return {
      lines: [
        ['Gross weight', pounds(total.weight)],
        ['Center of gravity', inches(total.cg)],
        [factor === 1 ? 'Total moment (lb-in)' : `Total moment (lb-in ÷ ${typed(factor)})`, figure(total.moment)],
        ['Reduction factor', typed(factor)],
        ...checked.lines,
      ],
      problems: checked.warnings,
      rowLines,
    };
  },
  // The loading, for weight shift and percent MAC.
  gives: ['loading'],
  provides(values, rows) {
    const { problems, total } = loading(values, rows);
    if (problems.length) return {};
    return {
      loading: {
        weight: offer(total.weight, String(Number(total.weight.toFixed(2)))),
        cg: offer(total.cg, (Number(total.cg.toFixed(2)) || 0).toFixed(2)),
      },
    };
  },
};

const solving = (...names) => values => names.includes(values.solve.text || 'move');
const DIRECTION = { A: 'aft', F: 'forward' };

const shift = {
  id: 'shift',
  group: GROUP,
  short: 'Shift',
  title: 'Weight shift',
  note: 'Arms and CG are inches from the handbook’s datum; aft is the larger figure. Check the new loading against '
    + 'the aircraft’s limits.',
  fields: [
    {
      name: 'solve', label: 'Work out', def: 'move',
      options: [['move', 'The weight to move'], ['shift', 'The CG change from moving weight'],
        ['add', 'The CG after adding weight'], ['remove', 'The CG after removing weight']],
    },
    { name: 'weight', label: 'Total weight (lb)', share: 'loading', takes: true, needed: true },
    { name: 'cg', label: 'CG (in)', share: 'loading', takes: true, keyboard: 'text', showIf: solving('shift', 'add', 'remove') },
    { name: 'change', label: 'Move the CG by (in)', showIf: solving('move') },
    { name: 'item', label: 'Weight moved, added or removed (lb)', showIf: solving('shift', 'add', 'remove') },
    { name: 'distance', label: 'Distance the weight moves (in)', showIf: solving('move', 'shift') },
    {
      name: 'direction', label: 'The weight moves', def: '', showIf: solving('shift'),
      options: [['', 'Aft or forward?'], ['A', 'Aft'], ['F', 'Forward']],
    },
    { name: 'arm', label: 'Arm of that weight (in)', keyboard: 'text', showIf: solving('add', 'remove') },
  ],
  compute(values) {
    const problems = [];
    const solve = values.solve.text;
    const positive = (name, label) => read(values[name], label, problems, { min: 0 });
    const total = positive('weight', 'total weight');
    if (solve === 'move') {
      const change = positive('change', 'CG change');
      const distance = positive('distance', 'distance the weight moves');
      const found = problems.length ? null : weightToShift({ total, change, distance });
      if (found?.error) problems.push(found.error);
      return result(problems, () => [
        ['Weight to move', `${tenths(found.weight)} lb`],
        ['Which way', 'the way the CG is to move'],
      ]);
    }
    const item = positive('item', 'weight moved, added or removed');
    if (solve === 'shift') {
      const distance = positive('distance', 'distance the weight moves');
      const way = DIRECTION[values.direction.text];
      if (!way) problems.push('Say whether the weight moves aft or forward.');
      // The CG now is only for saying where it ends up.
      const cg = read(values.cg, 'CG', problems, { optional: true });
      const found = problems.length ? null : shiftChange({ total, weight: item, distance });
      if (found?.error) problems.push(found.error);
      return result(problems, () => [
        ['CG moves', found.change ? `${inches(found.change)} ${way}` : 'not at all'],
        ...(cg === null ? [] : [['New CG', inches(cg + (way === 'aft' ? found.change : -found.change))]]),
      ]);
    }
    const cg = read(values.cg, 'CG', problems);
    const arm = read(values.arm, 'arm of that weight', problems);
    const found = problems.length ? null
      : changeWeight({ total, cg, weight: solve === 'remove' ? -item : item, arm });
    if (found?.error) problems.push(found.error);
    return result(problems, () => {
      const change = Number((found.cg - cg).toFixed(2));
      return [
        ['New CG', inches(found.cg)],
        ['CG moves', change ? `${inches(Math.abs(change))} ${change > 0 ? 'aft' : 'forward'}` : 'not at all'],
        ['New total weight', pounds(found.weight)],
      ];
    });
  },
};

const mac = {
  id: 'mac',
  group: GROUP,
  short: '%MAC',
  title: 'Percent MAC',
  note: 'The CG as a part of the mean aerodynamic chord. The leading edge and the chord are in the handbook, in '
    + 'inches from the same datum as the CG.',
  fields: [
    { name: 'cg', label: 'CG (in)', share: 'loading', takes: true, needed: true, keyboard: 'text' },
    { name: 'lemac', label: 'Leading edge of the MAC (in)', keyboard: 'text' },
    { name: 'mac', label: 'Length of the MAC (in)' },
  ],
  compute(values) {
    const problems = [];
    const input = {
      cg: read(values.cg, 'CG', problems),
      lemac: read(values.lemac, 'leading edge of the MAC', problems),
      mac: read(values.mac, 'length of the MAC', problems, { min: 0 }),
    };
    const found = problems.length ? null : percentMac(input);
    if (found?.error) problems.push(found.error);
    return result(problems, () => [['CG', `${tenths(Number(found.percent.toFixed(1)) || 0)} % MAC`]]);
  },
};

export const WEIGHT_TOOLS = [balanceTool, shift, mac];
