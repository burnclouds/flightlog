// When unsaved changes have waited too long, and what the bar on a phone then says. No DOM.
// Kept in memory only. `now` and `began` are times in ms.

export const NUDGE_CHANGES = 20;
export const NUDGE_MINUTES = 15;

export function createNudge() {
  let since;
  let from;
  let state;
  const reset = () => {
    since = null;
    from = { count: 0, at: null };
    state = { count: 0, known: true };
  };
  reset();
  const minutes = now => Math.floor((now - (from.at ?? since)) / 60000);
  const many = () => state.known && state.count - from.count >= NUDGE_CHANGES;
  const overdue = now => state.count > 0 && (many() || minutes(now) >= NUDGE_MINUTES);
  return {
    // After a save, or a new start.
    reset,
    // `count` changes are not saved. `known` is false if they are entries of which nothing is known: their number then
    // says nothing. `began` is when the first of them was made, if that is known to be earlier than now.
    update({ count, known = true }, now, began = now) {
      if (!count) reset();
      else {
        since ??= Math.min(began, now);
        from.count = Math.min(from.count, count);
        state = { count, known };
      }
    },
    // The count starts again from here.
    later(now) { from = { count: state.count, at: now }; },
    overdue,
    text(now) {
      if (!overdue(now)) return '';
      if (!state.known) return 'Your logbook may not be saved yet';
      // Of hours and days the number says more.
      if (many() || minutes(now) > 120) return `${state.count} ${state.count === 1 ? 'change' : 'changes'} not saved yet`;
      return `Changes from the last ${minutes(now)} minutes not saved yet`;
    },
  };
}
