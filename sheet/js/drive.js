// Google Drive: the settings, sign-in, and the calls that list and change files. No logbook logic and no
// page of its own. Nothing of Google is requested until connect() is called.
// The permission is drive.file: only files this app made (or was once given) can be seen at all.

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SIGN_IN = 'https://accounts.google.com/gsi/client';
const API = 'https://www.googleapis.com';

// A save makes several calls; it starts only with this much of the sign-in left.
const TIME_NEEDED = 5 * 60 * 1000;
// Far above any logbook: a mistaken choice must not load a video.
const LARGEST = 50e6;

// The mark of a file made with "Save a copy": a property only this app sees (version 3 calls these appProperties).
const COPY = { key: 'flightlogCopy', value: 'copy', visibility: 'PRIVATE' };
const isCopy = file => Boolean(file.properties?.some(p => p.key === COPY.key && p.value === COPY.value));

const MESSAGES = {
  signin: 'Google needs you to sign in, and sign-in did not finish. Try again.',
  popup: 'The browser blocked Google’s sign-in window. Try again; if it is blocked again, allow pop-ups for this site.',
  scope: 'Google was not given permission to open the file. Try again and leave the Google Drive box ticked.',
  offline: 'Google could not be reached. Check that this device is online and that nothing blocks Google, then try again.',
  busy: 'Google Drive is busy. Wait a moment, then try again.',
  refused: 'This Google account may not do that with this file. Ask its owner to let you edit it, or use another file.',
  missing: 'The file was not found with this Google account. It may have been deleted, or this may be another account.',
  trashed: 'The file is in Google Drive’s trash. Restore it there, or choose another.',
  document: 'That is a Google document, not a logbook file.',
  large: 'That file is too large to be a logbook.',
  full: 'This Google Drive is full.',
  setup: 'Google Drive is not set up correctly for this site.',
  changed: 'The file changed at the same moment.',
  changing: 'The file keeps being changed by someone else. Wait a minute, then try again.',
  exists: 'The file is already there.',
  cancelled: 'Stopped waiting for Google.',
  other: 'Google Drive refused the request.',
};

// `message` is for the person; `detail` is what Google said.
export class DriveError extends Error {
  constructor(kind, detail = '') {
    super(MESSAGES[kind]);
    this.name = 'DriveError';
    this.kind = kind;
    this.detail = detail;
  }
}

function kindOf(status, reason) {
  if (status === 401) return 'signin';
  if (status === 429 || status >= 500 || /rateLimitExceeded/i.test(reason)) return 'busy';
  if (/storageQuotaExceeded/i.test(reason)) return 'full';
  if (/accessNotConfigured|SERVICE_DISABLED/i.test(reason)) return 'setup';
  return { 403: 'refused', 404: 'missing', 409: 'exists', 412: 'changed' }[status] ?? 'other';
}

// null means that Drive is not set up. Throws if that cannot be told: the settings are typed by hand on the server, so
// they may be unusable, and the site may not answer within `limit` milliseconds.
export async function readConfig(fetch = globalThis.fetch, limit = 10000) {
  let timer;
  const late = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('The site did not answer.')), limit);
  });
  const read = async () => {
    const response = await fetch('drive-config.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error('The site did not give out its Google Drive settings.');
    const found = await response.json();
    const setting = name => (['string', 'number'].includes(typeof found[name]) ? String(found[name]).trim() : '');
    const clientId = setting('clientId');
    return clientId ? { clientId } : null;
  };
  try {
    return await Promise.race([read(), late]);
  } finally {
    clearTimeout(timer);
  }
}

const loading = new Map();

function addScript(src) {
  // Google may check which site is asking, and a page sends that only if its policy lets it. The site's
  // address without the path is enough. Until Drive is used the page tells other sites nothing.
  document.querySelector('meta[name=referrer]')?.setAttribute('content', 'strict-origin');
  if (!loading.has(src)) {
    loading.set(src, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () => {
        loading.delete(src);
        script.remove();
        reject(new DriveError('offline', src));
      };
      document.head.append(script);
    }));
  }
  return loading.get(src);
}

