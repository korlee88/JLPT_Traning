/* 오프라인 캐시. 파일을 바꾸면 VERSION을 올린다 — 옛 캐시는 activate에서 지워진다.
 * 전략: 앱 셸·문항은 설치 때 모두 받아 두고(오프라인 우선), 요청 시에는 캐시를 먼저 주고 뒤에서 갱신한다. */
var VERSION = "ns-1.2.0";
var ASSETS = [
  "./", "index.html", "app.css", "core.js", "app.js", "manifest.webmanifest", "privacy.html",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png",
  "data/n5.json", "data/n4.json", "data/n3.json", "data/n2.json", "data/n1.json"
];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(ASSETS); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf("ns-") === 0 && k !== VERSION; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(function (cache) {
    return cache.match(req, { ignoreSearch: true }).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok && res.type === "basic") cache.put(req, res.clone());
        return res;
      }).catch(function () {
        return hit || (req.mode === "navigate" ? cache.match("index.html") : Response.error());
      });
      return hit || net;
    });
  }));
});
