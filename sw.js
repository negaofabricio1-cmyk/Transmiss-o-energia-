const CACHE_NAME = 'transmissao-energia-v8';
const CDN_CACHE = 'transmissao-energia-cdn-v1';

const APP_FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './anomalias.js',
  './offline-db.js',
  './config.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async cache => {
        // Um arquivo ausente não impede a instalação do aplicativo.
        await Promise.allSettled(
          APP_FILES.map(file => cache.add(file))
        );
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys =>
        Promise.all(
          keys
            .filter(key =>
              key !== CACHE_NAME &&
              key !== CDN_CACHE
            )
            .map(key => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Arquivos do próprio aplicativo.
  if (url.origin === self.location.origin) {

    // Páginas: tenta buscar a versão atual na internet.
    if (request.mode === 'navigate') {
      event.respondWith(
        fetch(request)
          .then(async response => {
            if (response.ok) {
              const cache = await caches.open(CACHE_NAME);
              await cache.put('./index.html', response.clone());
            }

            return response;
          })
          .catch(async () => {
            const cached = await caches.match('./index.html');

            return cached || Response.error();
          })
      );

      return;
    }

    // CSS, JavaScript, imagens e demais arquivos.
    event.respondWith(
      fetch(request)
        .then(async response => {
          if (response.ok) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(request, response.clone());
          }

          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);

          return cached || Response.error();
        })
    );

    return;
  }

  // Biblioteca Supabase carregada pelo esm.sh.
  if (url.hostname === 'esm.sh') {
    event.respondWith(
      caches.open(CDN_CACHE).then(async cache => {
        const cached = await cache.match(request);

        const network = fetch(request)
          .then(response => {
            if (response.ok) {
              cache.put(request, response.clone());
            }

            return response;
          })
          .catch(() => null);

        return cached || await network || Response.error();
      })
    );
  }
});
