// Replaces the worker of the Strict version, which would otherwise go on showing it from its cache. It clears
// that cache and takes itself away. It has no fetch handler and never touches stored logbooks. Keep it on the
// server for as long as any device may still have Strict.
// It does not take over by itself: Strict keeps no draft of a flight being edited, so it waits until Strict is
// closed, or until the pilot presses its "Update ready", which Strict refuses while something is being typed.

// Only this folder's caches: the other versions have scopes of their own.
const PREFIX = `flightlog:${self.registration.scope}:shell:`;

async function activate() {
  const scope = self.registration.scope;
  const old = (await caches.keys()).filter(name => name.startsWith(PREFIX));
  await Promise.all(old.map(name => caches.delete(name)));
  // The browser's own cache may still hold the old page.
  await Promise.allSettled(['', 'index.html'].map(path => fetch(`${scope}${path}`, { cache: 'reload' })));
  await self.registration.unregister();
}

// No windows are reloaded from here: the one that asked reloads itself, and the others are left as they are.
self.addEventListener('message', event => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});
self.addEventListener('activate', event => event.waitUntil(activate()));
