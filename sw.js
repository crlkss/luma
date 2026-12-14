const shellCache = "luma-web-shell-" + "6db188bebdf1ac06";
const shellFiles = ["./","apple-touch-icon.png","assets/Disney-DD9COha1.js","assets/Hbo-B4PGtlQ1.js","assets/Netflix-DEBsPXkf.js","assets/Paramount-B8azdlBi.js","assets/Prime-DQ3ga9MY.js","assets/__vite-browser-external-ke9ZaMpT.js","assets/apple-DXx4idkx.js","assets/es-N24QZuob.js","assets/index-CvjJ_Ug_.css","assets/index-DG5uGsnt.js","assets/module-RjUF93sV.js","assets/video.es-Cm6LH4Wc.js","catalog-snapshot.json","icon-192.png","icon-512.png","licenses/mediabunny-aac-encoder.txt","licenses/mediabunny-ac3.txt","licenses/mediabunny-dts.txt","licenses/mediabunny-truehd.txt","licenses/mediabunny.txt","manifest.webmanifest","prisma-mark.svg","profile-avatars/bottts-1.png","profile-avatars/bottts-2.png","profile-avatars/bottts-3.png","profile-avatars/bottts-4.png","profile-avatars/bottts-5.png","profile-avatars/bottts-6.png","profile-avatars/bottts-7.png","profile-avatars/bottts-8.png","profile-avatars/fun-emoji-1.png","profile-avatars/fun-emoji-2.png","profile-avatars/fun-emoji-3.png","profile-avatars/fun-emoji-4.png","profile-avatars/fun-emoji-5.png","profile-avatars/fun-emoji-6.png","profile-avatars/fun-emoji-7.png","profile-avatars/fun-emoji-8.png","profile-avatars/lorelei-1.png","profile-avatars/lorelei-2.png","profile-avatars/lorelei-3.png","profile-avatars/lorelei-4.png","profile-avatars/lorelei-5.png","profile-avatars/lorelei-6.png","profile-avatars/lorelei-7.png","profile-avatars/lorelei-8.png","profile-avatars/notionists-1.png","profile-avatars/notionists-2.png","profile-avatars/notionists-3.png","profile-avatars/notionists-4.png","profile-avatars/notionists-5.png","profile-avatars/notionists-6.png","profile-avatars/notionists-7.png","profile-avatars/notionists-8.png","profile-avatars/pixel-art-1.png","profile-avatars/pixel-art-2.png","profile-avatars/pixel-art-3.png","profile-avatars/pixel-art-4.png","profile-avatars/pixel-art-5.png","profile-avatars/pixel-art-6.png","profile-avatars/pixel-art-7.png","profile-avatars/pixel-art-8.png","profile-avatars/thumbs-1.png","profile-avatars/thumbs-2.png","profile-avatars/thumbs-3.png","profile-avatars/thumbs-4.png","profile-avatars/thumbs-5.png","profile-avatars/thumbs-6.png","profile-avatars/thumbs-7.png","profile-avatars/thumbs-8.png"].map(path => new URL(path, self.registration.scope).href);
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
