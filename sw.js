// Replaces the worker of the app that used to be served from this folder, which would otherwise
// go on showing that app from its cache. It clears that cache and takes itself away.
// It has no fetch handler and never touches stored logbooks. Keep it on the server for as long
// as any device may still have the old app.

// Only this folder's caches: the versions in subfolders have scopes of their own.
const PREFIX = `flightlog:${self.registration.scope}:shell:`;

async function activate() {
  const scope = self.registration.scope;
  const windows = await self.clients.matchAll({ type: 'window' });
  const old = (await caches.keys()).filter(name => name.startsWith(PREFIX));
  await Promise.all(old.map(name => caches.delete(name)));
  // Before reloading, so that the reload is not held up waiting for this worker.
  await self.registration.unregister();
  const front = windows.filter(client => client.url === scope || client.url === `${scope}index.html`);
  await Promise.allSettled(front.map(client => client.navigate(client.url)));
}

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(activate()));
