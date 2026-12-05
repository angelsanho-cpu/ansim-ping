/* =============================================================
   안심핑 · 작심삼공일 — 1:1 문의 관리자 화면  v1.0 (2026-12-05)
   - 서버: Supabase RPC (support_admin_list / support_admin_reply)
   - 비밀번호는 이 화면에서 SHA-256 으로 바꿔서만 보냅니다.
     평문·해시를 코드에 넣지 않고, 새로고침하면 다시 입력합니다.
   - 문의 표(support_ticket)는 앱과 함께 쓰는 표입니다.
   ============================================================= */
(function () {
  'use strict';

  var SUPA = {
    url: 'https://dvguhjohruxjlynysams.supabase.co',
    key: 'sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol'   /* 앱과 같은 공개(anon) 키 — 비밀 키가 아닙니다 */
  };

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var el = document.getElementById('app');

  var S = {
    hash: '',            /* 비밀번호 해시 — 메모리에만 둡니다 */
    authed: false,
    app: 'all',
    st: 'open',
    list: [],
    loading: false,
    err: '',
    msg: '',
    busy: {},
    openBody: {},
    viewer: '',
    pwOpen: false,
    pwRetry: '',
    sql: ''
  };

  var CAT_LABEL = { screen: '화면 오류', notify: '알림', sync: '기록·동기화', tree: '나무·편지', witness: '증인·공유', other: '기타' };
  var APP_LABEL = { ansim: '안심핑', jaksim: '작심삼공일' };
  var ST_LABEL = { open: '접수됨', answered: '답변 완료', closed: '종료' };

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function when(ms) {
    var n = Number(ms);
    if (!n || !isFinite(n)) return '';
    var d = new Date(n);
    if (isNaN(d.getTime())) return '';
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function imgOk(u) { return /^data:image\/(jpeg|png|webp);base64,/i.test(String(u || '')); }

  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.classList.remove('on'); }, 2200);
  }

  /* SHA-256 (브라우저 암호 기능 우선, 없으면 직접 계산) */
  function sha256Hex(str) {
    var s = String(str == null ? '' : str);
    if (window.crypto && crypto.subtle && crypto.subtle.digest && window.TextEncoder) {
      return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(function (buf) {
        return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      }).catch(function () { return sha256Fallback(s); });
    }
    return Promise.resolve(sha256Fallback(s));
  }
  function sha256Fallback(msg) {
    function rr(v, n) { return (v >>> n) | (v << (32 - n)); }
    var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var bytes = new TextEncoder().encode(msg);
    var l = bytes.length;
    var total = Math.ceil((l + 9) / 64) * 64;
    var buf = new Uint8Array(total);
    buf.set(bytes);
    buf[l] = 0x80;
    var dv = new DataView(buf.buffer);
    dv.setUint32(total - 4, (l * 8) >>> 0);
    dv.setUint32(total - 8, Math.floor(l / 536870912));
    var w = new Uint32Array(64);
    for (var i = 0; i < total; i += 64) {
      var j;
      for (j = 0; j < 16; j++) w[j] = dv.getUint32(i + j * 4);
      for (j = 16; j < 64; j++) {
        var s0 = rr(w[j - 15], 7) ^ rr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
        var s1 = rr(w[j - 2], 17) ^ rr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (j = 0; j < 64; j++) {
        var S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25), ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[j] + w[j]) >>> 0;
        var S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22), mj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + mj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    return H.map(function (x) { return ('0000000' + x.toString(16)).slice(-8); }).join('');
  }

  /* 서버 함수 호출 */
  function rpc(fn, body) {
    return fetch(SUPA.url.replace(/\/$/, '') + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      cache: 'no-store',
      headers: { apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (data) {
        return { ok: r.ok, status: r.status, data: data };
      });
    }).catch(function () {
      return { ok: false, status: 0, data: null };
    });
  }
  function serverMsg(res) {
    var d = res && res.data;
    if (d && typeof d === 'object') {
      if (d.code === '42501' || /admin auth/i.test(String(d.message || ''))) return 'auth';
      if (d.code === '22023') return 'input';
      return String(d.message || d.details || '');
    }
    return '';
  }

  /* ---------------- 로그인 ---------------- */
  function loginCard() {
    return '<div class="card login">' +
      '<h2>🔐 문의 관리자</h2>' +
      '<p>안심핑 · 작심삼공일 1:1 문의를 한곳에서 봅니다.<br>관리자 비밀번호를 넣어 주세요.</p>' +
      (S.err ? '<div class="err">' + esc(S.err) + '</div>' : '') +
      '<label class="fld"><span>관리자 비밀번호</span>' +
        '<input id="pw" type="password" autocomplete="current-password" enterkeyhint="go" placeholder="비밀번호"></label>' +
      '<button type="button" class="btn primary" style="width:100%" id="loginBtn"' + (S.loading ? ' disabled' : '') + '>' + (S.loading ? '확인 중…' : '열기') + '</button>' +
      '<p style="margin-top:14px;font-size:13px" class="muted">비밀번호는 브라우저에서 SHA-256으로 바꿔 서버와 비교만 합니다. 이 화면은 새로고침하면 다시 물어봅니다.</p>' +
      '<button type="button" class="btn ghost sm" style="width:100%;margin-top:6px" id="pwToggle">🔑 비밀번호 바꾸기 (SQL 만들기)</button>' +
      (S.pwOpen ? pwPanel() : '') +
    '</div>';
  }

  function pwPanel() {
    return '<div class="card pwgen" style="box-shadow:none">' +
      '<h3>비밀번호 바꾸기</h3>' +
      '<p>새 비밀번호를 넣으면 Supabase SQL Editor에 붙여 넣을 SQL을 만들어 줍니다. 실행하는 순간 이전 비밀번호는 못 쓰게 됩니다.</p>' +
      '<label class="fld"><span>새 비밀번호 (8자 이상)</span><input id="pw1" type="password" autocomplete="new-password"></label>' +
      '<label class="fld"><span>한 번 더</span><input id="pw2" type="password" autocomplete="new-password"></label>' +
      '<button type="button" class="btn primary sm" id="pwMake">SQL 만들기</button>' +
      (S.sql ? '<pre class="sql">' + esc(S.sql) + '</pre>' +
        '<button type="button" class="btn ghost sm" id="pwCopy">SQL 복사</button>' : '') +
      '<p style="margin-top:10px;font-size:13px" class="muted">SQL은 Supabase → SQL Editor 에 붙여 넣고 [Run]을 누르세요. 해시만 저장되며 평문은 남지 않습니다.</p>' +
    '</div>';
  }

  async function doLogin() {
    var inp = document.getElementById('pw');
    var pw = inp ? inp.value : '';
    if (!pw) { S.err = '비밀번호를 넣어 주세요'; render(); return; }
    S.loading = true; S.err = ''; render();
    try {
      var hash = await sha256Hex(pw);
      var res = await rpc('support_admin_list', { p_admin_hash: hash, p_app: 'all', p_status: 'all' });
      if (res.ok && Array.isArray(res.data)) {
        S.hash = hash;
        S.authed = true;
        S.list = res.data;
        S.loading = false;
        S.pwRetry = '';
        render();
        return;
      }
      var m = serverMsg(res);
      S.err = (m === 'auth') ? '비밀번호가 맞지 않아요.'
        : res.status === 404 ? '아직 서버 준비가 안 됐어요 (관리자 SQL을 실행해 주세요).'
        : res.status === 0 ? '서버에 연결하지 못했어요 — 인터넷을 확인해 주세요.'
        : '열지 못했어요 (' + res.status + ') ' + m;
    } catch (e) {
      S.err = '열지 못했어요 — 다시 시도해 주세요.';
    }
    S.loading = false;
    S.hash = '';
    S.pwRetry = pw;
    render();
  }

  /* ---------------- 목록 ---------------- */
  async function loadList() {
    if (!S.authed || S.loading) return;
    S.loading = true;
    S.err = '';
    render();
    try {
      var res = await rpc('support_admin_list', { p_admin_hash: S.hash, p_app: S.app, p_status: S.st });
      if (res.ok && Array.isArray(res.data)) {
        S.list = res.data;
      } else if (serverMsg(res) === 'auth') {
        S.authed = false; S.hash = ''; S.list = [];
        S.err = '다시 로그인해 주세요 (비밀번호 확인 시간이 지났거나 바뀌었어요).';
      } else {
        S.err = res.status === 0 ? '서버에 연결하지 못했어요.' : '목록을 불러오지 못했어요 (' + res.status + ').';
      }
    } catch (e) {
      S.err = '목록을 불러오지 못했어요.';
    }
    S.loading = false;
    render();
  }

  async function sendReply(no, status) {
    if (!S.authed || S.busy[no]) return;
    var ta = document.querySelector('[data-reply="' + no + '"]');
    var text = ta ? ta.value : '';
    if (status === 'answered' && !text.trim()) {
      toast('답변 내용을 적어 주세요 (종료만 할 때는 [종료]를 누르세요)');
      if (ta) ta.focus();
      return;
    }
    S.busy[no] = true;
    render();
    try {
      var res = await rpc('support_admin_reply', { p_admin_hash: S.hash, p_no: no, p_reply: text, p_status: status });
      if (res.ok && res.data === true) {
        toast(status === 'closed' ? '종료했어요' : (status === 'open' ? '다시 접수됨으로 바꿨어요' : '답변을 저장했어요'));
        S.busy[no] = false;
        await loadList();
        return;
      }
      if (res.ok && res.data === false) toast('그 문의를 찾지 못했어요 (이미 삭제됐을 수 있어요)');
      else if (serverMsg(res) === 'auth') { S.authed = false; S.hash = ''; toast('다시 로그인해 주세요'); }
      else toast('저장하지 못했어요 (' + (res.status || '연결') + ')');
    } catch (e) {
      toast('저장하지 못했어요');
    }
    S.busy[no] = false;
    render();
  }

  function filterBar() {
    var apps = [['all', '전체'], ['ansim', '안심핑'], ['jaksim', '작심삼공일']];
    var sts = [['open', '미답변'], ['answered', '답변완료'], ['all', '전체']];
    return '<div class="bar">' +
      '<span class="seg-lab">앱</span><div class="seg" role="group" aria-label="앱">' + apps.map(function (a) {
        return '<button type="button" data-app="' + a[0] + '" aria-pressed="' + (S.app === a[0] ? 'true' : 'false') + '">' + a[1] + '</button>';
      }).join('') + '</div>' +
      '<span class="seg-lab">상태</span><div class="seg" role="group" aria-label="상태">' + sts.map(function (a) {
        return '<button type="button" data-st="' + a[0] + '" aria-pressed="' + (S.st === a[0] ? 'true' : 'false') + '">' + a[1] + '</button>';
      }).join('') + '</div>' +
      '<span class="count">' + (S.loading ? '불러오는 중…' : (S.list.length ? S.list.length + '건' + (S.list.length >= 100 ? ' · 최신 100건까지' : '') : '0건')) + '</span>' +
      '<button type="button" class="btn ghost sm" id="reload">🔄 새로고침</button>' +
    '</div>';
  }

  function ticketCard(t) {
    var no = String(t.no || '');
    var stt = String(t.status || 'open');
    var photos = Array.isArray(t.photos) ? t.photos.filter(imgOk) : [];
    var meta = (t.meta && typeof t.meta === 'object') ? t.meta : {};
    var openBody = !!S.openBody[no];
    var busy = !!S.busy[no];
    return '<article class="card ticket' + (stt === 'answered' ? ' answered' : '') + '">' +
      '<div class="t-head">' +
        '<span class="badge ' + (t.app === 'jaksim' ? 'jaksim' : 'ansim') + '">' + esc(APP_LABEL[t.app] || t.app || '') + '</span>' +
        '<span class="badge ' + esc(stt) + '">' + esc(ST_LABEL[stt] || stt) + '</span>' +
        '<span class="muted" style="font-size:13px;font-weight:800">' + esc(no) + '</span>' +
        '<span class="t-when">' + esc(when(t.at)) + '</span>' +
      '</div>' +
      '<div class="t-title">' + esc(t.title || '(제목 없음)') + '</div>' +
      '<div class="t-body' + (openBody ? '' : ' clamp') + '">' + esc(t.body || '') + '</div>' +
      (String(t.body || '').length > 220
        ? '<button type="button" class="more" data-more="' + esc(no) + '">' + (openBody ? '접기' : '더 보기') + '</button>' : '') +
      (t.photosHidden ? '<div class="muted" style="font-size:13px">📷 사진이 많아 이 목록에서는 사진을 숨겼어요 (글·기기 정보는 그대로)</div>' : '') +
      (photos.length ? '<div class="thumbs">' + photos.map(function (u, i) {
        return '<button type="button" data-photo="' + esc(no) + ':' + i + '" aria-label="첨부 사진 ' + (i + 1) + ' 크게 보기">' +
          '<img src="' + esc(u) + '" alt="첨부 사진 ' + (i + 1) + '"></button>';
      }).join('') + '</div>' : '') +
      '<details class="meta"><summary>기기·버전 정보' + (t.room ? ' · 방 ' + esc(t.room) : '') + '</summary>' +
        '<div class="meta-grid">' +
          '<b>분류</b><span>' + esc(CAT_LABEL[t.cat] || t.cat || '—') + '</span>' +
          '<b>앱 버전</b><span>' + esc(meta.ver || '—') + '</span>' +
          '<b>역할·테마</b><span>' + esc((meta.role || '—') + ' · ' + (meta.theme || '—')) + '</span>' +
          '<b>화면</b><span>' + esc(meta.px || '—') + ' · 글씨단계 ' + esc(meta.fs || '0') + '</span>' +
          '<b>언어</b><span>' + esc(meta.lang || '—') + '</span>' +
          '<b>보관</b><span>' + esc(when(t.expAt) ? when(t.expAt) + '까지' : '30일') + '</span>' +
          '<b>브라우저</b><span class="ua">' + esc(meta.ua || '—') + '</span>' +
        '</div></details>' +
      '<div class="replybox">' +
        (t.answer ? '<div class="reply-view"><b>보낸 답변' + (t.ansAt ? ' · ' + esc(when(t.ansAt)) : '') + '</b>' + esc(t.answer) + '</div>' : '') +
        '<label class="fld" style="margin-bottom:8px"><span style="font-size:13px">답변 (앱의 [내 문의]에 그대로 보입니다)</span>' +
          '<textarea data-reply="' + esc(no) + '" maxlength="2000" placeholder="예: 사진 감사합니다. 다음 업데이트에서 고칠게요.">' + esc(t.answer || '') + '</textarea></label>' +
        '<div class="row">' +
          '<button type="button" class="btn primary sm" data-save="' + esc(no) + '"' + (busy ? ' disabled' : '') + '>' + (busy ? '저장 중…' : '답변 저장') + '</button>' +
          (stt !== 'closed'
            ? '<button type="button" class="btn ghost sm" data-close="' + esc(no) + '"' + (busy ? ' disabled' : '') + '>종료</button>'
            : '<button type="button" class="btn ghost sm" data-open="' + esc(no) + '"' + (busy ? ' disabled' : '') + '>다시 열기</button>') +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function authedView() {
    var counts = { open: 0, answered: 0, closed: 0 };
    S.list.forEach(function (t) { if (counts[t.status] != null) counts[t.status]++; });
    return '<div class="top">' +
        '<h1>🛠️ 문의 관리자<small>안심핑 · 작심삼공일 1:1 오류 문의</small></h1>' +
        '<span class="sp"></span>' +
        '<button type="button" class="btn ghost sm" id="logout">닫기(로그아웃)</button>' +
      '</div>' +
      (S.msg ? '<div class="ok">' + esc(S.msg) + '</div>' : '') +
      (S.err ? '<div class="err">' + esc(S.err) + '</div>' : '') +
      filterBar() +
      (S.loading && !S.list.length ? '<div class="empty">불러오는 중…</div>' : '') +
      (!S.loading && !S.list.length && !S.err
        ? '<div class="card empty"><b>문의가 없어요</b>' + (S.st === 'open' ? '미답변 문의가 모두 끝났습니다.' : '이 조건에 맞는 문의가 없습니다.') + '</div>'
        : '<div class="list">' + S.list.map(ticketCard).join('') + '</div>') +
      '<div class="foot">' +
        '문의·사진은 접수 30일 뒤 자동 삭제됩니다 (매일 04:40 UTC).<br>' +
        '이 화면은 검색에 나오지 않습니다(noindex). 비밀번호는 저장하지 않아 새로고침하면 다시 물어봅니다.' +
      '</div>';
  }

  function viewerOverlay() {
    if (!S.viewer) return '';
    return '<div class="viewer" id="viewer"><button type="button" id="viewerClose" aria-label="닫기">✕</button>' +
      '<img src="' + esc(S.viewer) + '" alt="첨부 사진 크게 보기"></div>';
  }

  function render() {
    el.innerHTML = (S.authed ? authedView() : loginCard()) + viewerOverlay();
    if (!S.authed) {
      var inp = document.getElementById('pw');
      if (inp) {
        if (S.pwRetry) { inp.value = S.pwRetry; try { inp.focus(); } catch (e) {} }
      }
    }
    wire();
  }

  function wire() {
    var login = document.getElementById('loginBtn');
    if (login) {
      login.addEventListener('click', doLogin);
      var inp = document.getElementById('pw');
      if (inp) inp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); doLogin(); }
      });
    }
    var pt = document.getElementById('pwToggle');
    if (pt) pt.addEventListener('click', function () {
      S.pwOpen = !S.pwOpen; S.sql = ''; render();
    });
    var pm = document.getElementById('pwMake');
    if (pm) pm.addEventListener('click', async function () {
      var a = document.getElementById('pw1');
      var b = document.getElementById('pw2');
      var v1 = a ? a.value : '';
      var v2 = b ? b.value : '';
      if (v1.length < 8) { toast('8자 이상으로 정해 주세요'); return; }
      if (v1 !== v2) { toast('두 번 넣은 비밀번호가 달라요'); return; }
      var h = await sha256Hex(v1);
      S.sql = "insert into public.support_admin_cfg (k, v)\nvalues ('admin_hash', '" + h + "')\non conflict (k) do update set v = excluded.v;";
      render();
    });
    var pc = document.getElementById('pwCopy');
    if (pc) pc.addEventListener('click', function () {
      var txt = S.sql;
      var done = function (ok) { toast(ok ? 'SQL을 복사했어요' : '복사하지 못했어요 — 길게 눌러 복사해 주세요'); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () { done(true); }).catch(function () { done(false); });
      } else {
        var ta = document.createElement('textarea');
        ta.value = txt;
        document.body.appendChild(ta);
        ta.select();
        try { done(document.execCommand('copy')); } catch (e) { done(false); }
        document.body.removeChild(ta);
      }
    });
    var lo = document.getElementById('logout');
    if (lo) lo.addEventListener('click', function () {
      S.authed = false; S.hash = ''; S.list = []; S.err = ''; S.msg = ''; render();
    });
    var rl = document.getElementById('reload');
    if (rl) rl.addEventListener('click', loadList);

    Array.prototype.forEach.call(document.querySelectorAll('[data-app]'), function (b) {
      b.addEventListener('click', function () {
        if (S.app === b.getAttribute('data-app')) return;
        S.app = b.getAttribute('data-app'); loadList();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-st]'), function (b) {
      b.addEventListener('click', function () {
        if (S.st === b.getAttribute('data-st')) return;
        S.st = b.getAttribute('data-st'); loadList();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-more]'), function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-more');
        S.openBody[k] = !S.openBody[k];
        render();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-save]'), function (b) {
      b.addEventListener('click', function () { sendReply(b.getAttribute('data-save'), 'answered'); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-close]'), function (b) {
      b.addEventListener('click', function () { sendReply(b.getAttribute('data-close'), 'closed'); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-open]'), function (b) {
      b.addEventListener('click', function () { sendReply(b.getAttribute('data-open'), 'open'); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-photo]'), function (b) {
      b.addEventListener('click', function () {
        var parts = b.getAttribute('data-photo').split(':');
        var no = parts[0];
        var idx = Number(parts[1]) || 0;
        var t = null;
        for (var i = 0; i < S.list.length; i++) if (S.list[i].no === no) t = S.list[i];
        var arr = (t && Array.isArray(t.photos)) ? t.photos.filter(imgOk) : [];
        S.viewer = arr[idx] || '';
        render();
      });
    });
    var vc = document.getElementById('viewerClose');
    if (vc) vc.addEventListener('click', function () { S.viewer = ''; render(); });
    var vw = document.getElementById('viewer');
    if (vw) vw.addEventListener('click', function (e) {
      if (e.target === vw) { S.viewer = ''; render(); }
    });
  }

  render();
})();
