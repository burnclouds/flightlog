// The stopwatch and countdown outside their pop-up: the figures in the header or on a pinned button, the alarm when a countdown
// ends, and keeping the screen awake until then. The app and the calculator page share it.

import { expiry, overdue, decide, ago, BEEPS, SERIES, ALARM_WARNING, places } from './math/alarm.js';
import { clockText } from './math/timer.js';
import { el } from '../js/ui/dom.js';

// What has been told of on this device, so that a reload or another tab does not tell it again. Its name is
// not under the calculator's, whose changes make other tabs read their figures again.
const TOLD = 'flightlog:alarm';
const TIMERS = [['stopwatch', 'up', 'Stopwatch'], ['countdown', 'down', 'Countdown']];
const VIBRATE = Array.from({ length: SERIES * 2 }, () => [300, 200]).flat();

let context = null;

function audio() {
  try {
    context ??= new (window.AudioContext ?? window.webkitAudioContext)();
  } catch {
    // No sound here: the alarm is still shown.
  }
  return context;
}

// A browser lets a page sound only once the pilot has touched it: called from the Start tap.
export function unlockAudio() {
  const sound = audio();
  if (!sound || sound.state === 'running') return;
  sound.resume().catch(() => {});
  try {
    const source = sound.createBufferSource();
    source.buffer = sound.createBuffer(1, 1, sound.sampleRate);
    source.connect(sound.destination);
    source.start();
  } catch {
    // The resume above is enough for most.
  }
}

// The series of beeps. `sounded` is called if they start. They are never queued on audio that is not running,
// where they would play whenever it next did.
function ring(sounded) {
  const sound = audio();
  const asked = performance.now();
  const playing = [];
  let stopped = false;
  const play = () => {
    if (stopped || playing.length || sound.state !== 'running' || performance.now() - asked > 1000) return;
    const start = sound.currentTime;
    for (const { at, long } of BEEPS) {
      const tone = sound.createOscillator();
      tone.type = 'square';
      tone.frequency.value = 880;
      tone.connect(sound.destination);
      tone.start(start + at);
      tone.stop(start + at + long);
      playing.push(tone);
    }
    sounded();
  };
  if (sound) {
    if (sound.state === 'running') play();
    else sound.resume().then(play, () => {});
  }
  return {
    get silent() {
      return !playing.length;
    },
    stop() {
      stopped = true;
      for (const tone of playing) {
        tone.disconnect();
        tone.stop();
      }
    },
  };
}

// The words of a running or paused timer's button: its name, the figure and, if so, that it is paused.
const words = name => [el('span', {}, name), el('span', { class: 'timer-figure' }), el('span', { hidden: true }, 'paused')];

// Writes a timer's face into those words. Only what differs changes, so that nothing being typed is disturbed.
function fill(button, found) {
  const [, figure, state] = button.children;
  if (figure.textContent !== found.text) figure.textContent = found.text;
  state.hidden = !found.paused;
  button.classList.toggle('timer-over', found.over);
}

// A pinned tool's button: the timer's count on it while there is one, else its plain name. The button itself
// stays, and keeps the focus. While counting, its words are its accessible name, so that the figure is in it.
function paintPin(button, name, found) {
  const counting = button.classList.contains('timer-chip');
  if (found) {
    if (!counting) {
      button.replaceChildren(...words(name));
      button.removeAttribute('aria-label');
      button.classList.add('timer-chip');
    }
    fill(button, found);
  } else if (counting) {
    button.textContent = name;
    button.setAttribute('aria-label', name);
    button.classList.remove('timer-chip', 'timer-over');
  }
}

