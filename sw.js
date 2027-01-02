/* Solar Sentinel: the copy kept on the device, so that the app opens without a connection.

   Every page and the encrypted readings are taken from the network whenever it answers, and a copy is kept on the
   device. When the network does not answer (or takes too long), the copy is shown and marked, so that the page can
   say "Offline". The readings stay encrypted in the copy: this script has no key. Requests to other sites
   (GitHub's API for Get latest and Tests sync) are not touched. */
const CACHE = 'solar-offline-1';
const FILES = ['./', 'tests.html', 'manual.html', 'data.enc', 'manifest.webmanifest', 'icon.png', 'icon-512.png', 'icon.svg', 'favicon.svg', 'favicon.png',
  'fonts/titillium-web-latin-300-normal.woff2', 'fonts/titillium-web-latin-400-normal.woff2', 'fonts/titillium-web-latin-600-normal.woff2', 'fonts/titillium-web-latin-700-normal.woff2'];
const SCOPE = self.registration.scope;
const WAIT_MS = 6000;   // a network that has not answered by then counts as absent for this request

// one stored copy per file, whatever follows the "?" (version numbers, time stamps)
function keyOf(u) {
  const x = new URL(u, SCOPE);
  x.search = ''; x.hash = '';
  if (x.pathname.endsWith('/index.html')) x.pathname = x.pathname.slice(0, -'index.html'.length);
  return x.href;
}

// take a fresh copy of every file (at install, and when the page says that a new app version has arrived)
async function keepAll() {
  const cache = await caches.open(CACHE);
  await Promise.all(FILES.map(async f => {
    try { const r = await fetch(new URL(f, SCOPE), {cache: 'no-store'}); if (r.ok) await cache.put(keyOf(f), r) } catch (e) { /* taken at first use */ }
  }));
}

self.addEventListener('install', ev => { ev.waitUntil(keepAll().then(() => self.skipWaiting())) });
self.addEventListener('message', ev => {
  if (ev.data === 'refresh') ev.waitUntil(keepAll());
  if (ev.data === 'push?' && ev.ports[0]) ev.ports[0].postMessage('yes');      // the page asks whether this script can show messages
});

// A notification (3.0.0; the words come sealed for this device from tools/notify.py). Something must always be shown, or
// the iPhone withdraws the leave. A tap opens the page it is about.
self.addEventListener('push', ev => {
  let m = null;
  try { m = ev.data ? ev.data.json() : null } catch (e) { /* words that cannot be read */ }
  ev.waitUntil(self.registration.showNotification(m && m.title ? String(m.title) : 'Solar Sentinel', {
    body: m && m.title ? String(m.body || '') : 'Something changed at a site.', icon: 'icon.png', data: {page: m && /^[a-z]{2,20}$/.test(m.page || '') ? m.page : 'now'}}));
});
self.addEventListener('notificationclick', ev => {
  const page = (ev.notification.data || {}).page || 'now';
  ev.notification.close();
  ev.waitUntil(self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(c => {
    if (!c.length) return self.clients.openWindow(SCOPE + '#' + page);
    if (/manual\.html/.test(c[0].url) && c[0].navigate) return c[0].navigate(SCOPE + '#' + page).then(w => (w || c[0]).focus());
    c[0].postMessage({go: page});
    return c[0].focus();
  }));
});

self.addEventListener('activate', ev => {
  ev.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('solar-offline-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;
  ev.respondWith(answer(ev));
});

async function answer(ev) {
  const req = ev.request, key = keyOf(req.url), cache = await caches.open(CACHE);
  const fromNet = (async () => {
    const r = await fetch(req);
    if (r.status >= 500) throw new Error('server ' + r.status);
    if (r.ok) ev.waitUntil(cache.put(key, r.clone()).catch(() => {}));
    return r;
  })();
  try {
    return await Promise.race([fromNet, new Promise((_, no) => setTimeout(() => no(new Error('slow')), WAIT_MS))]);
  } catch (e) {
    const kept = await cache.match(key);
    if (!kept) return fromNet;            // nothing kept for this file: wait for the network after all
    fromNet.catch(() => {});              // a late answer still refreshes the copy
    const h = new Headers(kept.headers);
    h.set('X-Solar-Offline', '1');        // tells the page that this is the copy kept on the device
    return new Response(kept.body, {status: kept.status, statusText: kept.statusText, headers: h});
  }
}
