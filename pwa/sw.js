/* 오프라인 캐시. 파일을 바꾸면 VERSION을 올린다 — 옛 캐시는 activate에서 지워진다.
 * 전략: 앱 셸·문항은 설치 때 모두 받아 두고, 그 버전의 캐시에서만 내준다(캐시 우선, 뒤에서 갱신하지 않음).
 * 예전에는 요청 때마다 뒤에서 받아 현재 캐시를 덮었는데, 그러면 새 워커가 켜지기 전에도 옛 화면 코드에
 * 새 배포의 문항 파일이 섞였다(GPT 리뷰 2026-12-24 #8). 새 파일은 새 VERSION의 설치 단계로만 들어온다. */
var VERSION = "ns-1.10.0";
var ASSETS = [
  "./", "index.html", "app.css", "core.js", "sync.js", "app.js", "manifest.webmanifest", "privacy.html",
  "icons/book-sun.svg", "icons/book-sun-192.png", "icons/book-sun-512.png",
  "data/n5.json", "data/n4.json", "data/n3.json", "data/n2.json", "data/n1.json"
];

self.addEventListener("install", function (e) {
  // cache: "reload" — HTTP 캐시(깃허브 페이지는 10분)에 남은 옛 파일을 새 버전 캐시에 담지 않게 서버에서 새로 받는다
  e.waitUntil(caches.open(VERSION).then(function (c) {
    return c.addAll(ASSETS.map(function (u) { return new Request(u, { cache: "reload" }); }));
  }));
});

// 화면의 '업데이트' 막대를 누르면 기다리지 않고 바로 새 버전으로 바꾼다
self.addEventListener("message", function (e) {
  if (e.data === "skipWaiting") self.skipWaiting();
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf("ns-") === 0 && k !== VERSION; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin ||
      req.url.startsWith(new URL("api/", self.registration.scope).href)) return;
  e.respondWith(caches.open(VERSION).then(function (cache) {
    return cache.match(req, { ignoreSearch: true }).then(function (hit) {
      return hit || fetch(req).catch(function () {
        return req.mode === "navigate" ? cache.match("index.html") : Response.error();
      });
    });
  }));
});
