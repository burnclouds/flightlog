// What the header's File menu holds: what the header's Open and Save do not reach, and removing the logbook.

const USES = {
  drive: 'Open and Save use Google Drive.',
  device: 'Open and Save use this device.',
  ask: 'Open and Save will ask: Google Drive or this device.',
  lost: 'Open and Save use Google Drive, which cannot be used now: its settings could not be read from this site.',
};

// A tool opens in a tab of its own, so that the opened file and a half-typed flight stay as they are here.
const TOOL_PAGES = [
  { action: 'exchange', href: 'exchange/', label: 'Import, export and convert' },
  { action: 'convert', href: 'convert/', label: 'Three-file converter' },
  { action: 'calculator', href: 'calculator/', label: 'Flight calculator' },
];

// {notes, items: [{action, label, href?}], last}. `where` is where Open and Save go, `drive` whether Drive can be
// used here. `last` stands apart from the rest.
export function fileMenu({ where, drive, signedIn, driveSetUp, usesDrive, saveLabel }) {
  const known = drive || where === 'lost';
  return {
    notes: [
      known && USES[where],
      driveSetUp === false && usesDrive && 'Google Drive is not set up here, so Open and Save use this device.',
    ].filter(Boolean),
    items: [
      { action: 'device-open', label: 'Open a file from this device' },
      { action: 'device-save', label: saveLabel },
      drive && { action: 'drive-other', label: 'Choose another Drive file' },
      drive && signedIn && { action: 'drive-sign-out', label: 'Sign out of Google (all devices)' },
      drive && where !== 'drive' && { action: 'use-drive', label: 'Use Google Drive for Open and Save' },
      known && where !== 'device' && { action: 'use-device', label: 'Use this device for Open and Save' },
      ...TOOL_PAGES,
    ].filter(Boolean),
    last: { action: 'remove-book', label: 'Remove logbook from this device…' },
  };
}
