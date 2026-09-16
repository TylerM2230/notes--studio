// sw.js
// Cache-first service worker for the application shell so the app works
// offline after the first load.
//
// Deliberately scoped to same-origin assets. Cross-origin requests — the
// transformers.js module and the Whisper model weights — are left untouched;
// transformers.js caches model weights itself in the browser's Cache Storage.

const CACHE_NAME = "lesson-notes-v7";

const ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/styles.css",
  "./assets/icon.svg",
  "./src/main.js",
  "./src/store.js",
  "./src/timer.js",
  "./src/export.js",
  "./src/speech.js",
  "./src/render.js",
  "./src/dom.js",
  "./src/fields.js",
  "./src/sprites.js",
  "./src/smooth.js",
  "./src/timeviews.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // HTML navigations: network-first so index.html updates always propagate,
  // with the cache as an offline fallback.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match("./index.html")))
    );
    return;
  }

  // Static assets: cache-first (the cache name versions them as a group).
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => caches.match("./index.html"));
    })
  );
});
