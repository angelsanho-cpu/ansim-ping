/* =========================================================
   안심핑 v4.9 서비스 워커
   - 앱 껍데기(HTML·CSS·JS·아이콘)를 캐시해 지하·비행기 모드에서도 열립니다
   - Supabase·ntfy 등 다른 사이트 요청은 건드리지 않습니다
   - 새 버전을 배포하면 CACHE 이름을 올려 예전 캐시를 지웁니다
   ========================================================= */
var CACHE = 'ansim-v49-1';
var ASSETS = [
  './',
  './index.html',
  './app.js?v=66',
  './style.css?v=66',
  './manifest.webmanifest',
  './privacy.html',
  './help.html',
  './print-kit.html',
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

/* 화면 이동은 앱 껍데기로 대체합니다. 단 help·privacy 처럼 따로 캐시한 페이지는
   그 페이지를 먼저 찾습니다(오프라인에서 FAQ를 열었는데 앱이 나오던 문제). */
function shellFor(req) {
  var url;
  try { url = new URL(req.url); } catch (e) { return caches.match('./index.html'); }
  var p = url.pathname || '/';
  var isAppShell = /\/$/.test(p) || /\/index\.html$/.test(p);
  return caches.match(req).then(function (hit) {
    if (hit) return hit;
    return isAppShell ? caches.match('./index.html') : caches.match('./');
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== location.origin) return;   /* Supabase·ntfy는 캐시하지 않음 */
  if (url.pathname.indexOf('/rest/') >= 0 || url.pathname.indexOf('/rpc/') >= 0) return;

  /* 화면 이동: 네트워크 우선 → 실패하면 그 주소의 캐시 → 앱 껍데기.
     방 주소(?room=…#k=)는 캐시에 쌓지 않습니다(열쇠가 캐시 키에 남지 않게). */
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).catch(function () { return shellFor(req); })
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
