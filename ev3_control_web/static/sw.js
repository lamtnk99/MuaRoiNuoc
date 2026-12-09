const CACHE = "hon-roi-client-survey3-v2-5-15";
const SHELL = [
  "/", "/manifest.webmanifest", "/static/favicon.svg",
  "/static/css/heritage-control.css?v=2.5.15-survey3", "/static/fonts/fonts.css",
  "/static/fonts/be-vietnam-pro.ttf",
  "/static/fonts/newsreader-vietnamese.woff2", "/static/fonts/newsreader-latin-ext.woff2", "/static/fonts/newsreader-latin.woff2",
  "/static/fonts/newsreader-italic-vietnamese.woff2", "/static/fonts/newsreader-italic-latin-ext.woff2", "/static/fonts/newsreader-italic-latin.woff2",
  "/static/js/heritage-main.js?v=2.5.15-survey3",
  "/static/js/robot-config.js?v=robot-1", "/static/js/robot-admin.js?v=robot-2",
  "/static/css/spike.css?v=2.5.15-admin2", "/static/js/spike-main.js?v=spike-24",
  "/static/js/spike-controller.js?v=spike-24", "/static/js/spike-transport.js?v=spike-24",
  "/static/js/spike-faults.js?v=spike-24", "/static/js/spike-simulator.js?v=spike-13",
  "/static/js/audio.js",
  "/static/js/performance.js",
  "/static/js/controller.js", "/static/js/logger.js", "/static/js/protocol.js",
  "/static/js/simulator.js", "/static/js/transport.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("hon-roi-") && key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    await cacheCompleteResponse(cache, request, response);
    return response;
  } catch {
    return (await cache.match(request)) || (request.mode === "navigate" ? cache.match("/") : Response.error());
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  // Media elements request byte ranges and receive HTTP 206. Cache Storage
  // rejects partial responses, so let those requests go straight to the server.
  if (request.headers.has("range")) return fetch(request);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  await cacheCompleteResponse(cache, request, response);
  return response;
}

async function cacheCompleteResponse(cache, request, response) {
  if (response.status !== 200 || request.headers.has("range")) return;
  try {
    await cache.put(request, response.clone());
  } catch (error) {
    // A cache failure must never turn a successful network response into ERR_FAILED.
    console.warn("Không thể cache tài nguyên; tiếp tục dùng từ mạng.", error);
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/api/runtime-config" || request.mode === "navigate" || (url.pathname.startsWith("/static/js/spike-") || url.pathname.startsWith("/static/js/robot-") || url.pathname === "/static/js/heritage-main.js")) {
    event.respondWith(networkFirst(request));
  } else if (url.pathname.startsWith("/static/") || url.pathname.startsWith("/media/audio/")) {
    event.respondWith(cacheFirst(request));
  }
});
