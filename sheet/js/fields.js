// The optional fields that hold what Garmin and ForeFlight record beyond the app's own, by kind.
// A blank one was not recorded, which is not zero: the key is left out. What can be calculated
// (cross-country, flight duration, landing totals) is never stored. Nor is solo as counted: the app's own `solo`
// field holds what the pilot typed for a flight giving instruction.
// Distance is in nautical miles, maxAltitude in feet, avgSpeed and maxSpeed in knots, unrounded.

const byKind = groups => Object.fromEntries(
  Object.entries(groups).flatMap(([kind, names]) => names.split(/\s+/).map(name => [name, kind])));

export const FLIGHT_FIELDS = byKind({
  text: 'etd timeOut timeOff timeOn timeIn onDuty offDuty route picName studentName instructorName '
    + 'instructorCert instructorCertExpires squawks instructorNotes operator',
  number: 'hobbsOut hobbsIn tachOut tachIn ete picus ifr examiner nvg simTime groundReceived groundGiven '
    + 'legs distance dayTo nightTo dayTowerTo dayFullStop dayTouchGo dayTowerFullStop nvgOps holds '
    + 'expenses fuel fuelPlanned fuelRemaining fuelIn fuelOut fuelAdded oilLevel oilAdded maxAltitude '
    + 'avgSpeed maxSpeed',
  flag: 'multiPilot flightReview ipc checkride faa6158 nvgProficiency',
  // approachList holds {airport, type, runway, count, suffix?, circling?}; crew {name, role, email, phone}.
  list: 'approachList crew',
  // custom is name to value; imported is {garmin?, foreflight?, garminRow?, foreflightRow?, garminBefore?,
  // foreflightBefore?}: the keys of the entries brought in, the service's own cells by column name, exactly as they
  // were, and what a link to another entry took the place of, as in links.js.
  map: 'custom imported',
});

// The services a flight may come from: `imported` has the entry's key under the ID, and its cells under `rowKey`.
// `beforeKey` is there only on a flight that was linked to an entry: see links.js.
export const IMPORT_SOURCES = {
  garmin: { name: 'Garmin', rowKey: 'garminRow', beforeKey: 'garminBefore' },
  foreflight: { name: 'ForeFlight', rowKey: 'foreflightRow', beforeKey: 'foreflightBefore' },
};

export const AIRCRAFT_FIELDS = byKind({
  text: 'typeCode make easaCategory easaClass tccaCategory tccaClass faaSimType easaSimType tccaSimType '
    + 'engineType operator',
  number: 'year engineCount costPerHour',
  flag: 'complex taa pressurized efis military large faaTypeRating easaTypeRating easaComplex easaHp '
    + 'tccaComplex tccaHp',
});
