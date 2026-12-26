// Replaces the offline worker of the retired Classic app, which would otherwise go on showing Classic from
// its cache. It clears Classic's caches, takes itself away and reloads the open pages, which then lead to
// the modern app. It has no fetch handler and never touches stored logbooks. Keep it on the server for as
// long as any device may still have Classic.

// Only this folder's caches: the other versions have scopes of their own.
const PREFIX = `flightlog:${self.registration.scope}:shell:`;
const PAGES = ['', 'index.html', 'convert/', 'convert/index.html'];

async function activate() {
  const { scope } = self.registration;
  const windows = (await self.clients.matchAll({ type: 'window' })).filter(client => client.url.startsWith(scope));
  const old = (await caches.keys()).filter(name => name.startsWith(PREFIX));
  await Promise.all(old.map(name => caches.delete(name)));
  // Before reloading, so that the reload is not held up waiting for this worker.
  await self.registration.unregister();
  // The browser's own copies of the old pages, which a plain reload could show again.
  await Promise.allSettled(PAGES.map(path => fetch(`${scope}${path}`, { cache: 'reload' })));
  await Promise.allSettled(windows.map(client => client.navigate(client.url)));
}

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(activate()));
