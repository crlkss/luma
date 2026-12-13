const shellCache = "luma-web-shell-" + "3da3726f440f463d";
const shellFiles = ["./","apple-touch-icon.png","assets/Disney-UOJqDegi.js","assets/Hbo-BoEmb__t.js","assets/Netflix-PuCt4urk.js","assets/Paramount-J-p-YFXE.js","assets/Prime-DdntKCm1.js","assets/apple-DXx4idkx.js","assets/es-N24QZuob.js","assets/index-BIy6AEBp.js","assets/index-GwTGdPj5.css","assets/module-RjUF93sV.js","assets/video.es-DHUjKrm4.js","catalog-snapshot.json","icon-192.png","icon-512.png","manifest.webmanifest","prisma-mark.svg"].map(path => new URL(path, self.registration.scope).href);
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