// `clock(id)` is a timer's clock as it stands, `open(id)` shows its pop-up, `pinned()` the pinned tools' ids.
// A pinned button is marked data-pin (the app's header) or data-pinned (the calculator's front).
export function createTimerWatch({ clock, open, pinned }) {
  // Kept here too, for a browser that will not store it.
  let memory = null;
  let unstored = false;
  const told = () => {
    if (!unstored) {
      try {
        return JSON.parse(window.localStorage.getItem(TOLD));
      } catch {
        // Blocked or unreadable.
      }
    }
    return memory;
  };
  const tell = record => {
    memory = record;
    try {
      window.localStorage.setItem(TOLD, JSON.stringify(record));
      unstored = false;
    } catch {
      unstored = true;
    }
  };
  const visible = () => document.visibilityState === 'visible';

  const current = now => places(Object.fromEntries(TIMERS.map(([id]) => [id, clock(id)])), pinned(), now);

  // The header's own buttons, for the timers with no pinned button.
  function paintChips(node, at) {
    let any = false;
    for (const [id] of TIMERS) {
      const button = node.querySelector(`[data-action="show-${id}"]`);
      const found = at[id].chip;
      button.hidden = !found;
      if (!found) continue;
      any = true;
      fill(button, found);
    }
    node.hidden = !any;
  }

  // The pinned buttons under `root`, which may be one not yet on the page.
  function paintPins(root, at = current(Date.now())) {
    for (const [id, , name] of TIMERS) {
      for (const button of root.querySelectorAll(`[data-pin="${id}"], [data-pinned="${id}"]`)) {
        paintPin(button, name, at[id].pin);
      }
    }
  }

  // Every timer button on the page, at once: after a change of pins too.
  function paint(now = Date.now()) {
    const at = current(now);
    for (const node of document.querySelectorAll('[data-timers]')) paintChips(node, at);
    paintPins(document, at);
  }

  function chips() {
    const node = el('div', { class: 'timer-chips', 'data-timers': true, hidden: true }, TIMERS.map(([id, , name]) => (
      el('button', {
        type: 'button', class: 'button timer-chip', 'data-action': `show-${id}`, 'aria-haspopup': 'dialog',
        hidden: true, onclick: () => open(id),
      }, words(name)))));
    paintChips(node, current(Date.now()));
    return node;
  }

  // The alarm now up, if any.
  let alarm = null;
  const done = new Set();

  // `stopped`: by the pilot, which other tabs are told of.
  function end(stopped) {
    const { box, sound, id, flash } = alarm;
    alarm = null;
    done.add(id);
    sound?.stop();
    clearTimeout(flash);
    if (sound) navigator.vibrate?.(0);
    if (stopped) tell({ id, seen: true, sounded: true, stopped: true });
    if (box.open) box.close();
    box.remove();
  }

  function show(id, loud, span) {
    const when = el('p', {});
    const quiet = el('p', { class: 'note', hidden: true },
      'No sound: this browser has not allowed it since the page was loaded.');
    const stop = el('button', { type: 'button', class: 'button primary', 'data-action': 'stop-alarm' }, 'Stop');
    // The title takes the focus and not the button, which a key being typed could press.
    const box = el('dialog', { class: 'alarm', role: 'alertdialog', 'aria-labelledby': 'alarm-title' },
      el('h2', { id: 'alarm-title', tabindex: '-1', autofocus: true }, 'Countdown finished'),
      el('p', { class: 'alarm-name' }, `The ${clockText(Math.ceil(span / 1000))} countdown has reached zero.`),
      when, loud && quiet, el('p', { class: 'warning' }, ALARM_WARNING), stop);
    alarm = { box, id, when, sound: null, flash: null };
    const own = alarm;
    stop.addEventListener('click', () => end(true));
    // Escape, or a phone's Back.
    box.addEventListener('close', () => {
      if (alarm === own) end(true);
    });
    if (loud) box.classList.add('flashing');
    document.body.append(box);
    box.showModal();
    if (!loud) return;
    own.sound = ring(() => {
      quiet.hidden = true;
      tell({ ...told(), sounded: true });
    });
    navigator.vibrate?.(VIBRATE);
    own.flash = setTimeout(() => {
      box.classList.remove('flashing');
      // Beeps still waiting, after a sleep part way through, are dropped with the series.
      own.sound.stop();
    }, SERIES * 1000);
    setTimeout(() => {
      quiet.hidden = !own.sound.silent;
    }, 500);
  }

  let claiming = false;
  // One page at a time looks at what has been told and takes the alarm.
  async function claim(id) {
    claiming = true;
    let taken = false;
    const take = () => {
      taken = true;
      const down = clock('countdown');
      if (expiry(down) !== id) return;
      const record = told();
      const found = decide({ record, id, overdue: overdue(down, Date.now()), visible: visible() });
      if (!found) {
        if (record?.id === id && (record.seen || record.stopped)) done.add(id);
        return;
      }
      tell({ id, seen: visible(), sounded: record?.id === id && record.sounded, stopped: false });
      show(id, found.sound, down.span);
    };
    try {
      if (navigator.locks) {
        // A browser that stores nothing may refuse a lock too: the alarm is not lost to that.
        await navigator.locks.request(TOLD, take).catch(error => {
          if (taken) throw error;
          take();
        });
      } else take();
    } finally {
      claiming = false;
    }
  }

  // The screen is kept on only while a countdown has time left.
  let lock = null;
  let asking = false;
  let refused = false;
  let wanted = false;
  function release() {
    lock?.release().catch(() => {});
    lock = null;
  }
  function wake(on) {
    wanted = on;
    if (!on) release();
    else if (!lock && !asking && !refused && visible() && navigator.wakeLock) {
      asking = true;
      navigator.wakeLock.request('screen').then(got => {
        asking = false;
        lock = got;
        got.addEventListener('release', () => {
          if (lock === got) lock = null;
        });
        if (!wanted) release();
      }, () => {
        asking = false;
        refused = true;
      });
    }
  }

  const counting = (down, now) => Boolean(down) && down.since !== null && overdue(down, now) < 0;

  function tick() {
    const now = Date.now();
    paint(now);
    const down = clock('countdown');
    wake(counting(down, now));
    const id = expiry(down);
    if (alarm) {
      const record = told();
      // Stopped, or the countdown reset, in another tab.
      if (alarm.id !== id || (record?.id === id && record.stopped)) {
        end(false);
        return;
      }
      const late = overdue(down, now);
      const words = `It ran out ${ago(late)}.`;
      if (alarm.when.textContent !== words) alarm.when.textContent = words;
      if (visible() && record?.id === id && !record.seen) tell({ ...record, seen: true });
    } else if (id !== null && overdue(down, now) >= 0 && !done.has(id) && !claiming) {
      claim(id).then(() => {
        if (alarm) tick();
      }).catch(() => {});
    }
  }

  setInterval(tick, 250);
  document.addEventListener('visibilitychange', () => {
    refused = false;
    tick();
  });
  // After a reload there has been no Start tap: the next touch of the page allows the sound.
  // A finger allows it as it lifts, not as it comes down.
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
    document.addEventListener(type, () => {
      if (counting(clock('countdown'), Date.now())) unlockAudio();
    }, true);
  }
  // After the pop-up has read what the other tab stored.
  window.addEventListener('storage', () => setTimeout(tick, 0));

  return {
    chips,
    paint,
    paintPins,
    tick,
    // Whether a countdown is under way, which a reload would rob of its sound.
    get counting() {
      return counting(clock('countdown'), Date.now());
    },
  };
}
