"use strict";
const CACHE_NAME = "lapak-kue-assyifa-shell-v0.5.2";
const SHELL = ["./", "./index.html", "./styles.css", "./js/config.js", "./js/bridge-client.js", "./js/api-client.js", "./js/app.js", "./manifest.webmanifest", "./assets/icon.svg"];
const SHELL_PATHS = new Set(SHELL.map((path) => new URL(path, self.location.href).pathname));
self.addEventListener("install", (event) => event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", (event) => event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("lapak-kue-assyifa-shell-") && key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || !SHELL_PATHS.has(url.pathname)) return;
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
    if (response.ok && response.type === "basic") {
      const copy = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
    }
    return response;
  })));
});
