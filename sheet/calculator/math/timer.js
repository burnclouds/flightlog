// A stopwatch or countdown worked from clock times, so that it is right after the screen has slept or the
// page has been reloaded. A clock is {since, held, span}: when it was last started (null while stopped),
// what it had run before that, and what a countdown counts down from. While running it also has `seen`, the
// latest time it is known to have run to, so that a device clock set back takes nothing off. All in milliseconds.

export const elapsed = (clock, now) => (
  clock.held + (clock.since === null ? 0 : Math.max(0, Math.max(now, clock.seen ?? 0) - clock.since)));

// Moves `seen` on: to the device clock, or by the time the page counted (`passed`) if that is further.
export const advance = (clock, now, passed = 0) => (
  clock.since === null ? clock : { ...clock, seen: Math.max(now, (clock.seen ?? clock.since) + passed) });

export function start(clock, now, span = null) {
  if (!clock) return { since: now, held: 0, span };
  return clock.since === null ? { ...clock, since: now } : clock;
}

export function stop(clock, now) {
  if (clock.since === null) return clock;
  return { since: null, held: elapsed(clock, now), span: clock.span };
}

// Whole seconds left of a countdown; less than nothing once past it.
export const remaining = (clock, now) => Math.ceil(clock.span / 1000) - Math.floor(elapsed(clock, now) / 1000);

export function clockText(seconds) {
  const whole = Math.abs(seconds);
  const two = n => String(n).padStart(2, '0');
  return `${seconds < 0 ? '-' : ''}${Math.floor(whole / 3600)}:${two(Math.floor(whole / 60) % 60)}:${two(whole % 60)}`;
}

export function readClock(text) {
  let found;
  try {
    found = JSON.parse(text);
  } catch {
    return null;
  }
  const time = n => Number.isFinite(n) && n >= 0;
  const { since, held, span, seen } = found ?? {};
  if (!(since === null || time(since)) || !time(held) || !(span === null || time(span))) return null;
  return { since, held, span, ...(time(seen) ? { seen } : {}) };
}
