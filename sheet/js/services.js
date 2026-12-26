// The services whose logbook files the converter page reads and writes. All that the rest of the converter needs
// to know of one is here; its file format is in its own module. No DOM or storage.
//
// merge.js and what the services' modules import must not import this: they are loaded before it.

import { IMPORT_SOURCES } from './fields.js';
import * as foreflight from './foreflight.js';
import {
  addEntries, attachChanges, holders, laterChanges, readEntries, refusal, relate, sameRow, standing, tiedRows, toFlight, typeNames, writeEntries, writeTypes,
} from './garmin.js';

// Each has:
// - id, name, rowKey: the key of an entry brought in is in `imported[id]`, and its original cells in `imported[rowKey]`.
//   beforeKey: as in links.js.
// - read(text): {entries, aircraft}, with entries as readEntries has them.
// - toFlight, writeEntries, writeTypes: as in garmin.js. addEntries, holders, standing, relate, laterChanges: as in importer.js.
// - attachChanges(entry, flight, book): where a flight that came from another service differs from the entry that is
//   to go with it.
// - aircraftOffers, aircraftProblems, addAircraft, if its file has aircraft: as in foreflight.js.
// - keyIsCertain: whether a key alone says which entry a flight came from.
// - sameRow, tiedRows: whether two rows are the same, or cannot be told apart by what they are known by.
// - rowFacts(row): a row that was kept, as {date, from, to, total}.
// - refusal(book, id): why a flight cannot be sent, or ''.
// - typeNames(text): the names in its aircraft types file.
// - columnLabels: the columns shown under another name.
// - text: what is true of this service alone.
export const SERVICES = {
  garmin: {
    id: 'garmin', ...IMPORT_SOURCES.garmin,
    read: text => ({ entries: readEntries(text), aircraft: [] }),
    toFlight, attachChanges, addEntries, holders, standing, relate, laterChanges, writeEntries, writeTypes, sameRow, tiedRows, refusal, typeNames,
    keyIsCertain: true,
    rowFacts: row => row && (
      { date: row.Date, from: row.Departure, to: row.Destination, total: Number(row['Total Duration']) }),
    columnLabels: { 'Dual Received Duration': 'Instruction received', 'Dual Given Duration': 'Instruction given' },
    text: {
      second: 'takeoff time, airports and total',
      unsure: 'An entry with the same takeoff time differs as shown. It may be the same entry, changed '
        + 'in Garmin, or a different one. It is listed below as a possible duplicate.',
      missing: 'The file may hold only part of your Garmin logbook, or the takeoff time was changed '
        + 'there. In that case the entry is listed below as if it were new.',
      duplicates: 'Garmin keeps duplicates.',
      twice: 'will have',
      withoutNames: 'Without them, the names of people, instructor certificates, remarks, squawks and the '
        + 'aircraft operator are not sent. The route still is.',
      whereToUpload: 'In fly.garmin.com, open the import page under Settings, not the one under Logbook, Setup.',
      uploadOnce: 'Upload each file once, even if Garmin seems slow. Garmin keeps duplicates, so look in your Garmin '
        + 'logbook before you try again.',
    },
  },
  // No writeTypes or typeNames: the aircraft are in the one file.
  foreflight: {
    id: 'foreflight', ...IMPORT_SOURCES.foreflight,
    keyIsCertain: false,
    read: foreflight.readForeflight,
    toFlight: foreflight.toFlight, addEntries: foreflight.addEntries, holders: foreflight.holders, relate: foreflight.relate,
    laterChanges: foreflight.laterChanges, standing: foreflight.standing, attachChanges: foreflight.attachChanges,
    writeEntries: foreflight.writeForeflight, refusal: foreflight.refusal,
    sameRow: foreflight.sameRow, tiedRows: foreflight.tiedRows, rowFacts: foreflight.rowFacts,
    aircraftOffers: foreflight.aircraftOffers, aircraftProblems: foreflight.aircraftProblems, addAircraft: foreflight.addAircraft,
    columnLabels: { DualReceived: 'Instruction received', DualGiven: 'Instruction given' },
    text: {
      second: 'date, airports, and time or total',
      file: 'logbook file',
      duplicates: 'It is not known whether ForeFlight removes duplicates.',
      twice: 'may have',
      lower: 'This file does not add them to ForeFlight’s totals.',
      withoutNames: 'Without them, the names, email addresses and phone numbers of people, instructor comments, remarks, squawks, '
        + 'the operator and other added columns are not sent. The route still is.',
      whereToUpload: 'Use ForeFlight’s logbook import. Where to find it has not been checked.',
      uploadOnce: 'Upload each file once. It is not known whether ForeFlight keeps duplicates, so look in your ForeFlight logbook '
        + 'before you try again.',
      assumedExport: 'The layout of the file is known only from an example made by others. Distances are written in nautical miles, '
        + 'and times as UTC. Check the flights in ForeFlight after you upload them. The file also holds the aircraft of these '
        + 'flights, and it is not known whether ForeFlight changes aircraft it already has.',
      unverified: 'Experimental. Not yet checked against ForeFlight',
      assumed: 'The layout of the file is known only from an example made by others. Distances are taken as nautical miles, and times '
        + 'as UTC. Check the flights before you save.',
      unsure: 'An entry with the same date, aircraft, airports and time out, or without a time the same date, airports and total, '
        + 'differs as shown. It may be the same entry, changed in ForeFlight, or a different one. It is listed below as a possible '
        + 'duplicate.',
      missing: 'The file may hold only part of your ForeFlight logbook, or the date, aircraft, airports or time was changed there. '
        + 'In that case the entry is listed below as if it were new.',
    },
  },
};
