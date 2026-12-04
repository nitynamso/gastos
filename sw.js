/* Cuánto — Service Worker
   Estrategia: shell siempre disponible offline (cache-first + revalidación en
   segundo plano). Las tasas van network-first con fallback a la última copia. */

const VERSION = 'v1.17.1';
const SHELL = `cuanto-shell-${VERSION}`;
const RUNTIME = `cuanto-rt-${VERSION}`;

const PRECACHE = [
  './',
  './index.html',
  './app.css',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './js/main.js',
  './js/store.js',
  './js/router.js',
  './js/charts.js',
  './js/ui.js',
  './js/sheet.js',
  './js/lib/db.js',
  './js/lib/money.js',
  './js/lib/dates.js',
  './js/lib/input.js',
  './js/lib/rates.js',
  './js/screens/home.js',
  './js/screens/moves.js',
  './js/screens/debts.js',
  './js/screens/analytics.js',
  './js/screens/settings.js'
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // addAll falla entero si un recurso falta: se agrega uno por uno.
    await Promise.all(PRECACHE.map(async (url) => {
      try { await cache.add(new Request(url, { cache: 'reload' })); } catch (_) { /* opcional */ }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((k) => k.startsWith('cuanto-') && k !== SHELL && k !== RUNTIME)
      .map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;

  // Tasas: red primero, copia local de respaldo.
  if (sameOrigin && url.pathname.startsWith('/api/')) {
    e.respondWith((async () => {
      const cache = await caches.open(RUNTIME);
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) cache.put(req, fresh.clone()).catch(() => {});
        return fresh;
      } catch (_) {
        const hit = await cache.match(req);
        if (hit) {
          const body = await hit.clone().json().catch(() => ({}));
          return new Response(JSON.stringify({ ...body, offline: true }), {
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return new Response(JSON.stringify({ error: 'offline' }), {
          status: 503, headers: { 'Content-Type': 'application/json' }
        });
      }
    })());
    return;
  }

  if (!sameOrigin) return;

  // Navegaciones: index.html del cache.
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        return await fetch(req);
      } catch (_) {
        const cache = await caches.open(SHELL);
        return (await cache.match('./index.html')) || (await cache.match('./')) ||
          new Response('<h1>Sin conexión</h1>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
    })());
    return;
  }

  // Estáticos: RED PRIMERO, caché como respaldo.
  // Con cache-first, tras un despliegue se mezclaban versiones de los módulos
  // (un archivo nuevo importando uno viejo) y la app no arrancaba. Los datos
  // del usuario viven en IndexedDB, así que aquí siempre conviene lo fresco.
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.ok) cache.put(req, fresh.clone()).catch(() => {});
      return fresh;
    } catch (_) {
      const cached = await cache.match(req);
      return cached || new Response('', { status: 504, statusText: 'Sin conexión' });
    }
  })());
});
