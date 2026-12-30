// The offline copy of the app. It holds the files listed here and nothing else: the pilot's logbook
// data is never requested through it, and no other request is answered or stored.
// Change VERSION whenever a listed file changes; tests/sw.test.js says what to set it to.

const VERSION = '72c7a9355378';
const LIST = 'data/airports.json';
// The Google Drive settings, typed by hand on the server, so they are no part of a version.
const SETTINGS = 'drive-config.json';
const FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'favicon.svg',
  'css/app.css',
  'css/help.css',
  'data/LICENSE-us-atlas.txt',
  'data/sample-logbook.json',
  'data/us-states.json',
  'exchange/direct.js',
  'exchange/export.js',
  'exchange/index.html',
  'exchange/main.js',
  'exchange/parts.js',
  'calculator/index.html',
  'calculator/layout.js',
  'calculator/main.js',
  'calculator/menu.js',
  'calculator/pins.js',
  'calculator/popup.js',
  'calculator/aircraft.js',
  'calculator/alarm.js',
  'calculator/front.js',
  'calculator/flighttimer.js',
  'calculator/state.js',
  'calculator/math/air.js',
  'calculator/math/alarm.js',
  'calculator/math/convert.js',
  'calculator/math/flight.js',
  'calculator/math/fuel.js',
  'calculator/math/nav.js',
  'calculator/math/timer.js',
  'calculator/math/weight.js',
  'calculator/math/wind.js',
  'calculator/math/wmm-data.js',
  'calculator/math/wmm.js',
  'calculator/tools/air.js',
  'calculator/tools/airspeed.js',
  'calculator/tools/common.js',
  'calculator/tools/convert.js',
  'calculator/tools/fuel.js',
  'calculator/tools/index.js',
  'calculator/tools/nav.js',
  'calculator/tools/navigate.js',
  'calculator/tools/timers.js',
  'calculator/tools/trip.js',
  'calculator/tools/weight.js',
  'calculator/tools/wind.js',
  'convert/convert.js',
  'convert/index.html',
  'convert/main.js',
  'help/aircraft-and-people.html',
  'help/airports.html',
  'help/calculator.html',
  'help/converter.html',
  'help/currency.html',
  'help/drive.html',
  'help/flights.html',
  'help/foreflight.html',
  'help/forms.html',
  'help/history.html',
  'help/hours.html',
  'help/import-export.html',
  'help/index.html',
  'help/reports.html',
  'help/saving.html',
  'help/start.html',
  'help/summary.html',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'js/airports.js',
  'js/calc.js',
  'js/carry.js',
  'js/convert.js',
  'js/csv.js',
  'js/currencyanalysis.js',
  'js/currency.js',
  'js/customform.js',
  'js/detailform.js',
  'js/draft.js',
  'js/drill.js',
  'js/drillbase.js',
  'js/drillentity.js',
  'js/drive.js',
  'js/drivebook.js',
  'js/exchange.js',
  'js/exchangeview.js',
  'js/fields.js',
  'js/filemenu.js',
  'js/files.js',
  'js/flightcontext.js',
  'js/flightform.js',
  'js/flightlist.js',
  'js/foreflight.js',
  'js/garmin.js',
  'js/history.js',
  'js/importer.js',
  'js/keep.js',
  'js/labels.js',
  'js/links.js',
  'js/main.js',
  'js/map.js',
  'js/merge.js',
  'js/model.js',
  'js/notmine.js',
  'js/nudge.js',
  'js/overwritten.js',
  'js/patterns.js',
  'js/people.js',
  'js/pinsync.js',
  'js/rename.js',
  'js/reports.js',
  'js/rows.js',
  'js/sample.js', 'js/startscreen.js',
  'js/search.js',
  'js/services.js',
  'js/store.js',
  'js/tablefilter.js',
  'js/timerfill.js',
  'js/trends.js',
  'js/undo.js',
  'js/update.js',
  'js/view.js',
  'js/weeks.js',
  'js/where.js',
  'js/zones.js',
  'js/ui/airport.js',
  'js/ui/allcurrency.js',
  'js/ui/cards.js',
  'js/ui/charts.js',
  'js/ui/currencywindow.js',
  'js/ui/datatable.js',
  'js/ui/dom.js',
  'js/ui/drill.js',
  'js/ui/drillview.js',
  'js/ui/drivefiles.js',
  'js/ui/entry.js',
  'js/ui/facts.js',
  'js/ui/flightcontext.js',
  'js/ui/flightnames.js',
  'js/ui/flights.js',
  'js/ui/form8710.js',
  'js/ui/history.js',
  'js/ui/map.js',
  'js/ui/open.js',
  'js/ui/patterns.js',
  'js/ui/people.js',
  'js/ui/records.js',
  'js/ui/rename.js',
  'js/ui/reports.js',
  'js/ui/rowtable.js',
  'js/ui/searchbox.js',
  'js/ui/summary.js',
  'js/ui/unsaved.js',
];

