// The flight timer's steps and what follows from them. No DOM. What is kept is {start, takeoff, landing,
// shutdown}, each a whole minute in milliseconds, with `skipped`, the steps passed over, and `tapped`, those
// stamped by a tap and not typed. An estimate is worked out when shown and never kept.

import { instants, isoOf } from '../../js/zones.js';
import { localToday } from '../../js/model.js';

// In the order they happen, each with the flight field it is logged in and the phase it begins.
export const STEPS = [
  { key: 'start', label: 'Engine start', field: 'timeOut', phase: 'Taxiing out' },
  { key: 'takeoff', label: 'Takeoff', field: 'timeOff', phase: 'Airborne', skips: true },
  { key: 'landing', label: 'Landing', field: 'timeOn', phase: 'Taxiing in', skips: true },
  { key: 'shutdown', label: 'Shutdown', field: 'timeIn', phase: 'Done' },
];

const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;
const minute = at => at - (at % MINUTE);
const has = (stamps, key) => stamps[key] !== undefined;
const skipped = (stamps, key) => Boolean(stamps.skipped?.includes(key));
const index = key => STEPS.findIndex(s => s.key === key);

// Without empty lists, so that nothing stamped is {}.
function tidy(stamps) {
  const next = { ...stamps };
  for (const list of ['skipped', 'tapped']) {
    const keys = (next[list] ?? []).filter(key => index(key) >= 0);
    if (keys.length) next[list] = keys;
    else delete next[list];
  }
  return next;
}

export function readStamps(text) {
  let found;
  try {
    found = JSON.parse(text);
  } catch {
    return {};
  }
  const list = name => (Array.isArray(found?.[name]) ? { [name]: found[name] } : {});
  return tidy({
    ...Object.fromEntries(STEPS.filter(({ key }) => Number.isFinite(found?.[key])).map(({ key }) => [key, found[key]])),
    ...list('skipped'), ...list('tapped'),
  });
}

// The latest step stamped or passed over.
const lastStep = stamps => STEPS.findLast(s => has(stamps, s.key) || skipped(stamps, s.key));
export const nextStep = stamps => STEPS[STEPS.indexOf(lastStep(stamps)) + 1];
export const phase = stamps => lastStep(stamps)?.phase ?? 'Ready';

// Stamps the next step, or `key` further on.
export function advance(stamps, now, key = nextStep(stamps)?.key) {
  const next = nextStep(stamps);
  if (!next || index(key) < index(next.key)) return stamps;
  return { ...stamps, [key]: minute(now), tapped: [...stamps.tapped ?? [], key] };
}

export function skip(stamps) {
  const next = nextStep(stamps);
  return next?.skips ? { ...stamps, skipped: [...stamps.skipped ?? [], next.key] } : stamps;
}

const without = (stamps, key) => {
  const { [key]: gone, ...rest } = stamps;
  return tidy({ ...rest, skipped: rest.skipped?.filter(k => k !== key), tapped: rest.tapped?.filter(k => k !== key) });
};

// {stamps, step, at}: without the latest step, and which it was; `at` is undefined for one passed over.
export function undo(stamps) {
  const step = lastStep(stamps);
  return step ? { stamps: without(stamps, step.key), step, at: stamps[step.key] } : { stamps };
}

// {stamps} with the time of `key` as typed, in `zone`, or {problem}. It keeps to the day nearest the time it
// replaces; a new one falls after the step before it and not after now, or before the step after it, or else is
// the latest not after now. One that cannot be after the step before stays by it, out of order, and is said.
export function edit(stamps, key, text, zone, now) {
  const written = text.trim();
  if (!written) return { stamps: has(stamps, key) ? without(stamps, key) : stamps };
  const found = /^(\d{1,2}):?(\d\d)$/.exec(written);
  const [hours, minutes] = found ? [Number(found[1]), Number(found[2])] : [NaN, NaN];
  if (!(hours < 24 && minutes < 60)) return { problem: `“${written}” is not a time written HH:MM. Nothing was changed.` };
  const hhmm = `${String(hours).padStart(2, '0')}:${found[2]}`;
  const i = index(key);
  const earlier = STEPS.slice(0, i).map(s => stamps[s.key]).findLast(at => at !== undefined);
  const later = STEPS.slice(i + 1).map(s => stamps[s.key]).find(at => at !== undefined);
  const near = stamps[key] ?? earlier ?? later ?? now;
  const all = [-2, -1, 0, 1, 2].flatMap(days => instants(isoOf(near + days * DAY).slice(0, 10), hhmm, zone));
  const at = stamps[key] !== undefined ? all.sort((a, b) => Math.abs(a - near) - Math.abs(b - near))[0]
    : earlier !== undefined ? all.find(t => t >= earlier && t <= now)
      ?? all.sort((a, b) => Math.abs(a - earlier) - Math.abs(b - earlier))[0]
      : all.findLast(t => t <= (later ?? now));
  if (at === undefined) return { problem: `“${written}” does not exist on that date. Nothing was changed.` };
  return { stamps: { ...without(stamps, key), [key]: at } };
}

