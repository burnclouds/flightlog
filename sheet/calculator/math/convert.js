// Unit conversions, and figures written in sixtieths (time and angles). Exact factors.

const POUNDS_A_GALLON = { avgas: 6, jetA: 6.7, jetA684: 6.84, oil: 7.5 };

// For each kind, how much of one common unit each unit is. Temperatures and weighed fluids are worked below.
export const KINDS = {
  distance: { units: ['NM', 'SM', 'km'], size: [1852, 1609.344, 1000] },
  length: { units: ['ft', 'm'], size: [0.3048, 1] },
  speed: { units: ['kt', 'mph', 'km/h'], size: [1852, 1609.344, 1000] },
  temp: { units: ['°C', '°F'] },
  pressure: { units: ['inHg', 'mb'], size: [33.8638866667, 1] },
  volume: { units: ['US gal', 'L'], size: [3.785411784, 1] },
  weight: { units: ['lb', 'kg'], size: [0.45359237, 1] },
  fluid: { units: ['gal', 'lb'] },
  flow: { units: ['gal/h', 'L/h'], size: [3.785411784, 1] },
  vertical: { units: ['fpm', 'm/s'], size: [0.3048 / 60, 1] },
  gradient: { units: ['ft/NM', 'ft/SM', '%'], size: [1, 1852 / 1609.344, 18.52 / 0.3048] },
  moment: { units: ['lb-in', 'kg-m'], size: [0.45359237 * 0.0254, 1] },
};

// [unit, value] for every other unit of the kind.
export function convert({ kind, value, from, fluid }) {
  const { units, size } = KINDS[kind] ?? {};
  if (!units?.includes(from) || !Number.isFinite(value)) return null;
  const sizes = kind === 'fluid' ? [POUNDS_A_GALLON[fluid], 1] : size;
  const changed = unit => {
    if (kind === 'temp') return unit === '°F' ? value * 1.8 + 32 : (value - 32) / 1.8;
    return value * sizes[units.indexOf(from)] / sizes[units.indexOf(unit)];
  };
  const found = units.filter(unit => unit !== from).map(unit => [unit, changed(unit)]);
  return found.every(([, v]) => Number.isFinite(v)) ? found : null;
}

const DECIMAL = /^-?((\d+|[1-9]\d{0,2}(,\d{3})+)(\.\d*)?|\.\d+)$/;
const COLONS = /^-?(\d+):([0-5]\d)(?::([0-5]\d))?$/;

// Hours or degrees, written as a decimal or as 1:15 or 1:14:38. Null if it is neither.
export function parseSixty(text) {
  const written = String(text).trim().replace('−', '-');
  if (DECIMAL.test(written)) return Number(written.replaceAll(',', ''));
  const found = COLONS.exec(written);
  if (!found) return null;
  const [, whole, minutes, seconds = 0] = found;
  const value = Number(whole) + Number(minutes) / 60 + Number(seconds) / 3600;
  return written.startsWith('-') ? -value : value;
}

// As 1:14:38, rounded to the second before it is split so that 60 is never shown.
export function sixty(value) {
  const total = Math.round(Math.abs(value) * 3600);
  const two = n => String(n).padStart(2, '0');
  const sign = value < 0 && total ? '-' : '';
  return `${sign}${Math.floor(total / 3600)}:${two(Math.floor(total / 60) % 60)}:${two(total % 60)}`;
}

export const addTimes = (first, second, how) => (how === 'subtract' ? first - second : first + second);
