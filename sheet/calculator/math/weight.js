// Weight and balance, weight shift and percent MAC. Arms and CG are distances from the handbook's datum, so
// they may be negative; a moment is weight by arm, divided by the reduction factor. Aft is positive. Bad
// input gives null, an impossible case {error}.

const finite = (...values) => values.every(Number.isFinite);
// What adding up in binary can put a figure past a limit by.
const past = (value, limit) => value - limit > 1e-9 * Math.max(1, Math.abs(limit));

// An item with two of weight, arm and moment (the third null), completed; {error} where the two cannot give it.
export function completeItem({ weight, arm, moment }, factor) {
  const given = [weight, arm, moment].filter(v => v !== null);
  if (!finite(factor) || factor <= 0 || given.length !== 2 || !finite(...given)) return null;
  if (moment === null) return { weight, arm, moment: weight * arm / factor };
  if (arm === null) {
    if (weight === 0 && moment !== 0) return { error: 'A moment with a weight of 0 has no arm.' };
    return { weight, arm: weight === 0 ? null : moment * factor / weight, moment };
  }
  if (arm === 0) return { error: 'The weight cannot be worked out from an arm of 0.' };
  return { weight: moment * factor / arm, arm, moment };
}

// `at` says which item an error is about.
export function balance({ items, factor }) {
  if (!finite(factor) || factor <= 0 || !items.length) return null;
  const done = [];
  for (const [at, item] of items.entries()) {
    const found = completeItem(item, factor);
    if (!found) return null;
    if (found.error) return { ...found, at };
    done.push(found);
  }
  const weight = done.reduce((sum, i) => sum + i.weight, 0);
  const moment = done.reduce((sum, i) => sum + i.moment, 0);
  if (weight <= 1e-9) return { error: 'The total weight must be more than zero.' };
  return { items: done, weight, moment, cg: moment * factor / weight };
}

// True for each limit given that is passed; one not given is not in the answer.
export function checkLimits({ weight, cg, maxWeight = null, forward = null, aft = null }) {
  return {
    ...(maxWeight === null ? {} : { maxWeight: past(weight, maxWeight) }),
    ...(forward === null ? {} : { forward: past(forward, cg) }),
    ...(aft === null ? {} : { aft: past(cg, aft) }),
  };
}

const NO_TOTAL = { error: 'The total weight must be more than zero.' };
const TOO_MUCH = { error: 'That is more than the total weight.' };

// The weight to move `distance` so that the CG moves `change`, both the same way.
export function weightToShift({ total, change, distance }) {
  if (!finite(total, change, distance) || change < 0 || distance < 0) return null;
  if (total <= 0) return NO_TOTAL;
  if (distance === 0) return { error: 'The distance the weight moves must be more than zero.' };
  const weight = total * change / distance;
  return past(weight, total)
    ? { error: 'The weight needed is more than the total weight, so this move cannot do it.' } : { weight };
}

export function shiftChange({ total, weight, distance }) {
  if (!finite(total, weight, distance) || weight < 0 || distance < 0) return null;
  if (total <= 0) return NO_TOTAL;
  if (past(weight, total)) return TOO_MUCH;
  return { change: weight * distance / total };
}

// Adding weight at an arm; a negative weight takes it off.
export function changeWeight({ total, cg, weight, arm }) {
  if (!finite(total, cg, weight, arm)) return null;
  if (total <= 0) return NO_TOTAL;
  const after = total + weight;
  if (after <= 1e-9) return { error: 'That takes off all of the weight or more.' };
  return { weight: after, cg: (total * cg + weight * arm) / after };
}

export function percentMac({ cg, lemac, mac }) {
  if (!finite(cg, lemac, mac)) return null;
  if (mac <= 0) return { error: 'The mean aerodynamic chord must be more than zero.' };
  return { percent: (cg - lemac) / mac * 100 };
}
