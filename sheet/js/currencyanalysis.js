// What a currency item rests on, put into words: the flights of its basis, which drop off first, and what must
// be logged to be current from today on. The counting is all done in currency.js; nothing here decides anything. No DOM or storage.

import { dateText, STATUS, untilText } from './view.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = words => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

const isCurrent = ({ status }) => status === 'current' || status === 'expiring';

const dropsOff = (current, until) => (current
  ? `Drops off first: ${dateText(until)} is the last day of currency from it.`
  : `Dropped off first: ${dateText(until)} was the last day of currency from it.`);

function flightLine(flight, tails) {
  return [dateText(flight.date), tails.get(flight.aircraftId) ?? 'Unknown aircraft',
    `${flight.from || '?'} to ${flight.to || '?'}`].join(' · ');
}

// How a night flight's full stops were read.
function fullStops({ flight, count }) {
  const recorded = flight.nightFullStop !== null && flight.nightFullStop !== undefined;
  const source = recorded ? `${count} of ${plural(flight.nightLdg, 'night landing')} recorded as full stops`
    : 'full stops not recorded, so all are taken as full stops';
  return `${plural(count, 'full-stop night landing')} (${source})`;
}

function countingRule({ category, night, tailwheel }) {
  const where = `${tailwheel ? 'tailwheel ' : ''}${category} airplanes`;
  const rule = night
    ? `Counts night landings in ${where} as full stops: the number under Night full stops, or all of them `
      + 'where that is blank. Day landings do not count.'
    : `Counts every day and night landing in ${where}${tailwheel ? '' : ', tailwheel ones included'}.`;
  return `${rule} Simulator landings do not count.`;
}

function landings(item, tails) {
  const { basis } = item;
  const current = isCurrent(item);
  const rows = basis.rows.map(row => ({
    flightId: row.flight.id,
    lines: [flightLine(row.flight, tails),
      `${basis.night ? fullStops(row) : plural(row.count, 'landing')} · ${Math.min(row.running, 3)} of 3`],
    ...(basis.until && row.flight.date === basis.rows.at(-1).flight.date
      ? { mark: dropsOff(current, basis.until) } : {}),
  }));
  let title = 'Landings that count today';
  if (basis.until) title = current ? 'Landings keeping you current' : 'Last landings that had you current';

  return {
    notes: [countingRule(basis)],
    sections: rows.length ? [{ title, rows }] : [],
    never: !basis.until,
  };
}

function instrument(item, tails) {
  const { set } = item.basis;
  const current = isCurrent(item);
  // Why a flight counts for what its row stands under.
  const approachCount = n => plural(n > 0 ? n : 0, 'approach', 'approaches');
  const holdingWhy = event => `Holding done ticked · ${approachCount(event.approaches)}`;
  const trackingWhy = ({ approaches, flight }) => {
    if (approaches > 0) return `Counted from ${approachCount(approaches)}`;
    return `0 approaches · counted from ${flight.holding === true ? 'Holding done' : 'the number of holds'}`;
  };
  const row = (event, why) => {
    const lines = event.ipc
      ? [`Instrument proficiency check, ${dateText(event.date)}`,
        'From your profile. It covers approaches, holding and tracking.']
      : [flightLine(event.flight, tails), event.device && 'Simulator session',
        why(event)].filter(Boolean);
    return {
      flightId: event.ipc ? null : event.flight.id,
      lines,
      // Instrument experience ages by calendar month, so the whole of the oldest month drops off together.
      ...(event.date.slice(0, 7) === set.oldest.slice(0, 7) ? { mark: dropsOff(current, set.until) } : {}),
    };
  };
  const when = current ? '' : ', when you were last current';
  return {
    notes: [],
    sections: set ? [
      { title: `Approaches, back to six${when}`, rows: set.approaches.map(e => row(e, () => `${approachCount(e.count)} · ${Math.min(e.running, 6)} of 6`)) },
      { title: `Holding${when}`, rows: [row(set.holding, holdingWhy)] },
      { title: `Course tracking${when}`, rows: [row(set.tracking, trackingWhy)] },
    ] : [],
    never: !set,
  };
}

