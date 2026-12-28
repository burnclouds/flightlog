// The tools, in the order of the page.

import { WIND_TOOLS } from './wind.js';
import { AIRSPEED_TOOLS } from './airspeed.js';
import { AIR_TOOLS } from './air.js';
import { NAV_TOOLS } from './nav.js';
import { FUEL_TOOLS } from './fuel.js';
import { CONVERT_TOOLS } from './convert.js';
import { NAVIGATE_TOOLS } from './navigate.js';
import { TIMER_TOOLS } from './timers.js';
import { TRIP_TOOLS } from './trip.js';
import { WEIGHT_TOOLS } from './weight.js';

export const TOOLS = [...WIND_TOOLS, ...AIRSPEED_TOOLS, ...AIR_TOOLS, ...NAV_TOOLS, ...FUEL_TOOLS, ...NAVIGATE_TOOLS,
  ...TRIP_TOOLS, ...WEIGHT_TOOLS, ...TIMER_TOOLS, ...CONVERT_TOOLS];
