/* =============================================================
   안심핑 · 작심삼공일 — 1:1 문의 관리자 화면  v2.0 (2026-12-05)
   - 서버: support_admin_login → 2시간 입장권 → support_admin_list2 / reply2
     (supabase/support_admin_v2.sql 이 필요합니다)
   - 비밀번호·입장권은 메모리에만 둡니다. 새로고침하면 다시 로그인합니다.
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
    tok: '',             /* 입장권 — 메모리에만 둡니다 */
    draft: {},           /* 적던 답변 — 다시 그려도 지워지지 않게 */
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
    metOpen: false,      /* v6.7 공유 유입(익명 집계) */
    met: null,
    metErr: '',
    /* v7.0.6 한 줄 후기 승인 */
    view: 'tickets',     /* tickets | reviews */
    rv: [],
    rvLoading: false,
    rvErr: '',
    rvApp: 'all',
    rvSt: 'pending',     /* pending | approved | all */
    rvBusy: {}
  };

  var CAT_LABEL = { screen: '화면 오류', notify: '알림', sync: '기록·동기화', tree: '나무·편지', witness: '증인·공유', other: '기타' };
  var APP_LABEL = { ansim: '안심핑', jaksim: '작심삼공일' };
  var ST_LABEL = { open: '접수됨', answered: '답변 완료', closed: '종료' };
  /* v7.0.6 한 줄 후기 — 앱 이름은 후기 표의 app_id 값 그대로 */
  var RV_APP_LABEL = { 'all': '전체', 'ansim-ping': '안심핑', 'jaksim301': '작심삼공일', 'travel-console': '여행 콘솔' };
  function rvStars(n) {
    var k = Math.max(0, Math.min(5, Number(n) || 0));
    return '★★★★★'.slice(0, k) + '☆☆☆☆☆'.slice(0, 5 - k);
  }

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

  /* 서버 함수 호출 */
  function rpc(fn, body) {
    /* 15초 안에 답이 없으면 끊습니다 — '확인 중…'에서 멈추지 않게 */
    var ctl = window.AbortController ? new AbortController() : null;
    var tm = ctl ? setTimeout(function () { ctl.abort(); }, 15000) : 0;
    return fetch(SUPA.url.replace(/\/$/, '') + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      cache: 'no-store',
      signal: ctl ? ctl.signal : undefined,
      headers: { apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      clearTimeout(tm);
      return r.json().catch(function () { return null; }).then(function (data) {
        return { ok: r.ok, status: r.status, data: data };
      });
    }).catch(function () {
      clearTimeout(tm);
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
        '<input id="pw" type="password" autocomplete="current-password" enterkeyhint="go" placeholder="비밀번호" autofocus></label>' +
      '<button type="button" class="btn primary" style="width:100%" id="loginBtn"' + (S.loading ? ' disabled' : '') + '>' + (S.loading ? '확인 중…' : '열기') + '</button>' +
      '<p style="margin-top:14px;font-size:14px" class="muted">로그인은 2시간 동안 유지되고, 새로고침하면 다시 물어봅니다.</p>' +
    '</div>';
  }

  function pwPanel() {
    return '<div class="card pwgen">' +
      '<h3>비밀번호 바꾸기</h3>' +
      '<p>바꾸면 다른 기기의 로그인은 모두 끊기고, 이 화면도 새 비밀번호로 다시 로그인합니다.</p>' +
      '<label class="fld"><span>지금 비밀번호</span><input id="pw0" type="password" autocomplete="current-password"></label>' +
      '<label class="fld"><span>새 비밀번호 (10자 이상)</span><input id="pw1" type="password" autocomplete="new-password"></label>' +
      '<label class="fld"><span>한 번 더</span><input id="pw2" type="password" autocomplete="new-password"></label>' +
      '<button type="button" class="btn primary sm" id="pwChange">바꾸기</button>' +
    '</div>';
  }

  async function doLogin() {
    var inp = document.getElementById('pw');
    var pw = inp ? inp.value : '';
    if (!pw) { S.err = '비밀번호를 넣어 주세요'; render(); return; }
    S.loading = true; S.err = ''; render();
    var res = await rpc('support_admin_login', { p_pw: pw });
    pw = '';
    S.loading = false;
    var d = res.data;
    if (res.ok && d && d.token) {
      S.tok = d.token;
      S.authed = true;
      S.err = '';
      render();
      loadList();
      return;
    }
    S.err = (res.ok && d && d.err === 'locked') ? '여러 번 틀려서 잠시 잠겼어요. 15분 뒤 다시 해 주세요.'
      : (res.ok && d && d.err === 'auth') ? '비밀번호가 맞지 않아요.'
      : res.status === 0 ? '서버에 연결하지 못했어요 — 인터넷을 확인해 주세요.'
      : '지금은 열 수 없어요 (' + res.status + ').';
    render();
  }

  /* ---------------- 목록 ---------------- */
  async function loadList() {
    if (!S.authed || S.loading) return;
    S.loading = true;
    S.err = '';
    render();
    try {
      var res = await rpc('support_admin_list2', { p_token: S.tok, p_app: S.app, p_status: S.st });
      if (res.ok && Array.isArray(res.data)) {
        S.list = res.data;
      } else if (serverMsg(res) === 'auth') {
        S.authed = false; S.tok = ''; S.list = [];
        S.err = '다시 로그인해 주세요 (2시간이 지났거나 비밀번호가 바뀌었어요).';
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
    var withText = status === 'answered';   /* [종료]·[다시 열기]는 상태만 — 적던 글을 답변으로 내보내지 않습니다 */
    if (withText && !text.trim()) {
      toast('답변 내용을 적어 주세요 (종료만 할 때는 [종료]를 누르세요)');
      if (ta) ta.focus();
      return;
    }
    S.busy[no] = true;
    render();
    try {
      var res = await rpc('support_admin_reply2', { p_token: S.tok, p_no: no, p_reply: withText ? text : null, p_status: status });
      if (res.ok && res.data === true) {
        if (withText) delete S.draft[no];
        toast(status === 'closed' ? '종료했어요' : (status === 'open' ? '다시 접수됨으로 바꿨어요' : '답변을 저장했어요'));
        S.busy[no] = false;
        await loadList();
        return;
      }
      if (res.ok && res.data === false) toast('그 문의를 찾지 못했어요 (이미 삭제됐을 수 있어요)');
      else if (serverMsg(res) === 'auth') { S.authed = false; S.tok = ''; toast('다시 로그인해 주세요 — 적던 답변은 이 화면에 남아 있어요'); }
      else toast('저장하지 못했어요 (' + (res.status || '연결') + ')');
    } catch (e) {
      toast('저장하지 못했어요');
    }
    S.busy[no] = false;
    render();
  }

  /* ---------------- v7.0.6 한 줄 후기 승인 (3개 앱 공용 표) ---------------- */
  async function loadReviews() {
    if (!S.authed || S.rvLoading) return;
    S.rvLoading = true;
    S.rvErr = '';
    render();
    try {
      var res = await rpc('review_admin_list', { p_token: S.tok, p_app: S.rvApp });
      if (res.ok && Array.isArray(res.data)) S.rv = res.data;
      else if (serverMsg(res) === 'auth') { S.authed = false; S.tok = ''; S.rv = []; S.err = '다시 로그인해 주세요 (2시간이 지났거나 비밀번호가 바뀌었어요).'; }
      else if (res.status === 404) S.rvErr = '서버에 후기 SQL(supabase/app_reviews_v1.sql)을 먼저 실행해 주세요.';
      else S.rvErr = res.status === 0 ? '서버에 연결하지 못했어요.' : '후기를 불러오지 못했어요 (' + res.status + ').';
    } catch (e) { S.rvErr = '후기를 불러오지 못했어요.'; }
    S.rvLoading = false;
    render();
  }

  /* 승인/숨김 · 이벤트 표시 — 바꾸지 않는 칸은 null 로 보냅니다 */
  async function reviewSet(id, approved, isEvent) {
    if (!S.authed || S.rvBusy[id]) return;
    S.rvBusy[id] = true;
    render();
    try {
      var res = await rpc('review_admin_update', { p_token: S.tok, p_id: id, p_approved: approved, p_is_event: isEvent });
      if (res.ok && res.data === true) {
        S.rvBusy[id] = false;
        toast(approved === true ? '첫 화면에 올렸어요' : approved === false ? '첫 화면에서 숨겼어요' : (isEvent === true ? '이벤트 참여 후기로 표시했어요' : '이벤트 표시를 껐어요'));
        await loadReviews();
        return;
      }
      if (res.ok && res.data === false) toast('그 후기를 찾지 못했어요 (이미 지워졌을 수 있어요)');
      else if (serverMsg(res) === 'auth') { S.authed = false; S.tok = ''; toast('다시 로그인해 주세요'); }
      else toast('저장하지 못했어요 (' + (res.status || '연결') + ')');
    } catch (e) { toast('저장하지 못했어요'); }
    S.rvBusy[id] = false;
    render();
  }

  function rvFiltered() {
    return S.rv.filter(function (r) {
      if (S.rvSt === 'pending') return !r.approved;
      if (S.rvSt === 'approved') return !!r.approved;
      return true;
    });
  }

  function rvFilterBar() {
    var apps = ['all', 'ansim-ping', 'jaksim301', 'travel-console'];
    var sts = [['pending', '미승인'], ['approved', '승인됨'], ['all', '전체']];
    var pending = S.rv.filter(function (r) { return !r.approved; }).length;
    var shown = rvFiltered().length;
    return '<div class="bar">' +
      '<span class="bar-g"><span class="seg-lab">앱</span><div class="seg" role="group" aria-label="앱">' + apps.map(function (a) {
        return '<button type="button" data-rvapp="' + a + '" aria-pressed="' + (S.rvApp === a ? 'true' : 'false') + '">' + esc(RV_APP_LABEL[a] || a) + '</button>';
      }).join('') + '</div></span>' +
      '<span class="bar-g"><span class="seg-lab">상태</span><div class="seg" role="group" aria-label="상태">' + sts.map(function (a) {
        return '<button type="button" data-rvst="' + a[0] + '" aria-pressed="' + (S.rvSt === a[0] ? 'true' : 'false') + '">' + a[1] + '</button>';
      }).join('') + '</div></span>' +
      '<span class="count">' + (S.rvLoading ? '불러오는 중…' : shown + '건' + (pending ? ' · 미승인 ' + pending + '건' : '') + (S.rv.length >= 300 ? ' · 최신 300건까지' : '')) + '</span>' +
      '<button type="button" class="btn ghost sm" id="rvReload">🔄 새로고침</button>' +
    '</div>';
  }

  function reviewCard(r) {
    var id = String(r.id || '');
    var busy = !!S.rvBusy[id];
    var stars = Math.max(1, Math.min(5, Number(r.stars) || 0));
    return '<article class="card ticket rv-item' + (r.approved ? ' answered' : '') + '">' +
      '<div class="t-head">' +
        '<span class="badge ' + (r.app === 'jaksim301' ? 'jaksim' : 'ansim') + '">' + esc(RV_APP_LABEL[r.app] || r.app || '') + '</span>' +
        '<span class="badge ' + (r.approved ? 'answered' : 'open') + '">' + (r.approved ? '승인됨' : '미승인') + '</span>' +
        (r.isEvent ? '<span class="badge jaksim">🎁 이벤트 표시</span>' : '') +
        (r.consent ? '' : '<span class="badge closed">공개 동의 안 함</span>') +
        '<span class="t-when">' + esc(when(r.at)) + '</span>' +
      '</div>' +
      '<div class="rv-stars-line"><span class="rv-st">' + rvStars(stars) + '</span><span class="muted">' + stars + '점 · ' + esc(r.month || '') + '</span></div>' +
      '<div class="t-body">' + esc(r.content || '') + '</div>' +
      '<div class="muted" style="font-size:13.5px;font-weight:800">' + esc(r.role || '—') + '</div>' +
      (r.note
        ? '<div class="rv-note"><b>아쉬웠던 점 (비공개)</b>' + esc(r.note) + '</div>'
        : '<div class="muted" style="font-size:13.5px">아쉬웠던 점: 적지 않음</div>') +
      '<div class="row" style="margin-top:4px">' +
        (r.approved
          ? '<button type="button" class="btn ghost sm" data-rv-hide="' + esc(id) + '"' + (busy ? ' disabled' : '') + '>첫 화면에서 숨기기</button>'
          : '<button type="button" class="btn primary sm" data-rv-show="' + esc(id) + '"' + (busy ? ' disabled' : '') + '>첫 화면에 올리기</button>') +
        '<button type="button" class="btn ghost sm" data-rv-event="' + esc(id) + '" data-on="' + (r.isEvent ? '1' : '0') + '"' + (busy ? ' disabled' : '') + '>' +
          (r.isEvent ? '🎁 이벤트 표시 끄기' : '🎁 이벤트 참여 표시') + '</button>' +
      '</div>' +
    '</article>';
  }

  function reviewsView() {
    var list = rvFiltered();
    return (S.rvErr ? '<div class="err">' + esc(S.rvErr) + '</div>' : '') +
      rvFilterBar() +
      (S.rvLoading && !S.rv.length ? '<div class="empty">불러오는 중…</div>' : '') +
      (!S.rvLoading && !list.length && !S.rvErr
        ? '<div class="card empty"><b>' + (S.rvSt === 'pending' ? '새 후기가 없어요' : '이 조건에 맞는 후기가 없어요') + '</b>' +
            '앱 첫 화면에는 남겨 주신 분이 공개에 동의하고 여기서 올린 글만 보입니다.</div>'
        : '<div class="list">' + list.map(reviewCard).join('') + '</div>') +
      '<div class="foot">' +
        '후기 원본은 <b>public.app_reviews</b> 표에 있고, 앱은 승인+공개 동의 글만 <b>public.public_app_reviews</b> 뷰로 읽습니다.<br>' +
        '아쉬웠던 점은 비공개 칸이라 앱 화면·공개 뷰에 나오지 않고 여기서만 보입니다.' +
      '</div>';
  }

  function filterBar() {
    var apps = [['all', '전체'], ['ansim', '안심핑'], ['jaksim', '작심삼공일']];
    var sts = [['open', '미답변'], ['answered', '답변완료'], ['closed', '종료'], ['all', '전체']];
    /* v6.5.1 360px 폰에서 '상태' 이름만 윗줄 끝에 떨어지던 것 — 이름과 단추를 한 덩어리로 묶어 함께 줄바꿈 */
    return '<div class="bar">' +
      '<span class="bar-g"><span class="seg-lab">앱</span><div class="seg" role="group" aria-label="앱">' + apps.map(function (a) {
        return '<button type="button" data-app="' + a[0] + '" aria-pressed="' + (S.app === a[0] ? 'true' : 'false') + '">' + a[1] + '</button>';
      }).join('') + '</div></span>' +
      '<span class="bar-g"><span class="seg-lab">상태</span><div class="seg" role="group" aria-label="상태">' + sts.map(function (a) {
        return '<button type="button" data-st="' + a[0] + '" aria-pressed="' + (S.st === a[0] ? 'true' : 'false') + '">' + a[1] + '</button>';
      }).join('') + '</div></span>' +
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
          '<textarea data-reply="' + esc(no) + '" maxlength="2000" placeholder="예: 사진 감사합니다. 다음 업데이트에서 고칠게요.">' + esc(S.draft[no] != null ? S.draft[no] : (t.answer || '')) + '</textarea></label>' +
          '<div class="muted cnt" data-cnt="' + esc(no) + '" style="font-size:13px;text-align:right">' + String(S.draft[no] != null ? S.draft[no] : (t.answer || '')).length + ' / 2000</div>' +
        '<div class="row">' +
          '<button type="button" class="btn primary sm" data-save="' + esc(no) + '"' + (busy ? ' disabled' : '') + '>' + (busy ? '저장 중…' : (t.answer ? '답변 고쳐 저장' : '답변 보내기')) + '</button>' +
          (stt !== 'closed'
            ? '<button type="button" class="btn ghost sm" data-close="' + esc(no) + '"' + (busy ? ' disabled' : '') + '>종료</button>'
            : '<button type="button" class="btn ghost sm" data-open="' + esc(no) + '"' + (busy ? ' disabled' : '') + '>다시 열기</button>') +
        '</div>' +
      '</div>' +
    '</article>';
  }

  /* ---------------- v6.7 공유 유입 (익명 집계 · 관리자만) ---------------- */
  var MET_ROWS = [
    ['share_v_open', '보기 전용 화면 꼬리말 → 첫 화면'],
    ['share_v_room', '　└ 그 뒤 7일 안에 새 방'],
    ['share_c_open', '요양보호사 \'다른 댁에도\' → 첫 화면'],
    ['share_c_room', '　└ 그 뒤 7일 안에 새 방'],
    ['blog_open', '블로그 ?ref=blog… → 첫 화면'],   /* v7.2 */
    ['blog_room', '　└ 그 뒤 7일 안에 새 방'],
    ['qr_open', '약국·포스터·A5 QR(?ref=qr…·pharmacy…) → 첫 화면'],
    ['qr_room', '　└ 그 뒤 7일 안에 새 방'],
    ['landing_view', '참고: 첫 화면 전체 (기기·하루 1번)'],
    ['room_created', '참고: 새 방 전체']
  ];
  async function loadMetrics() {
    S.metErr = ''; S.met = null; render();
    var res = await rpc('support_admin_metrics', { p_token: S.tok, p_days: 30 });
    if (res.ok && res.data && typeof res.data === 'object') S.met = res.data;
    else if (serverMsg(res) === 'auth') { S.authed = false; S.tok = ''; S.err = '다시 로그인해 주세요.'; }
    else if (res.status === 404) S.metErr = '서버에 v6.7 SQL(ansim_ping_v67_share_metrics.sql)을 먼저 실행해 주세요.';
    else S.metErr = '불러오지 못했어요 (' + (res.status || '연결') + ')';
    render();
  }
  function metPanel() {
    if (!S.metOpen) return '';
    if (S.metErr) return '<div class="card met"><h3>📈 공유 유입 (최근 30일)</h3><div class="err">' + esc(S.metErr) + '</div></div>';
    if (!S.met) return '<div class="card met"><h3>📈 공유 유입 (최근 30일)</h3><p class="muted">불러오는 중…</p></div>';
    var tot = S.met.total || {};
    return '<div class="card met"><h3>📈 공유 유입 (최근 ' + esc(S.met.days || 30) + '일)</h3>' +
      '<table class="met-t"><tbody>' + MET_ROWS.map(function (r) {
        return '<tr><td>' + esc(r[1]) + '</td><td class="n">' + esc(Number(tot[r[0]] || 0).toLocaleString('ko-KR')) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="muted" style="font-size:13px;margin-top:8px">방 번호·이름·기기 정보 없이 날짜·사건 이름·건수만 셉니다. 앱 사용자 화면에는 보이지 않아요.</p>' +
    '</div>';
  }

  function authedView() {
    var counts = { open: 0, answered: 0, closed: 0 };
    S.list.forEach(function (t) { if (counts[t.status] != null) counts[t.status]++; });
    var pend = S.rv.filter(function (r) { return !r.approved; }).length;
    return '<div class="top">' +
        '<h1>🛠️ 문의 관리자<small>안심핑 · 작심삼공일 1:1 오류 문의 · 한 줄 후기</small></h1>' +
        '<span class="sp"></span>' +
        '<button type="button" class="btn ghost sm" id="metToggle" aria-expanded="' + (S.metOpen ? 'true' : 'false') + '">📈 공유 유입</button>' +
        '<button type="button" class="btn ghost sm" id="pwToggle" aria-expanded="' + (S.pwOpen ? 'true' : 'false') + '">🔑 비밀번호 바꾸기</button>' +
        '<button type="button" class="btn ghost sm" id="logout">로그아웃</button>' +
      '</div>' +
      (S.pwOpen ? pwPanel() : '') +
      metPanel() +
      (S.msg ? '<div class="ok">' + esc(S.msg) + '</div>' : '') +
      (S.err ? '<div class="err">' + esc(S.err) + '</div>' : '') +
      '<div class="vtabs" role="tablist" aria-label="관리 항목">' +
        '<button type="button" role="tab" class="vtab' + (S.view === 'tickets' ? ' on' : '') + '" data-view="tickets" aria-selected="' + (S.view === 'tickets' ? 'true' : 'false') + '">🛠️ 1:1 문의</button>' +
        '<button type="button" role="tab" class="vtab' + (S.view === 'reviews' ? ' on' : '') + '" data-view="reviews" aria-selected="' + (S.view === 'reviews' ? 'true' : 'false') + '">⭐ 한 줄 후기 승인' + (pend ? '<span class="vtab-n">' + pend + '</span>' : '') + '</button>' +
      '</div>' +
      (S.view === 'reviews'
        ? reviewsView()
        : filterBar() +
          (S.loading && !S.list.length ? '<div class="empty">불러오는 중…</div>' : '') +
          (!S.loading && !S.list.length && !S.err
            ? '<div class="card empty"><b>문의가 없어요</b>' + (S.st === 'open' ? '미답변 문의가 모두 끝났습니다.' : '이 조건에 맞는 문의가 없습니다.') + '</div>'
            : '<div class="list">' + S.list.map(ticketCard).join('') + '</div>') +
          '<div class="foot">' +
            '문의·사진은 접수 30일 뒤 자동 삭제됩니다 (매일 04:40 UTC).<br>' +
            '이 화면은 검색에 나오지 않습니다. 로그인은 2시간 유지되고 새로고침하면 다시 물어봅니다.' +
          '</div>');
  }

  function viewerOverlay() {
    if (!S.viewer) return '';
    return '<div class="viewer" id="viewer" role="dialog" aria-modal="true" aria-label="첨부 사진"><button type="button" id="viewerClose" aria-label="닫기">✕</button>' +
      '<img src="' + esc(S.viewer) + '" alt="첨부 사진 크게 보기"></div>';
  }

  function render() {
    var y = window.scrollY;
    var fid = document.activeElement && document.activeElement.getAttribute && (document.activeElement.id || '');
    el.innerHTML = (S.authed ? authedView() : loginCard()) + viewerOverlay();
    wire();
    window.scrollTo(0, y);
    if (S.viewer) { var vc = document.getElementById('viewerClose'); if (vc) vc.focus(); }
    else if (fid && document.getElementById(fid)) { try { document.getElementById(fid).focus({ preventScroll: true }); } catch (e) {} }
    else if (!S.authed) { var inp = document.getElementById('pw'); if (inp) try { inp.focus(); } catch (e) {} }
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
    var mt = document.getElementById('metToggle');
    if (mt) mt.addEventListener('click', function () { S.metOpen = !S.metOpen; if (S.metOpen) loadMetrics(); else render(); });
    var pt = document.getElementById('pwToggle');
    if (pt) pt.addEventListener('click', function () { S.pwOpen = !S.pwOpen; render(); });
    var pc = document.getElementById('pwChange');
    if (pc) pc.addEventListener('click', async function () {
      var v0 = (document.getElementById('pw0') || {}).value || '';
      var v1 = (document.getElementById('pw1') || {}).value || '';
      var v2 = (document.getElementById('pw2') || {}).value || '';
      if (v1.length < 10) { toast('새 비밀번호는 10자 이상으로 정해 주세요'); return; }
      if (v1 !== v2) { toast('두 번 넣은 새 비밀번호가 달라요'); return; }
      if (v1 === v0) { toast('지금과 다른 비밀번호로 정해 주세요'); return; }
      pc.disabled = true;
      var res = await rpc('support_admin_change_pw', { p_token: S.tok, p_old: v0, p_new: v1 });
      pc.disabled = false;
      if (res.ok && res.data === true) {
        S.authed = false; S.tok = ''; S.list = []; S.pwOpen = false;
        S.err = '비밀번호를 바꿨어요. 새 비밀번호로 다시 로그인해 주세요.';
        render();
      } else if (res.ok && res.data === false) toast('지금 비밀번호가 맞지 않아요');
      else if (serverMsg(res) === 'auth') { S.authed = false; S.tok = ''; S.err = '다시 로그인해 주세요.'; render(); }
      else toast('바꾸지 못했어요 (' + (res.status || '연결') + ')');
    });
    var lo = document.getElementById('logout');
    if (lo) lo.addEventListener('click', function () {
      if (S.tok) rpc('support_admin_logout', { p_token: S.tok });
      S.authed = false; S.tok = ''; S.list = []; S.draft = {}; S.err = ''; S.msg = ''; S.pwOpen = false; S.metOpen = false; S.met = null; S.view = 'tickets'; S.rv = []; S.rvErr = ''; S.rvBusy = {}; render();
    });
    var rl = document.getElementById('reload');
    if (rl) rl.addEventListener('click', loadList);

    /* v7.0.6 한 줄 후기 승인 탭 */
    Array.prototype.forEach.call(document.querySelectorAll('[data-view]'), function (b) {
      b.addEventListener('click', function () {
        var v = b.getAttribute('data-view');
        if (S.view === v) return;
        S.view = v;
        if (v === 'reviews' && !S.rv.length) loadReviews();
        else render();
      });
    });
    var rvr = document.getElementById('rvReload');
    if (rvr) rvr.addEventListener('click', loadReviews);
    Array.prototype.forEach.call(document.querySelectorAll('[data-rvapp]'), function (b) {
      b.addEventListener('click', function () {
        if (S.rvApp === b.getAttribute('data-rvapp')) return;
        if (S.rvLoading) { toast('불러오는 중이에요 — 잠시 뒤 눌러 주세요'); return; }
        S.rvApp = b.getAttribute('data-rvapp');
        loadReviews();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-rvst]'), function (b) {
      b.addEventListener('click', function () {
        if (S.rvSt === b.getAttribute('data-rvst')) return;
        S.rvSt = b.getAttribute('data-rvst');
        render();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-rv-show]'), function (b) {
      b.addEventListener('click', function () { reviewSet(b.getAttribute('data-rv-show'), true, null); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-rv-hide]'), function (b) {
      b.addEventListener('click', function () { reviewSet(b.getAttribute('data-rv-hide'), false, null); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-rv-event]'), function (b) {
      b.addEventListener('click', function () { reviewSet(b.getAttribute('data-rv-event'), null, b.getAttribute('data-on') !== '1'); });
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-app]'), function (b) {
      b.addEventListener('click', function () {
        if (S.app === b.getAttribute('data-app')) return;
        if (S.loading) { toast('불러오는 중이에요 — 잠시 뒤 눌러 주세요'); return; }
        S.app = b.getAttribute('data-app'); loadList();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-st]'), function (b) {
      b.addEventListener('click', function () {
        if (S.st === b.getAttribute('data-st')) return;
        if (S.loading) { toast('불러오는 중이에요 — 잠시 뒤 눌러 주세요'); return; }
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
    Array.prototype.forEach.call(document.querySelectorAll('[data-reply]'), function (ta) {
      ta.addEventListener('input', function () {
        var k = ta.getAttribute('data-reply');
        S.draft[k] = ta.value;
        var c = document.querySelector('[data-cnt="' + k + '"]');
        if (c) c.textContent = ta.value.length + ' / 2000';
      });
    });
    var vc = document.getElementById('viewerClose');
    if (vc) vc.addEventListener('click', function () { S.viewer = ''; render(); });
    var vw = document.getElementById('viewer');
    if (vw) vw.addEventListener('click', function (e) {
      if (e.target === vw) { S.viewer = ''; render(); }
    });
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && S.viewer) { S.viewer = ''; render(); }
  });
  /* 다른 사이트의 틀(iframe) 안에서는 열지 않습니다 (클릭재킹 막기) */
  if (window.top !== window.self) {
    document.documentElement.style.display = 'none';
    try { window.top.location = window.self.location.href; } catch (e) {}
    return;
  }
  /* 적던 답변이 있으면 창을 닫기 전에 묻습니다 */
  window.addEventListener('beforeunload', function (e) {
    for (var k in S.draft) if (S.draft[k] && S.draft[k].trim()) { e.preventDefault(); e.returnValue = ''; return ''; }
  });

  render();
})();