// The range of days a row of the outlook covers, as the table says it.
function when({ from, to, need }, index, next) {
  if (need?.ipc) return index ? `After ${dateText(dayBefore(from))}, if not current again by then` : 'Now';
  // The last row before an IPC is open too: the IPC row says where it stops.
  if (to === null || (index && next.need?.ipc)) return `From ${dateText(from)}`;
  if (!index) return `Through ${dateText(to)}`;
  if (from === to) return dateText(from);
  // What the two ends share is said once.
  let start = dateText(from);
  if (from.slice(0, 7) === to.slice(0, 7)) start = String(Number(from.slice(8)));
  else if (from.slice(0, 4) === to.slice(0, 4)) start = start.slice(0, -5);
  return `${start} to ${dateText(to)}`;
}

const dayBefore = date => new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);

// What one row asks to be logged, in lower case, or '' for nothing. `short` is for the Summary card, whose
// title already says tailwheel.
function needText(need, { night, tailwheel }, short = false) {
  if (!need) return '';
  if (need.ipc) return 'an IPC';
  if (need.landings) {
    let what = 'landing';
    if (night) what = short ? 'night full stop' : 'full-stop night landing';
    return `${plural(need.landings, what)}${tailwheel && !short ? ' in tailwheel airplanes' : ''}`;
  }
  return list([
    need.holding && 'holding',
    need.tracking && 'course tracking',
    need.approaches && plural(need.approaches, 'approach', 'approaches'),
  ].filter(Boolean));
}

const capital = text => text.charAt(0).toUpperCase() + text.slice(1);

// The "Staying current" table of a judged item: {rows: [{when, what}], notes}.
export function staying(item) {
  const { basis } = item;
  const rows = basis.plan.map((row, index) => (
    { when: when(row, index, basis.plan[index + 1]), what: capital(needText(row.need, basis)) || 'Nothing' }));
  if (basis.plan[0].need?.ipc) return { rows, notes: [] };
  const notes = ['Assumes nothing else is logged.',
    `Anything logged today counts through ${dateText(basis.logTodayThrough)}.`];
  const runsPast = ({ to, need }) => need && !need.ipc && (to === null || to > basis.logTodayThrough);
  if (basis.plan.some(runsPast)) notes.push('For later dates, fly it later.');
  if (basis.kind === 'instrument') {
    notes.push('An IPC, entered in your profile, also does it.');
  } else notes.push('Each landing needs a takeoff too (at night, a night takeoff).');
  return { rows, notes: [notes.join(' ')] };
}

// The one line a Summary card gains, or null for an item that is not judged.
export function cardLine({ basis }) {
  if (!basis) return null;
  const [now, next, later] = basis.plan;
  if (now.need?.ipc) return 'Needs an IPC';
  // Flights only age out, so a further row that is not an IPC asks for more than the one stated here.
  const more = row => (row && !row.need?.ipc ? ' (more later)' : '');
  if (now.need) {
    const never = basis.kind === 'instrument' && !basis.set;
    return `To be current: log ${needText(now.need, basis, true)}${never ? ', or an IPC' : more(next)}`;
  }
  return next ? `After ${dateText(now.to)}: log ${needText(next.need, basis, true)}${more(later)}` : null;
}

// The window's words for a currency item that has a basis: {title, summary, notes, staying, sections}. Each
// section's rows are {flightId, lines, mark?}; a row with no flight (an IPC) has a null flightId.
export function analysis(book, item) {
  const tails = new Map(book.aircraft.map(a => [a.id, a.tail]));
  const { never, notes, ...found } = (item.basis.kind === 'instrument' ? instrument : landings)(item, tails);
  const status = `${STATUS[item.status].word}.`;
  const until = untilText(item);
  const summary = never ? `${status} The logbook does not show you ever being current.`
    : [status, until && `${until}.`].filter(Boolean).join(' ');
  return { title: item.label, summary, notes: [item.detail, ...notes], staying: staying(item), ...found };
}
