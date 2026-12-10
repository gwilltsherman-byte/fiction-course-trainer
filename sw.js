/* Offline copy of Fiction Course Trainer.
   Its caches start with fct- so other apps on the same address keep theirs.
   Network first: a published change shows on the next visit, and the saved copy
   answers when the device is offline or the network is slow. */
const PREFIX = 'fct-';
const CACHE = PREFIX + 'v1';
const BASE = new URL('./', self.registration.scope);
const WAIT = 4000;
const FILES = ['./', 'app.js', 'data/lit.json', 'data/kit.json', 'manifest.webmanifest',
  'favicon.svg', 'favicon-32.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png',
  'assets/fonts/newsreader-latin.woff2', 'assets/fonts/newsreader-italic-latin.woff2', 'assets/fonts/publicsans-latin.woff2'];
const PAGE = BASE.href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(FILES.map(f => new Request(new URL(f, BASE), { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== BASE.origin || !url.pathname.startsWith(BASE.pathname)) return;
  const nav = req.mode === 'navigate';
  // Only the app's own page is answered offline; other pages in the folder go to the network as usual.
  if (nav && url.pathname !== BASE.pathname && url.pathname !== BASE.pathname + 'index.html') return;
  const key = nav ? PAGE : req;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const net = fetch(req).then(res => {
      if (res.ok && res.type === 'basic') event.waitUntil(cache.put(key, res.clone()));
      return res;
    });
    event.waitUntil(net.then(() => undefined, () => undefined));
    const saved = await cache.match(key, { ignoreSearch: true });
    if (!saved) return net;
    try {
      const res = await Promise.race([net, new Promise((_, reject) => setTimeout(reject, WAIT))]);
      return res.ok || res.type === 'opaqueredirect' ? res : saved;
    } catch (e) { return saved; }
  })());
});
