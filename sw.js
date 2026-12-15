const shellCache = "luma-web-shell-" + "cc6bd670a3d05bc3";
const shellFiles = ["./","prisma-mark.svg","assets/index-q43yCRJz.css","assets/index-WxlEi0KN.js"].map(path => new URL(path, self.registration.scope).href);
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
  const asset = new URL(request.url).pathname.slice(new URL(home).pathname.length);
  if (shellSet.has(request.url) || /^(?:assets\/[A-Za-z0-9_.-]+|profile-avatars\/[A-Za-z0-9_.-]+\.png)$/.test(asset)) {
    const pending = caches.open(shellCache).then(async cache => {
      const cached = await cache.match(request);
      if (cached) return {response:cached};
      const response = await fetch(request);
      const storage = response.ok ? cache.put(request,response.clone()) : undefined;
      return {response,storage};
    });
    event.respondWith(pending.then(({response})=>response));
    event.waitUntil(pending.then(({storage})=>storage).catch(()=>{}));
  }
});
