// Registers the service worker and takes a new version only when the pilot asks. No DOM.

// `container` is navigator.serviceWorker. `onReady(update)` is called when a new version is
// waiting; `update.apply()` returns false, and does nothing, unless `canReload()` allows it.
export async function watchForUpdate(container, { onReady, canReload, reload }) {
  if (!container) return null;
  // Only the tab that asked reloads: the others hear of the change too.
  let asked = false;
  container.addEventListener('controllerchange', () => {
    // Looked at again: something may have been typed meanwhile.
    if (asked && canReload()) reload();
    asked = false;
  });
  const registration = await container.register('sw.js', { updateViaCache: 'none' });
  const update = {
    apply() {
      if (!canReload()) return false;
      if (registration.waiting) {
        asked = true;
        registration.waiting.postMessage('skip-waiting');
      } else {
        reload();
      }
      return true;
    },
  };
  const announce = () => {
    // With no active worker of its own this is the first install, not an update. A parent
    // folder's worker may control the page all the same.
    if (registration.waiting && registration.active) onReady(update);
  };
  const follow = () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') announce();
    });
  };
  registration.addEventListener('updatefound', follow);
  follow();
  announce();
  return update;
}

// Why Update ready did nothing.
export const notUpdatedText = ({ counting }) => (counting
  ? 'A countdown is running, and a reload would stop its alarm sounding until you tap the page. Stop or reset it, or '
    + 'wait for it to end, then press Update ready again.'
  : 'Save or cancel the flight you are typing (see New flight), then press Update ready again.');
