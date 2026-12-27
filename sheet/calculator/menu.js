// The front buttons and the pop-ups' addresses, worked out from the list of tools. No DOM.

// Set in history.state on the entry added when a tool is opened from the front.
export const MARK = 'calculatorTool';

// Not the id of the tool's section, which the browser would scroll to on a reload.
export const hashFor = id => `#tool-${id}`;

export const toolFor = (hash, tools) => tools.find(tool => hashFor(tool.id) === hash) ?? null;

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
