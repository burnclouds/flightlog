// The questions Google Drive needs answered. File names are the pilot's text and go in as text only.

import { el, dialog, field, textInput } from './dom.js';

const ONLY_OURS = 'Only files that Flightlog saved to Google Drive appear here.';

const changed = modified => {
  const date = new Date(modified);
  return Number.isNaN(date.getTime()) ? 'Time of last change unknown' : `Changed ${date.toLocaleString()}`;
};

// `files` is [{id, name, modified, copy?}]. Resolves to the chosen ID, or null.
export async function chooseDriveFile(files, { title, intro }) {
  let chosen = null;
  const choice = file => el('li', {}, el('button', {
    type: 'button', class: 'button drive-file', 'data-action': 'drive-file',
    onclick: event => {
      chosen = file.id;
      event.currentTarget.closest('dialog').close();
    },
  }, el('span', {}, file.name),
  el('span', { class: 'note' }, file.copy && el('strong', {}, 'Copy · '), changed(file.modified))));
  await dialog({
    title,
    body: files.length
      ? [intro && el('p', {}, intro), el('ul', { class: 'drive-files' }, files.map(choice)),
        el('p', { class: 'note' }, ONLY_OURS)]
      : [el('p', {}, `No logbook file was found. ${ONLY_OURS}`),
        el('p', {}, 'To use a file you already have, get it onto this device and open it here, then save to Google Drive. '
          + 'If you use more than one Google account, check that this is the right one.')],
    actions: [[files.length ? 'Cancel' : 'Close', null]],
  });
  return chosen;
}

// The name for a new file. `problemWith(typed)` gives {name} or {problem}, to be shown while the window stays
// open. `save(name)` is called within the click, so that Google's window may open.
export function askFileName({ title, intro, suggestion, action, problemWith, problem = '', save }) {
  const input = textInput('drive-name', { value: suggestion, 'data-action': 'drive-name' });
  const warning = el('p', { class: 'warning', role: 'alert' }, problem);
  const box = dialog({
    title,
    body: [intro.map(text => el('p', {}, text)), field('File name', input), warning],
    actions: [['Cancel', null], [action, true, 'button primary']],
    check: () => {
      const answer = problemWith(input.value);
      warning.textContent = answer.problem ?? '';
      if (answer.problem) return false;
      save(answer.name);
      return true;
    },
  });
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    input.closest('dialog').querySelector('.dialog-actions .primary').click();
  });
  return box;
}

// Before a new file is made. Resolves to true to make it.
export async function confirmNewFile({ others, unreadable, copies = [] }) {
  return await dialog({
    title: 'Make a new file in Google Drive?',
    body: [
      el('p', {}, 'No file holding this logbook was found. A new one, logbook.json, would be made in My Drive.'),
      el('p', {}, `${ONLY_OURS} One you uploaded to Drive yourself is not seen. `
        + 'If you use more than one Google account, check that this is the right one.'),
      copies.length > 0 && el('p', {}, `Files made with “Save a copy” are not used unless you choose one: ${copies.join(', ')}.`),
      others.length > 0 && el('p', { class: 'warning' }, `Found, but holding a different logbook: ${others.join(', ')}. `
        + 'If one of those is your real logbook, cancel: this device holds a separate one. If nothing has been '
        + 'entered here yet, “Choose another Drive file…” in the File menu then brings '
        + 'the real one in.'),
      unreadable.length > 0 && el('p', { class: 'warning' },
        `Could not be read, so it is not known what is in: ${unreadable.join(', ')}.`),
    ],
    actions: [['Cancel', null], ['Make a new file', true, 'button primary']],
  }) === true;
}
