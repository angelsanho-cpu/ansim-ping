/* ============================================================
   안심핑 v6.2 — 부트 스크립트 (index.html 인라인 스크립트 대신)
   CSP에서 'unsafe-inline'을 빼기 위해 이 파일로 옮겼습니다.
   ============================================================ */
/* v6.2 다른 사이트가 안심핑을 투명 틀(iframe) 안에 넣어 누르게 하는 것(클릭재킹) 방지.
   GitHub Pages 는 frame-ancestors 헤더를 보낼 수 없어 스크립트로 막습니다. */
(function () {
  if (window.top === window.self) return;
  var same = false;
  try { same = window.top.location.origin === window.location.origin; } catch (e) { same = false; }   /* 다른 사이트면 읽기에서 막힘 */
  if (same) return;   /* 같은 사이트의 preview.html(3화면 미리보기)은 허용 */
  /* 크롬은 사용자 동작 없는 바깥 창 이동을 막으므로, 먼저 화면을 숨기고(누를 것이 없게) 이동을 시도합니다 */
  document.documentElement.style.display = 'none';
  try { window.top.location = window.self.location.href; } catch (e2) {}
})();
window.__errs = [];
addEventListener('error', function (e) { window.__errs.push(String(e.message || e)); });
addEventListener('unhandledrejection', function (e) {
  window.__errs.push('rejection: ' + String((e.reason && e.reason.message) || e.reason));
});
/* v4.0 오프라인 앱 껍데기 — sw.js */
if ('serviceWorker' in navigator) {
  addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js', { scope: './' }).catch(function (e) {
      window.__errs.push('sw: ' + String((e && e.message) || e));
    });
  });
}
