// Calendar arithmetic, as whole days since 1 January 1970, in UTC so that no clock change moves a day.
// Weeks run Sunday to Saturday. Week 1 of a year starts on its first Sunday; the days before it belong to
// the last week of the year before.

const DAY = 86400000;

export const isoOf = day => new Date(day * DAY).toISOString().slice(0, 10);

// Null for anything that is not a date that exists, such as 30 February.
export function dayNumber(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '')) return null;
  const day = Date.parse(`${iso}T00:00:00Z`) / DAY;
  return Number.isInteger(day) && isoOf(day) === iso ? day : null;
}

// 0 is Sunday. Day 0 was a Thursday.
export const weekday = day => ((day + 4) % 7 + 7) % 7;
export const sundayOf = day => day - weekday(day);

function firstSunday(year) {
  const january = dayNumber(`${year}-01-01`);
  return january + (7 - weekday(january)) % 7;
}

export function weekOf(iso) {
  const day = dayNumber(iso);
  let year = Number(iso.slice(0, 4));
  if (day < firstSunday(year)) year -= 1;
  return { year, week: Math.floor((day - firstSunday(year)) / 7) + 1 };
}

export const weekStart = (year, week) => firstSunday(year) + 7 * (week - 1);
export const weeksIn = year => (firstSunday(year + 1) - firstSunday(year)) / 7;