export const hm = minutes => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
// Decimal hours to the nearest tenth, worked from whole minutes.
export const tenths = minutes => (Math.round(minutes / 6) / 10).toFixed(1);

// {block, airborne}: each {minutes, text, hours, running}, or null where there is nothing to show.
export function durations(stamps, now) {
  const span = (from, to, open) => {
    if (!has(stamps, from) || !(has(stamps, to) || open)) return null;
    const running = !has(stamps, to);
    const length = (running ? minute(now) : stamps[to]) - stamps[from];
    if (length < 0 || length >= DAY) return null;
    const minutes = length / MINUTE;
    return { minutes, text: hm(minutes), hours: tenths(minutes), running };
  };
  return { block: span('start', 'shutdown', true), airborne: span('takeoff', 'landing', !has(stamps, 'shutdown')) };
}

// Times that cannot all be right.
export function problems(stamps, now) {
  const set = STEPS.filter(s => has(stamps, s.key));
  const found = set.slice(1).flatMap((next, i) => (
    stamps[next.key] < stamps[set[i].key] ? [`${next.label} is before ${set[i].label}. Correct one of them.`] : []));
  if (set.length > 1 && stamps[set.at(-1).key] - stamps[set[0].key] >= DAY) {
    found.push(`${set[0].label} and ${set.at(-1).label} are 24 hours or more apart. Correct one of them.`);
  }
  found.push(...set.filter(s => stamps[s.key] > now).map(s => `${s.label} is later than now. Correct it.`));
  return found;
}

// Best guesses, {takeoff, landing}, for a step missed: passed over, or with a later one stamped. `taxi` is the
// typical {out, in} in minutes. Takeoff is counted from engine start and landing back from shutdown; neither
// goes outside those, nor past now, and one with no room is left out.
export function estimates(stamps, taxi, now) {
  const missed = key => !has(stamps, key)
    && (skipped(stamps, key) || STEPS.slice(index(key) + 1).some(s => has(stamps, s.key)));
  const { start, shutdown } = stamps;
  const found = {};
  if (start === undefined) return found;
  if (missed('takeoff')) {
    const at = start + taxi.out * MINUTE;
    if (at <= Math.min(stamps.landing ?? Infinity, shutdown ?? Infinity, minute(now))) found.takeoff = at;
  }
  if (missed('landing') && shutdown !== undefined) {
    const at = shutdown - taxi.in * MINUTE;
    if (at >= (stamps.takeoff ?? found.takeoff ?? start) && at <= minute(now)) found.landing = at;
  }
  return found;
}

// The taxi times this flight measured, in minutes: only from two taps, and only believable ones.
export function taxiTimes(stamps) {
  const found = {};
  for (const [name, from, to] of [['out', 'start', 'takeoff'], ['in', 'landing', 'shutdown']]) {
    if (!stamps.tapped?.includes(from) || !stamps.tapped.includes(to)) continue;
    const minutes = (stamps[to] - stamps[from]) / MINUTE;
    if (minutes >= 1 && minutes <= 60) found[name] = minutes;
  }
  return found;
}

// The typical taxi times, from the middle of those measured before, or else 10 minutes out and 5 in.
export function typical(history) {
  const middle = (list, otherwise) => {
    const sorted = (Array.isArray(list) ? list : []).filter(Number.isFinite).sort((a, b) => a - b);
    return sorted.length ? Math.round((sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2) : otherwise;
  };
  const out = middle(history?.out, null);
  const back = middle(history?.in, null);
  return { out: out ?? 10, in: back ?? 5, measured: { out: out !== null, in: back !== null } };
}

const running = stamps => !has(stamps, 'shutdown')
  && (has(stamps, 'start') || (has(stamps, 'takeoff') && !has(stamps, 'landing')));

// What the header says, or null with nothing stamped: block time, or airborne if engine start was skipped.
export function flightFace(stamps, now) {
  if (!STEPS.some(s => has(stamps, s.key))) return null;
  const { block, airborne } = durations(stamps, now);
  const text = (has(stamps, 'start') ? block : airborne)?.text ?? '–';
  return running(stamps) ? { text, paused: false, over: false } : { text, paused: true, over: false, word: 'ended' };
}

// For a new flight: the local date of the first time, each time as stored in a flight, and the total from
// block time, blank without both engine start and shutdown. No estimate is among them.
export function logOf(stamps) {
  const set = STEPS.filter(s => has(stamps, s.key));
  const { block } = durations(stamps, 0);
  const closed = has(stamps, 'shutdown') && block;
  return {
    date: set.length ? localToday(new Date(stamps[set[0].key])) : '',
    moments: Object.fromEntries(set.map(s => [s.field, isoOf(stamps[s.key])])),
    total: closed && Number(block.hours) > 0 ? block.hours : '',
  };
}

// Whether the saved flight holds every time of a finished timer, so that the timer may be cleared.
export function savedAll(stamps, flight) {
  const set = STEPS.filter(s => has(stamps, s.key));
  return set.length > 0 && !running(stamps)
    && set.every(s => String(flight[s.field] ?? '').slice(0, 16) === isoOf(stamps[s.key]).slice(0, 16));
}
