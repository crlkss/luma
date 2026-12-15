const shellCache = "luma-web-shell-" + "30fef514cb06b87d";
const shellFiles = ["./","prisma-mark.svg","assets/index-JhXHnKVt.css","assets/index-DeLe9WCH.js"].map(path => new URL(path, self.registration.scope).href);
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
    // Use the newest document online. Keep the worker's own shell for offline launches.
    event.respondWith(fetch(request,{cache:"no-cache"}).then(response=>{
      if(!response.ok)throw Error("App shell unavailable");
      return response;
    }).catch(async ()=>{
      const cache=await caches.open(shellCache);
      return await cache.match(home)||Response.error();
    }));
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
