// 연결이 끊겨도 화면이 열리도록 화면 파일만 보관합니다. 기록(/api/)은 여기서 다루지 않습니다.
const CACHE = "nowlog-1.4.1";
const SHELL = ["./", "app.js", "style.css", "manifest.webmanifest", "icon-180.png", "icon-192.png"].map(p => new URL(p, self.registration.scope).pathname);

self.addEventListener("install", ev => ev.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", ev => ev.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith("nowlog-") && k !== CACHE).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));

// 새 버전이 바로 보이도록 서버를 먼저 보고, 3초 안에 답이 없으면 보관한 화면을 엽니다
self.addEventListener("fetch", ev => {
  const url = new URL(ev.request.url);
  if (ev.request.method !== "GET" || url.origin !== location.origin || !SHELL.includes(url.pathname)) return;
  ev.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const r = await fetch(ev.request, { signal: AbortSignal.timeout(3000) });
      if (!r.ok) throw new Error(r.status);
      ev.waitUntil(cache.put(url.pathname, r.clone()));
      return r;
    } catch (e) {
      const saved = await cache.match(url.pathname);
      if (saved) return saved;
      throw e;
    }
  })());
});