export function createDrive(config, {
  fetch = (...args) => globalThis.fetch(...args), loadScript = addScript,
  google = () => globalThis.google, now = Date.now,
} = {}) {
  let token = null;
  let expires = 0;
  let stop = new AbortController();

  // Settles with `promise`, or fails as soon as cancel() is called.
  function orStopped(promise) {
    const { signal } = stop;
    return new Promise((resolve, reject) => {
      if (signal.aborted) reject(new DriveError('cancelled'));
      signal.addEventListener('abort', () => reject(new DriveError('cancelled')), { once: true });
      promise.then(resolve, reject);
    });
  }

  async function signIn() {
    if (token && now() < expires - TIME_NEEDED) return;
    await orStopped(loadScript(SIGN_IN));
    const { signal } = stop;
    await orStopped(new Promise((resolve, reject) => {
      google().accounts.oauth2.initTokenClient({
        client_id: config.clientId,
        scope: SCOPE,
        callback: answer => {
          if (signal.aborted) return;
          if (answer.error || !answer.access_token) {
            reject(new DriveError('signin', answer.error_description || answer.error));
          } else if (answer.scope !== undefined && !answer.scope.split(' ').includes(SCOPE)) {
            reject(new DriveError('scope'));
          } else {
            token = answer.access_token;
            expires = now() + (Number(answer.expires_in) || 3600) * 1000;
            resolve();
          }
        },
        error_callback: error => reject(
          new DriveError(error?.type === 'popup_failed_to_open' ? 'popup' : 'signin', error?.message ?? error?.type)),
      }).requestAccessToken({ prompt: '' });
    }));
  }

  // Every action starts here, straight from a click: Google's window opens only while that counts.
  async function connect() {
    if (stop.signal.aborted) stop = new AbortController();
    await signIn();
  }

  // Never asks for a sign-in itself: in the middle of a save there is no click to open the window.
  async function call(path, { headers, ...init } = {}, read = response => response.json()) {
    if (!token) throw new DriveError('signin');
    const { signal } = stop;
    if (signal.aborted) throw new DriveError('cancelled');
    try {
      const response = await fetch(`${API}${path}`, {
        cache: 'no-store', signal, ...init, headers: { Authorization: `Bearer ${token}`, ...headers },
      });
      if (response.ok) return await read(response);
      const said = (await response.json().catch(() => null))?.error;
      if (response.status === 401) token = null;
      const reasons = [said?.status, ...[said?.errors, said?.details].flat().map(e => e?.reason)].join(' ');
      throw new DriveError(kindOf(response.status, reasons), `${response.status} ${said?.message ?? ''}`.trim());
    } catch (error) {
      if (error instanceof DriveError) throw error;
      throw new DriveError(signal.aborted ? 'cancelled' : 'offline', error.message);
    }
  }

  // One version of the API throughout, so that revision IDs can be compared. Version 2 has the ETag.
  const at = id => `/drive/v2/files/${encodeURIComponent(id)}`;
  const asText = response => response.text();

  // Metadata and content in one request, so that neither can arrive without the other.
  function multipart(metadata, text) {
    const boundary = `flightlog-${crypto.randomUUID()}`;
    return {
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`
        + `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${text}\r\n--${boundary}--`,
    };
  }

  return {
    connect,
    signedIn: () => token !== null,

    // Only this page's sign-in.
    forget() {
      token = null;
    },

    // Google withdraws the app's access for the whole account, so other devices are signed out too.
    signOut() {
      const old = token;
      token = null;
      if (old) google().accounts.oauth2.revoke(old, () => {});
    },

    // Gives up on the action under way, whatever it is waiting for.
    cancel: () => stop.abort(),

    // Every JSON file the app can see that is not in the trash, newest first: [{id, name, modified, copy?}].
    async list() {
      const found = [];
      let page = '';
      do {
        const answer = await call('/drive/v2/files?maxResults=1000&supportsAllDrives=true&includeItemsFromAllDrives=true'
          + `&q=${encodeURIComponent('trashed = false')}&fields=nextPageToken,items(id,title,mimeType,modifiedDate,fileSize,properties(key,value))`
          + `${page && `&pageToken=${encodeURIComponent(page)}`}`);
        found.push(...answer.items ?? []);
        page = answer.nextPageToken ?? '';
      } while (page);
      // Told apart here and not in the query: a logbook may carry another type, or another name.
      return found
        .filter(f => !/^application\/vnd\.google-apps\./.test(f.mimeType)
          && (f.mimeType === 'application/json' || /\.json$/i.test(f.title)) && !(Number(f.fileSize) > LARGEST))
        .map(f => ({ id: f.id, name: f.title, modified: f.modifiedDate, ...(isCopy(f) && { copy: true }) }))
        .sort((a, b) => (Date.parse(b.modified) || 0) - (Date.parse(a.modified) || 0));
    },

    async head(id) {
      const file = await call(`${at(id)}?supportsAllDrives=true`
        + '&fields=id,title,etag,headRevisionId,mimeType,fileSize,labels(trashed),properties(key,value)');
      if (file.labels?.trashed) throw new DriveError('trashed');
      if (/^application\/vnd\.google-apps\./.test(file.mimeType)) throw new DriveError('document');
      if (Number(file.fileSize) > LARGEST) throw new DriveError('large');
      return {
        id: file.id, name: file.title, etag: file.etag, revision: file.headRevisionId, ...(isCopy(file) && { copy: true }),
      };
    },

    // Resolves to {head, text}. Looked at on both sides of the download: the same revision means the text
    // is that revision's, and the later ETag allows for a download itself changing it.
    async read(id) {
      const before = await this.head(id);
      const text = await call(`${at(id)}?supportsAllDrives=true&alt=media`, {}, asText);
      const head = await this.head(id);
      if (!head.revision || head.revision !== before.revision) throw new DriveError('changed');
      return { head, text };
    },

    // Replaces the content only if the file is still as `head` found it. Returns the new revision's ID.
    async update(head, text) {
      if (!/^"[^"]+"$/.test(head.etag ?? '')) throw new DriveError('other', 'no usable ETag');
      const { headers, body } = multipart({ title: head.name }, text);
      const file = await call(`/upload/drive/v2/files/${encodeURIComponent(head.id)}`
        + '?uploadType=multipart&supportsAllDrives=true&fields=id,title,headRevisionId', {
        method: 'PUT', headers: { ...headers, 'If-Match': head.etag }, body,
      });
      return file.headRevisionId;
    },

    newId: async () => (await call('/drive/v2/files/generateIds?maxResults=1&space=drive')).ids[0],

    // The ID is chosen first, so that trying again cannot make a second file.
    // With `copy`, marked as one in the same request, so that it is never there unmarked.
    async create(id, name, text, { copy = false } = {}) {
      const file = await call('/upload/drive/v2/files?uploadType=multipart&fields=id,title,headRevisionId', {
        method: 'POST', ...multipart({ id, title: name, mimeType: 'application/json', ...(copy && { properties: [COPY] }) }, text),
      });
      return { name: file.title, revision: file.headRevisionId };
    },

    // Makes a copy an ordinary file.
    unmarkCopy: id => call(`${at(id)}/properties/${COPY.key}?visibility=${COPY.visibility}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: 'no' }),
    }),

    // Oldest first: {id, modifiedDate, pinned}.
    async revisions(id) {
      const found = [];
      let page = '';
      do {
        const answer = await call(`${at(id)}/revisions?maxResults=1000`
          + `&fields=nextPageToken,items(id,modifiedDate,pinned)${page && `&pageToken=${encodeURIComponent(page)}`}`);
        found.push(...answer.items ?? []);
        page = answer.nextPageToken ?? '';
      } while (page);
      return found;
    },

    readRevision: (id, revision) => call(`${at(id)}/revisions/${encodeURIComponent(revision)}?alt=media`, {}, asText),

    // Google keeps a pinned revision for good.
    pin: (id, revision) => call(`${at(id)}/revisions/${encodeURIComponent(revision)}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pinned: true }),
    }),
  };
}
