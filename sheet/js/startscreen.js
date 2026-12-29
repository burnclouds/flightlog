// What the start screen offers for opening a logbook: the Google Drive choices, when Drive can be used, then the file
// on this device. `last` is the remembered Drive file, or null. `action` is the button's data-action. While it is not yet
// `known` whether Drive is set up, this is null: a choice drawn then would move when the answer came.
export function startChoices({ known = true, drive, signedIn, last }) {
  if (!known) return null;
  const hint = 'Use this to share one logbook between your devices.';
  const cloud = drive ? [
    last && { action: 'drive-reopen', label: `Open ${last.name} from Google Drive`, primary: true, hint },
    last
      ? { action: 'drive-open', label: 'Open another Drive file', primary: false }
      : { action: 'drive-open', label: 'Open from Google Drive', primary: true, hint },
    signedIn && { action: 'drive-sign-out', label: 'Sign out of Google (all devices)', primary: false },
  ].filter(Boolean) : [];
  return {
    drive: cloud,
    device: {
      action: 'Open my logbook', label: 'Open a file on this device', primary: !drive,
      hint: 'A logbook file saved on this phone or computer.',
    },
  };
}
