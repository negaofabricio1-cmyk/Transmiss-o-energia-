
const CACHE_NAME = "transmissao-energia-v4";

const APP_FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./config.js",
  "./offline-db.js",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png"
];

// Instalação e armazenamento dos arquivos do aplicativo.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_FILES))
      .then(() => self.skipWaiting())
  );
});

// Ativação e limpeza do cache antigo.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Controle das requisições.
self.addEventListener("fetch", (event) => {
  const request = event.request;

  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Biblioteca Supabase: rede primeiro, cache como alternativa.
  if (url.origin === "https://esm.sh") {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (response && response.status === 200) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(request, response.clone());
          }

          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);

          return cached || new Response(
            "Biblioteca Supabase indisponível offline.",
            { status: 503 }
          );
        })
    );

    return;
  }

  // Não interceptar outros serviços externos.
  if (url.origin !== self.location.origin) return;

  // Navegação: rede primeiro, página armazenada como alternativa.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (response && response.status === 200) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put("./index.html", response.clone());
          }

          return response;
        })
        .catch(async () => {
          return (
            await caches.match(request) ||
            await caches.match("./index.html")
          );
        })
    );

    return;
  }

  // Arquivos locais: rede primeiro, cache como alternativa.
  event.respondWith(
    fetch(request)
      .then(async (response) => {
        if (response && response.status === 200) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }

        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);

        return cached || new Response(
          "Arquivo indisponível offline.",
          { status: 503 }
        );
      })
  );
});
