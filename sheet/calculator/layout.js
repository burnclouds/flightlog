// Where the results sit in a pop-up: pinned to the top while it scrolls, but only if the box being typed
// in still has room under them. No DOM.

// Heights of the results, the tallest box with its label, and what can be seen of the pop-up's scrolling part.
export const fits = (results, box, visible) => results + box <= visible;

// How far to scroll so that `box` lies within `view`, both {top, bottom}. Its top wins if it cannot.
export function nudge(box, view) {
  if (box.top < view.top) return box.top - view.top;
  if (box.bottom > view.bottom) return Math.min(box.bottom - view.bottom, box.top - view.top);
  return 0;
}
