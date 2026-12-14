const shellCache = "luma-web-shell-" + "68594dcaf88ce841";
const shellFiles = ["./","apple-touch-icon.png","assets/Disney-CKl1isUe.js","assets/Hbo-CUVnm9Gp.js","assets/Netflix-HJVgqgra.js","assets/Paramount-YnbLnfe8.js","assets/Prime-BA4Ly4EO.js","assets/__vite-browser-external-ke9ZaMpT.js","assets/apple-DXx4idkx.js","assets/es-N24QZuob.js","assets/index-D0KLqh5P.js","assets/index-Dm5nLpRP.css","assets/module-RjUF93sV.js","assets/video.es-Cm6LH4Wc.js","catalog-snapshot.json","icon-192.png","icon-512.png","licenses/mediabunny-aac-encoder.txt","licenses/mediabunny-ac3.txt","licenses/mediabunny-dts.txt","licenses/mediabunny-truehd.txt","licenses/mediabunny.txt","manifest.webmanifest","prisma-mark.svg"].map(path => new URL(path, self.registration.scope).href);
const shellSet = new Set(shellFiles);
const home = self.registration.scope;

self.addEventListener("install", event => {
  event.waitUntil(caches.open(shellCache).then(cache => cache.addAll(shellFiles)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith("luma-web-shell-") && key !== shellCache)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const {request} = event;
  if (request.method !== "GET" || !request.url.startsWith(home)) return;
  if (request.mode === "navigate") {
    // Keep the document and its hashed scripts from the same deployment.
    event.respondWith(caches.open(shellCache).then(async cache =>
      await cache.match(home) || fetch(request)));
    return;
  }
  if (shellSet.has(request.url)) {
    event.respondWith(caches.open(shellCache).then(async cache =>
      await cache.match(request) || fetch(request)));
  }
});
