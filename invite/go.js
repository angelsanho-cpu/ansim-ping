/* v7.0.3 P1-4 초대장 → 앱으로 이동. ?room=…과 #k=…(열쇠)을 그대로 붙여 넘기고,
   replace라 뒤로 가기에 이 페이지가 남지 않습니다 */
(function () {
  var to = '../' + location.search + location.hash;
  try { location.replace(to); } catch (e) {}
  document.addEventListener('DOMContentLoaded', function () {
    var a = document.getElementById('go');
    if (a) a.setAttribute('href', to);
  });
})();
