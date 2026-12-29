// What the header's File menu holds: opening, saving other than by Quick Save, where Quick Save goes, the tools,
// and removing the logbook.

const NOTES = {
  ask: 'Quick Save will ask: Google Drive or this device.',
  lost: 'Google Drive cannot be used now: its settings could not be read from this site.',
};

// A tool opens in a tab of its own, so that the opened file and a half-typed flight stay as they are here. The
// calculator has no address: the app shows it itself, over the page.
const TOOL_PAGES = [
  { action: 'exchange', href: 'exchange/', label: 'Import, export and convert' },
  { action: 'convert', href: 'convert/', label: 'Three-file converter' },
  { action: 'calculator', label: 'Flight calculator' },
];

// {notes, open, save, choice, more, last}. `open`, `save` and `more` are lists of {action, label, href?}, and `last`
// stands apart. `choice` is where Quick Save goes, {value: 'drive'|'device'|null, drive: whether Drive can be
// chosen}, or null where there is nothing to choose. `where` is as place() in where.js gives it, and `drive`
// whether Drive can be used here.
export function fileMenu({ where, drive, signedIn, driveSetUp, usesDrive }) {
  const known = drive || where === 'lost';
  const fromDrive = known || (where === 'wait' && usesDrive);
  const value = { device: 'device', ask: null }[where];
  return {
    notes: [
      NOTES[where],
      driveSetUp === false && usesDrive && 'Google Drive is not set up here, so opening and Quick Save use this device.',
    ].filter(Boolean),
    open: [
      fromDrive && { action: 'Open', label: 'Open from Google Drive' },
      { action: 'device-open', label: 'Open a file on this device' },
      drive && { action: 'drive-other', label: 'Choose another Drive file…' },
    ].filter(Boolean),
    save: [
      drive && { action: 'drive-save-as', label: 'Save as to Google Drive…' },
      drive && { action: 'drive-copy', label: 'Save a copy to Google Drive…' },
      { action: 'device-copy', label: 'Save a copy to this device' },
    ].filter(Boolean),
    choice: known ? { value: value === undefined ? 'drive' : value, drive } : null,
    more: [...TOOL_PAGES, drive && signedIn && { action: 'drive-sign-out', label: 'Sign out of Google (all devices)' }]
      .filter(Boolean),
    last: { action: 'remove-book', label: 'Remove logbook from this device…' },
  };
}
