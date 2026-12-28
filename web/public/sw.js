// Keeps Gatebook working with no connection. The build fills in VERSION and FILES (vite.config.ts).
const VERSION = '__VERSION__';
const FILES = ['__FILES__'];
const CACHE = `gatebook-${VERSION}`;

self.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Models and hashed assets never change under one name, so reuse what an older version already has.
      await Promise.all(
        FILES.map(async (f) => {
          const old = /\.(onnx|wasm|js|css|woff2?|mjs)$/.test(f) && (await caches.match(f));
          await (old ? cache.put(f, old) : cache.add(new Request(f, { cache: 'no-cache' })));
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('gatebook-') && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const page = e.request.mode === 'navigate';
  const fresh = page || url.pathname === '/model/models.json';
  e.respondWith(
    (async () => {
      const key = page ? '/' : e.request;
      if (!fresh) {
        const hit = await caches.match(key, { ignoreVary: true });
        if (hit) return hit;
      }
      try {
        const res = await fetch(e.request);
        if (res.ok && res.status === 200 && !page) (await caches.open(CACHE)).put(key, res.clone());
        return res;
      } catch (err) {
        const hit = await caches.match(key, { ignoreVary: true });
        if (hit) return hit;
        throw err;
      }
    })(),
  );
});
