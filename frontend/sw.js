"use strict";
const CACHE_NAME = "lapak-kue-assyifa-shell-v0.6.0";
const SHELL = ["./", "./index.html", "./styles.css", "./js/config.js", "./js/bridge-client.js", "./js/api-client.js", "./js/app.js", "./manifest.webmanifest", "./assets/icon.svg"];
const SHELL_PATHS = new Set(SHELL.map((path) => new URL(path, self.location.href).pathname));

self.addEventListener("install", (event) => event.waitUntil(
  caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
));

self.addEventListener("activate", (event) => event.waitUntil(
  caches.keys()
    .then((keys) => Promise.all(keys
      .filter((key) => key.startsWith("lapak-kue-assyifa-shell-") && key !== CACHE_NAME)
      .map((key) => caches.delete(key))))
    .then(() => self.clients.claim())
));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || !SHELL_PATHS.has(url.pathname)) return;

  // Serve the installed shell immediately. Refresh it in the background so a
  // healthy network does not delay navigation while offline launches still work.
  const updatePromise = fetch(event.request).then((response) => {
    if (!response.ok || response.type !== "basic") return response;
    return caches.open(CACHE_NAME)
      .then((cache) => cache.put(event.request, response.clone()))
      .then(() => response);
  });

  event.waitUntil(updatePromise.catch(() => {}));
  event.respondWith(
    caches.match(event.request)
      .then((cached) => cached || updatePromise)
      .catch(() => updatePromise)
  );
});
