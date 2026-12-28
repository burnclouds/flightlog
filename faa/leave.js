// Goes on to Flightlog, except from a home screen app on an iPhone or iPad, which keeps storage of its own:
// there the pilot can first save the logbook it holds. It only reads; nothing stored is changed or deleted.
(() => {
  if (navigator.standalone !== true) {
    setTimeout(() => location.replace('../sheet/'), 10000);
    return;
  }

  // The database of the app (see sharedFolder in its model.js).
  const name = `flightlog-shared:${new URL('..', location.href).pathname}`;

  const stored = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    // There is none: do not make one.
    request.onupgradeneeded = () => request.transaction.abort();
    request.onerror = () => (request.error?.name === 'AbortError' ? resolve(null) : reject(request.error));
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('kv')) {
        db.close();
        resolve(null);
        return;
      }
      const read = db.transaction('kv').objectStore('kv').get('book');
      read.onsuccess = () => {
        db.close();
        resolve(read.result ?? null);
      };
      read.onerror = () => {
        db.close();
        reject(read.error);
      };
    };
  });

  const say = text => { document.getElementById('said').textContent = text; };

  async function save(text) {
    const file = new File([text], 'flightlog-logbook.json', { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] });
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  document.getElementById('own-copy').hidden = false;
  document.getElementById('soon').textContent = 'Save a copy first if this app holds flights you have not saved.';
  // Read beforehand: sharing has to follow the press at once.
  const found = stored();
  let text;
  found.then(value => {
    text = value;
    if (value === null) say('This app holds no logbook.');
  }, () => say('The logbook could not be read. Keep this icon, and try again.'));
  document.getElementById('save').addEventListener('click', () => {
    if (typeof text !== 'string') return;
    save(text).catch(() => say('No copy was saved. Press the button to try again.'));
  });
})();
