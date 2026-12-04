/* ============================================================
   안심핑 v6.0 — 부트 스크립트 (index.html 인라인 스크립트 대신)
   CSP에서 'unsafe-inline'을 빼기 위해 이 파일로 옮겼습니다.
   ============================================================ */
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
