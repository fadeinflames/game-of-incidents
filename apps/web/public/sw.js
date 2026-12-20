// Increment when the public shell changes. A waiting worker activates only after the last client closes.
const VERSION = "goi-public-v3";
const STATIC = ["/offline.html", "/icons/icon-192.png", "/icons/icon-512.png",
  "/icons/apple-touch-icon.png", "/icons/icon-maskable-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await Promise.all(STATIC.map(async (path) => {
      const response = await fetch(path, { credentials: "omit", redirect: "error", cache: "reload" });
      const type = path.endsWith(".png") ? "image/png" : "text/html";
      if (!response.ok || !response.headers.get("content-type")?.startsWith(type)) throw Error("Bad public asset");
      await cache.put(path, response);
    }));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith("goi-public-") && key !== VERSION)
    .map(key => caches.delete(key)))));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || request.headers.has("rsc") ||
      request.headers.has("next-router-prefetch") || url.searchParams.has("_rsc")) return;
  let fallback;
  if (request.mode === "navigate" && request.destination === "document" &&
      /^\/(?:$|(?:scenarios|sessions|history|install|login|register|changelog|author|admin)(?:\/|$))/.test(url.pathname)) {
    fallback = "/offline.html";
  } else if (!url.search && STATIC.includes(url.pathname)) {
    fallback = url.pathname;
  } else return;
  event.respondWith(fetch(request).catch(async () =>
    (await (await caches.open(VERSION)).match(fallback)) || Response.error()));
});
