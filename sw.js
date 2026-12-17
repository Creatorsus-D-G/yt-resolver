'use strict';

const CACHE_NAME = 'yt-resolver-v1';
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/style.css',
  '/script.js',
  '/manifest.json',
  '/icons/icon.svg',
  '/icons/icon.png',
  '/js/config.js',
  '/js/utils.js',
  '/js/instances.js',
  '/js/resolvers.js',
  '/js/wiki.js',
  '/js/ui.js',
  '/js/main.js'
];

/* ---------- Helpers ---------- */
function isOwnOrigin(url) {
  return url.origin === self.location.origin;
}

function isStaticAsset(url) {
  // HTML, CSS, JS, SVG, PNG del propio dominio
  return /\.(html?|css|js|svg|png|jpe?g|webp|json|ico)$/i.test(url.pathname);
}

function isApiRequest(url) {
  // Piped, Invidious, APIs de la wiki
  return /pipedapi\.|invidious\.|amongtubers\.miraheze\.org\/w\/api\.php/i.test(url.hostname);
}

function isYouTubeOrProxy(url) {
  // YouTube, proxies CORS, ggpht (avatares/banners)
  return /youtube\.com|youtu\.be|allorigins|corsproxy\.io|codetabs\.com|ggpht\.com|googleusercontent\.com/i.test(url.hostname);
}

/* ---------- Install: precachear estáticos ---------- */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch((err) => console.warn('[SW] Precache falló:', err))
  );
  self.skipWaiting(); // activa inmediatamente, no espera a cerrar pestañas
});

/* ---------- Activate: limpiar cachés viejas ---------- */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(
        names
          .filter((n) => n !== CACHE_NAME && n.startsWith('yt-resolver-'))
          .map((n) => caches.delete(n))
      )
    )
  );
  self.clients.claim(); // toma control de pestañas abiertas
});

/* ---------- Fetch: estrategia por tipo de recurso ---------- */
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Ignorar requests no-GET, con credenciales, o a extensiones del navegador
  if (event.request.method !== 'GET' || event.request.credentials === 'include') return;
  if (!isOwnOrigin(url) && !isApiRequest(url) && !isYouTubeOrProxy(url)) return;

  // 1. YouTube / proxies CORS → network-only (nunca cachear)
  if (isYouTubeOrProxy(url)) {
    event.respondWith(fetch(event.request));
    return;
  }

  // 2. APIs de instancias/wiki → network-first con fallback a caché
  if (isApiRequest(url)) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // 3. Estáticos propios → stale-while-revalidate
  if (isOwnOrigin(url) && isStaticAsset(url)) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        const fetchPromise = fetch(event.request).then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        }).catch(() => null);
        return cached || fetchPromise;
      })
    );
    return;
  }

  // 4. Fallback: network-first genérico
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});