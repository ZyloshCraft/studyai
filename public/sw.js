/* StudyAI — service worker PWA (coquille + consultation hors ligne).
   Stratégies :
   - navigations : réseau d'abord, repli sur la coquille en cache ;
   - assets hachés de /assets/ : cache d'abord ;
   - lecture API (liste blanche GET stricte) : réseau d'abord, repli sur le
     dernier résultat mis en cache avec l'en-tête X-StudyAI-Offline: 1 ;
   - mutations (POST, PATCH, PUT, DELETE) : jamais interceptées ni mises en cache. */
const SHELL_CACHE = 'studyai-shell-v3';
const API_CACHE = 'studyai-api-v3';
const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
];

const API_GET_PATTERNS = [
  /^\/api\/subjects$/,
  /^\/api\/chapters$/,
  /^\/api\/chapters\/\d+$/,
  /^\/api\/resources\/\d+$/,
  /^\/api\/resources\/\d+\/progress$/,
  /^\/api\/stats$/,
  /^\/api\/review\/today$/,
  /^\/api\/gamification\/summary$/,
];

function isCacheableApiGet(url) {
  return API_GET_PATTERNS.some((pattern) => pattern.test(url.pathname));
}

function withOfflineHeader(response) {
  const headers = new Headers(response.headers);
  headers.set('X-StudyAI-Offline', '1');
  // Le corps mis en cache est déjà décodé : on retire les en-têtes de transfert.
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function offlineJsonResponse() {
  return new Response(
    JSON.stringify({
      error: {
        code: 'OFFLINE',
        message: 'Hors ligne : ces données ne sont pas encore disponibles sans connexion.',
      },
    }),
    {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    },
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== API_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_API_CACHE') {
    event.waitUntil(caches.delete(API_CACHE).catch(() => undefined));
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // Aucune mutation n'est interceptée ni mise en cache.
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    if (!isCacheableApiGet(url)) return;
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches
              .open(API_CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => {
            if (cached) return withOfflineHeader(cached);
            return offlineJsonResponse();
          }),
        ),
    );
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put('/', copy))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(() =>
          caches.match('/').then(
            (cached) =>
              cached ||
              new Response('StudyAI est hors ligne. Reconnectez-vous pour réviser.', {
                status: 503,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
              }),
          ),
        ),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined);
          }
          return response;
        });
      }),
    );
    return;
  }

  if (SHELL.includes(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(() => caches.match(request)),
    );
  }
});
