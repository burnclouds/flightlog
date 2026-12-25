// Clock times in a named zone and in UTC, by the browser's own zone data. No DOM.

const NAMED = [
  ['America/New_York', 'US Eastern'], ['America/Chicago', 'US Central'], ['America/Denver', 'US Mountain'],
  ['America/Phoenix', 'US Arizona'], ['America/Los_Angeles', 'US Pacific'], ['America/Anchorage', 'US Alaska'],
  ['Pacific/Honolulu', 'US Hawaii'], ['America/Halifax', 'Atlantic'], ['Europe/London', 'UK'],
  ['Europe/Paris', 'Central Europe'],
];
const UTC_NAMES = /^(Etc\/)?(UTC|UCT|GMT|Universal|Zulu|Greenwich)$/i;

// `zone` as the rest of this module takes it: UTC under any of its names, or when the browser has no such zone.
export function knownZone(zone) {
  if (!zone || UTC_NAMES.test(zone)) return 'UTC';
  try {
    Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return 'UTC';
  }
}

const device = knownZone(Intl.DateTimeFormat().resolvedOptions().timeZone);

export const ZONES = [['UTC', 'UTC'], ...NAMED,
  ...(device === 'UTC' || NAMED.some(([id]) => id === device) ? [] : [[device, device]])]
  .map(([id, name]) => ({ id, name }));

export const zoneName = zone => ZONES.find(z => z.id === zone)?.name ?? zone;

// The zone times are shown in, a choice of this device and no part of the logbook. `storage` returns a Web
// Storage object, as in draft.js. One for all the versions.
const CHOICE = 'flightlog-shared-zone';

export function readZone(storage) {
  try {
    const chosen = storage().getItem(CHOICE);
    return ZONES.some(z => z.id === chosen) ? chosen : 'UTC';
  } catch {
    return 'UTC';
  }
}

export function writeZone(storage, zone) {
  try {
    storage().setItem(CHOICE, zone);
  } catch {
    // Then the choice lasts as long as the form.
  }
}

const DAY = 24 * 60 * 60 * 1000;
const formats = new Map();

function format(name) {
  const zone = knownZone(name);
  if (!formats.has(zone)) {
    formats.set(zone, new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
      minute: '2-digit',
    }));
  }
  return formats.get(zone);
}

// {date, hhmm} as clocks in `zone` show the moment, or null if it cannot be read.
export function toZone(isoUtc, zone) {
  const at = Date.parse(isoUtc);
  if (Number.isNaN(at)) return null;
  const part = Object.fromEntries(format(zone).formatToParts(at).map(p => [p.type, p.value]));
  return { date: `${part.year}-${part.month}-${part.day}`, hhmm: `${part.hour}:${part.minute}` };
}

export const isoOf = at => `${new Date(at).toISOString().slice(0, 19)}Z`;

// What the clock shows, as if it were UTC.
const wall = (date, hhmm) => Date.parse(`${date}T${hhmm.padStart(5, '0')}:00Z`);

function offset(at, zone) {
  const shown = toZone(isoOf(at), zone);
  return wall(shown.date, shown.hhmm) - at;
}

// The moments at which clocks in `zone` show this: one, two when they are put back, none when put forward.
export function instants(date, hhmm, zone) {
  const naive = wall(date, hhmm);
  if (Number.isNaN(naive)) return [];
  const found = [naive - DAY, naive + DAY].map(near => naive - offset(near, zone))
    .filter(at => wall(...Object.values(toZone(isoOf(at), zone))) === naive);
  return [...new Set(found)].sort((a, b) => a - b);
}

// The first such moment; a time that was skipped is taken an hour later. '' if it cannot be read.
export function fromZone(date, hhmm, zone) {
  const naive = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{1,2}:\d{2}$/.test(hhmm) ? wall(date, hhmm) : NaN;
  if (Number.isNaN(naive)) return '';
  return isoOf(instants(date, hhmm, zone)[0] ?? naive - offset(naive - DAY, zone));
}
