/* Glotzi service worker: keeps the app shell + thumbnails available offline.
   Videos do NOT go through the SW – they are stored explicitly in OPFS/IndexedDB. */
const CACHE = 'glotzi-v1';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icon.svg'])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // Videos: never cache via SW (too large, dedicated offline mechanism)
  if (url.pathname.startsWith('/media/') && !url.pathname.startsWith('/media/thumbs/')) return;

  // API: not cached here. The app keeps its own copy of the video list and has
  // to notice when the server is unreachable.
  if (url.pathname.startsWith('/api/')) return;

  // Navigation: network first, fall back to the cached shell
  if (req.mode === 'navigate') {
    e.respondWith(shell(req));
    return;
  }

  // Assets + thumbnails: cache first, otherwise network (and cache it)
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
    )
  );
});

/* Without VPN the server doesn't refuse, it just never answers – so after a few
   seconds open the cached app instead of showing a blank screen. */
async function shell(req) {
  const cached = await caches.match('/');
  const network = fetch(req);
  if (cached) {
    network.catch(() => {});
    const timeout = new Promise((resolve) => setTimeout(resolve, 3000));
    const res = await Promise.race([network, timeout]).catch(() => null);
    if (!res?.ok) return cached;
  }
  const res = await network;
  if (res.ok) {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put('/', copy));
  }
  return res;
}