// The web address is shared with other pages, so every cache is named for this folder.
const PREFIX = `flightlog:${self.registration.scope}:shell:`;
const CACHE = `${PREFIX}${VERSION}`;

const address = path => new URL(path, self.registration.scope).href;
const listed = new Set([...FILES, LIST, SETTINGS].map(address));

// The airport list is optional, and may be added or replaced without a new version.
async function fetchList(cache) {
  const response = await fetch(new Request(address(LIST), { cache: 'no-cache' }));
  if (response.ok) await cache.put(address(LIST), response.clone());
  return response;
}

// Always asked of the server first, so that an edit there counts the next time the app is opened. The
// last answer is for when there is no server to ask; a server without the file means there are none.
async function fetchSettings(cache) {
  const url = address(SETTINGS);
  const response = await fetch(new Request(url, { cache: 'no-cache' })).catch(() => null);
  if (response?.ok) await cache.put(url, response.clone());
  else if (response?.status === 404) await cache.delete(url);
  else return await cache.match(url) ?? new Response(null, { status: 404 });
  return response;
}

const same = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);

// Every file of the app, fetched afresh and checked against VERSION, the hash that
// tests/sw.test.js computes. `moved` on the error means the server now holds something else.
async function fetchFiles() {
  const responses = await Promise.all(FILES.map(path => fetch(new Request(address(path), { cache: 'reload' }))));
  const bad = responses.find(r => !r.ok);
  if (bad) throw Object.assign(new Error('A file of the app could not be fetched.'), { moved: bad.status === 404 });
  const bodies = await Promise.all(responses.map(async r => new Uint8Array(await r.clone().arrayBuffer())));
  const body = path => bodies[FILES.indexOf(path)];
  const encoder = new TextEncoder();
  const parts = FILES.filter(path => path !== './').sort()
    .flatMap(path => [encoder.encode(`${path}\0`), body(path)]);
  const all = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  parts.reduce((at, part) => {
    all.set(part, at);
    return at + part.length;
  }, 0);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  const hex = [...digest.slice(0, 6)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  if (hex !== VERSION || !same(body('./'), body('index.html'))) {
    throw Object.assign(new Error('The files do not match this version.'), { moved: true });
  }
  return responses;
}

// Nothing is stored unless the whole set checks out.
async function fill(cache) {
  const responses = await fetchFiles();
  await Promise.all(FILES.map((path, i) => cache.put(address(path), responses[i])));
}

let repairing = null;
let moved = false;

// Puts back a set the browser has lost part of. If the server has moved on, what is left is
// dropped, so that the page is loaded from one version and not two.
async function repair(cache) {
  const found = await Promise.all(FILES.map(path => cache.match(address(path))));
  if (moved || found.every(Boolean)) return;
  repairing ??= fill(cache)
    .catch(async error => {
      if (!error.moved) return;
      moved = true;
      await Promise.all(FILES.map(path => cache.delete(address(path))));
    })
    .finally(() => { repairing = null; });
  await repairing;
}

async function install() {
  const cache = await caches.open(CACHE);
  await fill(cache);
  await fetchList(cache).catch(() => {});
  await fetchSettings(cache).catch(() => {});
}

async function activate() {
  const old = (await caches.keys()).filter(name => name.startsWith(PREFIX) && name !== CACHE);
  await Promise.all(old.map(name => caches.delete(name)));
}

// No skipWaiting here: a new version waits until the pilot asks for it.
self.addEventListener('install', event => event.waitUntil(install()));
self.addEventListener('activate', event => event.waitUntil(activate()));
self.addEventListener('message', event => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.hash = '';
  if (request.mode === 'navigate') {
    url.search = '';
    // The pages in folders of their own.
    const folder = ['calculator/', 'convert/', 'exchange/', 'help/'].find(path => url.href === address(path));
    if (folder) url.href = address(`${folder}index.html`);
  }
  if (!listed.has(url.href)) return;
  if (url.href === address(SETTINGS)) {
    event.respondWith(caches.open(CACHE).then(fetchSettings));
    return;
  }
  const isList = url.href === address(LIST);
  const answer = caches.open(CACHE).then(async cache => {
    if (!isList) {
      // Looked at whole when the app is opened, and again if a file turns out to be gone.
      if (request.mode === 'navigate' || !await cache.match(url.href)) await repair(cache);
      return { response: await cache.match(url.href) ?? await fetch(request) };
    }
    const kept = await cache.match(url.href);
    // Offline with no list kept is the same as there being none.
    const fresh = fetchList(cache).catch(() => new Response(null, { status: 404 }));
    return { response: kept ?? await fresh, refresh: fresh };
  });
  event.respondWith(answer.then(a => a.response));
  event.waitUntil(answer.then(a => a.refresh).catch(() => {}));
});
