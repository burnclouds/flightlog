// The front buttons and the pop-ups' addresses, worked out from the list of tools. No DOM.

// Set in history.state on the entry added when a tool is opened from the front.
export const MARK = 'calculatorTool';

// Set in history.state on the entry under which the app shows the calculator.
export const PAGE = 'calculatorPage';

// What a step in the history does in the app. `page`: the calculator is to be shown. `draw`: the page under it
// is to be drawn from `entry`. `showing` is whether the calculator was up, `under` the {view, params} drawn.
export function onStep(entry, showing, under) {
  if (entry?.[PAGE]) return { page: true, draw: false };
  const same = (entry?.view ?? 'summary') === under.view
    && JSON.stringify(entry?.params ?? {}) === JSON.stringify(under.params ?? {});
  return { page: false, draw: !(showing && same) };
}

// Not the id of the tool's section, which the browser would scroll to on a reload.
export const hashFor = id => `#tool-${id}`;

// The id of the tool that `id` is now part of, or `id`: links and rows kept from before name the parts.
export const wholeOf = (id, tools) => tools.find(tool => tool.parts?.some(part => part.id === id))?.id ?? id;

export const toolFor = (hash, tools) => {
  if (!hash.startsWith('#tool-')) return null;
  const id = wholeOf(hash.slice('#tool-'.length), tools);
  return tools.find(tool => tool.id === id) ?? null;
};

// The tools kept a button in the pop-up: `row` holds their places, `order` when they were used, latest first.
// A tool not in the row takes the place of the one used longest ago, so that the others do not move.
export function used(recent, id, tools, count = 3) {
  const known = list => (Array.isArray(list)
    ? [...new Set(list.map(x => wholeOf(x, tools)))].filter(x => tools.some(tool => tool.id === x)) : []);
  let row = known(recent?.row).slice(0, count);
  const before = known(recent?.order).filter(x => row.includes(x));
  const order = [id, ...before.filter(x => x !== id), ...row.filter(x => x !== id && !before.includes(x))];
  if (!row.includes(id)) {
    if (row.length < count) row = [...row, id];
    else {
      const out = order[order.length - 1];
      row = row.map(x => (x === out ? id : x));
    }
  }
  return { row, order: order.filter(x => row.includes(x)) };
}

// [heading, its tools], in the order of the list.
export function groups(tools) {
  const found = new Map();
  for (const tool of tools) found.set(tool.group, [...found.get(tool.group) ?? [], tool]);
  return [...found];
}

// What is left to do to the history once the pop-up has closed: 'back', 'replace' or 'none'.
export function onClosed(hash, state, tools) {
  if (!toolFor(hash, tools)) return 'none';
  return state?.[MARK] ? 'back' : 'replace';
}
