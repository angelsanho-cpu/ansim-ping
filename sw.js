/* =========================================================
   안심핑 v4.0 서비스 워커
   - 앱 껍데기(HTML·CSS·JS·아이콘)를 캐시해 지하·비행기 모드에서도 열립니다
   - Supabase·ntfy 등 다른 사이트 요청은 건드리지 않습니다
   - 새 버전을 배포하면 CACHE 이름을 올려 예전 캐시를 지웁니다
   ========================================================= */
var CACHE = 'ansim-v40-3';
var ASSETS = [
  './',
  './index.html',
  './app.js?v=50',
  './style.css?v=50',
  './manifest.webmanifest',
  './privacy.html',
  './icon-192.png',
  './icon-512.png',
  './icon-512-maskable.png'
];

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return c.addAll(ASSETS).catch(function () {
        /* 일부 파일이 없어도 설치는 계속합니다 */
        return Promise.all(ASSETS.map(function (u) {
          return c.add(u).catch(function () {});
        }));
      });
    })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (e) {
  if (e.data === 'ansim:skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== location.origin) return;   /* Supabase·ntfy는 캐시하지 않음 */
  if (url.pathname.indexOf('/rest/') >= 0 || url.pathname.indexOf('/rpc/') >= 0) return;

  /* 화면 이동: 네트워크 우선(새 배포를 바로 받음) → 실패하면 캐시 */
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var cl = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, cl); });
        }
        return res;
      }).catch(function () {
        return caches.match('./index.html').then(function (hit) {
          return hit || caches.match('./');
        });
      })
    );
    return;
  }

  /* 정적 자원: 캐시 우선 + 뒤에서 갱신 */
  e.respondWith(
    caches.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok) {
          var cl = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, cl); });
        }
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    })
  );
});
