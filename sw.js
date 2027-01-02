const shellCache = "luma-web-shell-" + "b2e2f9d95f5a7e29";
const shellFiles = ["./","prisma-mark.svg","assets/index-DSDr9bha.css","assets/index-DVS1pUfR.js"].map(path => new URL(path, self.registration.scope).href);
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

// The installed web app can leave a silent, local notification before the
// external player opens. Its tap focuses the same app's service worker client.
self.addEventListener("message", event => {
  if (event.data?.type !== "luma:playback-return-notification") return;
  event.waitUntil(self.registration.showNotification("Volver a Luma", {
    body: "Toca aquí para regresar a la aplicación.",
    tag: "luma-playback-return", icon: new URL("icon-192.png",home).href,
    silent: true, data: {type:"luma:playback-return"}
  }).catch(()=>{}));
});
self.addEventListener("notificationclick", event => {
  if(event.notification?.data?.type!=="luma:playback-return")return;
  event.notification.close();
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const client=windows.find(item=>item.url.startsWith(home));
    if(client){await client.focus();client.postMessage({type:"luma:playback-return"});}
    else await self.clients.openWindow(home);
  })());
});
