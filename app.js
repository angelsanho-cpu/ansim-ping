/* =========================================================
   안심핑 — 어르신 복약·돌봄 실시간 공유
   - 요양보호사: 큰 버튼 한 번으로 복약·컨디션 기록
   - 자녀: 실시간 확인, 약 설정, 일정 관리, 링크 공유
   동기화: Supabase(RPC·테이블) → 기기 저장(못 보낸 기록은 이 기기 대기 큐에 보관)
   ========================================================= */
(function () {
  'use strict';

  /* ---------------- 공통 유틸 ---------------- */
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var DOW = ['일', '월', '화', '수', '목', '금', '토'];
  var uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /* ---------------- v4.0 빌드 정보 · 저장소 키 ---------------- */
  var BUILD = 'v7.2.6';
  var BUILD_AT = '2027-01-02';
  /* v7.2.5 P1 안전문구 — 늦은 약·중복·처방 변경이 헷갈릴 때 추가 복용 전에 상담하라는 짧은 안내 (어르신·요양보호사·가족 화면 공용) */
  var SAFE_CONSULT = '늦었거나 중복·처방 변경이 헷갈리면 추가 복용 전에 의료진·약사와 상담하세요';
  var PRIVACY_URL = 'privacy.html';
  var CONSENT_KEY = 'ansim:consent:v1';
  var CONSENT_ROOM = 'ansim:consent:room:';
  var LAST_ROOM = 'ansim:last_room_url';
  var POLL_MS = 15000;          /* 화면이 보일 때 동기화 주기 (v3.6: 4초) */

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  /* v5.5 '동작 줄이기'를 켠 폰에서는 부드러운 스크롤·움직임을 쓰지 않습니다 */
  function reduceMotion() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }
  /* v4.6 성함을 아직 안 적은 방에서 ' 어르신'처럼 앞이 비어 보이지 않게 */
  function whoOf(st) {
    var n = String((st && st.cfg && st.cfg.elder) || '').trim();
    return n ? n + ' 어르신' : '어르신';
  }

  /* ---------------- v4.9 이 기기 설정 · 작은 도우미 ---------------- */
  /* 방마다 따로 저장하는 '이 기기' 설정 (서버로 보내지 않음) */
  function devKey(name) { return 'ansim:' + name + ':' + ((Sync && Sync.room) || ''); }
  /* 큰 글씨 모드 — 어르신 폰에서 한 번 켜면 이 기기에만 기억합니다.
     v5.9 2단계: 0 보통 · 1 크게 · 2 아주 크게 */
  function bigLevel() { var v = lsGet(devKey('big')); return v === '2' ? 2 : v === '1' ? 1 : 0; }
  function bigText() { return bigLevel() > 0; }
  /* v5.9 다크 모드 · 음성 안내 · 화면 꺼짐 방지 — 모두 이 기기에만 */
  /* v6.5 직접 고른 적이 없으면 폰의 다크 모드 설정을 따릅니다 (앱에서 켜고 끄면 '1'/'0'으로 고정) */
  function darkOn() {
    var v = lsGet('ansim:dark');
    if (v === '1') return true;
    if (v === '0') return false;
    try { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { return false; }
  }
  function ttsOn() { return lsGet(devKey('tts')) === '1'; }
  function wakeOn() { return lsGet(devKey('wake')) === '1'; }
  function say(text) {
    try {
      if (!ttsOn() || !window.speechSynthesis) return;
      if (koVoiceOk() === false) return;   /* v6.3 한국어 음성이 없는 폰에서는 조용히 건너뜀 */
      var u = new SpeechSynthesisUtterance(String(text || ''));
      u.lang = 'ko-KR'; u.rate = 0.92; u.pitch = 1;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } catch (e) {}
  }
  /* v6.3 이 폰에 한국어 음성이 있는지 — 목록을 아직 못 읽었으면(빈 배열) 판단을 미룹니다 */
  function koVoiceOk() {
    try {
      if (!window.speechSynthesis || !speechSynthesis.getVoices) return false;
      var vs = speechSynthesis.getVoices() || [];
      if (!vs.length) return null;
      return vs.some(function (v) { return /^ko([-_]|$)/i.test(String((v && v.lang) || '')); });
    } catch (e) { return null; }
  }
  function voiceNote() {
    if (!ttsOn() || koVoiceOk() !== false) return '';
    return '<div class="footnote" style="text-align:left;color:#B45309">⚠️ 이 폰에는 <b>한국어 음성</b>이 없어 소리 안내가 나오지 않아요. 폰 [설정 → 언어 및 입력 → 텍스트 음성 변환]에서 한국어를 받으면 들려 드려요. 그동안 큰 글씨로 안내해 드릴게요.</div>';
  }
  /* 진동·효과음 — 기본 켜짐. 화면을 보지 않아도 눌린 것을 알 수 있게 */
  var FX_CTX = null;
  function fxOn() { return lsGet('ansim:fx') !== '0'; }
  /* v5.9 버튼 소리 종류 — beep(기본) · click · chime */
  function fxStyle() { var v = lsGet('ansim:fxstyle'); return /^(beep|click|chime)$/.test(String(v)) ? String(v) : 'beep'; }
  function fxBeep(ok) {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      FX_CTX = FX_CTX || new AC();
      if (FX_CTX.state === 'suspended') { try { FX_CTX.resume(); } catch (e) {} }
      var t0 = FX_CTX.currentTime;
      var style = fxStyle();
      var o = FX_CTX.createOscillator(), g = FX_CTX.createGain();
      if (style === 'click') {
        o.type = 'square';
        o.frequency.setValueAtTime(1200, t0);
        g.gain.setValueAtTime(0.001, t0);
        g.gain.exponentialRampToValueAtTime(0.035, t0 + 0.004);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.05);
        o.connect(g); g.connect(FX_CTX.destination);
        o.start(t0); o.stop(t0 + 0.06);
        return;
      }
      o.type = 'sine';
      o.frequency.setValueAtTime(ok ? 880 : 520, t0);
      if (style === 'chime') {
        o.frequency.setValueAtTime(660, t0);
        o.frequency.setValueAtTime(990, t0 + 0.12);
        o.frequency.setValueAtTime(1320, t0 + 0.24);
      } else if (ok) o.frequency.setValueAtTime(1320, t0 + 0.09);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.07, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + (style === 'chime' ? 0.42 : 0.22));
      o.connect(g);
      g.connect(FX_CTX.destination);
      o.start(t0);
      o.stop(t0 + (style === 'chime' ? 0.44 : 0.24));
    } catch (e) {}
  }
  function fx(ok) {
    if (!fxOn()) return;
    /* v6.5 어르신 5-15 — 어르신 화면은 손으로 느낄 수 있게 길게 */
    var sen = App && App.mode === 'senior';
    try { if (navigator.vibrate) navigator.vibrate(ok === false ? (sen ? [80, 80, 80] : [12, 60, 12]) : (sen ? [120] : [18])); } catch (e) {}
    fxBeep(ok !== false);
  }

  /* v4.9 가족 복구 코드 — 방 번호 + 가족 열쇠(10자) + 확인 2자를 4자씩 묶은 코드.
     종이에 적어 두면 링크를 잃어도 방을 다시 열 수 있습니다. (코드 자체가 열쇠이므로 가족만 보관) */
  var RC_ALPHA = '23456789abcdefghjkmnpqrstuvwxyz';
  function rcCheck(room, tok) {
    var n = parseInt(fnv16(String(room) + '|' + String(tok)).slice(0, 8), 16) % 961;
    return RC_ALPHA.charAt(Math.floor(n / 31)) + RC_ALPHA.charAt(n % 31);
  }
  function recoveryCode(st) {
    var tk = tokensOf(st || App.st), room = Sync.room;
    /* v6.5 보기 전용 화면·가려진 열쇠(~)에서는 복구 코드를 만들지 않습니다 */
    if (!room || !tk.f || tk.f === '~' || viewOnly(st || App.st)) return '';
    var body = (room + tk.f).toUpperCase();
    var full = body + rcCheck(room, tk.f).toUpperCase();
    return full.replace(/(.{4})(?=.)/g, '$1-');
  }
  function parseRecovery(code) {
    var s = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (s.length < 14) return null;
    var chk = s.slice(-2).toLowerCase();
    var body = s.slice(0, -2);
    var tok = body.slice(-10).toLowerCase();
    var room = body.slice(0, -10).toLowerCase();
    if (!/^[a-z0-9]{1,20}$/.test(room) || !/^[a-z0-9]{10}$/.test(tok)) return null;
    if (rcCheck(room, tok) !== chk) return null;
    return { room: room, token: tok };
  }
  /* 복구 코드의 입력란을 찾아 방으로 이동 — 첫 화면·링크 오류 화면 공통 */
  function openRecovery(inputId) {
    var el = document.getElementById(inputId || 'rcCode');
    var raw = el ? el.value : '';
    var p = parseRecovery(raw);
    if (!p) { toast('복구 코드를 다시 확인해 주세요 — 4자씩 묶인 코드 전부를 적어 주세요', 4000); return; }
    /* v5.9 복구 코드로 열면 초대 링크 기한과 상관없이 열립니다 (코드 자체가 방 열쇠) */
    try { lsSet('ansim:invok:' + p.room, '1'); } catch (e) {}
    location.href = location.pathname + '?room=' + encodeURIComponent(p.room) + '#k=' + encodeURIComponent(p.token);
  }

  /* v4.9 링크 보내기 — 카톡 '나에게 보내기' 등 기기 공유 시트를 먼저, 안 되면 복사 */
  function shareText(text, copiedMsg) {
    var done = function (ok) {
      if (ok) toast(copiedMsg || '링크를 복사했어요 — 카톡에 붙여넣어 보내 주세요', 3200);
    };
    if (navigator.share) {
      try {
        /* v7.1.6 카톡은 공유 제목과 본문을 이어 붙여서, 본문에 이미 '안심핑'이 있으면 제목을 빼 두 번 나오지 않게 */
        var sd = /안심핑/.test(String(text || '')) ? { text: text } : { title: '안심핑 — 부모님 약 확인', text: text };
        return navigator.share(sd).then(function () {
          toast('공유 창을 열었어요');
          return true;
        }).catch(function () {
          return copyText(text).then(done);
        });
      } catch (e) {}
    }
    return copyText(text).then(done);
  }

  /* v4.9 첫 방 3단계 온보딩 — 이 기기에만 진행 상태를 저장 */
  function obGet() { return lsGet(devKey('ob')) || ''; }
  function obSet(v) { lsSet(devKey('ob'), v); }
  function obDone() { return obGet() === 'done' || obGet() === 'off'; }
  function obShareDone() { return !!lsGet(devKey('obshare')); }
  /* v6.8.2 [방법 보기]만 눌러도 '추가했어요'로 체크되던 문제 — 실제로 설치됐을 때만 체크
     (홈 화면 아이콘으로 열었거나, 안드로이드가 설치 완료 신호를 보냈을 때) */
  function obHomeDone() { return !!App.standalone || lsGet('ansim:a2hs:done') === '1'; }

  /* 화면(UA) 환경 감지 — 인앱 브라우저·아이폰·설치 여부 */
  function uaInfo() {
    var ua = navigator.userAgent || '';
    var inApp = /KAKAOTALK/i.test(ua) ? '카카오톡'
      : /NAVER/i.test(ua) && /inapp/i.test(ua) ? '네이버'
      : /Instagram/i.test(ua) ? '인스타그램'
      : /FBAN|FBAV/i.test(ua) ? '페이스북'
      : /Line\//i.test(ua) ? '라인'
      /* v6.8.2 요양보호사·가족이 많이 쓰는 네이버 밴드·다음 앱 안 브라우저 (홈 화면 추가·알림이 안 됨) */
      : /\bBAND\//.test(ua) ? '밴드'
      : /DaumApps/i.test(ua) ? '다음'
      : /; wv\)/i.test(ua) ? '앱 안의 브라우저' : '';
    var ios = /iPhone|iPad|iPod/.test(ua);
    var standalone = false;
    try { standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch (e) {}
    return { ua: ua, inApp: inApp, ios: ios, standalone: standalone };
  }

  /* 로컬 저장이 가득 찼을 때: 덮인 약 사진 op·오래된 기록을 덜어 냅니다 (서버 기록은 그대로) */
  function pruneOps(arr, hard) {
    var latestMed = {}, latestPh = {}, out = [], i, o;
    for (i = 0; i < arr.length; i++) {
      o = arr[i];
      if (o && o.k === 'med' && o.mid) latestMed[o.mid] = o.id;
      if (o && o.k === 'slotphoto' && o.date && o.slot) latestPh[o.date + '|' + o.slot] = o.id;
    }
    var cut = Date.now() - (hard ? 20 : 90) * 864e5;
    /* v5.1 사진 op는 1장이 수십 KB라 기기에 더 오래 쌓이지 않게 합니다 (서버는 그대로) */
    var phCut = Date.now() - (hard ? 7 : 30) * 864e5;
    for (i = 0; i < arr.length; i++) {
      o = arr[i];
      if (!o || !o.id) continue;
      if (o.k === 'med' && o.mid && latestMed[o.mid] !== o.id) continue;  /* 사진 수정으로 덮인 op */
      if (o.k === 'slotphoto') {
        if (latestPh[o.date + '|' + o.slot] !== o.id) continue;   /* 다시 찍어 덮인 사진 */
        if (o.t && o.t < phCut) continue;
      }
      if (hard && o.t && o.t < cut && o.k !== 'config' && o.k !== 'sched') continue;
      out.push(o);
    }
    return out;
  }

  /* v6.8.3 작심 교차 점검 — '하루'는 서울 시간으로 셉니다. 해외(미국 등)에 사는 가족 폰이
     자기 나라 날짜를 '오늘'로 써서 서울에서 한 오늘 체크가 안 보이던 결함.
     한국 시간 폰에서는 보정값이 0이라 동작이 그대로입니다. */
  function kOffAt(t) { try { return (540 + new Date(t).getTimezoneOffset()) * 60000; } catch (e) { return 0; } }
  function kNow() { var t = Date.now(); return new Date(t + kOffAt(t)); }
  function kd(x) { var t = new Date(x).getTime(); return isNaN(t) ? new Date(x) : new Date(t + kOffAt(t)); }
  function dayKey(d) {
    d = d || kNow();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function parseDay(k) {
    var p = String(k).split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }
  function fmtDay(k) {
    var d = parseDay(k);
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + DOW[d.getDay()] + ')';
  }
  function fmtLong(k) {
    var d = parseDay(k);
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + DOW[d.getDay()] + '요일';
  }
  function fmtShort(k) {
    var d = parseDay(k);
    return pad(d.getMonth() + 1) + '/' + pad(d.getDate());
  }
  function fmtHM(ts) {
    var d = kd(ts);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------- v3.3 날짜 이동 ---------------- */
  /* 오늘 체크 탭에서 지금 보고 있는 날짜 (기본: 오늘) */
  function curDay() { return (App && App.viewDay) || dayKey(); }
  function dayStamp(k, hh, mm) {
    var d = parseDay(k), now = kNow();
    d.setHours(hh == null ? now.getHours() : hh, mm == null ? now.getMinutes() : mm, 0, 0);
    return d.getTime() - kOffAt(d.getTime());   /* 서울 벽시계 시각 → 실제 시각 (한국 폰은 0) */
  }
  /* 과거 날짜를 보완 기록할 때는 그 날짜 안의 시각으로 남깁니다 (복약은 해당 시간대) */
  function opStamp(k, slotId) {
    if (k === dayKey()) return Date.now();
    var hm = slotId ? slotHM(App.st && App.st.cfg, slotId) : null;
    return dayStamp(k, hm ? hm.h : null, hm ? hm.m : null);
  }

  /* v5.1 먹은 약 사진 — 최대 변 640px·JPEG 0.65로 줄이고, 그래도 크면 한 단계씩 더 줄입니다.
     서버 op 한 건 제한(300,000바이트) 안에 넉넉히 들어오도록 dataURL 8만 자(약 59KB)를 목표로 합니다. */
  function compressPhoto(file, cb) {
    /* v5.5 큰 카메라 사진(10MB 안팎)을 base64 문자열로 바꾸지 않고 파일 그대로 읽습니다 —
       저사양 안드로이드에서 메모리가 모자라 '사진을 읽지 못했어요'가 나던 경우를 줄임 */
    var objUrl = '';
    try { if (window.URL && URL.createObjectURL) objUrl = URL.createObjectURL(file); } catch (e) { objUrl = ''; }
    var done = function (u) { if (objUrl) { try { URL.revokeObjectURL(objUrl); } catch (e) {} } cb(u); };
    var start = function (src) {
      var img = new Image();
      img.onerror = function () {
        /* 파일 주소로 못 열면 예전 방식(데이터 주소)으로 한 번 더 */
        if (objUrl && src === objUrl) { readAsData(); return; }
        done(null);
      };
      img.onload = function () {
        var cb0 = cb; cb = function (u) { cb = cb0; done(u); };
        try {
          var w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
          if (!w0 || !h0) { cb(null); return; }
          var LIMIT = 80000;
          function draw(max, q) {
            var sc = Math.min(1, max / w0, max / h0);
            var cw = Math.max(1, Math.round(w0 * sc)), ch = Math.max(1, Math.round(h0 * sc));
            var cv = document.createElement('canvas');
            cv.width = cw;
            cv.height = ch;
            var ctx = cv.getContext('2d');
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, cw, ch);
            ctx.drawImage(img, 0, 0, cw, ch);
            return cv.toDataURL('image/jpeg', q);
          }
          var url = draw(640, 0.65);
          if (url.length > LIMIT) url = draw(560, 0.6);
          if (url.length > LIMIT) url = draw(480, 0.55);
          if (url.length > LIMIT) url = draw(400, 0.5);
          cb(url);
        } catch (e) { cb(null); }
      };
      img.src = src;
    };
    function readAsData() {
      var reader = new FileReader();
      reader.onerror = function () { done(null); };
      reader.onload = function () { start(reader.result); };
      reader.readAsDataURL(file);
    }
    if (objUrl) start(objUrl); else readAsData();
  }

  /* 폰 사진을 가로 360px·JPEG 0.62로 줄여 저장 (수십 KB → v4.0은 20KB 내외) */
  function compressImage(file, cb) {
    var reader = new FileReader();
    reader.onerror = function () { cb(null); };
    reader.onload = function () {
      var img = new Image();
      img.onerror = function () { cb(null); };
      img.onload = function () {
        try {
          var MAXW = 360, MAXH = 360;
          var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
          if (!w || !h) { cb(null); return; }
          var sc = Math.min(1, MAXW / w, MAXH / h);
          var cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
          var cv = document.createElement('canvas');
          cv.width = cw;
          cv.height = ch;
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          cb(cv.toDataURL('image/jpeg', 0.62));
        } catch (e) { cb(null); }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  /* 짧은 결정적 해시 — 토픽·방 이름을 방 번호 대신 난수처럼 보이게 */
  function fnv16(s) {
    var h1 = 0x811c9dc5, h2 = 0x1b873593;
    String(s).split('').forEach(function (c) {
      h1 ^= c.charCodeAt(0); h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 = (Math.imul(h2 ^ c.charCodeAt(0), 5) + 0x9e3779b9) >>> 0;
    });
    return ('0000000' + h1.toString(16)).slice(-8) + ('0000000' + h2.toString(16)).slice(-8);
  }

  /* =========================================================
     v3.6 QR 코드 — 외부 라이브러리·인터넷 없이 브라우저에서 직접 그림
     byte 모드 · 오류정정 M · 버전 1~10 (최대 214자 URL)
     (표준 QR 규격대로 코드워드·RS·마스크를 계산합니다)
     ========================================================= */
  var QR = (function () {
    var EXP = new Array(256), LOG = new Array(256), i;
    for (i = 0; i < 8; i++) EXP[i] = 1 << i;
    for (i = 8; i < 256; i++) EXP[i] = EXP[i - 4] ^ EXP[i - 5] ^ EXP[i - 6] ^ EXP[i - 8];
    for (i = 0; i < 255; i++) LOG[EXP[i]] = i;
    function gmul(a, b) { return (a === 0 || b === 0) ? 0 : EXP[(LOG[a] + LOG[b]) % 255]; }

    /* M 레벨 RS 블록 [블록 수, 전체 코드워드, 데이터 코드워드] — 버전 1~10 */
    var RS_M = [null,
      [[1, 26, 16]], [[1, 44, 28]], [[1, 70, 44]], [[2, 50, 32]], [[2, 67, 43]],
      [[4, 43, 27]], [[4, 49, 31]], [[2, 60, 38], [2, 61, 39]], [[3, 58, 36], [2, 59, 37]],
      [[4, 69, 43], [1, 70, 44]]];
    var ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

    function rsBlocks(v) {
      var out = [];
      (RS_M[v] || []).forEach(function (b) {
        for (var k = 0; k < b[0]; k++) out.push({ total: b[1], data: b[2] });
      });
      return out;
    }
    function dataCap(v) { var n = 0; rsBlocks(v).forEach(function (b) { n += b.data; }); return n; }
    function pickVersion(len) {
      for (var v = 1; v <= 10; v++) {
        if (4 + (v <= 9 ? 8 : 16) + len * 8 <= dataCap(v) * 8) return v;
      }
      return 0;
    }
    function genPoly(n) {
      var g = [1];
      for (var a = 0; a < n; a++) {
        var ng = new Array(g.length + 1), z;
        for (z = 0; z < ng.length; z++) ng[z] = 0;
        for (z = 0; z < g.length; z++) { ng[z] ^= g[z]; ng[z + 1] ^= gmul(g[z], EXP[a]); }
        g = ng;
      }
      return g.slice(1);
    }
    function rsEncode(data, ecLen) {
      var gen = genPoly(ecLen), res = new Array(ecLen), i, j;
      for (i = 0; i < ecLen; i++) res[i] = 0;
      for (i = 0; i < data.length; i++) {
        var f = data[i] ^ res[0];
        res.shift(); res.push(0);
        if (!f) continue;
        for (j = 0; j < ecLen; j++) res[j] ^= gmul(gen[j], f);
      }
      return res;
    }
    function utf8Bytes(s) {
      var out = [], str = String(s), i, c, c2, cp;
      for (i = 0; i < str.length; i++) {
        c = str.charCodeAt(i);
        if (c < 0x80) out.push(c);
        else if (c < 0x800) { out.push(0xC0 | (c >> 6), 0x80 | (c & 63)); }
        else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
          c2 = str.charCodeAt(++i);
          cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
          out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
        } else { out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)); }
      }
      return out;
    }
    function buildData(v, bytes) {
      var bits = [], i, j;
      function put(val, len) { for (var k = len - 1; k >= 0; k--) bits.push((val >>> k) & 1); }
      put(4, 4);
      put(bytes.length, v <= 9 ? 8 : 16);
      for (i = 0; i < bytes.length; i++) put(bytes[i], 8);
      if (bits.length + 4 <= dataCap(v) * 8) put(0, 4);
      while (bits.length % 8) bits.push(0);
      var cw = [];
      for (i = 0; i < bits.length; i += 8) {
        var b = 0;
        for (j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
        cw.push(b);
      }
      var pads = [0xEC, 0x11], pi = 0;
      while (cw.length < dataCap(v)) cw.push(pads[pi++ % 2]);
      return cw;
    }
    function interleave(v, cw) {
      var blocks = rsBlocks(v), off = 0, dc = [], ec = [], maxD = 0, maxE = 0;
      blocks.forEach(function (b) {
        var d = cw.slice(off, off + b.data), e = rsEncode(d, b.total - b.data);
        off += b.data; dc.push(d); ec.push(e);
        maxD = Math.max(maxD, d.length); maxE = Math.max(maxE, e.length);
      });
      var out = [], i, r;
      for (i = 0; i < maxD; i++) for (r = 0; r < dc.length; r++) if (i < dc[r].length) out.push(dc[r][i]);
      for (i = 0; i < maxE; i++) for (r = 0; r < ec.length; r++) if (i < ec[r].length) out.push(ec[r][i]);
      return out;
    }
    function bitLen(n) { var l = 0; while (n) { l++; n >>>= 1; } return l; }
    function bchInfo(d) {
      var x = d << 10;
      while (bitLen(x) - bitLen(0x537) >= 0) x ^= (0x537 << (bitLen(x) - bitLen(0x537)));
      return ((d << 10) | x) ^ 0x5412;
    }
    function bchVersion(d) {
      var x = d << 12;
      while (bitLen(x) - bitLen(0x1F25) >= 0) x ^= (0x1F25 << (bitLen(x) - bitLen(0x1F25)));
      return (d << 12) | x;
    }
    function maskOn(m, i, j) {
      switch (m) {
        case 0: return (i + j) % 2 === 0;
        case 1: return i % 2 === 0;
        case 2: return j % 3 === 0;
        case 3: return (i + j) % 3 === 0;
        case 4: return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
        case 5: return ((i * j) % 2 + (i * j) % 3) === 0;
        case 6: return (((i * j) % 2 + (i * j) % 3) % 2) === 0;
        default: return (((i * j) % 3 + (i + j) % 2) % 2) === 0;
      }
    }
    function baseMatrix(v) {
      var size = v * 4 + 17, m = [], r, c, i;
      for (r = 0; r < size; r++) { m[r] = []; for (c = 0; c < size; c++) m[r][c] = null; }
      function finder(row, col) {
        for (var y = -1; y <= 7; y++) {
          for (var x = -1; x <= 7; x++) {
            var rr = row + y, cc = col + x;
            if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
            m[rr][cc] = (y >= 0 && y <= 6 && (x === 0 || x === 6)) ||
              (x >= 0 && x <= 6 && (y === 0 || y === 6)) ||
              (y >= 2 && y <= 4 && x >= 2 && x <= 4);
          }
        }
      }
      finder(0, 0); finder(size - 7, 0); finder(0, size - 7);
      for (r = 8; r < size - 8; r++) if (m[r][6] === null) m[r][6] = (r % 2 === 0);
      for (c = 8; c < size - 8; c++) if (m[6][c] === null) m[6][c] = (c % 2 === 0);
      var pos = ALIGN[v];
      for (i = 0; i < pos.length; i++) {
        for (var j2 = 0; j2 < pos.length; j2++) {
          var pr = pos[i], pc = pos[j2];
          if ((pr === 6 && pc === 6) || (pr === 6 && pc === size - 7) || (pr === size - 7 && pc === 6)) continue;
          for (r = -2; r <= 2; r++) {
            for (c = -2; c <= 2; c++) m[pr + r][pc + c] = (Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0));
          }
        }
      }
      return m;
    }
    function placeFormat(m, size, mask) {
      var bits = bchInfo(mask & 7), i, mod;   /* M 레벨 = 00 */
      for (i = 0; i < 15; i++) {
        mod = ((bits >> i) & 1) === 1;
        if (i < 6) m[i][8] = mod;
        else if (i < 8) m[i + 1][8] = mod;
        else m[size - 15 + i][8] = mod;
        if (i < 8) m[8][size - i - 1] = mod;
        else if (i < 9) m[8][7] = mod;
        else m[8][15 - i - 1] = mod;
      }
      m[size - 8][8] = true;
    }
    function placeVersion(m, size, v) {
      if (v < 7) return;
      var bits = bchVersion(v), i, mod;
      for (i = 0; i < 18; i++) {
        mod = ((bits >> i) & 1) === 1;
        m[Math.floor(i / 3)][size - 11 + (i % 3)] = mod;
        m[size - 11 + (i % 3)][Math.floor(i / 3)] = mod;
      }
    }
    function mapData(m, size, data, mask) {
      var inc = -1, row = size - 1, bit = 7, byte = 0;
      for (var col = size - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        while (true) {
          for (var c = 0; c < 2; c++) {
            if (m[row][col - c] === null) {
              var dark = false;
              if (byte < data.length) dark = ((data[byte] >>> bit) & 1) === 1;
              if (maskOn(mask, row, col - c)) dark = !dark;
              m[row][col - c] = dark;
              bit--;
              if (bit === -1) { byte++; bit = 7; }
            }
          }
          row += inc;
          if (row < 0 || row >= size) { row -= inc; inc = -inc; break; }
        }
      }
    }
    /* 마스크 평가(규칙 1·2·4) — 점수가 낮은 마스크를 씁니다 */
    function lostPoint(m, size) {
      var lost = 0, r, c, k, dark, run, i2;
      for (r = 0; r < size; r++) {
        for (c = 0; c < size; c++) {
          dark = m[r][c];
          run = 0;
          for (k = 0; k < 5 && c + k < size; k++) { if (m[r][c + k] === dark) run++; else break; }
          if (run === 5) lost += 3;
          run = 0;
          for (k = 0; k < 5 && r + k < size; k++) { if (m[r + k][c] === dark) run++; else break; }
          if (run === 5) lost += 3;
        }
      }
      for (r = 0; r < size - 1; r++) {
        for (c = 0; c < size - 1; c++) {
          var s = (m[r][c] ? 1 : 0) + (m[r][c + 1] ? 1 : 0) + (m[r + 1][c] ? 1 : 0) + (m[r + 1][c + 1] ? 1 : 0);
          if (s === 0 || s === 4) lost += 3;
        }
      }
      var darkN = 0;
      for (r = 0; r < size; r++) for (c = 0; c < size; c++) if (m[r][c]) darkN++;
      i2 = Math.abs((darkN * 100) / (size * size) - 50) / 5;
      lost += Math.floor(i2) * 10;
      return lost;
    }
    function encode(text) {
      var bytes = utf8Bytes(text), v = pickVersion(bytes.length);
      if (!v) return null;
      var data = interleave(v, buildData(v, bytes)), size = v * 4 + 17;
      var best = null, bestLost = Infinity;
      for (var mask = 0; mask < 8; mask++) {
        var m = baseMatrix(v);
        placeVersion(m, size, v);
        placeFormat(m, size, mask);
        mapData(m, size, data, mask);
        var lp = lostPoint(m, size);
        if (lp < bestLost) { bestLost = lp; best = m; }
      }
      return { size: size, version: v, modules: best };
    }
    return { encode: encode };
  })();

  /* QR을 SVG로 — 흰 여백(4칸) 포함, 칸은 가로로 이어 붙여 path 수를 줄입니다 */
  function qrSvg(text, px) {
    var q = QR.encode(text);
    if (!q) return '';
    var size = q.size, quiet = 4, dim = size + quiet * 2, path = '', x, y, x0;
    for (y = 0; y < size; y++) {
      x = 0;
      while (x < size) {
        if (!q.modules[y][x]) { x++; continue; }
        x0 = x;
        while (x < size && q.modules[y][x]) x++;
        path += 'M' + (x0 + quiet) + ' ' + (y + quiet) + 'h' + (x - x0) + 'v1h' + (x0 - x) + 'z';
      }
    }
    var w = px || 176;
    return '<svg class="qr-svg" viewBox="0 0 ' + dim + ' ' + dim + '" width="' + w + '" height="' + w + '"' +
      ' role="img" aria-label="QR 코드" shape-rendering="crispEdges">' +
      '<rect width="' + dim + '" height="' + dim + '" fill="#fff"/>' +
      '<path d="' + path + '" fill="#12161a"/></svg>';
  }

  /* ---------------- 정의 ---------------- */
  var SLOT_DEF = [
    /* v3.6 공복(식전) 약 — 갑상선약·골다공증약. 설정에서 켜면 아침보다 먼저 뜹니다 */
    { id: 'fast', ico: '🌄', label: '공복', meal: false, opt: '아침 공복(식전) 약' },
    { id: 'am', ico: '🌅', label: '아침', meal: true },
    { id: 'lunch', ico: '☀️', label: '점심', meal: true },
    { id: 'dinner', ico: '🌙', label: '저녁', meal: true },
    { id: 'bed', ico: '🛏️', label: '취침전', meal: false }
  ];
  var MOODS = [
    { v: 'good', ico: '😊', label: '좋음' },
    { v: 'ok', ico: '😐', label: '보통' },
    { v: 'warn', ico: '⚠️', label: '확인필요' }
  ];
  var CHIP_DEF = ['식사 잘하심', '어지러워하심', '물 적게 드심', '잠을 못 주무심', '기분 좋아 보이심'];

  var DEFAULT_CONFIG = {
    /* v4.0: 가짜 이름('김순자') 없이 시작 — 설정에서 직접 적습니다 (데모 방만 샘플 유지) */
    elder: '',
    slots: {
      fast: { on: false, meal: '', cycle: 'daily', dow: [1] },
      am: { on: true, meal: '식후', cycle: 'daily', dow: [1] },
      lunch: { on: true, meal: '식후', cycle: 'daily', dow: [1] },
      dinner: { on: true, meal: '식후', cycle: 'daily', dow: [1] },
      bed: { on: true, meal: '', cycle: 'daily', dow: [1] }
    },
    prn: [
      { id: 'diarrhea', ico: '💧', label: '지사제', on: true },
      { id: 'gastritis', ico: '🛡️', label: '위염약', on: true },
      { id: 'constipation', ico: '🌿', label: '변비약', on: true }
    ],
    caution: '',
    /* 약포지 번호(01/60) 자동 매칭 — at: 이 설정으로 번호 세기를 새로 시작한 시각
       pack: 포장 타입 라벨(mixed 혼합 1일 3회 · split 아침·저녁 분리 · none 표시 안 함) */
    pouch: { on: false, total: 60, start: 1, at: 0, pack: 'mixed', memo: '' },
    /* v3.6 역할별 전용 초대 토큰 — 링크 ?k= 로 어르신/요양보호사/자녀 화면을 구분합니다.
       tokenOnly: 켜면 예전 ?mode= 링크로는 열리지 않습니다(데모 방은 예외) */
    tokens: { s: '', c: '', f: '', v: '' },
    tokenOnly: false,
    /* v3.4 방 잠금 — h: PIN 4자리 해시(이 기기 화면을 가리는 잠금), seniorFree: 어르신 화면은 PIN 없이 */
    pin: { on: false, h: '', seniorFree: true },
    /* v3.4 푸시 — v5.7부터 발송은 웹 푸시(Edge Function) 한 경로입니다.
       v4.7 noname: 알림 문구에 성함을 넣지 않기 */
    push: { on: true, topic: '', noname: false },
    /* v4.7 우리 약국 — 어르신·자녀 화면 꼬리말과 진료 요약서에 함께 표시 (비어 있으면 표시 안 함) */
    pharmacy: { name: '', phone: '', addr: '' },
    /* v6.3 입원·외박(쉬는 기간) — 이 기간은 기록·알림·통계에서 빠집니다 (중단 기간과 같은 원리) */
    pause: { on: false, from: '', to: '', why: '' },
    /* 혈압·혈당 일지 — 기본은 꺼짐. seniorBtn: (v4.3까지) 어르신 화면에 버튼까지 보일지 */
    vitals: { on: false, seniorBtn: false },
    /* v5.1 먹은 약 사진 — 켜면 복약 칸에 [📸 약 사진] 버튼이 생깁니다 (기본 꺼짐) */
    medPhoto: false,
    /* v4.4 어르신 스스로 관리 — 부부·혼자 관리하는 분이 어르신 화면에서 기능별로 켜고 끕니다.
       켠 것만 어르신 화면에 나타나고, 기본은 모두 꺼짐(가장 단순한 화면)입니다.
       v4.5: schedule(📅 일정·병원 예약) 추가 — 켜면 어르신이 일정을 보고 직접 넣고 고칩니다.
       at: 사용자가 이 설정을 처음 켜고 끈 시각 — 0이면 v4.3 이전 방(아직 손대지 않음) */
    selfcare: { bp: false, glu: false, pouch: false, schedule: false, at: 0 },
    /* v6.6 대표님 질문 — 요양보호사 없이 어르신이 혼자(또는 가족과만) 쓰는 방.
       켜면 어르신 화면 기능을 모두 켜고, 요양보호사 전용 메뉴(인수인계·한마디)와 링크를 숨기고,
       알림은 요양보호사를 건너 가족에게 바로 갑니다. 역할을 지우지 않아 언제든 다시 끌 수 있어요. */
    solo: false,
    /* v5.9 돌봄 세부 설정 — 복약 안전·알림·리필. 모두 방(config)에 저장됩니다 */
    care: {
      mealAsk: true,          /* 식후약을 체크하기 전에 "식사하셨어요?" 한 번 확인 */
      skipNext: true,         /* 못 먹은 약의 약포지 번호를 다음 번호로 넘길지 묻기 */
      refillAlert: true,      /* 남은 약이 7일분 이하일 때 리필 안내 */
      quietOn: true,          /* 조용한 시간에는 알림을 울리지 않음 */
      quietFrom: '22:00',
      quietTo: '07:00',
      toCare: false,          /* 요양보호사 폰에도 미복용 리마인드 */
      doseTimeServer: true,   /* 복용 시각에 서버 확인 시각을 함께 남김 */
      /* ---- v6.0 알림 에스컬레이션·피로 관리 ---- */
      escOn: true,            /* 단계적 알림: 시간이 지나면 요양보호사 → 자녀로 넓힘 */
      escCare: 15,            /* 미복용 15분 뒤 요양보호사 폰 */
      escFam: 60,             /* 미복용 60분 뒤 자녀 폰 한 번 더 */
      famFreq: 'instant',     /* 자녀 알림 빈도: instant(즉시) · evening(저녁 요약) · streak(연속 놓칠 때만) */
      eveningAt: '20:00',     /* 저녁 요약 시각 */
      nudgeOn: true,          /* 오늘 기록이 하나도 없을 때 안부 확인 */
      nudgeAt: '12:00',       /* 안부 확인 기준 시각 */
      quietDigest: true,      /* 조용한 시간이 끝나면 밤사이 놓친 약을 한 번에 요약 */
      hideCareName: true,     /* 요양보호사 폰 알림 문구에 성함 숨김 */
      repeat: 2,              /* 어르신 폰 알람 소리·진동 반복 횟수 (1~3) */
      followUp: true          /* 어르신 폰 알람 뒤 30분 안에 기록이 없으면 한 번 더 */
    },
    famMsg: '',               /* 가족 한마디 — 어르신 화면에 크게 */
    caregiverName: '',        /* v6.0 요양보호사 이름 — 감사 문구·주간 요약에 */
    careNotes: [],            /* v6.0 약 종류별 주의 문구 id 목록 */
    rx: { end: '', stop: '', by: '' },  /* 처방 종료일 · 중단일 (v6.0: 조용히 꺼지지 않고 확인을 받습니다) */
    invite: { exp: '', view: false },   /* 초대 링크 만료일 · 형제 보기 전용 */
    ref: '',                  /* 이 방을 소개한 곳 (?ref=) */
    /* v3.2 약 먹는 알람 — 아침/점심/저녁/취침전 시각과 ON/OFF */
    alarm: {
      fast: { on: false, time: '06:30' },
      am: { on: true, time: '08:00' },
      lunch: { on: true, time: '12:30' },
      dinner: { on: true, time: '19:00' },
      bed: { on: true, time: '21:00' }
    }
  };

  /* ---------------- v4.0 복약 주기(매일·격일·주 1회) ---------------- */
  var CYCLE_OPTS = [
    { v: 'daily', label: '매일' },
    { v: 'every2', label: '격일' },
    { v: 'weekly', label: '주 1회' }
  ];
  function slotCycleCfg(cfg, sid) {
    var c = (cfg && cfg.slots && cfg.slots[sid]) || {};
    var cy = 'daily';
    CYCLE_OPTS.forEach(function (o) { if (o.v === c.cycle) cy = o.v; });
    var dow = Array.isArray(c.dow) && c.dow.length ? c.dow.map(Number).filter(function (n) { return n >= 0 && n <= 6; }) : [1];
    return { cycle: cy, dow: dow.length ? dow : [1], anchor: /^\d{4}-\d{2}-\d{2}$/.test(String(c.anchor || '')) ? String(c.anchor) : '' };
  }
  /* 그 날짜에 이 복약 칸이 원래 있는 날인가 */
  function slotApplies(cfg, sid, day) {
    var sc = slotCycleCfg(cfg, sid);
    if (sc.cycle === 'daily') return true;
    var d = parseDay(day);
    if (sc.cycle === 'weekly') return sc.dow.indexOf(d.getDay()) >= 0;
    var a = sc.anchor || day;
    var diff = Math.round((parseDay(day).getTime() - parseDay(a).getTime()) / 864e5);
    return ((diff % 2) + 2) % 2 === 0;
  }
  function cycleLabel(cfg, sid) {
    var sc = slotCycleCfg(cfg, sid);
    if (sc.cycle === 'weekly') return '주 1회(' + sc.dow.map(function (n) { return DOW[n]; }).join('·') + ')';
    return sc.cycle === 'every2' ? '격일' : '';
  }
  /* 오늘 화면에 보여 줄 칸 (주기가 맞는 날의 칸만) — v5.9 처방 종료일이 지나면 모두 꺼집니다 */
  function activeSlots(cfg, day) {
    var d0 = day || dayKey();
    /* v6.0 — 처방 종료일이 지났다고 조용히 멈추지 않습니다. 어르신·가족이 [중단]을 고른 날부터만 비웁니다.
       (예전: 종료일이 지나면 확인 없이 꺼져 새벽 약·알림이 소리 없이 사라졌습니다) */
    if (rxStopOf(cfg) && String(d0) >= rxStopOf(cfg)) return [];
    if (pausedOn(cfg, d0)) return [];   /* v6.3 입원·외박 기간 — 놓친 약으로 세지 않음 */
    return SLOT_DEF.filter(function (s) {
      return cfg.slots && cfg.slots[s.id] && cfg.slots[s.id].on && slotApplies(cfg, s.id, d0);
    });
  }
  /* v6.3 입원·외박 — 기간 안의 날은 "쉬는 날"로 봅니다 */
  function pauseOf(cfg) {
    var p = (cfg && cfg.pause) || {};
    var d = function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? String(x) : ''; };
    var from = d(p.from), to = d(p.to);
    return { on: !!p.on && !!from && !!to && to >= from, from: from, to: to, why: String(p.why || '') };
  }
  function pausedOn(cfg, day) {
    var p = pauseOf(cfg);
    return !!(p.on && day && day >= p.from && day <= p.to);
  }
  function pauseWhyLabel(w) {
    return w === 'hosp' ? '입원' : w === 'out' ? '외박·여행' : w === 'check' ? '건강검진' : '쉬는 기간';
  }

  /* 사진으로 찾는 약 — 효능 이름 빠른 칩 */
  var MED_CHIPS = ['변비약', '진통제', '위염약', '소화제', '감기약', '혈압약', '당뇨약', '수면제', '알레르기약', '연고'];

  var DISCLAIMER = '<b>안내</b> · 본 서비스는 가족과 돌봄 인력 간의 복약·일정 확인 기록용이며, 의학적 진단·처방을 대신하지 않습니다.';

  /* ---------------- 동기화 설정 ---------------- */
  var SUPA = {
    url: 'https://dvguhjohruxjlynysams.supabase.co',
    key: 'sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol',
    table: 'ansim_ping_rooms'
  };
  /* v5.0 웹 푸시 — VAPID 공개키(서버 시크릿의 비밀키와 짝) + Edge Function 주소 */
  var VAPID_PUBLIC = 'BBTuGRHeOyEq7yw0K3Pmsl0tha0uwI2AIlWKAuEStt3fzqwlogtJczezcJtjStwUtc0nD1scqwfVCzZfksO_6iI';
  var PUSH_FN = SUPA.url.replace(/\/$/, '') + '/functions/v1/ansim-push';
  var PW_KEY = 'ansim:webpush:';

  /* ---------------- v7.2 보호자 로그인 (Supabase Auth · 카카오 PKCE + 이메일 보조) ----------------
     - 어르신·요양보호사·로그인 안 하는 가족은 지금처럼 초대 링크(?room=…#k=…)로 그대로 씁니다.
     - 로그인한 방 소유자(owner)·guardian 은 모든 RPC 의 Authorization 에 사용자 JWT 를 실어
       서버 ansim_role() 이 멤버십으로 family 를 돌려줍니다. (anon 이면 예전과 똑같이 Bearer 공개키)
     - 세션은 localStorage 'ansim:auth' — supabase-js 없이 Auth REST 만 직접 부릅니다.
     - 카카오는 PKCE(?code=) 흐름만 씁니다. 앱이 URL 해시(#k=)를 쓰므로 implicit(#access_token=)은 금지. */
  var AUTH_KEY = 'ansim:auth';
  var AUTH_PKCE = 'ansim:auth:pkce';
  var AUTH_NEXT = 'ansim:authnext';
  function authBase() { return location.pathname.replace(/[^\/]*$/, ''); }
  function authCallbackUrl() { return location.origin + authBase() + 'auth/callback.html'; }
  function sha256B64u(str) {
    try {
      return sha256Hex(String(str)).then(function (hex) {
        var b = '';
        for (var i = 0; i < 64 && i + 1 < String(hex).length; i += 2) b += String.fromCharCode(parseInt(String(hex).substr(i, 2), 16));
        return btoa(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      }).catch(function () { return ''; });
    } catch (e) { return Promise.resolve(''); }
  }
  var Auth = {
    _refreshing: null,
    session: function () {
      try {
        var raw = lsGet(AUTH_KEY);
        if (!raw) return null;
        var s = JSON.parse(raw);
        if (!s || !s.access_token) return null;
        return s;
      } catch (e) { return null; }
    },
    save: function (s) { try { localStorage.setItem(AUTH_KEY, JSON.stringify(s)); } catch (e) {} },
    clear: function () { try { localStorage.removeItem(AUTH_KEY); } catch (e) {} },
    token: function () { var s = this.session(); return s ? String(s.access_token || '') : ''; },
    user: function () { var s = this.session(); return (s && s.user) || null; },
    isLoggedIn: function () { return !!this.token(); },
    label: function () {
      var u = this.user() || {};
      return String(u.email || u.name || (u.provider === 'kakao' ? '카카오 계정' : '내 계정'));
    },
    providerLabel: function () { var u = this.user() || {}; return u.provider === 'kakao' ? '카카오 로그인' : '이메일 로그인'; },
    /* 세션 기록 하나로 모으기 (토큰 응답·콜백과 같은 모양) */
    fromToken: function (d, old) {
      var u = (d && d.user) || {};
      var meta = u.user_metadata || {};
      var app = u.app_metadata || {};
      var prev = (old && old.user) || {};
      var now = Math.floor(Date.now() / 1000);
      return {
        access_token: String((d && d.access_token) || ''),
        refresh_token: String((d && d.refresh_token) || (old && old.refresh_token) || ''),
        expires_at: Number(d && d.expires_at) || (now + (Number(d && d.expires_in) || 3600)),
        user: {
          id: String(u.id || prev.id || ''),
          email: String(u.email || prev.email || ''),
          name: String(meta.name || meta.full_name || meta.nickname || prev.name || ''),
          provider: String(app.provider || prev.provider || 'kakao')
        },
        at: Date.now()
      };
    },
    /* 액세스 토큰이 곧 만료되면 미리 갱신 (부팅·화면 복귀 때) */
    fresh: async function () {
      var s = this.session();
      if (!s) return '';
      var now = Math.floor(Date.now() / 1000);
      if (s.expires_at && Number(s.expires_at) - now > 60) return String(s.access_token || '');
      var t = await this.refresh();
      return t || String(s.access_token || '');
    },
    refresh: function () {
      var self = this;
      if (this._refreshing) return this._refreshing;
      var s = this.session();
      if (!s || !s.refresh_token) return Promise.resolve('');
      this._refreshing = fetch(SUPA.url + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { apikey: SUPA.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: s.refresh_token })
      }).then(function (r) {
        return r.json().catch(function () { return null; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; });
      }).then(function (res) {
        if (!res.ok || !res.data || !res.data.access_token) { self.clear(); return ''; }
        var rec = self.fromToken(res.data, s);
        self.save(rec);
        return rec.access_token;
      }).catch(function () { return ''; }).then(function (t) { self._refreshing = null; return t; });
      return this._refreshing;
    },
    logout: async function () {
      var s = this.session();
      try {
        if (s && s.access_token) {
          await fetch(SUPA.url + '/auth/v1/logout', { method: 'POST', headers: { apikey: SUPA.key, Authorization: 'Bearer ' + s.access_token } });
        }
      } catch (e) {}
      this.clear();
      App.myRooms = null;
      this.broadcast('logout');
    },
    broadcast: function (type) {
      try {
        if (typeof BroadcastChannel !== 'undefined') { var bc = new BroadcastChannel('ansim-auth'); bc.postMessage({ type: type }); bc.close(); }
      } catch (e) {}
    },
    /* PKCE 시작 — 카카오 로그인 화면으로 이동. nextUrl 은 같은 사이트 안 주소(콜백이 검사해 복귀) */
    startKakao: async function (nextUrl) {
      var verifier = randToken(32) + randToken(32);
      var chal = await sha256B64u(verifier);
      if (!chal) { toast('이 브라우저에서는 로그인을 시작할 수 없어요 — 크롬·사파리로 열어 주세요', 4500); return false; }
      try { localStorage.setItem(AUTH_PKCE, verifier); } catch (e) {}
      try { sessionStorage.setItem(AUTH_NEXT, String(nextUrl || authBase())); } catch (e2) {}
      location.href = SUPA.url + '/auth/v1/authorize?provider=kakao' +
        '&redirect_to=' + encodeURIComponent(authCallbackUrl()) +
        '&code_challenge=' + encodeURIComponent(chal) + '&code_challenge_method=s256';
      return true;
    },
    /* 이메일+비밀번호 — 처음이면 가입, 이미 있으면 로그인 (Confirm email OFF 전제) */
    signInEmail: async function (email, pw) {
      email = String(email || '').trim().toLowerCase();
      pw = String(pw || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, msg: '이메일 주소를 확인해 주세요.' };
      if (pw.length < 8) return { ok: false, msg: '비밀번호는 8자 이상으로 정해 주세요.' };
      function post(path, body) {
        return fetch(SUPA.url + path, {
          method: 'POST',
          headers: { apikey: SUPA.key, 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        }).then(function (r) {
          return r.json().catch(function () { return null; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; });
        }).catch(function () { return { ok: false, status: 0, data: null }; });
      }
      var r1 = await post('/auth/v1/token?grant_type=password', { email: email, password: pw });
      if (r1.ok && r1.data && r1.data.access_token) {
        this.save(this.fromToken(r1.data, null));
        return { ok: true, signup: false };
      }
      if (r1.status === 0) return { ok: false, msg: '인터넷 연결을 확인해 주세요.' };
      if (r1.status === 429) return { ok: false, msg: '시도가 많아요. 잠시 뒤 다시 해 주세요.' };
      /* 로그인 실패 → 가입 시도. Confirm email OFF 라 새 계정이면 바로 세션이 옵니다. */
      var r2 = await post('/auth/v1/signup', { email: email, password: pw });
      if (r2.ok && r2.data && r2.data.access_token) {
        this.save(this.fromToken(r2.data, null));
        return { ok: true, signup: true };
      }
      var m2 = String((r2.data && (r2.data.error_description || r2.data.msg || r2.data.error_code || r2.data.error)) || '');
      if (r2.status === 429 || /rate|too many/i.test(m2)) return { ok: false, msg: '시도가 많아요. 잠시 뒤 다시 해 주세요.' };
      if (/weak|password/i.test(m2)) return { ok: false, msg: '비밀번호는 8자 이상으로 정해 주세요.' };
      if (/already|registered|exists/i.test(m2)) return { ok: false, msg: '이미 가입된 이메일이에요. 비밀번호를 확인하거나 카카오로 로그인해 주세요.' };
      return { ok: false, msg: '로그인하지 못했어요. 이미 가입했다면 비밀번호를 확인해 주세요(비밀번호 찾기는 아직 준비 중 — 카카오 로그인을 써 주세요).' };
    }
  };

  /* ---------------- v3.4 방 잠금 PIN ---------------- */
  var PIN_SESSION = 'ansim:unlocked:';
  function pinCfg(st) {
    var p = (st && st.cfg && st.cfg.pin) || {};
    return { on: !!p.on && !!p.h, h: String(p.h || ''), seniorFree: p.seniorFree !== false };
  }
  /* 4자리 화면 잠금용 짧은 해시 — 암호학적 보호가 아니라, 방 상태(config)에
     PIN 숫자가 그대로 보이지 않게 하는 정도입니다. (같은 방을 아는 사람은 우회 가능) */
  function pinHash(code) {
    var s = 'ansim-pin:' + Sync.room + ':' + String(code == null ? '' : code), h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  function pinUnlocked() {
    try { return sessionStorage.getItem(PIN_SESSION + Sync.room) === '1'; } catch (e) { return false; }
  }
  function pinSetUnlocked(on) {
    try {
      if (on) sessionStorage.setItem(PIN_SESSION + Sync.room, '1');
      else sessionStorage.removeItem(PIN_SESSION + Sync.room);
    } catch (e) {}
  }
  function pinNeeded(st) {
    if (Sync.room === DEMO_ROOM) return false;   /* v4.6 데모는 잠그지 않음 */
    var p = pinCfg(st);
    if (!p.on) return false;
    if (App.mode === 'senior' && p.seniorFree) return false;
    return !pinUnlocked();
  }

  /* ---------------- v3.5 이 기기 지문·얼굴인식(WebAuthn) ---------------- */
  /* 서버 없이, 이 기기에만 저장하는 편의 잠금 해제입니다.
     - 등록: navigator.credentials.create (플랫폼 인증기·userVerification 필수)
     - 해제: navigator.credentials.get — 통과하면 PIN과 같은 '이 기기 잠금 해제'로 처리
     - 저장: localStorage(방별) 에 자격 증명 rawId + 등록 당시 PIN 해시
       (PIN을 바꾸거나 잠금을 끄면 해시가 달라져 자동 무효 — 재등록 필요) */
  var BIO_KEY = 'ansim:bio:';
  function b64u(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(str) {
    var s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), b = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b;
  }
  function bioKey() { return BIO_KEY + Sync.room; }
  function bioRaw() {
    try { var raw = localStorage.getItem(bioKey()); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  function bioClear() { try { localStorage.removeItem(bioKey()); } catch (e) {} }
  function bioSupported() {
    return !!(window.PublicKeyCredential && navigator.credentials &&
      typeof navigator.credentials.create === 'function' && typeof navigator.credentials.get === 'function' &&
      typeof crypto !== 'undefined' && crypto.getRandomValues);
  }
  /* 등록 당시 PIN 해시와 지금 해시가 다르면(다른 기기에서 PIN을 바꿈) 자동 무효 */
  function bioReg(st) {
    var r = bioRaw();
    if (!r || !r.id) return null;
    var p = pinCfg(st || App.st);
    if (!p.on || String(r.h || '') !== p.h) { bioClear(); return null; }
    return r;
  }
  function bioCheck() {
    if (!bioSupported() || typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') {
      App.bioOk = false;
      return Promise.resolve(false);
    }
    return PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(function (ok) {
      App.bioOk = !!ok;
      return !!ok;
    }).catch(function () { App.bioOk = false; return false; });
  }
  function bioDeviceLabel() {
    var ua = navigator.userAgent || '';
    if (/iPhone|iPad|iPod/.test(ua)) return 'Face ID · Touch ID';
    if (/Android/.test(ua)) return '이 기기 지문·얼굴인식';
    if (/Macintosh/.test(ua)) return 'Touch ID';
    if (/Windows/.test(ua)) return 'Windows Hello';
    return '이 기기 지문·얼굴인식';
  }
  function bioRegister() {
    if (App.bioBusy) return;
    var p = pinCfg(App.st);
    if (!p.on) { toast('방 잠금 PIN을 먼저 켜 주세요'); return; }
    if (!bioSupported()) { toast('이 브라우저에서는 지문·얼굴인식을 쓸 수 없어요'); return; }
    var challenge = crypto.getRandomValues(new Uint8Array(32));
    var userId = crypto.getRandomValues(new Uint8Array(16));
    App.bioBusy = true;
    App.bioMsg = '';
    render();
    navigator.credentials.create({
      publicKey: {
        challenge: challenge,
        rp: { name: '안심핑' },
        user: {
          id: userId,
          name: 'ansim-' + Sync.room,
          displayName: String((App.st.cfg.elder || '어르신')) + ' 방'
        },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred'
        },
        timeout: 60000,
        attestation: 'none'
      }
    }).then(function (cred) {
      if (!cred || !cred.rawId) throw new Error('no-credential');
      try {
        localStorage.setItem(bioKey(), JSON.stringify({ id: b64u(cred.rawId), h: p.h, at: Date.now(), dev: bioDeviceLabel() }));
      } catch (e) { throw new Error('store-failed'); }
      App.bioTip = false;
      toast('이 기기에서 지문·얼굴인식으로 열 수 있어요');
    }).catch(function (e) {
      var n = e && e.name, m = String((e && e.message) || '');
      if (m === 'store-failed') toast('등록 정보를 이 기기에 저장하지 못했어요 — 저장 공간을 확인해 주세요');
      else if (n === 'NotAllowedError') toast('등록을 취소했어요 — 다시 눌러 주세요');
      else if (n === 'InvalidStateError') toast('이 기기는 이미 등록되어 있어요 — [등록 해제] 후 다시 등록해 주세요');
      else if (n === 'SecurityError') toast('보안 연결(https)에서만 등록할 수 있어요');
      else toast('등록하지 못했어요 — 폰의 지문·얼굴인식을 먼저 등록해 주세요');
    }).then(function () {
      App.bioBusy = false;
      render();
    });
  }
  function bioUnlock() {
    if (App.bioBusy) return;
    var rec = bioReg();
    if (!rec) { App.bioMsg = '이 기기 등록이 없어요 — 4자리 PIN으로 열어 주세요'; render(); return; }
    App.bioBusy = true;
    App.bioMsg = '';
    App.pinErr = false;
    /* 자동 팝업 대신 사용자가 누른 버튼에서 바로 호출 (사용자 동작 안에서 실행) */
    navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: unb64u(rec.id), transports: ['internal'] }],
        userVerification: 'required',
        timeout: 60000
      }
    }).then(function (cred) {
      if (!cred) throw new Error('no-credential');
      pinSetUnlocked(true);
      App.pinBuf = '';
      App.pinErr = false;
      App.bioMsg = '';
      App.bioTip = false;
      toast('지문·얼굴인식으로 열었어요');
    }).catch(function (e) {
      var n = e && e.name;
      App.bioMsg = n === 'NotAllowedError' ? '인증이 취소됐어요 — 다시 눌러 주세요'
        : n === 'SecurityError' ? '보안 연결(https)에서만 지문 인증을 쓸 수 있어요'
        : '지문·얼굴인식을 확인하지 못했어요 — PIN으로 열어 주세요';
    }).then(function () {
      App.bioBusy = false;
      render();
    });
  }

  /* ---------------- 상태 계산 ---------------- */
  function emptyDay() {
    return { slots: {}, prn: {}, mood: null, chips: [], memo: '', tasks: {}, handover: null, photos: {} };
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* v6.0 저사양 폰 — 같은 기록으로 여러 번 그릴 때 상태 계산을 한 번만 합니다.
     Sync.stateSeq 는 기록이 더해질 때마다 올라가므로 캐시가 어긋나지 않습니다. */
  var _deriveCache = { seq: -1, st: null };
  function derive(opsArr) {
    var seq = (typeof Sync !== 'undefined' && Sync && typeof Sync.stateSeq === 'number') ? Sync.stateSeq : -1;
    if (seq >= 0 && _deriveCache.st && _deriveCache.seq === seq) return _deriveCache.st;
    var st = freshState();
    /* v6.3 정렬 기준을 '기록한 시각'(rt)으로 — 지난 날짜를 나중에 고쳤을 때
       op.t 는 그 날의 약 시각이라 예전 기록보다 앞서 적용되어 **보완한 기록이 묻히던 문제**를 고쳤습니다.
       (rt 가 없는 예전 기록은 t 로 정렬 — 예전과 결과가 같습니다) */
    var list = opsArr.slice().sort(function (a, b) {
      return ((a.rt || a.t || 0) - (b.rt || b.t || 0)) || ((a.seq || 0) - (b.seq || 0)) || (String(a.id) < String(b.id) ? -1 : 1);
    });
    for (var i = 0; i < list.length; i++) {
      var op = list[i];
      /* v4.0 방 전체 초기화 — 이 시점 이전 기록은 화면·요약서에서 사라집니다 */
      if (op.k === 'purge') { st = freshState(); continue; }
      try { applyOp(st, op); } catch (e) { /* 손상된 항목은 건너뜀 */ }
      if (op.date && op.k !== 'config' && op.k !== 'sched' && !op.del && !op.edit) st.events.push(op);
    }
    /* v4.3 — 지운 혈압·혈당은 타임라인에서도 빠지게(일지 목록과 어긋나지 않게) */
    var vids = {};
    st.vitals.forEach(function (x) { vids[x.id] = 1; });
    st.events = st.events.filter(function (o) { return o.k !== 'vital' || vids[o.id]; });
    if (seq >= 0) { _deriveCache.seq = seq; _deriveCache.st = st; }
    return st;
  }

  function freshState() {
    return { cfg: clone(DEFAULT_CONFIG), days: {}, sched: [], events: [], meds: [], medTakes: {}, vitals: [], thanks: null, pouchLog: [], access: [], rxLog: [], drugs: [], drugLog: [] };
  }

  function dayOf(st, k) {
    if (!st.days[k]) st.days[k] = emptyDay();
    return st.days[k];
  }

  function applyOp(st, op) {
    var k = op.k;
    if (k === 'config') {
      var v = op.v || {};
      var c = Object.assign({}, st.cfg, v);
      if (v.slots) {
        var sl = clone(DEFAULT_CONFIG.slots);
        Object.keys(sl).forEach(function (sid) {
          sl[sid] = Object.assign({}, sl[sid], (st.cfg.slots && st.cfg.slots[sid]) || {}, (v.slots && v.slots[sid]) || {});
        });
        c.slots = sl;
      }
      if (Array.isArray(v.prn)) c.prn = clone(v.prn);
      c.pouch = Object.assign({}, DEFAULT_CONFIG.pouch, st.cfg.pouch || {}, v.pouch || {});
      c.vitals = Object.assign({}, DEFAULT_CONFIG.vitals, st.cfg.vitals || {}, v.vitals || {});
      c.selfcare = Object.assign({}, DEFAULT_CONFIG.selfcare, st.cfg.selfcare || {}, v.selfcare || {});
      c.pin = Object.assign({}, DEFAULT_CONFIG.pin, st.cfg.pin || {}, v.pin || {});
      c.push = Object.assign({}, DEFAULT_CONFIG.push, st.cfg.push || {}, v.push || {});
      /* v5.9 새 설정 묶음도 부분 저장이 되게 합칩니다 (하나만 바꿔도 나머지 유지) */
      c.care = Object.assign({}, DEFAULT_CONFIG.care, st.cfg.care || {}, v.care || {});
      c.rx = Object.assign({}, DEFAULT_CONFIG.rx, st.cfg.rx || {}, v.rx || {});
      c.invite = Object.assign({}, DEFAULT_CONFIG.invite, st.cfg.invite || {}, v.invite || {});
      c.alarm = clone(DEFAULT_CONFIG.alarm);
      Object.keys(c.alarm).forEach(function (sid) {
        var prev = (st.cfg.alarm && st.cfg.alarm[sid]) || {};
        c.alarm[sid] = Object.assign({}, DEFAULT_CONFIG.alarm[sid], prev);
      });
      if (v.alarm && typeof v.alarm === 'object') {
        Object.keys(v.alarm).forEach(function (sid) {
          if (!c.alarm[sid]) return;
          c.alarm[sid] = Object.assign({}, c.alarm[sid], v.alarm[sid] || {});
        });
      }
      st.cfg = c;
      return;
    }
    /* 사진으로 찾는 약: 정의/수정/삭제(mid 유지) */
    if (k === 'med') {
      var mx = -1;
      for (var mi = 0; mi < st.meds.length; mi++) if (st.meds[mi].mid === op.mid) mx = mi;
      if (op.v) {
        var prevMed = mx >= 0 ? st.meds[mx] : null;
        var mrec = Object.assign({ mid: op.mid, t: op.t }, prevMed || {}, op.v);
        /* 사진을 바꾸지 않은 수정은 앞 op의 사진을 그대로 씁니다 (사진 중복 누적 방지) */
        if (!op.v.photo && prevMed) mrec.photo = prevMed.photo;
        delete mrec.keepPhoto;
        if (mx >= 0) st.meds[mx] = mrec; else st.meds.push(mrec);
      } else if (mx >= 0) {
        st.meds.splice(mx, 1);
      }
      return;
    }
    /* v6.9 부모님 약 목록: 추가/수정/삭제 (did 유지) + 바뀐 내역 */
    if (k === 'drug') {
      if (!st.drugs) st.drugs = [];
      if (!st.drugLog) st.drugLog = [];
      var dgx = -1;
      for (var dgi = 0; dgi < st.drugs.length; dgi++) if (st.drugs[dgi].did === op.did) dgx = dgi;
      var prevDg = dgx >= 0 ? st.drugs[dgx] : null;
      var dgBy = String(op.by || ''), dgDv = String(op.dv || ''), dgT = op.t || 0;
      if (op.v && typeof op.v === 'object') {
        var drec = drugClean(op.v);
        if (!drec.name || !op.did) return;
        drec.did = String(op.did);
        drec.t = dgT;
        if (dgx >= 0) st.drugs[dgx] = drec; else st.drugs.push(drec);
        var dgDiff = prevDg ? drugDiff(prevDg, drec) : '';
        if (!prevDg || dgDiff) st.drugLog.push({ act: prevDg ? 'edit' : 'add', name: drec.name, hosp: drec.hosp, diff: dgDiff, t: dgT, by: dgBy, dv: dgDv });
      } else if (prevDg) {
        st.drugs.splice(dgx, 1);
        st.drugLog.push({ act: 'del', name: prevDg.name, hosp: prevDg.hosp, diff: '', t: dgT, by: dgBy, dv: dgDv });
      }
      if (st.drugLog.length > 60) st.drugLog = st.drugLog.slice(-60);
      return;
    }
    /* 사진 약 복용 기록: delta +1 쌓기 / -1 되돌리기 */
    if (k === 'medtake') {
      var mk0 = st.medTakes[op.mid] || [];
      if ((op.delta || 0) > 0) mk0.push(op.t || Date.now());
      else mk0.pop();
      st.medTakes[op.mid] = mk0;
      return;
    }
    /* 혈압·혈당 기록 */
    if (k === 'vital') {
      if (op.del) {
        st.vitals = st.vitals.filter(function (x) { return x.id !== op.ref; });
      } else if (op.edit) {
        /* v4.3 수정 — 같은 id의 기록을 새 값으로 바꿉니다(그래프·요약서·타임라인에 그대로 반영).
           원래 자리에 그대로 두고(순서 유지), 생성 op가 이 기기에서 먼저 정리됐으면 새로 넣습니다. */
        var ev = op.v || {};
        var at = -1;
        for (var vi = 0; vi < st.vitals.length; vi++) if (st.vitals[vi].id === op.edit) at = vi;
        if (ev.kind) {
          var nv = {
            id: op.edit, t: ev.t || op.t, kind: ev.kind, sys: ev.sys, dia: ev.dia,
            val: ev.val, when: ev.when, pulse: ev.pulse, memo: ev.memo, bf: !!ev.bf,
            ed: op.t          /* v5.6 언제 고쳤는지 — 목록에 '수정' 표시 */
          };
          if (at >= 0) st.vitals[at] = nv; else st.vitals.push(nv);
        } else if (at >= 0) {
          st.vitals.splice(at, 1);
        }
      } else {
        st.vitals.push({ id: op.id, t: op.t, kind: op.kind, sys: op.sys, dia: op.dia, val: op.val, when: op.when, pulse: op.pulse, memo: op.memo, bf: !!op.bf });
      }
      return;
    }
    if (k === 'sched') {
      st.sched = Array.isArray(op.v) ? clone(op.v) : [];
      return;
    }
    /* v3.4 자녀 → 요양보호사 원터치 감사 반응 (마지막 한 건만 유지) */
    if (k === 'thanks') {
      st.thanks = op.v ? { v: op.v, t: op.t || 0 } : null;
      return;
    }
    /* v3.6 지난 약봉투 이력 — 처방이 바뀔 때마다 한 줄씩 쌓입니다 */
    if (k === 'pouchlog') {
      if (op.v && op.v.id) {
        var dup = false;
        for (var pi = 0; pi < st.pouchLog.length; pi++) if (st.pouchLog[pi].id === op.v.id) dup = true;
        if (!dup) st.pouchLog.push(clone(op.v));
      }
      return;
    }
    if (k === 'reset') {
      var d0 = op.date;
      if (d0) st.days[d0] = emptyDay();
      return;
    }
    /* v5.9 누가 언제 이 방을 열었는지 — 최근 20건만 남깁니다 */
    if (k === 'access') {
      if (!st.access) st.access = [];
      var aBy = String(op.by || 'unknown'), aAt = op.at || op.t || 0;
      var lastA = st.access[st.access.length - 1];
      if (lastA && lastA.by === aBy && aAt - (lastA.at || 0) < 600000) return;   /* 10분 안 중복은 한 건 */
      st.access.push({ by: aBy, at: aAt, dev: String(op.dev || '').slice(0, 24) });
      if (st.access.length > 20) st.access = st.access.slice(-20);
      return;
    }
    /* v6.0 처방 확인 응답 이력 — 계속/중단/다시 시작을 남겨 나중에 설명할 수 있게 */
    if (k === 'rxnote') {
      if (!st.rxLog) st.rxLog = [];
      var rn = op.v || {};
      if (rn.act) st.rxLog.push({ act: String(rn.act).slice(0, 12), end: String(rn.end || ''), stop: String(rn.stop || ''), at: rn.at || op.t || 0, by: String(op.by || '') });
      if (st.rxLog.length > 40) st.rxLog = st.rxLog.slice(-40);   /* v6.1 중단 구간 계산용으로 40건 (화면은 최근 몇 건만) */
      return;
    }
    /* v5.1 먹은 약 사진 — 체크와 따로 저장해, 체크 전/후 어느 순서로 찍어도 됩니다 */
    if (k === 'slotphoto') {
      if (!op.date || !op.slot) return;
      var pday = dayOf(st, op.date);
      if (!pday.photos) pday.photos = {};
      if (op.ph) pday.photos[op.slot] = { t: op.t || Date.now(), ph: String(op.ph), by: String(op.by || '') };
      else delete pday.photos[op.slot];
      return;
    }
    if (!op.date) return;
    var day = dayOf(st, op.date);
    if (k === 'slot') {
      /* v4.7 — 못 먹음(skip)과 누가 기록했는지(by)를 함께 남깁니다 */
      var oldS = day.slots[op.slot];
      /* v5.9 동시 체크 — 다른 사람이 10분 안에 같은 칸을 먼저 기록했으면 '동시 기록' 표시를 남깁니다.
         (요양보호사·어르신이 같은 약을 함께 눌러 기록이 덮여도 서로 알 수 있게) */
      var cf = !!(op.v && oldS && oldS.by && op.by && oldS.by !== op.by && Math.abs((op.t || 0) - (oldS.t || 0)) < 600000);
      /* v5.9 지난 날짜 보완·정정 — 나중에 고친 기록에는 수정 시각과 고친 사람을 남깁니다 */
      var edited = !!(op.edit || (oldS && op.t && oldS.t && op.t - oldS.t > 60000));
      if (op.v === 'skip') day.slots[op.slot] = { t: op.t, p: (op.p == null ? null : op.p), bf: false, pt: (op.pt == null ? null : op.pt), skip: true, reason: String(op.reason || ''), by: String(op.by || ''), cf: cf, ed: edited ? (op.t || 0) : 0, eby: edited ? String(op.by || '') : '' };
      else if (op.v) day.slots[op.slot] = { t: op.t, p: (op.p == null ? null : op.p), bf: !!op.bf, pt: (op.pt == null ? null : op.pt), by: String(op.by || ''), cf: cf, ed: edited ? (op.t || 0) : 0, eby: edited ? String(op.by || '') : '', sv: op.sv || 0, early: !!op.early, em: !!op.em };   /* v7.0.3 이른 복용·빈속 배지 */
      else delete day.slots[op.slot];
    } else if (k === 'prn') {
      /* v6.5 대상 약은 m(옛 기록은 id) — id 는 기록마다 새로 만들어 두 번째 기록이 버려지지 않게 */
      var pk = op.m || op.id;
      var cur = day.prn[pk] || { n: 0, t: null, ts: [] };
      if (!cur.ts) cur.ts = [];
      cur.n = Math.max(0, cur.n + (op.delta || 0));
      /* v6.5 되돌리면 마지막 시각도 앞 기록으로 (취소한 시각이 남지 않게) */
      if (op.delta > 0) { cur.t = op.t; cur.ts.push(op.t); }
      else if (op.delta < 0) { cur.ts.pop(); cur.t = cur.ts.length ? cur.ts[cur.ts.length - 1] : (cur.n ? cur.t : null); }
      day.prn[pk] = cur;
    } else if (k === 'mood') {
      day.mood = op.v ? { v: op.v, t: op.t } : null;
    } else if (k === 'chips') {
      day.chips = Array.isArray(op.v) ? op.v.slice() : [];
    } else if (k === 'memo') {
      day.memo = op.v || '';
    } else if (k === 'task') {
      var tk = op.m || op.id;
      if (op.v) day.tasks[tk] = op.t;
      else delete day.tasks[tk];
    } else if (k === 'handover') {
      /* v3.6 요양보호사의 오늘의 인수인계 한 줄 */
      day.handover = op.v ? { v: String(op.v).slice(0, 80), t: op.t || 0 } : null;
    }
  }

  function slotLabel(id) {
    for (var i = 0; i < SLOT_DEF.length; i++) if (SLOT_DEF[i].id === id) return SLOT_DEF[i].label;
    return id;
  }

  /* ---------------- 약포지 번호(01/60) ---------------- */
  var SLOT_HOUR = { fast: 6, am: 8, lunch: 12, dinner: 18, bed: 20 };

  /* v4.7 — 약 시간은 기본 SLOT_HOUR 대신 설정의 알람 시각을 기준으로 씁니다.
     (설정에서 아침 8:30으로 바꿨는데 화면이 8:00 기준으로 판단하던 문제) */
  function slotHM(cfg, sid) {
    var def = SLOT_HOUR[sid] == null ? 8 : SLOT_HOUR[sid];
    var t = '';
    try { t = String(((cfg && cfg.alarm && cfg.alarm[sid]) || {}).time || ''); } catch (e) {}
    var m = /^(\d{1,2}):(\d{2})$/.exec(t);
    return m ? { h: clampInt(m[1], 0, 23, def), m: clampInt(m[2], 0, 59, 0) } : { h: def, m: 0 };
  }
  function slotStartMin(cfg, sid) { var hm = slotHM(cfg, sid); return hm.h * 60 + hm.m; }
  function slotClock(cfg, sid) { var hm = slotHM(cfg, sid); return pad(hm.h) + ':' + pad(hm.m); }
  function nowMins() { var d = kNow(); return d.getHours() * 60 + d.getMinutes(); }
  /* v4.7 지난 약 표시 — 지금 / 조금 지남 / N시간 지남 (요양보호사·자녀 화면) */
  function slotState(cfg, sid) {
    var diff = nowMins() - slotStartMin(cfg, sid);
    if (diff < -30) return { cls: '', text: '예정 ' + slotClock(cfg, sid) };
    if (diff < 30) return { cls: 'now', text: '지금' };
    if (diff < 60) return { cls: 'late', text: '조금 지남' };
    var h = Math.floor(diff / 60), m = diff % 60;
    return { cls: 'late', text: (h >= 1 ? h + '시간' + (m >= 30 ? ' ' + m + '분' : '') : m + '분') + ' 지남' };
  }

  /* ---------------- v7.0.7 지금 시각 기준 다음 복용 약 우선 노출 --------------
     밤 9시에 화면을 열면 이미 지난 점심약이 맨 위에 있고 지금 드실 밤약이 아래에 있던 불편(사용자 제보).
     · 아직 안 드셨고 시각이 지나지 않은 가장 가까운 칸을 맨 위로 (지금·다음 복용 약)
     · 그 뒤에 오늘 남은 칸(시간 순), 맨 아래에 이미 기록한 칸(시간 순)
     · 아직 안 드신 '지난(30분 넘게 지난)' 약이 하나라도 있으면 순서를 바꾸지 않습니다 —
       그 칸이 먼저 보여야 하고(붉은 '기록 없음'), 몰아 드시지 않게 하는 안내와도 어긋나지 않습니다
     · 지난 날짜는 그 날 시간 순서 그대로 (기록 확인용)
     기록·공유·알림·관리자 기능은 순서와 무관하게 그대로 동작합니다(같은 칸, 같은 data-v).
     return { list: 보여 줄 순서, moved: 맨 위로 올린 칸 id 또는 null } */
  function doseOrderNow(slots, cfg, day, dayRec) {
    var same = { list: slots || [], moved: null };
    if (!slots || slots.length < 2) return same;
    if (day && day !== dayKey()) return same;
    var recOf = function (id) { return (dayRec && dayRec.slots) ? dayRec.slots[id] : null; };
    var nowM = nowMins();
    var pending = slots.filter(function (s) { return !recOf(s.id); });
    if (!pending.length) return same;   /* 오늘 약을 모두 기록했으면 시간 순서 그대로 */
    /* 아직 안 드신 지난 약이 있으면 그 칸이 먼저 — 순서를 그대로 둡니다 */
    if (pending.some(function (s) { return nowM - slotStartMin(cfg, s.id) >= 30; })) return same;
    var next = pending[0];              /* 남은 칸 중 가장 가까운(가장 이른) 시간대 */
    if (slots[0].id === next.id) return same;   /* 이미 맨 위 */
    var rest = slots.filter(function (s) { return s.id !== next.id; });
    return {
      list: [next].concat(
        rest.filter(function (s) { return !recOf(s.id); }),   /* 오늘 남은 약 */
        rest.filter(function (s) { return !!recOf(s.id); })   /* 이미 기록한 약 */
      ),
      moved: next.id
    };
  }
  /* 맨 위로 올린 칸에 붙이는 이름 — 아직 시각 전이면 '다음 약', 시각이 되었으면 '지금 약' */
  function doseNowLabel(cfg, sid) {
    return slotStartMin(cfg, sid) <= nowMins() ? '지금 약' : '다음 약';
  }

  function clampInt(v, lo, hi, dflt) {
    var n = parseInt(v, 10);
    if (!isFinite(n)) return dflt;
    return Math.max(lo, Math.min(hi, n));
  }
  function padTo(n, total) {
    var w = Math.max(2, String(total).length);   /* v6.5 어르신 8-10 약포지가 9개 이하여도 '01/2'처럼 두 자리 (인쇄된 봉투 번호와 같게) */
    var s = String(n);
    while (s.length < w) s = '0' + s;
    return s;
  }
  function pouchNum(n, total) { return padTo(n, total) + ' / ' + total; }
  function pouchShort(n, total) { return padTo(n, total) + '/' + total; }
  function addDays(k, n) {
    var d = parseDay(k);
    d.setDate(d.getDate() + n);
    return dayKey(d);
  }
  function fmtKo(k) {
    var d = parseDay(k);
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + DOW[d.getDay()] + '요일';
  }

  function pouchCfg(st) {
    var p = (st.cfg && st.cfg.pouch) || {};
    var total = clampInt(p.total, 1, 999, 60);
    return {
      on: !!p.on, total: total, start: clampInt(p.start, 1, total, 1), at: p.at || 0,
      pack: /^(mixed|split|none)$/.test(p.pack || '') ? p.pack : 'mixed',
      memo: String(p.memo || '').slice(0, 40)
    };
  }
  /* v3.4 포장 타입 라벨 — 혼합 포장 / 아침·저녁 분리 포장 */
  var PACK_OPTS = [
    { v: 'mixed', label: '혼합 포장' },
    { v: 'split', label: '아침·저녁 분리 포장' },
    { v: 'none', label: '표시 안 함' }
  ];
  function pouchPackLabel(pack) {
    /* v6.5 '1일 3회' 고정 대신 켜진 복약 칸 수로 (4칸이면 1일 4회) */
    if (pack === 'mixed') {
      var cf = App.st && App.st.cfg;
      var n = cf ? SLOT_DEF.filter(function (s) { return cf.slots && cf.slots[s.id] && cf.slots[s.id].on; }).length : 0;
      return '혼합 포장' + (n ? ' · 1일 ' + n + '회' : '');
    }
    for (var i = 0; i < PACK_OPTS.length; i++) if (PACK_OPTS[i].v === pack) return PACK_OPTS[i].label;
    return '';
  }

  /* 체크된 약포지 번호를 세어 '다음에 드실 번호'를 계산합니다. */
  function pouchTrack(st) {
    var p = pouchCfg(st);
    var max = 0, firstDay = '', lastDay = '';
    Object.keys(st.days).forEach(function (k) {
      var slots = st.days[k].slots || {};
      Object.keys(slots).forEach(function (sid) {
        var r = slots[sid];
        if (r && r.p && (r.t || 0) >= p.at) {
          max = Math.max(max, r.p);
          if (!firstDay || k < firstDay) firstDay = k;
          if (!lastDay || k > lastDay) lastDay = k;
        }
      });
    });
    var next = max ? max + 1 : p.start;
    var empty = next > p.total;
    var remaining = empty ? 0 : Math.max(0, p.total - next + 1);
    /* v6.5 격일은 하루 0.5포, 주 1회는 (요일 수 / 7)포로 더해 남은 일수가 길게 나오지 않게 */
    var perDayF = 0;
    SLOT_DEF.forEach(function (s) {
      if (!(st.cfg.slots && st.cfg.slots[s.id] && st.cfg.slots[s.id].on)) return;
      var sc = slotCycleCfg(st.cfg, s.id);
      perDayF += sc.cycle === 'every2' ? 0.5 : sc.cycle === 'weekly' ? ((sc.dow || []).length || 1) / 7 : 1;
    });
    if (!perDayF) perDayF = 1;
    var perDay = Math.max(1, Math.round(perDayF));
    return {
      cfg: p, max: max, next: next, empty: empty, remaining: remaining,
      perDay: perDay, daysLeft: Math.ceil(remaining / perDayF),
      done: max ? Math.max(0, max - p.start + 1) : 0,
      firstDay: firstDay, lastDay: lastDay
    };
  }

  /* v7.0.8 오늘 드실 약을 모두 기록했는지 (못 먹음으로 남긴 칸 포함) */
  function pouchTodayDone(st) {
    var tk = dayKey(), td = st.days[tk] || emptyDay();
    var en = activeSlots(st.cfg, tk);
    if (!en.length) return false;
    return en.every(function (s) { return !!td.slots[s.id]; });
  }
  /* v7.0.8 — 내일 첫 약의 약포지 번호.
     tr.next 는 '오늘 드실 다음 포'라서, 오늘 남은 포(아직 기록 없는 칸 · 못 먹음으로 남은 칸)를
     세지 않고 그대로 쓰면 내일 첫 약이 오늘 포 번호(예: 02번)로 보입니다.
     오늘 남은 포 수를 더해 '내일 처음 열 포' 번호를 냅니다. 남은 포가 없으면 tr.next 그대로. */
  function pouchTomorrow(st) {
    var tr = pouchTrack(st);
    if (tr.empty) return null;
    var tk = dayKey(), td = st.days[tk] || emptyDay();
    var left = 0;
    activeSlots(st.cfg, tk).forEach(function (s) {
      var r = td.slots[s.id];
      if (!r) { left++; return; }              /* 아직 기록이 없는 오늘 칸 = 오늘 쓸 포 */
      if (r.skip && !r.p) left++;              /* '못 먹음 · 번호 그대로'로 남긴 칸 = 오늘 포가 안 쓰인 채 남음 */
    });
    var n = tr.next + left;
    return n > tr.cfg.total ? null : n;        /* 이번 봉투의 마지막 포를 넘으면 번호를 말하지 않음 */
  }

  /* v7.1.0 — 오늘 아직 기록이 없는 칸에 붙일 '예정 약포지 번호'.
     아침 07/60 · 점심 08/60 을 기록했으면 저녁 09/60 · 취침전 10/60 처럼 시각 순서대로 이어집니다.
     '못 먹음 · 번호 그대로'(p 없음) 칸도 오늘 쓸 포로 세므로, 마지막 예정 번호 + 1 = pouchTomorrow 와
     항상 같은 규칙이 됩니다. 이미 기록에 붙은 번호는 건너뜁니다. */
  function pouchPlanToday(st) {
    var out = {};
    var p = pouchCfg(st);
    if (!p.on) return out;
    var tr = pouchTrack(st);
    if (tr.empty) return out;
    var tk = dayKey(), td = st.days[tk] || emptyDay();
    /* 오늘 기록에 이미 붙은 번호는 다시 쓰지 않습니다 (칸 번호와 기록 번호가 겹치지 않게) */
    var used = {};
    Object.keys(td.slots || {}).forEach(function (id) { var r = td.slots[id]; if (r && r.p) used[r.p] = 1; });
    var n = tr.next;
    activeSlots(st.cfg, tk).forEach(function (s) {
      var r = td.slots[s.id];
      if (r && (!r.skip || r.p)) return;   /* 기록도 있고 번호도 있는 칸은 그 번호 그대로 */
      while (used[n]) n++;
      if (n > p.total) return;
      out[s.id] = n;
      n++;
    });
    return out;
  }

  /* ---------------- 사진으로 찾는 약 · 월간 복용 횟수 ---------------- */
  function monthKeyOf(ts) {
    var d = kd(ts);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1);
  }
  function findMed(st, mid) {
    for (var i = 0; i < st.meds.length; i++) if (st.meds[i].mid === mid) return st.meds[i];
    return null;
  }
  /* v3.6 필요시(PRN) 복용 약 표시 */
  function medTag(m) { return m && m.prn ? ' <span class="med-tag">필요시</span>' : ''; }
  function medStats(st, mid, day) {
    var list = st.medTakes[mid] || [];
    var dk = day || dayKey();
    var now = Date.now();
    var mk = monthKeyOf(now);
    var pm = new Date();
    pm.setDate(1);
    pm.setMonth(pm.getMonth() - 1);
    var pk = monthKeyOf(pm.getTime());
    var cut = now - 30 * 864e5;
    var s = { today: 0, month: 0, prev: 0, d30: 0, total: list.length, last: 0 };
    list.forEach(function (ts) {
      if (dayKey(kd(ts)) === dk) s.today++;
      var k = monthKeyOf(ts);
      if (k === mk) s.month++; else if (k === pk) s.prev++;
      if (ts >= cut) s.d30++;
      if (ts > s.last) s.last = ts;
    });
    return s;
  }
  /* 이번 달 정규 복약(아침·점심·저녁·취침전) 체크 횟수 */
  function slotMonthCount(st) {
    var mk = monthKeyOf(Date.now());
    var n = 0;
    Object.keys(st.days).forEach(function (k) {
      if (k.slice(0, 7) !== mk) return;
      var sl = st.days[k].slots || {};
      n += Object.keys(sl).filter(function (id) { return sl[id] && !sl[id].skip; }).length;   /* v6.2 '못 먹음'은 복약 횟수에서 뺌 */
    });
    return n;
  }
  function monthSummary(st) {
    var out = [];
    st.meds.forEach(function (m) {
      var s = medStats(st, m.mid);
      if (s.month) out.push(esc(m.label) + ' ' + s.month + '회');
    });
    return out.join(' · ');
  }
  function vitalsSorted(st) {
    return st.vitals.slice().sort(function (a, b) { return (b.t || 0) - (a.t || 0); });
  }
  function vitalText(x) {
    return x.kind === 'bp' ? x.sys + ' / ' + x.dia : String(x.val);
  }
  function vitalUnit(x) {
    return x.kind === 'bp'
      ? 'mmHg · 혈압' + (x.pulse ? ' · 맥박 ' + x.pulse : '')
      : 'mg/dL · 혈당' + (x.when ? ' (' + x.when + ')' : '');
  }
  function vitalIco(x) { return x.kind === 'bp' ? '🩺' : '🩸'; }
  function nowHM() { var d = kNow(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  /* 그 날짜에 잰 혈압·혈당 — 최근 시각이 위 */
  function vitalRecsOfDay(st, day) {
    return st.vitals.filter(function (x) { return x.t && dayKey(kd(x.t)) === day; })
      .sort(function (a, b) { return (b.t || 0) - (a.t || 0); });
  }
  /* 이 기기 기준으로 그 기록을 적은/고친 시각을 보여 줄 때 쓰는 날짜 */
  function vitalDay(x) { return x.t ? dayKey(kd(x.t)) : dayKey(); }

  /* 지금 시간대에 해당하는 복약 칸 — v4.7: 첫 약 시간 30분 전보다 이르면 null
     (새벽 2시에 "지금 드실 아침약"이 뜨고, 누르면 아침약이 02:15로 기록되던 문제) */
  function pickWindowSlot(enabled, cfg) {
    if (!enabled.length) return null;
    var min = nowMins();
    var best = null;
    /* v6.5 어르신 T4 — 요양보호사 화면의 '지금'(약 시간 30분 전부터)과 같게: 모든 칸을 30분 전부터 지금 약으로 */
    enabled.forEach(function (s) {
      if (slotStartMin(cfg, s.id) - 30 <= min) best = s;
    });
    return best;
  }
  /* v6.5 어르신 T6 — 자정을 넘긴 새벽(03:00 전)에는 어제 마지막 약을 아직 기록할 수 있게 */
  var SR_YDAY_UNTIL = 180;

  /* 어르신 초간단 화면의 상태 */
  function seniorView(st) {
    var today = dayKey();
    var d = st.days[today] || emptyDay();
    var cfg = st.cfg;
    var enabled = activeSlots(cfg, today);
    var tr = pouchTrack(st);
    var win = pickWindowSlot(enabled, cfg);
    var pending = enabled.filter(function (s) { return !d.slots[s.id]; });
    var due = pending[0] || null;
    var winTaken = !!(win && d.slots[win.id]);
    var v = {
      day: d, dk: today, enabled: enabled, win: win, tr: tr, take: null, missed: false, already: null, next: null,
      allDone: false, before: false, first: enabled[0] || null, yday: false, missedList: []
    };
    var seq = tr.cfg.on && !tr.empty;   /* 약포지 번호를 쓰면 번호 순서대로 */
    /* v6.5 어르신 4-02 — '다음 약'은 지금 이후에 시작하는 아직 안 드신 칸만 (놓친 아침약을 '다음'이라 하지 않게) */
    var nowM = nowMins();
    var futureNext = function () {
      for (var i = 0; i < pending.length; i++) if (slotStartMin(cfg, pending[i].id) - 30 > nowM) return pending[i];
      return null;
    };

    if (!win) {
      /* v6.5 어르신 T6 — 새벽 3시 전이면 어제 마지막 약(아직 기록 없음)을 기록할 수 있게 */
      if (nowM < SR_YDAY_UNTIL) {
        var yk = addDays(today, -1), yd = st.days[yk] || emptyDay();
        var yen = activeSlots(cfg, yk);
        var yl = yen.length ? yen[yen.length - 1] : null;
        if (yl && !yd.slots[yl.id] && slotStartMin(cfg, yl.id) >= 17 * 60) {
          v.take = yl; v.yday = true; v.dk = yk; v.day = yd;
          return v;
        }
      }
      /* v4.7 이른 새벽·아침 — 첫 약 시간 전에는 기록 버튼을 띄우지 않습니다 */
      if (due) { v.before = true; v.first = due; } else { v.allDone = true; }
      return v;
    }
    var winStart = slotStartMin(cfg, win.id);
    /* v6.5 어르신 4-02·4-03 — 지금 약보다 앞선데 아직 기록이 없는 칸 = 놓친 약 (약포지 여부와 상관없이) */
    v.missedList = pending.filter(function (s) { return slotStartMin(cfg, s.id) < winStart; });

    if (seq) {
      /* 약포지 번호가 있는 집: 가장 앞선 '아직 안 드신 포' = 다음 번호
         (v6.5 어르신 4-05 — 놓친 포는 큰 버튼을 눌러도 바로 기록하지 않고 한 번 더 묻습니다) */
      if (due && slotStartMin(cfg, due.id) <= winStart) {
        v.take = due;
        v.missed = slotStartMin(cfg, due.id) < winStart;
      } else if (due) {
        v.already = win;
        v.next = futureNext();
      } else {
        v.allDone = true;
      }
    } else {
      /* 약포지 번호가 없는 집: 지금 시간대 약을 먼저 — 놓친 약은 따로 알려 줍니다 */
      if (!winTaken) {
        v.take = win;
      } else if (due) {
        v.already = win;
        v.next = futureNext();
      } else {
        v.allDone = true;
      }
    }
    return v;
  }
  /* v6.5 어르신 2-21 — '저녁 19:00' 대신 '저녁 7시'처럼 읽히게 */
  function koClock(cfg, sid) {
    var hm = slotHM(cfg, sid);
    var h = hm.h % 12 || 12;
    var ko = h + '시' + (hm.m ? ' ' + hm.m + '분' : '');
    /* v7.0.3 P2(c) 자정~새벽 4시는 '아침 12시 30분'처럼 잘못 읽혀서 '밤 12시 30분(00:30)'으로 */
    if (hm.h < 5) return (hm.h === 0 ? '밤 ' : '새벽 ') + ko + '(' + slotClock(cfg, sid) + ')';
    return ko;
  }
  /* 칸 이름과 시각 사이 — 밤·새벽 시각이면 '아침 · 밤 12시 30분'처럼 띄워 한 낱말로 안 읽히게 */
  function koSep(cfg, sid) { return slotHM(cfg, sid).h < 5 ? ' · ' : ' '; }
  function schedIco(t) {
    return t === 'bath' ? '🛁' : t === 'hospital' ? '🏥'
      : t === 'family' ? '👨‍👩‍👧‍👦' : t === 'birthday' ? '🎂' : '📌';
  }
  /* 일정 종류 — 선택 목록·기본 이름 (v3.3: 가족모임·생일행사 추가) */
  var SCHED_TYPES = [
    { v: 'bath', label: '🛁 방문목욕', title: '방문목욕' },
    { v: 'hospital', label: '🏥 병원 방문', title: '병원 방문' },
    { v: 'family', label: '👨‍👩‍👧‍👦 가족모임', title: '가족모임' },
    { v: 'birthday', label: '🎂 생일·행사', title: '생일·행사' },
    { v: 'etc', label: '📌 기타', title: '일정' }
  ];
  function schedTypeInfo(t) {
    for (var i = 0; i < SCHED_TYPES.length; i++) if (SCHED_TYPES[i].v === t) return SCHED_TYPES[i];
    return SCHED_TYPES[SCHED_TYPES.length - 1];
  }

  function eventLabel(op, st) {
    if (op.k === 'slot') {
      if (op.v === 'skip') return slotLabel(op.slot) + ' 약 못 먹음' + (op.reason ? ' (' + op.reason + ')' : '');
      /* v6.5.3 작심 실사용 10 — 예정보다 2시간 넘게 늦은 기록은 그렇게 남김 */
      var lateTxt = '';
      try {
        if (op.v && op.t && !op.bf && st.cfg.slots[op.slot]) {
          var lt = kd(op.t), lm = lt.getHours() * 60 + lt.getMinutes();
          var sameDay = !op.date || dayKey(lt) === op.date;
          if (!sameDay || lm - slotStartMin(st.cfg, op.slot) >= 120) lateTxt = ' · 늦게 기록 (예정 ' + slotClock(st.cfg, op.slot) + ')';
        }
      } catch (e) { lateTxt = ''; }
      return slotLabel(op.slot) + ' 약 ' + (op.v ? '복용 완료' + (op.p ? ' (' + pouchShort(op.p, op.pt || pouchCfg(st).total) + ')' : '') + (op.em ? ' · 빈속에 드심' : '') + (op.early ? ' · 이른 복용 (예정 ' + slotClock(st.cfg, op.slot) + ')' : '') + lateTxt : '체크 취소');
    }
    if (op.k === 'prn') {
      var nm = '필요시 약';
      (st.cfg.prn || []).forEach(function (p) { if (p.id === (op.m || op.id)) nm = p.label; });
      return nm + ' ' + (op.delta > 0 ? '복용 기록' : '기록 취소');
    }
    if (op.k === 'rxnote') {   /* v6.5 자녀 4-20 처방 응답 기록에 이름을 붙임 */
      var rv = String((op.v && (op.v.a || op.v.act || op.v.v)) || op.a || op.act || '');
      return '처방 확인' + (/stop/.test(rv) ? ' · 복약 중단' : /extend/.test(rv) ? ' · 한 달 더' : /cont/.test(rv) ? ' · 계속 먹어요' : /resume/.test(rv) ? ' · 다시 시작' : '') + (op.by ? ' (' + roleName(op.by) + ')' : '');
    }
    if (op.k === 'mood') {
      var m = null;
      MOODS.forEach(function (x) { if (x.v === op.v) m = x; });
      return '오늘 컨디션: ' + (m ? m.label : op.v);
    }
    if (op.k === 'chips') return '메모 표시: ' + (op.v || []).join(', ');
    if (op.k === 'memo') return '메모: ' + (op.v || '');
    if (op.k === 'drug') {
      return '약 목록 ' + (op.v ? '저장: ' + String((op.v && op.v.name) || '') : '에서 지움') + (op.by ? ' (' + roleName(op.by) + ')' : '');
    }
    if (op.k === 'medtake') {
      var mv = findMed(st, op.mid);
      return (mv ? mv.label : '약') + (mv && mv.prn ? ' (필요시)' : '') + (op.delta > 0 ? ' 복용 기록' : ' 복용 기록 취소');
    }
    if (op.k === 'vital') {
      if (op.kind === 'bp') return '혈압 ' + op.sys + '/' + op.dia + ' 기록';
      return '혈당 ' + op.val + ' 기록' + (op.when ? ' (' + op.when + ')' : '');
    }
    if (op.k === 'task') {
      var title = '일정';
      (st.sched || []).forEach(function (s) { if (s.id === (op.m || op.id)) title = s.title; });
      return title + ' ' + (op.v ? '완료 체크' : '체크 취소');
    }
    if (op.k === 'handover') return '인수인계: ' + (op.v || '지움');
    if (op.k === 'slotphoto') return slotLabel(op.slot) + ' 약 사진 ' + (op.ph ? '추가' : '지움');
    return '기록';
  }

  /* ---------------- v3.2 알람 (복약 · 일정) ---------------- */
  var ALARM_WHEN = [
    { v: 'morning', label: '당일 오전 8시', body: '오늘 일정이 있어요' },
    { v: '1h', label: '1시간 전', body: '1시간 뒤 일정이에요' },
    { v: 'prev', label: '전날 저녁 8시', body: '내일 일정이 있어요' }
  ];
  function alarmWhen(v) {
    for (var i = 0; i < ALARM_WHEN.length; i++) if (ALARM_WHEN[i].v === v) return ALARM_WHEN[i];
    return ALARM_WHEN[1];
  }
  function alarmCfg(st) {
    var a = (st && st.cfg && st.cfg.alarm) || {};
    var out = {};
    SLOT_DEF.forEach(function (s) {
      var d = DEFAULT_CONFIG.alarm[s.id];
      var cur = a[s.id] || {};
      out[s.id] = {
        on: cur.on == null ? d.on : !!cur.on,
        time: /^\d{1,2}:\d{2}$/.test(String(cur.time || '')) ? String(cur.time) : d.time
      };
    });
    return out;
  }
  function schedAlarmOn(s) { return !!(s && s.alarm && s.alarm.on); }
  /* 일정 알람이 울려야 할 시각 (없으면 null) */
  function schedAlarmAt(s) {
    if (!schedAlarmOn(s) || !s.date) return null;
    var w = alarmWhen(s.alarm.when).v;
    var d = parseDay(s.date);
    var hm = String(s.time || '10:00').split(':');
    var hh = clampInt(hm[0], 0, 23, 10), mm = clampInt(hm[1], 0, 59, 0);
    if (w === 'morning') { d.setHours(8, 0, 0, 0); }
    else if (w === 'prev') { d.setDate(d.getDate() - 1); d.setHours(20, 0, 0, 0); }
    else { d.setHours(hh, mm, 0, 0); d = new Date(d.getTime() - 3600 * 1000); }
    return d;
  }

  /* 브라우저 알림 — 앱을 열어 둔 동안 복약·일정 시각에 울립니다 */
  var Alarm = {
    can: function () { return typeof Notification !== 'undefined' && !(App.ios && !App.standalone); },
    perm: function () { return this.can() ? Notification.permission : 'unsupported'; },
    permText: function () {
      var p = this.perm();
      return p === 'granted' ? '켜짐' : p === 'denied' ? '차단됨' : p === 'unsupported' ? '지원 안 함' : '꺼짐';
    },
    firedKey: function () { return 'ansimping:fired:' + Sync.room + ':' + dayKey(); },
    load: function () {
      try { return JSON.parse(localStorage.getItem(this.firedKey()) || '{}') || {}; } catch (e) { return {}; }
    },
    mark: function (k) {
      var f = this.load();
      f[k] = 1;
      try { localStorage.setItem(this.firedKey(), JSON.stringify(f)); } catch (e) {}
    },
    ask: function () {
      var self = this;
      if (App.ios && !App.standalone) {
        toast('아이폰은 홈 화면에 추가한 뒤에만 알림이 와요 — 지금은 [캘린더에 저장]을 써 주세요');
        return;
      }
      if (!this.can()) { toast('이 브라우저는 알림을 지원하지 않아요. [캘린더에 저장]을 쓰세요'); return; }
      if (this.perm() === 'granted') { toast('브라우저 알림이 이미 켜져 있어요'); return; }
      if (this.perm() === 'denied') { toast('브라우저 설정에서 이 사이트 알림을 허용해 주세요'); return; }
      try {
        var p = Notification.requestPermission(function (r) { self.afterAsk(r); });
        if (p && p.then) p.then(function (r) { self.afterAsk(r); });
      } catch (e) { toast('알림 권한을 켜지 못했어요'); }
    },
    afterAsk: function (r) {
      toast(r === 'granted' ? '🔔 알람을 켰어요 — 앱을 열어 두면 시각에 알려 드려요' : '알림 권한이 아직 꺼져 있어요');
      render();
    },
    show: function (title, body, tag, again) {
      if (this.perm() !== 'granted') return false;
      var hard = lsGet(devKey('hard')) === '1';
      /* v6.1 안드로이드 크롬은 new Notification() 을 막습니다(Illegal constructor) —
         서비스 워커의 showNotification 을 먼저 쓰고, 안 되면 예전 방식으로 */
      var opt = {
        body: body, tag: tag, icon: 'icon-192.png', badge: 'icon-192.png',
        requireInteraction: hard, silent: false, renotify: !!(again && tag),
        vibrate: hard ? [600, 200, 600, 200, 600] : [300, 120, 300],
        data: { focus: true, url: './?room=' + encodeURIComponent(Sync.room || '') }
      };
      var vib = function () { if (hard) { try { navigator.vibrate && navigator.vibrate([600, 200, 600, 200, 600]); } catch (e) {} } };
      var legacy = function () {
        try {
          var o2 = Object.assign({}, opt); delete o2.vibrate; delete o2.badge; delete o2.renotify;
          new Notification(title, o2);
          return true;
        } catch (e) { return false; }
      };
      if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        try {
          navigator.serviceWorker.ready.then(function (reg) { return reg.showNotification(title, opt); })
            .catch(function () { legacy(); });
          vib();
          return true;
        } catch (e) {}
      }
      if (legacy()) { vib(); return true; }
      return false;
    },
    /* v6.0 알람 3회 반복 — 같은 알림을 짧은 간격으로 다시 보여 줍니다 */
    repeat: function (title, body, tag, n) {
      var self = this;
      var times = clampInt(n, 1, 3, 1);
      for (var i = 1; i < times; i++) {
        (function (k) {
          setTimeout(function () {
            /* v6.1 그 사이에 체크했으면 더 울리지 않습니다 · 같은 tag 는 renotify 로 다시 울림 */
            var st2 = App.st, sid = String(tag || '').split('|')[2];
            var d2 = st2 && st2.days[dayKey()];
            if (sid && d2 && d2.slots && d2.slots[sid]) return;
            self.show(title, body, tag, true);
            try { navigator.vibrate && navigator.vibrate(400); } catch (e) {}
          }, k * 9000);
        })(i);
      }
    },
    check: function (st) {
      if (!st) return;
      /* v5.9 조용한 시간(밤 10시~아침 7시)에는 가족·요양보호사 폰 알람을 울리지 않습니다.
         v5.9.1 어르신 본인 폰의 약·일정 알람은 직접 정한 시각이므로 조용한 시간에도 울립니다
         (기본 아침 공복 약 06:30, 늦은 취침 전 약이 막히던 문제) */
      if (App.mode !== 'senior' && quietNow(st.cfg)) return;
      if (this.perm() !== 'granted') return;
      var self = this;
      var now = Date.now();
      var fired = this.load();
      var today = dayKey();
      var d = st.days[today] || emptyDay();
      var ac = alarmCfg(st);
      /* 1) 약 먹는 알람 — 시각이 지난 뒤 20분 안에 한 번 */
      /* v6.1 [복약 중단]을 고른 날부터는 이 폰의 약 알람도 멈춥니다 (v6.0 은 서버만 멈추고 폰 알람은 계속 울림) */
      var stopD = rxStopOf(st.cfg);
      if (!(stopD && today >= stopD)) SLOT_DEF.forEach(function (s) {
        var c = ac[s.id];
        if (!c.on || !(st.cfg.slots[s.id] && st.cfg.slots[s.id].on)) return;
        if (!slotApplies(st.cfg, s.id, today)) return;   /* 격일·주 1회는 그날만 */
        if (d.slots[s.id]) return;
        var hm = c.time.split(':');
        var at = new Date();
        at.setHours(clampInt(hm[0], 0, 23, 8), clampInt(hm[1], 0, 59, 0), 0, 0);
        var key = 'med|' + today + '|' + s.id + '|' + c.time;
        var diff = now - at.getTime();
        /* v6.1 후속 알람 — 30~45분이 지나도 기록이 없으면 어르신 폰에서 한 번만 더.
           (v6.0 은 이 검사가 '20분 지나면 return' 뒤에 있어서 한 번도 울리지 않았습니다) */
        var c2 = careCfg(st.cfg);
        var fkey = 'medfu|' + today + '|' + s.id;
        if (App.mode === 'senior' && c2.followUp && fired[key] && !fired[fkey] && diff >= 30 * 60 * 1000 && diff <= 45 * 60 * 1000) {
          if (self.show('💊 ' + s.label + ' 약 아직 안 드셨어요', '아직 안 드셨으면 지금 드세요 · 이미 드셨거나 헷갈리면 약사에게 먼저 물어보세요', fkey, true)) self.mark(fkey);
          return;
        }
        if (fired[key]) return;
        if (diff < 0 || diff > 20 * 60 * 1000) return;
        var meal = (st.cfg.slots[s.id] && st.cfg.slots[s.id].meal) || '';
        /* v6.2 잠금 화면 알람에도 '성함 숨기기'(push.noname, 요양보호사 폰은 hideCareName)를 따릅니다 */
        var almWho = ((st.cfg.push && st.cfg.push.noname) || (App.mode === 'caregiver' && c2.hideCareName)) ? '어르신' : whoOf(st);
        if (self.show('💊 ' + s.label + ' 약 드실 시간이에요', almWho + ' · ' + c.time + (meal ? ' · ' + meal : ''), key)) {
          self.mark(key);
          /* v6.0 같은 알람을 정한 횟수만큼 더 (기본 2회) */
          if (App.mode === 'senior') self.repeat('💊 ' + s.label + ' 약 드실 시간이에요', almWho + ' · ' + c.time, key, careCfg(st.cfg).repeat);
        }
      });
      /* 2) 일정 알람 — 30분 안에 한 번 (v5.9 반복 일정은 오늘·내일 발생분도 확인) */
      (st.sched || []).forEach(function (s) {
        var days = [s.date];
        if (schedRepOf(s) !== 'none') {
          [dayKey(), addDays(dayKey(), 1)].forEach(function (k) {
            if (k !== s.date && schedOccursOn(s, k)) days.push(k);
          });
        }
        days.forEach(function (occDate) {
          var at = schedAlarmAt(Object.assign({}, s, { date: occDate }));
          if (!at) return;
          var key = 'sch|' + s.id + '|' + occDate + '|' + (s.alarm.when || '') + '|' + (s.time || '');
          if (fired[key]) return;
          var diff = now - at.getTime();
          if (diff < 0 || diff > 30 * 60 * 1000) return;
          if (self.show(schedIco(s.type) + ' ' + s.title + (s.time ? ' ' + s.time : ''), fmtDay(occDate) + ' · ' + alarmWhen(s.alarm.when).body, key)) self.mark(key);
        });
      });
    }
  };

  /* v6.0 보기 전용 링크에서도 되는 동작 (보기·이동만) */
  var VIEW_OK = {
    /* v6.1 share·share-link 제외 — 공유 창이 요양보호사(쓰기 가능) 링크를 그대로 보여 줘 보기 전용을 우회할 수 있었습니다.
       vtrend → 실제 이름 vtrend-mode, 읽기 전용 동작(더 보기·날짜 고르기·요약 열기·안내 닫기) 추가 */
    tab: 1, 'day-move': 1, 'day-go': 1, 'day-pick': 1, 'day-pick-apply': 1,
    'photo-view': 1, 'photo-close': 1, 'close-sheet': 1, 'sync-help': 1, 'set-jump': 1,
    'view-off': 1, rooms: 1, 'open-room': 1, 'room-forget': 1, 'vtrend-mode': 1, worklog: 1,
    'worklog-mode': 1, 'worklog-print': 1, 'worklog-csv': 1, 'goto-today': 1,
    'ev-more': 1, 'report-open': 1, 'guide-ok': 1, 'proud-close': 1,
    /* v6.2 새 기기에서 보기 전용 링크를 열면 동의·PIN 잠금·안내 띠 버튼이 막혀 앱을 못 쓰던 문제 */
    'cs-ok': 1, 'vbar-ok': 1, 'consent-view': 1, 'cs-cancel': 1, 'cs-more': 1, 'pin-key': 1, 'pin-del': 1, 'bio-unlock': 1, 'pin-forgot': 1,
    'sw-refresh': 1, 'sw-off': 1, 'inapp-off': 1, 'skew-off': 1, 'stale-off': 1, 'open-browser': 1,
    /* v6.4 1:1 오류 문의 — 보기 전용으로 링크를 받은 사람도 오류를 알릴 수 있게 */
    'support-open': 1, 'sup-cat': 1, 'sup-photo-del': 1, 'sup-send': 1, 'sup-refresh': 1,
    /* v6.5 전달 안 된 기록 띠 [자세히] · 가족에게 확인 부탁(문구 복사만) */
    'failed-more': 1, 'ask-family-note': 1, 'thanks-hide': 1,
    /* v6.7 공유 장치 안내 숨기기 (이 기기에만) */
    'share-hide': 1,
    /* v6.8 홈 화면 추가 띠 */
    'a2hs-go': 1, 'a2hs-off': 1
  };
  /* v6.5 요양보호사 링크로는 막는 동작 — 성함·약 설정 저장, 쉬는 기간, 초대 기한, 방 초기화 */
  var CG_FAMILY_ONLY = { savecfg: 1, 'pause-save': 1, 'pause-off': 1, 'invite-exp': 1, 'room-purge': 1 };
  /* v7.0 요양보호사 동의 전에도 되는 동작 — 동의 시트 자체·보기·도움말·글씨 크기 같은 이 기기 설정 */
  var CS_FREE = {
    'cs-a': 1, 'cs-b': 1, 'cgcs-a': 1, 'cgcs-b': 1, 'cgcs-ok': 1, 'cgcs-cancel': 1, 'cgcs-more': 1, 'cs-more': 1, 'consent-view': 1, 'cs-cancel': 1,
    tab: 1, 'day-move': 1, 'day-pick': 1, 'sync-help': 1, 'inapp-off': 1, 'open-browser': 1, 'guide-ok': 1, 'pw-guide': 1, 'a2hs-off': 1, 'a2hs-go': 1,
    'tilehint-ok': 1, share: 1, 'sh-tab': 1, copy: 1, 'share-link': 1, mode: 1, 'big-toggle': 1, 'dark-toggle': 1
  };

  /* ---------------- v3.2 캘린더(.ics) 내보내기 ---------------- */
  function icsEsc(t) {
    return String(t == null ? '' : t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }
  function icsLocal(d) {
    return '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + 'T' + pad(d.getHours()) + pad(d.getMinutes()) + '00';
  }
  function icsUtc() {
    var d = new Date();
    return '' + d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
  }
  function icsEvent(o) {
    var lines = [
      'BEGIN:VEVENT',
      'UID:' + o.uid + '@ansim-ping',
      'DTSTAMP:' + icsUtc(),
      'DTSTART:' + icsLocal(o.start),
      'DTEND:' + icsLocal(new Date(o.start.getTime() + (o.mins || 30) * 60000))
    ];
    if (o.rrule) lines.push('RRULE:' + o.rrule);
    lines.push('SUMMARY:' + icsEsc(o.title));
    if (o.desc) lines.push('DESCRIPTION:' + icsEsc(o.desc));
    lines.push(
      'BEGIN:VALARM',
      'TRIGGER:-PT' + Math.max(0, Math.round(o.alarmMin || 0)) + 'M',
      'ACTION:DISPLAY',
      'DESCRIPTION:' + icsEsc(o.title),
      'END:VALARM',
      'END:VEVENT'
    );
    return lines.map(icsFold).join('\r\n');
  }
  /* v6.5 자녀 4-18 RFC 5545 — 75바이트를 넘는 줄은 CRLF+공백으로 접습니다(한글·이모지는 UTF-8 바이트로 셈) */
  function icsFold(line) {
    var out = '', cur = '', n = 0;
    Array.from(String(line)).forEach(function (ch) {
      var cp = ch.codePointAt(0);
      var b = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
      if (n + b > (out ? 74 : 75)) { out += (out ? '\r\n ' : '') + cur; cur = ''; n = 0; }
      cur += ch; n += b;
    });
    return out ? out + '\r\n ' + cur : cur;
  }
  function downloadIcs(name, events) {
    if (!events || !events.length) { toast('저장할 알람이 없어요'); return; }
    var txt = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ANSIM-PING//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH']
      .concat(events).concat(['END:VCALENDAR']).join('\r\n');
    try {
      var blob = new Blob([txt], { type: 'text/calendar;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { try { URL.revokeObjectURL(url); a.remove(); } catch (e) {} }, 1500);
      toast('캘린더 파일을 내려받았어요 — 열어서 저장하세요');
    } catch (e) { toast('캘린더 파일을 만들지 못했어요'); }
  }
  function schedEventIcs(st, s, alarm) {
    var d = parseDay(s.date);
    var hm = String(s.time || '10:00').split(':');
    d.setHours(clampInt(hm[0], 0, 23, 10), clampInt(hm[1], 0, 59, 0), 0, 0);
    var a = alarm || s.alarm;
    var alarmMin = 0;
    if (a && a.on) {
      var w = alarmWhen(a.when).v;
      var target = new Date(d.getTime());
      if (w === 'morning') target.setHours(8, 0, 0, 0);
      else if (w === 'prev') { target.setDate(target.getDate() - 1); target.setHours(20, 0, 0, 0); }
      else target = new Date(d.getTime() - 3600 * 1000);
      alarmMin = Math.max(0, Math.round((d.getTime() - target.getTime()) / 60000));
    }
    return icsEvent({
      uid: 'sched-' + Sync.room + '-' + s.id + '-' + s.date,   /* v6.5 자녀 4-17 */
      start: d,
      mins: 60,
      title: schedIco(s.type) + ' ' + s.title,
      desc: '안심핑 일정 · ' + fmtDay(s.date) + ' ' + (s.time || '') + (schedRepLabel(s) ? ' · ' + schedRepLabel(s) : ''),
      rrule: schedRepOf(s) === 'weekly' ? 'FREQ=WEEKLY' : schedRepOf(s) === 'monthly' ? 'FREQ=MONTHLY' : '',
      alarmMin: alarmMin
    });
  }
  var ICS_DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  function icsMedEvents(st, ac) {
    var out = [];
    var base = parseDay(dayKey());
    if (rxStopOf(st.cfg)) return out;   /* v6.1 복약 중단 중에는 캘린더 약 알람을 만들지 않습니다 */
    SLOT_DEF.forEach(function (s) {
      var c = ac[s.id];
      if (!c.on || !(st.cfg.slots[s.id] && st.cfg.slots[s.id].on)) return;
      var sc = slotCycleCfg(st.cfg, s.id);
      var cy = cycleLabel(st.cfg, s.id);
      var d = new Date(base.getTime());
      /* v6.1 격일 약은 '먹는 날'에서 시작해야 2일 간격이 맞습니다 (v6.0 은 오늘부터 → 쉬는 날이면 모두 엇갈림) */
      if (sc.cycle === 'every2' && !slotApplies(st.cfg, s.id, dayKey())) d = new Date(base.getTime() + 864e5);
      var hm = c.time.split(':');
      d.setHours(clampInt(hm[0], 0, 23, 8), clampInt(hm[1], 0, 59, 0), 0, 0);
      out.push(icsEvent({
        /* v6.5 자녀 4-17 방마다 다르게, 시각은 빼서 — 시각을 바꿔 다시 받으면 덮어써지고 다른 어르신 방과 섞이지 않게 */
        uid: 'med-' + Sync.room + '-' + s.id,
        start: d,
        mins: 10,
        rrule: sc.cycle === 'weekly' ? 'FREQ=WEEKLY;BYDAY=' + sc.dow.map(function (n) { return ICS_DOW[n]; }).join(',')
          : sc.cycle === 'every2' ? 'FREQ=DAILY;INTERVAL=2' : 'FREQ=DAILY',
        title: '💊 ' + s.label + ' 약 — ' + (st.cfg.push && st.cfg.push.noname ? '어르신' : whoOf(st)),   /* v6.5 자녀 8-8 성함 빼기 설정 따름 */
        desc: '안심핑 복약 알람 · ' + c.time + (cy ? ' (' + cy + ')' : ' (매일)'),
        alarmMin: 0
      }));
    });
    return out;
  }

  /* ---------------- 데모 방(pouchdemo77) 체험 데이터 ---------------- */
  var DEMO_ROOM = 'pouchdemo77';
  /* v7.1.0 키 이름을 올렸습니다 — 예전(v6.x·v7.0.x)에 이 기기에 남은 데모 기록(아침약 17:10 완료·
     저녁약 04:23 완료처럼 시각이 뒤집힌 기록)을 지우고 오늘 기준으로 다시 시드하기 위해서입니다.
     이 기기에서 v7.1.0을 처음 열면 아래 mark 가 없으므로 데모를 한 번 비우고 새로 넣습니다. */
  /* v7.2.1 한 번 더 올립니다 — 시간대가 한국이 아닌 폰에 9시간 밀려 저장된 오늘 체험 기록을 바로 비우게 */
  var DEMO_LOCAL_MARK = 'ansim:demo-local:v721';
  var DEMO_SEED_DAY = 'ansim:demo-seed-day';   /* v7.0.8 데모를 마지막으로 새로 시드한 날 — 날이 바뀌면 다시 */
  /* v7.2.1 체험 기록 시각은 '서울 시각 h:m'으로 만듭니다. 예전엔 폰 시간대의 h:m으로 만든 뒤
     화면(fmtHM·kd)에서 서울 시각으로 한 번 더 옮겨, 시간대가 UTC인 폰에서는 아침 08:10이 17:10,
     저녁 19:10이 04:10으로 9시간 밀려 보였습니다. 이제 기록 시각 계산에 시간대가 들어가는 곳은 여기 한 번뿐입니다. */
  var KST_MS = 9 * 3600000;
  function kstWall(y, mo, d, h, m) { return Date.UTC(y, mo, d, h, m, 0, 0) - KST_MS; }
  function demoAt(daysAgo, h, m) {
    var k = kNow();   /* 서울 날짜 (getFullYear·getMonth·getDate 가 서울 기준) */
    return kstWall(k.getFullYear(), k.getMonth(), k.getDate() - daysAgo, h, m);
  }
  /* n개월 전의 특정 날짜(그 달에 없는 날은 말일로) — 그래프 체험용 시드 (서울 시각) */
  function demoMonthAt(monthsBack, day, h, m) {
    var now = kNow();
    var y = now.getFullYear(), mo = now.getMonth() - monthsBack;
    var last = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
    return kstWall(y, mo, monthsBack === 0 ? Math.min(day, now.getDate()) : Math.min(day, last), h, m);
  }
  function demoPhoto(kind) {
    var svg;
    var font = '-apple-system,Segoe UI,sans-serif';
    if (kind === 'pain') {
      svg = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">' +
        '<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f7efe2"/><stop offset="1" stop-color="#eadcc4"/></linearGradient>' +
        '<linearGradient id="c1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e9e2d2"/></linearGradient>' +
        '<linearGradient id="c2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cfe1f2"/><stop offset="1" stop-color="#a9c6e0"/></linearGradient></defs>' +
        '<rect width="480" height="360" fill="url(#b)"/>' +
        '<ellipse cx="240" cy="238" rx="150" ry="26" fill="#c9b89b" opacity=".45"/>' +
        '<g transform="rotate(-20 240 175)">' +
          '<rect x="112" y="131" width="256" height="88" rx="44" fill="url(#c1)" stroke="#c8bda8" stroke-width="3"/>' +
          '<path d="M112 175a44 44 0 0 1 44-44h52v88h-52a44 44 0 0 1-44-44z" fill="url(#c2)" stroke="#9bb9d4" stroke-width="3"/>' +
        '</g>' +
        '<text x="240" y="330" text-anchor="middle" font-family="' + font + '" font-size="30" font-weight="700" fill="#6d6050">쎄레브렉스 · 예시</text>' +
        '</svg>';
    } else {
      svg = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">' +
        '<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eaf2fa"/><stop offset="1" stop-color="#d5e3f0"/></linearGradient>' +
        '<radialGradient id="t" cx="36%" cy="30%" r="72%"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dbe2e9"/></radialGradient></defs>' +
        '<rect width="480" height="360" fill="url(#b)"/>' +
        '<ellipse cx="240" cy="232" rx="120" ry="26" fill="#a8bccd" opacity=".5"/>' +
        '<circle cx="240" cy="160" r="92" fill="url(#t)" stroke="#c2ccd6" stroke-width="3"/>' +
        '<line x1="240" y1="78" x2="240" y2="242" stroke="#ccd6df" stroke-width="5"/>' +
        '<text x="240" y="330" text-anchor="middle" font-family="' + font + '" font-size="30" font-weight="700" fill="#5d6d7c">마그밀정 · 예시</text>' +
        '</svg>';
    }
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  function seedDemo() {
    if (Sync.room !== DEMO_ROOM) return;
    var t0 = Date.now();
    var list = [
      { id: 'v3-med-const', t: t0 - 4000, k: 'med', mid: 'demo-const', v: { label: '변비약', name: '마그밀정 (예시)', photo: demoPhoto('const') } },
      { id: 'v3-med-pain', t: t0 - 3999, k: 'med', mid: 'demo-pain', v: { label: '진통제', name: '쎄레브렉스 (예시)', photo: demoPhoto('pain') } },
      { id: 'v3-cfg-vitals', t: t0 - 3998, k: 'config', v: { vitals: { on: true, seniorBtn: false } } },
      /* v4.0 데모 전용 — 새 방은 이름이 비어 있고, 데모만 샘플 이름을 씁니다 */
      { id: 'v4-cfg-elder', t: t0 - 3996, k: 'config', v: { elder: '김순자', caution: '변비약은 물 한 컵 이상과 함께 드세요.' } },
      /* v4.7 데모 — 약포지 번호(07/60)도 함께 보여 제품의 핵심 장면을 보이게 */
      { id: 'v47-cfg-pouch', t: t0 - 3995, k: 'config', v: { pouch: { on: true, total: 60, start: 1, at: 0, pack: 'mixed', memo: '예시 · 60포' } } },
      /* v6.5 자녀 T24·8-4 체험 방에서 변비약이 '필요시 약'과 '다른 약(사진)' 두 곳에 따로 세어지던 것 — 필요시 약 쪽은 끕니다 */
      { id: 'v65-cfg-prn', t: t0 - 3994, k: 'config', v: { prn: [
        { id: 'diarrhea', ico: '💧', label: '지사제', on: true },
        { id: 'gastritis', ico: '🛡️', label: '위염약', on: true },
        { id: 'constipation', ico: '🌿', label: '변비약', on: false }
      ] } },
      /* v3.2: 기본 복약 알람 시각 08:00 · 12:30 · 19:00 */
      { id: 'v32-cfg-alarm', t: t0 - 3997, k: 'config', v: { alarm: {
        am: { on: true, time: '08:00' }, lunch: { on: true, time: '12:30' },
        dinner: { on: true, time: '19:00' }, bed: { on: true, time: '21:00' }
      } } }
    ];
    /* v6.5 자녀 T75 체험 기록이 한밤중(00:10)이던 것 — 낮 시각으로, 아직 안 온 시각은 넣지 않음 */
    var nowT = Date.now();
    [
      ['v3-take-c1', 'demo-const', demoAt(0, 10, 10) <= nowT ? demoAt(0, 10, 10) : demoAt(2, 10, 10)],
      ['v3-take-c2', 'demo-const', demoAt(1, 9, 10)],
      ['v3-take-c3', 'demo-const', demoAt(1, 21, 5)],
      ['v3-take-c4', 'demo-const', demoAt(4, 10, 0)],
      ['v3-take-c5', 'demo-const', demoAt(8, 10, 15)],
      ['v3-take-p1', 'demo-pain', demoAt(1, 14, 20)],
      ['v3-take-p2', 'demo-pain', demoAt(4, 11, 0)],
      ['v3-take-p3', 'demo-pain', demoAt(9, 16, 30)]
    ].forEach(function (x) {
      list.push({ id: x[0], t: x[2], k: 'medtake', date: dayKey(kd(x[2])), mid: x[1], delta: 1 });
    });
    /* v4.7 — 오늘 아침약 1건(07/60, 08:10). 자녀·요양보호사 첫 화면이 0/4가 아니라 실제처럼 보입니다
       v6.5 자녀 T23·[79] 아직 08:10 전이면(새벽 체험) 미래 기록을 넣지 않습니다
       v7.0.8 오늘 점심약(08/60, 12:40)도 그 시각이 지난 때만 — 오후 4시에 저녁·취침전이 완료로
       찍히거나 미래 시각 기록이 생겨 시각이 뒤집혀 보이지 않게 합니다. */
    if (demoAt(0, 8, 10) <= nowT) list.push({ id: 'v47-demo-am-slot', t: demoAt(0, 8, 10), k: 'slot', date: dayKey(), slot: 'am', v: true, p: 7, pt: 60, by: 'caregiver' });
    if (demoAt(0, 12, 40) <= nowT) list.push({ id: 'v708-demo-lunch-slot', t: demoAt(0, 12, 40), k: 'slot', date: dayKey(), slot: 'lunch', v: true, p: 8, pt: 60, by: 'caregiver' });
    /* v7.1.0 오늘 저녁(09/60 · 19:10)·취침전(10/60 · 21:05)도 그 시각이 지난 때만 — 네 칸 번호가
       07 → 08 → 09 → 10 으로 이어지고, 밤 9시가 지나면 '내일 첫 약포지 11/60'이 됩니다. */
    if (demoAt(0, 19, 10) <= nowT) list.push({ id: 'v710-demo-dinner-slot', t: demoAt(0, 19, 10), k: 'slot', date: dayKey(), slot: 'dinner', v: true, p: 9, pt: 60, by: 'caregiver' });
    if (demoAt(0, 21, 5) <= nowT) list.push({ id: 'v710-demo-bed-slot', t: demoAt(0, 21, 5), k: 'slot', date: dayKey(), slot: 'bed', v: true, p: 10, pt: 60, by: 'senior' });
    /* v6.5 자녀 T14·T60·1-12·[78] 지난 6일 복약 기록 — 체험 첫 화면이 '순응도 4%'로 보이지 않게.
       낮 시각에만, 하루 한 번 정도는 빠지거나 못 먹은 날을 섞어 실제처럼 보입니다. 약포지 번호는 오늘부터라 넣지 않습니다. */
    var demoSlots = [['am', 8, 5], ['lunch', 12, 40], ['dinner', 19, 10], ['bed', 21, 5]];
    for (var dAgo = 1; dAgo <= 6; dAgo++) {
      demoSlots.forEach(function (s, si) {
        if ((dAgo === 3 && s[0] === 'bed') || (dAgo === 5 && s[0] === 'lunch')) return;   /* 놓친 약 2번 */
        var tt = demoAt(dAgo, s[1], s[2] + ((dAgo * 7 + si * 3) % 17));
        var rec = { id: 'v65-demo-' + dAgo + '-' + s[0], t: tt, k: 'slot', date: dayKey(kd(tt)), slot: s[0], v: true, by: si % 2 ? 'senior' : 'caregiver' };
        if (dAgo === 2 && s[0] === 'dinner') { rec.v = 'skip'; rec.reason = '속이 안 좋으심'; }
        list.push(rec);
      });
    }
    [
      ['v3-bp-1', demoAt(1, 9, 12), { kind: 'bp', sys: 128, dia: 82 }],
      ['v3-glu-1', demoAt(1, 7, 40), { kind: 'glu', val: 112, when: '공복' }],
      /* v3.1 그래프 체험용 — 10월·11월·12월 초 고정 샘플 6건 */
      ['v3-bp-2', demoMonthAt(2, 9, 9, 20), { kind: 'bp', sys: 138, dia: 88 }],
      ['v3-glu-2', demoMonthAt(2, 21, 19, 40), { kind: 'glu', val: 128, when: '식후' }],
      ['v3-bp-3', demoMonthAt(1, 6, 8, 50), { kind: 'bp', sys: 132, dia: 85 }],
      ['v3-glu-3', demoMonthAt(1, 17, 7, 35), { kind: 'glu', val: 121, when: '공복' }],
      ['v3-bp-4', demoMonthAt(1, 27, 9, 30), { kind: 'bp', sys: 129, dia: 83 }],
      ['v3-bp-5', Math.min(demoMonthAt(0, 2, 9, 45), demoAt(1, 9, 45)), { kind: 'bp', sys: 126, dia: 81 }]   /* v6.5 자녀 T75 00:45 → 09:45 · v7.0.8 오늘 2일인데 아직 09:45 전이면(미래) 어제로 */
    ].forEach(function (x) {
      list.push(Object.assign({ id: x[0], t: x[1], k: 'vital', date: dayKey(kd(x[1])) }, x[2]));
    });
    /* v7.1.0 마지막 안전장치 — 지금보다 뒤 시각 기록은 어떤 경로로도 넣지 않습니다.
       (새벽·아침에 열어도 '저녁 04:23 완료' 같은 미래 기록이 생기지 않게) */
    var nowCut = Date.now();
    list = list.filter(function (op) { return !(op && op.t && op.t > nowCut); });
    list.forEach(function (op) { if (!Sync.ops.has(op.id)) Sync.send(op); });
    seedDemoSchedule();
  }

  /* v3.2 데모: 12/03 10:30 내과 방문에 🔔 1시간 전 알람을 달아 둡니다 */
  function demoHospDate() {
    var fixed = '2026-12-03';
    return fixed >= dayKey() ? fixed : addDays(dayKey(), 1);
  }
  function seedDemoSchedule() {
    if (Sync.room !== DEMO_ROOM) return;
    setTimeout(function () {
      if (Sync.room !== DEMO_ROOM) return;
      var st = derive(Array.from(Sync.ops.values()));
      var add = [];
      if (!st.sched.some(function (s) { return s.id === 'v32-hosp'; })) add.push({ id: 'v32-hosp', type: 'hospital', title: '내과 방문', date: demoHospDate(), time: '10:30', memo: '', alarm: { on: true, when: '1h' } });
      /* v3.3: 이번 주 일요일 가족모임 — 전날 저녁 알림 */
      var famDay = demoFamilyDate();
      if (!st.sched.some(function (s) { return s.id === 'v33-family' && s.date === famDay; })) add.push({ id: 'v33-family', type: 'family', title: '가족모임', date: famDay, time: '12:30', memo: '아들네 집에서 점심', alarm: { on: true, when: 'prev' } });
      if (!add.length) return;
      var list = st.sched.filter(function (s) {
        return s.id !== 'v32-hosp' && s.id !== 'v33-family' && !(s.title === '내과 방문' && !s.alarm);
      });
      Sync.send({ id: 'v33-demo-' + add.map(function (x) { return x.id + x.date.replace(/-/g, ''); }).join('-'), k: 'sched', v: list.concat(add) });
    }, 1800);
  }

  /* v3.3 데모: 가족모임은 이번 주 일요일 (오늘이 일요일이면 다음 주 일요일) */
  function demoFamilyDate() {
    var d = kNow();   /* v7.2.1 요일·날짜도 서울 기준 */
    var add2 = (7 - d.getDay()) % 7;
    if (!add2) add2 = 7;
    d.setDate(d.getDate() + add2);
    return dayKey(d);
  }

  /* ---------------- Sync ---------------- */
  var Sync = {
    room: '',
    ops: new Map(),
    queue: new Map(),          /* v4.0 오프라인·실패 큐 (아직 서버로 못 보낸 op) */
    failed: new Map(),         /* v6.3 서버가 '거절'한 op — 보내도 같은 결과라 대기열과 분리해 따로 보여 줍니다 */
    lastVerdict: '',           /* v6.3 pushOne 결과: ok | retry(연결·점검) | reject(서버가 거절) */
    status: 'init',
    adapter: 'local',          /* supabase | local */
    apiMode: '',               /* rpc | table — v4 SQL 실행 전후 자동 호환 */
    rpcReady: null,            /* null 모름 · true RPC 있음 · false SQL 미실행 */
    cursor: 0,                 /* ansim_pull 증분 위치(seq) */
    roomExists: false,
    lastCreate: null,   /* v6.7.1 마지막 방 등록 시도 결과 {ok, status, at} */
    rowExists: false,
    serverIds: null,
    serverMode: '',
    serverModeTok: '',
    memberRole: '',     /* v7.2 ansim_room 응답의 member — '' | owner | guardian | viewer (로그인 멤버십) */
    tokenMismatch: false,
    quotaWarn: false,
    lastRecv: 0,
    settled: false,   /* v3.6 클라우드 확인이 끝났는지 — 토큰 링크 대기 화면에 씀 */
    probeState: '',   /* '' | neterr | denied | error */
    _ctrl: null,
    bc: null,
    _renderTimer: null,
    _pollTimer: null,
    _flushing: false,

    storeKey: function () { return 'ansimping:' + this.room; },

    add: function (op) {
      if (!op || !op.id) return false;
      if (this.ops.has(op.id)) return false;
      this.ops.set(op.id, op);
      this.stateSeq = (this.stateSeq || 0) + 1;
      return true;
    },
    persist: function (silent) {
      var arr = Array.from(this.ops.values());
      try {
        localStorage.setItem(this.storeKey(), JSON.stringify(arr));
        this.quotaWarn = false;
        return true;
      } catch (e) {}
      /* QuotaExceededError — 조용히 삼키지 않고 정리한 뒤 다시 시도합니다 */
      var ok = false;
      try { localStorage.setItem(this.storeKey(), JSON.stringify(pruneOps(arr, false))); ok = true; } catch (e2) {}
      if (!ok) { try { localStorage.setItem(this.storeKey(), JSON.stringify(pruneOps(arr, true))); ok = true; } catch (e3) {} }
      this.quotaWarn = !ok;
      if (silent) return ok;
      if (ok) toast('저장 공간이 부족해 오래된 사진·기록을 이 기기에서만 정리했어요 (서버 기록은 그대로예요)');
      else toast('이 기기 저장 공간이 가득 찼어요 — [설정→내 기록 백업]으로 내려받고 오래된 사진을 지워 주세요');
      return ok;
    },
    qKey: function () { return 'ansim:queue:' + this.room; },
    cKey: function () { return 'ansim:cursor:' + this.room; },
    fKey: function () { return 'ansim:failed:' + this.room; },
    loadQueue: function () {
      try {
        var raw = lsGet(this.qKey());
        if (raw) JSON.parse(raw).forEach(function (o) { if (o && o.id) Sync.queue.set(o.id, o); });
      } catch (e) {}
      this.loadFailed();
    },
    saveQueue: function () {
      lsSet(this.qKey(), JSON.stringify(Array.from(this.queue.values())));
    },
    /* v6.3 서버가 거절한 기록 — 대기열(연결되면 다시 보낼 것)과 섞이지 않게 따로 저장합니다.
       예전에는 거절 1건이 뒤따르는 정상 기록까지 영원히 막았습니다. */
    loadFailed: function () {
      try {
        var raw = lsGet(this.fKey());
        if (raw) JSON.parse(raw).forEach(function (o) { if (o && o.id) Sync.failed.set(o.id, o); });
      } catch (e) {}
    },
    saveFailed: function () {
      try { lsSet(this.fKey(), JSON.stringify(Array.from(this.failed.values()).slice(-40))); } catch (e) {}
    },
    failedCount: function () { return this.failed.size; },
    /* 거절된 op를 대기열에서 빼서 '보내지 못한 기록'으로 옮깁니다 */
    failOne: function (op, code) {
      if (!op || !op.id) return;
      this.queue.delete(op.id);
      op._code = String(code || 'reject');
      op._ft = Date.now();
      op._f = 0;
      this.failed.set(op.id, op);
      this.saveQueue();
      this.saveFailed();
    },
    retryFailed: function () {
      if (!this.failed.size) return;
      var n = 0;
      this.failed.forEach(function (o) { if (o && o.id) { delete o._code; delete o._ft; o._f = 0; Sync.queue.set(o.id, o); n++; } });
      this.failed.clear();
      this.saveFailed();
      this.saveQueue();
      this.flush();
      return n;
    },
    dropFailed: function () {
      this.failed.clear();
      this.saveFailed();
      this.changed();
    },
    enqueue: function (op) {
      if (!op || !op.id) return;
      this.queue.set(op.id, op);
      this.saveQueue();
    },
    pendingCount: function () { return this.queue.size; },
    tokenNow: function () { return (App && App.k) || storedToken() || ''; },
    load: function () {
      try {
        var raw = localStorage.getItem(this.storeKey());
        if (raw) JSON.parse(raw).forEach(function (o) { Sync.add(o); });
      } catch (e) {}
    },
    stateSeq: 0,
    changed: function () {
      var self = this;
      this.stateSeq = (this.stateSeq || 0) + 1;
      if (this._renderTimer) return;
      /* v5.4 카메라에서 막 돌아온 순간에는 사진이 넘어오기 전에 화면을 다시 그리지 않도록
         잠깐(최대 1.5초) 미룹니다 — change 이벤트가 먼저 오면 바로 풉니다 */
      var hold = (App && App.renderHoldUntil ? App.renderHoldUntil : 0) - Date.now();
      this._renderTimer = setTimeout(function () { self._renderTimer = null; render(); }, hold > 0 ? hold + 30 : 30);
    },
    setStatus: function (s) { this.status = s; updateSyncChip(); },

    start: function (room) {
      this.room = room;
      this.memberRole = '';   /* v7.2 방을 바꿔 열면 로그인 멤버십은 서버 확인(ansim_room.member)으로 다시 채우게 */
      /* v4.6 데모 방은 서버와 주고받지 않는 '이 기기 체험 모드'입니다.
         예전(서버 공유 시절)에 이 기기에 쌓인 데모 기록·대기 큐는 한 번 비웁니다. */
      if (room === DEMO_ROOM) {
        /* v7.0.8 데모는 날마다 새로 시드합니다 — 어제 시드한 기록이 오늘 화면에 남아
           시각이 어긋나 보이던 것을 막고, 시드 시각도 오늘 기준으로 다시 맞춥니다. */
        var demoFresh = !lsGet(DEMO_LOCAL_MARK) || (lsGet(DEMO_SEED_DAY) || '') !== dayKey();
        if (demoFresh) {
          lsDel(this.storeKey()); lsDel(this.qKey()); lsDel(this.cKey()); lsDel(this.fKey());   /* v7.1.0 거절 기록까지 함께 비움 */
          lsSet(DEMO_LOCAL_MARK, '1');
          lsSet(DEMO_SEED_DAY, dayKey());
        }
      }
      this.load();
      this.loadQueue();
      var cur = parseInt(lsGet(this.cKey()) || '0', 10);
      this.cursor = isFinite(cur) && cur > 0 ? cur : 0;
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          this.bc = new BroadcastChannel('ansimping:' + room);
          this.bc.onmessage = function (e) {
            if (Sync.add(e.data)) { Sync.persist(true); Sync.changed(); }
          };
        }
      } catch (e) {}
      render();
      this.startCloud().then(function () {
        Sync.settled = true;
        Sync.changed();
        Sync.bootstrap().then(function () {
          Sync.seedIfEmpty();
          seedDemo();
          autoIssueTokens();
          Sync.flush();
        });
      });
      /* 연결이 늦어도 토큰 링크 대기 화면에 갇히지 않게 8초 뒤에는 확인을 끝냅니다 */
      setTimeout(function () { if (!Sync.settled) { Sync.settled = true; Sync.changed(); } }, 8000);
    },

    startCloud: async function () {
      this._lastTry = Date.now();
      /* v4.6 데모 방: 서버에 쓰지 않음 → 방문자끼리 이름·PIN·기록이 섞이지 않고, DB 잠금 후에도 그대로 동작 */
      if (this.room === DEMO_ROOM) {
        this.adapter = 'demo';
        this.setStatus('demo');
        this.changed();
        return;
      }
      var ok = false;
      try { await Auth.fresh(); } catch (eAuth) {}   /* v7.2 로그인 세션이 곧 만료되면 미리 갱신 */
      try { ok = await this.probeSupa(); } catch (e) { ok = false; }
      if (ok) {
        this.adapter = 'supabase';
        this.setStatus('live');
        this.startPoll(true);
        this.changed();
        return;
      }
      this.stopPoll();
      /* v4.1 — 공개 중계로 건강정보를 넘기던 대체 경로를 없앴습니다.
         서버에 못 붙으면 이 기기에 저장하고, 연결되면 대기 큐로 다시 보냅니다. */
      this.adapter = 'local';
      this.setStatus(navigator.onLine ? 'local' : 'offline');
      console.warn('[안심핑] 실시간 연결 실패 — 이 기기에 저장하고 연결되면 다시 보냅니다.', this.probeState);
    },

    /* Supabase RPC 호출 — SQL(v4) 실행 여부를 스스로 판단합니다
       v7.2 로그인 세션이 있으면 Authorization 에 사용자 JWT 를 싣고, 401 이면 한 번 갱신해 다시 부릅니다. */
    callRpc: async function (fn, body, ms) {
      var res = await this.callRpcOnce(fn, body, ms);
      if (res.status === 401 && Auth.isLoggedIn()) {
        var t = await Auth.refresh();
        if (t) {
          App.myRooms = null;
          var res2 = await this.callRpcOnce(fn, body, ms);
          if (res2.status === 401) { Auth.clear(); App.myRooms = null; }
          return res2;
        }
        App.myRooms = null;
      }
      return res;
    },
    callRpcOnce: async function (fn, body, ms) {
      var base = SUPA.url.replace(/\/$/, '') + '/rest/v1/rpc/' + fn;
      var res = { ok: false, status: 0, data: null, date: '', timeout: false };
      /* v6.5 응답이 끝내 오지 않으면 끊습니다 — '보내는 중…'에서 멈춰 있지 않게 (기본 25초) */
      var ac = (typeof AbortController === 'function') ? new AbortController() : null;
      var tm = ac ? setTimeout(function () { res.timeout = true; try { ac.abort(); } catch (e0) {} }, ms || 25000) : 0;
      try {
        var opt = {
          method: 'POST',
          cache: 'no-store',
          headers: { apikey: SUPA.key, Authorization: 'Bearer ' + (Auth.token() || SUPA.key), 'Content-Type': 'application/json' },
          body: JSON.stringify(body || {})
        };
        if (ac) opt.signal = ac.signal;
        var r = await fetch(base, opt);
        res.status = r.status;
        res.ok = r.ok;
        res.date = r.headers.get('date') || '';
        noteServerTime(res.date);
        try { res.data = await r.json(); } catch (e) { res.data = null; }
        if (res.timeout) { res.ok = false; res.status = 0; }
      } catch (e) { res.status = 0; res.ok = false; }
      finally { if (tm) clearTimeout(tm); }
      return res;
    },
    /* v7.2 새 방 등록 — 로그인한 보호자는 방 생성+소유자 등록을 한 트랜잭션으로(ansim_create_room_owned) */
    createRoomRpc: async function (room, keys) {
      return Auth.isLoggedIn()
        ? await this.callRpc('ansim_create_room_owned', { p_room: room, p_keys: keys })
        : await this.callRpc('ansim_create_room', { p_room: room, p_keys: keys });
    },

    probeSupa: async function () {
      this.probeState = '';
      var tok = this.tokenNow();

      /* (1) v4 SQL이 실행된 환경: 토큰을 서버가 확인합니다 */
      if (this.rpcReady !== false) {
        var rr = await this.callRpc('ansim_room', { p_room: this.room, p_token: tok || null });
        if (rr.ok) {
          this.rpcReady = true;
          this.apiMode = 'rpc';
          lsSet(TRACK_OK, '1');
          var info = rr.data || {};
          this.roomExists = !!info.exists;
          this.serverMode = String(info.mode || '');
          this.serverModeTok = tok || '';   /* v6.9.4 어느 열쇠로 확인한 역할인지 */
          this.memberRole = String(info.member || '');   /* v7.2 로그인 멤버십 역할(owner/guardian/viewer/'') */
          this.tokenMismatch = false;
          /* v6.7.5 서버가 이 열쇠를 모르면( mode 없음) pull 을 부르지 않고 바로 '링크 만료' 안내로
             갑니다 — 잘못된 열쇠로 401 을 받는 요청을 줄입니다. */
          if (this.roomExists && !this.serverMode) {
            if (tok) this.tokenMismatch = true;
            this.touch();
            return true;
          }
          if (this.roomExists) await this.pullSupa();
          this.touch();
          return true;
        }
        if (rr.status === 404) { this.probeState = 'error'; return false; }   /* v6.2 함수 없음(배포 공백) = 서버 점검 중. 표 직접 쓰기로 빠지지 않고 기기에 보관 */
        else if (rr.status === 0) { this.probeState = 'neterr'; return false; }
        else if (rr.status === 401 || rr.status === 403) { this.probeState = 'denied'; return false; }
        else { this.probeState = 'error'; return false; }
      }
      if (this.rpcReady === false) { this.probeState = 'error'; return false; }

      /* (2) v3.6 호환 경로는 v6.2 에서 막았습니다 — 표 전체를 읽고 덮어쓰는 구조라 표 권한이 열리면 남의 기록을 덮을 수 있음 */
      if (true) return false;
      try {
        var r = await fetch(SUPA.url + '/rest/v1/' + SUPA.table + '?select=id,ops&id=eq.' + encodeURIComponent(this.room), {
          headers: { apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key }, cache: 'no-store'
        });
        noteServerTime(r.headers.get('date'));
        if (!r.ok) {
          this.probeState = (r.status === 401 || r.status === 403) ? 'denied' : 'error';
          return false;
        }
        var rows = await r.json();
        if (!Array.isArray(rows)) { this.probeState = 'error'; return false; }
        this.rowExists = !!rows[0];
        this.serverIds = {};
        if (rows[0] && Array.isArray(rows[0].ops)) {
          var n = 0;
          rows[0].ops.forEach(function (o) {
            if (!o || !o.id) return;
            Sync.serverIds[o.id] = 1;
            if (Sync.add(o)) n++;
          });
          if (n) this.persist(true);
        }
        return true;
      } catch (e) {
        this.probeState = 'neterr';
        return false;
      }
    },

    /* v4.7 — 보기만 한 방도 '사용'으로 기록 (하루 한 번). SQL(ansim_touch)이 있을 때만 동작 */
    touch: function () {
      try {
        if (Sync.room === DEMO_ROOM || Sync.rpcReady !== true) return;
        var k = 'ansim:touch:' + Sync.room + ':' + dayKey();
        if (lsGet(k)) return;
        lsSet(k, '1');
        this.callRpc('ansim_touch', { p_room: this.room, p_token: this.tokenNow() || null }).catch(function () {});
      } catch (e) {}
    },

    /* 새 방의 첫 설정이 서버에 올라가도록 — 페이지를 열기만 해도 방이 생깁니다 */
    bootstrap: async function () {
      if (!this.ops.size) return;
      if (this.adapter !== 'supabase') return;
      try {
        if (this.apiMode === 'rpc') {
          if (this.roomExists) return;
          var keys = tokensOf(App && App.st ? App.st : { cfg: DEFAULT_CONFIG });
          if (!(keys.s && keys.c && keys.f)) return;
          /* v6.7.1 등록 결과를 확인한 뒤에만 '서버에 방이 있다'로 표시합니다.
             실패했는데 roomExists=true 로 남으면 빨간 경고·[다시 등록하기]가 뜨지 않고
             QR·가족 링크가 그대로 보여, 보낸 링크가 다른 폰에서 안 열리는 일이 생겼습니다. */
          var cr = await this.createRoomRpc(this.room, keys);
          this.roomExists = !!cr.ok;
          this.lastCreate = { ok: !!cr.ok, status: cr.status, at: Date.now() };
          if (!this.roomExists) return;   /* 등록 실패 — 화면은 '이 폰에만 저장' 경고로 */
          var all = Array.from(this.ops.values()).slice(0, 200);
          var rr = await this.callRpc('ansim_push', { p_room: this.room, p_token: this.tokenNow() || null, p_ops: all });
          /* v5.8 새 방: 방이 생기기 전 조회가 401 이라 다음 동기화(15초)까지 '이 기기만 저장'으로 보이던 것 —
             첫 저장이 성공하면 바로 '실시간 공유'로 바꾸고 곧바로 한 번 받아 옵니다 */
          if (rr.ok) {
            this.tokenMismatch = false;
            this.setStatus('live');
            this.changed();
            this.schedulePoll(1500);
            /* v6.8.3 공유 창이 '등록 중'으로 열려 있으면 바로 새로 그림 */
            try { var shE = document.getElementById('sheet'); if (shE && !shE.hidden && shE.querySelector('.sh-reg')) renderShareSheet(); } catch (e2) {}
          }
          return;
        }
        return;   /* v6.2 표 직접 쓰기 경로 없음 */
      } catch (e) {}
    },

    /* 증분 동기화 — 마지막으로 받은 seq 이후 것만 */
    pullSupa: async function () {
      if (this.apiMode !== 'rpc') return false;
      /* v6.7.7 서버가 이 열쇠를 거절한 것으로 확인됐으면 다시 부르지 않습니다 (401 반복 방지) */
      if (this.tokenMismatch) return true;
      /* v6.7.2 아직 서버에 등록되지 않은 새 방 — 등록 전 pull 은 401 이 정상이라 부르지 않습니다 */
      if (!this.roomExists) return true;
      var rr = await this.callRpc('ansim_pull', {
        p_room: this.room, p_token: this.tokenNow() || null,
        p_after: this.cursor || 0, p_limit: 300
      });
      if (!rr.ok) {
        if (rr.status === 401 || rr.status === 403) this.tokenMismatch = true;
        return false;
      }
      this.tokenMismatch = false;
      var d = rr.data || {};
      var ops = Array.isArray(d.ops) ? d.ops : [];
      var n = 0;
      ops.forEach(function (o) { if (Sync.add(o)) n++; });
      if (typeof d.cursor === 'number' && d.cursor >= 0) {
        this.cursor = d.cursor;
        lsSet(this.cKey(), String(d.cursor));
      }
      this.lastRecv = Date.now();
      if (n) { this.persist(true); this.changed(); }
      return true;
    },

    /* 폴링 — 화면이 보일 때만, 15초마다 (v3.6: 4초·백그라운드도 계속) */
    startPoll: function (immediate) {
      if (this.adapter !== 'supabase') return;
      if (immediate) this.pollOnce();
      this.schedulePoll(POLL_MS);
    },
    schedulePoll: function (ms) {
      var self = this;
      if (this._pollTimer) clearTimeout(this._pollTimer);
      this._pollTimer = setTimeout(function () {
        self._pollTimer = null;
        self.pollOnce().then(function () {
          if (self.adapter === 'supabase' && document.visibilityState !== 'hidden') self.schedulePoll(POLL_MS);
        });
      }, ms || POLL_MS);
    },
    stopPoll: function () {
      if (this._pollTimer) { clearTimeout(this._pollTimer); this._pollTimer = null; }
    },
    pollOnce: async function () {
      if (document.visibilityState === 'hidden') return;
      if (!navigator.onLine) { this.setStatus('offline'); return; }
      try {
        if (this.apiMode === 'rpc') {
          var ok = await this.pullSupa();
          if (!ok && (this.probeState === 'denied' || this.tokenMismatch)) { this.setStatus('local'); return; }
        } else {
          /* v6.2 RPC 가 아직 안 되면 표를 직접 읽지 않고 다시 확인만 */
          if (await this.probeSupa()) { if (this.status !== 'pending') this.setStatus('live'); return; }
          this.setStatus('local'); return;
          var r = await fetch(SUPA.url + '/rest/v1/' + SUPA.table + '?select=ops&id=eq.' + encodeURIComponent(this.room), {
            headers: { apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key }, cache: 'no-store'
          });
          if (!r.ok) throw new Error('poll ' + r.status);
          var rows = await r.json();
          var n = 0;
          if (rows[0] && Array.isArray(rows[0].ops)) {
            rows[0].ops.forEach(function (o) { if (Sync.add(o)) n++; });
            if (n) { this.persist(true); this.changed(); }
          }
          this.lastRecv = Date.now();
        }
        if (this.status !== 'pending') this.setStatus('live');
      } catch (e) {
        if (this.status !== 'pending') this.setStatus(navigator.onLine ? 'local' : 'offline');
      }
    },

    /* ---------- v4.0 전송: 응답을 확인하고, 실패는 큐에 보관 ---------- */
    pushOne: async function (op, depth) {
      if (!op || !op.id) return false;
      this.lastErr = null;
      /* v6.6 서버가 이미 '보기 전용'이라고 알려 준 열쇠는 보내 보지도 않습니다 (매번 거절 응답만 받던 요청 제거) */
      if (this.serverMode === 'view' || (App && App.mode === 'view')) { this.lastVerdict = 'reject'; this.lastErr = { code: 'viewreadonly', at: Date.now() }; return false; }
      if (this.apiMode === 'rpc') {
        var keys = tokensOf(App && App.st ? App.st : { cfg: DEFAULT_CONFIG });
        var hasKeys = keys.s && keys.c && keys.f;
        /* v6.7.3 지워졌거나 주소가 틀린 방 — 열쇠도 없는데 보내면 401 만 받습니다 */
        if (!this.roomExists && !hasKeys) { this.lastVerdict = 'retry'; return false; }
        if (!this.roomExists && hasKeys && (depth || 0) < 1) {
          /* v6.7.1 등록 실패를 성공으로 세지 않습니다 (bootstrap 과 같은 이유) */
          var cr2 = await this.createRoomRpc(this.room, keys);
          this.roomExists = !!cr2.ok;
          this.lastCreate = { ok: !!cr2.ok, status: cr2.status, at: Date.now() };
        }
        /* v6.8.3 실전 매트릭스 — 등록이 또 실패한 방에 보내면 401 을 받아 '링크가 만료되었어요'로 잠기고
           첫 기록이 '거절'로 버려졌습니다. 등록될 때까지 이 폰에 보관하고 다시 시도합니다. */
        if (!this.roomExists && hasKeys) { this.lastVerdict = 'retry'; this.lastErr = { code: 'unreg', at: Date.now() }; return false; }
        var rr = await this.callRpc('ansim_push', { p_room: this.room, p_token: this.tokenNow() || null, p_ops: [op] });
        if (rr.ok) { this.tokenMismatch = false; this.lastVerdict = 'ok'; return true; }
        /* v6.3 보기 전용 열쇠 — 서버가 'read-only' 라고 알려 줍니다 (화면뿐 아니라 서버에서도 막힘) */
        var srvMsg = String((rr.data && rr.data.message) || '');
        if (/read-only/i.test(srvMsg)) { this.lastVerdict = 'reject'; this.lastErr = { code: 'viewreadonly', at: Date.now() }; return false; }
        if (rr.status === 401 || rr.status === 403) { this.tokenMismatch = true; this.lastVerdict = 'reject'; this.lastErr = { code: '42501', at: Date.now() }; return false; }
        if (rr.status === 404) { this.lastVerdict = 'retry'; this.lastErr = { code: 'maint', at: Date.now() }; return false; }   /* v6.2 서버 점검 중 — 기기에 보관 후 다시 */
        else if (rr.status === 0) { this.lastVerdict = 'retry'; throw new Error('net'); }
        /* v7.0.3 출시 전 '불안정한 인터넷' 테스트 — 500·502·503 같은 일시적 서버 오류와 429(요청 많음)·408(시간 초과)을
           '거절'로 처리해 다시 보내지 않던 것. 요양보호사 화면엔 완료, 가족 화면엔 안 보이는 기록이 생겼습니다.
           일시적 오류는 이 폰에 보관하고 다시 보냅니다 (진짜 거절 = 400 형식·401/403 권한·보기 전용만) */
        else if (rr.status >= 500 || rr.status === 429 || rr.status === 408) { this.lastVerdict = 'retry'; this.lastErr = { code: 'srv' + rr.status, at: Date.now() }; throw new Error('srv'); }
        else {
          /* v4.7 서버 오류 코드를 쉬운 말로 (한도·권한·형식) */
          this.lastVerdict = 'reject';
          this.lastErr = { code: String((rr.data && rr.data.code) || rr.status), at: Date.now() };
          return false;
        }
      }
      this.lastVerdict = 'retry';
      return false;   /* v6.2 RPC 가 준비되지 않았으면 보내지 않고 대기열에 둡니다 (표 직접 쓰기 없음) */
    },

    /* v3.6 호환 경로 — 테이블 전체 배열에 합쳐 PATCH (응답 코드를 반드시 확인) */
    pushTable: async function (depth) {
      return false;   /* v6.2 사용 중지 — 표 전체 덮어쓰기 구조 (작심 검토 #1) */
      var url = SUPA.url + '/rest/v1/' + SUPA.table;
      var h = { apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key, 'Content-Type': 'application/json' };
      var r = await fetch(url + '?select=ops&id=eq.' + encodeURIComponent(this.room), { headers: h, cache: 'no-store' });
      if (r.status === 401 || r.status === 403) { this.probeState = 'denied'; return false; }
      if (!r.ok) throw new Error('get ' + r.status);
      var rows = await r.json();
      var mine = Array.from(this.ops.values());
      if (rows[0]) {
        var serverOps = Array.isArray(rows[0].ops) ? rows[0].ops : [];
        var seen = {};
        serverOps.forEach(function (o) { if (o && o.id) seen[o.id] = 1; });
        mine.forEach(function (o) { if (o && o.id && !seen[o.id]) { serverOps.push(o); seen[o.id] = 1; } });
        var pr = await fetch(url + '?id=eq.' + encodeURIComponent(this.room), {
          method: 'PATCH', headers: Object.assign({ Prefer: 'return=minimal' }, h),
          body: JSON.stringify({ ops: serverOps, updated_at: new Date().toISOString() })
        });
        if (!pr.ok) throw new Error('patch ' + pr.status);
        return true;
      }
      var po = await fetch(url, {
        method: 'POST', headers: Object.assign({ Prefer: 'return=minimal' }, h),
        body: JSON.stringify({ id: this.room, ops: mine })
      });
      if (po.ok) return true;
      if (po.status === 409 && (depth || 0) < 2) return this.pushTable((depth || 0) + 1);  /* 그 사이 방이 생김 */
      if (po.status === 401 || po.status === 403) { this.probeState = 'denied'; return false; }
      throw new Error('post ' + po.status);
    },

    /* op 한 건 전송 — 실패하면 큐에 넣고 상태 칩을 바꿉니다 */
    push: async function (op) {
      if (!op || !op.id) return true;
      if (this.adapter === 'demo') return true;   /* 체험 모드 — 이 기기에만 저장 */
      /* v6.7.2 보기 전용 열쇠 — 서버가 'read-only'로 거절하는 것이 정상이라, 보낼 수 없는
         동의·열람 기록을 '가족에게 전달 안 된 기록'으로 쌓지 않습니다 (새 기기 오해 방지). */
      if (this.serverMode === 'view' || (App && App.mode === 'view')) return false;
      if (this.adapter === 'supabase') {
        try {
          if (await this.pushOne(op)) {
            this.queue.delete(op.id);
            this.saveQueue();
            if (this.status !== 'pending') this.setStatus('live');
            this.schedulePoll(1500);   /* 내 기록이 다른 화면에 보이는지 짧게 확인 */
            return true;
          }
        } catch (e) { this.lastVerdict = 'retry'; }
        if (this.lastVerdict === 'reject') {
          /* v6.3 서버가 거절한 건은 대기열에 넣지 않습니다 — 넣으면 뒤의 정상 기록까지 막힙니다 */
          this.failOne(op, (this.lastErr && this.lastErr.code) || 'reject');
          this.explainFailed();
          if (!this.queue.size && this.status === 'pending') this.setStatus('live');
          this.changed();
          return false;
        }
        this.enqueue(op);
        this.setStatus('pending');
        this.explainError(op);
        this.changed();
        return false;
      }
      /* 클라우드 연결 전 — 기기에는 저장되어 있고, 연결되면 큐에서 자동 전송 */
      this.enqueue(op);
      this.setStatus(navigator.onLine ? 'local' : 'offline');
      this.changed();
      return false;
    },

    /* v4.7 — 실패한 op만 세어 10번 넘게 실패하면 큐에서 내립니다 (영원히 '저장 대기'에 갇히지 않게).
       기기 기록(st.ops)에는 그대로 남으므로 화면·요약서에는 계속 보입니다. */
    explainError: function (op) {
      var code = this.lastErr && this.lastErr.code;
      if (code === '54000') { if (!this._errToast) { this._errToast = true; toast('이 방은 기록 한도에 가까워요 — 오래된 사진·기록을 정리해 주세요'); } }
      else if (code === '22023') { if (!this._errToast) { this._errToast = true; toast('저장 형식 오류가 있었어요 — [설정 → 오류 신고 내용 복사]로 알려 주세요'); } }
      else if (code === 'maint') { if (!this._errToast) { this._errToast = true; toast('서버 점검 중이에요 — 기록은 이 폰에 보관했다가 자동으로 보내요', 4500); } }
      else if (code === '42501') { if (!this._errToast) { this._errToast = true; toast('링크 권한이 만료됐어요 — 가족에게 새 링크를 받아 주세요'); } }
      if (op && op.id && this.queue.has(op.id) && code !== 'unreg') {   /* v6.8.3 등록 대기 중엔 실패로 세지 않음 */
        op._f = (op._f || 0) + 1;
        if (op._f >= 10) {
          this.queue.delete(op.id);
          if (!this._dropToast) { this._dropToast = true; setTimeout(function () { toast('보내지 못한 기록이 있어요 — 연결·링크를 확인해 주세요 (이 기기에는 남아 있어요)'); }, 900); }
        }
      }
      this.saveQueue();
    },

    /* v6.3 거절된 기록을 쉬운 말로 한 번만 알려 줍니다 */
    explainFailed: function () {
      if (this._failToast) return;
      this._failToast = true;
      var code = String((this.lastErr && this.lastErr.code) || 'reject');
      var all = this.failedCount();
      var msg;
      if (code === 'viewreadonly') msg = '보기 전용 열쇠예요 — 기록은 바꿀 수 없어요 (가족 링크에서 해 주세요)';
      else if (code === '42501') msg = '링크 권한이 만료됐어요 — 가족에게 새 링크를 받아 주세요 (못 보낸 기록은 이 폰에 있어요)';
      else if (code === '54000') msg = '방 기록 한도가 가득 찼어요 — 오래된 사진·기록을 정리해 주세요';
      else if (code === '22023') msg = '저장 형식 오류가 있었어요 — [설정 → 오류 신고 내용 복사]로 알려 주세요';
      else msg = '서버가 기록 ' + all + '건을 받아들이지 않았어요 (코드 ' + code + ') — 이 폰에는 남아 있어요';
      setTimeout(function () { toast(msg, 5200); }, 700);
      setTimeout(function () { Sync._failToast = false; }, 20000);
    },

    /* 큐에 쌓인 op를 순서대로 다시 보냅니다 */
    flush: async function () {
      if (this._flushing || !this.queue.size) return;
      if (this.adapter === 'demo') { this.queue.clear(); this.saveQueue(); return; }
      if (!navigator.onLine) { this.setStatus('offline'); return; }
      if (this.adapter === 'local') {
        if (Date.now() - (this._lastTry || 0) < 20000) return;   /* 20초에 한 번만 재연결 시도 */
        try { await this.startCloud(); } catch (e) {}
        if (this.adapter === 'local') return;
      }
      this._flushing = true;
      var list = Array.from(this.queue.values()).slice(0, 30);
      var sent = 0, rejected = 0;
      for (var i = 0; i < list.length; i++) {
        var op = list[i];
        var ok = false;
        try {
          ok = await this.pushOne(op);
        } catch (e) { ok = false; this.lastVerdict = 'retry'; }
        if (ok) { this.queue.delete(op.id); sent++; continue; }
        if (this.lastVerdict === 'reject') {
          /* v6.3 거절된 건만 쏙 빼고, 뒤의 기록은 계속 보냅니다 */
          this.failOne(op, (this.lastErr && this.lastErr.code) || 'reject');
          rejected++;
          continue;
        }
        break;   /* 연결이 끊기면 멈추고 다음 기회에 */
      }
      this.saveQueue();
      this._flushing = false;
      if (rejected) this.explainFailed();
      if (this.queue.size) this.setStatus('pending');
      else {
        this.setStatus('live');
        if (sent) toast('밀린 기록 ' + sent + '건을 보냈어요');
      }
      this.changed();
    },

    send: async function (op) {
      if (!op.id) op.id = uid();
      if (!op.t) op.t = Date.now();
      /* v6.3 기록한 시각(rt) — 지난 날짜 보완처럼 t 가 과거여도 실제 작성 순서를 알 수 있게 */
      if (!op.rt) op.rt = Date.now();
      /* v5.9 복용 기록에 서버 기준 시각을 함께 남깁니다 — 폰 시계가 틀려도 비교할 수 있게
         (지난 날짜 보완·데모처럼 과거 시각으로 넣는 기록은 sv 를 그 시각으로 두어 헷갈리지 않게) */
      if (op.k === 'slot' && op.v && op.sv == null) {
        var near = Math.abs(Date.now() - op.t) < 300000;
        op.sv = near ? Date.now() - (Math.abs(App.skewMs || 0) > 60000 ? App.skewMs : 0) : op.t;
      }
      var fresh = this.add(op);
      if (fresh && op.k === 'slot' && this.room !== DEMO_ROOM) track('check', true);
      this.persist();
      this.changed();
      if (this.bc) { try { this.bc.postMessage(op); } catch (e) {} }
      if (!fresh) return true;
      return this.push(op);
    },

    /* v4.0: 빈 방이면 설정만 만듭니다 — 가짜 이름·가짜 일정은 넣지 않습니다 */
    seedIfEmpty: function () {
      var self = this;
      setTimeout(function () {
        if (self.ops.size) return;
        /* 링크(?k=)로 들어왔는데 방이 비어 있으면 = 삭제됐거나 잘못된 링크 → 새 방을 만들지 않습니다 */
        if (App.k) return;
        /* v6.7.3 열쇠 없는 방 주소인데 서버에 그 방이 없을 때 — 이 기기에 새 방을 만들어
           '부모님 방'처럼 보이게 하지 않고, '방을 찾지 못했어요' 안내를 보여 줍니다.
           (새로 시작하기는 기록을 먼저 만든 뒤 이동하므로 여기에 오지 않습니다) */
        if (self.adapter === 'supabase' && self.settled && self.probeState === '' && self.roomExists === false) {
          self.changed();
          return;
        }
        var t = Date.now();
        var cfg = clone(DEFAULT_CONFIG);
        cfg.tokens = { s: randToken(10), c: randToken(10), f: randToken(10), v: randToken(10) };
        /* v6.7 소개 경로(?ref=)는 더 이상 방 기록에 남기지 않습니다 — 방을 함께 쓰는 사람에게 보이지 않게 */
        self.send({ id: 'seed-config', t: t, k: 'config', v: cfg });
      }, 800);
    },

    /* v4.1 방 기록 전체 초기화 — purge op 하나로 모든 기기에서 이전 기록을 감춥니다.
       설정(토큰·약 시간·PIN)은 그대로 살려 링크가 끊기지 않게 새 config op를 뒤에 넣습니다.
       서버에도 실제로 들어갔는지 확인해서 결과를 돌려줍니다({server, queued}). */
    purge: async function () {
      var st = App.st || derive(Array.from(this.ops.values()));
      var keepCfg = clone(st.cfg);
      var t = Date.now();
      var op = { id: 'purge-' + uid(), t: t, k: 'purge' };
      var cfgOp = { id: 'after-purge-' + uid(), t: t + 1, k: 'config', v: keepCfg };
      var res = { server: false, queued: false };
      /* v4.8 동의 기록은 초기화해도 남깁니다(언제 누가 동의했는지는 증빙이라 기록과 함께 지우지 않음) */
      var keepConsent = [];
      this.ops.forEach(function (o) { if (o && o.k === 'consent') keepConsent.push(o); });
      this.ops.clear();
      this.queue.clear();
      this.saveQueue();
      this.ops.set(op.id, op);
      this.ops.set(cfgOp.id, cfgOp);
      keepConsent.forEach(function (o) { Sync.ops.set(o.id, o); });
      lsSet(this.storeKey(), JSON.stringify([op, cfgOp].concat(keepConsent)));
      this.changed();

      /* 서버 RPC 모드 — 한 번에 보내고, 서버가 실제로 받아들였는지(삽입 건수)까지 확인합니다.
         v4.1 SQL은 가족이 아닌 역할의 purge 는 조용히 걸러 내므로 건수로 알 수 있습니다. */
      if (this.adapter === 'supabase' && this.apiMode === 'rpc' && this.roomExists) {
        try {
          var rr = await this.callRpc('ansim_push', { p_room: this.room, p_token: this.tokenNow() || null, p_ops: [cfgOp, op] });
          if (rr.ok) {
            var n = Number(rr.data);
            if (isFinite(n) && n >= 2) { res.server = true; return res; }
            this.enqueue(cfgOp);
            this.enqueue(op);
            this.setStatus('pending');
            res.queued = true;
            return res;
          }
        } catch (e) {}
      }

      /* 테이블 모드(SQL 실행 전)·연결 실패 — 기존 경로로 보내고, 못 보내면 대기 큐에 둡니다 */
      var okC = false, okP = false;
      try { okC = await this.push(cfgOp); } catch (e) {}
      try { okP = await this.push(op); } catch (e) {}
      res.server = okC && okP;
      res.queued = !res.server;
      this.changed();
      return res;
    }
  };

  /* ---------------- 앱 상태 ---------------- */
  var App = {
    room: '',
    hira: null,             /* v6.9.3 심평원 엑셀 불러오기 미리보기 상태 */
    mode: 'caregiver',
    tab: 'today',
    cfgDraft: null,
    schedForm: null,        /* v4.2 일정 수정·삭제 시트 */
    schedDelConfirm: false, /* v4.2 삭제 두 번 누르기 확인 */
    st: null,
    medForm: null,
    alarmForm: null,
    sr: null,
    vd: { sys: '', dia: '', val: '' },
    gluWhen: '공복',
    vtrend: 'day',   /* v3.1 혈압·혈당 추이: day | month */
    viewDay: '',     /* v3.3 오늘 체크 탭에서 보고 있는 날짜 (기본 오늘) */
    dutyEdit: false, /* v7.0.4 '오늘 밤 당번' 이름 적는 중 */
    wiz: null,       /* v7.0.5 간편 설정 마법사 상태 (새 방 1회) */
    pushSheet: false,/* v7.0.5 알림 설정 시트가 열려 있음 */
    authSheet: null, /* v7.2 보호자 로그인 시트 { next, room, tab, msg, busy } */
    authConsent: false,   /* v7.2 로그인 화면 계정 정보 수집 동의 체크 */
    authTryInApp: false,  /* v7.2 인앱(카톡)에서도 한 번 시도 */
    myRooms: null,   /* v7.2 ansim_my_rooms() 결과 */
    delSheet: null,  /* v7.2 회원탈퇴 시트 { step, choice, msg, busy } */
    pinBuf: '',      /* v3.4 잠금 화면에 누른 PIN 숫자 */
    pinErr: false,
    pinRecovery: false,
    bioOk: null,     /* v3.5 이 기기의 플랫폼 생체인증 지원 여부 (null: 확인 중) */
    bioBusy: false,  /* 등록·해제 진행 중 */
    bioMsg: '',      /* 잠금 화면 생체인증 안내 문구 */
    bioTip: false,   /* PIN으로 연 직후 '지문 등록' 안내 배너 표시 */
    pouchForm: null, /* v3.4 약포지 번호 맞추기 시트 */
    report: null,    /* v3.4 마지막으로 만든 진료용 요약서 */
    cfgSig: '',      /* v3.4 설정 초안이 만들진 당시의 방 설정 서명 */
    k: '',           /* v3.6 주소의 역할 토큰(?k=) */
    kBad: false,     /* 토큰이 맞지 않는 링크 */
    kMissing: false, /* 토큰 링크인데 방을 찾지 못함 */
    kResolved: false,
    entryMode: false,/* 주소에 ?mode= 로 들어옴 (전용 링크만 허용 설정과 함께 씀) */
    shareTab: 'caregiver',
    srUndo: null,    /* v3.6 어르신 '방금 누른 거 취소' 30초 창 */
    srTap: 0,        /* v3.6 어르신 버튼 연타 방어 */
    hoOpen: false,   /* v3.6 인수인계 입력란 펼침 */
    pnForm: null,    /* v3.6 새 약봉투(처방 변경) 시트 */
    /* ---- v4.0 ---- */
    consentChk: { a: false, b: false },
    consentOpen: false,
    inApp: '',
    inAppOff: false,
    netOff: false,
    ios: false,
    standalone: false,
    pinFail: 0,
    pinLockUntil: 0,
    srDay: '',
    srStats: null,   /* v4.5 어르신 1달 기록·통계 화면 { mode: 'day'|'month' } */
    /* ---- v4.7 ---- */
    dayPick: false,      /* 날짜 고르기 입력줄 펼침 */
    staleOff: false,     /* 방 정리 예정 안내 닫음 */
    skewMs: 0,           /* 폰 시계와 서버 시각 차이 */
    skewDays: 0,
    skewOff: false,
    demoBannerOff: false,/* 데모 예시 화면 안내 닫음 */
    slotCancelArm: null, /* v4.7 완료 약 두 번 누르기 확인 { slot, day, t } */
    newRoomTip: '',      /* 방을 막 만든 기기 — 가족 링크 보관 안내 */
    lastCfgBy: null,     /* 마지막 약 설정을 바꾼 사람 { by, t } */
    /* ---- v5.0 ---- */
    pw: null,            /* 웹 푸시 상태 { checked, busy, sub, perm, msg, at } */
    /* ---- v5.4 ---- */
    pendingSlotPhoto: null,  /* 사진을 고르는 중인 복약 칸 { day, slot, at } — 화면 밖 고정 입력칸과 짝 */
    renderHoldUntil: 0,      /* 카메라에서 돌아온 직후 새로 그리기를 잠깐 미루는 시각 */
    /* ---- v4.9 ---- */
    pharm: false,        /* ?mode=pharmacy 약국 발급 도우미 */
    phForm: null,        /* 발급 도우미 입력값 */
    phDone: null,        /* 방금 만든 방 { room, f, c, s, name, tel, elder, ops, ok } */
    sigh: 'morning',     /* 진료 요약서에 보여 줄 시간대 (예약) */
    vfWarn: null,        /* 혈압·혈당 입력 확인 경고 { msg, swap } */
    swUpdate: false,     /* 새 서비스 워커가 준비됨 */
    swOff: false         /* 새 버전 안내 닫음 */
  };

  /* ---------------- v3.6 역할별 전용 초대 토큰 ---------------- */
  function tokensOf(st) {
    var t = (st && st.cfg && st.cfg.tokens) || {};
    return { s: String(t.s || ''), c: String(t.c || ''), f: String(t.f || ''), v: String(t.v || '') };
  }
  function hasTokens(st) { var t = tokensOf(st); return !!(t.s || t.c || t.f || t.v); }
  function tokenFor(st, mode) {
    var t = tokensOf(st || App.st);
    return mode === 'senior' ? t.s : mode === 'family' ? t.f : mode === 'view' ? t.v : t.c;
  }
  function randToken(n) {
    var ch = '23456789abcdefghjkmnpqrstuvwxyz', s = '', i;
    var arr = new Uint32Array(n);
    try { crypto.getRandomValues(arr); } catch (e) { for (i = 0; i < n; i++) arr[i] = Math.floor(Math.random() * 4294967296); }
    for (i = 0; i < n; i++) s += ch.charAt(arr[i] % ch.length);
    return s;
  }
  /* 비어 있는 역할 토큰만 새로 발급 (다른 역할 링크는 그대로 둡니다) */
  function ensureTokens(st) {
    if (Sync.room === DEMO_ROOM) return null;
    var t = tokensOf(st);
    if (t.s && t.c && t.f && t.v) return t;
    var nt = { s: t.s || randToken(10), c: t.c || randToken(10), f: t.f || randToken(10), v: t.v || randToken(10) };
    Sync.send({ k: 'config', v: { tokens: nt } });
    if (App.st && App.st.cfg) App.st.cfg.tokens = nt;
    /* v4.1 새로 발급받은 열쇠를 이 기기에도 붙입니다 — 주소에서 열쇠를 지우므로 이게 없으면 새로고침 때 잃습니다 */
    if (!App.k || !modeOfToken({ cfg: { tokens: t } }, App.k)) {
      var mine = tokenFor({ cfg: { tokens: nt } }, App.mode);
      if (mine) { App.k = mine; storeToken(mine); }
    }
    return nt;
  }
  function tokenOnlyOn(st) { return !!(st && st.cfg && st.cfg.tokenOnly); }
  /* 이 기기에서 마지막으로 쓴 토큰 — 전용 링크만 허용을 켠 뒤에도
     방 주인이 예전 북마크(?room=)로 들어울 수 있게 합니다. 요양보호사 링크를 재발급하면
     기기에 남은 예전 토큰은 더 이상 맞지 않으므로 같이 끊깁니다. */
  function tkStoreKey() { return 'ansim:ktoken:' + Sync.room; }
  function storedToken() { try { return localStorage.getItem(tkStoreKey()) || ''; } catch (e) { return ''; } }
  function storeToken(k) {
    try { if (k && localStorage.getItem(tkStoreKey()) !== k) localStorage.setItem(tkStoreKey(), k); } catch (e) {}
  }
  /* v4.1 주소에서 역할 열쇠 읽기 — 새 링크는 #k=(해시), 구형 ?k= 링크도 계속 받습니다 */
  function tokenFromUrl() {
    var k = '';
    try {
      var h = String(location.hash || '').replace(/^#/, '');
      if (h) k = new URLSearchParams(h).get('k') || '';
    } catch (e) {}
    if (!k) { try { k = new URLSearchParams(location.search).get('k') || ''; } catch (e) {} }
    return String(k).replace(/[^a-zA-Z0-9]/g, '').slice(0, 32);
  }
  /* 주소창에서 열쇠를 지웁니다 — 남는 주소는 ?room=… 뿐. keepMode 면 ?mode= 는 남깁니다 */
  function rewriteUrl(keepMode) {
    try {
      var u = new URL(location.href);
      /* v7.0.2 저장소가 막힌 브라우저(일부 앱 안 브라우저·사생활 모드)에선 열쇠를 주소에서 지우면
         새로고침 때 방을 잃습니다 → 이 기기에 열쇠가 제대로 저장된 경우에만 주소에서 지웁니다 */
      var keepK = !!(App && App.k) && !lsSet('ansim:lstest', '1');
      u.hash = keepK ? '#k=' + encodeURIComponent(App.k) : '';
      u.searchParams.delete('k');
      if (!keepMode) u.searchParams.delete('mode');
      var qs = u.searchParams.toString();
      history.replaceState(null, '', u.pathname + (qs ? '?' + qs : '') + (keepK ? u.hash : ''));
    } catch (e) {}
  }
  /* 지금 이 기기가 실제로 가진 역할 — 주소 파라미터(?mode=)가 아니라 검증된 열쇠가 기준입니다 */
  function roleNow(st) {
    var k = (App && App.k) || storedToken() || '';
    var m = k ? modeOfToken(st || App.st, k) : '';
    if (m === 'view') return 'family';   /* v6.3 보기 열쇠 — 보는 화면·이름은 자녀와 같게, 쓰기는 막힘 */
    return m || (App && App.mode) || 'caregiver';
  }
  function modeOfToken(st, k) {
    var t = tokensOf(st);
    if (!k) return '';
    if (t.s && k === t.s) return 'senior';
    if (t.c && k === t.c) return 'caregiver';
    if (t.f && k === t.f) return 'family';
    if (t.v && k === t.v) return 'view';      /* v6.3 보기 열쇠 — 서버도 이 열쇠로는 쓰기를 거절합니다 */
    return '';
  }
  function appLink(room, extra) {
    return location.origin + location.pathname + '?room=' + encodeURIComponent(room) + extra;
  }
  /* v7.0.3 P1-4 — 카톡·문자 미리보기용 초대 주소. 정적 페이지는 ?쿼리로 og 메타를 바꿀 수 없어서
     경로(/invite/)가 다른 페이지를 따로 둡니다. 그 페이지는 ?room·#k를 그대로 붙여 앱으로 넘깁니다 */
  function inviteLink(url) {
    try {
      var u = new URL(url);
      u.pathname = u.pathname.replace(/[^\/]*$/, '') + 'invite/';
      return u.toString();
    } catch (e) { return url; }
  }
  /* v4.1 초대 링크 — 역할 열쇠는 주소 '해시'(#k=…)에 넣습니다. 해시는 서버·Referer·카톡
     링크 미리보기로 전송되지 않아 열쇠가 방문 기록·미리보기 서버에 남지 않습니다. */
  function linkFor(mode, st) {
    var tk = tokenFor(st, mode);
    if (mode === 'view') {
      return appLink(Sync.room, '&view=1' + (tk ? '#k=' + encodeURIComponent(tk) : ''));
    }
    return appLink(Sync.room, tk ? '#k=' + encodeURIComponent(tk) : '&mode=' + mode);
  }

  /* ---------------- v4.0 민감정보 동의 게이트 ---------------- */
  function consentOk(room) {
    if (lsGet(CONSENT_KEY)) return true;
    if (room && lsGet(CONSENT_ROOM + room)) return true;
    return false;
  }
  function setConsent(room) {
    var at = new Date().toISOString();
    lsSet(CONSENT_KEY, at);
    if (room) lsSet(CONSENT_ROOM + room, at);
  }
  /* v4.6 익명 집계 — 방 번호·이름·기기 정보 없이 '사건 이름'만 하루 단위로 셉니다.
     v4.7 — 체험(데모) 모드에서는 서버로 아무것도 보내지 않고,
     SQL(v4.6)이 아직 없는 서버에서는 조용히 건너뜁니다(매 로드 404 콘솔 에러 방지). */
  var TRACK_OK = 'ansim:trackok';
  function track(ev, oncePerDay, force) {
    try {
      if (!/^[a-z_]{2,32}$/.test(ev)) return;
      if (Sync.room === DEMO_ROOM) return;                       /* 체험 모드는 서버와 주고받지 않음 */
      /* SQL 미실행으로 보이면 보내지 않음 — 단, 퍼널 입구(첫 화면·방 만들기·체험 클릭·약국 QR)는
         처음 온 기기라 확인 표시가 없을 수밖에 없으므로 기기당 하루 1번은 보냅니다(v4.8) */
      if (!force && Sync.rpcReady !== true && !lsGet(TRACK_OK)) return;
      if (oncePerDay) {
        var dk = 'ansim:tr:' + ev + ':' + dayKey();
        if (lsGet(dk)) return;
        lsSet(dk, '1');
      }
      fetch(SUPA.url + '/rest/v1/rpc/ansim_track', {
        method: 'POST',
        keepalive: true,
        headers: { apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_event: ev })
      }).then(function (r) { if (r && r.ok) lsSet(TRACK_OK, '1'); }).catch(function () {});
    } catch (e) {}
  }
  /* v4.6 서버에 남기는 동의 기록 — 이름·기기 정보 없이 시각·역할·처리방침 판만 */
  var POLICY_VER = '2026-12-26';   /* v7.2 처리방침 판(계정 정보·카카오·RLS 반영) — 동의 기록에 남는 값 */
  function consentOp(role, extra) {
    var t = Date.now();
    var v = { at: t, role: String(role || ''), ver: POLICY_VER, items: ['share', 'cloud', 'proxy'] };
    if (extra && typeof extra === 'object') Object.keys(extra).forEach(function (k) { v[k] = extra[k]; });
    return { id: 'consent-' + uid(), t: t, k: 'consent', v: v };
  }

  /* v7.0 동의 기록 한 곳 — 이 기기 표시 + 서버 기록(누가 했는지 by: self·proxy·link)
     보기 전용 열쇠는 서버가 쓰기를 거절하므로 이 기기에만 남깁니다 */
  function recordConsent(st, extra) {
    setConsent(Sync.room);
    if (Sync.room === DEMO_ROOM) return;
    /* v4.7 동의 역할은 '주소의 ?mode='가 아니라 검증된 링크 열쇠에서 계산합니다 */
    var cRole = modeOfToken(st, App.k || storedToken()) || roleNow(st);
    if (cRole === 'view' || viewOnly(st)) return;
    var cEntry = /[?&]mode=/.test(location.search + location.hash) ? 'link' : (App.k || storedToken() ? 'token' : 'mode');
    var ex = { entry: cEntry, by: cRole === 'family' ? 'proxy' : 'self' };
    if (extra) Object.keys(extra).forEach(function (k) { ex[k] = extra[k]; });
    Sync.send(consentOp(cRole, ex));
  }
  /* v7.0 어르신이 '혼자 볼래요'를 고른 뒤 아직 '네'가 없으면 — 가족 화면에 다시 여쭤봐 달라는 띠 */
  function seniorShareNo(st) {
    var last = null;
    Sync.ops.forEach(function (o) {
      if (o && o.k === 'consent' && o.v && o.v.role === 'senior' && typeof o.v.share === 'boolean' && !o.v.withdrawn) {
        if (!last || (o.t || 0) > (last.t || 0)) last = o;
      }
    });
    return !!(last && last.v.share === false);
  }

  /* 마지막으로 열었던 방 — 홈 화면 아이콘으로 열었을 때 랜딩으로 떨어지지 않게 */
  function saveLastRoom(room, k) {
    if (!room) return;
    var url = '?room=' + encodeURIComponent(room) + (k ? '#k=' + encodeURIComponent(k) : '');
    if (lsGet(LAST_ROOM) !== url) lsSet(LAST_ROOM, url);
  }
  function lastRoomUrl() { return lsGet(LAST_ROOM) || ''; }
  /* v7.0.8 — 주소에 담긴 방 번호 */
  function roomOfUrl(u) {
    var m = /[?&]room=([^&#]+)/.exec(String(u || ''));
    return m ? decodeURIComponent(m[1]) : '';
  }
  /* v7.0.8 — 이 기기에 남은 흔적이 없는 방은 '마지막 방'으로 열지 않습니다.
     저장소가 지워졌거나 열지도 않은 방 주소가 남아 있으면 메인 버튼이 '방을 찾지 못했어요'로
     떨어졌습니다. 이 기기에 기록·열쇠·발급 기록·동의 중 하나라도 있을 때만 다시 열 수 있게 합니다. */
  function roomOpenable(id) {
    if (!id) return false;
    if (id === DEMO_ROOM) return true;
    var val = lsGet('ansimping:' + id);
    if (val && val !== '[]') return true;                 /* 이 기기에 방 기록이 있음 */
    var qu = lsGet('ansim:queue:' + id);
    if (qu && qu !== '[]') return true;                   /* 아직 못 보낸 기록이 있음 */
    /* 이 기기에서 서버와 한 번이라도 주고받은 흔적 — 커서·등록 확인·역할 열쇠·발급 기록·동의 */
    return !!lsGet('ansim:cursor:' + id) || !!lsGet('ansim:reg:' + id) || !!lsGet('ansim:ktoken:' + id) ||
      !!lsGet('ansim:phissued:' + id) || !!lsGet('ansim:consent:room:' + id) || !!lsGet('ansim:bio:' + id);
  }
  function lastRoomName(id) {
    try {
      var arr = JSON.parse(lsGet('ansimping:' + id) || '[]') || [];
      var nm = '';
      arr.forEach(function (o) { if (o && o.k === 'config' && o.v && o.v.elder) nm = String(o.v.elder); });
      return nm;
    } catch (e) { return ''; }
  }

  /* 새 방 만들기 — 동의·로그인(보호자) 후, 전용 토큰 링크로 바로 들어갑니다 (tokenOnly 기본 켜짐).
     v7.2 새 방 생성은 로그인 필수 — 서버에는 ansim_create_room_owned(bootstrap)로 등록됩니다. */
  function createRoom() {
    if (!Auth.isLoggedIn()) { authSheetOpen({ next: 'newroom' }); return; }
    var id = randToken(8);
    var tk = { s: randToken(10), c: randToken(10), f: randToken(10), v: randToken(10) };
    var cfg = clone(DEFAULT_CONFIG);
    cfg.tokens = tk;
    cfg.tokenOnly = true;
    cfg.elder = '';
    cfg.caution = '';
    /* v6.5 자녀 T43·8-10 새 방은 필요시 약을 꺼 둔 채 시작 — 설정에서 필요한 것만 켭니다 (기존 방은 그대로) */
    cfg.prn = (cfg.prn || []).map(function (p) { return Object.assign({}, p, { on: false }); });
    var op = { id: 'seed-config', t: Date.now(), k: 'config', v: cfg };
    lsSet('ansimping:' + id, JSON.stringify([op, consentOp('family')]));
    lsSet('ansim:newroom:' + id, '1');   /* v4.7: 가족 링크 보관 안내 카드 한 번 */
    lsSet(WIZ_KEY + id, '1');   /* v7.0.5 간편 설정 마법사 — 방을 막 만든 이 폰에서 한 번 (기존 방·데모 방에는 없음) */
    setConsent(id);
    track('room_created', false, true);
    /* v6.7 공유 장치로 들어와 7일 안에 만든 방 — 한 번만 셉니다 (방에는 아무것도 남기지 않음) */
    var shk = shareRefKind();
    if (shk) { track(refEventRoom(shk), false, true); lsDel('ansim:refat'); }
    saveLastRoom(id, tk.f);
    /* v4.7 — 방을 만든 사람이 곧 방 주인(자녀)입니다. 지금까지 요양보호사 열쇠로 열려
       첫 화면이 어색했습니다. 가족 열쇠로 열어 설정·가족 링크 보관을 바로 할 수 있게 합니다. */
    location.href = location.pathname + '?room=' + id + '#k=' + tk.f;
  }

  /* 토큰이 없는 기존 방은 한 번 자동 발급 — v4 SQL(keys)과 맞물리게 */
  function autoIssueTokens() {
    if (!App.room || App.room === DEMO_ROOM) return;
    if (App.mode === 'senior') return;
    if (!Sync.ops.size) return;   /* 빈 방(잘못된 링크·삭제된 방)에는 토큰을 만들지 않음 */
    /* v4.1 App.st 를 쓰지 않고 지금 기록으로 다시 계산합니다.
       (화면이 아직 그려지기 전이면 App.st 가 빈 설정이라, 열기만 해도 토큰을 새로 발급해
        이미 보낸 링크를 끊어 버리는 일이 있었습니다) */
    var st = derive(Array.from(Sync.ops.values()));
    var tk0 = tokensOf(st);
    if (hasTokens(st)) {
      /* v6.3 기존 방에 '보기 열쇠'만 없으면 가족 기기에서 한 번 발급합니다.
         (가족이 아니면 다른 역할 열쇠가 '~' 로 가려져 있어 새로 만들면 안 됩니다) */
      if (!tk0.v && roleNow(st) === 'family' && !viewOnly(st)) ensureTokens(st);
      return;
    }
    ensureTokens(st);
  }

  /* ---------- v4.0 알림 띠 (오프라인·저장 대기·인앱 브라우저) ---------- */
  /* v4.9 대기 큐에 쌓인 가장 오래된 기록 시각 — '왜 안 보이지'를 풀어 줍니다 */
  function queueOldest() {
    var t = 0;
    /* v6.5 실제로 누른 시각(rt) — 지난 날짜 보완은 t 가 그날 약 시각이라 헷갈렸습니다 */
    Sync.queue.forEach(function (o) { var at = o && (o.rt || o.t); if (at && (!t || at < t)) t = at; });
    return t;
  }
  /* v4.9 새 버전이 준비되면 화면에서 바로 새로고침 */
  function swBanner() {
    if (!App.swUpdate || App.swOff) return '';
    return '<div class="netbar warn"><span>🔄 새 버전이 준비됐어요 — 새로고침하면 최신 화면으로 바뀝니다.</span>' +
      '<button type="button" class="nb-b" data-a="sw-refresh">새로고침</button>' +
      '<button type="button" class="nb-x" data-a="sw-off" aria-label="닫기">✕</button></div>';
  }
  function netBanner() {
    if (App.netOff) return '';
    var q = Sync.pendingCount();
    if (!navigator.onLine) {
      /* v6.2 연결 상태 띠는 화면 읽기 프로그램이 알 수 있게 role=status */
      return '<div class="netbar off" role="status" aria-live="polite"><span>📴 인터넷이 끊겨 있어요 — ' + (q ? '지금 누른 기록 <b>' + q + '건</b>은 이 기기에 먼저 저장됐고, ' : '') +
        '연결되면 자동으로 보내 드려요</span>' +
        (q ? '<button type="button" class="nb-b" data-a="retry-now">다시 시도</button>' : '') + '</div>';
    }
    if (q) {
      var oldest = queueOldest();
      return '<div class="netbar wait" role="status" aria-live="polite"><span>⏳ 저장 대기 <b>' + q + '건</b>' +
        (oldest ? ' · 가장 오래된 기록 ' + fmtHM(oldest) : '') +
        ' — 연결되면 자동으로 보내 드려요</span>' +
        '<button type="button" class="nb-b" data-a="retry-now">지금 보내기</button></div>';
    }
    return '';
  }
  function inAppBanner() {
    if (!App.inApp || App.inAppOff) return '';
    /* v7.0.2 한 줄로 짧게 — 첫 화면에서 약 칸을 밀어내지 않게 */
    /* v7.0.3 더 짧게 — 글씨 200%에서 띠가 화면 1/4을 차지하지 않게 (앱 안 브라우저는 푸시 알림을 못 받음) */
    return '<div class="netbar warn"><span>📱 ' + esc(App.inApp) + ' 안에선 <b>알림이 안 와요</b></span>' +
      '<button type="button" class="nb-b" data-a="open-browser">브라우저로</button>' +
      '<button type="button" class="nb-x" data-a="inapp-off" aria-label="안내 닫기">✕</button></div>';
  }
  /* v6.8 홈 화면 추가 띠 (화면 맨 아래 고정) — 설치 안 한 폰에서만, [✕]는 14일 동안 숨김.
     아이폰은 홈 화면에 추가한 앱에서만 웹 푸시가 옵니다(iOS 16.4+). 안드로이드는 추가 없이도 오므로 '앱처럼'만 말합니다.
     어르신 화면·데모 방·카톡 안 브라우저(위 띠가 따로 안내)·PC에는 띄우지 않습니다. */
  function a2hsAndroid() { try { return /Android/i.test(navigator.userAgent || ''); } catch (e) { return false; } }
  function a2hsWanted() {
    if (App.standalone || App.inApp || App.a2hsPending) return false;
    if (App.room && firstDoShown(App.st)) return false;   /* v7.0.2 첫 할 일 카드가 있는 동안은 아래 띠를 미룸 (안내는 한 번에 하나) */
    if (!App.ios && !a2hsAndroid()) return false;
    if (App.room && (App.mode === 'senior' || Sync.room === DEMO_ROOM)) return false;
    /* v6.8.2 설정 탭에서는 띠를 숨깁니다 — 아래에 붙는 [설정 저장] 바를 가리지 않게 (설정엔 '홈 화면에 추가' 줄이 따로 있음) */
    if (App.room && App.tab === 'settings') return false;
    if (lsGet('ansim:a2hs:done') === '1') return false;
    var off = Number(lsGet('ansim:a2hs:off') || 0);
    return !(off && Date.now() - off < 14 * 864e5);
  }
  /* v6.8.1 설정 → 이 기기: 띠를 [✕]로 닫았어도 언제든 설치할 수 있게. 설치하면 사라짐 */
  function a2hsRow() {
    if (App.standalone || App.inApp) return '';   /* 설치가 실패했을 때 다시 시도할 곳이라 설치 중에도 남겨 둡니다 */
    if (!App.ios && !a2hsAndroid()) return '';
    if (lsGet('ansim:a2hs:done') === '1') return '';
    return '<div class="row-line a2hs-row"><span class="r-lab">📲 홈 화면에 추가<small class="r-sub">' +
        (App.ios ? '아이폰은 추가해야 알림이 와요' : '앱처럼 주소창 없이 바로 열려요') + '</small></span>' +
      '<button type="button" class="btn-ghost bl-btn" data-a="a2hs-go">' + ((App.ios || !App.bip) ? '방법' : '추가') + '</button></div>';
  }
  function a2hsBar() {
    if (!a2hsWanted()) return '';
    /* 360px 폰에서 어중간하게 끊기지 않게 두 줄로 나눠 둡니다 */
    var txt = App.ios ? '홈 화면에 추가해야<br><b>알림이 와요</b>' : '홈 화면에 추가하면<br><b>앱처럼 바로 열려요</b>';
    var btn = (App.ios || !App.bip) ? '방법' : '추가';
    return '<div class="a2hs-sp" aria-hidden="true"></div>' +
      '<div class="a2hs" role="region" aria-label="홈 화면에 추가">' +
        '<span class="a2hs-i" aria-hidden="true">📲</span><span class="a2hs-t">' + txt + '</span>' +
        '<button type="button" class="a2hs-b" data-a="a2hs-go">' + btn + '</button>' +
        '<button type="button" class="a2hs-x" data-a="a2hs-off" aria-label="홈 화면 추가 안내 닫기">✕</button>' +
      '</div>';
  }
  /* v4.7 — 서버 응답의 Date 헤더로 기기 시계를 점검합니다 (1일 이상 차이 때만 안내) */
  function noteServerTime(dateStr) {
    if (!dateStr) return;
    var t = Date.parse(dateStr);
    if (!isFinite(t)) return;
    var diff = Date.now() - t;
    App.skewMs = Math.abs(diff) > 60000 ? diff : 0;
    App.skewDays = Math.round((Math.abs(diff) / 864e5) * 10) / 10;
  }
  function clockBanner() {
    if (!App.skewDays || App.skewDays < 1 || App.skewOff) return '';
    var dir = App.skewMs > 0 ? '빠르' : '느리';
    return '<div class="netbar warn"><span>🕒 폰 날짜·시각이 서버와 <b>' + App.skewDays + '일</b> 차이 나요 (폰 시계가 ' + dir + '게 맞춰져 있어요). 기록이 다른 날로 들어갈 수 있으니 <b>설정 → 날짜 및 시간 → 자동</b>으로 맞춰 주세요.</span>' +
      '<button type="button" class="nb-x" data-a="skew-off" aria-label="안내 닫기">✕</button></div>';
  }
  /* v4.7 — 이 방을 마지막으로 저장한 지 150일이 넘으면 정리 예정을 알립니다 (180일 자동 파기) */
  function lastOpAt() {
    var last = 0;
    Sync.ops.forEach(function (o) { if (o && o.t && o.t > last && o.t <= Date.now() + 864e5) last = o.t; });
    return last;
  }
  function staleBanner() {
    if (Sync.room === DEMO_ROOM || App.staleOff) return '';
    var last = lastOpAt();
    if (!last) return '';
    var days = Math.floor((Date.now() - last) / 864e5);
    if (days < 150) return '';
    return '<div class="netbar wait"><span>📦 이 방을 <b>' + days + '일</b> 동안 저장하지 않았어요 — 마지막 사용 후 180일이 지나면 정리됩니다. 한 번 눌러 두시면 계속 남아요.</span>' +
      '<button type="button" class="nb-b" data-a="keep-alive">이 방 지키기</button>' +
      '<button type="button" class="nb-x" data-a="stale-off" aria-label="안내 닫기">✕</button></div>';
  }

  /* v6.0 초대 기한을 서버에서도 확인 — 폰 날짜를 바꿔 기한을 넘기는 경우를 막습니다 */
  function serverInviteCheck() {
    if (App.invChecked || Sync.room === DEMO_ROOM || !App.k) return;
    if (Sync.adapter !== 'supabase') return;
    if (!Sync.roomExists) return;   /* v6.7.2 등록 전에는 401 이 정상 — 서버를 부르지 않습니다 */
    App.invChecked = true;
    Sync.callRpc('ansim_invite_state', { p_room: Sync.room, p_token: Sync.tokenNow() || null })
      .then(function (r) {
        if (r && r.ok && r.data && r.data.expired === true) {
          var known = !!App.tkKnown || lsGet('ansim:invok:' + Sync.room) === '1';
          if (!known) { App.invExpiredSrv = true; render(); }
        }
      })
      .catch(function () {});
  }

  function renderTokenWait() {
    return '<div class="gate"><div class="gate-ico">🔗</div>' +
      '<div class="gate-t">링크를 확인하고 있어요</div>' +
      '<div class="gate-s">잠시만 기다려 주세요</div></div>';
  }
  /* v7.0.2 이 기기 링크가 어떤 역할이었는지 기억 — 끊긴 링크는 서버가 역할을 알려 주지 않아, 안내를 역할별로 나누려고 씁니다
     (열쇠 값은 남기지 않고 앞 4자만 비교용으로) */
  function noteLinkRole(role) {
    var k = App.k || storedToken() || '';
    if (!k || !Sync.room || Sync.room === DEMO_ROOM) return;
    var val = role + ':' + k.slice(0, 4);
    if (lsGet('ansim:krole:' + Sync.room) !== val) lsSet('ansim:krole:' + Sync.room, val);
  }
  function lastLinkRole() {
    var k = App.k || storedToken() || '';
    var v = String(lsGet('ansim:krole:' + Sync.room) || '');
    var i = v.indexOf(':');
    if (i < 0 || !k || v.slice(i + 1) !== k.slice(0, 4)) return App.viewParam ? 'view' : '';
    return v.slice(0, i);
  }
  /* v7.0.3 요양보호사 첫 방문 1회 — '성함 미입력' 카드 대신 화면 아래 스낵(이 기기·이 방에서 한 번만) */
  function cgFirstSnack(st) {
    if (App.cgSnackDone || App.tab !== 'today' || st.cfg.elder || Sync.room === DEMO_ROOM) return;
    if (roleNow(st) !== 'caregiver' || viewOnly(st) || lsGet(devKey('cgname')) === '1') return;
    App.cgSnackDone = true;
    setTimeout(function () {
      if (document.getElementById('snack') && document.getElementById('snack').classList.contains('show')) return;
      lsSet(devKey('cgname'), '1');
      snack('가족이 어르신 성함을 아직 안 적었어요 · 기록은 그대로 남아요', '알겠어요', function () {});
    }, 1200);
  }
  function renderTokenBad() {
    var lr = lastLinkRole();
    return '<div class="gate"><div class="gate-ico">🔒</div>' +
      '<div class="gate-t">' + (lr === 'view' ? '보기 링크가 끊겼어요' : '링크가 만료되었어요') + '</div>' +
      '<div class="gate-s">' + (lr === 'view'
        ? '가족이 <b>보기 링크를 새로 만들었어요</b>.<br>가족에게 새 보기 링크를 다시 받아 주세요.'
        : lr === 'caregiver'
          ? '새 요양보호사가 오셨거나 가족이 링크를 새로 만들었어요.<br>방 주인에게 <b>새 링크</b>를 다시 받아 주세요.'
          : '가족이 링크를 새로 만들었어요.<br>방 주인에게 <b>새 링크</b>를 다시 받아 주세요.') + '</div>' +
      '<div class="gate-room">방 번호 ' + esc(Sync.room) + '</div>' +
      rcGateBlock('새 링크를 받지 못했다면, 종이에 적어 둔 <b>가족 복구 코드</b>로 열 수 있어요.') +
    '</div>';
  }
  function renderTokenMissing() {
    return '<div class="gate"><div class="gate-ico">❓</div>' +
      '<div class="gate-t">방을 찾지 못했어요</div>' +
      '<div class="gate-s">링크가 잘려 있거나 방이 삭제되었을 수 있어요.<br>가족에게 링크를 다시 받아 주세요.</div>' +
      (gateAutoRetry() ? '<div class="gate-s gate-auto">방금 만든 방이면 곧 열려요 — 자동으로 다시 확인하고 있어요</div>' : '') +
      '<div class="gate-room">방 번호 ' + esc(Sync.room) + '</div>' +
      rcGateBlock('링크가 잘렸다면 종이에 적어 둔 <b>가족 복구 코드</b>로 방을 다시 열 수 있어요.') +
      '<button type="button" class="btn-ghost gate-retry" data-a="retry-now">다시 확인</button>' +
      /* v7.0.8 링크로 들어온 없는 방이 막다른 길이 되지 않게 — 처음 화면·체험으로 돌아가는 길 */
      (App.k ? '' : '<a class="btn-ghost gate-away" href="./">처음 화면으로</a>') +
      (App.k ? '<a class="btn-ghost gate-away" href="?room=' + DEMO_ROOM + '&mode=' + landingDemoMode() + '&src=gate">가입 없이 체험해 보기</a>' : '') +
      '</div>';
  }
  /* v6.8.3 실전 매트릭스 R9 — 느린 폰에서 가족이 방 등록(약 20초) 전에 링크를 보내면
     받은 폰에 '방을 찾지 못했어요'가 떴습니다. 열쇠(#k)로 들어온 폰은 약 2분 동안 12초마다 다시 확인합니다. */
  function gateAutoRetry() {
    if (!App.k || Sync.adapter !== 'supabase') return false;
    var n = App.gateRetryN || 0;
    if (n >= 10) return false;
    if (!App.gateRetryT) {
      App.gateRetryT = setTimeout(function () {
        App.gateRetryT = null;
        App.gateRetryN = (App.gateRetryN || 0) + 1;
        if (App.gateKind !== 'missing' || !navigator.onLine) { if (App.gateKind === 'missing') render(); return; }
        Sync.probeState = '';
        Sync.tokenMismatch = false;
        Sync.settled = false;
        Sync.startCloud().then(function () { Sync.settled = true; Sync.changed(); }).catch(function () { Sync.settled = true; render(); });
      }, 12000);
    }
    return true;
  }
  /* v6.8.3 아직 서버에 없는 방의 링크는 보내지 않게 — 보내도 다른 폰에서 안 열립니다 */
  /* 서버엔 붙었는데 이 방이 아직 서버에 없다고 확인된 상태 (새 방 등록 직전·실패) — 오프라인일 땐 해당 없음 */
  function roomRegistering() {
    if (!Sync.room || Sync.room === DEMO_ROOM) return false;
    var rk = 'ansim:reg:' + Sync.room;
    if (Sync.roomExists) { if (lsGet(rk) !== '1') lsSet(rk, '1'); return false; }
    if (lsGet(rk) === '1') return false;          /* 한 번 서버 확인된 방은 다시 막지 않음 */
    return roomNewTip() !== '';                    /* 이 폰에서 막 만든 방만 */
  }
  function regGuard() {
    if (!roomRegistering() && !(Sync.lastCreate && !Sync.lastCreate.ok && !Sync.roomExists)) return false;
    toast(Sync.lastCreate && !Sync.lastCreate.ok
      ? '아직 서버에 방이 없어요 — 가족 화면의 [다시 등록하기]를 먼저 눌러 주세요'
      : '방을 서버에 등록하는 중이에요 — 몇 초 뒤 다시 눌러 주세요', 4200);
    return true;
  }
  /* v4.9 링크 오류 화면의 복구 코드 입력 — 링크를 통째로 잃은 경우 바로 다시 열 수 있게 */
  function rcGateBlock(msg) {
    return '<details class="rc-gate"><summary>🔑 가족 복구 코드로 열기</summary>' +
      '<div class="rc-sub">' + msg + '</div>' +
      '<input id="rcGate" class="rc-inp" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="예: 7K2P-9XM4-Q3HT-...">' +
      '<button type="button" class="btn-ghost" style="width:100%;min-height:50px" data-a="rc-open" data-inp="rcGate">이 코드로 열기</button>' +
      '<div class="rc-sub">코드는 <b>방 주인(자녀)</b>이 [⚙️ 설정 → 🔑 내 가족 링크 백업]에서 확인할 수 있어요.</div>' +
    '</details>';
  }
  /* v4.0 네트워크가 느리거나 끊긴 것과 '방 없음(404)'을 구분 */
  function renderNetSlow() {
    return '<div class="gate"><div class="gate-ico">📶</div>' +
      '<div class="gate-t">연결이 느려요</div>' +
      '<div class="gate-s">전화가 인터넷에 붙는 중이에요. 잠시 뒤에 다시 확인해 주세요.<br>지하·엘리베이터에서는 연결이 늦을 수 있어요.</div>' +
      '<button type="button" class="btn-ghost gate-retry" data-a="retry-now">다시 확인</button></div>';
  }
  /* v5.9 초대 링크 유효기간이 지난 링크 — 처음 여는 폰만 막고, 이미 쓰던 폰은 그대로 */
  function renderInviteExpired() {
    return '<div class="gate"><div class="gate-ico">⏳</div>' +
      '<div class="gate-t">초대 링크 유효기간이 지났어요</div>' +
      '<div class="gate-s">가족이 정한 기간(' + esc(fmtShort(inviteExpOf(App.st || {}))) + ')이 지나 이 링크로는 새로 열 수 없어요.<br>가족에게 <b>새 링크</b>를 받아 주세요.</div>' +
      '<div class="gate-room">방 번호 ' + esc(Sync.room) + '</div>' +
      rcGateBlock('가족 복구 코드가 있다면 이 코드로 다시 열 수 있어요.') + '</div>';
  }
  function renderTokenOnly() {
    return '<div class="gate"><div class="gate-ico">🔐</div>' +
      '<div class="gate-t">전용 링크로만 열 수 있어요</div>' +
      '<div class="gate-s">이 방은 방에서 받은 <b>전용 링크</b>로만 열립니다.<br>' +
        '가족에게 링크를 다시 받아 열어 주세요.</div>' +
      '<div class="gate-room">방 번호 ' + esc(Sync.room) + '</div></div>';
  }
  /* v6.9.4 서버가 가린 열쇠('~')만 가진 폰이 더 넓은 역할 열쇠를 받았을 때 — 기기 기록을 비우고 다시 받기.
     보낼 기록이 남아 있으면 지우지 않습니다(그때는 서버 역할로 화면만 엽니다). 한 탭에서 한 번만. */
  function roleResync(st, sv) {
    var t = tokensOf(st);
    var masked = t.s === '~' || t.c === '~' || t.f === '~' || t.v === '~';
    if (!masked || Sync.queue.size > 0) return false;
    var gk = 'ansim:rrs:' + Sync.room;
    try { if (sessionStorage.getItem(gk) === App.k) return false; sessionStorage.setItem(gk, App.k); } catch (e) { return false; }
    try { localStorage.setItem(tkStoreKey(), App.k); } catch (e) {}
    lsDel(Sync.storeKey()); lsDel(Sync.cKey());
    setTimeout(function () { location.reload(); }, 50);
    return true;
  }
  /* v7.2 로그인 멤버십 역할(owner/guardian/viewer) → 앱 화면 모드 */
  function memberMode(mem) { return (mem === 'owner' || mem === 'guardian') ? 'family' : mem === 'viewer' ? 'view' : ''; }
  /* v7.2 로그인한 소유자가 열쇠 없이 들어오면 pull 로 받은 config 의 가족 열쇠를 조용히 채택(주소창엔 안 보임) */
  function adoptFamilyToken(st, force) {
    if (Sync.room === DEMO_ROOM) return;
    if (App.k && !force) return;
    var t = tokensOf(st);
    if (t.f && t.f !== '~' && t.f.length >= 6) {
      App.k = t.f;
      try { storeToken(t.f); } catch (e) {}
    }
  }
  /* 통과하면 '', 막아야 하면 화면 HTML — App.gateKind 로 '확인 중(wait)'을 구분합니다 */
  function tokenGate(st) {
    var isDemo = Sync.room === DEMO_ROOM;
    var tk = tokensOf(st), has = hasTokens(st);
    var mm = memberMode(Sync.memberRole);   /* v7.2 로그인 멤버십으로 열 수 있는 모드 */
    App.gateKind = '';
    /* v4.0 서버가 링크 열쇠를 거절한 경우 — 바로 안내 */
    if (App.k && Sync.tokenMismatch && Sync.settled) { App.gateKind = 'bad'; return renderTokenBad(); }
    if (App.k) {
      if (has) {
        var m = modeOfToken(st, App.k);
        if (m) {
          /* v5.9 초대 링크 유효기간 — 이 기기에서 썼던 방은 그대로 열립니다 */
          /* v5.9.1 'Sync.ops.size > 0'은 열쇠가 맞으면 늘 참이라(기록을 받은 뒤 판정) 기한이 한 번도 걸리지 않았습니다.
             이 기기에 남은 열쇠·이전 통과 표시만 '이미 쓰던 기기'로 봅니다. */
          var known = !!App.tkKnown || lsGet('ansim:invok:' + Sync.room) === '1';
          if (!isDemo && (inviteExpired(st) || App.invExpiredSrv) && !known) {
            /* 불러올 때 미리 저장한 열쇠를 지워, 새로고침으로 기한을 넘기지 못하게 합니다 */
            try { if (localStorage.getItem(tkStoreKey()) === App.k) localStorage.removeItem(tkStoreKey()); } catch (e) {}
            App.gateKind = 'exp'; return renderInviteExpired();
          }
          App.mode = m; App.kResolved = true; App.kBad = false;
          if (!App.famPreview) storeToken(App.k);   /* v6.5 자녀 4-5 미리 보기 중엔 저장된 가족 열쇠를 덮지 않음 */
          lsSet('ansim:invok:' + Sync.room, '1');
          serverInviteCheck();
          return '';
        }
        if (!isDemo) {
          /* v6.9.4 실기기(BrowserStack) — 이 폰이 먼저 요양보호사·보기 링크로 열렸으면 서버가 가린
             열쇠('~')만 남아 있어, 가족 링크를 열어도 '만료'로 잠겼습니다. 서버가 이 열쇠를 확인해 주면
             이 폰의 기록을 비우고 가족 권한으로 처음부터 다시 받습니다. */
          if (Sync.adapter === 'supabase' && !Sync.settled) { App.gateKind = 'wait'; return renderTokenWait(); }
          var sv = Sync.serverModeTok === App.k ? Sync.serverMode : '';
          if (sv && roleResync(st, sv)) { App.gateKind = 'wait'; return renderTokenWait(); }
          if (sv) { App.mode = sv; App.kResolved = true; App.kBad = false; return ''; }
          /* v7.2 로그인한 방 소유자·멤버 — 이 폰에 남은 열쇠가 틀려도 멤버십으로 엽니다 */
          if (mm) {
            App.mode = mm; App.kResolved = true; App.kBad = false;
            if (mm === 'family') adoptFamilyToken(st, true);
            lsSet('ansim:invok:' + Sync.room, '1');
            return '';
          }
          App.gateKind = 'bad'; return renderTokenBad();
        }
      } else if (!isDemo) {
        if (!Sync.settled) { App.gateKind = 'wait'; return renderTokenWait(); }
        /* v6.7.6 서버가 '그 방 없다'고 확인한 열쇠 없는 주소는, 동의·열람 기록이 이 기기에
           쌓여 있어도(ops>0) 빈 방 화면 대신 안내를 보여 줍니다. */
        var srvGone = !App.k && Sync.adapter === 'supabase' && Sync.probeState === '' && Sync.roomExists === false;
        if (!Sync.ops.size || srvGone) {
          if (Sync.probeState === 'neterr') { App.gateKind = 'net'; return renderNetSlow(); }
          App.gateKind = 'missing'; return renderTokenMissing();
        }
      }
      return '';
    }
    /* v4.1 열쇠는 주소에서 지웠으므로(v=56부터), 이 기기에 남은 방 토큰으로 역할을 이어 갑니다.
       ?mode= 로 들어온 예전 링크·미리보기는 화면만 그 모드로 보여 줍니다(권한은 열쇠가 결정). */
    /* v6.7.6 열쇠 없는 방 주소인데 서버가 '그 방 없다'고 확인하면, 동의·열람 기록(ops)이
       쌓여 있어도 빈 방 화면 대신 안내를 보여 줍니다. */
    if (!isDemo && !has && Sync.settled && Sync.adapter === 'supabase' && Sync.probeState === '' && Sync.roomExists === false) {
      App.gateKind = 'missing'; return renderTokenMissing();
    }
    /* v7.2 로그인만으로 들어온 방 소유자·멤버(이 폰에 열쇠가 없음) — tokenOnly 방이어도 열어 줍니다 */
    if (!isDemo && mm) {
      App.mode = mm; App.kResolved = true; App.kBad = false;
      if (mm === 'family') adoptFamilyToken(st, true);
      lsSet('ansim:invok:' + Sync.room, '1');
      return '';
    }
    if (!isDemo && has) {
      var stk = storedToken();
      var sm = stk ? modeOfToken(st, stk) : '';
      if (sm) {
        if (!App.entryMode) { App.k = stk; App.mode = sm; App.kResolved = true; return ''; }
      } else if (tokenOnlyOn(st)) {
        App.gateKind = 'only';
        return renderTokenOnly();
      }
    }
    return '';
  }

  /* ---------------- v7.2 보호자 로그인 동선 · 계정 관리 ---------------- */
  /* 돌아올 주소 — 같은 사이트 안 주소만 콜백이 허용해 복귀합니다(auth/callback.js) */
  function authNextUrl(kind, room) {
    var base = location.pathname;
    if (kind === 'newroom') return base + '?authnew=1';
    if (kind === 'claim' && room) return base + '?room=' + encodeURIComponent(room) + '&authclaim=1' + (App.k ? '#k=' + encodeURIComponent(App.k) : '');
    return base + '?authback=1';
  }
  /* 인앱(카톡 등) → 바같 브라우저로 열기 유도. 카카오톡은 openExternal 스킴(사용자가 누른 자리에서 호출) */
  function openExternalBrowser(url) {
    var ua = navigator.userAgent || '';
    if (/KAKAOTALK/i.test(ua)) {
      try { location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(url); return true; } catch (e) {}
    }
    if (/Android/i.test(ua)) {
      try { location.href = 'intent://' + String(url).replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=com.android.chrome;end'; return true; } catch (e2) {}
    }
    copyText(url).then(function (ok) {
      toast(ok ? '주소를 복사했어요 — 크롬·사파리를 열어 주소창에 붙여넣어 주세요' : '크롬·사파리를 열어 주소창에 붙여넣어 주세요', 6000);
    });
    return false;
  }
  function authSheetOpen(opts) {
    opts = opts || {};
    App.authSheet = { next: opts.next || '', room: opts.room || '', tab: 'kakao', msg: '', busy: false, email: '' };
    App.authConsent = false;
    App.authTryInApp = false;
    if (document.getElementById('sheet').hidden) App.sheetOpener = document.activeElement;
    renderAuthSheet();
    document.getElementById('sheet').hidden = false;
  }
  function authSheetCollect() {
    var a = App.authSheet; if (!a) return;
    var e = document.getElementById('authEmail'); if (e) a.email = String(e.value || '');
  }
  function renderAuthSheet() {
    var a = App.authSheet || {};
    var sh = document.getElementById('sheet');
    if (!sh) return;
    var inApp = App.inApp && !App.authTryInApp;
    var consent = !!App.authConsent;
    var html = '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner auth-sheet" role="dialog" aria-modal="true" aria-label="보호자 로그인">' +
        '<div class="sheet-head"><h2>🔐 보호자 로그인</h2><button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">' + (a.next === 'newroom' ? '새 방을 만드는 <b>보호자(방 주인)</b>만 로그인해요. ' : '로그인하면 폰을 바꾸거나 링크를 잃어도 <b>내 방</b>을 다시 열 수 있어요. ') +
          '어르신·요양보호사·로그인 안 하는 가족은 <b>초대 링크</b>로 그대로 써요.</div>';
    if (inApp) {
      html += '<div class="auth-inapp">📱 <b>' + esc(App.inApp) + ' 안에서는 로그인이 안 되거나 매번 풀려요.</b>' +
        '<span>크롬·사파리 같은 바깥 브라우저에서 로그인해 주세요. 기존 초대 링크는 여기서도 그대로 열려요.</span>' +
        '<button type="button" class="btn-primary" data-a="auth-ext">브라우저로 열기</button>' +
        '<button type="button" class="btn-ghost" data-a="auth-try-inapp">여기서 한 번 시도</button></div>';
    } else {
      html += '<label class="cs-chk' + (consent ? ' on' : '') + '"><input type="checkbox" id="authConsent"' + (consent ? ' checked' : '') + '>' +
          '<span><b>(필수)</b> 계정 정보(카카오 회원번호 또는 이메일·닉네임·프로필 사진)를 <b>방 소유 확인과 기기 변경 시 복구</b> 목적으로 수집·이용하는 것에 동의해요. <a href="privacy.html" target="_blank" rel="noopener">처리방침</a></span></label>' +
        (consent ? '' : '<p class="cs-why">동의에 체크하면 로그인 버튼을 누를 수 있어요.</p>') +
        '<button type="button" class="btn-primary auth-k" data-a="auth-kakao"' + (consent ? '' : ' disabled') + '>💬 카카오로 로그인</button>' +
        '<button type="button" class="btn-ghost auth-e" data-a="auth-email-tab"' + (consent ? '' : ' disabled') + '>✉️ 이메일로 로그인·가입</button>';
      if (a.tab === 'email') {
        html += '<div class="auth-email">' +
          '<label class="field"><span class="lab">이메일</span><input id="authEmail" type="email" inputmode="email" autocomplete="email" placeholder="name@example.com" value="' + esc(a.email || '') + '"></label>' +
          '<label class="field"><span class="lab">비밀번호 (8자 이상)</span><input id="authPw" type="password" autocomplete="current-password" placeholder="8자 이상"></label>' +
          '<button type="button" class="btn-primary" data-a="auth-email-go"' + (consent ? '' : ' disabled') + '>이메일로 계속</button>' +
          '<div class="footnote" style="text-align:left">처음이면 자동으로 가입돼요. 비밀번호 찾기는 아직 준비 중이라 잊었다면 카카오 로그인을 써 주세요. 이메일 계정과 카카오 계정은 따로 관리돼요.</div>' +
        '</div>';
      }
      html += '<div class="footnote" style="text-align:left">동의하지 않으면 로그인과 새 방 만들기는 쓸 수 없어요. 기존 초대 링크는 로그인 없이 계속 쓸 수 있어요.<br>로그인한 방 소유자만 서버의 보안 규칙(RLS)으로 자기 방을 조회할 수 있어요.</div>';
    }
    html += (a.msg ? '<div class="auth-msg" role="alert">' + esc(a.msg) + '</div>' : '') +
      '</div>';
    sh.innerHTML = html;
  }
  function authSheetSetMsg(msg) { if (App.authSheet) App.authSheet.msg = msg || ''; renderAuthSheet(); }

  /* 내 방 목록(ansim_my_rooms) — 로그인·폰 변경 복구의 진입점 */
  function refreshMyRooms() {
    if (!Auth.isLoggedIn()) { App.myRooms = null; return Promise.resolve(); }
    return Sync.callRpc('ansim_my_rooms', {}, 12000).then(function (rr) {
      if (rr.ok) {
        App.myRooms = Array.isArray(rr.data) ? rr.data : [];
        if (!App.room) render();
      } else if (rr.status === 404) { App.myRooms = []; }
    }).catch(function () {});
  }
  function reprobe() {
    if (!Sync.room || Sync.room === DEMO_ROOM) { render(); return; }
    Sync.probeState = ''; Sync.tokenMismatch = false; Sync.settled = false;
    Sync.startCloud().then(function () { Sync.settled = true; Sync.changed(); }).catch(function () { Sync.settled = true; render(); });
  }
  /* 로그인 성공 뒤 — 시트를 닫고 원래 하려던 일을 이어 갑니다 */
  async function authAfterLogin() {
    var a = App.authSheet || {};
    var next = a.next || '';
    var room = a.room || Sync.room;
    App.authSheet = null;
    App.myRooms = null;
    try { closeSheet(); } catch (e) {}
    Auth.broadcast('login');
    if (next === 'newroom') { createRoom(); return; }
    if (next === 'claim' && room) { render(); await doClaimRoom(room); return; }
    toast('로그인했어요 · ' + Auth.label(), 3200);
    refreshMyRooms();
    if (Sync.room && Sync.room !== DEMO_ROOM) reprobe(); else render();
  }
  async function doClaimRoom(room) {
    room = room || Sync.room;
    if (!room || room === DEMO_ROOM) return;
    var st = App.st || derive(Array.from(Sync.ops.values()));
    if (roleNow(st) !== 'family' || viewOnly(st)) { toast('가족 링크(방 주인)로 연 화면에서만 계정에 연결할 수 있어요', 4200); return; }
    if (!Auth.isLoggedIn()) { authSheetOpen({ next: 'claim', room: room }); return; }
    var tk = App.k || storedToken() || '';
    toast('계정에 연결하는 중…', 2500);
    var rr = await Sync.callRpc('ansim_claim_room', { p_room: room, p_token: tk });
    if (rr.ok) {
      var d = rr.data || {};
      if (d && d.ok) {
        Sync.memberRole = 'owner';
        toast('이제 내 방이에요 — 폰을 바꿔도 로그인만으로 열 수 있어요', 4500);
        refreshMyRooms();
        render();
        return;
      }
      if (d && d.reason === 'already_owned') { toast('이미 다른 가족이 소유자예요 — 그 가족에게 초대를 요청해 주세요 (가족 링크는 그대로 써요)', 5200); return; }
      toast('연결하지 못했어요 — 잠시 뒤 다시 눌러 주세요', 4000);
      return;
    }
    if (rr.status === 401 || rr.status === 403) { toast('가족 링크(방 주인)로 연 화면에서만 계정에 연결할 수 있어요', 4500); return; }
    if (rr.status === 404) { toast('서버 업데이트(v7.2 SQL)가 아직 적용되지 않았어요 — 잠시 뒤 다시 시도해 주세요', 5200); return; }
    toast('연결하지 못했어요 — 인터넷 연결을 확인해 주세요', 4200);
  }
  async function doLogout() {
    await Auth.logout();
    toast('로그아웃했어요 — 이 폰의 방 열쇠는 그대로 남아 있어요', 4000);
    if (Sync.room && Sync.room !== DEMO_ROOM) reprobe(); else { App.myRooms = null; render(); }
  }
  async function doUnclaim(room) {
    room = room || Sync.room;
    if (!room || !Auth.isLoggedIn()) return;
    var rr = await Sync.callRpc('ansim_leave_room', { p_room: room });
    if (rr.ok && rr.data && rr.data.ok) {
      Sync.memberRole = '';
      toast('계정 연결을 해제했어요 — 방과 기록, 가족 링크는 그대로예요', 4500);
      refreshMyRooms();
      render();
      return;
    }
    toast(navigator.onLine ? '연결을 해제하지 못했어요 — 잠시 뒤 다시 눌러 주세요' : '인터넷에 연결된 뒤 다시 눌러 주세요', 4200);
  }
  /* 이 기기에서 방 사본·열쇠 지우기 (회원탈퇴 '방 삭제') */
  function clearLocalRoom(v) {
    if (!v) return;
    ['ansimping:' + v, 'ansim:queue:' + v, 'ansim:failed:' + v, 'ansim:cursor:' + v, 'ansim:ktoken:' + v, 'ansim:bio:' + v, 'ansim:unlocked:' + v, 'ansim:consent:room:' + v, 'ansim:big:' + v, 'ansim:ob:' + v, 'ansim:phissued:' + v, 'ansim:phnote:' + v, 'ansim:viewonly:' + v].forEach(lsDel);
    var lr = lsGet(LAST_ROOM) || '';
    if (lr.indexOf(v) >= 0) lsDel(LAST_ROOM);
  }

  /* v7.2 회원탈퇴 — 2단 확인 + 방 처리 선택 (ⓐ 모두 삭제 ⓑ 방은 남기고 연결만 해제) */
  function openDeleteSheet() {
    if (!Auth.isLoggedIn()) { authSheetOpen({ next: '' }); return; }
    App.delSheet = { step: 1, choice: 'delete', msg: '', busy: false };
    if (document.getElementById('sheet').hidden) App.sheetOpener = document.activeElement;
    renderDeleteSheet();
    document.getElementById('sheet').hidden = false;
  }
  function ownedRoomsCount() {
    var n = 0;
    (Array.isArray(App.myRooms) ? App.myRooms : []).forEach(function (r) { if (r && r.role === 'owner') n++; });
    return n;
  }
  function renderDeleteSheet() {
    var d = App.delSheet || { step: 1, choice: 'delete' };
    var sh = document.getElementById('sheet');
    if (!sh) return;
    var n = ownedRoomsCount();
    var html = '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner auth-sheet" role="dialog" aria-modal="true" aria-label="회원탈퇴">' +
        '<div class="sheet-head"><h2>회원탈퇴</h2><button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>';
    if (d.step === 1) {
      html += '<div class="sheet-sub">탈퇴하면 <b>로그인 계정과 카카오 연결</b>이 끊기고 되돌릴 수 없어요. 이 방들의 기록은 어떻게 할까요?</div>' +
        '<label class="cs-chk' + (d.choice === 'delete' ? ' on' : '') + '"><input type="radio" name="acctRooms" id="acctRoomsDel"' + (d.choice === 'delete' ? ' checked' : '') + '>' +
          '<span><b>방 데이터도 모두 삭제</b> — 내가 소유한 방 ' + n + '개와 복약 기록이 영구히 사라져요.</span></label>' +
        '<label class="cs-chk' + (d.choice === 'detach' ? ' on' : '') + '"><input type="radio" name="acctRooms" id="acctRoomsDet"' + (d.choice === 'detach' ? ' checked' : '') + '>' +
          '<span><b>방은 남기고 내 연결만 해제</b> — 가족 링크를 가진 사람은 계속 볼 수 있어요. 소유자 자리는 비워요.</span></label>' +
        '<button type="button" class="btn-primary" style="width:100%;min-height:52px;margin-top:12px" data-a="acct-del-next">다음</button>' +
        '<button type="button" class="btn-ghost" style="width:100%;min-height:48px;margin-top:8px" data-a="close-sheet">취소</button>';
    } else {
      html += '<div class="sheet-sub">정말 탈퇴하시겠어요? 아래에 <b>탈퇴</b>라고 적어 주세요.</div>' +
        '<div class="auth-msg" role="note">' + (d.choice === 'delete'
          ? '내가 소유한 방 ' + n + '개와 기록이 영구히 지워지고, 카카오 연결이 끊겨요.'
          : '계정과 카카오 연결은 지워지고, 방과 기록은 가족 링크로 계속 볼 수 있어요.') + '</div>' +
        '<label class="field"><span class="lab">확인 문구</span><input id="acctDelWord" type="text" autocomplete="off" placeholder="탈퇴"></label>' +
        '<button type="button" class="btn-danger" style="width:100%;min-height:52px" data-a="acct-del-go"' + (d.busy ? ' disabled' : '') + '>' + (d.busy ? '탈퇴 처리 중…' : '정말 탈퇴합니다') + '</button>' +
        '<button type="button" class="btn-ghost" style="width:100%;min-height:48px;margin-top:8px" data-a="acct-del-back">뒤로</button>';
    }
    html += (d.msg ? '<div class="auth-msg" role="alert">' + esc(d.msg) + '</div>' : '') + '</div>';
    sh.innerHTML = html;
  }
  async function doAccountDelete() {
    var d = App.delSheet; if (!d || d.busy) return;
    var inp = document.getElementById('acctDelWord');
    if (String((inp && inp.value) || '').trim() !== '탈퇴') { d.msg = '"탈퇴"라고 정확히 적어 주세요.'; renderDeleteSheet(); return; }
    var t = await Auth.fresh();
    if (!t) { d.msg = '로그인이 풀렸어요 — 다시 로그인해 주세요.'; renderDeleteSheet(); return; }
    d.busy = true; d.msg = ''; renderDeleteSheet();
    var res = null, st = 0;
    try {
      var r = await fetch(SUPA.url + '/functions/v1/ansim-account-delete', {
        method: 'POST', headers: { apikey: SUPA.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
        body: JSON.stringify({ rooms: d.choice })
      });
      st = r.status;
      res = await r.json().catch(function () { return null; });
    } catch (e) { st = 0; }
    d.busy = false;
    if (!(st === 200 && res && res.ok)) {
      d.msg = st === 0 ? '인터넷 연결을 확인해 주세요.' : (st === 404 ? '회원탈퇴 기능이 아직 서버에 배포되지 않았어요.' : '탈퇴하지 못했어요 — 잠시 뒤 다시 시도해 주세요.' + (res && res.error ? ' (' + res.error + ')' : ''));
      renderDeleteSheet();
      return;
    }
    var owned = [];
    if (d.choice === 'delete') {
      (Array.isArray(App.myRooms) ? App.myRooms : []).forEach(function (x) { if (x && x.role === 'owner' && x.room) owned.push(String(x.room)); });
      if (Sync.room && Sync.room !== DEMO_ROOM && owned.indexOf(Sync.room) < 0) owned.push(Sync.room);
    }
    Auth.clear();
    App.myRooms = null;
    App.delSheet = null;
    try { closeSheet(); } catch (e2) {}
    Auth.broadcast('logout');
    if (d.choice === 'delete') {
      owned.forEach(function (rm) { clearLocalRoom(rm); });
      toast('탈퇴했어요 — 계정과 방 기록을 지웠습니다', 5000);
      if (Sync.room && owned.indexOf(Sync.room) >= 0) { location.href = location.pathname; return; }
      render();
      return;
    }
    toast('탈퇴했어요 — 방과 기록은 가족 링크로 계속 볼 수 있어요', 5000);
    if (Sync.room && Sync.room !== DEMO_ROOM) reprobe(); else render();
  }

  /* 가족 링크로 연 화면 위 띠 — '내 계정에 연결'(이미 연결됐으면 없음) */
  function authClaimBanner(st) {
    if (Sync.room === DEMO_ROOM) return '';
    if (Sync.adapter !== 'supabase') return '';
    if (roleNow(st) !== 'family' || viewOnly(st)) return '';
    if (Sync.memberRole === 'owner' || Sync.memberRole === 'guardian') return '';
    return '<div class="netbar warn auth-band" role="note"><span>🔐 이 방을 내 카카오 계정에 연결하면 폰을 바꾸거나 링크를 잃어도 <b>로그인만으로</b> 열 수 있어요</span>' +
      '<button type="button" class="nb-b" data-a="auth-claim">' + (Auth.isLoggedIn() ? '내 계정에 연결' : '로그인하고 연결') + '</button></div>';
  }
  /* 설정 → 내 계정 (로그인·연결·연결 해제·로그아웃·회원탈퇴) */
  function authAccountCard(st) {
    if (Sync.room === DEMO_ROOM) return '';
    if (!Auth.isLoggedIn()) {
      return '<div class="card auth-acct"><h3>🔐 보호자 로그인<span class="side">선택</span></h3>' +
        '<div class="footnote" style="text-align:left;margin:0 0 8px">로그인하면 폰을 바꿔도 내 방을 다시 열 수 있어요. <b>로그인하지 않아도</b> 기존 초대 링크로 그대로 쓸 수 있어요.</div>' +
        '<button type="button" class="btn-ghost" style="width:100%;min-height:48px" data-a="auth-open">카카오·이메일로 로그인</button></div>';
    }
    var mem = Sync.memberRole || '';
    var memTxt = mem === 'owner' ? '이 방은 내 계정에 연결돼 있어요(방 주인)'
      : mem === 'guardian' ? '이 방에 가족으로 연결돼 있어요'
      : mem === 'viewer' ? '이 방에 보기 전용으로 연결돼 있어요'
      : '이 방은 아직 내 계정에 연결되지 않았어요';
    return '<div class="card auth-acct"><h3>🔐 내 계정<span class="side">' + esc(Auth.providerLabel()) + '</span></h3>' +
      '<div class="kv"><span class="k">로그인</span><span class="v">' + esc(Auth.label()) + '</span></div>' +
      '<div class="kv"><span class="k">이 방</span><span class="v">' + memTxt + '</span></div>' +
      (roleNow(st) === 'family' && !viewOnly(st) && !mem
        ? '<button type="button" class="btn-primary" style="width:100%;min-height:48px;margin-top:6px" data-a="auth-claim">이 방을 내 계정에 연결</button>' : '') +
      (mem ? '<button type="button" class="btn-ghost" style="width:100%;min-height:48px;margin-top:8px" data-a="auth-unclaim">이 방 계정 연결 해제</button>' : '') +
      '<div class="btn-row" style="margin-top:8px">' +
        '<button type="button" class="btn-ghost" data-a="auth-logout">로그아웃</button>' +
        '<button type="button" class="btn-ghost" data-a="acct-delete">회원탈퇴</button>' +
      '</div>' +
      '<div class="footnote" style="text-align:left">로그아웃하면 이 폰의 로그인만 풀려요(방 열쇠는 그대로). 회원탈퇴는 되돌릴 수 없어요.</div></div>';
  }
  /* 첫 화면 — 로그인한 보호자의 방 목록(ansim_my_rooms) */
  function accountRoomsHtml() {
    if (!Auth.isLoggedIn()) return '';
    var list = Array.isArray(App.myRooms) ? App.myRooms : [];
    var html = '<div class="myrooms acc-rooms"><div class="mr-h">👤 ' + esc(Auth.label()) + ' 님의 방 ' + list.length + '개</div>';
    if (!list.length) html += '<div class="mr-tip">계정에 연결된 방이 아직 없어요. 가족 링크로 연 방에서 [내 계정에 연결]을 누르거나 새로 시작해 주세요.</div>';
    list.slice(0, 8).forEach(function (r) {
      var rm = String((r && r.room) || '');
      var nm = String((r && r.name) || '');
      html += '<div class="mr-row"><button type="button" class="mr-open" data-a="open-acct-room" data-v="' + esc(rm) + '">' +
        '<b>' + esc(nm ? nm + ' 어르신' : '방 ' + rm.slice(0, 4)) + '</b><span>방 ' + esc(rm) + (r && r.role === 'owner' ? ' · 내가 만든 방' : '') + '</span></button></div>';
    });
    html += '<div class="btn-row" style="margin-top:8px"><button type="button" class="btn-ghost" data-a="auth-logout">로그아웃</button></div></div>';
    return html;
  }
  /* v7.2 ?ref= 확장 — share(v/c) · blog · qr(약국·포스터·A5) */
  function refKindOf(ref) {
    var r = String(ref || '');
    if (r === 'share-v') return 'v';
    if (r === 'share-c') return 'c';
    if (/^blog/i.test(r)) return 'blog';
    if (/^(qr|pharmacy|poster|a5)/i.test(r)) return 'qr';
    return '';
  }
  function refEventOpen(k) { return k === 'v' ? 'share_v_open' : k === 'c' ? 'share_c_open' : k ? k + '_open' : ''; }
  function refEventRoom(k) { return k === 'v' ? 'share_v_room' : k === 'c' ? 'share_c_room' : k ? k + '_room' : ''; }

  /* ---------------- 렌더 ---------------- */
  function updateSyncChip() {
    var el = document.getElementById('syncChip');
    if (!el) return;
    var q = Sync.pendingCount();
    var cls = 'chip', txt = '● 연결 중';
    if (!navigator.onLine) { cls += ' local'; txt = '● 오프라인 저장'; }
    else if (q) { cls += ' wait'; txt = '◐ 저장 대기 ' + q; }
    else if (Sync.status === 'demo') { cls += ' local'; txt = '● 체험 모드'; }
    else if (Sync.status === 'live' && roomRegistering()) { cls += ' wait'; txt = '◐ 방 등록 중'; }   /* v6.8.3 */
    else if (Sync.status === 'live') { txt = '● 실시간 공유'; }
    else if (Sync.status === 'pending') { cls += ' wait'; txt = '◐ 저장 대기'; }
    else if (Sync.status === 'local') { cls += ' local'; txt = '● 이 기기만 저장'; }
    else if (Sync.status === 'offline') { cls += ' local'; txt = '● 오프라인 저장'; }
    el.className = cls;
    el.textContent = txt;
  }

  /* v4.0 민감정보 동의 화면 — 동의 없이는 이름·복약 입력을 받지 않습니다 */
  function renderConsent() {
    var a = !!App.consentChk.a, b = !!App.consentChk.b;
    /* v6.5 자녀 1-7 보기 전용 링크로 연 사람은 기록을 남길 수 없으니 '보는 것'에 대한 문구로 */
    var csView = App.mode === 'view' || !!App.viewParam || (!!App.k && !!App.st && modeOfToken(App.st, App.k) === 'view');
    var more = !!App.csMore;
    /* v7.0 한 장 카드 — 체크 2칸 + [동의하고 시작], 보유기간·파기·처리방침은 [자세히 ▾] 안으로 */
    return '<div class="consent">' +
      '<div class="cs-top"><span class="brand">안심핑</span>' +
        (App.consentFrom === 'view' ? '<button class="icon-btn" data-a="cs-cancel" aria-label="닫기">✕</button>' : '') + '</div>' +
      '<div class="cs-hero">🔐</div>' +
      '<h1 class="cs-title">시작하기 전에<br>확인해 주세요</h1>' +
      (csView ? '<p class="cs-lead">가족이 보낸 <b>보기 전용 링크</b>예요. 기록·설정은 못 바꾸고 <b>볼 수만</b> 있어요.</p>' : '') +
      '<label class="cs-chk' + (a ? ' on' : '') + '">' +
        '<input type="checkbox" id="csA" data-a="cs-a"' + (a ? ' checked' : '') + '>' +
        (csView
          ? '<span><b>(필수)</b> 어르신의 건강 정보는 <b>가족끼리만 보고</b>, 밖으로 보내지 않을게요.</span>'
          : '<span><b>(필수)</b> 어르신의 건강 정보(약·혈압·혈당·약 사진)를 <b>가족·요양보호사와 함께 보는 것</b>에 동의해요. ' +
            '저는 <b>어르신 본인</b>이거나, <b>어르신(또는 법정대리인)께 알리고 동의를 받았어요.</b></span>') +
      '</label>' +
      '<label class="cs-chk' + (b ? ' on' : '') + '">' +
        '<input type="checkbox" id="csB" data-a="cs-b"' + (b ? ' checked' : '') + '>' +
        /* v6.5 자녀 T17·9-20 처리방침과 같게 — 기록은 서울 리전, 국외는 푸시 서버뿐 */
        '<span><b>(필수)</b> 기록이 <b>클라우드(서울 서버)</b>에 저장되고, 알림을 켜면 알림 문구가 <b>국외 알림 서버</b>를 거치는 것에 동의해요.</span>' +
      '</label>' +
      (a && b ? '' : '<p class="cs-why">두 칸에 모두 체크하면 [동의하고 시작]을 누를 수 있어요.</p>') +   /* v6.5 자녀 T44 */
      '<button class="btn-primary cs-go" data-a="cs-ok"' + (a && b ? '' : ' disabled') + '>동의하고 시작</button>' +
      '<button type="button" class="cs-more" data-a="cs-more" aria-expanded="' + (more ? 'true' : 'false') + '">자세히 ' + (more ? '▴' : '▾') + '</button>' +
      (more ? '<div class="cs-note">' +
        '<p><b>보유기간</b> — 이용하는 동안, 또는 삭제를 요청할 때까지</p>' +
        '<p><b>파기</b> — 마지막으로 쓴 뒤 180일이 지나면 지워져요. [설정]에서 언제든 내려받거나 지울 수 있어요.</p>' +
        '<p><b>저장 위치</b> — 클라우드(Supabase) 대한민국 서울 서버 · 알림을 켜면 알림 문구만 브라우저 회사 서버(국외)를 거쳐요</p>' +
        '<p><b>동의한 사람 기록</b> — 누가 동의했는지(본인 / 대신) 함께 남겨요</p>' +
        '<p>안심핑은 복약·일정 <b>기록 도구</b>이며, 진단·처방을 대신하지 않아요.</p>' +
        '<a class="cs-link" href="' + PRIVACY_URL + '" target="_blank" rel="noopener">개인정보 처리방침 · 이용약관 자세히 보기 →</a>' +
      '</div>' : '') +
      (App.consentFrom === 'view' ? '<button class="btn-ghost cs-back" data-a="cs-cancel">돌아가기</button>' : '') +
    '</div>';
  }

  /* v7.0 어르신 본인 — 큰 글씨 한 문장. [혼자 볼래요]는 간단 버전: 기록은 그대로 보이고, 가족에게 '다시 여쭤봐 주세요'만 알립니다 */
  var SR_CS_TEXT = '내 약 기록을 가족과 함께 봐도 될까요? 가족과 요양보호사가 약 드신 시간, 혈압, 혈당을 봐요. 언제든 그만 보게 할 수 있어요.';
  function srConsentSay(force) {
    try {
      if (!window.speechSynthesis) { toast('이 폰은 읽어 주기를 지원하지 않아요'); return; }
      if (!force && !ttsOn()) return;
      var u = new SpeechSynthesisUtterance(SR_CS_TEXT + (App.srcsMore
        ? ' 왜 보나요? 약을 드셨는지 가족과 요양보호사가 함께 확인하려고요. 무엇을 보나요? 성함, 약 드신 시간, 약 사진, 혈압, 혈당이에요. 언제까지요? 쓰는 동안이에요. 마지막으로 쓴 뒤 180일이 지나면 지워져요. 싫다고 하셔도 괜찮아요. 가족에게 다시 여쭤봐 달라고 알려 드려요.'
        : ''));
      u.lang = 'ko-KR'; u.rate = 0.9; u.pitch = 1;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } catch (e) {}
  }
  function renderSeniorConsent(st) {
    var more = !!App.srcsMore;
    return '<div class="senior srcs" role="main">' +
      '<div class="srcs-card">' +
        '<div class="srcs-hero" aria-hidden="true">👨‍👩‍👧</div>' +
        '<h1 class="srcs-q">내 약 기록을<br>가족과 함께<br>봐도 될까요?</h1>' +
        '<p class="srcs-sub">가족과 요양보호사가 약 드신 시간·혈압·혈당을 봐요. 언제든 그만 보게 할 수 있어요.</p>' +
        '<button type="button" class="btn-primary srcs-yes" data-a="srcs-yes">네, 함께 봐도 돼요</button>' +
        '<button type="button" class="btn-ghost srcs-no" data-a="srcs-no">혼자 볼래요</button>' +
        '<button type="button" class="srcs-more" data-a="srcs-more" aria-expanded="' + (more ? 'true' : 'false') + '">자세히 듣기 ' + (more ? '▴' : '▾') + '</button>' +
        (more ? '<dl class="srcs-tbl">' +
          '<dt>왜</dt><dd>약을 드셨는지 가족과 요양보호사가 함께 확인하려고요</dd>' +
          '<dt>무엇</dt><dd>성함, 약 드신 시간, 약 사진, 혈압·혈당</dd>' +
          '<dt>언제까지</dt><dd>쓰는 동안. 마지막으로 쓴 뒤 180일이 지나면 지워져요</dd>' +
          '<dt>싫다고 하면</dt><dd>괜찮아요. 가족에게 "다시 여쭤봐 달라"고 알려 드려요</dd>' +
        '</dl>' +
        '<button type="button" class="btn-ghost srcs-say" data-a="srcs-say">🔊 소리로 듣기</button>' : '') +
      '</div></div>';
  }

  /* v7.0 요양보호사 — 첫 체크 때 아래에서 올라오는 동의 시트 (누르려던 칸은 동의 후 이어서 체크) */
  function renderCgConsentSheet() {
    var a = !!App.consentChk.a, b = !!App.consentChk.b;
    var more = !!App.csMore;
    return '<div class="cgcs-bg" role="dialog" aria-modal="true" aria-labelledby="cgcsT"><div class="cgcs">' +
      '<h2 id="cgcsT">' + (App.csPending ? '체크하기 전에 한 번만 확인해 주세요' : '체크하면 이렇게 기록돼요') + '</h2>' +
      '<label class="cs-chk' + (a ? ' on' : '') + '"><input type="checkbox" id="cgA"' + (a ? ' checked' : '') + '>' +
        '<span><b>(필수)</b> 어르신의 복약 기록·혈압·혈당을 가족과 함께 보고 기록하는 것에 동의해요. 저는 어르신이나 가족에게 이 앱을 쓴다고 알린 요양보호사예요.</span></label>' +
      '<label class="cs-chk' + (b ? ' on' : '') + '"><input type="checkbox" id="cgB"' + (b ? ' checked' : '') + '>' +
        '<span><b>(필수)</b> 기록이 클라우드(대한민국 서울 서버)에 저장되고, 알림을 켜면 알림 문구만 브라우저 회사 서버(국외)를 거치는 것에 동의해요.</span></label>' +
      '<div class="cgcs-b">' +
        '<button type="button" class="btn-primary" data-a="cgcs-ok"' + (a && b ? '' : ' disabled') + '>' + (App.csPending ? '동의하고 체크' : '동의해요') + '</button>' +
        '<button type="button" class="btn-ghost" data-a="cs-more" aria-expanded="' + (more ? 'true' : 'false') + '">자세히</button>' +
      '</div>' +
      (more ? '<div class="cs-note"><p>보유기간: 이용하는 동안 · 마지막으로 쓴 뒤 180일이 지나면 지워져요.</p><p>누가 동의했는지(요양보호사 본인) 함께 남겨요.</p>' +
        '<a class="cs-link" href="' + PRIVACY_URL + '" target="_blank" rel="noopener">개인정보 처리방침 자세히 보기 →</a></div>' : '') +
      '<button type="button" class="cgcs-x" data-a="cgcs-cancel">' + (App.csPending ? '나중에' : '닫기') + '</button>' +
    '</div></div>';
  }

  /* v6.3 거절 사유를 쉬운 말로 */
  function failReason(code) {
    var c = String(code || '');
    if (c === 'viewreadonly') return '보기 전용 열쇠';
    if (c === '42501') return '링크 권한 만료';
    if (c === '54000') return '방 한도 가득';
    if (c === '22023') return '저장 형식';
    if (c === 'maint') return '서버 점검';
    return '서버 거절';
  }

  function render() {
    var st = derive(Array.from(Sync.ops.values()));
    App.st = st;
    /* v4.9 큰 글씨 모드 — 이 기기에서 켜면 화면 전체가 커지고 버튼·약포지 번호가 잘리지 않게 조정합니다.
       v5.9 2단계(크게·아주 크게) + 다크 모드 */
    try {
      /* v6.5 '아주 크게'는 '크게' 규칙 위에 더 키우는 단계 — 두 클래스를 함께 붙여 복약 칸이 작아지지 않게 */
      document.body.classList.toggle('bigtext', bigLevel() >= 1);
      document.body.classList.toggle('bigtext2', bigLevel() === 2);
      document.body.classList.toggle('dark', darkOn());
      var tcm = document.querySelector('meta[name="theme-color"]');
      if (tcm) tcm.setAttribute('content', darkOn() ? '#0B1220' : '#047857');
    } catch (e) {}
    /* v5.9 처음 여는 동안 빈 화면 대신 뼈대 화면 (서버 확인 전이고 기록이 아직 없을 때만) */
    if (App.room && !Sync.settled && !Sync.ops.size && !App.inviteBlocked) {
      $('#app').innerHTML = renderSkeleton();
      updateSyncChip();
      return;
    }
    if (!App.room) {
      $('#app').innerHTML = App.consentOpen ? renderConsent()
        : (App.phDone ? renderPharmacyDone() : (App.pharm ? renderPharmacy() : renderLanding() + a2hsBar()));
      updateSyncChip();
      return;
    }
    /* v4.7 — 링크 확인(토큰 게이트)을 동의 화면보다 먼저 합니다.
       만료된 링크·없는 방 링크로 들어온 사람에게 동의 체크 2개를 먼저 시키지 않습니다.
       확인 중(wait)일 때만 동의를 먼저 보여 주고, 확인이 끝나면 안내로 바뀝니다. */
    var gate = tokenGate(st);
    var needConsent = App.consentOpen || (Sync.room !== DEMO_ROOM && !consentOk(Sync.room));
    if (gate) {
      if (needConsent && App.gateKind === 'wait') {
        $('#app').innerHTML = renderConsent();
        updateSyncChip();
        return;
      }
      $('#app').innerHTML = gate;
      updateSyncChip();
      return;
    }
    /* v7.0 동의는 사람에 따라 — 보기 전용은 아래 띠(화면을 막지 않음), 요양보호사는 첫 체크 때 시트,
       어르신 본인은 큰 글씨 한 문장, 방 주인(가족)은 한 장 카드. 법적 항목은 빼지 않고 자리만 바꿉니다. */
    var csRole = roleNow(st);
    if (needConsent && !App.consentOpen && (viewOnly(st) || csRole === 'view' || csRole === 'caregiver')) needConsent = false;
    if (needConsent && !App.consentOpen && csRole === 'senior') {
      $('#app').innerHTML = renderSeniorConsent(st);
      updateSyncChip();
      return;
    }
    /* '혼자 볼래요'를 고른 어르신 — 다음 날 한 번 더 여쭤봅니다(하루 한 번까지) */
    if (!needConsent && csRole === 'senior' && Sync.room !== DEMO_ROOM && lsGet(devKey('srcsno')) && lsGet(devKey('srcsno')) !== dayKey()) {
      $('#app').innerHTML = renderSeniorConsent(st);
      updateSyncChip();
      return;
    }
    if (needConsent) {
      $('#app').innerHTML = renderConsent();
      updateSyncChip();
      return;
    }
    /* v4.0 민감정보 동의 — 방에 처음 들어왔을 때 (데모 방은 체험용으로 통과) */
    /* v3.4 방 잠금 — PIN을 풀기 전에는 성함·복약·혈압·사진을 화면에 그리지 않습니다 */
    if (pinNeeded(st)) {
      $('#app').innerHTML = renderLock(st);
      updateSyncChip();
      return;
    }
    /* 이 기기의 마지막 방 기억 — 홈 화면 아이콘·새로고침용 */
    /* v7.1.0 데모 방은 '마지막으로 열었던 방'으로 기억하지 않습니다 — 체험만 해 본 사람의 첫 화면이
       "마지막으로 열었던 방 열기 · 김순자"로 바뀌어 진짜 방이 있는 것처럼 보이던 것을 막습니다. */
    if (Sync.room !== DEMO_ROOM) saveLastRoom(Sync.room, App.famPreview || App.k || storedToken());   /* v6.5 자녀 4-5 미리 보기 중엔 가족 열쇠를 기억 */
    /* v7.0.2 확인된 역할을 기억 — 나중에 링크가 끊기면 '보기 링크가 끊겼어요'처럼 맞는 안내를 띄웁니다 */
    if (!App.famPreview) noteLinkRole(viewOnly(st) ? 'view' : roleNow(st));
    cgFirstSnack(st);
    /* v5.5 브라우저 탭·최근 앱 목록에서 어느 방·어느 화면인지 바로 알 수 있게 */
    try {
      var roleTxt = App.mode === 'senior' ? '어르신 화면' : App.mode === 'view' ? '보기 전용 화면' : App.mode === 'family' ? '자녀 화면' : '요양보호사 화면';
      document.title = whoOf(st) + ' · ' + roleTxt + ' — 안심핑';
    } catch (e) {}
    if (!App._tracked) {
      App._tracked = true;
      track(Sync.room === DEMO_ROOM ? 'demo_open' : 'open_' + roleNow(st), true);
    }
    var active = document.activeElement;
    var keep = active && active.id ? { id: active.id, val: active.value, pos: active.selectionStart } : null;
    $('#app').innerHTML = App.mode === 'senior' ? renderSenior(st)
      : ((App.mode === 'family' || App.mode === 'view') ? renderFamily(st) : renderCaregiver(st)) + a2hsBar();
    /* v6.5 자녀 5-4 켜고 끄는 스위치는 '스위치'로 읽히게 — 이름은 고정("아침 복약"), 상태는 aria-checked */
    try {
      Array.prototype.forEach.call(document.querySelectorAll('#app button.switch[aria-pressed]'), function (b) {
        b.setAttribute('role', 'switch');
        b.setAttribute('aria-checked', b.getAttribute('aria-pressed'));
        b.removeAttribute('aria-pressed');
        var al = b.getAttribute('aria-label');
        if (al) b.setAttribute('aria-label', al.replace(/\s*(끄기|켜기)$/, ''));
      });
    } catch (eSw) {}
    /* v6.5 자녀 4-5 가족 폰에서 다른 역할 화면을 미리 보는 중이면 맨 위에 돌아가기 띠 */
    if (App.famPreview && App.mode !== 'family') {
      try {
        $('#app').insertAdjacentHTML('afterbegin', '<div class="fam-preview" role="status"><span>👀 ' + (App.mode === 'senior' ? '어르신' : '요양보호사') +
          ' 화면을 미리 보는 중이에요. 이 폰의 가족 링크는 그대로예요.</span><button type="button" data-a="mode" data-v="family">가족 화면으로 돌아가기</button></div>');
      } catch (eFp) {}
    }
    /* v7.0 보기 전용 — 확인 전엔 아래 띠 하나만 (읽기는 막지 않음) */
    if (Sync.room !== DEMO_ROOM && !consentOk(Sync.room) && (viewOnly(st) || App.mode === 'view')) {
      try {
        $('#app').insertAdjacentHTML('beforeend', '<div class="vbar" role="region" aria-label="보기 전용 안내"><span><b>👀 보기 전용 링크예요.</b> 어르신의 건강 정보는 가족끼리만 보고, 밖으로 보내지 않기로 해요.</span>' +
          '<div class="vbar-b"><button type="button" class="btn-primary" data-a="vbar-ok">확인했어요</button><button type="button" class="btn-ghost" data-a="consent-view">자세히</button></div></div>');
      } catch (eVb) {}
    }
    /* v7.0 요양보호사 — 첫 체크 때 동의 시트 */
    if (App.csSheet && roleNow(st) === 'caregiver') {
      try { $('#app').insertAdjacentHTML('beforeend', renderCgConsentSheet()); } catch (eCs) {}
    }
    /* v7.0.6 첫 복약 기록 직후 한 번만 — 한 줄 후기 부탁 (닫으면 다시 안 물음) */
    try { rvAskPaint(); } catch (eRv) {}
    updateSyncChip();
    if (App.mode === 'senior') { try { srAfterRender(active); } catch (eSr) {} }   /* v6.5 어르신 5-01·5-02 포커스 */
    if (keep) {
      var el = document.getElementById(keep.id);
      if (el) {
        try {
          el.value = keep.val;
          if (keep.pos != null) el.setSelectionRange(keep.pos, keep.pos);
        } catch (e) {}
      }
    }
    restoreSettingsInputs();
    /* v7.0.5 새 방 간편 설정 마법사 한 번 · 열린 알림 시트의 상태 갱신 */
    try { maybeWizard(); } catch (eWz) {}
    try {
      if (App.pushSheet && !document.getElementById('sheet').hidden && pushSheetSig() !== App.pushSheetSig) renderPushSheet();
    } catch (ePs) {}
  }

  function topbar(modeLabel) {
    return netBanner() + clockBanner() + staleBanner() + swBanner() + inAppBanner() +
      '<div class="topbar">' +
        '<div class="brand">안심핑</div>' +
        '<div class="topbar-actions">' +
          roomSwitchBtn() +
          pushFailChip() +
          '<button type="button" class="chip" id="syncChip" data-a="sync-help" aria-label="저장 상태 설명 보기">● 연결 중</button>' +
          /* v6.5 저장 대기 수는 위 띠와 상태 칩에 이미 있어 ⏳ 칩은 뺐습니다 (360px 가로 넘침 원인) */
          '<button class="icon-btn" data-a="share" aria-label="공유 링크">🔗</button>' +
        '</div>' +
      '</div>';
  }

  /* v4.9 여러 어르신을 돌보는 요양보호사·자녀 — 상단에서 바로 방을 바꿉니다 (이 기기에만 저장) */
  function roomSwitchBtn() {
    var rooms = myRooms();
    if (rooms.length < 2) return '';
    return '<button type="button" class="icon-btn room-sw" data-a="rooms" aria-label="방 바꾸기 — 이 기기에 ' + rooms.length + '개">🔀<i>' + rooms.length + '</i></button>';
  }
  /* v6.3 방을 바꿨다는 사실을 잊지 않게 — 방 이동 중에는 sessionStorage 에만 남깁니다 */
  function switchKey() { return 'ansim:switched:' + Sync.room; }
  function switchInfo() {
    try {
      var raw = sessionStorage.getItem(switchKey());
      if (!raw) return null;
      var v = JSON.parse(raw);
      return (v && Date.now() - (Number(v.at) || 0) < 864e5) ? v : null;
    } catch (e) { return null; }
  }
  function clearSwitchInfo() { try { sessionStorage.removeItem(switchKey()); } catch (e) {} }
  /* v6.3 어르신·요양보호사가 '지금 누구 방인지' 항상 보고 체크하게 */
  function targetBar(st) {
    var sw = switchInfo();
    var multi = myRooms().length >= 2;
    if (!sw && !multi) return '';
    var nm = st.cfg.elder ? String(st.cfg.elder) + ' 어르신' : '이름 없는 방';
    if (sw) {
      return '<div class="target-bar just"><span class="tb-i" aria-hidden="true">🔀</span><span class="tb-t"><b>' + esc(nm) + ' 방으로 바뀌었어요</b>' +
        '<small>지금 이 화면의 체크는 ' + esc(nm) + ' 방에만 저장돼요</small></span>' +
        '<button type="button" class="tb-x" data-a="target-ok">확인</button></div>';
    }
    return '<div class="target-bar"><span class="tb-i" aria-hidden="true">👤</span><span class="tb-t"><b>' + esc(nm) + '</b>' +
      '<small>이 화면의 기록은 이 방에만 저장돼요</small></span>' +
      '<button type="button" class="tb-b" data-a="rooms">방 바꾸기</button></div>';
  }
  /* v5.9 여러 어르신을 않는 요양보호사 — 탭 바로 위에서 다른 방으로 한 번에 */
  function roomQuickBar(st) {
    if (App.mode === 'senior') return '';
    var rooms = myRooms();
    if (rooms.length < 2) return '';
    var others = rooms.filter(function (r) { return r.id !== Sync.room; }).slice(0, 3);
    if (!others.length) return '';
    return '<div class="rq-bar"><span class="rq-lab">다른 방</span>' +
      others.map(function (r) {
        return '<button type="button" class="rq-b" data-a="open-room" data-v="' + esc(r.id) + '">' + esc(r.elder ? r.elder + ' 어르신' : '이름 없는 방 · ' + String(r.id).slice(-4)) + '</button>';
      }).join('') +
      '<button type="button" class="rq-b more" data-a="rooms">전체</button></div>';
  }
  function renderRoomsSheet() {
    var rooms = myRooms();
    var sheet = document.getElementById('sheet');
    if (!sheet) return;
    /* v6.3 방을 바꾸기 전에 '누구 방인지' 한 번 확인 — 다른 어르신 방에 잘못 기록하는 일을 막습니다 */
    if (App.roomAsk) {
      var cur = rooms.filter(function (r) { return r.id === Sync.room; })[0];
      var to = rooms.filter(function (r) { return r.id === App.roomAsk.id; })[0] || {};
      var toNm = (to.elder || App.roomAsk.elder || '') ? (to.elder || App.roomAsk.elder) + ' 어르신' : '이름 없는 방';
      var curNm = (cur && cur.elder) ? cur.elder + ' 어르신' : '지금 방';
      sheet.innerHTML = '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
        '<div class="sheet-inner rooms-sheet"><div class="sheet-head"><h2>🔀 방을 바꿀까요?</h2>' +
        '<button class="icon-btn" data-a="switch-cancel" aria-label="취소">✕</button></div>' +
        '<div class="rq-confirm"><div class="rq-q">' + esc(toNm) + ' 맞나요?</div>' +
        '<div class="rq-a">지금은 <b>' + esc(curNm) + (cur && cur.elder ? ' 방' : '') + '</b>을 보고 있어요. 바꾸면 체크한 기록은 <b>' + esc(toNm) + (toNm === '이름 없는 방' ? '' : ' 방') + '</b>에 저장돼요.</div>' +
        '<button type="button" class="btn-primary" style="width:100%;min-height:54px" data-a="switch-go" data-v="' + esc(App.roomAsk.id) + '">네, ' + esc(toNm) + (toNm === '이름 없는 방' ? '으로' : ' 방으로') + '</button>' +
        '<button type="button" class="btn-ghost" style="width:100%;min-height:50px;margin-top:8px" data-a="switch-cancel">아니요, 그대로 둘게요</button></div></div>';
      sheet.hidden = false;
      return;
    }
    var html = '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner rooms-sheet">' +
        '<div class="sheet-head"><h2>🔀 방 바꾸기</h2>' +
          '<button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">이 기기에 저장된 방 <b>' + rooms.length + '개</b>예요. 목록은 <b>이 기기에만</b> 저장되고 서버로 보내지 않아요.</div>';
    if (!rooms.length) {
      html += '<div class="empty">저장된 방이 없어요. 받으신 링크를 열면 여기에 쌓입니다.</div>';
    } else {
      html += '<div class="myrooms">';
      rooms.forEach(function (r) {
        html += '<div class="mr-row">' +
          '<button type="button" class="mr-open' + (r.id === Sync.room ? ' cur' : '') + '" data-a="open-room" data-v="' + esc(r.id) + '">' +
            '<b>' + esc(r.elder ? r.elder + ' 어르신' : '이름 없는 방') + (r.id === Sync.room ? ' · 지금' : '') + '</b>' +
            '<span>방 ' + esc(r.id) + (r.last ? ' · ' + fmtShort(dayKey(kd(r.last))) + ' 사용' : '') + '</span>' +
          '</button>' +
          '<button type="button" class="mr-x" data-a="room-forget" data-v="' + esc(r.id) + '" aria-label="' + esc((r.elder ? r.elder + ' 어르신 방' : '이름 없는 방 ' + String(r.id).slice(-4)) + ' 목록에서 지우기') + '">✕</button>' +
        '</div>';
      });
      html += '</div>';
    }
    html += '<button type="button" class="btn-ghost" style="width:100%;margin-top:12px;min-height:50px" data-a="newroom">➕ 새 방 만들기</button>' +
      '<div class="footnote" style="text-align:left">방마다 열쇠(링크)가 달라서, 이 기기에 한 번씩 열었던 방만 목록에 나옵니다. 다른 폰에서 받은 링크는 그 폰에서 열어 주세요.</div>' +
    '</div>';
    sheet.innerHTML = html;
    sheet.hidden = false;
  }

  function elderHead(st, suffix, day) {
    day = day || dayKey();
    var isToday = day === dayKey();
    var html = '' +
      '<header class="elder-head">' +
        '<h1 class="elder-name">' + (st.cfg.elder ? esc(st.cfg.elder) + ' ' : '') + '<small>어르신</small></h1>' +   /* v6.5 C5-05 · v7.0.2 '김정자 어르신' 띄어쓰기(읽어 주기·복사) */
        '<div class="elder-date">' + (isToday ? (App.mode === 'caregiver' ? suffix : fmtLong(day) + ' · ' + suffix)   /* v7.0.3 요양보호사는 날짜를 바로 아래 '오늘 12/14' 줄에 맡기고 한 줄로(글씨 200%) */ : fmtDay(day) + ' · ' + suffix + ' · 지난 날짜') + '</div>';
    var badges = [];
    /* v5.5 오늘 일정은 시각 순으로, 이미 지난 일정은 흐리게 '지남' 표시 — 누르면 일정 탭으로 */
    var nowHMs = isToday ? nowHM() : '';
    st.sched && schedForDay(st, day)
      .sort(function (a, b) { return String(a.time || '').localeCompare(String(b.time || '')); })
      .forEach(function (s) {
        var past = isToday && s.time && String(s.time) < nowHMs;
        badges.push('<button type="button" class="badge today' + (past ? ' past' : '') + '" data-a="tab" data-v="sched" aria-label="' + esc(s.title) + ' 일정 보기">' +
          schedIco(s.type) + ' ' + (isToday ? '오늘 ' : fmtShort(s.date) + ' ') + esc(s.time || '') + ' ' + esc(s.title) + (schedRepOf(s) !== 'none' ? ' ↻' : '') + (past ? ' · 지남' : '') + '</button>');
      });
    if (isToday) {
      var seenB = {};
      for (var bi = 1; bi <= 14 && Object.keys(seenB).length < 3; bi++) {
        var bk = addDays(day, bi);
        schedForDay(st, bk).sort(function (a, b) { return String(a.time || '99:99').localeCompare(String(b.time || '99:99')); }).forEach(function (s) {
          if (Object.keys(seenB).length >= 3 || seenB[s.id + bk]) return;
          seenB[s.id + bk] = 1;
          badges.push('<button type="button" class="badge soon" data-a="tab" data-v="sched" aria-label="' + esc(s.title) + ' 일정 보기">' + schedIco(s.type) + ' ' + fmtShort(bk) + ' ' + esc(s.time || '') + ' ' + esc(s.title) + (schedRepOf(s) !== 'none' ? ' ↻' : '') + '</button>');
        });
      }
    }
    if (badges.length) html += '<div class="badges">' + badges.join('') + '</div>';
    html += '</header>';
    return html;
  }

  /* ---- 시작 화면 ---- */
  /* v4.7 — 이 기기에 저장된 방 목록 (요양보호사가 여러 어르신을 돌볼 때) */
  function myRooms() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf('ansimping:') !== 0) continue;
        var id = k.slice('ansimping:'.length);
        if (!id || id === DEMO_ROOM) continue;
        var arr = [];
        try { arr = JSON.parse(localStorage.getItem(k) || '[]') || []; } catch (e) { arr = []; }
        if (!arr.length) continue;
        var elder = '', last = 0;
        arr.forEach(function (o) {
          if (!o) return;
          if (o.k === 'config' && o.v && o.v.elder) elder = String(o.v.elder);
          if (o.t && o.t > last && o.t <= Date.now() + 864e5) last = o.t;
        });
        out.push({ id: id, elder: elder, last: last, k: lsGet('ansim:ktoken:' + id) || '' });
      }
    } catch (e) {}
    out.sort(function (a, b) { return (b.last || 0) - (a.last || 0); });
    return out;
  }
  function landingRooms() {
    var rooms = myRooms();
    if (!rooms.length) return '';
    var html = '<div class="myrooms"><div class="mr-h">이 기기에 저장된 방 ' + rooms.length + '개</div>';
    rooms.slice(0, 4).forEach(function (r) {
      html += '<div class="mr-row">' +
        '<button type="button" class="mr-open" data-a="open-room" data-v="' + esc(r.id) + '">' +
          '<b>' + esc(r.elder ? r.elder + ' 어르신' : '이름 없는 방') + '</b>' +
          '<span>방 ' + esc(r.id) + (r.last ? ' · ' + fmtShort(dayKey(kd(r.last))) + ' 사용' : '') + '</span>' +
        '</button>' +
        '<button type="button" class="mr-x" data-a="room-forget" data-v="' + esc(r.id) + '" aria-label="' + esc((r.elder ? r.elder + ' 어르신 방' : '이름 없는 방 ' + String(r.id).slice(-4)) + ' 목록에서 지우기') + '">✕</button>' +
      '</div>';
    });
    return html + '<div class="mr-tip">요양보호사가 여러 어르신을 돌본다면 방마다 한 번씩 열어 두세요.</div></div>';
  }
  /* v6.5 요양보호사·어르신 주소(?mode=)로 연 첫 화면에서 체험을 누르면 그 화면부터 (기본은 자녀) */
  function landingDemoMode() {
    var m = '';
    try { m = new URLSearchParams(location.search).get('mode') || ''; } catch (e) {}
    return (m === 'caregiver' || m === 'senior') ? m : 'family';
  }
  /* v7.1.3 첫 화면 접기 — 설정 탭 set-fold 와 같은 방식(펼친 상태는 다시 그려도 유지).
     내 후기(이 기기 미리보기)가 있으면 후기 접기는 펼쳐 둡니다 — 남긴 직후 '확인 중' 카드가 숨지 않게 */
  function landFold(id, title, sub) {
    var o = App.landOpen || {};
    var open = (id in o) ? !!o[id] : (id === 'rv' && !!rvMineGet());
    return '<details class="land-fold" id="lf-' + id + '" data-lfold="' + id + '"' + (open ? ' open' : '') + '>' +
      '<summary><span class="lf-t"><b>' + title + '</b><small>' + sub + '</small></span></summary>';
  }
  document.addEventListener('toggle', function (e) {
    var d = e.target;
    if (d && d.classList && d.classList.contains('land-fold')) { App.landOpen = App.landOpen || {}; App.landOpen[d.getAttribute('data-lfold')] = d.open; }
  }, true);
  function renderLanding() {
    var last = lastRoomUrl();
    var lastId = roomOfUrl(last);
    /* v7.1.0 체험(데모) 방은 '마지막 방'으로 열지 않습니다 — 예전에 데모를 열어 두었던 기기에는
       ?room=pouchdemo77 이 남아 있어, 첫 화면이 "마지막으로 열었던 방 열기 · 김순자"로 바뀝니다.
       지우고 새로 온 사람처럼 체험 버튼을 보여 줍니다. */
    if (last && lastId === DEMO_ROOM) { lsDel(LAST_ROOM); last = ''; lastId = ''; }
    /* v7.0.8 사라졌거나 이 기기에 없는 방 주소가 남아 메인 버튼이 오류 방으로 가던 것 — 지우고 새 방문처럼 */
    if (last && !roomOpenable(lastId)) { lsDel(LAST_ROOM); last = ''; lastId = ''; }
    var lastNm = last ? lastRoomName(lastId) : '';
    var demoHref = '?room=' + DEMO_ROOM + '&mode=' + landingDemoMode() + '&src=landing';
    rvEnsureLoad();   /* v7.0.6 첫 화면 후기 벽 — 처음 한 번만 서버에 물어봄 */
    return netBanner() + inAppBanner() +
      '<div class="landing">' +
        '<div class="logo">💊</div>' +
        '<h1>안심핑</h1>' +
        '<p class="sub">오늘 부모님 약, 드셨는지<br><b>멀리서도 한눈에</b> 확인하세요.<br><small class="land-sub2">남은 약이 7일분이면 화면에 표시 · 밤 10시~아침 7시 가족 폰은 조용히</small></p>' +
        (last ? '<button class="btn-primary land-main" data-a="open-last">마지막으로 열었던 방 열기' + (lastNm ? ' · ' + esc(lastNm) : '') + '</button>' : '') +
        /* v7.0.8 첫 방문 — '가입 없이 체험해 보기'를 맨 앞 큰 버튼으로 (묻혀서 새로 시작하기만 보이던 것)
           v7.2.5 P2 — 시작 버튼은 '보호자용'임을 라벨로 분명히(체험=누구나, 시작=보호자 로그인 필요) */
        (last
          ? '<button class="btn-ghost land-new" data-a="newroom">보호자로 새 방 시작하기</button>' +
            '<a class="btn-ghost land-demo" href="' + demoHref + '">👀 가입 없이 체험해 보기</a>'
          : '<a class="btn-primary land-main land-demo land-demo-first" href="' + demoHref + '">👀 가입 없이 체험해 보기</a>' +
            '<div class="land-demo-note">예시 화면으로 먼저 둘러보기 · 가입·설치 없이 바로 열려요</div>' +
            '<button class="btn-ghost land-new" data-a="newroom">보호자로 내 부모님 방 시작하기</button>') +
        /* v7.2.3 첫 화면 주요 CTA 아래 — 무료 범위 한 줄. 닷뚜기 재검수 P1: '보호자 로그인은 선택'과 FAQ '새 방은 보호자 로그인 필요'의 모순을 FAQ 기준으로 통일 */
        '<div class="land-free" role="note">부모님 약 기록·가족 공유·진료용 요약서는 <b>무료</b>예요. 가입 없이 체험하거나 기존 초대 링크를 이용할 수 있어요. <span>보호자가 새 방을 만들 때는 로그인이 필요합니다.</span></div>' +
        landingRooms() +
        accountRoomsHtml() +
        /* v7.2.5 P2 — 독거 어르신도 바로 체험(어르신 화면)하거나 시작할 수 있게, 안내와 버튼을 한 상자에 */
        '<div class="land-senior" role="note">' +
          '<div class="ls-txt">👵 <b>어르신이세요?</b> 가족이 보낸 <b>링크를 다시 누르세요.</b> 혼자여도 체험·시작할 수 있어요.</div>' +
          '<a class="btn-ghost ls-go" href="?room=' + DEMO_ROOM + '&mode=senior&src=landing">👵 어르신 화면 먼저 체험해 보기 ›</a>' +
        '</div>' +
        '<p class="hint">어르신·요양보호사는 <b>가입 없이 카톡 링크</b>로 열려요.</p>' +
        /* v7.1.4 면책 안내를 접기 아래(작은 회색)에서 큰 버튼·어르신 안내 바로 아래로 — 잘 보이게 */
        '<div class="land-note" role="note">ⓘ 복약·일정 <b>기록 도구</b>이며, <b>진단·처방을 대신하지 않습니다.</b></div>' +
        /* v7.2.5 P2 — 보호자 로그인은 체험·시작 버튼과 섞지 않고 '이미 방을 만든 보호자' 칸으로 분리 */
        (Auth.isLoggedIn() ? '' : '<div class="land-guard"><span>이미 방을 만든 보호자이신가요?</span><button type="button" class="btn-ghost land-login" data-a="auth-open">🔐 보호자 로그인</button></div>') +
        /* v7.2.2 알림 기대관리 — 알림은 각 기기 권한·iPhone 홈 화면 추가·통신 상태에 따라 달라질 수 있음 */
        '<div class="land-noti" role="note"><b>🔔 약 시간·놓친 약 알림</b> 알림을 받으려면 각 기기에서 권한을 켜 주세요. iPhone은 홈 화면에 추가해야 할 수 있어요. 기기·통신 상태에 따라 알림이 늦거나 오지 않을 수 있습니다.</div>' +
        /* v7.1.3 첫 화면 스크롤 줄이기 — 보호자 안내 · 복구 코드·약국용 · 한 줄 후기를 접기 3개로 */
        landFold('guide', '👨‍👩‍👧 보호자 안내', '누가 어떻게 쓰나요 · 3단계 사용법') +
        /* v6.5 자녀 1-15·10-7·T21·T73 역할 카드가 눌릴 것처럼 보이던 것 — 실제로 각 역할 체험 화면으로 엽니다 */
        '<div class="land-who">' +
          '<a class="lw" href="?room=' + DEMO_ROOM + '&mode=family&src=landing"><span class="lw-i" aria-hidden="true">👨‍👩‍👧</span><b>자녀</b><span>회사에서도 오늘 복약·리필 시기를 바로 확인</span><em class="lw-go">자녀 화면 체험 ›</em></a>' +
          '<a class="lw" href="?room=' + DEMO_ROOM + '&mode=caregiver&src=landing"><span class="lw-i" aria-hidden="true">🧑‍⚕️</span><b>요양보호사</b><span>큰 버튼 한 번이면 기록 끝</span><em class="lw-go">요양보호사 화면 체험 ›</em></a>' +
          '<a class="lw" href="?room=' + DEMO_ROOM + '&mode=senior&src=landing"><span class="lw-i" aria-hidden="true">👵</span><b>어르신</b><span>오늘 드실 약 하나만 크게 — 헷갈리지 않게</span><em class="lw-go">어르신 화면 체험 ›</em></a>' +
        '</div>' +
        '<div class="demo">' +
          '<b>이렇게 씁니다</b>' +
          '<div style="font-size:16px;line-height:1.6">1. [보호자로 새 방 시작하기]로 방을 만듭니다.<br>2. 요양보호사에게 <b>요양보호사 링크</b>를 카톡으로 보냅니다.<br>3. 약을 드시면 큰 버튼을 한 번 — 자녀 화면에 바로 보입니다.</div>' +
        '</div>' +
        '<div class="land-trust">💊 약포지에 인쇄된 <b>순번(01/60)</b>과 맞춰 확인하도록, <b>현직 약사</b>가 약국 현장에서 만들었습니다.</div>' +
        '</details>' +
        landFold('rc', '🔑 복구 코드 · 🏪 약국용', '링크를 잃었을 때 · 약국에서 방 발급') +
          '<div class="rc-sub">링크를 잃었지만 종이에 적어 둔 <b>가족 복구 코드</b>가 있다면 여기서 열 수 있어요.</div>' +
          '<input id="rcCode" class="rc-inp" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="예: 7K2P-9XM4-Q3HT-···" aria-label="가족 복구 코드">' +
          '<button type="button" class="btn-ghost" style="width:100%;min-height:50px;margin-top:8px" data-a="rc-open" data-inp="rcCode">이 코드로 열기</button>' +
          '<a class="land-pharm" href="?mode=pharmacy">🏪 약국용 — 단골 어르신 방 발급 도우미</a>' +
        '</details>' +
        landFold('rv', '💬 써보신 분 후기', '확인 후 올라온 후기 · 후기 남기기') +
          rvWallHtml() +   /* v7.0.6 써보신 분의 한 줄 (승인된 공개 후기 최대 3장 · 0건이면 정직한 빈 상태) */
        '</details>' +
        '<nav class="land-links" aria-label="안내 링크"><a href="help.html">자주 묻는 질문</a><a href="print-kit.html">약국 인쇄 키트</a><button type="button" class="land-link" data-a="support-open">🛠️ 1:1 오류 문의</button><a href="' + PRIVACY_URL + '">개인정보 처리방침·이용약관</a></nav>' +   /* v6.5 자녀 1-16 모두 같은 탭 */
        '<div class="land-ver">안심핑 ' + BUILD + ' · ' + BUILD_AT + '</div>' +
      '</div>';
  }

  /* ---- v6.3 약국 발급 열쇠 보관 정리 ----
     인쇄물에는 "약국은 열쇠를 보관하지 않아요"라고 적혀 있는데, v6.2까지는 발급한 방 열쇠를
     약국 기기 저장소(ansim:phissued·ansimping)에 그대로 두었습니다.
     이제 열쇠는 이 창(메모리)에만 있고, 기기에는 '열쇠 없는 발급 기록'만 남깁니다. */
  var PH_INDEX = 'ansim:phissued:index';
  function phIndex() {
    try { var a = JSON.parse(lsGet(PH_INDEX) || '[]'); return Array.isArray(a) ? a.filter(function (r) { return r && r.room; }) : []; } catch (e) { return []; }
  }
  function phIndexSave(list) {
    try { lsSet(PH_INDEX, JSON.stringify((list || []).slice(-20))); } catch (e) {}
  }
  function phRemember(rec) {
    if (!rec || !rec.room) return;
    var list = phIndex().filter(function (r) { return r.room !== rec.room; });
    list.push({ room: rec.room, name: rec.name || '', tel: rec.tel || '', elder: rec.elder || '', at: Number(rec.at) || Date.now() });
    phIndexSave(list);
  }
  function phIndexDel(room) { phIndexSave(phIndex().filter(function (r) { return r.room !== room; })); }
  /* 약국 기기 저장소에서 이 방의 열쇠를 지웁니다 (기록·일정은 서버에 그대로) */
  function phEraseKeys(room) {
    if (!room) return;
    ['ansimping:', 'ansim:queue:', 'ansim:failed:', 'ansim:cursor:', 'ansim:ktoken:', 'ansim:phissued:',
      'ansim:consent:room:', 'ansim:viewonly:', 'ansim:bio:', 'ansim:unlocked:'].forEach(function (p) { lsDel(p + room); });
    var lr = lsGet(LAST_ROOM) || '';
    if (lr.indexOf(room) >= 0) lsDel(LAST_ROOM);
    if (App.phDone && App.phDone.room === room) App.phDone.keysErased = true;
  }
  /* v6.3 이 약국 기기에서 발급한 방 목록 — 열쇠 없이 방·성함·날짜만 */
  function phIssuedList() {
    var list = phIndex().slice().reverse().slice(0, 5);
    if (!list.length) return '';
    var html = '<div class="card"><h3>🗂️ 이 기기에서 발급한 방<span class="side">' + phIndex().length + '개</span></h3>' +
      '<div class="footnote" style="text-align:left;margin:0 0 8px">방 열쇠는 보관하지 않아요. 카드를 다시 인쇄하려면 가족에게 링크를 받아 주세요.</div><div class="myrooms">';
    list.forEach(function (r) {
      html += '<div class="mr-row"><button type="button" class="mr-open" data-a="open-room" data-v="' + esc(r.room) + '">' +
        '<b>' + esc(r.elder ? r.elder + ' 어르신' : '이름 없는 방') + '</b>' +
        '<span>방 ' + esc(r.room) + (r.at ? ' · ' + fmtShort(dayKey(kd(r.at))) + ' 발급' : '') + '</span></button></div>';
    });
    return html + '</div></div>';
  }

  /* ---- v4.9 약국 발급 도우미 (C21) — 로그인 없이 카운터에서 방을 만들어 QR 카드를 건넵니다 ---- */
  var PH_PRESETS = ['식후 30분', '아침 공복', '졸음 주의', '자몽주스 피하기', '혈압약 시간 지키기', '물 한 컵과 함께', '속쓰림 있으면 약사에게'];
  function phForm() {
    if (!App.phForm) {
      App.phForm = {
        name: '', tel: '', elder: '', total: '60', memo: '', caution: '',
        slots: { am: true, lunch: true, dinner: true, bed: true },
        times: { am: '08:00', lunch: '12:30', dinner: '19:00', bed: '21:00' }
      };
    }
    return App.phForm;
  }
  function collectPhForm() {
    var f = phForm();
    var g = function (id) { var el = document.getElementById(id); return el ? el.value : null; };
    ['phgName', 'phgTel', 'phgElder', 'phgTotal', 'phgMemo', 'phgCaution'].forEach(function (id) {
      var val = g(id);
      if (val == null) return;
      f[{ phgName: 'name', phgTel: 'tel', phgElder: 'elder', phgTotal: 'total', phgMemo: 'memo', phgCaution: 'caution' }[id]] = val;
    });
    ['am', 'lunch', 'dinner', 'bed'].forEach(function (sid) {
      var tv = g('phgT_' + sid);
      if (tv != null) f.times[sid] = tv;
    });
  }
  function renderPharmacy() {
    var f = phForm();
    var slotRow = function (sid, ico, label) {
      var on = !!f.slots[sid];
      return '<div class="row-line">' +
        '<span class="r-lab">' + ico + ' ' + label + '</span>' +
        '<input class="timeinp" id="phgT_' + sid + '" type="time" value="' + esc(f.times[sid] || '08:00') + '" aria-label="' + label + ' 약 시각">' +
        '<button type="button" class="switch' + (on ? ' on' : '') + '" data-a="ph-slot" data-v="' + sid + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + label + ' 복약 ' + (on ? '끄기' : '켜기') + '"></button>' +
      '</div>';
    };
    var html = '<div class="ph-helper">' +
      '<div class="ph-top"><span class="brand">안심핑</span><a class="ph-home" href="./">처음 화면</a></div>' +
      '<h1 class="ph-h1">단골 어르신 방,<br><b>30초</b> 만에 만들어 드려요</h1>' +
      '<p class="ph-lead">약국 이름·어르신 성함·약 시간만 넣으면 <b>가족 링크와 QR 카드</b>가 바로 나옵니다. 카운터에서 출력해 건네기만 하세요. 앱 설치·회원가입은 없습니다.</p>' +
      '<div class="card"><h3>💊 우리 약국</h3>' +
        '<label class="field"><span class="lab">약국 이름 *</span>' +
          '<input id="phgName" type="text" maxlength="30" placeholder="예: 밍기적약국" value="' + esc(f.name) + '"></label>' +
        '<label class="field" style="margin-bottom:0"><span class="lab">전화번호 (어르신 화면 전화 버튼·인쇄물)</span>' +
          '<input id="phgTel" type="tel" maxlength="20" inputmode="tel" placeholder="예: 032-000-0000" value="' + esc(f.tel) + '"></label>' +
      '</div>' +
      '<div class="card"><h3>👵 어르신</h3>' +
        '<label class="field"><span class="lab">성함 * (어르신 화면에 크게 나옵니다)</span>' +
          '<input id="phgElder" type="text" maxlength="12" placeholder="예: 김순자" value="' + esc(f.elder) + '"></label>' +
        '<div class="ps-step" style="margin-top:4px">' +
          '<button type="button" class="ps-x" data-a="ph-total" data-v="-1" aria-label="10포 줄이기">−</button>' +
          '<div class="ps-mid"><span>약포지 총 포수</span><b id="phgTotalView">' + clampInt(f.total, 1, 999, 60) + '<small> 포</small></b></div>' +
          '<button type="button" class="ps-x" data-a="ph-total" data-v="1" aria-label="10포 늘리기">+</button>' +
        '</div>' +
        '<label class="field" style="margin:10px 0 0"><span class="lab">직접 입력 (약포지에 인쇄된 총 포수)</span>' +
          '<input id="phgTotal" type="number" inputmode="numeric" min="1" max="999" step="1" value="' + clampInt(f.total, 1, 999, 60) + '"></label>' +
      '</div>' +
      '<div class="card"><h3>⏰ 약 드실 시간</h3>' +
        slotRow('am', '🌅', '아침') + slotRow('lunch', '☀️', '점심') + slotRow('dinner', '🌙', '저녁') + slotRow('bed', '🛏️', '취침전') +
        '<div class="footnote" style="text-align:left">나중에 가족이 설정에서 바꿀 수 있어요. 지금은 대략으로 두셔도 됩니다.</div>' +
      '</div>' +
      '<div class="card"><h3>📝 복약 주의사항</h3>' +
        '<div class="chips">' + PH_PRESETS.map(function (p) {
          return '<button type="button" class="chipbtn" data-a="ph-preset" data-v="' + esc(p) + '">+ ' + esc(p) + '</button>';
        }).join('') + '</div>' +
        '<textarea id="phgCaution" class="memo" style="min-height:86px;padding:12px 14px;line-height:1.5" maxlength="160" placeholder="예: 변비약은 물 한 컵 이상과 함께 드세요. 졸음이 올 수 있어요.">' + esc(f.caution) + '</textarea>' +
        '<label class="field" style="margin:10px 0 0"><span class="lab">처방 메모 (선택)</span>' +
          '<input id="phgMemo" type="text" maxlength="40" placeholder="예: 12월 처방 · 60포" value="' + esc(f.memo) + '"></label>' +
      '</div>' +
      '<div class="card ph-note"><h3>ℹ️ 건네기 전에</h3>' +
        '<ul class="ph-list">' +
          '<li>개인정보(민감정보) 동의는 <b>가족이 링크를 처음 열 때</b> 직접 받습니다. 약국은 대신 동의하지 않습니다.</li>' +
          '<li>인쇄한 QR은 <b>가족 링크</b>예요. 가족에게만 건네고, 약국에 보관하지 마세요.</li>' +
          '<li>이 약국 기기에는 <b>방 열쇠를 저장하지 않아요</b>. 인쇄물을 잃어버리면 가족에게 링크를 다시 받아야 합니다.</li>' +
          '<li>요양보호사 링크는 다음 화면에서 따로 복사해 가족에게 전달해 주세요.</li>' +
        '</ul></div>' +
      phIssuedList() +
      '<button type="button" class="btn-primary ph-go" data-a="ph-create">🔗 방 만들고 QR 카드 만들기</button>' +
      '<div class="footnote" style="text-align:left">방은 이 기기에서 만들어 서버에 올립니다. 인터넷이 끊겨 있으면 다음 화면에서 다시 올릴 수 있어요.</div>' +
    '</div>';
    return html;
  }

  /* 약국 방을 서버에 올립니다 — RPC(v4 SQL)가 있으면 그 길로, 없으면 테이블 경로로 */
  async function publishRoom(room, ops, tokens) {
    try {
      var rr = await Sync.callRpc('ansim_create_room', { p_room: room, p_keys: tokens });
      if (rr.ok) {
        var pr = await Sync.callRpc('ansim_push', { p_room: room, p_token: tokens.f, p_ops: ops });
        return { ok: !!pr.ok, via: 'rpc' };
      }
      if (rr.status === 401 || rr.status === 403) return { ok: false, via: 'rpc' };
      /* 이미 방이 있거나 create 가 거절됐어도, 가족 열쇠로 push 가 되면 성공입니다
         (재시도에서 create 중복으로 막혀 영원히 실패하던 길을 막음) */
      if (rr.status !== 404) {
        var pr2 = await Sync.callRpc('ansim_push', { p_room: room, p_token: tokens.f, p_ops: ops });
        if (pr2.ok) return { ok: true, via: 'rpc' };
        if (pr2.status === 401 || pr2.status === 403) return { ok: false, via: 'rpc' };
      }
    } catch (e) {}
    /* v6.3 표에 직접 쓰던 마지막 경로를 없앴습니다 — RPC 가 아니면 보내지 않고 다음에 다시 시도합니다 */
    return { ok: false, via: 'rpc' };
  }

  async function phCreate() {
    collectPhForm();
    var f = phForm();
    var name = String(f.name || '').trim();
    var elder = String(f.elder || '').trim();
    /* v6.6 빈 칸으로 바로 옮겨 주기 (긴 폼에서 어디가 비었는지 찾던 문제) */
    var phFocus = function (id) { try { var el = document.getElementById(id); if (el) { el.scrollIntoView({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' }); el.focus({ preventScroll: true }); } } catch (e) {} };
    if (!name) { toast('약국 이름을 적어 주세요', 2600); phFocus('phgName'); return; }
    if (!elder) { toast('어르신 성함을 적어 주세요', 2600); phFocus('phgElder'); return; }
    if (!(f.slots.am || f.slots.lunch || f.slots.dinner || f.slots.bed)) { toast('약 드실 시간을 하나 이상 켜 주세요', 2600); return; }
    var room = randToken(8);
    var tk = { s: randToken(10), c: randToken(10), f: randToken(10), v: randToken(10) };
    var cfg = clone(DEFAULT_CONFIG);
    cfg.elder = elder;
    cfg.tokens = tk;
    cfg.tokenOnly = true;
    cfg.pharmacy = { name: name, phone: String(f.tel || '').trim(), addr: '', from: 'pharmacy' };
    cfg.caution = String(f.caution || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    cfg.push = { on: false, topic: '', noname: false };
    ['am', 'lunch', 'dinner', 'bed'].forEach(function (sid) {
      cfg.slots[sid] = { on: !!f.slots[sid], meal: '식후', cycle: 'daily', dow: [1] };
      var tv = /^\d{2}:\d{2}$/.test(String(f.times[sid] || '')) ? f.times[sid] : DEFAULT_CONFIG.alarm[sid].time;
      cfg.alarm[sid] = { on: !!f.slots[sid], time: tv };
    });
    var total = clampInt(f.total, 1, 999, 60);
    cfg.pouch = { on: true, total: total, start: 1, at: 0, pack: 'mixed', memo: String(f.memo || '').replace(/\s+/g, ' ').trim().slice(0, 40) };
    var op = { id: 'seed-config', t: Date.now(), k: 'config', v: cfg };
    App.phDone = { room: room, f: tk.f, c: tk.c, s: tk.s, v: tk.v, name: name, tel: cfg.pharmacy.phone, elder: elder, ops: [op], tokens: tk, ok: null, busy: true };
    /* v6.3 열쇠는 이 창에만 — 약국 기기 저장소에는 '열쇠 없는 발급 기록'만 남깁니다 */
    phEraseKeys(room);
    phRemember(App.phDone);
    render();
    var res = await publishRoom(room, [op], tk);
    if (App.phDone && App.phDone.room === room) {
      App.phDone.ok = res.ok; App.phDone.via = res.via; App.phDone.busy = false;
      phEraseKeys(room);   /* 올린 뒤에도 기기에 열쇠가 남지 않게 한 번 더 */
      render();
    }
    if (!res.ok) toast('인터넷 연결을 확인해 주세요 — 다음 화면에서 [다시 올리기]를 누를 수 있어요', 4000);
  }

  function phLinks() {
    var d = App.phDone;
    if (!d) return { fam: '', care: '', print: '' };
    var fam = appLink(d.room, '#k=' + encodeURIComponent(d.f));
    var care = appLink(d.room, '#k=' + encodeURIComponent(d.c));
    var print = 'print-kit.html?room=' + encodeURIComponent(d.room) + '&role=family' +
      '&name=' + encodeURIComponent(d.name || '') + '&tel=' + encodeURIComponent(d.tel || '') +
      '#k=' + encodeURIComponent(d.f);
    return { fam: fam, care: care, print: print };
  }
  function renderPharmacyDone() {
    var d = App.phDone || {};
    if (!d.f || d.keysGone) return renderPharmacyIssued(d);
    var L = phLinks();
    var status = d.ok === null || d.busy
      ? '<div class="ph-status wait">서버에 올리는 중…</div>'
      : d.ok ? '<div class="ph-status ok">✓ 서버에 올렸어요 — 가족 링크가 바로 열립니다</div>'
      : '<div class="ph-status bad">⚠️ 서버에 아직 올리지 못했어요. 인터넷을 확인하고 아래 [다시 올리기]를 눌러 주세요.<button type="button" class="nb-b" data-a="ph-retry">다시 올리기</button></div>';
    return '<div class="ph-helper">' +
      '<div class="ph-top"><span class="brand">안심핑</span><a class="ph-home" href="./">처음 화면</a></div>' +
      '<h1 class="ph-h1">✅ 방을 만들었어요<br><small>' + esc(d.elder || '어르신') + ' 어르신 · ' + esc(d.name || '') + '</small></h1>' +
      status +
      '<div class="card ph-card-print">' +
        '<h3>🔗 가족 링크</h3>' +
        '<div class="sh-qr">' + qrSvg(L.fam, 188) + '</div>' +
        '<div class="sh-qr-cap">가족이 휴대폰 카메라로 찍거나, 아래 링크를 카톡으로 보내면 됩니다</div>' +
        '<div class="link-row"><input id="phFamLink" readonly value="' + esc(L.fam) + '"><button type="button" data-a="ph-copy" data-v="family">복사</button></div>' +
        '<div class="btn-row"><button type="button" class="btn-primary" data-a="ph-share" data-v="family">💬 카톡·문자로 보내기</button>' +
        '<button type="button" class="btn-ghost" data-a="ph-print">🖨 QR 카드 인쇄</button></div>' +
        '<div class="ph-warn">이 QR은 <b>가족 링크</b>예요. 가족에게만 건네고 약국에 보관하지 마세요. 가족이 처음 열면 <b>동의 화면</b>이 나옵니다.</div>' +
      '</div>' +
      '<div class="card">' +
        '<h3>👩‍⚕️ 요양보호사 링크</h3>' +
        '<div class="ph-sub2">가족에게 함께 전달하거나, 가족이 직접 보낼 수 있어요.</div>' +
        '<div class="link-row"><input id="phCareLink" readonly value="' + esc(L.care) + '"><button type="button" data-a="ph-copy" data-v="care">복사</button></div>' +
        '<div class="btn-row"><button type="button" class="btn-ghost" data-a="ph-share" data-v="care">💬 보내기</button>' +
        '<button type="button" class="btn-ghost" data-a="ph-print-care">🖨 요양보호사용 QR 인쇄</button></div>' +
      '</div>' +
      '<div class="card ph-note"><h3>📋 다음 단계</h3><ol class="ph-steps">' +
        '<li>가족에게 <b>가족 링크(QR 카드)</b>를 건넵니다.</li>' +
        '<li>가족이 링크를 열고 <b>동의</b>한 뒤 성함·약 시간을 확인합니다.</li>' +
        '<li>요양보호사 링크를 요양보호사에게 보내면 끝입니다.</li>' +
      '</ol><div class="footnote" style="text-align:left">' +
      '<b>이 창을 닫으면 이 약국 기기에서 열쇠가 지워져요.</b> 열쇠는 인쇄물과 가족 폰에만 남습니다. 지금 인쇄하거나 보내 두세요. (가족은 나중에 [설정 → 가족 링크 백업]에서 다시 볼 수 있어요)' +
      (d.keysErased ? '<br><b>✓ 이 기기 저장소의 열쇠는 이미 지웠어요.</b>' : '') +
      '</div></div>' +
      '<button type="button" class="btn-ghost" style="width:100%;min-height:52px" data-a="ph-new">➕ 다음 어르신 방 만들기</button>' +
    '</div>';
  }
  /* v6.3 열쇠가 지워진 발급 기록 — 다시 열면 열쇠 없이 이 안내만 보입니다 */
  function renderPharmacyIssued(d) {
    var when = d.at ? fmtShort(dayKey(kd(d.at))) + ' ' + fmtHM(d.at) : '';
    return '<div class="ph-helper">' +
      '<div class="ph-top"><span class="brand">안심핑</span><a class="ph-home" href="./">처음 화면</a></div>' +
      '<h1 class="ph-h1">🗂️ 발급 기록<br><small>' + esc(d.elder || '어르신') + (d.name ? ' · ' + esc(d.name) : '') + '</small></h1>' +
      '<div class="card"><h3>방 ' + esc(d.room || '') + '<span class="side">' + (when || '발급함') + '</span></h3>' +
        '<div class="ph-status ok">✓ 발급한 방이에요</div>' +
        '<div class="footnote" style="text-align:left">' +
          '인쇄물 안내문대로 <b>이 약국 기기에는 방 열쇠를 보관하지 않아요</b>. 열쇠(가족 링크)는 인쇄해서 건넨 종이와 가족 폰에만 있습니다.' +
        '</div>' +
        '<div class="ph-sub2" style="margin-top:10px"><b>카드를 다시 인쇄해야 하나요?</b><br>' +
          '가족에게 [설정 → 🔗 공유·QR]에서 <b>가족 링크</b>를 받아 그 링크로 인쇄해 주세요. 약국에서 새 열쇠를 만들면 기존 가족 링크가 끊깁니다.' +
        '</div>' +
        '<div class="btn-row" style="margin-top:10px"><button type="button" class="btn-ghost" data-a="ph-issued-del" data-v="' + esc(d.room || '') + '">이 기록 지우기</button>' +
        '<button type="button" class="btn-primary" data-a="ph-new">➕ 새 방 만들기</button></div>' +
      '</div>' +
    '</div>';
  }
  /* ---- 요양보호사 화면 ---- */
  function pouchHero(st) {
    var tr = pouchTrack(st);
    var p = tr.cfg;
    if (tr.empty) {
      return '<div class="pouch-hero empty">' +
        '<div class="ph-lab">약포지</div>' +
        '<div class="ph-done">남은 약포지가 없어요</div>' +
        '<div class="ph-sub">새 처방을 받으시면 약국에 문의해 주세요</div>' +
      '</div>';
    }
    /* v7.0.8 오늘 약을 다 기록했으면 '지금 드실' 대신 '내일 첫 약포지' — 오늘 남은 포까지 세어 안내 */
    var todayDone = pouchTodayDone(st);
    var tmP = todayDone ? pouchTomorrow(st) : null;
    /* v7.2.4 P1 안전카피 — 약 드실 시간대(칸 시각 30분 전부터)가 아니면 '지금 드실' 대신
       '다음 약포지'로 안내하고 다음 약 시각을 제목 옆에 붙입니다.
       v7.2.5 P1 안전문구 — '지금 드실'처럼 복용을 단정하는 표현을 빼고, 창 안이면 '이번 약포지' +
       그 칸의 예정 시각, 창 전이면 '다음 약포지' + 다음 칸 시각, 다 기록했으면 '내일 첫 약포지'. */
    var tdT = st.days[dayKey()] || emptyDay();
    var pendT = activeSlots(st.cfg, dayKey()).filter(function (s) { return !tdT.slots[s.id]; });
    var nowMT = nowMins();
    var dueList = pendT.filter(function (s) { return slotStartMin(st.cfg, s.id) - 30 <= nowMT; });
    var dueNow = dueList.length > 0;
    var labT = todayDone ? (tmP ? '내일 첫 약포지' : '약포지') : (dueNow ? '이번 약포지' : '다음 약포지');
    var whenS = null;
    if (!todayDone) {
      if (dueNow) whenS = dueList[0];   /* 창이 된 칸 중 가장 이른(밀린) 칸 — 늦은 약이면 그 예정 시각이 보입니다 */
      else pendT.forEach(function (s) { if (!whenS || slotStartMin(st.cfg, s.id) < slotStartMin(st.cfg, whenS.id)) whenS = s; });
    }
    var whenT = whenS ? '<span class="ph-when">' + esc(whenS.label) + ' ' + slotClock(st.cfg, whenS.id) + '</span>' : '';
    var num = tmP || tr.next;
    return '<div class="pouch-hero">' +
      '<div class="ph-lab">' + labT + whenT + '</div>' +
      '<div class="ph-num">' + padTo(num, p.total) + '<span class="ph-sl">/ ' + p.total + '</span></div>' +
      '<div class="ph-sub">약포지에 인쇄된 번호와 같은 번호입니다</div>' +
      (p.pack !== 'none' ? '<div class="ph-pack">' + esc(pouchPackLabel(p.pack)) + '</div>' : '') +
      (p.memo ? '<div class="ph-memo">처방: ' + esc(p.memo) + '</div>' : '') +
    '</div>';
  }

  /* v7.2.5 P1 안전문구 — 요양보호사·가족 화면 복용 칸 아래 짧은 상담 안내 */
  function pouchSafeNote() {
    return '<div class="pouch-safe" role="note">ⓘ ' + SAFE_CONSULT + '</div>';
  }

  /* ---- v3.4 방 잠금 화면 (PIN 입력) ---- */
  var PIN_PAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'];
  function renderLock(st) {
    var buf = String(App.pinBuf || '');
    var lockLeft = Math.ceil(((App.pinLockUntil || 0) - Date.now()) / 1000);
    if (lockLeft < 0) lockLeft = 0;
    var modeLabel = App.mode === 'senior' ? '어르신 화면' : App.mode === 'view' ? '보기 전용 화면' : App.mode === 'family' ? '자녀 화면' : '요양보호사 화면';
    /* v3.5 — 이 기기에 등록된 지문·얼굴인식이 있고, 브라우저가 지원할 때만 버튼을 보입니다 */
    var bio = (App.bioOk === false) ? null : bioReg(st);
    var html = '<div class="lock' + (bio ? ' has-bio' : '') + '">' +
      '<div class="lock-top"><span class="brand">안심핑</span><span class="chip" id="syncChip">● 연결 중</span></div>' +
      '<div class="lock-body">' +
        '<div class="lock-ico">🔒</div>' +
        '<div class="lock-title">방이 잠겨 있어요</div>' +
        '<div class="lock-sub">' + modeLabel + '을 열려면<br>' + (bio ? '지문·얼굴인식 또는 4자리 PIN' : '4자리 PIN을 눌러 주세요') + '</div>' +
        '<div class="lock-dots' + (App.pinErr ? ' err' : '') + '" role="status" aria-label="PIN ' + buf.length + '자리 입력됨">' +
          [0, 1, 2, 3].map(function (i) { return '<span class="ld' + (i < buf.length ? ' on' : '') + '"></span>'; }).join('') +
        '</div>' +
        '<div class="lock-err">' + (lockLeft > 0 ? '입력을 여러 번 틀렸어요 — ' + lockLeft + '초 뒤에 다시 해 주세요' : (App.pinErr ? 'PIN이 맞지 않아요. 다시 눌러 주세요' : ' ')) + '</div>' +
        (bio
          ? '<button type="button" class="bio-btn' + (App.bioBusy ? ' busy' : '') + '" data-a="bio-unlock"' + (App.bioBusy ? ' disabled' : '') + '>' +
              '<span class="bb-ico">👆</span>' +
              '<span class="bb-txt"><b>지문·얼굴인식으로 열기</b>' +
                '<small>' + (App.bioBusy ? '지문을 확인하는 중…' : '이 기기에 등록됨 · 한 번만 누르면 열려요') + '</small></span>' +
            '</button>' +
            (App.bioMsg ? '<div class="bio-msg">' + esc(App.bioMsg) + '</div>' : '') +
            '<div class="bio-or"><span>또는 4자리 PIN</span></div>'
          : '') +
        '<div class="keypad">' +
          PIN_PAD.map(function (k) {
            if (k === '') return '<span class="kp-blank"></span>';
            if (k === 'del') return '<button type="button" class="kp kp-x" data-a="pin-del" aria-label="한 자리 지우기">⌫</button>';
            return '<button type="button" class="kp" data-a="pin-key" data-v="' + k + '"' + (lockLeft > 0 ? ' disabled' : '') + '>' + k + '</button>';
          }).join('') +
        '</div>';
    if (App.pinRecovery) {
      html += '<div class="lock-recover">' +
        '<div class="lr-lab">가족(방 주인이 받은) 링크를 붙여넣으면 <b>이 기기에서만</b> 잠금이 풀려요</div>' +
        '<input id="pkToken" class="lr-inp" type="text" placeholder="가족 링크 또는 열쇠" autocomplete="off" autocapitalize="off">' +
        '<div class="lr-row"><button type="button" class="btn-ghost" data-a="pin-recover">잠금 풀기</button>' +
        '<button type="button" class="btn-ghost" data-a="pin-recovery-off">취소</button></div>' +
        '<div class="lr-hint">방 번호만으로는 풀리지 않아요. 방을 만든 기기(자녀 링크)에서 [설정 → 🔗 공유·QR]로 링크를 확인해 주세요.</div>' +
      '</div>';
    } else {
      html += '<button type="button" class="lock-link" data-a="pin-forgot">PIN을 잊으셨나요?</button>';
    }
    return html +
      '</div>' +
      '<div class="lock-foot">이 기기 화면을 가리는 잠금입니다</div>' +
    '</div>';
  }

  /* ---- 요양보호사 화면 상단 감사 배너 (v3.4) ---- */
  function thanksBanner(st) {
    var t = st.thanks;
    if (!t || !t.t) return '';
    if (Date.now() - t.t > 36 * 3600 * 1000) return '';   /* 하루 반나절이 지난 마음은 접어 둡니다 */
    var parts = String(t.v).split(/\s+/);
    var ico = parts.length > 1 ? parts.shift() : '💌';
    var msg = parts.join(' ') || String(t.v);
    /* v6.5 C8-12 이 기기에서 닫은 마음은 다시 띄우지 않음 · 어제 것이면 '어제' */
    if (lsGet('ansim:thxhide:' + Sync.room) === String(t.t)) return '';
    var dk = dayKey(kd(t.t));
    var when = dk === dayKey() ? fmtHM(t.t) : (dk === addDays(dayKey(), -1) ? '어제 ' : fmtShort(dk) + ' ') + fmtHM(t.t);
    return '<div class="thanks-banner">' +
      '<span class="tb-ico" aria-hidden="true">' + esc(ico) + '</span>' +
      '<span class="tb-txt"><b>자녀가 마음을 보냈어요</b><span>' + esc(msg) + ' · ' + esc(when) + '</span></span>' +
      '<button type="button" class="tb-x" data-a="thanks-hide" data-v="' + esc(String(t.t)) + '" aria-label="감사 알림 닫기">✕</button>' +
    '</div>';
  }
  /* v6.0 요양보호사를 주인공으로 — 이름을 넣으면 화면·주간 요약에 감사 문구가 붙습니다 */
  function careNameOf(st) { return String((st && st.cfg && st.cfg.caregiverName) || '').trim().slice(0, 12); }
  function careThanksLine(st) {
    var n = careNameOf(st);
    return n ? n + ' 선생님 덕분에 이번 주도 잘 챙겼어요' : '요양보호사 선생님 덕분에 이번 주도 잘 챙겼어요';
  }
  /* ---- 자녀 화면 원터치 감사 카드 ---- */
  var THANKS = ['👏 오늘도 감사해요', '💐 고생 많으셨어요'];
  function thanksCard(st) {
    var t = st.thanks;
    var today = !!(t && t.t && dayKey(kd(t.t)) === dayKey());
    var html = '<div class="card thanks"><h3>💌 요양보호사에게 한마디<span class="side">원터치</span></h3>' +
      '<div class="thanks-sub">요양보호사 화면 위에 바로 떠요.</div>' +   /* v6.5 자녀 2-11·[80]·T82 세 문장 → 한 줄 */
      '<div class="thanks-btns">' + THANKS.map(function (v) {
        return '<button type="button" class="th-btn" data-a="thanks" data-v="' + esc(v) + '">' + esc(v) + '</button>';
      }).join('') + '</div>';
    if (t && t.t) {
      html += '<div class="thanks-last">' + (today ? '오늘 보낸 마음' : '마지막으로 보낸 마음') + ' · ' + esc(t.v) + ' · ' +
        (today ? fmtHM(t.t) : fmtShort(dayKey(kd(t.t)))) + '</div>';
    }
    return html + '</div>';
  }

  /* ---- v3.5 잠금을 PIN으로푼 직후 '이 기기 지문 등록' 안내 배너 ---- */
  function bioTipBanner(st) {
    if (!App.bioTip || App.bioBusy) return '';
    var p = pinCfg(st);
    if (!p.on || App.bioOk === false || bioReg(st)) return '';
    return '<div class="bio-tip">' +
      '<span class="bt-ico">👆</span>' +
      '<span class="bt-txt">다음부터 지문·얼굴인식으로 열기<span>4자리 PIN 대신 한 번만 누르면 돼요</span></span>' +
      '<div class="bt-btns"><button type="button" class="bt-go" data-a="bio-reg">등록</button>' +
      '<button type="button" class="bt-x" data-a="bio-tip-off" aria-label="안내 닫기">✕</button></div>' +
    '</div>';
  }

  /* v4.7 — 알림 문구에 성함을 빼는 선택 */
  function pushWho(st) {
    var p = (st && st.cfg && st.cfg.push) || {};
    return p.noname ? '복약 체크' : whoOf(st);
  }

  /* ---------------- v5.0 웹 푸시 (이 기기) ---------------- */
  /* v5.0 웹 푸시 — 이 브라우저가 직접 구독합니다.
     - 구독 정보(endpoint·키)는 서버 ansim_push_subs 에만 쌓이고, 방 열쇠로만 저장·삭제됩니다
     - 앱을 닫아도 잠금 화면에 오고, 누르면 그 방이 열립니다 (FCM/APNs 경유)
     - 실패해도 복약 체크·기록은 그대로 저장됩니다 (조용히 넘어감) */
  function pwState() {
    if (!App.pw) App.pw = { checked: false, busy: false, sub: null, perm: 'default', msg: '', at: 0 };
    return App.pw;
  }
  function pwSupported() {
    try {
      return ('serviceWorker' in navigator) && ('PushManager' in window) && (typeof Notification !== 'undefined');
    } catch (e) { return false; }
  }
  function pwIOSBlocked() { return !!(App.ios && !App.standalone); }
  function pwB64ToBytes(s) {
    var pad = new Array(((4 - (String(s).length % 4)) % 4) + 1).join('=');
    var b = atob((String(s) + pad).replace(/-/g, '+').replace(/_/g, '/'));
    var u = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u;
  }
  function pwReg() {
    return new Promise(function (resolve, reject) {
      if (!navigator.serviceWorker) { reject(new Error('no sw')); return; }
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; reject(new Error('sw timeout')); } }, 8000);
      navigator.serviceWorker.ready.then(function (reg) {
        if (done) return;
        done = true; clearTimeout(t); resolve(reg);
      }).catch(function (e) {
        if (done) return;
        done = true; clearTimeout(t); reject(e);
      });
    });
  }
  function pwAskPerm() {
    return new Promise(function (resolve) {
      var done = false;
      var fin = function (r) { if (done) return; done = true; resolve(r || (typeof Notification !== 'undefined' ? Notification.permission : 'default')); };
      try {
        var p = Notification.requestPermission(fin);
        if (p && p.then) p.then(fin).catch(function () { fin(); });
      } catch (e) { fin(); }
    });
  }
  /* 지금 이 기기의 구독 상태 읽기 (화면을 그리지 않음) */
  function pwRead() {
    var out = { perm: (typeof Notification !== 'undefined') ? Notification.permission : 'unsupported', sub: null };
    if (!pwSupported()) return Promise.resolve(out);
    return pwReg().then(function (reg) { return reg.pushManager.getSubscription(); })
      .then(function (sub) { out.sub = sub; return out; })
      .catch(function () { return out; });
  }
  /* 설정 탭에 들어올 때 상태를 한 번 확인해, 바뀌었을 때만 다시 그립니다 */
  function pwRefresh(force) {
    var s = pwState();
    if (s.busy) return;
    if (!force && s.checked && Date.now() - (s.at || 0) < 5000) return;
    s.at = Date.now();
    pwRead().then(function (r) {
      var changed = (!s.checked) || (!!s.sub !== !!r.sub) || (s.perm !== r.perm);
      s.sub = r.sub; s.perm = r.perm; s.checked = true;
      if (changed && (App.tab === 'settings' || App.pushSheet)) render();   /* v7.0.5 알림 시트도 상태가 바뀌면 다시 */
    });
  }
  /* 이 기기 푸시 켜기 — 권한 → 구독 → 서버(방 열쇠) 저장 */
  function pwEnable() {
    var s = pwState();
    if (s.busy) return;
    if (pwIOSBlocked()) { toast('아이폰은 공유(□↑) → 홈 화면에 추가로 설치한 뒤 이 화면을 다시 열어 주세요', 6000); return; }
    if (!pwSupported()) { toast('이 브라우저는 푸시 알림을 지원하지 않아요 — 일정의 [폰 캘린더에 저장]을 대신 써 주세요', 5500); return; }
    if (Sync.room === DEMO_ROOM) { toast('데모 방은 체험용이라 푸시 구독을 저장하지 않아요 — 실제 방에서 켜 주세요', 5000); return; }
    if (!navigator.onLine) { toast('인터넷에 연결한 뒤 다시 눌러 주세요'); return; }
    if (typeof PushManager === 'undefined') { toast('이 브라우저는 푸시 구독을 지원하지 않아요'); return; }
    s.busy = true; s.msg = '';
    pwAskPerm().then(function (perm) {
      s.perm = perm;
      if (perm !== 'granted') {
        s.busy = false;
        s.msg = perm === 'denied'
          ? '알림이 차단되어 있어요. 주소창 옆 자물쇠(사이트 설정) → 알림을 허용으로 바꾼 뒤 다시 눌러 주세요.'
          : '알림 권한을 허용해야 잠금 화면에 알림이 와요.';
        toast(s.msg, 6000); render(); return null;
      }
      return pwReg().then(function (reg) {
        return reg.pushManager.getSubscription().then(function (old) {
          if (old) { s.subOld = true; return old; }
          s.subOld = false;
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pwB64ToBytes(VAPID_PUBLIC) });
        });
      }).then(function (sub) {
        var j = {};
        try { j = sub.toJSON ? sub.toJSON() : {}; } catch (e) { j = {}; }
        var keys = j.keys || {};
        s.sub = sub;
        if (!keys.p256dh || !keys.auth) throw new Error('missing keys');
        return Sync.callRpc('ansim_push_subscribe', {
          p_room: Sync.room,
          p_token: (App.k || storedToken() || ''),
          p_role: roleNow(App.st),
          p_endpoint: sub.endpoint,
          /* v5.5 — 함수 매개변수 이름(p_p256dh)과 같아야 PostgREST 가 함수를 찾습니다(이전: 404) */
          p_p256dh: keys.p256dh,
          p_auth: keys.auth,
          p_ua: String(navigator.userAgent || '').slice(0, 200)
        });
      }).then(function (r) {
        s.busy = false;
        if (r && r.ok && r.data && r.data.ok) {
          lsSet(PW_KEY + Sync.room, (s.sub && s.sub.endpoint) || '1');
          s.msg = '';
          toast('🔔 이 기기에 푸시 알림을 켰어요 — [🧪 테스트]로 확인해 보세요', 5000);
        } else {
          s.msg = (r && r.status === 404)
            ? '구독은 만들었지만 서버에 저장하지 못했어요 — 서버 준비 중이에요. [⚙️ 설정 → 1:1 오류 문의]로 알려 주세요.'   /* v6.5 자녀 7-8 */
            : '구독은 만들었지만 서버 저장에 실패했어요 — 잠시 뒤 [켜기]를 다시 눌러 주세요.';
          /* 이번에 새로 만든 구독만 되돌립니다 (다른 방에서 쓰던 구독은 건드리지 않음) */
          if (!s.subOld && s.sub && s.sub.unsubscribe) {
            try { s.sub.unsubscribe().catch(function () {}); } catch (e) {}
          }
          s.sub = null;
          toast(s.msg, 6500);
        }
        render();
        return true;
      });
    }).catch(function (e) {
      s.busy = false;
      var m = String((e && e.message) || e);
      s.msg = /denied|permission/i.test(m)
        ? '브라우저 설정에서 이 사이트 알림을 허용해 주세요.'
        : '푸시 구독을 만들지 못했어요 — 잠시 뒤 다시 시도해 주세요. (' + m.slice(0, 60) + ')';
      toast(s.msg, 6000);
      render();
      return false;
    });
  }
  /* 이 기기 푸시 끄기 — 서버 사본도 함께 지웁니다(실패해도 이 기기는 끔) */
  function pwDisable() {
    var s = pwState();
    if (s.busy) return;
    s.busy = true; s.msg = ''; render();
    var ep = (s.sub && s.sub.endpoint) || '';
    var sendOff = ep ? Sync.callRpc('ansim_push_unsubscribe', {
      p_room: Sync.room, p_token: (App.k || storedToken() || ''), p_endpoint: ep
    }).catch(function () { return null; }) : Promise.resolve(null);
    sendOff.then(function () {
      return s.sub ? s.sub.unsubscribe().catch(function () { return false; }) : false;
    }).then(function () {
      s.busy = false; s.sub = null; s.msg = '';
      lsDel(PW_KEY + Sync.room);
      toast('🔕 이 기기에서 푸시 알림을 껐어요');
      render();
    }).catch(function () {
      s.busy = false;
      s.msg = '알림을 끄지 못했어요 — 브라우저 설정에서 이 사이트 알림을 끌 수 있어요.';
      toast(s.msg, 5000); render();
    });
  }
  /* 서버가 아직 준비 전이거나 실패하면, 이 기기에서만 미리보기 알림을 띄웁니다 */
  function pwPreview(msg) {
    if (msg) toast(msg, 6000);
    pwReg().then(function (reg) {
      return reg.showNotification('🔔 안심핑 테스트 알림', {
        body: '이 기기 알림이 잘 보여요 · ' + fmtHM(Date.now()),
        icon: 'icon-192.png', badge: 'icon-192.png', tag: 'ansim-test-local',
        vibrate: [80, 40, 80], data: { url: '?room=' + Sync.room }
      });
    }).then(function () {
      if (!msg) toast('이 기기에서 미리보기 알림을 보여 드렸어요');
    }).catch(function () {
      toast('알림을 보여 주지 못했어요 — 브라우저 알림 권한을 확인해 주세요', 5000);
    });
  }
  function pwTest() {
    var s = pwState();
    if (Sync.room === DEMO_ROOM) { toast('데모 방에서는 테스트 푸시를 보내지 않아요'); return; }
    if (!s.sub) { toast('먼저 [🔔 이 기기 푸시 알림 켜기]를 눌러 주세요'); return; }
    var tk = App.k || storedToken() || '';
    if (!tk) { toast('이 방의 열쇠가 없어 테스트할 수 없어요 — 받으신 링크로 다시 열어 주세요'); return; }
    toast('테스트 알림을 보내는 중…');
    fetch(PUSH_FN, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key },
      body: JSON.stringify({ mode: 'test', room: Sync.room, token: tk })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { r: r, j: j }; });
    }).then(function (x) {
      /* v5.8 Edge Function 응답의 ok 는 '보낸 건수'로 덮일 수 있어(예: ok:0) mode·HTTP 상태로 성공을 판단하고
         보낸 수·실패 수를 따로 읽습니다 — 실제로 보냈는데 '서버가 응답하지 않아'로 보이던 문제 */
      if (x.r.ok && x.j && (x.j.ok === true || x.j.mode === 'test')) {
        var n = Number(x.j.devices || 0);
        var sentN = x.j.sent != null ? Number(x.j.sent) : (typeof x.j.ok === 'number' ? x.j.ok : n);
        var failN = Number(x.j.failed || 0);
        if (!n) { pwPreview('이 역할로 구독한 기기가 없어 보낼 곳이 없었어요 — 이 기기 미리보기로 보여 드려요'); return; }
        if (sentN > 0) { toast('🔔 테스트 알림을 ' + sentN + '대에 보냈어요 — 잠금 화면을 확인해 보세요' + (failN ? ' (' + failN + '대는 실패)' : ''), 5000); return; }
        toast('알림 서버가 이 폰에 보내지 못했어요 — [🔕 끄기] 후 다시 [🔔 켜기]를 눌러 구독을 새로 만들어 주세요', 6500);
        return;
      }
      if (x.r.status === 404) { pwPreview('서버 푸시 함수가 아직 배포 전이에요 — 이 기기 미리보기로 보여 드려요'); return; }
      if (x.r.status === 403) { pwPreview('이 방 열쇠로는 서버 푸시를 보낼 수 없어요 — 미리보기로 보여 드려요'); return; }
      pwPreview('서버가 응답하지 않아 이 기기 미리보기로 보여 드려요');
    }).catch(function () {
      pwPreview('서버에 닿지 않아 이 기기 미리보기로 보여 드려요');
    });
  }
  /* 복약 기록·못 먹음·마음 → 가족(또는 어르신) 구독 기기로 푸시 요청.
     실패·미배포여도 기존 기록·화면에는 영향이 없습니다(조용히 무시). */
  function pushWebNotify(st, event, extra) {
    try {
      if (Sync.room === DEMO_ROOM || !navigator.onLine) return;
      /* v6.0 알림 피로 설정 — 자녀에게 '바로'가 아니면 이벤트 푸시는 보내지 않습니다
         (저녁 요약은 자녀 화면 카드로 보여 주고, 미복용 알림은 서버 스케줄이 따로 보냅니다) */
      if (event !== 'thanks' && st && !famShouldNotify(st, extra && extra.slot, event)) return;
      var tk = App.k || storedToken() || '';
      if (!tk) return;
      var body = Object.assign({
        mode: 'event', event: event, room: Sync.room, token: tk,
        to: event === 'thanks' ? 'senior' : 'family'
      }, extra || {});
      var s = App.pw;
      if (s && s.sub && s.sub.endpoint) body.exclude = s.sub.endpoint;
      fetch(PUSH_FN, {
        method: 'POST',
        cache: 'no-store',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key },
        body: JSON.stringify(body)
      }).then(function (r) {
        /* v5.9 알림이 실제로 나갔는지 — 실패하면 앱 안에 표시 */
        if (!r.ok) {
          pushFailSet('알림 발송 ' + r.status);
          if (App.st) render();
          return;
        }
        return r.json().catch(function () { return null; }).then(function (j) {
          if (j && Number(j.devices || 0) === 0) pushFailSet('이 역할로 알림 받는 기기 없음');
          else if (j && Number(j.failed || 0) > 0) pushFailSet('알림 ' + Number(j.failed) + '대 실패');
          else { App.pushFail = null; }
          if (App.st) render();
        });
      }).catch(function () {
        pushFailSet('알림 서버 연결 실패');
        if (App.st) render();
      });
    } catch (e) {}
  }

  /* ---------------- v5.3 아이폰·안드로이드 푸시 설정 그림 가이드 ---------------- */
  /* 말보다 그림 — 3단계 카드와 인라인 SVG만으로 따라 할 수 있게 만들었습니다.
     - 아이폰: 사파리 공유 → 홈 화면에 추가 → 아이콘으로 열고 알림 허용 (iOS 16.4+)
     - 안드로이드: 크롬·삼성인터넷에서 바로 [켜기] → [허용] (차단 시 자물쇠 → 권한) */
  function pgTabDefault() {
    if (App.ios) return 'ios';
    return 'and';   /* 안드로이드·데스크톱 크롬 모두 주소창 자물쇠 안내가 같은 모양 */
  }
  function pgChip(x, w, text) {
    return '<rect x="' + x + '" y="6" width="' + w + '" height="30" rx="15" fill="#ECFDF5" stroke="#A7F3D0" stroke-width="1.5"/>' +
      '<text x="' + (x + w / 2) + '" y="26" text-anchor="middle" font-size="13" font-weight="800" fill="#065F46">' + text + '</text>';
  }
  function pgArrow(cx, y1, y2) {
    return '<path d="M' + cx + ' ' + y1 + ' V' + (y2 - 8) + '" stroke="#059669" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M' + (cx - 6.5) + ' ' + (y2 - 14) + ' L' + cx + ' ' + (y2 - 4) + ' L' + (cx + 6.5) + ' ' + (y2 - 14) + '" fill="none" stroke="#059669" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>';
  }
  /* ---- 🍎 아이폰 3장 ---- */
  function pgSvgIos(step) {
    if (step === 1) {
      return '<svg class="pg-svg" viewBox="0 0 340 172" role="img" aria-label="사파리 아래 공유 버튼을 누르는 그림">' +
        '<rect x="16" y="84" width="308" height="80" rx="16" fill="#FFFFFF" stroke="#E5E9F0" stroke-width="1.5"/>' +
        '<path d="M52 114 L42 124 L52 134" fill="none" stroke="#94A3B8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M86 114 L96 124 L86 134" fill="none" stroke="#CBD5E1" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<rect x="224" y="112" width="20" height="22" rx="4" fill="none" stroke="#94A3B8" stroke-width="2"/>' +
        '<path d="M228 119 H240" stroke="#94A3B8" stroke-width="2" stroke-linecap="round"/>' +
        '<rect x="251" y="110" width="15" height="19" rx="3" fill="none" stroke="#CBD5E1" stroke-width="2"/>' +
        '<rect x="257" y="116" width="15" height="19" rx="3" fill="#FFFFFF" stroke="#94A3B8" stroke-width="2"/>' +
        '<circle cx="170" cy="124" r="27" fill="#ECFDF5" stroke="#059669" stroke-width="2.5"/>' +
        '<rect x="160" y="120" width="20" height="17" rx="3" fill="#FFFFFF" stroke="#047857" stroke-width="2.2"/>' +
        '<path d="M170 106 V121" stroke="#047857" stroke-width="2.2" stroke-linecap="round"/>' +
        '<path d="M164.5 111.5 L170 106 L175.5 111.5" fill="none" stroke="#047857" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
        pgChip(58, 224, 'Safari 아래 공유 [□↑]') +
        pgArrow(170, 40, 94) +
      '</svg>';
    }
    if (step === 2) {
      return '<svg class="pg-svg" viewBox="0 0 340 220" role="img" aria-label="공유 메뉴에서 홈 화면에 추가를 누르는 그림">' +
        '<rect x="16" y="64" width="308" height="148" rx="18" fill="#FFFFFF" stroke="#E5E9F0" stroke-width="1.5"/>' +
        '<rect x="155" y="72" width="30" height="4" rx="2" fill="#CBD5E1"/>' +
        '<rect x="38" y="96" width="16" height="16" rx="4" fill="#E2E8F0"/>' +
        '<text x="66" y="110" font-size="13" font-weight="700" fill="#55657A">복사</text>' +
        '<path d="M38 124 H320" stroke="#EEF2F7" stroke-width="1.5"/>' +
        '<rect x="38" y="134" width="16" height="16" rx="4" fill="#E2E8F0"/>' +
        '<text x="66" y="148" font-size="13" font-weight="700" fill="#55657A">즐겨찾기에 추가</text>' +
        '<path d="M38 162 H320" stroke="#EEF2F7" stroke-width="1.5"/>' +
        '<rect x="24" y="168" width="292" height="32" rx="10" fill="#ECFDF5" stroke="#059669" stroke-width="1.8"/>' +
        '<circle cx="46" cy="184" r="9" fill="#FFFFFF" stroke="#047857" stroke-width="2.2"/>' +
        '<path d="M46 179 V189 M41 184 H51" stroke="#047857" stroke-width="2" stroke-linecap="round"/>' +
        '<text x="66" y="189" font-size="14" font-weight="800" fill="#065F46">홈 화면에 추가</text>' +
        pgChip(30, 280, '[⊕ 홈 화면에 추가]를 누르세요') +
        pgArrow(296, 40, 166) +
      '</svg>';
    }
    return '<svg class="pg-svg" viewBox="0 0 340 200" role="img" aria-label="바탕화면 아이콘으로 열고 알림 허용을 누르는 그림">' +
      '<defs><linearGradient id="pgGI" x1="0" y1="0" x2="1" y2="1">' +
        '<stop offset="0" stop-color="#059669"/><stop offset="1" stop-color="#0D9488"/></linearGradient></defs>' +
      '<rect x="24" y="80" width="68" height="68" rx="18" fill="url(#pgGI)"/>' +
      '<rect x="46" y="109" width="25" height="11" rx="5.5" fill="#FFFFFF" transform="rotate(-34 58.5 114.5)"/>' +
      '<text x="58" y="168" text-anchor="middle" font-size="12.5" font-weight="800" fill="#0F172A">안심핑</text>' +
      '<text x="58" y="184" text-anchor="middle" font-size="12" font-weight="700" fill="#55657A">바탕화면</text>' +
      '<path d="M102 114 H132" stroke="#059669" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M125 107 L135 114 L125 121" fill="none" stroke="#059669" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<rect x="146" y="64" width="180" height="128" rx="18" fill="#FFFFFF" stroke="#E5E9F0" stroke-width="1.5"/>' +
      '<text x="236" y="98" text-anchor="middle" font-size="12.5" font-weight="700" fill="#0F172A">‘안심핑’에서 알림을</text>' +
      '<text x="236" y="116" text-anchor="middle" font-size="12.5" font-weight="700" fill="#0F172A">보내도록 허용할까요?</text>' +
      '<rect x="157" y="138" width="72" height="34" rx="10" fill="#F1F5F9"/>' +
      '<text x="193" y="160" text-anchor="middle" font-size="12" font-weight="700" fill="#475569">허용 안 함</text>' +
      '<rect x="232" y="132" width="86" height="46" rx="14" fill="none" stroke="#A7F3D0" stroke-width="3"/>' +
      '<rect x="239" y="139" width="72" height="32" rx="9" fill="#047857"/>' +
      '<text x="275" y="160" text-anchor="middle" font-size="13" font-weight="800" fill="#FFFFFF">허용</text>' +
      pgChip(62, 216, '[🔔 알림 켜기] → [허용]') +
      pgArrow(236, 40, 60) +
    '</svg>';
  }
  /* ---- 🤖 안드로이드 3장 ---- */
  function pgSvgAnd(step) {
    if (step === 1) {
      return '<svg class="pg-svg" viewBox="0 0 340 190" role="img" aria-label="설정에서 이 기기 푸시 알림 켜기를 누르는 그림">' +
        '<rect x="16" y="64" width="308" height="118" rx="18" fill="#FFFFFF" stroke="#E5E9F0" stroke-width="1.5"/>' +
        '<text x="36" y="92" font-size="13.5" font-weight="800" fill="#0F172A">🔔 푸시 알림</text>' +
        '<text x="36" y="112" font-size="12" font-weight="700" fill="#55657A">잠금 화면에 와요</text>' +
        '<rect x="30" y="124" width="280" height="44" rx="12" fill="none" stroke="#A7F3D0" stroke-width="3"/>' +
        '<rect x="36" y="130" width="268" height="32" rx="9" fill="#047857"/>' +
        '<text x="170" y="151" text-anchor="middle" font-size="13" font-weight="800" fill="#FFFFFF">🔔 이 기기 푸시 알림 켜기</text>' +
        pgChip(44, 252, '설정 → [이 기기 푸시 알림 켜기]') +
        pgArrow(170, 40, 130) +
      '</svg>';
    }
    if (step === 2) {
      return '<svg class="pg-svg" viewBox="0 0 340 200" role="img" aria-label="알림 허용 팝업에서 허용을 누르는 그림">' +
        '<rect x="16" y="44" width="308" height="148" rx="18" fill="#E2E8F0"/>' +
        '<rect x="36" y="68" width="268" height="106" rx="18" fill="#FFFFFF" stroke="#D7DFE9" stroke-width="1.5"/>' +
        '<text x="170" y="92" text-anchor="middle" font-size="12" font-weight="700" fill="#55657A">ansim-ping.github.io</text>' +
        '<text x="170" y="114" text-anchor="middle" font-size="13" font-weight="800" fill="#0F172A">알림을 표시하도록 허용할까요?</text>' +
        '<rect x="142" y="124" width="96" height="46" rx="14" fill="none" stroke="#A7F3D0" stroke-width="3"/>' +
        '<rect x="150" y="131" width="80" height="32" rx="9" fill="#047857"/>' +
        '<text x="190" y="152" text-anchor="middle" font-size="13" font-weight="800" fill="#FFFFFF">허용</text>' +
        '<text x="266" y="152" text-anchor="middle" font-size="13" font-weight="700" fill="#55657A">차단</text>' +
        pgChip(52, 236, '위에 뜬 팝업에서 [허용]') +
        pgArrow(190, 40, 66) +
      '</svg>';
    }
    return '<svg class="pg-svg" viewBox="0 0 340 236" role="img" aria-label="주소창 자물쇠에서 알림을 허용하는 그림">' +
      '<rect x="16" y="46" width="308" height="66" rx="16" fill="#FFFFFF" stroke="#E5E9F0" stroke-width="1.5"/>' +
      '<rect x="30" y="61" width="280" height="36" rx="18" fill="#F1F5F9"/>' +
      '<circle cx="52" cy="79" r="17" fill="#ECFDF5" stroke="#059669" stroke-width="2.5"/>' +
      '<rect x="47" y="79" width="10" height="8" rx="2" fill="#047857"/>' +
      '<path d="M48.5 79 v-3 a3.5 3.5 0 0 1 7 0 v3" fill="none" stroke="#047857" stroke-width="1.8"/>' +
      '<text x="78" y="84" font-size="12.5" font-weight="700" fill="#55657A">ansim-ping.github.io</text>' +
      '<rect x="44" y="118" width="252" height="112" rx="14" fill="#FFFFFF" stroke="#E5E9F0" stroke-width="1.5"/>' +
      '<text x="62" y="143" font-size="13" font-weight="700" fill="#55657A">사이트 설정</text>' +
      '<path d="M56 155 H284" stroke="#EEF2F7" stroke-width="1.5"/>' +
      '<text x="62" y="178" font-size="13" font-weight="700" fill="#55657A">권한</text>' +
      '<path d="M56 190 H284" stroke="#EEF2F7" stroke-width="1.5"/>' +
      '<rect x="50" y="196" width="240" height="28" rx="9" fill="#ECFDF5"/>' +
      '<text x="62" y="215" font-size="13.5" font-weight="800" fill="#065F46">알림</text>' +
      '<rect x="222" y="200" width="60" height="20" rx="10" fill="#047857"/>' +
      '<text x="252" y="215" text-anchor="middle" font-size="12" font-weight="800" fill="#FFFFFF">허용</text>' +
      '<path d="M52 98 V112" stroke="#059669" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M45.5 106 L52 116 L58.5 106" fill="none" stroke="#059669" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
      pgChip(46, 248, '차단됐다면 자물쇠 [🔒] 누르기') +
    '</svg>';
  }
  var PG_IOS = [
    { s: 1, t: 'Safari 아래 [□↑] 공유 버튼 누르기', d: '아이폰은 <b>사파리</b>에서 열어야 알림을 켤 수 있어요. 주소창 아래(또는 위) 공유 버튼을 누르세요.' },
    { s: 2, t: '메뉴를 내려 [⊕ 홈 화면에 추가] 누르기', d: '한 번만 추가하면 다음부터는 <b>바탕화면 안심핑 아이콘</b>으로 열려요. [추가]를 한 번 더 누르면 끝.' },
    { s: 3, t: '안심핑 아이콘으로 열고 [🔔 알림 켜기] → [허용]', d: '사파리 탭에서 그냥 열면 알림이 오지 않아요. 꼭 <b>홈 화면 아이콘</b>으로 열어 주세요.' }
  ];
  var PG_AND = [
    { s: 1, t: '크롬·삼성인터넷에서 [🔔 이 기기 푸시 알림 켜기] 누르기', d: '⚙️ 설정 → <b>🔔 푸시 알림</b> 카드 안에 있어요.' },
    { s: 2, t: '화면 위 팝업에서 [허용] 누르기', d: '‘알림을 표시하도록 허용할까요?’가 뜨면 <b>허용</b>을 눌러 주세요. 이 한 번이면 끝나요.' },
    { s: 3, t: '(차단됐다면) 주소창 옆 자물쇠 → 권한 → 알림 허용', d: '한 번 차단하면 팝업이 다시 뜨지 않아요. 주소창 [🔒] → <b>권한</b> → 알림을 <b>허용</b>으로 바꿔 주세요.' }
  ];
  function openPushGuide() {
    App.guideTab = pgTabDefault();
    App.pushSheet = false;   /* v7.0.5 그림 가이드가 알림 시트로 덮이지 않게 */
    renderPushGuide();
    document.getElementById('sheet').hidden = false;
  }
  function renderPushGuide() {
    var sheet = document.getElementById('sheet');
    if (!sheet) return;
    var tab = App.guideTab === 'ios' ? 'ios' : 'and';
    var list = tab === 'ios' ? PG_IOS : PG_AND;
    var auto = pgTabDefault() === tab;
    var html = '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner pg-sheet">' +
        '<div class="sheet-head"><h2>📱 알림 설정 그림 가이드</h2><button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">그림 순서대로 <b>3단계</b>만 하면 잠금 화면에 알림이 와요. 기기·통신 상태에 따라 알림이 늦거나 오지 않을 수 있습니다.</div>' +
        '<div class="pg-tabs" role="tablist">' +
          '<button type="button" role="tab" aria-selected="' + (tab === 'ios' ? 'true' : 'false') + '" class="' + (tab === 'ios' ? 'on' : '') + '" data-a="pg-tab" data-v="ios">' +
            '<span class="pg-t1">🍎 아이폰</span><span class="pg-t2">Safari</span></button>' +
          '<button type="button" role="tab" aria-selected="' + (tab === 'and' ? 'true' : 'false') + '" class="' + (tab === 'and' ? 'on' : '') + '" data-a="pg-tab" data-v="and">' +
            '<span class="pg-t1">🤖 안드로이드</span><span class="pg-t2">크롬 · 삼성인터넷</span></button>' +
        '</div>' +
        (auto ? '<div class="pg-auto">✓ 지금 쓰는 기기에 맞는 순서로 열었어요</div>' : '') +
        '<ol class="pg-steps">' + list.map(function (x) {
          return '<li class="pg-step">' +
            '<div class="pg-sh"><span class="pg-n">' + x.s + '</span><span class="pg-t">' + x.t + '</span></div>' +
            (tab === 'ios' ? pgSvgIos(x.s) : pgSvgAnd(x.s)) +
            '<p class="pg-d">' + x.d + '</p>' +
          '</li>';
        }).join('') + '</ol>' +
        '<div class="pg-tip">' + (tab === 'ios'
          ? '카카오톡 안에서 열렸다면 오른쪽 아래 <b>⋯ → Safari로 열기</b>를 먼저 누르세요!'
          : '삼성 인터넷·크롬은 홈 화면에 추가하지 않아도 알림이 와요. 추가하면 앱처럼 더 편해요!') + '</div>' +
        '<p class="pg-note">그래도 알림이 안 오면 폰 설정 → 알림 → <b>' + (tab === 'ios' ? '안심핑(또는 Safari)' : '크롬(또는 삼성 인터넷)') + '</b> 알림이 켜져 있는지 확인해 주세요.</p>' +
        '<button type="button" class="btn-ghost pg-done" data-a="close-sheet">닫기</button>' +
      '</div>';
    sheet.innerHTML = html;
  }

  /* ---------------- v3.4 진료용 한 달 요약서 ---------------- */
  /* 기록이 시작된 날(또는 방을 만든 날) — 30일 고정 대신 실제 기록 기간을 씁니다 */
  function firstRecordDay(st) {
    var cand = [];
    Object.keys((st && st.days) || {}).forEach(function (k) {
      var d = st.days[k];
      if (d && (Object.keys(d.slots || {}).length || Object.keys(d.prn || {}).length || d.mood ||
        (d.chips && d.chips.length) || d.memo || d.handover || Object.keys(d.tasks || {}).length)) cand.push(k);
    });
    ((st && st.vitals) || []).forEach(function (x) { if (x.t) cand.push(dayKey(kd(x.t))); });
    Object.keys((st && st.medTakes) || {}).forEach(function (mid) {
      (st.medTakes[mid] || []).forEach(function (ts) { cand.push(dayKey(kd(ts))); });
    });
    ((st && st.pouchLog) || []).forEach(function (e) { if (e.at) cand.push(dayKey(kd(e.at))); });
    (st && st.sched || []).forEach(function (s) { if (s.date) cand.push(s.date); });
    var firstOp = null;
    Sync.ops.forEach(function (o) { if (o && o.t && o.k !== 'purge' && (!firstOp || o.t < firstOp)) firstOp = o.t; });
    if (firstOp) cand.push(dayKey(kd(firstOp)));
    cand = cand.filter(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k) && k <= dayKey(); });
    if (!cand.length) return dayKey();
    cand.sort();
    return cand[0];
  }
  /* v5.5 복약 순응도의 시작일 — 복약 설정이 처음 생긴 날 또는 첫 복약 체크 중 빠른 날.
     (예전: 가장 오래된 '아무 기록'이라, 지난 혈압을 채워 넣거나 지난달 병원 일정을 적으면
      그날부터 약을 안 먹은 것으로 세어 순응도가 1%처럼 터무니없이 낮게 나왔습니다) */
  function firstDoseDay(st) {
    var cand = [];
    Object.keys((st && st.days) || {}).forEach(function (k) {
      var d = st.days[k];
      if (d && d.slots && Object.keys(d.slots).length) cand.push(k);
    });
    var firstCfg = null;
    Sync.ops.forEach(function (o) {
      if (o && o.k === 'config' && o.v && o.v.slots && o.t && (!firstCfg || o.t < firstCfg)) firstCfg = o.t;
    });
    if (firstCfg) cand.push(dayKey(kd(firstCfg)));
    cand = cand.filter(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k) && k <= dayKey(); }).sort();
    return cand.length ? cand[0] : dayKey();
  }
  /* v7.2.2 복약 체크율 공통 계산 — 가족 '약 챙긴 비율', 진료용 요약서, 요양보호사 근무 일지가
     같은 분모를 쓰도록 한 곳에 모았습니다.
     · 분모(exp) = 도래한 예정 횟수: 복약 시작일(firstDoseDay)부터, 복약 중단·입원/외박(쉬는 기간)이 아닌 날,
       그날 주기(매일·격일·주1회)에 맞는 시간대, 오늘은 이미 시각이 지난 시간대만
     · future = 오늘 아직 시간이 오지 않아 분모에서 뺀 횟수
     · 방을 만들기 전 시각의 약(기록 없음)은 도래했어도 분모에서 뺌(v6.5.3)
     · 못 먹음(skip)은 분모에 넣고 기록(done)에는 넣지 않음 */
  function doseDayCounts(st, k) {
    var out = { before: false, exp: 0, done: 0, skip: 0, miss: 0, future: 0, ids: [] };
    if (k < firstDoseDay(st)) { out.before = true; return out; }
    if (rxStoppedOn(st, k) || pausedOn(st.cfg, k)) return out;   /* 제외 기간: 복약 중단·입원·외박 */
    var d = st.days[k] || emptyDay();
    var sl = activeSlots(st.cfg, k);
    var isToday = k === dayKey();
    var nm = nowMins();
    sl.forEach(function (s) {
      var rec = d.slots[s.id];
      if (isToday && slotStartMin(st.cfg, s.id) > nm) { out.future++; return; }   /* 아직 오지 않은 시간대 */
      if (slotBeforeRoomOn(st, s.id, k) && !rec) return;                          /* 방 만들기 전 시각 */
      out.exp++;
      out.ids.push(s.id);
      if (rec && rec.skip) out.skip++;
      else if (rec) out.done++;
      else out.miss++;
    });
    return out;
  }
  /* 기록 시작일 ~ 오늘 (최대 30일) */
  function repRange(st) {
    var end = dayKey();
    var floor = addDays(end, -29);
    var first = st ? firstRecordDay(st) : end;
    var start = first > floor ? first : floor;
    var days = [];
    for (var k = start; k <= end; k = addDays(k, 1)) {
      days.push(k);
      if (days.length > 400) break;
    }
    return { start: start, end: end, days: days, from: dayStamp(start, 0, 0), to: dayStamp(end, 23, 59), first: first, limited: first <= floor };
  }
  function repAvg(arr, f) {
    if (!arr.length) return 0;
    var s = 0;
    arr.forEach(function (x) { s += (+f(x) || 0); });
    return s / arr.length;
  }
  function repDayShort(k) { var d = parseDay(k); return (d.getMonth() + 1) + '/' + d.getDate(); }
  function inRange(ts, r) { return !!ts && ts >= r.from && ts <= r.to; }

  function buildReport(st) {
    var r = repRange(st);
    var onSlots = SLOT_DEF.filter(function (s) { return st.cfg.slots[s.id] && st.cfg.slots[s.id].on; });
    var perSlot = onSlots.map(function (s) { return { id: s.id, ico: s.ico, label: s.label, done: 0, skip: 0, miss: 0, expect: 0 }; });
    var doneAll = 0, expected = 0, futureAll = 0;
    var nowMin = nowMins();
    var doseStart = firstDoseDay(st);
    r.days.forEach(function (k) {
      if (k < doseStart) return;                              /* v5.5 복약 설정 전 날짜는 분모에서 뺌 */
      if (rxStoppedOn(st, k) || pausedOn(st.cfg, k)) return;  /* v6.1 복약 중단 · v7.2.2 입원·외박(쉬는 기간)은 누락이 아님 */
      var d = st.days[k] || emptyDay();
      var isToday = k === dayKey();
      perSlot.forEach(function (o) {
        if (!slotApplies(st.cfg, o.id, k)) return;          /* 격일·주 1회: 그날이 아니면 분모 제외 */
        if (isToday && slotStartMin(st.cfg, o.id) > nowMin) { futureAll++; return; } /* 오늘 아직 안 온 시간대는 누락이 아님 */
        if (slotBeforeRoomOn(st, o.id, k) && !d.slots[o.id]) return; /* v6.5.3 작심 실사용 1 — 방을 만들기 전 시각의 약은 통계 카드와 똑같이 분모에서 뺌 */
        o.expect++;
        expected++;
        var rec = d.slots[o.id];
        if (rec && rec.skip) { o.skip++; return; }   /* v4.7 못 먹음은 누락과 따로 셈 */
        if (rec) { o.done++; doneAll++; } else { o.miss++; }
      });
    });
    var bp = st.vitals.filter(function (x) { return x.kind === 'bp' && inRange(x.t, r) && isFinite(+x.sys) && isFinite(+x.dia); })
      .sort(function (a, b) { return a.t - b.t; });
    var glu = st.vitals.filter(function (x) { return x.kind === 'glu' && inRange(x.t, r) && isFinite(+x.val); })
      .sort(function (a, b) { return a.t - b.t; });
    function hiOf(arr, f) { var o = null; arr.forEach(function (x) { if (!o || +f(x) > +f(o)) o = x; }); return o; }
    function loOf(arr, f) { var o = null; arr.forEach(function (x) { if (!o || +f(x) < +f(o)) o = x; }); return o; }

    var prnN = {}, prnTotal = 0, warnDays = 0, chipN = {}, medN = {};
    r.days.forEach(function (k) {
      var d = st.days[k];
      if (!d) return;
      Object.keys(d.prn || {}).forEach(function (id) {
        var n = (d.prn[id] && d.prn[id].n) || 0;
        if (n > 0) { prnN[id] = (prnN[id] || 0) + n; prnTotal += n; }
      });
      if (d.mood && d.mood.v === 'warn') warnDays++;
      (d.chips || []).forEach(function (c) { chipN[c] = (chipN[c] || 0) + 1; });
    });
    st.meds.forEach(function (m) {
      var n = (st.medTakes[m.mid] || []).filter(function (ts) { return inRange(ts, r); }).length;
      if (n) medN[m.label] = (medN[m.label] || 0) + n;
    });
    var prnList = Object.keys(prnN).map(function (id) {
      var nm = id;
      (st.cfg.prn || []).forEach(function (p) { if (p.id === id) nm = p.label; });
      return { label: nm, n: prnN[id] };
    }).sort(function (a, b) { return b.n - a.n; });
    var chipList = Object.keys(chipN).map(function (c) { return { label: c, n: chipN[c] }; })
      .sort(function (a, b) { return b.n - a.n; }).slice(0, 3);
    var medList = Object.keys(medN).map(function (c) { return { label: c, n: medN[c] }; })
      .sort(function (a, b) { return b.n - a.n; });
    var memos = r.days.map(function (k) { return { k: k, m: st.days[k] && st.days[k].memo }; })
      .filter(function (x) { return x.m; }).reverse().slice(0, 3);

    /* v4.7 — 병원에 가져가는 복용 약 목록 (정규·필요시·사진으로 등록한 약) */
    var medTable = [], slotN = 0, prnN = 0;
    SLOT_DEF.forEach(function (s) {
      var c = st.cfg.slots && st.cfg.slots[s.id];
      if (!c || !c.on) return;
      slotN++;
      medTable.push({
        when: s.ico + ' ' + s.label,
        what: [c.meal || '', cycleLabel(st.cfg, s.id) || '', slotClock(st.cfg, s.id) + ' 알람'].filter(Boolean).join(' · ')
      });
    });
    (st.cfg.prn || []).forEach(function (p) {
      if (!p.on) return;
      prnN++;
      medTable.push({ when: (p.ico || '💊') + ' ' + p.label, what: '필요할 때만 · 정해진 시간 없음' });
    });
    st.meds.forEach(function (m) {
      medTable.push({ when: '📷 ' + m.label, what: (m.name || '') + (m.prn ? (m.name ? ' · ' : '') + '필요시' : '') });
    });

    return {
      start: r.start, end: r.end, days: r.days, first: r.first, limited: r.limited,
      asOf: fmtHM(Date.now()),
      expected: expected, done: doneAll, future: futureAll, pct: expected ? Math.round((doneAll / expected) * 100) : 0,
      doseStart: doseStart > r.start ? doseStart : '',
      perSlot: perSlot,
      medTable: medTable, slotN: slotN, prnN: prnN,
      caution: String(st.cfg.caution || ''),
      careNote: String(st.cfg.pharmNote || '') || careNotesOf(st.cfg).map(function (id) {
        var n = null; CARE_NOTES.forEach(function (x) { if (x.id === id) n = x; });
        return n ? n.t + ': ' + n.s : '';
      }).filter(Boolean).join(' / '),
      pharmacy: String((st.cfg.pharmacy && st.cfg.pharmacy.name) || ''),
      bp: {
        n: bp.length, avgS: Math.round(repAvg(bp, function (x) { return x.sys; })),
        avgD: Math.round(repAvg(bp, function (x) { return x.dia; })),
        hi: hiOf(bp, function (x) { return x.sys; }), lo: loOf(bp, function (x) { return x.sys; }),
        /* v4.3 — 맥박을 적어 둔 기록만 따로 평균 */
        pn: bp.filter(function (x) { return isFinite(+x.pulse) && +x.pulse > 0; }).length,
        avgP: Math.round(repAvg(bp.filter(function (x) { return isFinite(+x.pulse) && +x.pulse > 0; }), function (x) { return x.pulse; }) || 0)
      },
      glu: {
        n: glu.length, avg: Math.round(repAvg(glu, function (x) { return x.val; })),
        hi: hiOf(glu, function (x) { return x.val; }), lo: loOf(glu, function (x) { return x.val; })
      },
      prn: prnList, prnTotal: prnTotal, warnDays: warnDays, chips: chipList, meds: medList, memos: memos,
      drugGroups: drugGroups(st), drugQs: drugQuestions(st), drugN: drugRegularN(st)   /* v6.9 */
    };
  }

  function repBpLine(g) {
    var d = new Date(g.t);
    return g.sys + '/' + g.dia + ' <span class="rep-when">(' + repDayShort(dayKey(d)) + ')</span>';
  }
  function repGluLine(g) {
    var d = new Date(g.t);
    return g.val + (g.when ? ' ' + esc(g.when) : '') + ' <span class="rep-when">(' + repDayShort(dayKey(d)) + ')</span>';
  }

  function reportHtml(st, rep) {
    var html = '<div class="rep-doc">' +
      '<div class="rep-head">' +
        '<div class="rep-kicker">안심핑 · 병원 진료용</div>' +
        '<h1 class="rep-title">한 달 복약·건강 요약</h1>' +
        '<div class="rep-who">' + esc(whoOf(st)) + '</div>' +
        (rep.pharmacy ? '<div class="rep-period">💊 ' + esc(rep.pharmacy) + '</div>' : '') +
        '<div class="rep-period">' + fmtLong(rep.start) + ' ~ ' + fmtLong(rep.end) + ' · ' + (rep.limited ? '최근 30일' : '기록 시작부터') + '</div>' +
        '<div class="rep-asof">기록 시작 ' + rep.start.replace(/-/g, '.') + ' · 오늘은 ' + rep.asOf + ' 기준 (아직 오지 않은 시간대는 누락에서 뺐어요)</div>' +
        '<div class="rep-made">' + fmtLong(dayKey()) + ' ' + fmtHM(Date.now()) + ' 작성 · 안심핑 방 ' + esc(Sync.room) + '</div>' +
        '<div class="rep-guide"><b>진료 때 이대로 보여 주세요</b>' +
          '<span>① 복약 순응도 ② 복용 약 목록 ③ 혈압·혈당 · 특이사항</span>' +
          '<span class="rg-sub">종이로 인쇄하거나 PDF로 저장해 의사·약사에게 건네면 됩니다. 앱 화면을 그대로 보여 주셔도 돼요.</span></div>' +
      '</div>';

    html += '<section class="rep-sec"><h2>1. 복약 순응도</h2>' +
      '<div class="rep-big"><b>' + rep.pct + '<small>%</small></b>' +
        '<span>도래한 ' + rep.expected + '회 중 ' + rep.done + '회 기록<br>' +
        (rep.expected ? (rep.pct >= 90 ? '아주 잘 지키셨어요' : rep.pct >= 70 ? '대체로 잘 지키셨어요' : rep.expected < 4 ? '아직 기록이 적어 순응도를 판단하기 일러요' : '빠진 약이 적지 않아요') : '켜 둔 복약 시간이 없어 계산하지 못했어요') +
        (rep.future ? '<br><small>아직 예정 ' + rep.future + '회 · 미포함</small>' : '') +
        (rep.doseStart ? '<br><small>복약 체크는 ' + repDayShort(rep.doseStart) + '부터 셌어요</small>' : '') +
        '</span></div>';
    if (rep.perSlot.length) {
      html += '<table class="rep-table"><thead><tr><th>복용 시간</th><th>체크</th><th>못 먹음</th><th>누락</th></tr></thead><tbody>';
      rep.perSlot.forEach(function (o) {
        var cy = cycleLabel(st.cfg, o.id);
        html += '<tr><td>' + o.ico + ' ' + o.label + (cy ? ' <span class="rep-cy">' + cy + '</span>' : '') + '</td>' +
          '<td>' + o.done + ' / ' + o.expect + '</td>' +
          '<td>' + (o.skip || '-') + '</td>' +
          '<td class="' + (o.miss ? 'miss' : '') + '">' + o.miss + '회</td></tr>';
      });
      html += '</tbody></table>';
      html += '<div class="rep-none">계산 기준: 선택한 기간에서 아직 시간이 오지 않은 복약 일정과 제외 기간은 분모에 넣지 않습니다. · 못 먹음은 누락과 따로 · 보완 기록 포함</div>';
    }
    html += '</section>';
    html += '<section class="rep-sec"><h2>2. 복용 약 목록</h2>';
    if (rep.medTable.length) {
      html += '<table class="rep-table rep-meds"><thead><tr><th>복용 시점</th><th>약</th></tr></thead><tbody>';
      rep.medTable.forEach(function (row) {
        html += '<tr><td>' + esc(row.when) + '</td><td class="left">' + esc(row.what) + '</td></tr>';
      });
      html += '</tbody></table>';
      html += '<div class="rep-none">정규 ' + rep.slotN + '종' + (rep.prnN ? ' + 필요시 ' + rep.prnN + '종' : '') +
        ' · 중복 성분은 앱이 판단하지 않습니다 — 약사·의사와 상담해 주세요.</div>';
    } else if (!rep.drugGroups.length) {
      html += '<div class="rep-none">설정에 등록된 약이 없어요.</div>';
    }
    /* v6.9 병원별 복용 약 — 가족이 약 봉투를 보고 적은 목록 */
    if (rep.drugGroups.length) {
      html += '<table class="rep-table rep-meds rep-drugs"><thead><tr><th>받은 곳</th><th>약 · 먹는 때</th></tr></thead><tbody>';
      rep.drugGroups.forEach(function (g) {
        html += '<tr><td>' + esc(g.title.replace(/^\S+\s/, '')) + '</td><td class="left">' + g.list.map(function (d) {
          var sub = [drugWhenTxt(d.when), d.note].filter(Boolean).join(' · ');
          return '<div>' + esc(d.name) + (sub ? ' <span class="rep-cy">' + esc(sub) + '</span>' : '') + '</div>';
        }).join('') + '</td></tr>';
      });
      html += '</tbody></table>';
      html += '<div class="rep-none">가족이 약 봉투를 보고 적은 목록이에요 · 꾸준히 먹는 약 ' + rep.drugN + '가지 (이름 기준)</div>';
    }
    if (rep.caution) html += '<div class="rep-kv"><span class="k">복약 메모</span><span class="v">' + esc(rep.caution) + '</span></div>';
    html += '</section>';

    html += '<section class="rep-sec"><h2>3. 혈압 · 혈당</h2>';
    if (rep.bp.n) {
      html += '<div class="rep-kv"><span class="k">혈압</span><span class="v">평균 <b>' + rep.bp.avgS + '/' + rep.bp.avgD + '</b> mmHg · ' + rep.bp.n + '회 측정</span></div>' +
        '<div class="rep-kv"><span class="k">최고</span><span class="v">' + repBpLine(rep.bp.hi) + ' mmHg</span></div>' +
        '<div class="rep-kv"><span class="k">최저</span><span class="v">' + repBpLine(rep.bp.lo) + ' mmHg</span></div>' +
        (rep.bp.pn ? '<div class="rep-kv"><span class="k">맥박</span><span class="v">평균 <b>' + rep.bp.avgP + '</b> 회/분 · ' + rep.bp.pn + '회 측정</span></div>' : '');
    } else {
      html += '<div class="rep-none">이 기간 혈압 기록이 없어요.</div>';
    }
    if (rep.glu.n) {
      html += '<div class="rep-kv"><span class="k">혈당</span><span class="v">평균 <b>' + rep.glu.avg + '</b> mg/dL · ' + rep.glu.n + '회 측정</span></div>' +
        '<div class="rep-kv"><span class="k">최고</span><span class="v">' + repGluLine(rep.glu.hi) + ' mg/dL</span></div>' +
        '<div class="rep-kv"><span class="k">최저</span><span class="v">' + repGluLine(rep.glu.lo) + ' mg/dL</span></div>';
    } else {
      html += '<div class="rep-none">이 기간 혈당 기록이 없어요.</div>';
    }
    html += '</section>';

    html += '<section class="rep-sec"><h2>4. 특이사항</h2>';
    var any = false;
    if (rep.caution) {
      any = true;
      html += '<div class="rep-kv"><span class="k">복약 주의</span><span class="v">' + esc(rep.caution) + '</span></div>';
    }
    if (rep.careNote) {
      any = true;
      html += '<div class="rep-kv"><span class="k">약사 상담 기록</span><span class="v">' + esc(rep.careNote) + '</span></div>';
    }
    if (rep.prn.length) {
      any = true;
      html += '<div class="rep-kv"><span class="k">필요시 약</span><span class="v">' +
        rep.prn.map(function (p) { return esc(p.label) + ' ' + p.n + '회'; }).join(' · ') + '</span></div>';
    }
    if (rep.meds.length) {
      any = true;
      html += '<div class="rep-kv"><span class="k">다른 약</span><span class="v">' +
        rep.meds.map(function (p) { return esc(p.label) + ' ' + p.n + '회'; }).join(' · ') + '</span></div>';
    }
    if (rep.warnDays) {
      any = true;
      html += '<div class="rep-kv"><span class="k">컨디션</span><span class="v">확인필요 ' + rep.warnDays + '일</span></div>';
    }
    if (rep.chips.length) {
      any = true;
      html += '<div class="rep-kv"><span class="k">자주 남긴 메모</span><span class="v">' +
        rep.chips.map(function (c) { return esc(c.label) + ' ' + c.n + '회'; }).join(' · ') + '</span></div>';
    }
    if (!any) html += '<div class="rep-none">이 기간 특이 기록이 없어요.</div>';
    html += '</section>';

    if (rep.memos.length) {
      html += '<section class="rep-sec"><h2>5. 요양보호사 한 줄 메모</h2>';
      rep.memos.forEach(function (x) {
        html += '<div class="rep-memo"><span class="d">' + repDayShort(x.k) + '</span>' + esc(x.m) + '</div>';
      });
      html += '</section>';
    }
    if (rep.drugQs.length) {
      html += '<section class="rep-sec"><h2>' + (rep.memos.length ? '6' : '5') + '. 진료 때 여쭤볼 것</h2><ol class="rep-qs">' +
        rep.drugQs.map(function (x) { return '<li>' + esc(x.q) + '</li>'; }).join('') + '</ol></section>';
    }

    html += '<div class="rep-sign"><span>담당 의료진 확인</span><i></i></div>' +
      '<div class="rep-foot">이 요약은 가족·돌봄 인력이 남긴 복약·건강 기록을 정리한 것으로, 의학적 진단·처방을 대신하지 않습니다.' +
      '<br>안심핑 — 어르신 복약·돌봄 공유</div>' +
    '</div>';
    return html;
  }

  function reportText(st, rep) {
    var L = [];
    L.push('[안심핑] 병원 진료용 한 달 요약');
    L.push(whoOf(st) + ' · ' + rep.start.replace(/-/g, '.') + ' ~ ' + rep.end.replace(/-/g, '.') + (rep.limited ? ' (최근 30일)' : ' (기록 시작부터)'));
    L.push('* 오늘은 ' + rep.asOf + ' 기준이며, 오늘 아직 오지 않은 복약 시간대는 누락에 넣지 않았습니다.');
    L.push('');
    L.push('1) 복약 순응도 ' + rep.pct + '% (도래한 ' + rep.expected + '회 중 ' + rep.done + '회 기록' + (rep.future ? ' · 아직 예정 ' + rep.future + '회 미포함' : '') + ')');
    rep.perSlot.forEach(function (o) { L.push('   · ' + o.label + (cycleLabel(st.cfg, o.id) ? ' (' + cycleLabel(st.cfg, o.id) + ')' : '') + ' ' + o.done + '/' + o.expect + ' · 누락 ' + o.miss + (o.skip ? ' · 못 먹음 ' + o.skip : '')); });
    L.push('');
    L.push('2) 복용 약 목록');
    if (rep.medTable.length) rep.medTable.forEach(function (r) { L.push('   · ' + r.when + ' — ' + r.what); });
    else if (!rep.drugGroups.length) L.push('   · 없음');
    rep.drugGroups.forEach(function (g) {   /* v6.9 병원별 */
      L.push('   [' + g.title.replace(/^\S+\s/, '') + '] ' + g.list.map(function (d) { var w = drugWhenTxt(d.when); return d.name + (w ? '(' + w + ')' : ''); }).join(', '));
    });
    if (rep.caution) L.push('   · 복약 메모: ' + rep.caution);
    if (rep.careNote) L.push('   · 약사 상담 기록: ' + rep.careNote);
    L.push('');
    if (rep.bp.n) {
      var h = rep.bp.hi, l = rep.bp.lo;
      L.push('3) 혈압 평균 ' + rep.bp.avgS + '/' + rep.bp.avgD + ' mmHg · 최고 ' + h.sys + '/' + h.dia + ' (' + repDayShort(dayKey(kd(h.t))) + ') · 최저 ' + l.sys + '/' + l.dia + ' (' + repDayShort(dayKey(kd(l.t))) + ') · ' + rep.bp.n + '회' + (rep.bp.pn ? ' · 맥박 평균 ' + rep.bp.avgP + '회/분' : ''));
    } else { L.push('3) 혈압 기록 없음'); }
    if (rep.glu.n) {
      var gh = rep.glu.hi, gl = rep.glu.lo;
      L.push('   혈당 평균 ' + rep.glu.avg + ' mg/dL · 최고 ' + gh.val + (gh.when || '') + ' (' + repDayShort(dayKey(kd(gh.t))) + ') · 최저 ' + gl.val + (gl.when || '') + ' (' + repDayShort(dayKey(kd(gl.t))) + ') · ' + rep.glu.n + '회');
    } else { L.push('   혈당 기록 없음'); }
    var etc = [];
    if (rep.caution) etc.push('복약 주의: ' + rep.caution);
    if (rep.careNote) etc.push('약사 상담 기록: ' + rep.careNote);
    if (rep.prn.length) etc.push('필요시 약 ' + rep.prn.map(function (p) { return p.label + ' ' + p.n + '회'; }).join(' · '));
    if (rep.meds.length) etc.push('다른 약 ' + rep.meds.map(function (p) { return p.label + ' ' + p.n + '회'; }).join(' · '));
    if (rep.warnDays) etc.push('컨디션 확인필요 ' + rep.warnDays + '일');
    if (rep.chips.length) etc.push('메모 ' + rep.chips.map(function (c) { return c.label + ' ' + c.n + '회'; }).join(' · '));
    L.push('4) 특이사항: ' + (etc.length ? etc.join(' / ') : '없음'));
    if (rep.memos.length) {
      L.push('5) 메모: ' + rep.memos.map(function (x) { return repDayShort(x.k) + ' ' + x.m; }).join(' / '));
    }
    if (rep.drugQs.length) {
      L.push((rep.memos.length ? '6' : '5') + ') 진료 때 여쭤볼 것');
      rep.drugQs.forEach(function (x, i) { L.push('   ' + (i + 1) + '. ' + x.q); });
    }
    L.push('');
    L.push('※ 가족·돌봄 인력이 남긴 기록을 정리한 것으로 의학적 진단·처방을 대신하지 않습니다.');
    return L.join('\n');
  }

  function openReport() {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var rep = buildReport(st);
    App.report = rep;
    var el = document.getElementById('report');
    if (!el) return;
    el.innerHTML =
      '<div class="rep-bar">' +
        '<button type="button" class="rep-x" data-a="report-close" aria-label="닫기">✕</button>' +
        '<div class="rep-bar-t">병원 진료용 한 달 요약서</div>' +
        '<button type="button" class="rep-b" data-a="report-copy" aria-label="요약서 복사">📋<span> 복사</span></button>' +
        '<button type="button" class="rep-b primary" data-a="report-print" aria-label="인쇄 또는 PDF로 저장">🖨<span> 인쇄·PDF</span></button>' +
      '</div>' +
      '<div class="rep-wrap">' + reportHtml(st, rep) + '</div>';
    el.hidden = false;
    el.scrollTop = 0;
    document.body.classList.add('rep-open');
  }
  function closeReport() {
    var el = document.getElementById('report');
    if (el) { el.hidden = true; el.innerHTML = ''; }
    document.body.classList.remove('rep-open');
  }

  /* ---- v3.4 약포지 번호 빠른 보정 ---- */
  function pouchFixRow(st) {
    var tr = pouchTrack(st);
    if (!tr.cfg.on) return '';
    return '<div class="pouch-tools">' +
      '<button type="button" class="pt-btn" data-a="pouch-fix">🔢 약포지 번호 맞추기</button>' +
      (tr.cfg.pack !== 'none' ? '<span class="pt-lab">' + esc(pouchPackLabel(tr.cfg.pack)) + '</span>' : '') +
    '</div>';
  }
  function applyPouch(next, total, pack, memo) {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var cv = clone(st.cfg);
    cv.pouch = Object.assign({}, DEFAULT_CONFIG.pouch, cv.pouch || {});
    cv.pouch.on = true;
    cv.pouch.total = clampInt(total, 1, 999, 60);
    cv.pouch.start = clampInt(next, 1, cv.pouch.total, 1);
    cv.pouch.at = Date.now();     /* 지금부터 이 번호로 다시 셈 */
    cv.pouch.pack = /^(mixed|split|none)$/.test(pack || '') ? pack : cv.pouch.pack;
    if (memo != null) cv.pouch.memo = String(memo).slice(0, 40);
    if (App.mode === 'senior' || roleNow(st) === 'caregiver') {
      /* 어르신·요양보호사 화면에서는 약포지 설정만 보냅니다 — 방 설정 전체(열쇠 포함)를 덮어쓰지 않게
         (v6.5 요양보호사도 — 다른 폰에서 막 바뀐 성함·약 시간을 예전 값으로 덮지 않게) */
      Sync.send({ k: 'config', v: { pouch: cv.pouch } });
      return cv.pouch;
    }
    App.cfgDraft = clone(cv);
    App.cfgSig = JSON.stringify(cv);
    Sync.send({ k: 'config', v: cv });
    return cv.pouch;
  }
  function openPouchSheet() {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var tr = pouchTrack(st);
    App.pouchForm = { next: tr.empty ? tr.cfg.total : tr.next, total: tr.cfg.total, pack: tr.cfg.pack };
    renderPouchSheet();
    document.getElementById('sheet').hidden = false;
  }
  function renderPouchSheet() {
    var f = App.pouchForm;
    if (!f) return;
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var tr = pouchTrack(st);
    var sheet = document.getElementById('sheet');
    /* v4.4 어르신 화면에서는 큰 숫자와 −/＋ 로만 맞추는 단순한 시트를 씁니다 */
    if (App.mode === 'senior') { renderSeniorPouchSheet(st, tr, sheet); return; }
    sheet.innerHTML = '' +
      '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner">' +
        '<div class="sheet-head"><h2>🔢 약포지 번호 맞추기</h2><button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">한 끼를 건너뛰어 봉투가 밀렸거나, 새 처방으로 약봉투가 바뀌었을 때 바로 맞춰 주세요.</div>' +
        '<div class="ps-now"><span>지금 화면</span><b>' + (tr.empty ? '없음' : pouchNum(tr.next, tr.cfg.total)) + '</b>' +
          (tr.empty ? '<span class="ps-rem">남은 약포지 없음</span>' : '<span class="ps-rem">남은 ' + tr.remaining + '포 · 약 ' + tr.daysLeft + '일분</span>') + '</div>' +
        '<div class="ps-step">' +
          '<button type="button" class="ps-x" data-a="pouch-step" data-v="-1" aria-label="한 포 앞으로">−</button>' +
          '<div class="ps-mid"><span>한 칸씩 맞추기</span><b>' + padTo(f.next, f.total) + '<small>/ ' + f.total + '</small></b></div>' +
          '<button type="button" class="ps-x" data-a="pouch-step" data-v="1" aria-label="한 포 뒤로">+</button>' +
        '</div>' +
        '<div class="ps-fields">' +
          '<label class="field"><span class="lab">다음에 드실 번호</span>' +
            '<input id="pouchNextFix" type="number" inputmode="numeric" min="1" max="999" step="1" value="' + f.next + '"></label>' +
          '<label class="field"><span class="lab">전체 포수</span>' +
            '<input id="pouchTotalFix" type="number" inputmode="numeric" min="1" max="999" step="1" value="' + f.total + '"></label>' +
        '</div>' +
        '<div class="field"><span class="lab">포장 타입 (화면에 라벨로 표시)</span>' +
          '<div class="ps-packs">' + PACK_OPTS.map(function (o) {
            return '<button type="button" class="' + (f.pack === o.v ? 'on' : '') + '" data-a="pouch-pack" data-v="' + o.v + '" aria-pressed="' + (f.pack === o.v ? 'true' : 'false') + '">' + o.label + '</button>';
          }).join('') + '</div></div>' +
        '<button type="button" class="btn-primary" data-a="pouch-apply">이 번호로 맞추기</button>' +
        '<button type="button" class="btn-ghost" style="width:100%;margin-top:8px;min-height:52px" data-a="pouch-new-sheet">🆕 처방 변경 · 새 약봉투 시작</button>' +
        '<div class="footnote">맞추면 지금부터 그 번호로 다시 셉니다. 이미 체크한 기록은 그대로 남아요.</div>' +
      '</div>';
  }

  /* v4.4 어르신용 약포지 번호 맞추기 — 큰 글씨·큰 버튼, 한 칸씩 */
  function renderSeniorPouchSheet(st, tr, sheet) {
    var f = App.pouchForm;
    if (!f || !sheet) return;
    var nowTxt = tr.empty ? (tr.cfg.on ? '없음' : '아직 정하지 않았어요')
      : (tr.cfg.on ? pouchNum(tr.next, tr.cfg.total) : '아직 정하지 않았어요');
    sheet.innerHTML = '' +
      '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner vit-sheet sp-sheet">' +
        '<div class="sheet-head"><h2>🔢 약포지 번호</h2>' +
          '<button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">약포지에 인쇄된 번호와 같게 맞춰 주세요. 지금 화면은 <b>' + esc(nowTxt) + '</b> 입니다.</div>' +
        '<div class="sp-step">' +
          '<button type="button" class="sp-x" data-a="pouch-step" data-v="-1" aria-label="한 포 앞으로">−</button>' +
          '<div class="sp-mid">' +
            '<span>다음에 드실 번호</span>' +
            '<b>' + padTo(f.next, f.total) + '<small>/ ' + f.total + '</small></b>' +
          '</div>' +
          '<button type="button" class="sp-x" data-a="pouch-step" data-v="1" aria-label="한 포 뒤로">+</button>' +
        '</div>' +
        '<label class="field" style="margin-top:14px"><span class="lab">전체 포수 (약봉투에 적힌 총 장수)</span>' +
          '<input id="pouchTotalFix" type="number" inputmode="numeric" min="1" max="999" step="1" value="' + f.total + '"></label>' +
        '<button type="button" class="btn-primary" style="min-height:64px;font-size:22px" data-a="pouch-apply">이 번호로 맞추기</button>' +
        '<button type="button" class="btn-ghost" style="width:100%;margin-top:10px;min-height:56px;font-size:18px" data-a="close-sheet">닫기</button>' +
        '<div class="footnote">맞추면 지금부터 그 번호로 다시 세요. 이미 체크한 기록은 그대로 남습니다.</div>' +
      '</div>';
  }

  /* ---- v3.6 처방 변경 · 새 약봉투 시작 (지난 약봉투는 이력에 보관) ---- */
  function openPouchNewSheet() {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var tr = pouchTrack(st);
    App.pnForm = { total: tr.cfg.on ? tr.cfg.total : 30, memo: '' };
    renderPouchNewSheet();
    document.getElementById('sheet').hidden = false;
  }
  function renderPouchNewSheet() {
    var f = App.pnForm;
    if (!f) return;
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var tr = pouchTrack(st);
    var p = tr.cfg;
    var curTxt = p.on
      ? (tr.empty ? p.total + '포를 모두 드셨어요' : p.total + '포 중 <b>' + tr.done + '포 완료</b> · 다음 ' + padTo(tr.next, p.total) + '번')
      : '아직 약포지 번호를 쓰지 않아요';
    var sheet = document.getElementById('sheet');
    sheet.innerHTML = '' +
      '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner">' +
        '<div class="sheet-head"><h2>🆕 처방 변경 · 새 약봉투</h2><button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">새 처방을 받았거나 중간에 약이 바뀌었을 때, 지금까지의 약봉투는 기록으로 남기고 <b>01번부터</b> 새로 시작합니다.</div>' +
        '<div class="ps-now"><span>지금 약봉투</span><b>' + curTxt + '</b>' +
          (p.on && p.memo ? '<span class="ps-rem">처방 메모: ' + esc(p.memo) + '</span>' : '') +
          (p.on && (tr.firstDay || tr.lastDay) ? '<span class="ps-rem">' + fmtShort(tr.firstDay || tr.lastDay) + ' ~ ' + fmtShort(tr.lastDay || tr.firstDay) + '</span>' : '') +
        '</div>' +
        '<div class="ps-fields">' +
          '<label class="field"><span class="lab">새 약봉투 총 포수</span>' +
            '<input id="pnTotal" type="number" inputmode="numeric" min="1" max="999" step="1" value="' + clampInt(f.total, 1, 999, 30) + '"></label>' +
          '<label class="field"><span class="lab">시작 번호</span>' +
            '<input id="pnStart" type="number" inputmode="numeric" value="01" disabled></label>' +
        '</div>' +
        '<div class="ps-quick">' +
          [30, 60, 90].map(function (n) {
            return '<button type="button" class="' + (f.total === n ? 'on' : '') + '" data-a="pn-total" data-v="' + n + '">' + n + '포</button>';
          }).join('') +
        '</div>' +
        '<div class="field"><span class="lab">처방 메모 (선택)</span>' +
          '<input id="pnMemo" type="text" maxlength="40" placeholder="예: 감기약 추가 · 용량 변경" value="' + esc(f.memo) + '"></div>' +
        '<button class="btn-primary" data-a="pouch-rotate">01번부터 새 약봉투 시작</button>' +
        '<div class="footnote">지금까지의 진행은 [기록·통계] → 약봉투 이력에 남고, 이미 체크한 복약 기록은 지우지 않아요.</div>' +
      '</div>';
  }

  /* ---- v3.2 탭 4개 ---- */
  var TABS = [
    { v: 'today', label: '오늘 체크' },
    { v: 'stats', label: '기록·통계' },
    { v: 'sched', label: '일정' },
    { v: 'settings', label: '⚙️ 설정' }
  ];
  function tabsBar() {
    var html = '<nav class="tabs v32 four" role="tablist">';
    TABS.forEach(function (t) {
      var on = App.tab === t.v;
      html += '<button class="tab' + (on ? ' on' : '') + '" data-a="tab" data-v="' + t.v + '" role="tab" aria-selected="' + (on ? 'true' : 'false') + '">' + t.label + '</button>';
    });
    return html + '</nav>';
  }

  /* v3.3: 오늘 체크 탭 날짜 이동 — < 이전 날 | 오늘(12/02) | 다음 날 > */
  function relDay(k) {
    var diff = Math.round((parseDay(dayKey()).getTime() - parseDay(k).getTime()) / 864e5);
    if (diff === 0) return '오늘';
    if (diff === 1) return '어제';
    if (diff === 2) return '그저께';
    return diff > 0 ? diff + '일 전' : '오늘 이후';
  }
  /* v4.7: 날짜 이동을 한 줄로 접었습니다 — ‹ 오늘 12/03 › 📅 (지난 날짜일 때는 [오늘]) */
  function dayNav() {
    var day = curDay();
    var isToday = day === dayKey();
    var label = isToday ? '오늘 ' + fmtShort(day) : fmtShort(day) + ' (' + DOW[parseDay(day).getDay()] + ')';
    var html = '<div class="daynav one">' +
      '<button class="dn-arr" data-a="day-move" data-v="-1" aria-label="이전 날 보기">‹</button>' +
      '<span class="dn-day' + (isToday ? ' today' : '') + '">' + label + '</span>' +
      '<button class="dn-arr" data-a="day-move" data-v="1" aria-label="다음 날 보기"' + (isToday ? ' disabled' : '') + '>›</button>' +
      (isToday
        ? '<button class="dn-pick" data-a="day-pick" aria-label="날짜 골라 보기">📅 날짜</button>'
        : '<button class="dn-pick on" data-a="day-go" data-v="' + dayKey() + '" aria-label="오늘로 돌아가기">↩ 오늘</button>') +
    '</div>';
    if (App.dayPick) {
      html += '<div class="dn-pickrow">' +
        '<input type="date" id="dayPickInp" max="' + dayKey() + '" value="' + day + '" aria-label="볼 날짜 고르기">' +
        '<button type="button" class="btn-ghost" data-a="day-pick-apply">보기</button>' +
        '<button type="button" class="btn-ghost" data-a="day-pick">닫기</button>' +
      '</div>';
    }
    return html;
  }

  function nextSched(st) {
    /* v5.9 일정 반복(매주·매월)도 '다음 일정'에 나오게 — 다가오는 60일 안에서 찾습니다 */
    var n = schedNextOcc(st);
    if (!n) return null;
    return Object.assign({}, n.s, { date: n.date });
  }

  /* 상태 요약 — 복약 진행률 · 약포지 · 최근 혈압/혈당 · 다음 일정 (v3.3: 날짜 지정) */
  function todayStrip(st, day) {
    day = day || dayKey();
    var isToday = day === dayKey();
    var d = st.days[day] || emptyDay();
    var slots = activeSlots(st.cfg, day);
    var doneN = slots.filter(function (s) { return d.slots[s.id] && !d.slots[s.id].skip; }).length;
    var skipS = slots.filter(function (s) { return d.slots[s.id] && d.slots[s.id].skip; });
    var tr = pouchTrack(st);
    var lastV = null;
    if (isToday) lastV = vitalsSorted(st)[0];
    else {
      var end = dayStamp(day, 23, 59);
      lastV = vitalsSorted(st).filter(function (x) { return (x.t || 0) <= end; })[0] || null;
    }
    var nx = nextSched(st);
    var mood = null;
    MOODS.forEach(function (m) { if (d.mood && m.v === d.mood.v) mood = m; });
    var html = '<div class="card tsum' + (isToday ? '' : ' pastday') + '"><h3>' + (isToday ? '오늘 상태' : fmtDay(day) + ' 기록') +
      '<span class="side">' + (isToday ? fmtDay(day) : relDay(day)) + '</span></h3>';
    var paused = pausedOn(st.cfg, day);
    html += '<div class="tsum-top"><span class="tsum-num">' + (paused ? '—' : doneN) + '<small>' + (paused ? '' : '/' + slots.length) + '</small></span>' +
      '<span class="tsum-lab">' + (paused ? '쉬는 기간 (기록·알림을 세지 않아요)' : slots.length && doneN === slots.length ? '약 모두 드셨어요' : doneN ? '복약 중' : '아직 체크 없음') + '</span>';
    if (mood) html += '<span class="mood-pill ' + mood.v + '">' + mood.ico + ' ' + mood.label + '</span>';
    html += '</div>';
    html += '<div class="segs">';
    if (slots.length) {
      slots.forEach(function (s) { var sr = d.slots[s.id]; html += '<div class="seg' + (sr ? (sr.skip ? ' skip' : ' on') : '') + '" title="' + s.label + '"></div>'; });
    } else {
      html += '<div class="seg" style="flex:1"></div>';
    }
    html += '</div>';
    if (isToday && slots.length) {
      var missed = slots.filter(function (s) { return !d.slots[s.id] && slotState(st.cfg, s.id).cls === 'late' && !slotBeforeRoom(st, s.id); });   /* v6.5 자녀 T42 */
      if (missed.length) html += '<div class="tsum-miss">⚠️ ' + missed.map(function (s) { return s.label; }).join(' · ') + '약 아직</div>';
    }
    if (skipS.length) {
      html += '<div class="tsum-skip">✕ 못 먹음 · ' + skipS.map(function (s) { return s.label + (d.slots[s.id].reason ? '(' + esc(d.slots[s.id].reason) + ')' : ''); }).join(' · ') + '</div>';
    }
    if (tr.cfg.on && !tr.empty && isToday && slots.length) {
      /* v7.0.8 오늘 약을 다 기록했으면 '내일 약포지'로 — 오늘 남은 포를 건너뛰지 않게 */
      var tmSum = pouchTodayDone(st) ? pouchTomorrow(st) : null;
      html += '<div class="kv"><span class="k">' + (tmSum ? '내일 약포지' : '약포지') + '</span><span class="v"><b class="tsum-pouch">' + padTo(tmSum || tr.next, tr.cfg.total) + '</b> / ' + tr.cfg.total + ' 번</span></div>';
    }
    if (lastV) {
      html += '<div class="kv"><span class="k">' + (lastV.kind === 'bp' ? '최근 혈압' : '최근 혈당') + '</span><span class="v">' + vitalText(lastV) +
        ' <span class="vsub" style="display:inline">' + fmtShort(dayKey(kd(lastV.t))) + ' ' + fmtHM(lastV.t) + '</span></span></div>';
    }
    if (nx && isToday) {
      html += '<div class="kv"><span class="k">다음 일정</span><span class="v">' + schedIco(nx.type) + ' ' + esc(nx.title) + ' ' +
        esc(fmtShort(nx.date)) + ' ' + esc(nx.time || '') + (schedAlarmOn(nx) ? ' <span class="al-on">🔔</span>' : '') + '</span></div>';
    }
    return html + '</div>';
  }

  /* ---- v4.3 혈압·혈당: 혈압과 혈당을 따로 적습니다 ---- */
  /* [🩺 혈압 입력] [🩸 혈당 입력] — 한 화면에 몰아 넣지 않고 각각 독립 입력 */
  function vitalAddRow(opts) {
    opts = opts || {};
    return '<div class="vadd">' +
      '<div class="vadd-row">' +
        '<button type="button" class="vadd-b bp" data-a="vital-new" data-v="bp">' +
          '<span class="va-ico">🩺</span>' +
          '<span class="va-t">혈압 입력</span>' +
          '<span class="va-s">수축기 · 이완기 · 맥박</span>' +
        '</button>' +
        '<button type="button" class="vadd-b glu" data-a="vital-new" data-v="glu">' +
          '<span class="va-ico">🩸</span>' +
          '<span class="va-t">혈당 입력</span>' +
          '<span class="va-s">공복 · 식후</span>' +
        '</button>' +
      '</div>' +
      (opts.tip === false ? '' : '<div class="vadd-tip">잰 것만 따로 적으면 돼요. 시각은 지금 시각으로 채워집니다.</div>') +
    '</div>';
  }

  /* 혈압·혈당 기록 목록 (기록·통계·설정·오늘 체크 공통) — 꾹 누르거나 ✏️ 로 수정 */
  function vitalListHTML(list) {
    var html = '<div class="vlist">';
    list.forEach(function (x) {
      html += '<div class="vitem" data-vital="' + esc(x.id) + '">' +
        '<span class="vi-ico">' + vitalIco(x) + '</span>' +
        '<span class="vi-main">' +
          '<b>' + esc(vitalText(x)) + '</b>' +
          '<span class="vl">' + esc(vitalUnit(x)) + (x.bf ? ' · 보완' : '') + (x.ed ? ' · ✏️ 수정 ' + fmtHM(x.ed) : '') + '</span>' +
          (x.memo ? '<span class="vi-memo">📝 ' + esc(x.memo) + '</span>' : '') +
        '</span>' +
        '<span class="vt">' + fmtShort(vitalDay(x)) + ' ' + fmtHM(x.t) + '</span>' +
        '<button type="button" class="vi-edit" data-a="vital-edit" data-v="' + esc(x.id) + '" aria-label="' + esc(vitalText(x)) + ' 기록 수정·삭제">✏️</button>' +
      '</div>';
    });
    return html + '</div>';
  }

  /* 오늘 체크 — 보고 있는 날짜의 혈압·혈당 (일지를 켰을 때만) */
  function quickVitals(st, day) {
    day = day || dayKey();
    var isToday = day === dayKey();
    var v = Object.assign({}, DEFAULT_CONFIG.vitals, st.cfg.vitals || {});
    if (!v.on) return '';
    var list = vitalRecsOfDay(st, day);
    return '<section class="sec"><h2 class="sec-title">🩺 ' + (isToday ? '오늘 혈압·혈당' : fmtShort(day) + ' 혈압·혈당') +
      '<span class="count">' + (list.length ? list.length + '건' : '따로 적기') + '</span></h2>' +
      '<div class="card vq">' +
        vitalAddRow() +
        (list.length ? vitalListHTML(list) : '<div class="vq-empty">' + (isToday ? '오늘 잰 기록이 아직 없어요.' : '이 날 잰 기록이 없어요.') + '</div>') +
      '</div></section>';
  }

  /* 사진으로 찾는 약 — 오늘 체크용 (먹었어요 버튼) */
  function medTakeSection(st, day) {
    day = day || dayKey();
    var isToday = day === dayKey();
    /* v6.5 자녀 1-9·T76 자녀 화면에선 어르신에게 묻는 제목 대신, 8-11 사진 약이 없으면 카드를 숨김(설정에만) */
    var famV = App.mode === 'family' || App.mode === 'view';
    if (famV && !st.meds.length) return '';
    if (App.mode === 'caregiver' && !st.meds.length && App.tab === 'today') return '';   /* v7.0.3 요양보호사 첫 화면엔 빈 안내 카드 대신 숨김(사진 약은 설정에서) */
    var html = '<section class="sec"><h2 class="sec-title">' + (famV ? '📷 사진 약 복용' : '📷 다른 약 먹었어요?') + '<span class="count">' + st.meds.length + '개</span></h2>';
    if (!st.meds.length) {
      html += '<div class="card"><div class="empty">[⚙️ 설정]에서 약 사진을 추가하면, 사진을 보고 눌러 복용을 남길 수 있어요.</div></div></section>';
      return html;
    }
    html += '<div class="card"><div class="med-list">';
    st.meds.forEach(function (m) {
      var s2 = medStats(st, m.mid, day);
      html += '<div class="med-row">' +
        '<button class="med-open" data-a="med-edit" data-v="' + esc(m.mid) + '" aria-label="' + esc(m.label) + ' 사진 보기">' +
          '<img class="med-thumb" src="' + esc(m.photo) + '" alt="' + esc(m.label) + '">' +
          '<span class="med-txt">' +
            '<span class="med-label">' + esc(m.label) + medTag(m) + '</span>' +
            '<span class="med-cnt">' + (isToday ? '오늘 ' : fmtShort(day) + ' ') + s2.today + '회 · 이번 달 ' + s2.month + '회</span>' +
          '</span>' +
        '</button>' +
        '<button class="med-take" data-a="med-take" data-v="' + esc(m.mid) + '">+ 먹었어요</button>' +
      '</div>';
    });
    html += '</div><div class="med-foot"><span class="med-slot">정규 복약 이번 달 ' + slotMonthCount(st) + '회</span></div></div></section>';
    return html;
  }

  /* ---- v3.6 오늘의 인수인계 한 줄 ---- */
  function handoverCard(st, day, editable) {
    var d = st.days[day] || emptyDay();
    var ho = d.handover;
    var isToday = day === dayKey();
    var title = (isToday ? '오늘의 인수인계' : fmtShort(day) + ' 인수인계');
    /* v6.0 '기억하기' — 지난번 메모를 이어서 보여 줍니다 */
    var ph = prevHandovers(st, day, 2);
    var phHtml = ph.length
      ? '<div class="ho-prev"><span class="hp-lab">지난번 메모</span>' + ph.map(function (x) {
          return '<span class="hp-row">' + fmtShort(x.day) + ' · ' + esc(x.v) + '</span>';
        }).join('') + '</div>'
      : '';
    if (!editable) {
      return '<div class="card handover"><h3>📝 ' + title + '<span class="side">요양보호사</span></h3>' +
        (ho && ho.v
          ? '<div class="ho-text">' + esc(ho.v) + '</div><div class="ho-time">' + (ho.t ? fmtHM(ho.t) + ' 저장' : '') + '</div>'
          : '<div class="empty">' + (isToday ? '아직 인수인계 메모가 없어요.' : '이 날 인수인계 메모가 없어요.') + '</div>') +
        phHtml + '</div>';
    }
    /* 부담 없게 — 평소에는 한 줄로 접혀 있고, [적기]를 누를 때만 입력란이 열립니다 */
    if (!App.hoOpen) {
      return '<div class="card handover">' +
        '<button type="button" class="ho-collapsed" data-a="ho-toggle" aria-expanded="false">' +
          '<span class="ho-ico">📝</span>' +
          '<span class="ho-cv"><b>' + title + '</b>' + (ho && ho.v ? esc(ho.v) : '한 줄로 남겨 두세요') + '</span>' +
          '<span class="ho-cbtn">' + (ho && ho.v ? '고치기' : '적기') + '</span>' +
        '</button>' +
        (ho && ho.t ? '<div class="ho-time">마지막 저장 ' + fmtHM(ho.t) + '</div>' : '') +
        phHtml +
      '</div>';
    }
    return '<div class="card handover"><h3>📝 ' + title +
      '<button type="button" class="ho-close" data-a="ho-toggle" aria-expanded="true">접기</button></h3>' +
      '<input class="memo ho-inp" id="handover" type="text" maxlength="80" aria-label="오늘 인수인계" placeholder="예: 점심 식사 절반 드심, 컨디션 좋음" value="' + esc(App.hoDraft != null ? App.hoDraft : (ho && ho.v ? ho.v : '')) + '">' +
      '<div class="ho-chips">' +
        ['식사 잘하심', '식사 절반 드심', '컨디션 좋음', '잠 못 주무심', '배변 정상', '식사 거부'].map(function (c) {
          return '<button type="button" class="chipbtn" data-a="ho-chip" data-v="' + esc(c) + '">+ ' + esc(c) + '</button>';
        }).join('') +
      '</div>' +
      '<div class="ho-row"><button type="button" class="btn-ghost ho-save" data-a="handover-save">저장</button>' +
        '<span class="ho-saved">' + (ho && ho.t ? '마지막 저장 ' + fmtHM(ho.t) : '자녀 화면에 바로 보여요') + '</span></div>' +
      phHtml +
      '</div>';
  }

  /* v4.7 — 체험(데모) 화면: 자녀·요양보호사·어르신을 바로 바꿔 볼 수 있게 */
  function demoBar() {
    if (Sync.room !== DEMO_ROOM) return '';
    var roles = [['family', '👨‍👩‍👧 자녀'], ['caregiver', '👩‍⚕️ 요양보호사'], ['senior', '👴 어르신']];
    var html = '<div class="demo-bar"><div class="db-t">체험 화면 바꿔 보기</div><div class="db-tabs">';
    roles.forEach(function (r) {
      html += '<button type="button" class="' + (App.mode === r[0] ? 'on' : '') + '" data-a="demo-role" data-v="' + r[0] + '" aria-pressed="' + (App.mode === r[0] ? 'true' : 'false') + '">' + r[1] + '</button>';
    });
    return html + '</div></div>';
  }
  function demoBanner() {
    if (Sync.room !== DEMO_ROOM || App.demoBannerOff || App.mode !== 'family') return '';
    return '<div class="demo-note"><span>👀 지금은 <b>김순자 어르신 예시 화면</b>이에요 — 실제 기록이 아닙니다.</span>' +
      '<button type="button" class="dnb-x" data-a="demo-banner-off" aria-label="안내 닫기">✕</button></div>';
  }

  function renderCaregiver(st) {
    var day = App.tab === 'today' ? curDay() : dayKey();
    var html = topbar() + demoBar() + elderHead(st, '요양보호사 기록', day) + pauseBand(st) + targetBar(st) + thanksBanner(st) + roomQuickBar(st) + tabsBar() + bioTipBanner(st) + deviceGuideBanner(st);
    if (App.tab === 'stats') html += statsTab(st);
    else if (App.tab === 'sched') html += schedTab(st);
    else if (App.tab === 'settings') html += settingsTab(st);
    else html += dayNav() + caregiverToday(st);
    if (App.tab === 'settings') html += '<div class="disclaimer">' + DISCLAIMER + '</div>';   /* v7.0.3 자녀 화면(v6.5)처럼 면책 문구는 설정에만 */
    html += '<div class="footnote">' + (st.cfg.elder ? esc(whoOf(st)) + ' · ' : '성함 미입력 · ') + '방 ' + esc(Sync.room) + ' · ' + BUILD + '</div>';
    html += photoOverlay(st);
    return html;
  }

  function namePrompt(st) {
    if (st.cfg.elder) return '';
    /* v6.5 요양보호사는 성함을 바꾸지 않습니다 — 가족에게 알리는 한 줄만 */
    if (roleNow(st) === 'caregiver') return '';   /* v7.0.3 카드 대신 첫 방문 1회 스낵(cgFirstSnack) */
    /* v7.0.2 새 방 첫 화면('첫 할 일'이 떠 있을 때)은 한 줄로 — 약 칸이 첫 화면에 보이게 */
    if (App.tab === 'today' && firstDoShown(st)) {
      return '<div class="card name-card nc-line"><span>👋 어르신 <b>성함</b>을 적어 주세요</span>' +
        '<button type="button" class="btn-primary" data-a="goto-name">성함 적기</button></div>';
    }
    return '<div class="card name-card">' +
      '<h3>👋 어르신 성함을 적어 주세요</h3>' +
      '<div class="nc-sub">아직 이름이 없어서 화면·진료 요약서에 <b>성함이 빈칸</b>으로 나와요. 먼저 적어 주세요.</div>' +
      '<button class="btn-primary" data-a="goto-name">성함 적기</button>' +
    '</div>';
  }

  /* ---------------- v5.1 먹은 약 사진 ----------------
     설정(cfg.medPhoto)을 켠 화면에만 [📸 약 사진] 버튼을 보여 줍니다.
     사진은 복약 체크와 별개 op(slotphoto)로 저장 — 체크 전에 찍어도, 후에 찍어도 같은 끼니에 붙습니다.
     이미 찍은 사진은 설정을 꺼도 화면에서 계속 볼 수 있고, 누르면 크게 보기·지우기가 됩니다. */
  function medPhotoOn(st) { return !!(st && st.cfg && st.cfg.medPhoto); }
  function dayPhoto(d, sid) { return (d && d.photos && d.photos[sid]) || null; }
  function phThumbBtn(day, sid, p, cls) {
    return '<button type="button" class="' + (cls || 'ph-thumb') + '" data-a="photo-view" data-day="' + esc(day) + '" data-slot="' + esc(sid) + '" aria-label="' + esc(slotLabel(sid)) + ' 약 사진 크게 보기">' +
      '<img src="' + esc(p.ph) + '" alt="' + esc(slotLabel(sid)) + ' 약 사진"></button>';
  }
  function phCapLabel(day, sid, txt) {
    return '<button type="button" class="ph-cap" data-a="photo-take" data-day="' + esc(day) + '" data-slot="' + esc(sid) + '" aria-label="' + esc(slotLabel(sid)) + ' 약 사진 찍기">' +
      '<span class="phc-ico" aria-hidden="true">📸</span>' +
      '<span class="phc-t">' + esc(txt || '약 사진') + '</span>' +
    '</button>';
  }

  /* v5.4 카메라에서 돌아올 때 사진이 앱으로 넘어오지 않던 문제 —
     예전에는 복약 칸마다 <input type="file">을 그려 두어서, 카메라를 다녀오는 사이
     visibilitychange → 다시 그리기가 일어나면 입력칸이 새것으로 바뀌며 고른 사진이 사라졌습니다.
     이제 화면 밖에 입력칸을 **한 번만** 만들어 두고, 누른 칸(날짜·끼니)만 기억합니다. */
  function slotPhotoInput() {
    var el = document.getElementById('globalSlotPhotoInput');
    if (el) return el;
    el = document.createElement('input');
    el.type = 'file';
    el.id = 'globalSlotPhotoInput';
    el.setAttribute('accept', 'image/*');
    el.setAttribute('capture', 'environment');
    el.setAttribute('aria-hidden', 'true');
    el.tabIndex = -1;
    /* display:none 은 일부 안드로이드 웹뷰에서 click() 이 막혀 화면 밖으로 둡니다 */
    el.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
    (document.body || document.documentElement).appendChild(el);
    return el;
  }
  /* 고른 칸을 너무 오래 들고 있지 않습니다 (카메라를 취소하고 잊어버린 경우) */
  function slotPhotoPending() {
    var p = App.pendingSlotPhoto;
    if (!p || !p.slot) return null;
    /* v5.5 2분 → 10분: 카메라 앱에서 천천히 찍고 돌아와도 사진이 버려지지 않게 */
    if (p.at && Date.now() - p.at > 600000) { App.pendingSlotPhoto = null; return null; }
    return p;
  }
  /* v5.4 안드로이드 카메라·갤러리가 file.type 을 비우거나 octet-stream 으로 주는 경우가 있어
     형식이 확실히 이미지가 아니라고 나올 때만 막고, 모를 때는 실제로 열리는지(compressPhoto)에 맡깁니다. */
  function isImageFile(file) {
    var t = String((file && file.type) || '').toLowerCase();
    if (t.indexOf('image/') === 0) return true;
    if (t && t !== 'application/octet-stream') return false;   /* 동영상·문서 등 확실히 다른 형식 */
    var n = String((file && file.name) || '');
    if (!n) return true;
    if (/\.(jpe?g|png|gif|webp|bmp|heic|heif|avif)$/i.test(n)) return true;
    return !/\.[a-z0-9]{2,5}$/i.test(n);   /* 확장자가 없으면 열어 보고 판단 */
  }
  function photoOverlay(st) {
    var pv = App.photoView;
    if (!pv) return '';
    var dy = st.days[pv.day] || emptyDay();
    var rec = dayPhoto(dy, pv.slot);
    if (!rec) return '';
    var byTxt = rec.by ? roleName(rec.by) : '';
    return '<div class="phm" role="dialog" aria-modal="true" aria-label="' + esc(slotLabel(pv.slot)) + ' 약 사진">' +
      '<div class="phm-top"><b>' + esc(fmtShort(pv.day)) + ' ' + esc(slotLabel(pv.slot)) + ' 약 사진</b>' +
        '<button type="button" class="phm-x" data-a="photo-close" aria-label="닫기">✕</button></div>' +
      '<img class="phm-img" src="' + esc(rec.ph) + '" alt="' + esc(slotLabel(pv.slot)) + ' 약 사진">' +
      '<div class="phm-meta">' + (rec.t ? fmtHM(rec.t) : '') + (byTxt ? ' · ' + esc(byTxt) : '') + '</div>' +
      '<div class="phm-btns">' +
        '<button type="button" class="btn-ghost" data-a="photo-close">닫기</button>' +
        (App.photoDelArm
          ? '<button type="button" class="btn-danger" data-a="photo-del">한 번 더 누르면 지워져요</button>'
          : '<button type="button" class="btn-ghost ph-del" data-a="photo-del">사진 지우기</button>') +
      '</div></div>';
  }

  /* v4.7 — 스크롤해도 위에 붙는 오늘 진행 미니 바 */
  function doseSticky(st, day, slots, doneN) {
    if (day !== dayKey() || !slots.length) return '';
    var d = st.days[day] || emptyDay();
    /* v5.8 밤에도 '다음 점심 12:30'처럼 지난 약이 '다음'으로 보이던 것 —
       시각이 지난 미기록은 '놓침 N', 다음은 아직 시각이 안 온 약 */
    var nowM = nowMins();
    var open = slots.filter(function (s) { return !d.slots[s.id]; });
    /* 배지와 같은 기준 — 막 시각이 된 약은 '지금', 지난 약만 '놓침' */
    var late = open.filter(function (s) { return slotState(st.cfg, s.id).cls === 'late' && !slotBeforeRoom(st, s.id); });   /* v6.5 자녀 T42 */
    var next = open.filter(function (s) { return slotStartMin(st.cfg, s.id) > nowM; })[0];
    /* v6.2 '못 먹음'이 섞였으면 '다 드셨어요' 대신 기록을 마쳤다고만 알림 */
    var skipN = slots.filter(function (s) { return d.slots[s.id] && d.slots[s.id].skip; }).length;
    var tail = !open.length ? (skipN ? '기록을 마쳤어요 (못 드신 약 ' + skipN + '번)' : '다 드셨어요')
      : (late.length ? '<em class="ds-late">놓침 ' + late.length + '</em>' : '') +
        (next ? (late.length ? ' · ' : '') + '다음 ' + next.ico + ' ' + next.label + ' ' + slotClock(st.cfg, next.id) : '');
    return '<div class="dose-sticky" role="status">' +
      '<b>오늘 약</b>' +
      '<span>' + doneN + '/' + slots.length + ' · ' + tail + '</span>' +
    '</div>';
  }

  /* v4.7 — 요양보호사 첫 화면: 탭 바로 아래에 복약 버튼부터 (방문마다 2초 컷) */
  function caregiverDose(st, day) {
    var isToday = day === dayKey();
    var d = st.days[day] || emptyDay();
    var cfg = st.cfg;
    var slots = activeSlots(cfg, day);
    var doneN = slots.filter(function (s) { return d.slots[s.id] && !d.slots[s.id].skip; }).length;
    var pc = pouchCfg(st);
    var html = doseSticky(st, day, slots, doneN);
    html += '<section class="sec sec-dose">';
    if (!isToday) {
      html += '<h2 class="sec-title">' + fmtShort(day) + ' 약 드셨어요?<span class="count">' + doneN + '/' + slots.length + '</span></h2>';
    } else {
      html += '<h2 class="sr-only">오늘 복약</h2>';   /* v6.5 화면 읽기용 제목 (보이지 않음) */
    }
    if (!slots.length) {
      if (pausedOn(cfg, day)) html += pauseScreen(st, day, 'care');
      else if (rxStopOf(cfg) && String(day) >= rxStopOf(cfg)) {
        /* v6.5 가족이 복약을 중단한 방 — '설정에서 켜라'가 아니라 약을 드리지 말라고 분명히 */
        html += '<div class="card rx-stop-card"><h3>⏸ 복약을 중단했어요</h3>' +
          '<div class="rac-s">가족이 <b>' + fmtShort(rxStopOf(cfg)) + '</b>부터 복약을 중단했어요. <b>정해진 약은 드리지 마세요.</b></div>' +
          '<div class="footnote" style="text-align:left">새 처방을 받았다면 가족이 [다시 시작]을 눌러야 칸이 다시 생겨요.</div>' +
          (roleNow(st) === 'caregiver' ? '<div class="btn-row"><button type="button" class="btn-ghost" data-a="ask-family-note" data-v="stop">가족에게 확인 부탁하기</button></div>' : '') +
        '</div>';
      }
      else html += '<div class="card"><div class="empty">' + (roleNow(st) === 'family' ? '[⚙️ 설정]에서 복약 시간을 켜 주세요.' : '아직 복약 시간이 없어요 — 가족이 설정에서 켜면 여기에 보여요.') + '</div></div>';
    } else {
      if (pc.on && isToday) html += pouchHero(st);
      /* v7.0 첫 1회 안내 — 이 기기에서 아직 한 번도 체크하지 않았을 때만 (체크하거나 [알겠어요]면 사라짐) */
      /* v7.0.3 타일 위 한 줄 하나로 — 동의 전이면 '함께 봐요 [자세히]', 동의 후 첫 사용이면 '누르세요 [알겠어요]' */
      var cgHint = isToday && roleNow(st) === 'caregiver' && !viewOnly(st);
      var csNeed = cgHint && Sync.room !== DEMO_ROOM && !consentOk(Sync.room);
      var hintShown = csNeed || (cgHint && doneN < slots.length && lsGet(devKey('tilehint')) !== '1');   /* 아래 '한 번 더 누르면 취소' 안내와 겹치지 않게 */
      if (csNeed) {
        html += '<div class="tile-hint" role="note"><span>👆 드린 칸을 <b>한 번</b> 누르세요 · <b>가족과 함께</b> 봐요</span>' +
          '<button type="button" class="btn-ghost" data-a="cgcs-more">자세히</button></div>';
      } else if (cgHint && doneN < slots.length && lsGet(devKey('tilehint')) !== '1') {
        html += '<div class="tile-hint" role="note"><span>👆 드린 약 칸을 <b>한 번</b> 누르세요 · 다시 누르면 취소</span>' +
          '<button type="button" class="btn-ghost" data-a="tilehint-ok">알겠어요</button></div>';
      }
      /* v7.0.7 지금 시각 기준 다음 복용 약을 맨 위로 — 밤 9시에 지난 점심약 대신 지금 드실 약이 먼저 (칸·기록·취소는 그대로) */
      var ordC = doseOrderNow(slots, cfg, day, d);
      /* v7.1.0 아직 기록이 없는 칸에도 오늘 예정 약포지 번호 — '예정 19:00' 앞에 09/60 */
      var pcC = pouchCfg(st);
      var planC = (isToday && pcC.on) ? pouchPlanToday(st) : {};
      html += '<div class="grid2">';
      ordC.list.forEach(function (s) {
        var rec = d.slots[s.id];
        var meal = cfg.slots[s.id].meal;
        var isNowTop = ordC.moved === s.id;   /* 맨 위로 올린 칸 — 왜 순서가 다른지 타일에서 알 수 있게 */
        var stq = (!rec && isToday) ? slotState(cfg, s.id) : null;
        /* v6.5 사유는 사람이 적은 글 — 반드시 esc (가짜 링크·버튼이 그려지지 않게) · 누가 남겼는지도 함께 */
        var doneTxt = rec
          ? (rec.skip
            ? '못 드심' + (rec.reason ? ' · ' + esc(rec.reason) : '') + (rec.by ? ' · ' + roleName(rec.by) : '')
            : (rec.bf ? '보완 기록' : (rec.p ? '<span class="dp">' + pouchShort(rec.p, rec.pt || pc.total) + '</span> · ' + fmtHM(rec.t) : fmtHM(rec.t) + ' 완료')))
          : (isToday && planC[s.id]
            ? '<span class="dp">' + pouchShort(planC[s.id], pc.total) + '</span> · ' + (stq ? stq.text : '체크 전')
            : (stq ? stq.text : (isToday ? '체크 전' : '눌러서 보완')));
        var phRec = dayPhoto(d, s.id);
        var phOn = medPhotoOn(st);
        html += '<div class="dose-cell">';
        html += '<button class="dose' + (rec ? (rec.skip ? ' skip' : ' done') : '') + (rec && rec.bf ? ' bf' : '') + (stq && stq.cls ? ' ' + stq.cls : '') +
          '" data-a="slot" data-v="' + s.id + '" aria-pressed="' + (rec ? 'true' : 'false') + '" aria-label="' + s.label + (s.meal && meal ? ' ' + esc(meal) : '') + '약, ' + doneTxt.replace(/<[^>]+>/g, '').replace(/"/g, '') + (rec && !rec.skip ? ', 두 번 누르면 취소' : (!rec ? ', 눌러서 체크' : '')) + '">' +
          (isNowTop ? '<span class="dose-nx">' + doseNowLabel(cfg, s.id) + '</span>' : '') +
          '<span class="dose-ico" aria-hidden="true">' + s.ico + '</span>' +
          '<span class="dose-lab">' + s.label + '</span>' +
          (s.meal && meal ? '<span class="meal">' + esc(meal) + '</span>' : '') +
          (cycleLabel(cfg, s.id) ? '<span class="cyc">' + cycleLabel(cfg, s.id) + '</span>' : '') +
          '<span class="dose-st">' + doneTxt + '</span>' +
          /* v7.0 요양보호사 첫날 — 어디를 눌러야 '드렸어요'가 되는지 타일에 동작어로 (지남 표시와 따로) */
          (!rec && isToday && !viewOnly(st) ? '<span class="dose-hint" aria-hidden="true">눌러서 체크 ✓</span>' : '') +
          (rec && rec.cf ? '<span class="dose-cf">동시 기록</span>' : '') +
          (rec && rec.ed ? '<span class="dose-cf edit">수정됨</span>' : '') +
          (rec && !rec.skip && rec.early ? '<span class="dose-cf early">이른 복용</span>' : '') +   /* v7.0.3 P1-2 */
          (rec && !rec.skip && rec.em ? '<span class="dose-cf em">빈속에 드심</span>' : '') +       /* v7.0.3 P2-b */
          (rec && slotFailed(day, s.id) ? '<span class="dose-fail">⚠️ 가족에게 안 감</span>' : '') +
        '</button>';
        /* v5.1 켰을 때만 사진 버튼 — 찍은 사진이 있으면 언제나 썸네일(크게 보기) */
        if (phOn || phRec) {
          html += '<div class="dose-ph">' + (phRec ? phThumbBtn(day, s.id, phRec, 'dose-ph-th') : '') +
            (phOn ? phCapLabel(day, s.id, phRec ? '다시' : '약 사진') : '') + '</div>';
        }
        html += '</div>';
      });
      html += '</div>';
      html += cgSkipPanel(st, day, slots, d);
      if (isToday && slots.length && doneN === slots.length) html += allDoneBanner(st, d);
      if (isToday) html += pouchGuide(st, d, slots);
      if (isToday && pc.on) html += pouchSafeNote();
      if (isToday && !hintShown) html += '<div class="footnote sec-dose-tip">완료된 약은 <b>한 번 더</b> 눌러야 취소돼요 (장갑 낀 손·오터치 방지).</div>';
      if (!isToday) html += '<div class="footnote" style="text-align:left">' + fmtDay(day) + ' 기록을 보완 중이에요. 눌러서 체크·취소할 수 있습니다.</div>';
    }
    return html + '</section>';
  }

  /* v6.5 서버가 거절한 복약 기록 — 칸에 '가족에게 안 감'을 붙이기 위해 */
  function slotFailed(day, slotId) {
    var hit = false;
    Sync.failed.forEach(function (o) { if (o && o.k === 'slot' && o.date === day && o.slot === slotId && o.v) hit = true; });
    return hit;
  }
  /* v6.5 거절된 기록이 있으면 오늘 화면 맨 위에 — 설정 맨 아래까지 내려가야 보이던 문제 */
  function failBand(st) {
    var fn = Sync.failedCount();
    /* v6.7.2 보기 전용 화면 — 서버가 원래 받지 않는 동의·열람 기록이 '전달 안 된 기록'으로
       보이면 새로 링크를 받은 형제·자매가 자기 기록이 안 갔다고 오해합니다. */
    if (!fn || viewOnly(st)) return '';
    var why = {}, expired = false;
    Sync.failed.forEach(function (o) { why[failReason(o._code)] = 1; if (String(o._code) === '42501') expired = true; });
    return '<div class="fail-band" role="alert">' +
      '<div class="fb-t"><b>⚠️ 가족에게 전달 안 된 기록 ' + fn + '건</b>' +
        '<small>이 폰에만 남아 있어요 · ' + esc(Object.keys(why).join(', ')) + (expired ? ' — 가족에게 새 링크를 받아 주세요' : '') + '</small></div>' +
      '<div class="fb-btns">' + (viewOnly(st) ? '' : '<button type="button" class="fb-b" data-a="failed-retry">다시 보내기</button>') +
        '<button type="button" class="fb-b" data-a="failed-more">자세히</button></div>' +
    '</div>';
  }
  /* v6.5 요양보호사 '못 드심' — 어느 약인지 고르고 이유 하나를 누르면 기록됩니다 */
  var CG_SKIP_WHY = ['거부하심', '구토·속 불편', '주무심', '식사 못 하심', '약이 없음', '병원·외출'];
  function cgSkipPanel(st, day, slots, d) {
    if (App.mode !== 'caregiver' || viewOnly(st)) return '';
    var cand = slots.filter(function (s) { return !d.slots[s.id]; });
    var open = App.cgSkip && App.cgSkip.day === day;
    if (!open) {
      if (!cand.length) return '';
      return '<button type="button" class="cg-skip-open" data-a="cg-skip-open">✕ 못 드신 약 기록 <small>거부·구토</small></button>';
    }
    var sel = App.cgSkip.slot;
    if (!sel && cand.length === 1) sel = cand[0].id;
    var html = '<div class="card cg-skip"><h3>✕ 못 드신 약 기록<button type="button" class="ho-close" data-a="cg-skip-close">닫기</button></h3>';
    if (!cand.length) return html + '<div class="empty">기록 전인 약이 없어요.</div></div>';
    html += '<div class="cgs-q">어느 약인가요?</div><div class="chips cgs-slots">' + cand.map(function (s) {
      return '<button type="button" class="chipbtn' + (sel === s.id ? ' on' : '') + '" data-a="cg-skip-slot" data-v="' + s.id + '" aria-pressed="' + (sel === s.id ? 'true' : 'false') + '">' + s.ico + ' ' + s.label + '</button>';
    }).join('') + '</div>';
    html += '<div class="cgs-q">이유를 눌러 주세요</div><div class="cgs-why">' + CG_SKIP_WHY.map(function (r) {
      return '<button type="button" class="cgs-b" data-a="cg-skip-reason" data-v="' + esc(r) + '"' + (sel ? '' : ' disabled') + '>' + esc(r) + '</button>';
    }).join('') + '</div>';
    return html + '<div class="footnote" style="text-align:left">가족 화면에 바로 보여요. 드시지 않았으니 복약 완료로 세지 않아요.</div></div>';
  }

  /* v4.9 오늘 약을 다 챙겼을 때 — 따뜻한 완료 배너 + 인수인계 한 줄로 이어지기 */
  function allDoneBanner(st, d) {
    var ho = d && d.handover && d.handover.v;
    return '<div class="all-done">' +
      '<div class="ad-ico">🌿</div>' +
      '<div class="ad-t"><b>오늘 약 모두 챙겼어요!</b><span>' + (ho ? '인수인계: ' + esc(ho) : '마지막으로 한 줄만 남겨 두면 자녀가 안심해요') + '</span></div>' +
      '<button type="button" class="ad-b" data-a="ho-open">' + (ho ? '고치기' : '한 줄 남기기') + '</button>' +
    '</div>';
  }
  /* v4.9 약포지 번호가 안 맞을 때 — 현장에서 바로 푸는 세 가지 길 */
  function pouchGuide(st, d, slots) {
    var pc = pouchCfg(st);
    if (!pc.on) return '';
    var pending = slots.filter(function (s) { return !d.slots[s.id]; });
    if (!pending.length) return '';
    return '<details class="pouch-guide">' +
      '<summary>🔢 약포지 번호가 안 맞나요?</summary>' +
      '<div class="pg-body">' +
        '<div class="pg-q">약봉투와 화면의 번호가 다를 때, 맞는 경우를 골라 주세요.</div>' +
        /* v6.5 C1-13 아직 체크가 없으면 '한 칸 앞으로'는 할 수 없어 숨김 */
        (pouchTrack(st).max > 0 ? '<button type="button" class="pg-b" data-a="pouch-prev"><b>어제 남은 약포지예요</b><span>화면 번호를 한 칸 앞으로 (어제 약포지로)</span></button>' : '') +
        '<button type="button" class="pg-b" data-a="pouch-new-sheet"><b>처방이 바뀌었어요</b><span>01번부터 새 약봉투로 시작</span></button>' +
        '<button type="button" class="pg-b" data-a="pouch-fix"><b>직접 번호를 맞출게요</b><span>약봉투에 인쇄된 번호로 바로 맞추기</span></button>' +
      '</div>' +
    '</details>';
  }

  /* 요양보호사: 오늘 체크 탭 (v4.7: 복약 버튼 최상단 · 날짜 이동 한 줄) */
  function caregiverToday(st) {
    var day = curDay();
    var isToday = day === dayKey();
    var d = st.days[day] || emptyDay();
    var cfg = st.cfg;
    var prns = (cfg.prn || []).filter(function (p) { return p.on; });
    var dayTasks = schedForDay(st, day);

    /* v7.0.3 요양보호사 첫 화면 안내는 카톡 띠 + 타일 위 한 줄(.tile-hint)만 — 동의 한 줄·'칸을 누르세요'는
       .tile-hint 한 줄로 합치고, '성함 미입력'은 첫 방문 1회 스낵으로 (글씨 200%에서 4겹이 타일을 1,600px 아래로 밀었음) */
    var html = failBand(st);
    html += caregiverDose(st, day);
    /* v5.9 약이 7일분 이하로 남으면 현장에서 바로 약국에 전화할 수 있게 */
    html += refillCallout(st);
    html += rxSoonCallout(st);
    html += rxAskBanner(st, 'care');
    html += quietDigestCard(st);
    /* v6.6 작심 1차 6 — 맨 위 복약 버튼·약포지 카드와 같은 숫자를 세 번 보이지 않게, 오늘은 접어 둡니다(혈압·일정은 펼치면) */
    html += isToday
      ? '<details class="tsum-fold"><summary>📋 오늘 상태 · 혈압 · 일정</summary>' + todayStrip(st, day) + '</details>'
      : todayStrip(st, day);
    /* v6.6 작심 1차 9 — 아직 안 드신 칸이 있으면 '🔢 약포지 번호가 안 맞나요?' 안에 [직접 번호를 맞출게요]가 있어 따로 버튼을 두지 않음 */
    var cgPend = isToday && activeSlots(cfg, day).some(function (s) { return !d.slots[s.id]; });
    if (!cgPend) html += pouchFixRow(st);
    /* v3.6 오늘의 인수인계 — 화면 위쪽에서 한 줄로 남깁니다 */
    html += handoverCard(st, day, true);
    /* v5.9 근무 일지 (센터 공유용 · 인쇄/표 저장) */
    html += '<div class="wl-cta"><button type="button" class="btn-ghost" data-a="worklog">' + svgIco('doc') + ' 근무 일지 · 센터 공유용</button></div>';

    html += quickVitals(st, day);
    html += medTakeSection(st, day);

    if (prns.length) {
      html += '<section class="sec"><h2 class="sec-title">필요할 때만 드시는 약</h2>';
      prns.forEach(function (p) {
        var rec = d.prn[p.id] || { n: 0, t: null };
        html += '<div class="prn-row">' +
          '<button class="prn' + (rec.n ? ' has' : '') + '" data-a="prn" data-v="' + esc(p.id) + '">' +
            '<span class="prn-lab">' + esc(p.ico || '💊') + ' ' + esc(p.label) + '</span>' +
            '<span class="prn-n">' + (rec.n ? (isToday ? '오늘 ' : fmtShort(day) + ' ') + rec.n + '회 · ' + fmtHM(rec.t) : (isToday ? '오늘' : fmtShort(day)) + ' 0회') + '</span>' +
          '</button>' +
          (rec.n ? '<button class="prn-undo" data-a="prnundo" data-v="' + esc(p.id) + '" aria-label="' + esc(p.label) + ' 기록 취소">↺</button>' : '') +
        '</div>';
      });
      html += '</section>';
    }

    if (cfg.caution) {
      html += '<div class="caution"><b>💊 복약 주의사항</b><span>' + esc(cfg.caution) + '</span></div>';
    }

    /* 컨디션 */
    var moodV = d.mood ? d.mood.v : '';
    html += '<section class="sec">' +
      '<h2 class="sec-title">' + (isToday ? '오늘 컨디션' : fmtShort(day) + ' 컨디션') + '</h2>' +
      '<div class="grid3">';
    MOODS.forEach(function (m) {
      html += '<button class="mood' + (moodV === m.v ? ' on' : '') + '" data-a="mood" data-v="' + m.v + '" aria-pressed="' + (moodV === m.v ? 'true' : 'false') + '">' +
        '<span class="m-ico">' + m.ico + '</span><span>' + m.label + '</span></button>';
    });
    html += '</div>';
    html += '<div class="chips" style="margin-top:12px">';
    CHIP_DEF.forEach(function (c) {
      var on = (d.chips || []).indexOf(c) >= 0;
      html += '<button class="chipbtn' + (on ? ' on' : '') + '" data-a="chip" data-v="' + esc(c) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(c) + '</button>';
    });
    html += '</div>';
    html += '<input class="memo" id="memo" type="text" maxlength="80" aria-label="오늘 컨디션 메모" placeholder="컨디션 메모 (선택 · 근무 일지에도 남아요)" value="' + esc(d.memo || '') + '">';
    html += '</section>';

    /* 일정 완료 체크 */
    if (dayTasks.length) {
      html += '<section class="sec"><h2 class="sec-title">' + (isToday ? '오늘 일정' : fmtShort(day) + ' 일정') + '</h2>';
      dayTasks.forEach(function (s) {
        var done = !!d.tasks[s.id];
        html += '<button class="task' + (done ? ' done' : '') + '" data-a="task" data-v="' + esc(s.id) + '" aria-pressed="' + (done ? 'true' : 'false') + '">' +
          '<span>' + schedIco(s.type) + ' ' + esc(s.title) + ' ' + (done ? '완료' : '완료 체크') + '</span>' +
          '<span class="t-st">' + esc(s.time || '') + (done ? ' 완료' : '') + '</span>' +
        '</button>';
      });
      html += '</section>';
    }
    return html;
  }

  /* ---- v4.4 어르신 스스로 관리 (부부·혼자 관리) — v4.5 일정 추가 ----
     selfcare: { bp: 혈압 일지, glu: 혈당 일지, pouch: 약 번호(약포지) 입력,
                 schedule: 📅 일정·병원 예약 } — 기본은 모두 꺼짐.
     v4.3까지는 혈압·혈당 버튼이 vitals.seniorBtn 하나였으므로, 새 설정이 없는 방은 그 값을 이어받습니다. */
  function selfcareCfg(cfg) {
    var c = cfg || {};
    var s = Object.assign({}, DEFAULT_CONFIG.selfcare, c.selfcare || {});
    if (!s.at && c.vitals && c.vitals.on && c.vitals.seniorBtn) { s.bp = true; s.glu = true; }
    return { bp: !!s.bp, glu: !!s.glu, pouch: !!s.pouch, schedule: !!s.schedule };
  }

  /* 어르신 화면 — 켰을 때만 나오는 혈압·혈당 입력 줄 (오늘 기록 + 입력 버튼) */
  function seniorCareRows(st, sc) {
    if (!sc.bp && !sc.glu) return '';
    var recs = vitalRecsOfDay(st, dayKey());
    var html = '<div class="sr-care">';
    [{ k: 'bp', ico: '🩺', t: '혈압' }, { k: 'glu', ico: '🩸', t: '혈당' }].forEach(function (o) {
      if (!sc[o.k]) return;
      var mine = recs.filter(function (x) { return x.kind === o.k; });
      var last = mine[0];
      html += '<div class="sr-care-row">' +
        '<span class="scr-ico">' + o.ico + '</span>' +
        '<span class="scr-txt">' +
          '<b>' + o.t + (last ? ' <span class="scr-val">' + esc(vitalText(last)) + '</span>' : '') + '</b>' +
          '<small>' + (last
            ? '오늘 ' + fmtHM(last.t) + (mine.length > 1 ? ' · ' + mine.length + '번' : '')
            : '오늘 기록 없음') + '</small>' +
        '</span>' +
        '<button type="button" class="scr-btn" data-a="vital-new" data-v="' + o.k + '">' + o.ico + ' ' + o.t + ' 입력</button>' +
      '</div>';
    });
    /* v4.5 — 적은 기록이 1달 그래프·통계로 이어지는 길 (기록·통계와 같은 자료) */
    html += '<button type="button" class="sr-stats-btn" data-a="sr-stats">📊 1달 기록·통계 보기</button>';
    return html + '</div>';
  }

  /* ---- v4.5 어르신 1달 기록·통계 ----
     기록·통계(자녀·요양보호사 화면)와 같은 자료·같은 계산·같은 그래프(vtBadges·vtBpBlock·vtGluBlock)를
     그대로 씁니다. 어르신이 적은 기록과 가족·요양보호사가 적은 기록이 한 목록에 함께 나옵니다.
     기록을 꾹 누르거나 ✏️ 를 누르면 v4.3 수정·삭제 시트가 그대로 열립니다. */
  function srVitalRecs(st) {
    var recs = { bp: [], glu: [] };
    (st.vitals || []).forEach(function (x) {
      if (x.kind === 'bp' && isFinite(+x.sys) && isFinite(+x.dia)) recs.bp.push(x);
      else if (x.kind === 'glu' && isFinite(+x.val)) recs.glu.push(x);
    });
    var byT = function (a, b) { return (a.t || 0) - (b.t || 0); };
    recs.bp.sort(byT);
    recs.glu.sort(byT);
    return recs;
  }

  function renderSeniorStats(st) {
    var sc = selfcareCfg(st.cfg);
    var mode = App.srStats && App.srStats.mode === 'month' ? 'month' : 'day';
    var all = srVitalRecs(st);
    var from = dayStamp(addDays(dayKey(), -29), 0, 0);
    var recent = {
      bp: all.bp.filter(function (x) { return (x.t || 0) >= from; }),
      glu: all.glu.filter(function (x) { return (x.t || 0) >= from; })
    };
    var list = recent.bp.concat(recent.glu).sort(function (a, b) { return (b.t || 0) - (a.t || 0); });
    var view = mode === 'month' ? all : recent;
    var html = '<div class="srm sr-stats" role="dialog" aria-modal="true" aria-label="1달 기록·통계">' +
      '<div class="srm-head"><b>📊 1달 기록·통계</b>' +
        '<button type="button" class="srm-x" data-a="sr-stats-close" aria-label="닫기">✕</button></div>' +
      '<div class="sr-stats-sub">' + esc(whoOf(st)) + ' · 최근 30일 <b>' + list.length + '건</b></div>' +
      '<div class="vt-seg" role="group" aria-label="추이 보기 전환">' +
        [['day', '최근 30일'], ['month', '월별 평균']].map(function (x) {
          return '<button type="button" data-a="sr-stats-mode" data-v="' + x[0] + '" class="' + (mode === x[0] ? 'on' : '') + '" aria-pressed="' + (mode === x[0] ? 'true' : 'false') + '">' + x[1] + '</button>';
        }).join('') + '</div>';
    if (!view.bp.length && !view.glu.length) {
      html += '<div class="srm-empty">' + (mode === 'month' ? '아직 기록이 없어요.' : '최근 30일 기록이 없어요.') +
        /* v6.5 어르신 8-15 둘 다 켜져 있으면 둘 다 */
        '<br>' + (sc.bp && sc.glu ? '🩺 혈압·🩸 혈당' : sc.bp ? '🩺 혈압' : '🩸 혈당') + '을 적으면 여기에 그래프가 그려져요.</div>';
    } else {
      html += vtBadges(all);
      if (view.bp.length) html += vtBpBlock(view.bp, mode, 30);
      if (view.glu.length) html += vtGluBlock(view.glu, mode, 30);
      html += '<div class="footnote" style="text-align:left;margin-top:10px">진료 때 의료진과 함께 보세요.</div>';   /* v6.5 어르신 2-19 한 줄만 */
    }
    if (list.length) {
      html += '<div class="sr-stats-h">📋 기록 <small>✏️ 를 누르면 고치거나 지울 수 있어요</small></div>' +
        vitalListHTML(list);
    }
    html += '<button type="button" class="srm-back" data-a="sr-stats-close">닫기</button>';
    return html + '</div>';
  }

  /* ---- v4.5 어르신 화면 — 다가오는 일정 (selfcare.schedule 을 켰을 때만) ----
     어르신이 직접 일정을 넣고, 카드를 꾹 누르거나 ✏️ 로 고치고 지웁니다.
     일정 자료는 가족·요양보호사 화면의 [📅 일정]과 같은 st.sched 하나입니다. */
  function seniorScheduleSection(st) {
    var today = dayKey();
    /* v6.5 어르신 4-11 — 매주·매월 반복 일정은 오늘부터 30일 안의 다음 날짜로 넣습니다 */
    var list = [];
    (st.sched || []).forEach(function (s) {
      if (!s || !s.date) return;
      if (schedRepOf(s) === 'none') { if (s.date >= today) list.push(s); return; }
      for (var i = 0; i <= 30; i++) {
        var dk = addDays(today, i);
        if (schedOccursOn(s, dk)) { list.push(dk === s.date ? s : Object.assign({}, s, { date: dk })); return; }
      }
    });
    list.sort(function (a, b) { return (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')); });
    var html = '<div class="sr-sched">' +
      '<div class="sr-sched-h"><span>📅 다가오는 일정</span>' + (list.length ? '<b>' + list.length + '개</b>' : '') + '</div>';
    if (!list.length) {
      html += '<div class="sr-sched-empty">아직 잡힌 일정이 없어요.<br>병원 갈 날이 있으면 아래 버튼으로 넣어 두세요.</div>';
    } else {
      list.slice(0, 4).forEach(function (s) {
        var d = parseDay(s.date);
        /* v6.5 어르신 8-14 — 오늘·내일이 아니면 며칠 뒤인지도 */
        var dLeft = Math.round((d.getTime() - parseDay(today).getTime()) / 864e5);
        var when = s.date === today ? '오늘' : s.date === addDays(today, 1) ? '내일'
          : fmtShort(s.date) + ' (' + DOW[d.getDay()] + ') · ' + dLeft + '일 뒤';
        html += '<div class="sr-sched-item" data-sched="' + esc(s.id) + '">' +
          '<span class="ssi-ico">' + schedIco(s.type) + '</span>' +
          '<span class="ssi-txt"><b>' + esc(s.title) + '</b>' +
            '<small>' + esc(when) + (s.time ? ' · ' + esc(s.time) : '') + '</small></span>' +
          '<button type="button" class="ssi-edit" data-a="sched-edit" data-v="' + esc(s.id) + '" aria-label="' + esc(s.title) + ' 일정 수정·삭제">✏️</button>' +
        '</div>';
      });
      if (list.length > 4) html += '<div class="sr-sched-more">외 ' + (list.length - 4) + '개 일정이 더 있어요</div>';
    }
    html += '<button type="button" class="sr-sched-add" data-a="sched-new">📅 일정 추가 · 관리</button>' +
      (list.length ? '<div class="sr-sched-tip">✏️ 를 누르면 고치거나 지울 수 있어요.</div>' : '') +   /* v6.5 어르신 2-20 */
    '</div>';
    return html;
  }

  /* ---- 어르신 초간단 화면 (mode=senior) ---- */
  /* ---- v6.5 어르신 화면 도우미 ---- */
  /* 7-01·7-02 — 어르신이 누른 기록만 셉니다 (열쇠 발급 같은 설정 저장은 빼고) */
  var SR_REC_K = { slot: 1, medtake: 1, vital: 1, slotphoto: 1, prn: 1 };
  function srPendingRecs() {
    var n = 0;
    Sync.queue.forEach(function (o) { if (o && SR_REC_K[o.k]) n++; });
    return n;
  }
  /* 2-15·7-03·7-05·7-07·7-10 — 건수·[지금 보내기] 없이 한 줄, 빨강 대신 차분한 색 (자동으로 다시 보냅니다) */
  function srNetBanner() {
    if (App.netOff) return '';
    var q = srPendingRecs();
    if (!navigator.onLine) {
      return '<div class="netbar sr-net" role="status"><span>📴 인터넷이 끊겼어요 · 기록은 이 폰에 안전해요</span></div>';
    }
    if (!q) return '';
    return '<div class="netbar sr-net" role="status"><span>' + (Sync.status === 'local'
      ? '⏳ 잠시 연결이 안 돼요 · 기록은 이 폰에 있어요'
      : '⏳ 가족에게 보내는 중이에요') + '</span></div>';
  }
  /* 7-08 — 서버가 받지 않은 기록이 있으면 어르신 화면에도 남겨 둡니다 */
  function srFailBand(st) {
    if (!Sync.failedCount() || viewOnly(st)) return '';
    return '<div class="netbar sr-net sr-fail" role="alert"><span>⚠️ 가족에게 안 간 기록이 있어요 · 가족에게 알려 주세요</span>' +
      '<button type="button" class="nb-b" data-a="failed-retry">다시 보내기</button></div>';
  }
  /* 10-09 — 다른 사람이 적은 기록이면 누가 적었는지 */
  function srByNote(rec) {
    var b = rec && rec.by;
    if (!b || b === 'senior') return '';
    return ' · ' + (b === 'caregiver' ? '요양보호사' : '가족') + '가 기록';
  }
  /* 4-21 — 약국 번호가 있으면 그 자리에서 전화 */
  function srPharmTel(st) {
    var ph = (st.cfg && st.cfg.pharmacy) || {};
    var tel = String(ph.phone || '').replace(/[^0-9+]/g, '');
    return tel ? '<a class="sr-call sr-call-in" href="tel:' + esc(tel) + '">' + svgIco('phone') + '<span class="sc-t">약국에 전화</span></a>' : '';
  }
  /* 4-02·4-03·T5 — 약포지 번호를 안 쓰는 방: 큰 버튼은 지금 약, 놓친 약은 따로 알리고 한 번 더 묻고 기록 */
  function srMissedBox(st, v) {
    if (v.missed || v.yday) return '';
    var list = (v.missedList || []).filter(function (s) { return !v.take || s.id !== v.take.id; });
    if (!list.length) return '';
    var names = list.map(function (s) { return s.label; }).join('·');
    var first = list[0];
    return '<div class="sr-safety sr-missed" role="note">⚠️ 놓친 <b>' + esc(names) + '약</b>이 있어요<br>두 번 몰아 드시지 마세요 · ' + SAFE_CONSULT +
      '<button type="button" class="sr-miss-b" data-a="sr-missed" data-v="' + esc(first.id) + '">' + first.ico + ' ' + esc(first.label) + '약 기록하기</button></div>';
  }

  /* 4-19 — 시간이 흘러 화면 내용이 바뀌는지 가늠하는 요약 */
  function srTimeSig(st, v) {
    if (!st) return '';
    v = v || seniorView(st);
    return [dayKey(), v.take && v.take.id, v.missed, v.already && v.already.id, v.next && v.next.id, v.allDone, v.before, v.yday,
      (v.missedList || []).map(function (s) { return s.id; }).join(','), v.enabled.length, App.sr ? 1 : 0].join('|');
  }
  /* 5-01 대화 상자를 열면 그 안으로 포커스·뒤 화면은 잠금 · 5-02 기록 뒤에는 상태 제목으로 포커스 */
  function srAfterRender(prevActive) {
    var root = document.querySelector('#app .senior');
    if (!root) return;
    var dlg = root.querySelector('.srm');
    if (dlg) {
      Array.prototype.forEach.call(root.children, function (el) { if (el !== dlg && !el.contains(dlg)) el.setAttribute('inert', ''); });
      if (!dlg.contains(document.activeElement)) {
        var fb = dlg.querySelector('button:not(.srm-x), a');
        if (fb) { try { fb.focus({ preventScroll: true }); } catch (e) { fb.focus(); } }
      }
      return;
    }
    var lost = !document.activeElement || document.activeElement === document.body;
    var bd = root.querySelector('.sr-badge[tabindex]');
    if (App.srFocusBadge) {
      App.srFocusBadge = false;
      if (bd && lost) { try { bd.focus({ preventScroll: true }); } catch (e2) {} }
      return;
    }
    /* 다시 그려져도 보던 자리 유지 — 같은 버튼(또는 상태 제목)으로 포커스를 돌려줍니다 */
    if (lost && prevActive && prevActive !== document.body && !document.contains(prevActive)) {
      var same = null;
      if (prevActive.classList && prevActive.classList.contains('sr-badge')) same = bd;
      else if (prevActive.dataset && prevActive.dataset.a) {
        var cands = root.querySelectorAll('[data-a="' + String(prevActive.dataset.a).replace(/[^a-z0-9-]/gi, '') + '"]');
        Array.prototype.forEach.call(cands, function (c) { if (!same && (c.dataset.v || '') === (prevActive.dataset.v || '')) same = c; });
      }
      if (same) { try { same.focus({ preventScroll: true }); } catch (e3) {} }
    }
  }

  function renderSenior(st) {
    var v = seniorView(st);
    App.srSig = srTimeSig(st, v);
    var tr = v.tr;
    var p = tr.cfg;
    var d = v.day;
    var sc = selfcareCfg(st.cfg);
    App.srDay = dayKey();

    /* v4.5 — 1달 기록·통계 화면 (켠 혈압·혈당이 모두 꺼지면 저절로 닫힘) */
    if (App.srStats && !sc.bp && !sc.glu) App.srStats = null;
    if (App.srStats) return renderSeniorStats(st);

    var html = '<div class="senior">';
    var dT = st.days[dayKey()] || emptyDay();   /* v6.5 어르신 T6 — 어제 약을 보여 줄 때도 진행 줄은 오늘 기준 */

    html += demoBar();
    /* v6.5 어르신 2-15·7-01~7-11 — 어르신 화면은 건수·버튼 없는 한 줄 연결 안내 (srNetBanner) */
    html += srNetBanner() + srFailBand(st) + clockBanner() + staleBanner() + swBanner() + inAppBanner();
    var elderNm = String(st.cfg.elder || '').trim();
    html += '<div class="sr-head">' +
      '<span class="sr-gear-sp" aria-hidden="true"></span>' +
      '<div class="sr-h-main">' +
        /* v6.5 어르신 5-04·T56 제목 구조 · 1-16 성함이 없으면 인사말 · 8-01 긴 성함 줄바꿈(CSS) */
        '<h1 class="sr-name">' + (elderNm ? esc(elderNm) + ' <small>어르신</small>' : '안녕하세요')   /* v7.0.3 P2(d) 읽어 주기가 '김정자어르신'으로 붙던 것 */ + '</h1>' +
        '<div class="sr-date">' + fmtKo(dayKey()) + '</div>' +
      '</div>' +
      '<button type="button" class="sr-gear" data-a="sr-settings" aria-label="설정 — 글씨 크기·소리">⚙️<span>설정</span></button>' +
    '</div>';

    /* v5.9 오늘 약 한 줄 진행 — 아침✓ 점심·저녁·취침 (글씨를 읽지 않아도 오늘 얼마나 남았는지) */
    html += srProgressLine(st, dT, activeSlots(st.cfg, dayKey()));
    /* v6.5 어르신 1-01·1-02·8-08 — 글씨 질문·처방 확인·가족 한마디는 큰 버튼 아래로 옮겼습니다 (첫 화면에 큰 버튼이 보이게) */
    var srLower = bigAskCard() + rxAskBanner(st, 'senior') + famMsgCard(st);

    if (!v.enabled.length && !v.yday) {
      html += srLower;
      if (pausedOn(st.cfg, dayKey())) {
        html += pauseScreen(st, dayKey(), 'senior');
      } else if (rxStopOf(st.cfg)) {
        html += rxStoppedScreen(st);
      } else if (rxEndOf(st.cfg) && dayKey() > rxEndOf(st.cfg)) {
        html += '<div class="sr-main"><div class="sr-badge done">✓ 처방 기간이 끝났어요</div>' +
          '<div class="sr-done-big">수고하셨어요</div>' +
          '<div class="sr-next">새 처방을 받으면 다시 알려 드려요</div></div>';   /* v6.5 어르신 2-10 */
        html += rxEndNote(st);
      } else if (SLOT_DEF.some(function (s) { return st.cfg.slots && st.cfg.slots[s.id] && st.cfg.slots[s.id].on; })) {
        /* v6.5 어르신 8-02 — 주 1회·격일 약의 쉬는 날: 오류 문구가 아니라 '오늘은 약이 없어요' */
        var nx = null;
        for (var ni = 1; ni <= 14 && !nx; ni++) {
          var nk = addDays(dayKey(), ni), ns = activeSlots(st.cfg, nk);
          if (ns.length) nx = { k: nk, s: ns[0] };
        }
        html += '<div class="sr-main"><div class="sr-badge">🌿 오늘은 약 드시는 날이 아니에요</div>' +
          (nx ? '<div class="sr-next">다음 약은 <b>' + fmtShort(nx.k) + '(' + DOW[parseDay(nx.k).getDay()] + ')</b> ' + nx.s.ico + ' ' + esc(nx.s.label) + '약이에요</div>' : '') +
          '</div>';
      } else {
        /* v6.5 어르신 2-09 — 가족용 메뉴 경로 대신 쉬운 말로 */
        html += '<div class="sr-main"><div class="sr-badge late">약 시간이 아직 없어요</div>' +
          '<div class="sr-empty">가족에게 약 시간을<br>정해 달라고 해 주세요</div></div>';
      }
      html += seniorCareRows(st, sc);
      if (sc.schedule) html += seniorScheduleSection(st);
      html += pharmCallBig(st);
      html += '<div class="sr-foot">안심핑</div>';
      html += '<div class="land-links sr-help"><button type="button" class="land-link" data-a="support-open">문제가 있어요 (1:1 문의)</button></div>';
      return html + '</div>';
    }

    if (v.before) {
      /* v4.7 — 새벽·이른 아침: 첫 약 시간 전에는 기록 버튼을 띄우지 않습니다 */
      var f = v.first;
      html += '<div class="sr-main">' +
        '<div class="sr-badge late">🌙 오늘 약은 아직이에요</div>' +
        (p.on && !tr.empty
          ? '<div class="sr-pouch dim"><div class="sr-pouch-lab">다음 약포지</div>' +
              '<div class="sr-pouch-num">' + padTo(tr.next, p.total) + '<span>/ ' + p.total + '</span></div>' +
              '<div class="sr-pouch-hint">지금은 드실 시간이 아니에요</div></div>'
          : '') +
        '<div class="sr-next">' + (Object.keys(d.slots).length ? '다음 약은 ' : '첫 약은 ') + f.ico + ' <b>' + f.label + koSep(st.cfg, f.id) + esc(koClock(st.cfg, f.id)) + '</b>' + josaOf(koClock(st.cfg, f.id), '이에요', '예요') + '</div>' +
        '<div class="sr-before-note">시간이 되면 버튼이 나와요</div>' +   /* v6.5 어르신 2-01·T68·[63] 한 줄로 */
      '</div>';
    } else if (v.take) {
      var s = v.take;
      var meal = st.cfg.slots[s.id] && st.cfg.slots[s.id].meal;
      var cyc = cycleLabel(st.cfg, s.id);
      html += '<div class="sr-main">';
      /* v6.5 어르신 1-09 예정 시각 · 8-04 주 1회·격일 표시 · T6 어제 약 */
      html += '<h2 class="sr-badge' + (v.missed || v.yday ? ' late' : '') + '" tabindex="-1">' + s.ico + ' ' +
        (v.yday ? '어제 ' + s.label + '약 아직 안 드셨어요'
          : v.missed ? s.label + '약 아직 안 드셨어요'
          : '<span class="sr-nw">' + s.label + '약 드실 시간 · ' + esc(slotClock(st.cfg, s.id)) + '</span>') +   /* v6.5.2 작심 체험 1 — 360px에서 시각만 다음 줄로 떨어지지 않게 · v7.2.5 P1 예정 시각 중심으로(복용을 단정하는 '지금 드실' 표현 빼기) */
        (cyc ? ' · ' + esc(cyc) : '') + '</h2>';
      /* v5.8 복약 안전 — 놓친 약은 다음 약과 몰아 드시지 않게
         (v6.5 어르신 4-03 — 약포지 번호를 안 쓰는 방에도, 3시간 조건 없이 놓친 약이면 늘 · 2-02 짧게 · v7.2.5 P1 상담 안내 보강) */
      if (v.missed) {
        html += '<div class="sr-safety" role="note">⚠️ <b>두 번 몰아 드시지 마세요</b><br>' + SAFE_CONSULT + '</div>';
      } else if (v.yday) {
        html += '<div class="sr-safety" role="note">⚠️ 새벽 3시까지만 어제 약으로 적어요<br>' + SAFE_CONSULT + '</div>';
      }
      html += srMissedBox(st, v);

      if (p.on) {
        if (tr.empty) {
          html += '<div class="sr-pouch"><div class="sr-pouch-lab">약포지</div>' +
            '<div class="sr-empty">남은 약포지가 없어요<br>약국에 물어보세요</div>' + srPharmTel(st) + '</div>';   /* v6.5 어르신 4-21 */
        } else {
          /* v6.5 어르신 5-05 — 번호를 '영팔 슬래시 육십'이 아니라 '약포지 8번'으로 읽게 */
          html += '<div class="sr-pouch">' +
            '<div class="sr-pouch-lab">약포지 번호' + (meal ? ' · ' + esc(meal) : '') + '</div>' +
            '<div class="sr-pouch-num" role="img" aria-label="약포지 ' + tr.next + '번, 전체 ' + p.total + '개">' + padTo(tr.next, p.total) + '<span>/ ' + p.total + '</span></div>' +
            '<div class="sr-pouch-hint">약포지에 적힌 번호와 같으면 드세요</div>' +
            (sc.pouch ? '<button type="button" class="sr-pouch-fix" data-a="sr-pouch">🔢 약포지 번호 맞추기</button>' : '') +
          '</div>';
        }
      } else {
        /* v6.5 어르신 1-08 — 큰 그림 하나 대신 약 시각과 식전·식후를 크게 */
        html += '<div class="sr-when"><span class="sw-ico" aria-hidden="true">' + s.ico + '</span><b>' + esc(slotClock(st.cfg, s.id)) + '</b>' +
          (meal ? '<small>' + esc(meal) + '</small>' : '') + '</div>';
      }
      html += '</div>';
      /* v6.5 어르신 1-05 어떤 약인지 버튼에 · 4-05 놓친 약이면 주황 버튼(누르면 한 번 더 묻기) */
      html += '<button class="sr-btn' + (v.missed ? ' late' : '') + '" data-a="sr-take">' + (v.yday ? '어제 ' : '') + esc(s.label) + '약 먹었어요</button>';
      html += '<button class="sr-skip" data-a="sr-skip" aria-describedby="sr-skip-hint">지금은 못 먹었어요</button>';
      /* v6.5.2 작심 체험 4 — 누르면 무엇이 되는지 미리 */
      html += '<div class="sr-skip-hint" id="sr-skip-hint">누르면 이유를 고르고, 가족 화면에 바로 보여요</div>';
      /* v7.2.5 P1 안전문구 — 예정 시각 안내와 함께: 늦은 약·중복·처방 변경이 헷갈리면 추가 복용 전에 상담 (놓친 약은 위 빨간 상자에서 안내) */
      if (!v.missed && !v.yday) html += '<div class="sr-safe" role="note">ⓘ ' + SAFE_CONSULT + '</div>';
      /* v5.1 먹은 약 사진 — 체크 전에 미리 찍어 둘 수도 있습니다 (선택) */
      if (medPhotoOn(st)) {
        var spTake = dayPhoto(d, s.id);
        html += '<div class="sr-photo">' + (spTake ? phThumbBtn(v.dk, s.id, spTake, 'sr-photo-th') : '') +
          phCapLabel(v.dk, s.id, spTake ? '사진 다시 찍기' : '먹은 약 사진 (선택)') + '</div>';
      }
    } else if (v.already) {
      var w = v.already;
      var rec = d.slots[w.id] || {};
      /* v6.5 어르신 4-01 — '못 먹음'을 고른 칸을 '드셨어요'로 보여 주지 않습니다 · 1-06·T20·[58] 누를 수 없는 평면 배지 */
      if (rec.skip) {
        html += '<div class="sr-main">' +
          '<h2 class="sr-badge done skip" tabindex="-1">✕ ' + esc(w.label) + '약 못 드심</h2>' +
          '<div class="sr-done-big">가족에게 알렸어요</div>' +
          '<div class="sr-done-time">못 먹음' + (rec.t ? ' · ' + fmtHM(rec.t) : '') + srByNote(rec) + '</div>';
      } else {
        html += '<div class="sr-main">' +
          '<h2 class="sr-badge done" tabindex="-1">✓ 이미 드셨어요</h2>' +
          '<div class="sr-done-big">' + w.ico + ' ' + w.label + '약 드셨어요</div>' +
          '<div class="sr-done-time">' + (rec.t ? fmtHM(rec.t) : '') + srByNote(rec) + '</div>';
      }
      html += srMissedBox(st, v);
      if (v.next) {
        /* v6.5 어르신 T67·2-21 — '점심 08 / 60 번이에요' 대신 '점심약 · 12시 30분' */
        html += '<div class="sr-next">다음은 ' + v.next.ico + ' <b>' + esc(v.next.label) + '약 · ' + esc(koClock(st.cfg, v.next.id)) + '</b>' +
          (p.on && !tr.empty ? '<br>약포지 ' + padTo(tr.next, p.total) + '번' : '') + '</div>';
      }
      /* v5.1 체크 뒤에도 사진을 붙일 수 있게 */
      var spAl = dayPhoto(d, w.id);
      if (medPhotoOn(st) || spAl) {
        html += '<div class="sr-photo">' + (spAl ? phThumbBtn(dayKey(), w.id, spAl, 'sr-photo-th') : '') +
          (medPhotoOn(st) ? phCapLabel(dayKey(), w.id, spAl ? '사진 다시 찍기' : '먹은 약 사진') : '') + '</div>';
      }
      html += '</div>';
      /* v6.5 어르신 [56]·T15·4-06 — 오래 남던 '되돌리기' 링크는 뺐습니다. 지우기는 누른 뒤 30초 동안의 큰 버튼만
         (요양보호사·가족이 적은 기록을 어르신 화면에서 한 번에 지우지 않게) */
    } else {
      var tmK = addDays(dayKey(), 1), tmS = activeSlots(st.cfg, tmK)[0];
      var tmP = tmS ? pouchTomorrow(st) : null;   /* v7.0.8 오늘 남은 포까지 세어 '내일 처음 열 포' */
      html += '<div class="sr-main">' +
        /* v6.2 '못 먹음'이 있으면 '다 드셨어요'라고 단정하지 않음 */
        (Object.keys(d.slots || {}).some(function (id) { return d.slots[id] && d.slots[id].skip; })
          ? '<h2 class="sr-badge done" tabindex="-1">✓ 오늘 약 기록을 마쳤어요</h2>'
          : '<h2 class="sr-badge done" tabindex="-1">✓ 오늘 약 다 드셨어요</h2>') +
        '<div class="sr-done-big">수고하셨어요</div>';
      /* v6.5 어르신 10-20 — 약포지 번호가 없는 방에도 내일 첫 약 시각 */
      if (tmS) {
        html += '<div class="sr-next">내일 첫 약은 ' + tmS.ico + ' <b>' + esc(tmS.label) + koSep(st.cfg, tmS.id) + esc(koClock(st.cfg, tmS.id)) + '</b>' +
          (tmP ? '<br>약포지 ' + padTo(tmP, p.total) + '번' : '') + '</div>';
      }
      html += '</div>';
    }

    /* v3.6 방금 누른 기록을 30초 동안 큰 버튼으로 바로 되돌릴 수 있게
       (v6.5 어르신 2-03·4-22·5-14 — 짧은 말, '못 먹음'이면 그렇게 표시, 30초 안내는 한 번만 읽히게) */
    if (App.srUndo && Date.now() - App.srUndo.t < 30000) {
      var leftS = Math.ceil((30000 - (Date.now() - App.srUndo.t)) / 1000);
      html += '<button class="sr-cancel" data-a="sr-cancel" aria-describedby="srUndoDesc">' +
        (App.srUndo.skip ? '‘못 먹음’ 잘못 눌렀어요' : '잘못 눌렀어요') +
        '<small id="srUndoCd" aria-hidden="true">' + leftS + '초 안에 누르면 지워져요</small></button>' +
        '<span id="srUndoDesc" class="sr-only">30초 안에 누르면 방금 기록을 지워요</span>';   /* v6.5.3 작심 실사용 5 — 버튼 안에 두면 두 번 읽혀 밖으로 */
    }
    html += srLower;

    /* v4.7 복약 주의사항 — 약을 먹는 사람 화면에 가장 크게 */
    html += careNotesCard(st);
    html += srCaution(st);

    /* v6.0 자녀에게 자랑하기 — 어르신이 보내는 콘텐츠 */
    html += proudButton(st);

    /* v5.9 약이 얼마 안 남았을 때 · 약국에 바로 전화할 수 있는 큰 버튼
       (v6.5 어르신 2-25 — 리필 안내가 보이면 약국 전화 버튼을 겹쳐 두지 않음) */
    var rfHtml = refillCallout(st);
    html += rfHtml;
    if (!rfHtml) html += pharmCallBig(st);

    /* v4.4 스스로 관리 — 켠 것만 (혈압 일지·혈당 일지) */
    html += seniorCareRows(st, sc);

    /* v4.5 — 📅 일정·병원 예약 (켰을 때만) */
    if (sc.schedule) html += seniorScheduleSection(st);

    /* 보조 버튼 — 사진 약 찾기 / (켰는데 약포지 번호가 아직 안 보이는 상태에서만) 번호 맞추기 */
    var pouchInline = sc.pouch && p.on && !tr.empty;
    if (st.meds.length || (sc.pouch && !pouchInline)) {
      html += '<div class="sr-actions">';
      /* v6.5 어르신 1-10·T57·5-13 — '다른 약 찾기'는 검색처럼 읽혀 이름을 바꾸고, 그림은 읽지 않게 */
      if (st.meds.length) html += '<button class="sr-other" data-a="sr-other"><span aria-hidden="true">💊</span> 그 밖의 약 먹었을 때</button>';
      if (sc.pouch && !pouchInline) html += '<button class="sr-other" data-a="sr-pouch"><span aria-hidden="true">🔢</span> 약포지 번호 맞추기</button>';
      html += '</div>';
    }
    if (App.sr) html += seniorOverlay(st);
    if (App.proud) html += proudOverlay(st);
    if (App.photoView) html += photoOverlay(st);

    /* v6.5 어르신 7-01·2-16·7-11 — 하단 '✓ 기록했어요'는 뺐습니다 (위 연결 안내 한 줄만, 누른 기록만 셈) */

    if (!rfHtml) html += pharmFoot(st);
    html += '<div class="sr-foot">안심핑</div>';   /* v6.5 어르신 2-24 머리글과 같은 이름을 되풀이하지 않음 */
    /* v6.5 어르신 폰에서도 그 자리에서 오류를 알릴 수 있게 */
    html += '<div class="land-links sr-help"><button type="button" class="land-link" data-a="support-open">문제가 있어요 (1:1 문의)</button></div>';
    html += '</div>';
    /* v5.9 화면 켜짐 방지 — 약 시간대(버튼이 보일 때)에만, 사용자가 켰을 때만 */
    wakeKeep(!!(v.take || v.already));
    return html;
  }

  /* v5.9 어르신 '약 먹었어요' 공통 처리 — 식사 확인·음성 안내를 거친 뒤 한 곳에서 기록 */
  function srRecordTake(st, sv, slotObj) {
    if (!sv || !sv.take) return;
    /* v6.5 어르신 4-02 — 놓친 칸(slotObj)도 같은 길로 기록 · T6 어제 약이면 어제 날짜(sv.dk)로 */
    var sObj = slotObj || sv.take;
    var dk = sv.dk || today();
    var nowTap = Date.now();
    /* v6.5 어르신 — 연타 방지는 같은 칸에만 (놓친 칸을 이어서 기록할 때 조용히 막히지 않게) */
    if (App.srTap && App.srTap.s === sObj.id && nowTap - App.srTap.t < 1200) return;
    App.srTap = { s: sObj.id, t: nowTap };
    var pn2 = (sv.tr.cfg.on && !sv.tr.empty) ? sv.tr.next : null;
    var opT = { k: 'slot', date: dk, slot: sObj.id, v: true, p: pn2, pt: pn2 ? sv.tr.cfg.total : null, by: 'senior' };
    if (App.srEm) opT.em = true;
    App.srEm = false;
    Sync.send(opT);
    App.sr = null;
    App.srUndo = { slot: sObj.id, t: nowTap, day: dk };
    App.srFocusBadge = true;
    fx(true);
    say('약 드셨어요. 잘하셨어요.' + (dk === today() ? nextDosePhrase(st, sObj.id) : ''));
    toast('기록했어요', 3000);   /* v6.5 어르신 2-04 — 아래 큰 취소 버튼과 같은 말을 되풀이하지 않음 */
    if (dk === today()) pushWebNotify(st, 'take', { slot: sObj.id, label: sObj.label, who: pushWho(st) });
    render();
  }

  /* v4.7 — 복약 주의사항 (어르신 화면) */
  function srCaution(st) {
    var c = String((st.cfg && st.cfg.caution) || '').trim();
    if (!c) return '';
    return '<div class="sr-caution"><div class="src-lab">💊 복약 주의사항</div><div class="src-txt">' + esc(c) + '</div></div>';
  }

  /* ---- 어르신: 다른 약 찾기 / 혈압·혈당 ---- */
  function seniorOverlay(st) {
    var s = App.sr;
    if (!s) return '';
    /* v6.2 화면 읽기 프로그램이 대화 상자 이름을 읽도록 aria-label */
    var srmLab = { list: '그 밖의 약', take: '약 먹었는지 확인', done: '약 기록 완료', skip: '못 먹은 약', mealask: '식사 확인', skipnext: '약포지 번호 확인', vitals: '혈압·혈당', missask: '놓친 약 확인', nomed: '약국 전화' }[s.v] || '어르신 안내';
    var html = '<div class="srm" role="dialog" aria-modal="true" aria-label="' + srmLab + '">';
    if (s.v === 'list') {
      html += '<div class="srm-head"><b>그 밖의 약</b><button class="srm-x" data-a="sr-close" aria-label="닫기">✕</button></div>';
      if (!st.meds.length) {
        html += '<div class="srm-empty">등록된 약이 없어요.<br>가족에게 약 사진을 올려 달라고 해 주세요.</div>';
      } else {
        html += '<div class="srm-list">';
        st.meds.forEach(function (m) {
          html += '<button class="srm-card" data-a="sr-med" data-v="' + esc(m.mid) + '">' +
            /* v6.5 어르신 4-09 사진이 없으면 깨진 그림 대신 💊 */
            (m.photo ? '<img src="' + esc(m.photo) + '" alt="' + esc(m.label) + '">' : '<span class="srm-noimg" aria-hidden="true">💊</span>') +
            '<span class="srm-txt"><span class="srm-lab">' + esc(m.label) + medTag(m) + '</span>' +
            (m.name ? '<span class="srm-name">' + esc(m.name) + '</span>' : '') + '</span>' +
          '</button>';
        });
        html += '</div>';
      }
      html += '<button class="srm-back" data-a="sr-close">닫기</button>';
    } else if (s.v === 'take') {
      var m = findMed(st, s.mid);
      if (!m) return '';
      html += '<div class="srm-head"><b>' + esc(m.label) + '</b><button class="srm-x" data-a="sr-close" aria-label="닫기">✕</button></div>';
      if (m.photo) html += '<img class="srm-hero" src="' + esc(m.photo) + '" alt="' + esc(m.label) + '">';
      html += '<div class="srm-q">이 약을 드셨어요?</div>';
      html += '<div class="srm-safe">' + SAFE_CONSULT + '</div>';
      html += '<button class="sr-btn" data-a="sr-med-take" data-v="' + esc(m.mid) + '">방금 먹었어요</button>';
      html += '<button class="srm-back" data-a="sr-list">← 다른 약 보기</button>';
    } else if (s.v === 'done') {
      var m2 = findMed(st, s.mid);
      /* v6.5 어르신 10-18 — 오늘 몇 번째인지 · 4-08 30초 안에는 잘못 누른 것을 지울 수 있게 */
      var nToday = m2 ? medStats(st, m2.mid).today : 0;
      html += '<div class="srm-done">' +
        '<div class="srm-check">✓</div>' +
        '<div class="srm-done-lab">' + esc(m2 ? m2.label : '약') + ' 드셨어요</div>' +
        '<div class="srm-done-time">' + fmtHM(s.t) + (nToday ? ' · 오늘 ' + nToday + '번째' : '') + '</div>' +
        (nToday >= 3 ? '<div class="srm-sub">오늘 여러 번 드셨어요 · 약사와 상의해 보세요</div>' : '') +
      '</div>';
      html += '<button class="sr-btn" data-a="sr-close">확인</button>';
      if (Date.now() - (s.t || 0) < 30000) html += '<button class="srm-back" data-a="sr-med-undo" data-v="' + esc(s.mid) + '">잘못 눌렀어요</button>';
    } else if (s.v === 'skip') {
      /* v4.7 못 먹었어요 — 이유 하나만 고르면 가족 화면에 바로 보입니다 */
      html += '<div class="srm-head"><b>' + slotLabel(s.slot) + '약, 왜 못 드셨어요?</b></div>';   /* v6.5 어르신 5-16 아래 [닫기]만 */
      html += '<div class="srm-q">가까운 이유를 하나만 눌러 주세요</div>';
      /* v6.5 어르신 [66] '그 밖의 이유' 추가 */
      [['속이 안 좋아요', '🤢'], ['식사 전이에요', '🍚'], ['약이 없어요', '📭'], ['병원에서 하지 말래요', '🏥'], ['그 밖의 이유', '💬']].forEach(function (r) {
        html += '<button class="sr-btn sr-skipwhy" data-a="sr-skip-reason" data-v="' + esc(r[0]) + '"><span aria-hidden="true">' + r[1] + '</span> ' + esc(r[0]) + '</button>';
      });
      html += '<div class="srm-back2">가족에게 알려 드려요</div>' +   /* v6.5 어르신 2-06 */
        '<button class="srm-back" data-a="sr-close">닫기</button>';
    } else if (s.v === 'mealask') {
      /* v5.9 식후약 — 체크하기 전에 "식사하셨어요?" 한 번만 (§7)
         (v6.5 어르신 [57] 약을 이미 드셨으면 '아직이에요'와 모순 — '약은 이미 먹었어요'로도 기록 · [65]·T66 ✕ 대신 [닫기]만) */
      var sl = null;
      SLOT_DEF.forEach(function (x) { if (x.id === s.slot) sl = x; });
      html += '<div class="srm-head"><b>' + (sl ? esc(sl.label) : '') + '약</b></div>';
      html += '<div class="srm-q">식사는 하셨어요?</div>';
      html += '<div class="srm-sub">식후약은 식사 뒤에 드세요</div>';
      html += '<div class="srm-safe">' + SAFE_CONSULT + '</div>';
      /* v7.0.2 킬러 테스트 — '약은 이미 먹었어요'가 식사했다는 건지 헷갈림 → 세 갈래를 말 그대로 */
      html += '<button class="sr-btn" data-a="sr-take-go" data-v="' + esc(s.slot) + '">🍚 식사하고 약 먹었어요</button>';
      html += '<button class="sr-btn sr-skipwhy" data-a="sr-take-empty" data-v="' + esc(s.slot) + '">💊 빈속에 약 먹었어요</button>';
      html += '<button class="sr-btn sr-skipwhy" data-a="sr-take-later">⏳ 아직 안 먹었어요</button>';
      html += '<button class="srm-back" data-a="sr-close">닫기</button>';
    } else if (s.v === 'missask') {
      /* v6.5 어르신 4-02·4-05 — 놓친 약은 큰 버튼으로 바로 기록하지 않고 한 번 더 묻습니다 (몰아 먹기 방지) */
      html += '<div class="srm-head"><b>' + esc(slotLabel(s.slot)) + '약을 놓치셨어요</b></div>';
      html += '<div class="srm-q">' + esc(slotLabel(s.slot)) + '약, 드셨어요?</div>';
      html += '<div class="sr-safety" role="note">⚠️ <b>두 번 몰아 드시지 마세요</b><br>' + SAFE_CONSULT + '</div>';
      html += '<button class="sr-btn" data-a="sr-miss-take" data-v="' + esc(s.slot) + '">네, 먹었어요</button>';
      html += '<button class="sr-btn sr-skipwhy" data-a="sr-miss-skip" data-v="' + esc(s.slot) + '">못 먹었어요</button>';
      html += '<button class="srm-back" data-a="sr-close">닫기</button>';
    } else if (s.v === 'nomed') {
      /* v6.5 어르신 10-05 — '약이 없어요'를 고르면 약국 전화로 바로 */
      html += '<div class="srm-head"><b>약이 없으세요?</b></div>';
      html += '<div class="srm-q">약국에 전화해 보세요</div>';
      html += srPharmTel(st);
      html += '<button class="srm-back" data-a="sr-close">닫기</button>';
    } else if (s.v === 'skipnext') {
      /* v5.9 약포지 번호 — 못 먹은 포를 다음 번호로 넘길지 한 번만 묻습니다 (§5)
         (v6.5 어르신 2-07 '번호를 센다' 대신 봉투를 버렸는지 · 4-17 ✕로 닫아 기록이 빠지지 않게 두 버튼만) */
      var trn = pouchTrack(st);
      html += '<div class="srm-head"><b>' + slotLabel(s.slot) + '약 못 먹음</b></div>';
      html += '<div class="srm-q">' + (trn.empty ? '이번' : padTo(trn.next, trn.cfg.total) + '번') + ' 약포지는 어떻게 하셨어요?</div>';
      html += '<button class="sr-btn" data-a="sr-skip-next" data-v="' + esc(s.reason || '') + '">버렸어요</button>';
      html += '<button class="sr-btn sr-skipwhy" data-a="sr-skip-keep" data-v="' + esc(s.reason || '') + '">남겨 뒀어요</button>';
    } else if (s.v === 'vitals') {
      html += '<div class="srm-head"><b>혈압·혈당</b><button class="srm-x" data-a="sr-close" aria-label="닫기">✕</button></div>';
      html += '<div class="srm-q">무엇을 적을까요?</div>';
      html += '<button class="sr-btn sv-btn" data-a="vital-new" data-v="bp">🩺 혈압 적기</button>';
      html += '<button class="sr-btn sv-btn" data-a="vital-new" data-v="glu">🩸 혈당 적기</button>';
      html += '<button class="srm-back" data-a="sr-close">닫기</button>';
    }
    html += '</div>';
    return html;
  }

  /* ---- v4.4 어르신 화면 [⚙️ 설정] — 스스로 관리 시트 ----
     부부·혼자 관리하는 분이 필요한 기능만 켜 두게 합니다. 누른 즉시 방 설정(config)에 저장되어
     자녀·요양보호사 화면에도 같은 값이 보입니다. (토큰·초기화는 건드리지 않습니다) */
  var SELFCARE_ROWS = [
    { k: 'bp', ico: '🩺', t: '혈압 일지', s: '혈압을 적고 기록을 봐요' },
    { k: 'glu', ico: '🩸', t: '혈당 일지', s: '혈당(공복·식후)을 적어요' },
    { k: 'pouch', ico: '💊', t: '약포지 번호 맞추기', s: '약포지 번호(01/60)를 직접 맞춰요' },   /* v6.5 어르신 9-09 이름 하나로 */
    { k: 'schedule', ico: '📅', t: '일정·병원 예약', s: '병원·가족 일정을 넣고 봐요' },
    /* v5.1 — 방 전체 설정(cfg.medPhoto)이라 selfcare가 아니라 따로 저장합니다 */
    { k: 'medPhoto', ico: '📸', t: '먹은 약 사진', s: '약 먹을 때 한 장 찍어 가족에게 보여요', top: true }
  ];
  function openSelfcareSheet() {
    renderSelfcareSheet();
    var sheet = document.getElementById('sheet');
    if (sheet) sheet.hidden = false;
  }
  function renderSelfcareSheet() {
    var st = derive(Array.from(Sync.ops.values()));
    App.st = st;
    var sc = selfcareCfg(st.cfg);
    var sheet = document.getElementById('sheet');
    if (!sheet) return;
    var bl = bigLevel();
    /* v6.5 어르신 9-10 시트 이름을 버튼과 같게 「설정」 · 5-09 대화 상자 역할 · [60]·2-18 이 폰 화면(글씨 크기)을 맨 위로 */
    var html = '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner sc-sheet" role="dialog" aria-modal="true" aria-labelledby="scSheetH">' +
        '<div class="sheet-head"><h2 id="scSheetH">⚙️ 설정</h2>' +
          '<button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sc-dev sc-dev-top"><div class="sc-dev-h">📱 이 폰 화면</div>' +
          '<div class="sc-scope dev">이 기기에만 적용 · 다른 가족의 화면은 바뀌지 않아요.</div>' +
          /* v6.5 어르신 1-14·2-23·3-11 — 누를 때마다 도는 한 줄 대신 세 단계를 바로 고르기 */
          '<div class="sc-big" role="group" aria-label="글씨 크기">' +
            '<span class="sc-big-h">🔍 글씨 크기</span>' +
            '<div class="sc-big-row">' +
              ['보통', '크게', '아주 크게'].map(function (lb, i) {
                return '<button type="button" class="sc-big-b sc-big-' + i + (bl === i ? ' on' : '') + '" data-a="big-set" data-v="' + i + '" aria-pressed="' + (bl === i ? 'true' : 'false') + '">' + lb + '</button>';
              }).join('') +
            '</div></div>' +
        '</div>' +
        '<div class="sc-dev-h sc-room-h">👨‍👩‍👧 가족과 같이 쓰는 기능</div>' +
        '<div class="sc-scope room">가족 방 전체에 적용 · 함께 쓰는 설정입니다.</div>' +
        '<div class="sheet-sub">켠 것만 이 화면에 나와요. 누르면 바로 저장되고 다른 가족 화면에도 같이 적용돼요.</div>';   /* v6.5.3 트래블콘솔 5 문구 */
    SELFCARE_ROWS.forEach(function (r) {
      var on = r.top ? !!st.cfg.medPhoto : !!sc[r.k];
      /* v6.5.3 트래블콘솔 5 — 첫 탭(확인 대기)이 눈에 보이게 */
      var armed = !r.top && !on && App.scArm && App.scArm.k === r.k && Date.now() - App.scArm.t < 5000;
      html += '<button type="button" class="sc-row' + (on ? ' on' : '') + (armed ? ' arm' : '') + '" data-a="' + (r.top ? 'medphoto-toggle' : 'selfcare-toggle') + '" data-v="' + r.k + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
        '<span class="sc-ico">' + r.ico + '</span>' +
        '<span class="sc-txt"><b>' + r.t + '</b><small>' + (armed ? '👆 한 번 더 누르면 켜져요' : r.s) + '</small></span>' +
        '<span class="sc-switch' + (on ? ' on' : '') + '" aria-hidden="true"><span></span></span>' +
      '</button>';
    });
    html += '<div class="footnote" style="text-align:left">꺼도 기록·일정은 지워지지 않아요.</div>' +
      '<div class="sc-dev"><div class="sc-dev-h">🔔 소리·화면 (이 폰만)</div>' +
        '<div class="sc-scope dev">이 기기에만 적용 · 다른 가족의 화면은 바뀌지 않아요.</div>' +
        '<button type="button" class="sc-row' + (fxOn() ? ' on' : '') + '" data-a="fx-toggle" aria-pressed="' + (fxOn() ? 'true' : 'false') + '">' +
          '<span class="sc-ico">🔔</span><span class="sc-txt"><b>진동·소리</b><small>눌렀을 때 진동·소리로 알려 줘요</small></span>' +
          '<span class="sc-switch' + (fxOn() ? ' on' : '') + '" aria-hidden="true"><span></span></span></button>' +
        '<button type="button" class="sc-row' + (ttsOn() ? ' on' : '') + '" data-a="tts-toggle" aria-pressed="' + (ttsOn() ? 'true' : 'false') + '">' +
          '<span class="sc-ico">🗣️</span><span class="sc-txt"><b>소리로 알려 주기</b><small>약을 드시면 「잘하셨어요」라고 읽어 드려요</small></span>' +
          '<span class="sc-switch' + (ttsOn() ? ' on' : '') + '" aria-hidden="true"><span></span></span></button>' +
        '<button type="button" class="sc-row' + (wakeOn() ? ' on' : '') + '" data-a="wake-toggle" aria-pressed="' + (wakeOn() ? 'true' : 'false') + '">' +
          '<span class="sc-ico">💡</span><span class="sc-txt"><b>화면 꺼지지 않기</b><small>약 드실 때만 화면이 켜져 있어요</small></span>' +
          '<span class="sc-switch' + (wakeOn() ? ' on' : '') + '" aria-hidden="true"><span></span></span></button>' +
        '<button type="button" class="sc-row' + (darkOn() ? ' on' : '') + '" data-a="dark-toggle" aria-pressed="' + (darkOn() ? 'true' : 'false') + '">' +
          '<span class="sc-ico">🌙</span><span class="sc-txt"><b>어두운 화면</b><small>밤에 눈이 덜 부셔요</small></span>' +
          '<span class="sc-switch' + (darkOn() ? ' on' : '') + '" aria-hidden="true"><span></span></span></button>' +
        '<div class="footnote" style="text-align:left;margin-top:4px">이 기기에만 적용 · 다른 가족의 화면은 바뀌지 않아요.</div>' +
      '</div>' +
      /* v6.0 종이 체크표 · NFC — 버튼 찾기가 어려운 분을 위한 보조 */
      '<div class="sc-dev"><div class="sc-dev-h">🖨️ 종이·태그로도 남길 수 있어요</div>' +
        '<button type="button" class="sc-row" data-a="print-week">' +
          /* v6.5 어르신 9-13 사진으로 기록을 되살리는 기능은 없어 약속하지 않음 */
          '<span class="sc-ico">🖨️</span><span class="sc-txt"><b>이번 주 체크표 인쇄</b><small>냉장고에 붙여 두고 표시해요</small></span></button>' +
        /* v6.5 어르신 9-11 스티커를 만드는 방법이 아직 없어, 스티커를 이미 쓰는 폰(켜 둔 적 있음)에서만 보입니다 */
        (nfcSupported() && lsGet(devKey('nfcuse')) ? '<button type="button" class="sc-row" data-a="nfc-check">' +
          '<span class="sc-ico">📡</span><span class="sc-txt"><b>약통 스티커에 대기</b><small>폰을 약통에 대면 그 약을 체크해요</small></span></button>' : '') +
      '</div>' +
      '<button type="button" class="btn-primary" style="margin-top:12px" data-a="close-sheet">확인</button>' +
    '</div>';
    sheet.innerHTML = html;
  }

  /* ---- 자녀 화면 (v3.2: 탭 4개 / v3.3: 날짜 이동) ---- */
  function renderFamily(st) {
    var day = App.tab === 'today' ? curDay() : dayKey();
    var html = topbar() + authClaimBanner(st) + demoBar() + demoBanner() + elderHead(st, '자녀 보기', day) + pauseBand(st) + srShareNoBand(st) + targetBar(st) + tabsBar() + bioTipBanner(st) + newRoomCard(st) + (App.tab === 'today' ? onboardCard(st) : '') + deviceGuideBanner(st) + viewOnlyBanner(st);
    if (App.tab === 'stats') html += statsTab(st);
    else if (App.tab === 'sched') html += schedTab(st);
    else if (App.tab === 'settings') html += settingsTab(st);
    else html += failBand(st) + drugChangeBand(st) + dayNav() + familyToday(st);
    if (App.tab === 'settings') html += '<div class="disclaimer">' + DISCLAIMER + '</div>';   /* v6.5 자녀 2-14·T85 면책 문구는 설정에만 */
    html += pharmFoot(st);
    html += viewShareFoot(st);   /* v6.7 V1 보기 전용 화면 맨 아래 한 줄 */
    html += '<div class="footnote">' + (st.cfg.elder ? esc(whoOf(st)) + ' · ' : '성함 미입력 · ') + '방 ' + esc(Sync.room) + ' · ' + BUILD + '</div>';
    html += photoOverlay(st);
    return html;
  }

  /* v7.0 어르신이 [혼자 볼래요]를 고른 뒤 아직 [네]가 없으면 — 가족 화면 위 띠 (간단 버전: 기록은 그대로 보임) */
  function srShareNoBand(st) {
    if (Sync.room === DEMO_ROOM || !seniorShareNo(st)) return '';
    return '<div class="srno-band" role="status">🙋 어르신이 아직 \'함께 보기\'를 원하지 않으셨어요 — <b>직접 다시 여쭤봐 주세요</b></div>';
  }

  /* v4.7 약국 꼬리말 — 설정에 약국 이름이 있을 때만 (v4.9 전화·길찾기·상담 문자) */
  /* v4.9 약국이 만든 방 — 가족이 처음 열었을 때 "○○약국에서 보냈어요"를 보여 줍니다 (v7.0.9 주석 예시도 비식별) */
  function pharmOrigin(st) {
    var ph = (st.cfg && st.cfg.pharmacy) || {};
    if (ph.from !== 'pharmacy' || lsGet(devKey('phnote'))) return '';
    return '<div class="ph-origin"><span>💊 <b>' + esc(ph.name || '약국') + '</b>에서 만든 방이에요 — 성함·약 시간은 약국에서 넣었어요. 필요하면 [⚙️ 설정]에서 바꿀 수 있어요.</span>' +
      '<button type="button" class="po-x" data-a="phnote-off" aria-label="안내 닫기">✕</button></div>';
  }
  function pharmFoot(st) {
    var ph = (st.cfg && st.cfg.pharmacy) || {};
    var nm = String(ph.name || '').trim();
    if (!nm) return '';
    var tel = String(ph.phone || '').replace(/[^0-9+]/g, '');
    var map = 'https://map.naver.com/p/search/' + encodeURIComponent(nm + (String(ph.addr || '').trim() ? ' ' + String(ph.addr).trim() : ''));
    var body = '[안심핑] ' + whoOf(st) + ' 약 상담·재처방 문의드립니다.';
    return '<div class="pharm-foot">' +
      '<div class="pf-line">💊 <b>' + esc(nm) + '</b>' + (ph.phone ? ' · ' + esc(ph.phone) : '') + '</div>' +
      '<div class="pf-btns">' +
        (tel ? '<a href="tel:' + esc(tel) + '">📞 전화</a>' : '') +
        '<a href="' + esc(map) + '" target="_blank" rel="noopener">🧭 길찾기</a>' +
        (tel ? '<a href="' + esc(smsHref(tel, body)) + '">💬 상담·재처방</a>' : '') +   /* v6.2 아이폰 문자 본문 */
      '</div></div>';
  }

  /* v4.7 방을 막 만든 기기 — 가족 링크 보관 카드 (한 번만)
     v4.9 카톡 '나에게 보내기' 공유 + 종이 보관용 복구 코드를 함께 보여 줍니다 */
  /* v6.6 트래블콘솔 3 — 이 폰에서 막 만든 방이 아직 서버에 없을 때 */
  function roomNotOnServer() {
    if (Sync.room === DEMO_ROOM || Sync.adapter !== 'supabase' || Sync.roomExists) return false;
    /* v6.7.1 등록을 실제로 시도했는데 실패했으면 화면 상태(live)와 상관없이 경고합니다.
       시도 전(새 방을 막 연 순간)에는 경고를 띄우지 않아 깜빡이지 않습니다. */
    if (Sync.lastCreate && !Sync.lastCreate.ok) return true;
    return ['local', 'offline', 'pending'].indexOf(Sync.status) >= 0;
  }
  function newRoomCard(st) {
    if (Sync.room === DEMO_ROOM || roomNewTip() === '') return '';
    if (roleNow(st) !== 'family') return '';
    /* v6.6 등록 전에는 '유일한 열쇠'·복구 코드를 보여 주지 않습니다(서버에 없는 코드는 쓸 수 없음) */
    if (roomNotOnServer()) {
      return '<div class="card famlink-card reg-fail" role="alert">' +
        '<h3>⚠️ 아직 서버에 방이 등록되지 않았어요</h3>' +
        '<div class="fl-sub">지금은 <b>이 폰에만</b> 저장돼 있어요. 등록되기 전에는 링크를 보내도 다른 폰에서 열리지 않아요.<br>인터넷 연결을 확인한 뒤 아래 버튼을 눌러 주세요. 연결되면 자동으로도 다시 시도해요.</div>' +
        '<div class="btn-row"><button type="button" class="btn-primary" data-a="room-retry">🔄 다시 등록하기</button></div>' +
      '</div>';
    }
    /* v7.0.2 첫 화면에서 가족 마스터 링크 카드를 뺍니다 — 초록 [카톡 보내기]가 가족 열쇠를 요양보호사에게 잘못 보내는 일이 있었습니다.
       가족 링크 보관은 [⚙️ 설정 → 🔑 가족 링크 백업]에서 하고, 첫 화면에는 '첫 할 일' 카드의 한 줄 바로가기만 둡니다. */
    return '';
  }
  function roomNewTip() { return lsGet('ansim:newroom:' + Sync.room) || ''; }
  /* v6.5 자녀 3-16 복구 코드를 묶음(4자) 단위로만 줄바꿈 */
  function rcCodeHtml(code) {
    return String(code || '').split('-').map(function (g) { return '<span class="rc-g">' + esc(g) + '</span>'; }).join('-');
  }

  /* v7.0.2 첫 할 일 — 3단계 카드 대신 한 장: [요양보호사에게 보내기] 하나만 크게, 가족 링크 보관은 설정 바로가기 한 줄.
     (공유 버튼이 여러 개라 가족 마스터 링크를 잘못 보내던 문제 · 첫 화면에서 약 칸이 화면 3장 아래로 밀리던 문제) */
  function firstDoShown(st) {
    if (!st || Sync.room === DEMO_ROOM || App.mode !== 'family' || obDone() || viewOnly(st) || roleNow(st) !== 'family') return false;
    return !obShareDone() || roomNewTip() === '1';
  }
  function onboardCard(st) {
    if (!firstDoShown(st)) return '';
    var hasShare = obShareDone();
    var famTip = roomNewTip() === '1';
    var solo = soloOn(st.cfg);
    return '<div class="card first-do">' +
      '<div class="fd-h"><b>첫 할 일</b><button type="button" class="ob-x" data-a="ob-off" aria-label="첫 할 일 닫기">✕</button></div>' +
      (hasShare ? '' : '<button type="button" class="btn-primary fd-go" data-a="share-link" data-v="' + (solo ? 'senior' : 'caregiver') + '">' +
        (solo ? '👴 어르신 폰에 링크 보내기' : '👩‍⚕️ 요양보호사에게 보내기') + '</button>' +
        '<div class="fd-sub">' + (solo ? '한 번 열면 어르신 폰에 약 체크 화면이 떠요' : '카톡으로 한 번 보내면 그 폰에서 약을 체크해요') + '</div>') +
      (famTip ? '<button type="button" class="fd-line" data-a="famtip-go">🔑 내 가족 링크 보관: <b>설정 → 가족 링크 백업</b> ›</button>' : '') +
    '</div>';
  }

  /* v5.9 가족에게 보내기 — 형제·자매 각자 폰 + 이번 주 요약 그림 */
  function familyShareCard(st) {
    if (Sync.room === DEMO_ROOM) return '';
    return '<div class="card fam-share"><h3>👨‍👩‍👧 가족에게 보내기</h3>' +
      '<div class="fs-sub">형제·자매도 <b>같은 가족 링크</b>를 한 번 열면 함께 봐요.<br>누가 체크했는지도 보여요.</div>' +
      '<div class="btn-row"><button type="button" class="btn-ghost" data-a="share-sib">👨‍👩‍👧 형제·자매에게 링크</button>' +
      '<button type="button" class="btn-ghost" data-a="save-week-img">🖼 이번 주 요약 이미지</button></div>' +
      '<div class="btn-row" style="margin-top:8px"><button type="button" class="btn-ghost" data-a="share-view">👀 보기 전용 링크 보내기</button></div>' +
      (tokenFor(st, 'view')
        ? '<div class="footnote" style="text-align:left">보기 전용 링크로는 <b>기록을 볼 수만 있고, 추가·수정·삭제는 서버에서 거절돼요</b>.<br>신뢰하는 가족에게만 보내세요.</div>' +
          /* v7.0 보기 링크 끊기 — 잘못 보냈거나 더 보여 주고 싶지 않을 때 (예전 보기 링크는 서버에서 바로 막힘) */
          (roleNow(st) === 'family' && !viewOnly(st)
            ? '<button type="button" class="sh-reissue" data-a="token-reissue-v">' + (App.vReissueArm && Date.now() - App.vReissueArm < 6000 ? '⚠️ 한 번 더 누르면 지금 보기 링크가 끊겨요' : '🔄 보기 링크 끊고 새로 만들기') + '</button>'
            : '')
        : '<div class="footnote" style="text-align:left">이 방에는 아직 <b>보기 열쇠</b>가 없어 화면에서만 막혀요. 아래 [보기 열쇠 만들기]를 누르면 서버에서도 바꿀 수 없는 링크가 됩니다. <button type="button" class="btn-ghost" style="min-height:44px;margin-top:6px" data-a="view-key-make">🔑 보기 열쇠 만들기</button></div>') +
      '</div>';
  }
  /* 자녀: 오늘 체크 탭 (v3.3: 지난 날짜는 보완 체크) */
  /* v4.9 자녀 화면 — 아직 안 드신 약을 가장 먼저, 예정 시각과 함께. 앱이 스스로 푸시를 보내지 않는다는 점도 분명히 */
  function missCallout(st, day, slots, d) {
    if (day !== dayKey()) return '';
    var late = slots.filter(function (s) { return !d.slots[s.id] && slotState(st.cfg, s.id).cls === 'late' && !slotBeforeRoom(st, s.id); });   /* v6.5 자녀 T42 */
    if (!late.length) return '';
    return '<div class="miss-callout">' +
      '<div class="mc-h">⏰ 아직 안 드신 약이 있어요</div>' +
      late.map(function (s) {
        return '<div class="mc-row"><b>' + s.ico + ' ' + s.label + '약</b><span>예정 ' + slotClock(st.cfg, s.id) + ' · ' + slotState(st.cfg, s.id).text + '</span></div>';
      }).join('') +
      /* v6.5 자녀 2-12 이 기기 푸시를 이미 켰으면 안내문도 숨김 */
      ((App.pw && App.pw.sub) ? '' : '<div class="mc-note"><b>🔔 푸시 알림</b>을 켜 두면 약 시각이 지났을 때 <b>잠금 화면</b>으로 알려 드려요.</div>') +
      /* v5.5 설명만 있고 가는 길이 없던 것 — 바로 알림 설정으로 */
      ((App.pw && App.pw.sub) ? '' : '<button type="button" class="btn-ghost mc-go" data-a="push-sheet">🔔 잠금 화면 알림 켜기</button>') +   /* v7.0.5 설정 탭 대신 바로 알림 시트 */
    '</div>';
  }
  /* ---------------- v7.0.4 오늘 밤 당번 ----------------
     자녀 화면 맨 위 한 줄. 서버 스키마를 바꾸지 않고, 방의 사람 명부(keys.people) 이름과
     요양보호사 성함을 후보로 삼아 날짜마다 돌아가게 보여 줍니다([바꾸기]로 이 폰에서 고른 값은 이 폰에만).
     명부가 없는 방은 [이름 적기]로 한 번 적으면 그 이름이 후보가 됩니다. 어르신 화면은 건드리지 않습니다. */
  function dutyClean(n) { return String(n == null ? '' : n).replace(/\s+/g, ' ').trim().slice(0, 12); }
  function dutyNames(st) {
    var out = [], seen = {};
    var put = function (n) {
      n = dutyClean(n);
      if (!n || seen[n] || out.length >= 6) return;
      seen[n] = 1;
      out.push(n);
    };
    var pp = (st && st.cfg && Array.isArray(st.cfg.people)) ? st.cfg.people : [];
    pp.forEach(function (p) {
      if (!p || typeof p !== 'object') return;
      if (!/^(family|care|caregiver)$/.test(String(p.r || ''))) return;   /* 보기 전용은 당번 후보에서 뺌 */
      put(p.n);
    });
    if (st && st.cfg) put(st.cfg.caregiverName);
    var loc = [];
    try { loc = JSON.parse(lsGet(devKey('dutynames')) || '[]'); } catch (e) { loc = []; }
    (Array.isArray(loc) ? loc : []).forEach(put);
    return out;
  }
  function dutySaved() {
    var v = null;
    try { v = JSON.parse(lsGet(devKey('duty')) || 'null'); } catch (e) { v = null; }
    if (!v || typeof v !== 'object' || String(v.d || '') !== dayKey()) return null;
    var n = dutyClean(v.n);
    return n ? { d: String(v.d), n: n } : null;
  }
  function dutyPick(st) {
    var names = dutyNames(st);
    var saved = dutySaved();
    if (saved) return { n: saved.n, names: names, saved: true };
    if (!names.length) return { n: '', names: names, saved: false };
    /* 날짜마다 한 사람씩 — 후보 목록이 같으면 가족 폰마다 같은 이름이 보입니다 */
    var no = 0;
    try { no = Math.floor(Date.parse(dayKey() + 'T00:00:00+09:00') / 864e5); } catch (e) { no = 0; }
    if (!isFinite(no) || no < 0) no = 0;
    return { n: names[no % names.length], names: names, saved: false };
  }
  function dutySave(name) {
    var n = dutyClean(name);
    if (!n) return false;
    lsSet(devKey('duty'), JSON.stringify({ d: dayKey(), n: n }));
    var loc = [];
    try { loc = JSON.parse(lsGet(devKey('dutynames')) || '[]'); } catch (e) { loc = []; }
    loc = (Array.isArray(loc) ? loc : []).map(dutyClean).filter(function (x) { return !!x; });
    if (loc.indexOf(n) < 0) loc.push(n);
    lsSet(devKey('dutynames'), JSON.stringify(loc.slice(-6)));
    return true;
  }
  function dutyLine(st) {
    if (App.mode !== 'family' || viewOnly(st)) return '';   /* v7.0.4 보기 전용·요양보호사·어르신 화면에는 없음 */
    var p = dutyPick(st);
    var canSwitch = p.names.length > 1;
    var html = '<div class="duty-line" role="group" aria-label="오늘 밤 케어 담당자">' +
      '<span class="dl-ico" aria-hidden="true">🌙</span>' +
      '<span class="dl-t">오늘 밤 당번</span>';
    if (App.dutyEdit) {
      html += '<input id="dutyName" class="dl-in" type="text" maxlength="12" autocomplete="off" enterkeyhint="done" placeholder="예: 지영" aria-label="오늘 밤 당번 이름" value="' + esc(p.n) + '">' +
        '<button type="button" class="dl-sw" data-a="duty-save">저장</button>';
    } else {
      html += '<b class="dl-n">' + (p.n ? esc(p.n) : '아직 없음') + '</b>' +
        (canSwitch ? '<button type="button" class="dl-sw" data-a="duty-next" aria-label="오늘 밤 당번 바꾸기 — 다음 사람으로">바꾸기</button>'
          : '<button type="button" class="dl-sw" data-a="duty-edit" aria-label="오늘 밤 당번 이름 적기">이름 적기</button>');
    }
    return html + '</div>';
  }
  /* v7.0.4 이름 칸으로 바로 — 키보드가 올라와도 칸이 가려지지 않게 */
  function dutyFocus() {
    var el = document.getElementById('dutyName');
    if (!el) return;
    try { el.scrollIntoView({ block: 'center' }); } catch (e) {}
    try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) {} }
  }

  function familyToday(st) {    var day = curDay();
    var isToday = day === dayKey();
    var d = st.days[day] || emptyDay();
    var cfg = st.cfg;
    var slots = activeSlots(cfg, day);
    var prns = (cfg.prn || []).filter(function (p) { return p.on; });

    /* v7.0.2 새 방 첫 화면엔 '0/4 아직 체크 없음' 요약을 약 칸 뒤로 — 약 칸이 먼저 보이게 */
    var fdNow = isToday && firstDoShown(st);
    var html = namePrompt(st) + pharmOrigin(st) + (fdNow ? '' : todayStrip(st, day));
    /* v6.5.2 작심 체험 12 — '아직 안 드신 약'은 자녀에게 가장 중요한 알림이라 오늘 상태 바로 아래로 */
    html += missCallout(st, day, slots, d);
    /* v7.0.5 방을 막 만들고 [나중에 하기]로 닫은 마법사 — 첫 화면에서 이어서 */
    if (isToday) html += wizResumeRow(st);
    /* v7.0.4 오늘 밤 당번 — 지난 약 알림 바로 아래 한 줄 (약 칸보다 먼저 눈에 들어오게) */
    if (isToday) html += dutyLine(st);
    /* v7.0.5 알림 설정을 설정 탭 깊숙이 들어가지 않고 바로 — 복약 칸 바로 위 한 줄 */
    if (isToday) html += pushQuickRow(st, day);
    /* v7.0.2 첫 화면에서 약 칸이 바로 보이게 — '오늘 정규 복약' 카드를 오늘 상태 바로 아래로 올립니다
       (아래 카드들은 그 뒤에 이어 붙임: topHtml + 약 칸 + midHtml) */
    var topHtml = html; html = '';
    html += pouchFixRow(st);
    html += refillCallout(st);
    html += rxSoonCallout(st);
    html += rxAskBanner(st, 'family');
    html += quietDigestCard(st);
    html += vitalsAskCard(st);
    html += nudgeCard(st);
    html += eveningDigestCard(st);
    html += quietDayCard(st);
    html += weekAdherenceCard(st);
    /* v6.6 요양보호사 없이 쓰는 방이면 인수인계·한마디 카드를 숨김 (적힌 인수인계가 있으면 그대로 보여 줌) */
    var soloF = soloOn(cfg);
    if (!soloF || (d.handover && d.handover.v)) html += handoverCard(st, day, false);
    if (!soloF) html += thanksCard(st);
    /* v7.0.2 형제·자매·보기 전용 링크 카드는 [⚙️ 설정 → 🔒 링크·보안]으로 옮겼습니다 (가족 링크 오발송 방지) */
    if (cfg.caution) {
      html += '<div class="caution"><b>💊 복약 주의사항</b><span>' + esc(cfg.caution) + '</span></div>';
    }
    var midHtml = html; html = '';
    /* 정규 복약 — 확인 (지난 날짜는 눌러서 보완) */
    html += '<div class="card"><h3>💊 ' + (isToday ? '오늘 정규 복약' : fmtShort(day) + ' 정규 복약') +
      '<span class="side">' + (isToday ? fmtDay(day) : relDay(day)) + '</span></h3>';
    /* v6.5.2 작심 체험 14 — 자녀가 칸을 먼저 눌러 보고 당황하지 않게, 안내를 칸 위로 */
    if (slots.length && isToday) html += '<div class="fam-slot-note">👀 여기서는 <b>확인만</b> 해요 · 체크는 ' + (soloF ? '어르신' : '요양보호사·어르신') + ' 화면에서</div>';
    if (!slots.length) html += '<div class="empty">' + (rxStopOf(st.cfg)
      ? '복약을 중단한 방이에요. [⚙️ 설정 → 📅 처방 기간]에서 <b>다시 시작</b>을 누르면 알림도 함께 돌아와요.'
      : '[⚙️ 설정]에서 복약 시간을 켜 주세요.') + '</div>';
    /* v7.0.7 지금 시각 기준 다음 복용 약을 맨 위로 (밤 9시에 지난 점심약이 맨 위에 보이던 것) — 확인·보완 체크는 그대로 */
    var ordF = doseOrderNow(slots, cfg, day, d);
    /* v7.1.0 오늘 아직 기록이 없는 칸에도 예정 약포지 번호를 붙입니다
       (아침 07/60 · 점심 08/60 뒤에 저녁 09/60 · 취침전 10/60 — 번호가 비어 보이지 않게) */
    var pcF = pouchCfg(st);
    var planF = (isToday && pcF.on) ? pouchPlanToday(st) : {};
    ordF.list.forEach(function (s) {
      var rec = d.slots[s.id];
      var meal = cfg.slots[s.id].meal;
      var preRoom = !rec && isToday && slotBeforeRoom(st, s.id);   /* v6.5.3 작심 실사용 2 — 방 만들기 전 시각은 '지남'으로 겁주지 않음 */
      var stq = (!rec && isToday && !preRoom) ? slotState(cfg, s.id) : null;
      /* v7.0.4 지난 복약 시간인데 아직 체크가 없는 칸만 붉게 (아직 오지 않은 시간은 '예정' 그대로) */
      var missNow = !!(stq && stq.cls === 'late');
      var tag = rec
        ? (rec.skip ? '못 먹음' + (rec.reason ? ' (' + rec.reason + ')' : '')
          : (rec.bf ? '보완 기록' : (rec.p ? pouchShort(rec.p, rec.pt || pouchCfg(st).total) + ' · ' : '') + fmtHM(rec.t) + ' 완료' + (rec.by ? ' · ' + roleName(rec.by) : '') + svNote(rec)))
        : (preRoom ? '지난 시간' : missNow ? slotClock(cfg, s.id) + ' · ' + stq.text : isToday ? '예정 ' + slotClock(cfg, s.id) : '눌러서 보완');   /* v7.0.2 '방 만들기 전 시각' → 쉬운 말 · v7.0.4 '08:00 · 2시간 지남' */
      html += '<div class="slot-line' + (rec ? (rec.skip ? ' skip' : ' done') : '') + (missNow ? ' miss' : '') + (ordF.moved === s.id ? ' nx' : '') + (isToday ? '' : ' tap') + '"' +
        (isToday ? '' : ' data-a="slot" data-v="' + s.id + '" role="button" tabindex="0"') + '>' +
        '<span class="s-ico">' + s.ico + '</span>' +
        '<span class="s-name">' + s.label + '</span>' +
        (s.meal && meal ? '<span class="s-badge">' + esc(meal) + '</span>' : '') +
        (planF[s.id] ? '<span class="s-badge ph">' + pouchShort(planF[s.id], pcF.total) + '</span>' : '') +
        (cycleLabel(cfg, s.id) ? '<span class="s-badge cyc">' + cycleLabel(cfg, s.id) + '</span>' : '') +
        (missNow ? '<span class="s-badge miss">기록 없음</span>' : (stq && stq.cls ? '<span class="s-badge wait">' + stq.text + '</span>' : '')) +   /* v7.0.4 */
        (rec && rec.cf ? '<span class="s-badge conflict">동시 기록</span>' : '') +
        (rec && rec.ed ? '<span class="s-badge edited">수정 ' + (rec.eby ? roleName(rec.eby) : '') + '</span>' : '') +
        (rec && !rec.skip && rec.early ? '<span class="s-badge early">이른 복용</span>' : '') +   /* v7.0.3 P1-2 */
        (rec && !rec.skip && rec.em ? '<span class="s-badge em">빈속에 드심</span>' : '') +       /* v7.0.3 P2-b */
        (dayPhoto(d, s.id) ? phThumbBtn(day, s.id, dayPhoto(d, s.id), 's-ph') : '') +
        '<span class="s-time">' + tag + '</span>' +
      '</div>';
    });
    if (slots.length) html += '<div class="footnote" style="text-align:left">' + (isToday
      ? '혈압·혈당·사진 약은 여기서도 적을 수 있어요.'   /* v6.5 자녀 1-8·T25 · v6.5.2 체크 안내는 칸 위로 옮김 */
      : '지난 날짜는 여기서 눌러 보완 체크할 수 있어요.') +
      /* v7.0.8 오늘 약을 다 기록했으면 '내일 첫 약포지' — 오늘 남은 포를 건너뛰지 않게 */
      (function () {
        var pc2 = pouchCfg(st), tr2 = pouchTrack(st);
        if (!pc2.on || tr2.empty) return '';
        var tm2 = isToday && pouchTodayDone(st) ? pouchTomorrow(st) : null;
        if (tm2) return '<br>오늘 약은 다 기록했어요 — 내일 첫 약포지는 <b>' + pouchShort(tm2, pc2.total) + '</b>번이에요.';
        /* v7.2.5 P1 안전문구 — '지금 드실' 대신 예정 시간으로 안내(요양보호사 카드와 같은 기준: 칸 시각 30분 전부터) */
        if (!isToday) return '<br>약포지는 <b>' + pouchShort(tr2.next, pc2.total) + '</b>번이에요 (약포지에 인쇄된 번호와 같아요).';
        var pend2 = activeSlots(st.cfg, day).filter(function (s) { return !d.slots[s.id]; });
        var now2 = nowMins();
        var due2 = pend2.filter(function (s) { return slotStartMin(st.cfg, s.id) - 30 <= now2; });
        if (due2.length) return '<br>이번 약포지는 <b>' + pouchShort(tr2.next, pc2.total) + '</b>번이에요 (' + esc(due2[0].label) + ' ' + slotClock(st.cfg, due2[0].id) + ' · 약포지에 인쇄된 번호와 같아요).';
        var nx2 = null;
        pend2.forEach(function (s) { if (!nx2 || slotStartMin(st.cfg, s.id) < slotStartMin(st.cfg, nx2.id)) nx2 = s; });
        return '<br>다음 약포지는 <b>' + pouchShort(tr2.next, pc2.total) + '</b>번이에요' +
          (nx2 ? ' (' + esc(nx2.label) + ' ' + slotClock(st.cfg, nx2.id) + ')' : '') + ' · 약포지에 인쇄된 번호와 같아요.';
      })() + '</div>';
    if (slots.length && isToday) html += pouchSafeNote();
    html += '</div>';
    html = topHtml + html + (fdNow ? todayStrip(st, day) : '') + midHtml;   /* v7.0.2 약 칸을 위로 */

    html += quickVitals(st, day);
    html += medTakeSection(st, day);

    /* 필요시 약 */
    if (prns.length) {
      html += '<div class="card"><h3>💧 필요시 약</h3>';
      prns.forEach(function (p) {
        var rec = d.prn[p.id] || { n: 0, t: null };
        html += '<div class="kv"><span class="k">' + esc(p.ico || '💊') + ' ' + esc(p.label) + '</span>' +
          '<span class="v">' + (rec.n ? (isToday ? '오늘 ' : fmtShort(day) + ' ') + rec.n + '회 · ' + fmtHM(rec.t) : '복용 없음') + '</span></div>';
      });
      html += '</div>';
    }

    /* 컨디션 */
    var mood = null;
    MOODS.forEach(function (m) { if (d.mood && m.v === d.mood.v) mood = m; });
    html += '<div class="card"><h3>🙂 ' + (isToday ? '오늘 컨디션' : fmtShort(day) + ' 컨디션') + '</h3>';
    if (mood || (d.chips && d.chips.length) || d.memo) {
      if (mood) html += '<div class="kv"><span class="k">상태</span><span class="v"><span class="mood-pill ' + mood.v + '">' + mood.ico + ' ' + mood.label + '</span> ' + fmtHM(d.mood.t) + '</span></div>';
      if (d.chips && d.chips.length) html += '<div class="kv"><span class="k">메모</span><span class="v">' + d.chips.map(esc).join(' · ') + '</span></div>';
      if (d.memo) html += '<div class="kv"><span class="k">한 줄</span><span class="v">' + esc(d.memo) + '</span></div>';
    } else {
      html += '<div class="empty">' + (isToday ? '아직 오늘 기록이 없어요.' : '이 날 기록이 없어요.') + '</div>';
    }
    html += '</div>';

    /* 그날 기록 */
    var evAll = st.events.filter(function (o) { return o.date === day; })
      .sort(function (a, b) { return (b.t || 0) - (a.t || 0); });
    var ev = App.evAll ? evAll.slice(0, 80) : evAll.slice(0, 10);
    html += '<div class="card"><h3>🕒 ' + (isToday ? '오늘 기록' : fmtShort(day) + ' 기록') + '<span class="side">' + (App.evAll ? '전체 ' + evAll.length : '최근 ' + ev.length) + '건</span></h3>';
    if (!ev.length) html += emptyArt('list') + '<div class="empty">아직 기록이 없어요.</div>';
    else {
      html += '<ul class="timeline">';
      ev.forEach(function (o) {
        html += '<li><span class="tt">' + fmtHM(o.t) + '</span><span class="tx">' + esc(eventLabel(o, st)) + '</span>' +
          (o.k === 'slotphoto' && o.ph ? '<img class="tl-ph" src="' + esc(o.ph) + '" alt="' + esc(slotLabel(o.slot)) + ' 약 사진" data-a="photo-view" data-day="' + esc(o.date) + '" data-slot="' + esc(o.slot) + '" role="button" tabindex="0">' : '') +
          '</li>';
      });
      html += '</ul>';
      if (evAll.length > 10) html += '<button type="button" class="btn-ghost ev-more" data-a="ev-more">' + (App.evAll ? '접어 두기' : '전체 ' + evAll.length + '건 보기') + '</button>';
    }
    html += '</div>';
    return html;
  }

  function pouchCard(st) {
    var tr = pouchTrack(st);
    var p = tr.cfg;
    if (!p.on) return '';
    if (tr.empty) {
      return '<div class="card pouch-card"><h3>🔢 약포지 번호<span class="side">' + p.total + '포</span></h3>' +
        '<div class="empty">약포지 ' + p.total + '포를 모두 드셨어요. 새 처방이 나오면 [⚙️ 설정 → 약포지]에서 시작 번호를 바꿔 주세요.</div></div>';
    }
    return '<div class="card pouch-card"><h3>🔢 약포지 번호<span class="side">' + p.total + '포</span></h3>' +
      '<div class="pc-top"><b>' + padTo(tr.next, p.total) + '</b><span>/ ' + p.total + '</span></div>' +
      '<div class="pc-sub">' + (tr.max ? '지금 드실 차례' : '시작 번호') + ' · 약포지에 인쇄된 번호와 맞춰 드세요</div>' +
      '<div class="kv"><span class="k">남은 약</span><span class="v">' + tr.remaining + '포 · 하루 ' + tr.perDay + '회 기준 약 ' + tr.daysLeft + '일분</span></div>' +
      '<div class="kv"><span class="k">예상 소진일</span><span class="v">' + fmtDay(addDays(dayKey(), Math.max(0, tr.daysLeft - 1))) + '</span></div>' +
      /* v5.9 약이 떨어지는 날에 맞춰 약국 재방문을 안내 */
      (function () {
        var ph = (st.cfg.pharmacy || {});
        var tel = String(ph.phone || '').replace(/[^0-9+]/g, '');
        return '<div class="pc-revisit">🏥 ' + fmtShort(addDays(dayKey(), Math.max(0, tr.daysLeft - 1))) + '에 약이 떨어져요 — 그 전에 ' + esc(ph.name || '약국') + '에 새 처방을 받으러 가세요' +
          (tel ? '<a href="tel:' + esc(tel) + '">📞 전화</a>' : '') + '</div>';
      })() +
      (p.memo ? '<div class="kv"><span class="k">처방</span><span class="v">' + esc(p.memo) + '</span></div>' : '') +
    '</div>';
  }

  /* ---- 사진으로 찾는 약 (요양보호사·자녀 공통) ---- */
  function medsSection(st, full) {
    var html = '<section class="sec"><h2 class="sec-title">📷 사진으로 찾는 약<span class="count">' + st.meds.length + '개</span></h2>';
    if (!st.meds.length) {
      html += '<div class="card">' + emptyArt('med') + '<div class="empty">약봉투나 약통을 찍어 두면, 어르신 화면에 큰 사진으로 떠서 글씨를 읽지 않아도 찾을 수 있어요.</div>' +
        '<button class="btn-ghost med-add" data-a="med-add">+ 약 사진 추가</button></div></section>';
      return html;
    }
    html += '<div class="med-sum">이번 달 ' + (monthSummary(st) || '아직 복용 기록이 없어요') + '</div>';
    if (st.meds.length > 3) {
      html += '<div class="med-search"><input id="medSearch" type="search" inputmode="search" placeholder="약 이름·효능으로 찾기 (예: 변비)" aria-label="약 찾기"></div>';
    }
    html += '<div class="med-list">';
    st.meds.forEach(function (m) {
      var s2 = medStats(st, m.mid);
      html += '<div class="med-row" data-med-row="1" data-name="' + esc((m.label || '') + ' ' + (m.name || '')) + '">' +
        '<button class="med-open" data-a="med-edit" data-v="' + esc(m.mid) + '" aria-label="' + esc(m.label) + ' 사진 수정">' +
          '<img class="med-thumb" src="' + esc(m.photo) + '" alt="' + esc(m.label) + '">' +
          '<span class="med-txt">' +
            '<span class="med-label">' + esc(m.label) + medTag(m) + '</span>' +
            (m.name ? '<span class="med-name">' + esc(m.name) + '</span>' : '') +
            '<span class="med-cnt">' + (full
              ? '이번 달 ' + s2.month + '회 · 최근 30일 ' + s2.d30 + '회 · 지난달 ' + s2.prev + '회'
              : '이번 달 ' + s2.month + '회 · 오늘 ' + s2.today + '회') + '</span>' +
          '</span>' +
        '</button>' +
        '<button class="med-take" data-a="med-take" data-v="' + esc(m.mid) + '">+ 먹었어요</button>' +
      '</div>';
    });
    html += '</div>';
    html += '<div class="med-foot">' +
      '<button class="btn-ghost med-add" data-a="med-add">+ 약 사진 추가</button>' +
      (slotMonthCount(st) ? '<span class="med-slot">정규 복약 이번 달 ' + slotMonthCount(st) + '회</span>' : '') +
    '</div>';
    html += '</section>';
    return html;
  }

  /* ---- v4.3 혈압·혈당 입력·수정·삭제 시트 ---- */
  function openVitalSheet(kind, editId) {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var day = curDay();
    var f = {
      id: '', kind: kind === 'glu' ? 'glu' : 'bp', day: day, time: nowHM(),
      sys: '', dia: '', pulse: '', val: '', when: '공복', memo: '', bf: day !== dayKey()
    };
    if (editId) {
      /* v4.5: 어르신 화면은 [1달 기록·통계] 안에서만 고치고 지웁니다 */
      if (App.mode === 'senior' && !App.srStats) return;
      var x = st.vitals.filter(function (r) { return r.id === editId; })[0];
      if (!x) return;
      f.id = x.id;
      f.kind = x.kind === 'glu' ? 'glu' : 'bp';
      f.day = x.t ? dayKey(kd(x.t)) : day;
      f.time = x.t ? fmtHM(x.t) : nowHM();
      f.sys = x.sys != null ? String(x.sys) : '';
      f.dia = x.dia != null ? String(x.dia) : '';
      f.pulse = x.pulse != null ? String(x.pulse) : '';
      f.val = x.val != null ? String(x.val) : '';
      f.when = x.when === '식후' ? '식후' : '공복';
      f.memo = x.memo || '';
      f.bf = !!x.bf;
    }
    App.vf = f;
    App.vfDel = false;
    App.vfWarn = null;
    renderVitalSheet();
    document.getElementById('sheet').hidden = false;
  }

  /* 시트를 다시 그리기 전에 입력 중인 값을 폼에 담아 둡니다 */
  function collectVitalForm() {
    var f = App.vf;
    if (!f) return;
    var g = function (id) { var el = document.getElementById(id); return el ? el.value : null; };
    var t = g('vfTime');
    if (t != null) f.time = t;
    var nums = { vfSys: 'sys', vfDia: 'dia', vfPulse: 'pulse', vfGlu: 'val' };
    Object.keys(nums).forEach(function (id) {
      var val = g(id);
      if (val != null) f[nums[id]] = String(val).replace(/[^0-9]/g, '');
    });
    var m = g('vfMemo');
    if (m != null) f.memo = m;
  }

  function renderVitalSheet() {
    var f = App.vf;
    if (!f) return;
    var isBp = f.kind === 'bp';
    var sheet = document.getElementById('sheet');
    var nums = isBp
      ? '<div class="vit-nums">' +
          '<label class="vit-num"><span class="lab">수축기 (mmHg)</span>' +
            '<input id="vfSys" class="vnum" inputmode="numeric" maxlength="3" placeholder="120" value="' + esc(f.sys) + '" aria-label="수축기 혈압"></label>' +
          '<span class="vit-slash">/</span>' +
          '<label class="vit-num"><span class="lab">이완기 (mmHg)</span>' +
            '<input id="vfDia" class="vnum" inputmode="numeric" maxlength="3" placeholder="80" value="' + esc(f.dia) + '" aria-label="이완기 혈압"></label>' +
        '</div>' +
        '<div class="vit-pulse"><label class="vit-num pulse"><span class="lab">맥박 (선택)</span>' +
          '<span class="vit-inline">' +
            '<input id="vfPulse" class="vnum" inputmode="numeric" maxlength="3" placeholder="72" value="' + esc(f.pulse) + '" aria-label="맥박">' +
            '<span class="vit-unit inline">회/분</span>' +
          '</span></label></div>'
      : '<div class="vit-nums one">' +
          '<label class="vit-num"><span class="lab">혈당 (mg/dL)</span>' +
            '<input id="vfGlu" class="vnum" inputmode="numeric" maxlength="3" placeholder="110" value="' + esc(f.val) + '" aria-label="혈당"></label>' +
        '</div>' +
        '<div class="vit-when"><span class="lab">언제 잰 혈당인가요?</span>' +
          '<div class="chips vit-when-chips">' +
            ['공복', '식후'].map(function (w) {
              return '<button type="button" class="chipbtn' + (f.when === w ? ' on' : '') + '" data-a="vital-when" data-v="' + w + '" aria-pressed="' + (f.when === w ? 'true' : 'false') + '">' + w + '</button>';
            }).join('') +
          '</div></div>';
    sheet.innerHTML = '' +
      '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner vit-sheet">' +
        '<div class="sheet-head"><h2>' + (isBp ? '🩺 혈압' : '🩸 혈당') + (f.id ? ' 기록 수정' : ' 적기') + '</h2>' +
          '<button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">' + fmtDay(f.day) + (f.day !== dayKey() ? ' 보완 기록' : '') + ' · 잰 시각을 확인해 주세요</div>' +
        '<div class="vit-time">' +
          '<label class="vit-time-l"><span class="lab">잰 시각</span>' +
            '<input id="vfTime" type="time" value="' + esc(f.time) + '"></label>' +
          '<button type="button" class="vit-now" data-a="vital-now">⏱ 지금</button>' +
        '</div>' +
        nums +
        '<label class="field" style="margin-top:12px"><span class="lab">메모 (선택)</span>' +
          '<input id="vfMemo" type="text" maxlength="60" placeholder="예: 아침 약 먹기 전" value="' + esc(f.memo) + '"></label>' +
        '<button class="btn-primary" data-a="vital-save-sheet">' + (f.id ? '수정 저장' : '기록하기') + '</button>' +
        (App.vfWarn ? '<div class="vit-warn"><b>⚠️ 한 번만 확인해 주세요</b><span>' + esc(App.vfWarn.msg) + '</span>' +
          (App.vfWarn.swap ? '<button type="button" class="btn-ghost" data-a="vital-swap">수축기·이완기 바꾸기</button>' : '') +
          '<div class="btn-row"><button type="button" class="btn-ghost" data-a="vital-fix">다시 적기</button>' +
          '<button type="button" class="btn-primary" data-a="vital-force">이대로 저장</button></div>' +
          '<div class="footnote" style="text-align:left">기록은 의료진과 함께 보는 참고용이에요. 몸 상태가 이상하면 바로 약사·의사에게 알려 주세요.</div></div>' : '') +
        (f.id
          ? '<button type="button" class="btn-danger vit-del' + (App.vfDel ? ' confirm' : '') + '" data-a="vital-del" data-v="' + esc(f.id) + '">' +
              (App.vfDel ? '🗑 정말 삭제할까요? 한 번 더 눌러 주세요' : '🗑 이 기록 삭제') + '</button>' +
            '<div class="footnote"' + (App.vfDel ? '' : ' hidden') + '>삭제하면 가족·요양보호사 화면과 그래프에서도 함께 빠져요.</div>'
          : '') +
      '</div>';
  }

  function saveVitalSheet(force) {
    collectVitalForm();
    var f = App.vf;
    if (!f) return;
    var hm = String(f.time || '');
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(hm)) hm = nowHM();
    var hp = hm.split(':');
    var t = dayStamp(f.day, parseInt(hp[0], 10), parseInt(hp[1], 10));
    var rec = {
      kind: f.kind,
      t: t,
      memo: String(f.memo || '').replace(/\s+/g, ' ').trim().slice(0, 60),
      bf: !!f.bf
    };
    var warnMsg = '';
    var swapOk = false;
    if (f.kind === 'bp') {
      var sn = parseInt(f.sys, 10), dn = parseInt(f.dia, 10);
      /* v6.5.3 트래블콘솔 6 — 빈 칸과 범위 밖을 나눠서 안내 */
      if (!isFinite(sn) || !isFinite(dn)) { toast('수축기·이완기를 두 칸 다 적어 주세요 (예: 128 / 82)'); return; }
      if (!(sn >= 60 && sn <= 260) || !(dn >= 30 && dn <= 160)) { toast('숫자를 확인해 주세요 — 수축기 60~260, 이완기 30~160 사이로 적어요', 4500); return; }
      rec.sys = sn;
      rec.dia = dn;
      if (String(f.pulse || '').length) {
        var pn = parseInt(f.pulse, 10);
        if (!(pn >= 30 && pn <= 200)) { toast('맥박은 30~200 사이로 적어 주세요'); return; }
        rec.pulse = pn;
      }
      /* v4.9 흔한 입력 실수 — 두 칸을 바꿔 적거나, 평소와 너무 다른 수치일 때 한 번만 확인 */
      var bw = [];
      /* v6.5 C2-13 두 칸이 바뀐 것 같으면 그 문장 하나만 — 어긋나는 경고를 잇지 않음 */
      if (sn < dn) { bw.push('수축기(' + sn + ')가 이완기(' + dn + ')보다 작아요. 두 칸이 바뀐 것 같아요.'); swapOk = true; }
      if (!swapOk && sn >= 180) bw.push('수축기가 ' + sn + '으로 매우 높게 적혔어요.');
      if (!swapOk && dn >= 110) bw.push('이완기가 ' + dn + '으로 매우 높게 적혔어요.');
      if (!swapOk && (sn < 90 || dn < 50)) bw.push('혈압이 낮게 적혔어요.');
      if (!swapOk && rec.pulse && (rec.pulse < 40 || rec.pulse > 120)) bw.push('맥박 ' + rec.pulse + '회/분은 평소와 다를 수 있어요.');
      warnMsg = bw.join(' ');
    } else {
      var gn = parseInt(f.val, 10);
      if (!(gn >= 30 && gn <= 600)) { toast('혈당을 30~600 사이로 적어 주세요'); return; }
      rec.val = gn;
      rec.when = f.when === '식후' ? '식후' : '공복';
      var gw = [];
      if (gn < 70) gw.push('혈당 ' + gn + '은(는) 낮은 편이에요 (저혈당 주의).');
      if (gn >= 300) gw.push('혈당 ' + gn + '은(는) 매우 높은 편이에요.');
      warnMsg = gw.join(' ');
    }
    if (warnMsg && !force) {
      App.vfWarn = { msg: warnMsg, swap: swapOk };
      App.vfPending = rec;
      renderVitalSheet();
      return;
    }
    App.vfWarn = null;
    App.vfPending = null;
    var wasEdit = !!f.id;
    if (wasEdit) {
      /* 수정 op는 원래 기록보다 항상 뒤에 적용되게 시각을 잡습니다(미래 시각으로 적은 기록도 안전) */
      var orig = (App.st ? App.st.vitals : []).filter(function (x) { return x.id === f.id; })[0];
      var t0 = orig && orig.t ? orig.t : t;
      Sync.send({ k: 'vital', date: f.day, t: Math.max(Date.now(), t0 + 1000), edit: f.id, v: rec });
    } else {
      var op = { k: 'vital', date: f.day, t: t, bf: !!f.bf, kind: rec.kind, memo: rec.memo };
      if (rec.kind === 'bp') {
        op.sys = rec.sys; op.dia = rec.dia;
        if (rec.pulse) op.pulse = rec.pulse;
      } else {
        op.val = rec.val; op.when = rec.when;
      }
      Sync.send(op);
    }
    App.vf = null;
    App.vfDel = false;
    closeSheet();
    if (App.sr) App.sr = null;
    render();
    toast(wasEdit ? '기록을 수정했어요' : (rec.kind === 'bp' ? '혈압을 기록했어요' : '혈당을 기록했어요'));
  }

  function vitalList(st) {
    var list = vitalsSorted(st).slice(0, 8);
    if (!list.length) return '<div class="empty" style="padding-top:10px">아직 기록이 없어요.</div>';
    return vitalListHTML(list);
  }

  /* ---- v3.1: 혈압·혈당 추이 그래프 (자녀 건강 탭) ---- */
  var VG = { w: 328, h: 172, l: 32, r: 10, t: 16, b: 26 };
  var VCOL = { sys: '#B91C1C', dia: '#1D4ED8', glu: '#047857', after: '#B45309' };

  function vtPlotW() { return VG.w - VG.l - VG.r; }
  function vtPlotH() { return VG.h - VG.t - VG.b; }
  function vtX(i, n) {
    var w = vtPlotW();
    return n <= 1 ? VG.l + w / 2 : VG.l + (i * w) / (n - 1);
  }
  function vtY(v, lo, hi) {
    var t = (v - lo) / ((hi - lo) || 1);
    if (t < 0) t = 0;
    if (t > 1) t = 1;
    return VG.t + vtPlotH() * (1 - t);
  }
  function vtTicks(lo, hi) {
    var steps = [5, 10, 20, 25, 50, 100, 200];
    var target = (hi - lo) / 4;
    var step = steps[steps.length - 1];
    for (var i = 0; i < steps.length; i++) if (steps[i] >= target) { step = steps[i]; break; }
    var out = [];
    for (var v = Math.ceil(lo / step) * step; v <= hi + 0.001; v += step) out.push(Math.round(v));
    return out;
  }
  function vtAvgOf(arr, f) {
    if (!arr.length) return 0;
    var s = 0;
    arr.forEach(function (x) { s += f(x); });
    return s / arr.length;
  }
  /* 날짜별(최근 10일) / 월별(최근 6개월) 묶음 */
  function vtGroup(list, keyFn, conv, limit, fmtLabel) {
    var map = {};
    list.forEach(function (x) {
      var k = keyFn(x.t);
      (map[k] = map[k] || []).push(x);
    });
    var keys = Object.keys(map).sort().slice(-limit);
    return keys.map(function (k, i) {
      var o = conv(map[k], k);
      o.i = i;
      o.label = fmtLabel(k);
      return o;
    });
  }
  function vtDayPts(list, conv, limit) {
    return vtGroup(list, function (t) { return dayKey(kd(t)); }, conv, limit || 10, fmtShort);
  }
  function vtMonthPts(list, conv) {
    return vtGroup(list, monthKeyOf, conv, 6, function (k) { return Number(k.slice(5)) + '월'; });
  }
  function vtXLabels(pts, max) {
    var n = pts.length;
    if (n <= max) return pts.map(function (p) { return { i: p.i, text: p.label }; });
    var out = [], seen = {};
    for (var j = 0; j < max; j++) {
      var i = Math.round((j * (n - 1)) / (max - 1));
      if (!seen[i]) { seen[i] = 1; out.push({ i: i, text: pts[i].label }); }
    }
    return out;
  }
  /* 순수 SVG 라인 차트 — 외부 라이브러리 없이 직접 그림 */
  function vtSvg(o) {
    var n = o.n, lo = o.lo, hi = o.hi;
    var s = '<svg class="vt-svg" viewBox="0 0 ' + VG.w + ' ' + VG.h + '" role="img" aria-label="' + esc(o.alt) + '">';
    vtTicks(lo, hi).forEach(function (t) {
      var y = vtY(t, lo, hi);
      var ref = (o.refs || []).some(function (r) { return r.v === t; });
      s += '<line x1="' + VG.l + '" y1="' + y.toFixed(1) + '" x2="' + (VG.w - VG.r) + '" y2="' + y.toFixed(1) + '" stroke="#e8eef3" stroke-width="1"/>' +
        '<text class="vt-ax' + (ref ? ' vt-ax-on' : '') + '" x="' + (VG.l - 5) + '" y="' + (y + 3.4).toFixed(1) + '" text-anchor="end">' + t + '</text>';
    });
    s += '<line x1="' + VG.l + '" y1="' + (VG.h - VG.b) + '" x2="' + (VG.w - VG.r) + '" y2="' + (VG.h - VG.b) + '" stroke="#dfe7ed" stroke-width="1"/>';
    (o.refs || []).forEach(function (r) {
      var y = vtY(r.v, lo, hi);
      if (y < VG.t - 0.5 || y > VG.h - VG.b + 0.5) return;
      /* 기준선 — 눈금(축 라벨)과 같은 값이라 선만 긋고 수치는 범례에 적습니다 */
      s += '<line x1="' + VG.l + '" y1="' + y.toFixed(1) + '" x2="' + (VG.w - VG.r) + '" y2="' + y.toFixed(1) + '" stroke="#8a96a2" stroke-width="1.3" stroke-dasharray="5 4" opacity=".7"/>';
    });
    o.lines.forEach(function (L) {
      var pts = L.pts.filter(function (p) { return p.v != null && isFinite(p.v); });
      if (pts.length > 1) {
        var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + vtX(p.i, n).toFixed(1) + ' ' + vtY(p.v, lo, hi).toFixed(1); }).join(' ');
        s += '<path d="' + d + '" fill="none" stroke="' + L.color + '" stroke-width="' + (L.w || 2.4) + '" stroke-linecap="round" stroke-linejoin="round"/>';
      }
      pts.forEach(function (p) {
        var x = vtX(p.i, n), y = vtY(p.v, lo, hi);
        if ((p.shape || L.shape) === 'sq') {
          s += '<rect x="' + (x - 3.1).toFixed(1) + '" y="' + (y - 3.1).toFixed(1) + '" width="6.2" height="6.2" rx="1.4" fill="' + (p.color || L.color) + '" stroke="#fff" stroke-width="1.2"/>';
        } else {
          s += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="3.3" fill="' + L.color + '" stroke="#fff" stroke-width="1.4"/>';
        }
        if (!L.labelPos || L.labelPos === 'none') return;
        var ly = L.labelPos === 'below' ? y + 13.5 : y - 7;
        if (ly < VG.t + 9) ly = y + 13.5;
        if (ly > VG.h - VG.b - 1) ly = y - 7;
        var lx = x, an = 'middle';
        if (n > 1 && p.i === 0) { an = 'start'; lx = x; }
        else if (n > 1 && p.i === n - 1) { an = 'end'; lx = x; }
        s += '<text class="vt-vl" x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" text-anchor="' + an + '" fill="' + L.color + '">' + p.v + '</text>';
      });
      if (pts.length === 1) {
        var y1 = vtY(pts[0].v, lo, hi);
        s += '<line x1="' + VG.l + '" y1="' + y1.toFixed(1) + '" x2="' + (VG.w - VG.r) + '" y2="' + y1.toFixed(1) + '" stroke="' + L.color + '" stroke-width="1.4" opacity=".3" stroke-dasharray="3 4"/>';
      }
    });
    (o.xLabels || []).forEach(function (t) {
      var an = 'middle';
      if (n > 1 && t.i === 0) an = 'start';
      else if (n > 1 && t.i === n - 1) an = 'end';
      s += '<text class="vt-ax" x="' + vtX(t.i, n).toFixed(1) + '" y="' + (VG.h - 8) + '" text-anchor="' + an + '">' + esc(t.text) + '</text>';
    });
    return s + '</svg>';
  }

  function vtBadges(recs) {
    var thisM = monthKeyOf(Date.now());
    var html = '<div class="vt-badges">';
    if (recs.bp.length) {
      var lastBp = recs.bp[recs.bp.length - 1];
      var mk = monthKeyOf(lastBp.t);
      var inM = recs.bp.filter(function (x) { return monthKeyOf(x.t) === mk; });
      html += '<div class="vt-badge"><span class="vt-dot" style="background:' + VCOL.sys + '"></span><span class="vt-nm">혈압</span>' +
        '<b>' + lastBp.sys + '/' + lastBp.dia + '</b>' +
        '<span class="vt-sub">최근 · ' + (mk === thisM ? '이번 달' : Number(mk.slice(5)) + '월') + ' 평균 <b>' +
        Math.round(vtAvgOf(inM, function (x) { return +x.sys; })) + '/' + Math.round(vtAvgOf(inM, function (x) { return +x.dia; })) + '</b></span></div>';
    }
    if (recs.glu.length) {
      var lastG = recs.glu[recs.glu.length - 1];
      var mk2 = monthKeyOf(lastG.t);
      var inM2 = recs.glu.filter(function (x) { return monthKeyOf(x.t) === mk2; });
      html += '<div class="vt-badge"><span class="vt-dot" style="background:' + VCOL.glu + '"></span><span class="vt-nm">혈당</span>' +
        '<b>' + lastG.val + '</b>' + (lastG.when ? '<span class="vt-when">' + esc(lastG.when) + '</span>' : '') +
        '<span class="vt-sub">최근 · ' + (mk2 === thisM ? '이번 달' : Number(mk2.slice(5)) + '월') + ' 평균 <b>' +
        Math.round(vtAvgOf(inM2, function (x) { return +x.val; })) + '</b></span></div>';
    }
    return html + '</div>';
  }

  /* 혈압 그래프: 수축기(위) · 이완기(아래) 두 줄 + 120/80 기준선 */
  function vtBpBlock(list, mode, dayLimit) {
    var conv = function (arr) {
      return {
        a: Math.round(vtAvgOf(arr, function (x) { return +x.sys; })),
        b: Math.round(vtAvgOf(arr, function (x) { return +x.dia; }))
      };
    };
    var pts = mode === 'month' ? vtMonthPts(list, conv) : vtDayPts(list, conv, dayLimit);
    var sys = pts.map(function (p) { return p.a; }), dia = pts.map(function (p) { return p.b; });
    var lo = Math.min(70, Math.min.apply(null, dia) - 6);
    var hi = Math.max(140, Math.max.apply(null, sys) + 12);
    var showVal = mode === 'month' || pts.length <= 6;
    var svg = vtSvg({
      n: pts.length, lo: lo, hi: hi,
      alt: '혈압 ' + (mode === 'month' ? '월별 평균' : '일별') + ' 추이 그래프 (수축기·이완기, 기준 120/80)',
      refs: [{ v: 120, label: '120' }, { v: 80, label: '80' }],
      lines: [
        { color: VCOL.sys, labelPos: showVal ? 'above' : 'none', pts: pts.map(function (p) { return { i: p.i, v: p.a }; }) },
        { color: VCOL.dia, labelPos: showVal ? 'above' : 'none', pts: pts.map(function (p) { return { i: p.i, v: p.b }; }) }
      ],
      xLabels: vtXLabels(pts, mode === 'month' ? 6 : 5)
    });
    return '<div class="vt-block"><div class="vt-block-h"><b>혈압</b><span class="vt-leg">' +
      '<span><i class="vt-sw" style="background:' + VCOL.sys + '"></i>수축기</span>' +
      '<span><i class="vt-sw" style="background:' + VCOL.dia + '"></i>이완기</span>' +
      '<span class="vt-refnote">점선 120/80</span></span></div>' + svg + '</div>';
  }

  /* 혈당 그래프: 측정값 한 줄 + 공복(●)/식후(■) 구분 + 100/140 기준선 */
  function vtGluBlock(list, mode, dayLimit) {
    var conv = function (arr) {
      var after = arr.some(function (x) { return x.when === '식후'; });
      return { v: Math.round(vtAvgOf(arr, function (x) { return +x.val; })), shape: after ? 'sq' : 'circle', color: after ? VCOL.after : VCOL.glu };
    };
    var pts = mode === 'month' ? vtMonthPts(list, conv) : vtDayPts(list, conv, dayLimit);
    var vals = pts.map(function (p) { return p.v; });
    var lo = Math.min(90, Math.min.apply(null, vals) - 14);
    var hi = Math.max(150, Math.max.apply(null, vals) + 16);
    var showVal = mode === 'month' || pts.length <= 6;
    var svg = vtSvg({
      n: pts.length, lo: lo, hi: hi,
      alt: '혈당 ' + (mode === 'month' ? '월별 평균' : '일별') + ' 추이 그래프 (공복·식후, 기준 100/140)',
      refs: [{ v: 100, label: '100' }, { v: 140, label: '140' }],
      lines: [{ color: VCOL.glu, labelPos: showVal ? 'above' : 'none', pts: pts.map(function (p) { return { i: p.i, v: p.v, shape: p.shape, color: p.color }; }) }],
      xLabels: vtXLabels(pts, mode === 'month' ? 6 : 5)
    });
    return '<div class="vt-block"><div class="vt-block-h"><b>혈당</b><span class="vt-leg">' +
      '<span><i class="vt-sw" style="background:' + VCOL.glu + '"></i>공복</span>' +
      '<span><i class="vt-sw sq" style="background:' + VCOL.after + '"></i>식후</span>' +
      '<span class="vt-refnote">점선 100/140</span></span></div>' + svg + '</div>';
  }

  function vtTrendCard(st) {
    var v = Object.assign({}, DEFAULT_CONFIG.vitals, st.cfg.vitals || {});
    var recs = { bp: [], glu: [] };
    st.vitals.forEach(function (x) {
      if (x.kind === 'bp' && isFinite(+x.sys) && isFinite(+x.dia)) recs.bp.push(x);
      else if (x.kind === 'glu' && isFinite(+x.val)) recs.glu.push(x);
    });
    var byT = function (a, b) { return (a.t || 0) - (b.t || 0); };
    recs.bp.sort(byT);
    recs.glu.sort(byT);
    if (!v.on && !recs.bp.length && !recs.glu.length) return '';
    var mode = App.vtrend === 'month' ? 'month' : 'day';
    var html = '<div class="card vtrend"><h3>📈 혈압·혈당 추이<span class="side">' + (mode === 'month' ? '최근 6개월' : '최근 10일') + '</span></h3>' +
      '<div class="vt-seg" role="group" aria-label="추이 보기 전환">' +
      [['day', '일별 추이'], ['month', '월별 평균']].map(function (x) {
        return '<button type="button" data-a="vtrend-mode" data-v="' + x[0] + '" class="' + (mode === x[0] ? 'on' : '') + '" aria-pressed="' + (mode === x[0] ? 'true' : 'false') + '">' + x[1] + '</button>';
      }).join('') + '</div>';
    if (!recs.bp.length && !recs.glu.length) {
      return html + '<div class="empty">기록이 쌓이면 여기에 추이가 그려져요.</div></div>';
    }
    html += vtBadges(recs);
    if (recs.bp.length) html += vtBpBlock(recs.bp, mode);
    if (recs.glu.length) html += vtGluBlock(recs.glu, mode);
    html += '<div class="footnote" style="text-align:left;margin-top:10px">하루에 여러 번 적으면 그날 평균으로 표시합니다. 점선은 참고 기준일 뿐이니 진료 때 의료진과 함께 보세요.</div>';
    return html + '</div>';
  }

  function vitalsSection(st) {
    var v = Object.assign({}, DEFAULT_CONFIG.vitals, st.cfg.vitals || {});
    var html = '<section class="sec"><h2 class="sec-title">🩺 혈압·혈당 일지<span class="count">' + (v.on ? '켜짐' : '꺼짐') + '</span></h2>' +
      vtTrendCard(st) +
      '<div class="card vitals">' +
        '<div class="row-line" style="margin-top:-8px">' +
          '<span class="r-lab">일지 쓰기</span>' +
          '<button type="button" class="switch' + (v.on ? ' on' : '') + '" data-a="toggle-vitals" aria-pressed="' + (v.on ? 'true' : 'false') + '" aria-label="혈압·혈당 일지 ' + (v.on ? '끄기' : '켜기') + '"></button>' +
        '</div>';
    if (!v.on) {
      html += '<div class="footnote" style="text-align:left">필요할 때만 켜세요. 혈압·혈당을 적어 자녀와 함께 봐요.<br>(어르신 화면에는 안 보여요)</div>';
    } else {
      html += vitalAddRow();
      html += '<div class="vitals-tip">기록을 <b>꾹 누르거나 연필(✏️) 버튼</b>을 누르면 고치거나 지울 수 있어요.</div>';
      html += '<div class="row-line"><span class="r-lab" style="font-size:16px">어르신 화면에도 버튼 표시</span>' +
        '<button type="button" class="switch' + (v.seniorBtn ? ' on' : '') + '" data-a="toggle-senior-vitals" aria-pressed="' + (v.seniorBtn ? 'true' : 'false') + '" aria-label="어르신 화면 혈압·혈당 버튼 ' + (v.seniorBtn ? '끄기' : '켜기') + '"></button></div>';
      html += vitalList(st);
    }
    html += '</div></section>';
    return html;
  }

  /* ---- ⚙️ 설정 탭 (자녀·요양보호사 공통) ---- */
  function settingsPin(st) {
    var p = pinCfg(st);
    var html = '<div class="card"><h3>🔒 방 잠금 PIN<span class="side">' + (p.on ? '켜짐 · 4자리' : '꺼짐') + '</span></h3>';
    html += '<div class="row-line"><span class="r-lab">어르신 화면(mode=senior)은 PIN 없이 바로 열기</span>' +
      '<button type="button" class="switch' + (p.seniorFree ? ' on' : '') + '" data-a="pin-senior-free" aria-pressed="' + (p.seniorFree ? 'true' : 'false') + '" aria-label="어르신 화면 PIN 없이 열기 ' + (p.seniorFree ? '끄기' : '켜기') + '"></button></div>';
    if (p.on) {
      html += '<div class="pin-state">✓ 잠금이 켜져 있어요 — ' + (p.seniorFree ? '요양보호사·자녀 화면' : '요양보호사·자녀·어르신 화면') + '을 열 때 4자리 PIN을 물어봅니다.</div>' +
        '<label class="field"><span class="lab">지금 PIN</span>' +
          '<input id="pinCur" type="password" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="4자리"></label>' +
        '<label class="field"><span class="lab">새 PIN (바꿀 때만 적기)</span>' +
          '<input id="pinNew" type="password" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="4자리"></label>' +
        '<div class="btn-row"><button type="button" class="btn-ghost" data-a="pin-change">PIN 바꾸기</button>' +
        '<button type="button" class="btn-danger" style="min-height:48px" data-a="pin-off">잠금 해제</button></div>';
    } else {
      html += '<label class="field"><span class="lab">PIN 4자리 (숫자만)</span>' +
        '<input id="pinNew" type="password" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="예: 2468"></label>' +
        '<button type="button" class="btn-ghost" style="width:100%;min-height:52px" data-a="pin-set">🔒 방 잠금 켜기</button>';
    }
    html += '<div class="footnote" style="text-align:left">폰을 잠깐 빌려 쓰는 사람에게 화면을 가리는 잠금이에요.<br>잊으면 <b>가족(방 주인) 링크</b>로만 풀 수 있어요.' +
      (Sync.room === DEMO_ROOM ? '<br><b>데모 방은 체험 모드라 PIN을 정해도 잠기지 않아요.</b> 실제 방에서는 다음에 열 때부터 잠깁니다.' : '') + '</div>';
    return html + '</div>';
  }

  function settingsBio(st) {
    var p = pinCfg(st);
    var reg = p.on ? bioReg(st) : null;
    var sup = App.bioOk === false ? false : bioSupported();
    var html = '<div class="card"><h3>👆 이 기기 지문·얼굴인식<span class="side">' +
      (reg ? '등록됨' : sup ? '등록 전' : '지원 안 함') + '</span></h3>';
    if (!p.on) {
      html += '<div class="footnote" style="text-align:left">PIN 대신 <b>지문·얼굴인식</b>으로 열어요.<br>(위에서 PIN을 먼저 켜 주세요)</div>';
    } else if (!sup) {
      html += '<div class="footnote" style="text-align:left">이 브라우저·기기에서는 지문·얼굴인식(WebAuthn)을 쓸 수 없어요. 4자리 PIN으로 열어 주세요.</div>';
    } else if (reg) {
      html += '<div class="pin-state">✓ 이 기기에 등록되어 있어요 — 잠금 화면에서 <b>👆 지문·얼굴인식으로 열기</b>를 누르면 됩니다.<br>' +
        '<span style="color:#5f6b76;font-weight:700">' + esc(reg.dev || '이 기기 지문·얼굴인식') + ' · ' + fmtShort(dayKey(kd(reg.at || Date.now()))) + ' 등록</span></div>' +
        '<button type="button" class="btn-danger" style="width:100%;min-height:50px" data-a="bio-off">이 기기 지문 등록 해제</button>';
    } else {
      html += '<button type="button" class="btn-ghost" style="width:100%;min-height:52px" data-a="bio-reg"' + (App.bioBusy ? ' disabled' : '') + '>' +
        (App.bioBusy ? '등록하는 중…' : '👆 이 기기 지문·얼굴인식으로 바로 열기 등록') + '</button>';
    }
    html += '<div class="footnote" style="text-align:left">지문 정보는 <b>이 폰에만</b> 있고 서버로 보내지 않아요.<br>PIN을 바꾸면 다시 등록해야 해요.</div>';
    return html + '</div>';
  }

  function settingsPushWeb(st) {
    var s = pwState();
    var sup = pwSupported();
    var on = !!s.sub;
    var pcfg = App.cfgDraft || st.cfg;
    var pu = Object.assign({}, DEFAULT_CONFIG.push, pcfg.push || {});
    var html = '<div class="card"><h3>🔔 푸시 알림<span class="side">이 기기</span></h3>';
    html += '<div class="push-sub">앱을 닫아 두어도 <b>잠금 화면</b>에 알림이 와요. 알림을 받으려면 <b>각 기기에서 권한을 켜 주세요</b>. 알림을 누르면 이 방이 바로 열립니다.</div>';
    if (Sync.room === DEMO_ROOM) {
      html += '<div class="footnote" style="text-align:left">데모 방은 체험용이라 푸시 구독을 저장하지 않아요. 실제 방에서 켜 주세요.</div>';
    } else if (pwIOSBlocked()) {
      html += '<div class="push-warn">📱 <b>아이폰은 아래 공유(□↑) → 홈 화면에 추가</b> 후 이 화면을 다시 열면 켤 수 있어요. (iOS 16.4 이상 · 사파리 탭에서 바로 열면 알림이 오지 않아요)</div>';
    } else if (!sup) {
      html += '<div class="push-warn">이 브라우저는 푸시 알림을 지원하지 않아요. 크롬(안드로이드)·사파리(아이폰 홈 화면 추가)에서 열어 주세요. 대신 일정의 <b>[폰 캘린더에 저장(.ics)]</b>을 쓸 수 있어요.</div>';
    } else if (s.perm === 'denied') {
      html += '<div class="push-warn">알림이 <b>차단</b>되어 있어요. 주소창 옆 자물쇠(사이트 설정) → 알림을 <b>허용</b>으로 바꾼 뒤 다시 눌러 주세요.</div>' +
        '<button type="button" class="btn-ghost" style="width:100%;min-height:52px" data-a="pw-on">🔁 권한 다시 확인</button>' +
        (on ? '<button type="button" class="btn-ghost" style="width:100%;min-height:48px;margin-top:8px" data-a="pw-off">🔕 이 기기 알림 끄기</button>' : '');
    } else if (on) {
      html += '<div class="pin-state">✓ 이 기기로 알림이 켜져 있어요 — 복약을 기록하면 가족 폰에, 미복용이 이어지면 리마인드가 와요.</div>' +
        '<div class="btn-row"><button type="button" class="btn-ghost" data-a="pw-test">🧪 내 폰으로 테스트</button>' +
        '<button type="button" class="btn-danger" style="min-height:52px" data-a="pw-off">🔕 알림 끄기</button></div>';
    } else {
      html += '<button type="button" class="btn-primary" style="width:100%" data-a="pw-on"' + (s.busy ? ' disabled' : '') + '>' +
        (s.busy ? '켜는 중…' : '🔔 이 기기 푸시 알림 켜기') + '</button>';
    }
    if (s.msg) html += '<div class="footnote" style="text-align:left;color:#a33;font-weight:700">' + esc(s.msg) + '</div>';
    /* v5.7 알림 문구에 성함 숨기기 */
    html += '<div class="row-line" style="border-top:1px solid #edf1f4;margin-top:10px;padding-top:10px"><span class="r-lab">알림 문구에 성함 넣지 않기</span>' +
      '<button type="button" class="switch' + (pu.noname ? ' on' : '') + '" data-a="push-noname" aria-pressed="' + (pu.noname ? 'true' : 'false') + '" aria-label="알림 문구에 성함 넣지 않기 ' + (pu.noname ? '끄기' : '켜기') + '"></button></div>';
    /* v5.3 — 차단·미지원 상태에서도 바로 열어 볼 수 있게 항상 보이는 그림 가이드 버튼 */
    html += '<button type="button" class="btn-ghost push-guide-btn" data-a="pw-guide">📱 아이폰 · 안드로이드 설정 그림 보기</button>';
    html += '<div class="footnote" style="text-align:left">알림에는 약 시간만 나와요. iPhone은 홈 화면에 추가해야 할 수 있어요. 기기·통신 상태에 따라 알림이 늦거나 오지 않을 수 있습니다.<br>역할마다 <b>기기 5대</b>까지 받아요. 넘으면 안 쓰는 기기에서 꺼 주세요.</div>';
    return html + '</div>';
  }

  /* v4.7 우리 약국 — 어르신·자녀 화면과 진료 요약서에 함께 보입니다 */
  function settingsPharmacy(st) {
    var cfg = App.cfgDraft || st.cfg;
    var ph = Object.assign({}, DEFAULT_CONFIG.pharmacy, cfg.pharmacy || {});
    var tk = tokensOf(st);
    /* v6.5 자녀 보기 전용 화면에선 가족 열쇠가 든 인쇄 링크를 만들지 않습니다(형제·자매가 방 주인 열쇠를 얻던 경로) */
    var roomLink = (tk.f || tk.c) && !viewOnly(st) && roleNow(st) === 'family' ? 'print-kit.html?room=' + encodeURIComponent(Sync.room) +
      '&role=' + (tk.f ? 'family' : 'caregiver') + '&name=' + encodeURIComponent(ph.name || '') +
      '&tel=' + encodeURIComponent(ph.phone || '') + '#k=' + encodeURIComponent(tk.f || tk.c) : '';
    return '<div class="card"><h3>💊 우리 약국<span class="side">' + (ph.name ? esc(ph.name) : '입력 전') + '</span></h3>' +
      '<label class="field"><span class="lab">약국 이름</span>' +
        '<input id="phName" type="text" maxlength="30" placeholder="예: 밍기적약국" value="' + esc(ph.name) + '"></label>' +
      '<label class="field"><span class="lab">전화번호 (어르신 화면에 전화 버튼)</span>' +
        '<input id="phPhone" type="tel" maxlength="20" inputmode="tel" placeholder="예: 032-000-0000" value="' + esc(ph.phone) + '"></label>' +
      '<label class="field"><span class="lab">주소 (선택 — 길찾기에 씀)</span>' +
        '<input id="phAddr" type="text" maxlength="60" placeholder="예: 서울 마포구 ○○동 …" value="' + esc(ph.addr || '') + '"></label>' +
      '<label class="field"><span class="lab">약사 상담 기록 (진료 요약서 칸 · 선택)</span>' +
        '<textarea id="phNote" class="memo" maxlength="200" style="min-height:72px;padding:10px 12px" placeholder="예: 변비 지속되어 3일째, 수분 섭취 권장 · 당뇨약 식후 복용 재안내">' + esc(cfg.pharmNote || '') + '</textarea></label>'+
      '<div class="footnote" style="text-align:left">적으면 화면 아래와 진료 요약서에 <b>약국 이름·전화</b>가 나와요.<br>[설정 저장]을 눌러야 반영돼요.</div>' +
      /* v4.8 약국 카운터·약봉투용 인쇄물 — 적어 둔 약국 이름·전화가 미리 채워집니다 */
      '<a class="btn-ghost" style="display:flex;align-items:center;justify-content:center;width:100%;min-height:50px;margin-top:10px;text-decoration:none" target="_blank" rel="noopener" href="print-kit.html' +
        (ph.name || ph.phone ? '?name=' + encodeURIComponent(ph.name || '') + '&tel=' + encodeURIComponent(ph.phone || '') : '') + '">🖨️ 약국 인쇄 키트 (안내문·QR 카드)</a>' +
      /* v4.9 이 방의 가족 링크가 들어간 QR 카드 — 가족이 직접 인쇄할 때 */
      (roomLink && roleNow(st) === 'family'
        ? '<a class="btn-ghost" style="display:flex;align-items:center;justify-content:center;width:100%;min-height:50px;margin-top:8px;text-decoration:none" target="_blank" rel="noopener" href="' + esc(roomLink) + '">🖨️ 이 방 가족 QR 안내문 인쇄</a>' +   /* v6.5 자녀 9-12 */
          '<div class="footnote" style="text-align:left;margin-top:6px">이 QR에는 <b>가족 링크</b>가 들어 있어요. 가족에게만 건네 주세요.</div>' : '') +
      /* v6.5 자녀 2-16 약국용 발급 도우미는 자녀 화면에서 숨김 */
      (roleNow(st) === 'family' ? '' :
        '<a class="btn-ghost" style="display:flex;align-items:center;justify-content:center;width:100%;min-height:50px;margin-top:8px;text-decoration:none" href="?mode=pharmacy">🏪 약국에서 새 방 발급 도우미 열기</a>' +
        '<div class="footnote" style="text-align:left">도우미는 로그인 없이 <b>30초</b> 만에 방을 만들고 가족 QR 카드를 만듭니다. 개인정보 동의는 가족이 링크를 열 때 받습니다.</div>') +
    '</div>';
  }

  /* v4.9 이 기기 화면 — 큰 글씨·진동/소리 (서버로 보내지 않는 이 기기 설정) */
  /* ---- v5.9 복약 안전 · 알림 세부 설정 ---- */
  function settingsCare(st) {
    var cfg = App.cfgDraft || st.cfg;
    var c = careCfg(cfg);
    var row = function (k, label, sub) {
      var on = !!c[k];
      return '<div class="row-line"><span class="r-lab">' + label + (sub ? '<small class="r-sub">' + sub + '</small>' : '') + '</span>' +
        '<button type="button" class="switch' + (on ? ' on' : '') + '" data-a="care-toggle" data-v="' + k + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + label + ' ' + (on ? '끄기' : '켜기') + '"></button></div>';
    };
    var html = '<div class="card"><h3>🛡️ 복약 안전<span class="side">누르면 바로 저장</span></h3>';
    html += row('mealAsk', '식후약 「식사하셨어요?」 한 번 묻기', '어르신 화면에서 체크 전에 한 번만 확인해요');
    html += row('skipNext', '놓친 약포지 번호를 다음 번호로 넘길지 묻기', '못 먹은 약을 기록할 때 번호를 넘길 수 있어요');
    html += row('refillAlert', '약이 7일분 이하일 때 리필 안내', '자녀·요양보호사 화면에 약국 전화 버튼과 함께');
    html += row('doseTimeServer', '복용 시각에 서버 확인 시각 함께 남기기', '가족·요양보호사가 다른 시각을 보면 비교할 수 있어요');
    html += '<div class="row-line" style="border-top:1px solid #edf1f4;padding-top:10px">' +
      /* v6.2 조용한 시간에 걸린 알림이 어떻게 되는지까지 설명 */
      '<span class="r-lab">🔕 조용한 시간 (알림 쉼)<small class="r-sub">' + (c.quietDigest ? '이 시간에는 알림을 보내지 않고, 끝나면 밤사이 요약으로 한 번에 알려 드려요' : '이 시간에는 알림을 보내지 않아요') + '</small></span>' +
      '<button type="button" class="switch' + (c.quietOn ? ' on' : '') + '" data-a="care-toggle" data-v="quietOn" aria-pressed="' + (c.quietOn ? 'true' : 'false') + '" aria-label="조용한 시간 ' + (c.quietOn ? '끄기' : '켜기') + '"></button></div>';
    html += '<div class="quiet-row"><input id="quietFrom" type="time" value="' + esc(c.quietFrom) + '" aria-label="조용한 시간 시작">' +
      '<span>부터</span><input id="quietTo" type="time" value="' + esc(c.quietTo) + '" aria-label="조용한 시간 끝">' +
      '<button type="button" class="btn-ghost" data-a="quiet-save">저장</button></div>';
    html += row('toCare', '요양보호사 폰에도 미복용 리마인드', '서버 정기 확인이 돌면 함께 보내요');
    html += '<div class="footnote" style="text-align:left">가족·요양보호사 알림에만 적용돼요.<br>어르신 폰의 약 알람은 그대로 울려요.</div></div>';   /* v6.5 자녀 T16·2-2 */   /* v6.2 'SQL' 대신 쉬운 말 */
    return html;
  }

  /* v5.9 처방 종료일 · 가족 한마디 — [설정 저장]으로 반영 */
  /* v6.0 알림 단계·피로 관리 — 누가 몇 분 뒤에 알림을 받을지 한 화면에서 */
  function settingsAlertPlan(st) {
    var c = careCfg(App.cfgDraft || st.cfg);
    var row = function (k, label, sub) {
      var on = !!c[k];
      return '<div class="row-line"><span class="r-lab">' + label + (sub ? '<small class="r-sub">' + sub + '</small>' : '') + '</span>' +
        '<button type="button" class="switch' + (on ? ' on' : '') + '" data-a="care-toggle2" data-v="' + k + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + label + ' ' + (on ? '끄기' : '켜기') + '"></button></div>';
    };
    var numRow = function (k, label, opts, unit) {
      return '<div class="row-line"><span class="r-lab">' + label + '</span><span class="chips row-chips">' +
        opts.map(function (n) {
          return '<button type="button" class="chipbtn' + (c[k] === n ? ' on' : '') + '" data-a="care-num" data-k="' + k + '" data-v="' + n + '" aria-pressed="' + (c[k] === n ? 'true' : 'false') + '">' + n + unit + '</button>';
        }).join('') + '</span></div>';   /* v6.1 화면 읽기 프로그램이 고른 값을 알 수 있게 aria-pressed */
    };
    var html = '<div class="card"><h3>🔔 알림 단계<span class="side">' + (c.escOn ? '켜짐' : '꺼짐') + '</span></h3>';
    /* v6.2 실제 순서(first 자녀 → care 요양보호사 → fam2 자녀)와 같게 */
    /* v6.5 자녀 2-9·T86 켜져 있으면 아래 '이렇게 알려 드려요' 한 줄만 남기고 부제는 뺍니다 */
    html += row('escOn', '미복용 알림을 단계로 넓히기', c.escOn ? '' : '기록이 없으면 자녀 → 요양보호사 → 자녀 순서로 알려요');
    if (c.escOn) {
      html += numRow('escCare', '요양보호사에게', [5, 10, 15, 30], '분 뒤');
      html += numRow('escFam', '자녀에게 한 번 더', [30, 60, 120], '분 뒤');
      /* v6.1 실제 서버 순서대로 — 첫 알림(약 시각 15분 뒤 자녀)을 기준으로 그 뒤 몇 분 */
      html += '<div class="esc-plan"><b>이렇게 알려 드려요</b> · 약 시각 15분 뒤 자녀(첫 알림) → 그로부터 ' + c.escCare + '분 뒤 요양보호사' +
        ' → ' + c.escFam + '분 뒤 자녀 한 번 더 · 서버 스케줄 간격만큼 늦을 수 있어요</div>';
    }
    html += '<div class="row-line" style="border-top:1px solid #edf1f4;padding-top:10px"><span class="r-lab">자녀에게 알리는 때<small class="r-sub">알림이 너무 많으면 자녀가 끄게 돼요</small></span></div>';
    html += '<div class="chips">' + [['instant', '바로'], ['evening', '저녁에 한 번'], ['streak', '2번 연속 놓칠 때만']].map(function (o) {
      return '<button type="button" class="chipbtn' + (c.famFreq === o[0] ? ' on' : '') + '" data-a="famfreq" data-v="' + o[0] + '" aria-pressed="' + (c.famFreq === o[0] ? 'true' : 'false') + '">' + o[1] + '</button>';
    }).join('') + '</div>';
    /* v6.1 각 선택이 실제로 하는 일을 그대로 적습니다 (서버 '저녁 요약 푸시'는 아직 없음) */
    html += '<div class="footnote" style="text-align:left">' + (c.famFreq === 'evening'
      ? '복용·못 먹음 소식은 바로 보내지 않고, 정한 시각 뒤 <b>자녀 화면 맨 위 [오늘 정리] 카드</b>로 모아 보여 드려요. 약 시각이 지나도 기록이 없을 때의 미복용 알림은 그대로 나가요.'
      : c.famFreq === 'streak'
        ? '복용 소식은 보내지 않고, <b>앞 칸에 이어 또 못 드셨을 때만</b> 바로 알려요. 미복용 알림(서버)은 그대로 나가요.'
        : '복용·못 먹음 소식을 체크하는 즉시 자녀 폰으로 보내요.') + '</div>';
    if (c.famFreq === 'evening') {
      html += '<div class="quiet-row"><input id="eveningAt" type="time" value="' + esc(c.eveningAt) + '" aria-label="저녁 요약 시각"><button type="button" class="btn-ghost" data-a="evening-save">저장</button></div>';
    }
    html += row('nudgeOn', '「오늘 기록 0건」 안부 확인', '하루에 한 번, 기록이 하나도 없으면 자녀에게 안부 알림');
    if (c.nudgeOn) {
      html += '<div class="quiet-row"><input id="nudgeAt" type="time" value="' + esc(c.nudgeAt) + '" aria-label="안부 확인 기준 시각"><button type="button" class="btn-ghost" data-a="nudge-save">저장</button></div>';
    }
    html += row('quietDigest', '조용한 시간이 끝나면 밤사이 놓친 약 요약', '아침에 한 번만 모아서 알려 줘요');
    html += row('hideCareName', '요양보호사 폰 알림에 성함 숨기기', '잠금 화면에 이름이 보이지 않게');
    html += row('followUp', '어르신 폰에서 30분 뒤 한 번 더', '첫 알람 뒤 기록이 없으면 한 번만 다시');
    html += numRow('repeat', '알람 소리·진동 반복', [1, 2, 3], '회');
    html += '<div class="footnote" style="text-align:left">단계 알림·안부 확인·밤사이 요약은 알림 서버가 보내요.</div></div>';   /* v6.5 자녀 T16·2-2 */   /* v6.2 'SQL·Edge Function' 대신 쉬운 말 */
    return html;
  }

  /* v6.0 약 종류별 주의 문구 고르기 */
  function settingsCareNotes(st) {
    var cfg = App.cfgDraft || st.cfg;
    var sel = careNotesOf(cfg);
    return '<div class="card"><h3>💊 약 종류별 주의 문구<span class="side">' + (sel.length ? sel.length + '개' : '없음') + '</span></h3>' +
      '<div class="chips">' + CARE_NOTES.map(function (n) {
        var on = sel.indexOf(n.id) >= 0;
        return '<button type="button" class="chipbtn' + (on ? ' on' : '') + '" data-a="care-note" data-v="' + n.id + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(n.t) + '</button>';
      }).join('') + '</div>' +
      '<div class="footnote" style="text-align:left">고른 문구는 <b>어르신 화면에 크게</b> 나와요. 약사가 확인한 문구예요.<br>[설정 저장]을 눌러야 반영돼요.</div></div>';
  }

  /* v6.0 기기 도움말 — 아이폰 홈 화면 · 안드로이드 절전 예외 */
  function settingsDeviceHelp() {
    return '<div class="card"><h3>📲 알림이 안 올 때<span class="side">기기별</span></h3>' +
      '<div class="dg-row"><b>아이폰</b> 사파리 → 공유 → <b>홈 화면에 추가</b> 후 그 아이콘으로 열어야 푸시가 와요.</div>' +
      '<div class="dg-row"><b>갤럭시·샤오미</b> 설정 → 배터리 → 이 사이트를 <b>제한 없음</b>으로. 절전이 켜지면 알림이 늦거나 사라져요.</div>' +
      '<div class="btn-row"><button type="button" class="btn-ghost" data-a="pw-guide">그림으로 보기</button>' +
      '<button type="button" class="btn-ghost" data-a="idle-lock">자동 잠금 ' + (idleLockMin() ? idleLockMin() + '분' : '꺼짐') + '</button></div>' +
      '<div class="footnote" style="text-align:left">공용 태블릿·요양원용이에요. 누를 때마다 10분 → 30분 → 끄기.</div></div>';
  }

  function settingsRxFam(st) {
    var cfg = App.cfgDraft || st.cfg;
    var rx = Object.assign({}, DEFAULT_CONFIG.rx, cfg.rx || {});
    var arm = !!App.rxStopArm;
    var stateRow = '<div class="rx-state' + (rxAskish(cfg) ? ' ask' : (rxStopOf(cfg) ? ' stop' : '')) + '">' +
      '<b>' + esc(rxStateText(cfg)) + '</b>' +
      (rxAskish(cfg) ? ' · 응답을 기다리는 중이에요. 그동안에도 알림은 그대로 나가요.'
        : rxStopOf(cfg) ? ' · 중단한 날: ' + fmtShort(rxStopOf(cfg)) + '. 다시 시작할 수 있어요.'
        : ' · 날짜가 지나도 확인 없이 꺼지지 않습니다.') + '</div>';
    var stateBtns = (rxAskish(cfg) || rxStopOf(cfg))
      ? '<div class="btn-row" style="margin:2px 0 10px">' +
          (rxAskish(cfg) ? '<button type="button" class="btn-primary" data-a="rx-continue">계속 먹어요</button>' +
            '<button type="button" class="btn-ghost" data-a="rx-keep-30">한 달 더</button>' : '') +
          (rxStopOf(cfg) ? '<button type="button" class="btn-primary" data-a="rx-resume">다시 시작</button>' : '') +
          '<button type="button" class="btn-ghost rx-no-btn" data-a="rx-stop">' + (rxStopOf(cfg) ? '중단 유지' : (arm ? '한 번 더' : '중단')) + '</button></div>' : '';
    var log = (st.rxLog || []).slice(-3).reverse();
    var logHtml = log.length ? '<div class="rx-log">' + log.map(function (x) {
      var lab = { continue: '계속 먹기', extend: '기간 연장', stop: '중단', resume: '다시 시작' }[x.act] || x.act;
      return '<div>' + (x.at ? fmtShort(dayKey(kd(x.at))) + ' ' + fmtHM(x.at) : '') + ' · ' + esc(lab) + (x.by ? ' (' + esc(roleName(x.by)) + ')' : '') + '</div>';
    }).join('') + '</div>' : '';
    return '<div class="card"><h3>📅 처방 기간 · 가족 한마디<span class="side">' + esc(rxStateText(cfg)) + '</span></h3>' +
      stateRow + stateBtns +
      '<label class="field"><span class="lab">처방 종료일 (지나면 확인을 여쭤요)</span>' +
        '<input id="rxEnd" type="date" value="' + esc(rx.end || '') + '"></label>' +
      '<label class="field"><span class="lab">가족 한마디 (어르신 화면에 크게 보여요)</span>' +
        '<input id="famMsg" type="text" maxlength="40" placeholder="예: 오늘도 잘 챙겨 드세요. 사랑해요" value="' + esc(cfg.famMsg || '') + '"></label>' +
      '<div class="chips" style="margin:-4px 0 8px">' +
        ['오늘도 잘 챙겨 드세요', '사랑해요', '맛있게 드세요'].map(function (c) {
          return '<button type="button" class="chipbtn" data-a="fam-preset" data-v="' + esc(c) + '">+ ' + esc(c) + '</button>';
        }).join('') +
      '</div>' +
      logHtml +
      '<div class="footnote" style="text-align:left">종료일을 비우면 계속 표시돼요.<br>가족 한마디는 요양보호사도 함께 봐요.</div></div>';
  }

  /* v6.3 입원·외박(쉬는 기간) — 중단 기간 제외 로직을 그대로 씁니다 */
  function pauseDraft(p) {
    return {
      from: App.pauseFrom != null ? App.pauseFrom : (p.from || dayKey()),
      to: App.pauseTo != null ? App.pauseTo : (p.to || ''),
      why: App.pauseWhy || p.why || 'hosp'
    };
  }
  function collectPauseForm() {
    var f = document.getElementById('psFrom'), t = document.getElementById('psTo');
    if (f) App.pauseFrom = f.value;
    if (t) App.pauseTo = t.value;
  }
  function settingsPause(st) {
    var cfg = App.cfgDraft || st.cfg;
    var p = pauseOf(cfg);
    var d = pauseDraft(p);
    var now = dayKey();
    var active = pausedOn(cfg, now);
    var over = p.on && now > p.to;
    var side = active ? '쉬는 중' : over ? '기간 지남' : p.on ? '예정' : '꺼짐';
    var chips = [['hosp', '🏥 입원'], ['out', '✈️ 외박·여행'], ['check', '🩺 건강검진']].map(function (o) {
      var on = d.why === o[0];
      return '<button type="button" class="chipbtn' + (on ? ' on' : '') + '" data-a="pause-why" data-v="' + o[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + o[1] + '</button>';
    }).join('');
    return '<div class="card pause-set"><h3>🏥 입원·외박 (쉬는 기간)<span class="side">' + side + '</span></h3>' +
      '<div class="footnote" style="text-align:left;margin:0 0 10px">입원·외박·여행 때 정해 두세요.<br>그 기간은 <b>놓친 약·알림</b>에서 빠져요. (기록은 그대로)</div>' +
      '<div class="chips" style="margin:0 0 10px">' + chips + '</div>' +
      '<label class="field"><span class="lab">시작일</span><input id="psFrom" type="date" value="' + esc(d.from) + '"></label>' +
      '<label class="field"><span class="lab">끝나는 날 (이 날까지 쉼)</span><input id="psTo" type="date" min="' + esc(d.from) + '" value="' + esc(d.to) + '"></label>' +
      '<div class="btn-row" style="margin-top:4px"><button type="button" class="btn-primary" data-a="pause-save">이 기간 저장</button>' +
      (p.on ? '<button type="button" class="btn-ghost" data-a="pause-off">쉬는 기간 끝내기</button>' : '') + '</div>' +
      '<div class="footnote" style="text-align:left">이 기간에는 알림도 멈춰요.<br>약을 아예 끊었다면 [📅 처방 기간]에 종료일을 적어 주세요.</div></div>';   /* v6.5 자녀 9-3 없는 버튼을 가리키던 문구 */
  }

  /* 어르신·요양보호사·자녀 화면에 보이는 쉬는 기간 안내 */
  function pauseScreen(st, day, where) {
    var p = pauseOf(st.cfg);
    var fam = roleNow(st) === 'family';
    var over = dayKey() > p.to;
    var lab = pauseWhyLabel(p.why);
    var nm = st.cfg.elder ? st.cfg.elder + ' 어르신' : '어르신';
    var head = over ? '쉬는 기간이 끝났어요' : (p.why === 'hosp' ? '입원 중이에요' : lab + ' 중이에요');
    var span = fmtShort(p.from) + '~' + fmtShort(p.to);
    var html = '<div class="pause-card">' +
      '<div class="pc-ico" aria-hidden="true">' + (p.why === 'hosp' ? '🏥' : p.why === 'out' ? '✈️' : '🩺') + '</div>' +
      '<div class="pc-t">' + esc(nm) + ' · ' + esc(over ? '쉬는 기간이 끝났어요' : head) + '</div>' +
      /* v6.5 어르신 2-13 어르신 화면은 짧게 */
      '<div class="pc-s">' + (where === 'senior' && !over && p.to ? esc(fmtShort(p.to)) + '까지 약 알림이 쉬어요'
        : esc(span) + ' 동안은 약 기록·알림을 세지 않아요. ' + (over ? '오늘부터 다시 챙기면 돼요.' : '끝나면 그대로 이어서 쓰시면 돼요.')) + '</div>';
    if (fam) {
      html += '<div class="btn-row" style="margin-top:12px">' +
        '<button type="button" class="btn-ghost" data-a="tab" data-v="settings">기간 바꾸기</button>' +
        '<button type="button" class="btn-primary" data-a="pause-off">' + (over ? '오늘부터 다시' : '지금 끝내기') + '</button></div>';
    } else if (where === 'senior') {
      html += '<div class="sr-next" style="margin-top:10px">가족이 정한 쉬는 기간이에요</div>';   /* v6.5 어르신 1-12 문장은 버튼이 아니게 */
    } else {
      html += '<div class="pc-foot">가족이 정한 기간이에요. 바꿀 일이 있으면 가족에게 알려 주세요.</div>' +
        (viewOnly(st) ? '' : '<div class="btn-row" style="margin-top:10px"><button type="button" class="btn-ghost" data-a="ask-family-note" data-v="pause">가족에게 확인 부탁하기</button></div>');
    }
    return html + '</div>';
  }
  /* 상단 얇은 안내 띠 — 설정·통계 탭에서도 쉬는 중임을 알 수 있게 */
  function pauseBand(st) {
    var p = pauseOf(st.cfg);
    if (!p.on || !pausedOn(st.cfg, dayKey())) return '';
    return '<div class="netbar wait" role="status"><span>' + (p.why === 'hosp' ? '🏥' : p.why === 'out' ? '✈️' : '🩺') + ' ' + esc(pauseWhyLabel(p.why)) + ' 기간이에요 (' + fmtShort(p.from) + '~' + fmtShort(p.to) + ') — 약 기록·알림을 세지 않아요</span></div>';
  }

  /* v5.9 초대 링크 유효기간 — 방 주인이 고르면 바로 저장 */
  function settingsInvite(st) {
    var exp = inviteExpOf(st);
    var opts = [['', '기한 없음'], ['90', '3개월'], ['180', '6개월'], ['365', '1년']];
    return '<div class="card"><h3>⏳ 초대 링크 유효기간<span class="side">' + (exp ? fmtShort(exp) + '까지' : '기한 없음') + '</span></h3>' +
      '<div class="chips">' + opts.map(function (o) {
        var days = exp ? Math.round((parseDay(exp).getTime() - parseDay(dayKey()).getTime()) / 864e5) : -1;
        var on = o[0] === '' ? !exp : (days > 0 && Math.abs(days - Number(o[0])) <= 20);
        return '<button type="button" class="chipbtn' + (on ? ' on' : '') + '" data-a="invite-exp" data-v="' + o[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + o[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="footnote" style="text-align:left">기한이 지나면 <b>새로 여는 사람</b>은 못 열어요. (이미 연 폰은 그대로)<br>요양보호사가 바뀌면 [링크 재발급]도 함께 써 주세요.</div></div>';
  }

  /* v5.9 알림 상태 카드 — 이 폰 구독 · 마지막 수신 · 서버 확인 · 크론 안내 */
  function settingsPushState(st) {
    var s = pwState();
    var log = pushLogGet();
    var hist = App.pushHist;
    var html = '<div class="card"><h3>🔔 알림 상태<span class="side">' + (s.sub ? '이 폰 켜짐' : '이 폰 꺼짐') + '</span></h3>' +
      '<div class="kv"><span class="k">이 폰 구독</span><span class="v">' + (s.sub ? '켜짐' : '꺼짐') + ' · 권한 ' + esc({ granted: '허용됨', denied: '차단됨', 'default': '아직 안 물어봄', unsupported: '지원 안 함' }[s.perm] || s.perm || '—') + '</span></div>' +   /* v6.2 권한 값을 우리말로 */
      '<div class="kv"><span class="k">마지막으로 받은 알림</span><span class="v">' + (log.length ? fmtShort(dayKey(kd(log[0].at))) + ' ' + fmtHM(log[0].at) + ' · ' + esc(log[0].title) : '—') + '</span></div>' +
      (hist && hist.length ? '<div class="kv"><span class="k">서버 발송 기록</span><span class="v">최근 ' + hist.length + '건 · ' + esc(String((hist[0] && (hist[0].slot || hist[0].label)) || '')) + '</span></div>' : '') +
      '<div class="kv"><span class="k">자동 리마인드(서버 정기 확인)</span><span class="v">' + cronStatusLine(st) + '</span></div>' +
      '<div class="btn-row"><button type="button" class="btn-ghost" data-a="push-state-check">서버에 확인</button>' +
        '<button type="button" class="btn-ghost" data-a="cron-check">서버 정기 확인 상태</button></div>' +
      '<div class="btn-row" style="margin-top:8px"><button type="button" class="btn-ghost" data-a="push-hist">발송 기록 보기</button></div>' +
      '<div class="footnote" style="text-align:left">서버 확인은 알림 서버에 가벼운 신호만 보냅니다(알림 발송 없음).</div></div>';   /* v6.5 자녀 T16·2-2 */   /* v6.2 'SQL' 대신 쉬운 말 */
    return html;
  }

  function settingsDisplay() {
    var bl = bigLevel();
    return '<div class="card"><h3>📱 이 기기 화면<span class="side">이 폰에만</span></h3>' +
      a2hsRow() +
      '<div class="row-line"><span class="r-lab">🔍 글씨 크기<small class="r-sub">' + (bl === 2 ? '아주 크게' : bl === 1 ? '크게' : '보통') + ' · 누를 때마다 바뀜</small></span>' +
        '<button type="button" class="btn-ghost bl-btn" data-a="big-cycle" aria-label="글씨 크기 바꾸기">' + (bl === 2 ? '아주 크게' : bl === 1 ? '크게' : '보통') + '</button></div>' +
      '<div class="row-line"><span class="r-lab">🌙 다크 모드<small class="r-sub">밤에 화면이 덜 밝게</small></span>' +
        '<button type="button" class="switch' + (darkOn() ? ' on' : '') + '" data-a="dark-toggle" aria-pressed="' + (darkOn() ? 'true' : 'false') + '" aria-label="다크 모드 ' + (darkOn() ? '끄기' : '켜기') + '"></button></div>' +
      '<div class="row-line"><span class="r-lab">🔔 진동·효과음</span>' +
        '<button type="button" class="switch' + (fxOn() ? ' on' : '') + '" data-a="fx-toggle" aria-pressed="' + (fxOn() ? 'true' : 'false') + '" aria-label="진동·효과음 ' + (fxOn() ? '끄기' : '켜기') + '"></button></div>' +
      '<div class="row-line"><span class="r-lab">🎵 버튼 소리<small class="r-sub">' + (fxStyle() === 'click' ? '짧은 클릭' : fxStyle() === 'chime' ? '세 음 차임' : '기본 삐') + '</small></span>' +
        '<button type="button" class="btn-ghost bl-btn" data-a="fx-style-cycle" aria-label="버튼 소리 바꾸기">바꾸기</button></div>' +
      '<div class="row-line"><span class="r-lab">🗣️ 「약 먹었어요」 음성 안내<small class="r-sub">체크하면 다음 약 시간까지 알려 줘요</small></span>' +
        '<button type="button" class="switch' + (ttsOn() ? ' on' : '') + '" data-a="tts-toggle" aria-pressed="' + (ttsOn() ? 'true' : 'false') + '" aria-label="음성 안내 ' + (ttsOn() ? '끄기' : '켜기') + '"></button></div>' +
      voiceNote() +
      '<div class="row-line"><span class="r-lab">🦻 소리가 잘 안 들려요<small class="r-sub">진동을 길게, 알림을 놓치지 않게</small></span>' +
        '<button type="button" class="switch' + (lsGet(devKey('hard')) === '1' ? ' on' : '') + '" data-a="hard-toggle" aria-pressed="' + (lsGet(devKey('hard')) === '1' ? 'true' : 'false') + '" aria-label="큰 소리 알림 ' + (lsGet(devKey('hard')) === '1' ? '끄기' : '켜기') + '"></button></div>' +
      '<div class="row-line"><span class="r-lab">💡 약 시간에 화면 꺼지지 않기<small class="r-sub">큰 버튼이 보이는 동안만</small></span>' +
        '<button type="button" class="switch' + (wakeOn() ? ' on' : '') + '" data-a="wake-toggle" aria-pressed="' + (wakeOn() ? 'true' : 'false') + '" aria-label="화면 켜짐 유지 ' + (wakeOn() ? '끄기' : '켜기') + '"></button></div>' +
      '<div class="footnote" style="text-align:left">이 폰에만 저장돼요.<br>어르신 폰은 어르신 화면 [⚙️ 설정]에서 바꿔요.</div>' +
    '</div>';
  }

  function settingsLinks(st) {
    var tk = tokensOf(st);
    var has = !!(tk.s || tk.c || tk.f);
    var isDemo = Sync.room === DEMO_ROOM;
    var html = '<div class="card"><h3>🔗 초대 링크<span class="side">' + (has ? '역할별 전용 링크' : '방 번호 링크') + '</span></h3>';
    html += '<div class="footnote" style="text-align:left;margin:0 0 10px">링크마다 여는 화면이 다릅니다. 공유 창에서 QR도 바로 보여 줄 수 있어요.' +
      (isDemo ? '<br><b>데모 방</b>은 체험 모드예요. 모든 링크가 늘 열려 있고, 누른 기록은 <b>이 기기에만</b> 남아요.' : '') + '</div>';
    if (has) {
      /* v6.2 '토큰' 대신 '열쇠' */
      html += '<div class="row-line"><span class="r-lab">🔒 전용 열쇠 링크만 허용</span>' +
        '<button type="button" class="switch' + (st.cfg.tokenOnly ? ' on' : '') + '" data-a="token-only" aria-pressed="' + (st.cfg.tokenOnly ? 'true' : 'false') + '" aria-label="전용 열쇠 링크만 허용 ' + (st.cfg.tokenOnly ? '끄기' : '켜기') + '"></button></div>' +
        '<div class="footnote" style="text-align:left">켜 두면 <b>전용 링크</b>로만 열려요.<br>요양보호사가 바뀌면 [재발급]으로 예전 링크를 끊으세요.</div>';
    } else {
      html += '<button type="button" class="btn-ghost" style="width:100%;min-height:50px" data-a="token-issue">🔐 역할별 전용 링크 만들기</button>' +
        '<div class="footnote" style="text-align:left">한 번 만들면 어르신·요양보호사·자녀 링크가 각각 다른 열쇠를 가집니다.</div>';
    }
    html += '<div class="btn-row" style="margin-top:10px"><button type="button" class="btn-ghost" data-a="share">🔗 공유·QR 열기</button>' +
      (has && !isDemo && roleNow(st) === 'family' && !viewOnly(st) ? '<button type="button" class="btn-ghost" data-a="token-reissue-c">' + (App.cReissueArm && Date.now() - App.cReissueArm < 6000 ? '⚠️ 한 번 더 누르면 끊겨요' : '🔄 요양보호사 재발급') + '</button>' : '') + '</div>';
    if (has && !isDemo && roleNow(st) !== 'family') {
      html += '<div class="footnote" style="text-align:left">요양보호사 링크 재발급은 <b>자녀(방 주인) 링크</b>에서만 할 수 있어요.</div>';
    }
    return html + '</div>';
  }

  /* ---------------- v4.0 데이터 · 백업 · 앱 정보 ---------------- */
  function downloadFile(name, text, mime) {
    try {
      var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { try { URL.revokeObjectURL(url); a.remove(); } catch (e) {} }, 1500);
      return true;
    } catch (e) { return false; }
  }
  function opsBytes() {
    var s = '';
    try { s = JSON.stringify(Array.from(Sync.ops.values())); } catch (e) { return 0; }
    return s.length;
  }
  /* v4.7 — 내보내기에서 방 열쇠·PIN을 빼기 (병원·보험사에 보내도 방을 공개하지 않게) */
  function stripSecrets(cfg) {
    var c = clone(cfg || {});
    delete c.tokens;
    delete c.tokenOnly;
    delete c.pin;
    delete c.people;   /* v7.0.2 명부에는 사람별 열쇠가 들어 있어 백업 파일에서 뺍니다 */
    return c;
  }
  /* v7.0.2 받은 사람 명부 — 서버 명부(keys.people)가 가족 기기에 내려온 경우에만 보여 줍니다(읽기 전용).
     명부가 없으면(예전 방·서버 미적용) 아무것도 그리지 않아 빈 카드가 생기지 않습니다. 열쇠 값은 그리지 않습니다. */
  function peopleCard(st) {
    if (roleNow(st) !== 'family' || viewOnly(st) || Sync.room === DEMO_ROOM) return '';
    var pp = st.cfg && Array.isArray(st.cfg.people) ? st.cfg.people : [];
    pp = pp.filter(function (p) { return p && typeof p === 'object' && /^(family|care|caregiver|view)$/.test(String(p.r || '')); });
    if (!pp.length) return '';
    var ROLE = { family: '👪 가족', care: '👩‍⚕️ 요양보호사', caregiver: '👩‍⚕️ 요양보호사', view: '👀 보기 전용' };
    var mine = App.k || storedToken() || '';
    var rows = pp.slice(0, 8).map(function (p) {
      var me = mine && p.t && String(p.t) === mine;
      return '<li><span class="pp-r">' + ROLE[p.r] + '</span> <b>' + esc(String(p.n || '이름 없음').slice(0, 12)) + '</b>' +
        (me ? ' <small class="pp-me">이 기기</small>' : '') + '</li>';
    }).join('');
    return '<div class="card pp-card"><h3>🧾 링크 받은 사람<span class="side">' + pp.length + '명</span></h3>' +
      '<ul class="pp-list">' + rows + '</ul>' +
      '<div class="footnote" style="text-align:left">서버 명부에 적힌 사람이에요. 링크를 새로 만들면 예전 사람의 링크는 끊겨요.</div></div>';
  }
  function exportJson(st) {
    var cfgSafe = stripSecrets(st.cfg);
    var opsSafe = Array.from(Sync.ops.values()).map(function (o) {
      if (o && o.k === 'config' && o.v) return Object.assign({}, o, { v: stripSecrets(o.v) });
      return o;
    });
    var payload = {
      안내: '이 파일에는 방 열쇠(가족·요양보호사·어르신 링크)와 방 잠금 PIN이 들어 있지 않습니다. 병원·보험 제출에 쓸 수 있습니다. 열쇠는 앱 [설정 → 내 가족 링크 백업]에서 따로 보관하세요.',
      app: '안심핑', build: BUILD, exported_at: new Date().toISOString(),
      room: Sync.room,
      consent_at: lsGet(CONSENT_ROOM + Sync.room) || lsGet(CONSENT_KEY) || '',
      config: cfgSafe, sched: st.sched, days: st.days, meds: st.meds, vitals: st.vitals,
      ops: opsSafe
    };
    var ok = downloadFile('ansim-' + Sync.room + '-' + dayKey() + '.json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    toast(ok ? '백업 파일을 저장했어요 — 방 열쇠는 들어 있지 않아요' : '저장하지 못했어요');
  }
  /* v6.2 문자 앱 주소 — 아이폰은 '?body=' 를 버리므로 '&body=' 를 씀 */
  function smsHref(tel, body) {
    var ios = /iPhone|iPad|iPod/.test((navigator && navigator.userAgent) || '');
    return 'sms:' + (tel || '') + (ios ? '&body=' : '?body=') + encodeURIComponent(body || '');
  }
  function csvEsc(v) {
    var s = String(v == null ? '' : v);
    /* v6.2 엑셀 수식 주입 막기 — = + - @ 로 시작하는 글은 앞에 ' 를 붙임 (숫자·'-' 한 글자는 그대로) */
    if (typeof v !== 'number' && s.length > 1 && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function exportCsv(st) {
    var rows = [['날짜', '시간', '구분', '내용', '약포지', '비고']];
    st.events.slice().sort(function (a, b) { return (a.t || 0) - (b.t || 0); }).forEach(function (o) {
      rows.push([
        o.date || '',
        o.t ? fmtHM(o.t) : '',
        o.k === 'slot' ? '정규 복약' : o.k === 'vital' ? '혈압·혈당' : o.k === 'medtake' ? '약 복용' : o.k === 'prn' ? '필요시 약' : o.k === 'mood' ? '컨디션' : o.k === 'task' ? '일정' : o.k === 'handover' ? '인수인계' : o.k === 'memo' ? '메모' : o.k,
        eventLabel(o, st),
        o.p ? pouchShort(o.p, o.pt || pouchCfg(st).total) : '',
        o.v === false || o.delta < 0 ? '취소·되돌림' : ''
      ]);
    });
    Object.keys(st.days).sort().forEach(function (k) {
      var d = st.days[k];
      if (d.memo) rows.push([k, '', '한 줄 메모', d.memo, '', '']);
      if (d.handover && d.handover.v) rows.push([k, '', '인수인계', d.handover.v, '', '']);
    });
    var txt = '\ufeff' + rows.map(function (r) { return r.map(csvEsc).join(','); }).join('\r\n');
    var ok = downloadFile('ansim-' + Sync.room + '-' + dayKey() + '.csv', txt, 'text/csv;charset=utf-8');
    toast(ok ? '표로 저장했어요' : '저장하지 못했어요');
  }
  function errorReport(st) {
    var errs = (window.__errs || []).slice(-10);
    return [
      '안심핑 오류 신고',
      '버전: ' + BUILD + ' (' + BUILD_AT + ')',
      '주소: ' + location.href.replace(/(k=)[^&#]+/gi, '$1***'),
      '방: ' + Sync.room + ' · 모드: ' + App.mode,
      '연결: ' + Sync.adapter + ' / ' + Sync.apiMode + ' / ' + Sync.status + ' / 대기 ' + Sync.pendingCount(),
      '기기: ' + navigator.userAgent,
      '시각: ' + new Date().toISOString(),
      '오류: ' + (errs.length ? errs.join(' | ') : '없음')
    ].join('\n');
  }
  /* v4.7 — 마지막 약 설정 변경(누가·언제)과 동의 기록 확인 */
  function lastCfgChange() {
    var best = null;
    Sync.ops.forEach(function (o) {
      if (!o || o.k !== 'config' || !o.by) return;
      if (!best || (o.t || 0) > (best.t || 0)) best = o;
    });
    return best;
  }
  function hasConsentOp() {
    var found = false;
    Sync.ops.forEach(function (o) { if (o && o.k === 'consent' && !(o.v && o.v.withdrawn)) found = true; });
    return found;
  }
  function roleName(r) {
    return r === 'family' ? '자녀' : r === 'senior' ? '어르신' : r === 'caregiver' ? '요양보호사' : r === 'view' ? '보기 전용' : '이 기기';   /* v6.5 자녀 8-2 */
  }
  function settingsData(st) {
    var kb = Math.round(opsBytes() / 102.4) / 10;
    var consentAt = lsGet(CONSENT_ROOM + Sync.room) || lsGet(CONSENT_KEY) || '';
    var cd = consentAt ? new Date(consentAt) : null;
    var consentTxt = (cd && !isNaN(cd.getTime())) ? fmtShort(dayKey(cd)) + ' ' + pad(cd.getHours()) + ':' + pad(cd.getMinutes()) : '—';
    var lastSync = Sync.lastRecv ? fmtHM(Sync.lastRecv) : '—';
    var lc = lastCfgChange();
    var savedAt = lastOpAt();
    var savedDays = savedAt ? Math.floor((Date.now() - savedAt) / 864e5) : 0;
    var nOps = Sync.ops.size;
    var html = '';
    html += '<div class="card"><h3>🔐 개인정보 · 동의<span class="side">' + (consentAt ? '동의함' : '확인 필요') + '</span></h3>' +
      '<div class="kv"><span class="k">동의 시각</span><span class="v">' + consentTxt + '</span></div>' +
      (hasConsentOp() || Sync.room === DEMO_ROOM ? '' : '<div class="consent-banner">🤝 동의 기록이 아직 없어요.<br>아래 [동의 내용 보기] → [동의하고 시작]을 한 번 눌러 주세요.</div>') +
      '<div class="btn-row"><a class="btn-ghost" href="' + PRIVACY_URL + '" target="_blank" rel="noopener" style="text-decoration:none;display:flex;align-items:center;justify-content:center">📄 처리방침·약관</a>' +
      '<button type="button" class="btn-ghost" data-a="consent-view">동의 내용 보기</button></div>' +
      '<button type="button" class="btn-ghost" style="width:100%;margin-top:8px;min-height:46px" data-a="consent-withdraw">동의 철회 · 기록 삭제</button>' +
      '<div class="footnote" style="text-align:left">철회하면 모든 기기에서 기록이 지워져요.<br>링크는 그대로라 다시 동의하면 이어 쓸 수 있어요.</div></div>';

    /* v6.5 자녀 1-13 가족 링크 백업 카드는 [🔒 링크·보안] 맨 위로 옮겼습니다(famLinkCard) */
    return html + settingsDataRest(st, { lastSync: lastSync, lc: lc, savedAt: savedAt, savedDays: savedDays, nOps: nOps, kb: kb });
  }
  /* v4.7 가족 링크 백업 — 백업 파일과 따로 보관 (v6.5 자녀 4-4 보기 전용 화면에서는 그리지 않음) */
  function famLinkCard(st) {
    var html = '';
    if (roleNow(st) === 'family' && Sync.room !== DEMO_ROOM && !viewOnly(st)) {
      var rcCode = recoveryCode(st);
      html += '<div class="card famlink-card"><h3>🔑 내 가족 링크 백업<span class="side">열쇠</span></h3>' +
        '<div class="fl-sub">이 링크가 이 방의 <b>유일한 열쇠</b>예요. 폰을 바꾸거나 브라우저 기록을 지우기 전에 복사해 두세요.</div>' +
        '<div class="sh-qr">' + qrSvg(linkFor('family', st), 148) + '</div>' +
        '<div class="btn-row"><button type="button" class="btn-primary" data-a="share-link" data-v="family">💬 카톡 보내기</button>' +
        '<button type="button" class="btn-ghost" data-a="copy-family">링크 복사</button></div>' +
        (rcCode
          ? '<div class="rc-box"><div class="rc-lab">종이에 적어 둘 복구 코드</div><div class="rc-code">' + rcCodeHtml(rcCode) + '</div>' +
            '<div class="rc-sub">링크를 잃어도 이 코드로 다시 열어요.<br><b>가족만</b> 보관하세요.</div>' +
            '<div class="btn-row" style="margin-top:8px"><button type="button" class="btn-ghost" data-a="rc-copy">복구 코드 복사</button></div></div>' : '') +
        /* v7.0.2 첫 화면 '첫 할 일'의 보관 안내 줄을 끄는 곳 */
        (roomNewTip() ? '<div class="btn-row" style="margin-top:8px"><button type="button" class="btn-ghost" data-a="newroom-tip-done">✅ 보관했어요</button></div>' : '') +
        '<div class="footnote" style="text-align:left">⚠️ 이 링크는 <b>가족 전용</b>이에요. 요양보호사에게는 첫 화면의 <b>[요양보호사에게 보내기]</b>로 보내 주세요.</div>' +
      '</div>';
    }
    return html;
  }
  function settingsDataRest(st, o) {
    var lastSync = o.lastSync, lc = o.lc, savedAt = o.savedAt, savedDays = o.savedDays, nOps = o.nOps, kb = o.kb;
    var html = '';
    /* v4.9 오프라인 저장 대기 — 무엇이 기다리는지 보고 직접 다시 보냅니다 */
    var qn = Sync.pendingCount();
    if (qn) {
      html += '<div class="card"><h3>⏳ 저장 대기<span class="side">' + qn + '건</span></h3>' +
        '<div class="footnote" style="text-align:left;margin:0 0 8px">연결되면 자동으로 보내요. 계속 안 되면 [지금 보내기]를 눌러 주세요. 기록은 이 기기에 그대로 남아 있습니다.</div>';
      html += '<div class="q-list">';
      /* v6.5 C7-09 오래된(누른) 순서로 · 날짜도 함께 */
      Array.from(Sync.queue.values()).sort(function (a, b) { return ((a.rt || a.t || 0) - (b.rt || b.t || 0)); }).slice(0, 4).forEach(function (o) {
        var ts = o.rt || o.t;
        html += '<div class="q-row"><span>' + esc(eventLabel(o, st)) + '</span><span>' + (o.date ? esc(fmtShort(o.date)) + ' ' : '') + (ts ? fmtHM(ts) : '') + '</span></div>';
      });
      if (qn > 4) html += '<div class="q-more">외 ' + (qn - 4) + '건</div>';
      html += '</div><button type="button" class="btn-ghost" style="width:100%;min-height:48px;margin-top:8px" data-a="retry-now">지금 보내기</button></div>';
    }

    /* v6.3 서버가 거절한 기록 — 대기열과 따로 보여 주고, 다시 보내기/정리를 직접 고릅니다 */
    var fn = Sync.failedCount();
    if (fn) {
      html += '<div class="card fail-card"><h3>⚠️ 보내지 못한 기록<span class="side">' + fn + '건</span></h3>' +
        '<div class="footnote" style="text-align:left;margin:0 0 8px">서버가 받아들이지 않은 기록이에요. <b>이 폰에는 그대로 남아 있고</b>, 화면·요약서에도 보입니다. 링크·설정을 고친 뒤 [다시 보내기]를 눌러 주세요.</div>' +
        '<div class="q-list">';
      Array.from(Sync.failed.values()).slice(0, 4).forEach(function (o) {
        html += '<div class="q-row"><span>' + esc(eventLabel(o, st)) + '</span><span>' + (o.t ? fmtHM(o.t) : '') + ' · ' + esc(failReason(o._code)) + '</span></div>';
      });
      if (fn > 4) html += '<div class="q-more">외 ' + (fn - 4) + '건</div>';
      html += '</div><div class="btn-row"><button type="button" class="btn-ghost" data-a="failed-retry">다시 보내기</button>' +
        '<button type="button" class="btn-ghost" data-a="failed-clear">목록에서 지우기</button></div>' +
        '<div class="footnote" style="text-align:left">지우면 다시 보낼 수 없어 <b>가족 화면에는 끝내 보이지 않아요</b>' +
        (Array.from(Sync.failed.values()).some(function (o) { return String(o._code) === '42501'; }) ? ' · 링크 권한이 끝났다면 가족에게 새 링크를 받은 뒤 [다시 보내기]를 눌러 주세요' : '') + '.</div></div>';
    }

    html += '<div class="card"><h3>📦 내 기록 백업<span class="side">' + kb + 'KB</span></h3>' +
      '<div class="kv"><span class="k">저장 대기</span><span class="v">' + Sync.pendingCount() + '건 · 마지막 동기화 ' + lastSync + '</span></div>' +
      '<div class="btn-row"><button type="button" class="btn-ghost" data-a="export-json">백업 파일 저장</button>' +
      '<button type="button" class="btn-ghost" data-a="export-csv">표(CSV)로 저장</button></div>' +
      '<button type="button" class="btn-ghost" style="width:100%;margin-top:8px;min-height:48px" data-a="export-enc">🔒 비밀번호로 잠근 백업 저장</button>' +
      '<button type="button" class="btn-ghost" style="width:100%;margin-top:6px;min-height:48px" data-a="enc-open">🔓 암호화 백업 열어 보기</button>' +
      '<button type="button" class="btn-ghost" style="width:100%;margin-top:6px;min-height:48px" data-a="print-week">🖨️ 주간 종이 체크표 인쇄</button>' +
      '<button type="button" class="btn-ghost" style="width:100%;margin-top:6px;min-height:48px" data-a="recover-guide">🚨 폰을 잃어버렸을 때</button>' +
      '<div class="footnote" style="text-align:left">폰을 바꾸거나 그만둘 때 저장해 두세요.<br><b>백업 파일엔 방 열쇠가 없어</b> 병원·보험 제출에 써도 돼요.<br>열쇠는 <b>가족 링크</b>로 따로 보관하세요.</div></div>';

    /* v5.9 최근 열람 기록 */
    html += accessCard(st);

    html += '<div class="card"><h3>🗑 방 정리<span class="side">방 ' + esc(Sync.room) + '</span></h3>' +
      (roleNow(st) === 'family'
        ? '<div class="btn-row"><button type="button" class="btn-danger" data-a="room-purge">이 방 데이터 전체 초기화</button></div>'
        : '<div class="footnote" style="text-align:left;margin:0 0 10px">방 초기화는 <b>방 주인(자녀) 링크</b>에서만 할 수 있어요.</div>') +
      '<button type="button" class="btn-ghost" style="width:100%;margin-top:8px;min-height:48px" data-a="room-leave">이 기기에서 방 나가기</button>' +
      '<div class="footnote" style="text-align:left"><b>초기화</b>: 모든 기기의 기록을 지워요. 설정·링크는 남고, 되돌릴 수 없어요.<br><b>나가기</b>: 이 폰의 사본만 지워요. 서버 기록은 남아요.</div></div>';

    /* v6.5 자녀 2-4·[90]·T90 개발용 숫자(빌드·연결·기록 수·첫 화면)는 [자세히] 안으로, 7-7 서버 연결 문구 */
    html += '<div class="card"><h3>ℹ️ 앱 정보<span class="side">' + BUILD + '</span></h3>' +
      '<div class="kv"><span class="k">마지막 저장</span><span class="v">' + (savedAt ? (savedDays ? savedDays + '일 전' : '오늘') : '—') + ' · 마지막 사용 후 180일이 지나면 정리됩니다</span></div>' +
      (lc ? '<div class="kv"><span class="k">약 설정 변경</span><span class="v">' + esc(roleName(lc.by)) + ' · ' + fmtShort(dayKey(kd(lc.t))) + ' ' + fmtHM(lc.t) + '</span></div>' : '') +
      '<div class="kv"><span class="k">서버</span><span class="v">' + (Sync.room === DEMO_ROOM ? '체험 방 (이 기기에만 저장)' : Sync.adapter !== 'supabase' ? '연결 안 됨 · 기록은 이 폰에 보관 중' :
        (Sync.apiMode === 'rpc' ? '연결됨 (서버가 열쇠 확인)' : '연결됨 (기본 저장)')) + '</span></div>' +
      /* v7.0.3 P1-5 무료·유료 경계(글만 — 이번 버전에 결제 기능 없음). help.html 요금표와 같은 값.
         결제 설계 메모(v7.1 결제 화면): 방마다 room_paid 표시(서버 rooms 행) 또는 결제 코드 입력 방식 중 하나.
         무료 기능은 결제 여부와 상관없이 그대로 동작해야 합니다 */
      '<div class="kv"><span class="k">무료로 계속</span><span class="v">방 1개 · 가족 4역할 · 모든 기능 · 알림</span></div>' +
      '<div class="kv"><span class="k">유료 후보(예정)</span><span class="v">어르신 여러 분(방 2개 이상) · 역할당 기기 6대 이상 · 진료용 요약서 보관함(1년)</span></div>' +
      /* v7.2.6 예정 요금 오해 방지 — 접힘 제목 바로 위·옆에서 지금은 모두 무료이고 앱 안에 결제가 없다는 점을 먼저 밝힙니다 */
      '<div class="footnote" style="text-align:left;margin:2px 0"><b>지금은 모든 기능이 무료이고 앱 안에 결제하는 곳이 없어요.</b> 아래 ‘예정 요금’은 아직 시작하지 않은 예정안입니다.</div>' +
      '<details class="app-more"><summary>예정 요금 보기 (예정안 · 지금은 모두 무료, 결제 없음)</summary>' +
        '<div class="kv"><span class="k">가족 플러스</span><span class="v">월 2,900원 / 연 29,000원</span></div>' +
        '<div class="kv"><span class="k">방문요양센터</span><span class="v">월 150,000원 (얼리버드 99,000원)</span></div>' +
        '<div class="kv"><span class="k">동료 약국</span><span class="v">월 50,000원</span></div>' +
        '<div class="footnote" style="text-align:left;margin:6px 0 0"><b>지금은 모든 기능이 무료이고 앱 안에 결제하는 곳이 없어요.</b> 위 금액은 아직 시작하지 않은 예정안이라 지금 내는 돈이 아닙니다. 유료 기능이 생기면 <b>시작 30일 전</b>에 앱과 도움말에서 먼저 알려 드리고, 지금 쓰는 방 1개와 모든 기능은 <b>계속 무료</b>로 둡니다.</div>' +
      '</details>' +
      '<details class="app-more"><summary>자세히 (문의할 때 필요해요)</summary>' +
        '<div class="kv"><span class="k">빌드</span><span class="v">' + BUILD + ' · ' + BUILD_AT + '</span></div>' +
        '<div class="kv"><span class="k">연결</span><span class="v">' + (Sync.adapter === 'supabase' ? '클라우드' : '이 기기') + (Sync.apiMode ? ' · ' + (Sync.apiMode === 'rpc' ? '서버 기능' : '기본 저장') : '') + '</span></div>' +
        '<div class="kv"><span class="k">기록</span><span class="v">' + nOps.toLocaleString('ko-KR') + ' / 50,000건' + (nOps > 45000 ? ' · 오래된 사진·기록을 정리해 주세요' : '') + '</span></div>' +
        '<div class="kv"><span class="k">상태</span><span class="v">' + (navigator.onLine ? '온라인' : '오프라인') + ' · 저장 대기 ' + Sync.pendingCount() + '건 · 마지막 동기화 ' + lastSync + '</span></div>' +
        (App.firstPaint ? '<div class="kv"><span class="k">첫 화면</span><span class="v">' + (App.firstPaint / 1000).toFixed(2) + '초</span></div>' : '') +
      '</details>' +
      (nOps > 45000 ? '<div class="footnote" style="text-align:left">기록이 많이 쌓였어요 — 오래된 사진·기록을 정리해 주세요.</div>' : '') +
      '<button type="button" class="btn-primary" style="width:100%;min-height:52px;margin-bottom:8px" data-a="support-open">🛠️ 1:1 오류 문의 (사진 첨부)</button>' +
      '<div class="btn-row"><button type="button" class="btn-ghost" data-a="err-copy">오류 신고 내용 복사</button>' +
      '<a class="btn-ghost" href="mailto:angelsanho@gmail.com" style="text-decoration:none;display:flex;align-items:center;justify-content:center">✉️ 메일</a></div>' +
      '<div class="footnote" style="text-align:left">문의·사진은 <b>30일 뒤 자동 삭제</b> · <a href="help.html#price">요금·유료 기능 안내</a> · <a href="' + PRIVACY_URL + '" target="_blank" rel="noopener">개인정보 처리방침·이용약관</a></div></div>';
    return html;
  }

  /* =========================================================
     v6.4 1:1 오류 문의 — 사진 2장까지(자동 축소), 30일 뒤 자동 삭제
     - 작심삼공일과 같은 서버 함수(support_submit/support_my_list)를 씁니다
     - 표에 직접 닿지 않고 함수로만 주고받습니다
     - 내 문의는 이 기기·방의 열쇠 해시로만 다시 볼 수 있습니다
     ========================================================= */
  var SUP_APP = 'ansim';
  /* 화면의 분류 → 서버 분류(작심삼공일과 공유: screen/notify/tree/witness/other).
     '기록·동기화'는 서버 목록에 없어 other 로 보내고, 목록에서는 '기타'로 보입니다. */
  var SUP_CATS = [
    { v: 'screen', s: 'screen', t: '화면 오류' },
    { v: 'notify', s: 'notify', t: '알림' },
    { v: 'sync', s: 'other', t: '기록·동기화' },
    { v: 'etc', s: 'other', t: '기타' }
  ];
  var SUP_CODE = 'ansim:support:code';          /* 방이 없을 때 쓰는 이 기기 문의 코드 */
  var SUP_PHOTO_CHARS = 400000;                 /* 사진 1장 dataURL 상한(서버 42만 자보다 낮게) */

  function supCat(v) {
    for (var i = 0; i < SUP_CATS.length; i++) if (SUP_CATS[i].v === v) return SUP_CATS[i];
    return SUP_CATS[0];
  }
  function supCatLabel(v) {
    var k = String(v || '');
    if (k === 'screen') return '화면 오류';
    if (k === 'notify') return '알림';
    if (k === 'sync') return '기록·동기화';
    if (k === 'tree') return '나무·편지';
    if (k === 'witness') return '증인·공유';
    return '기타';
  }
  /* 이 기기 문의 코드 — 방이 없거나 체험 방일 때만 씁니다(기기에만 보관) */
  function supCode() {
    var c = lsGet(SUP_CODE);
    if (c && /^SC[A-Za-z0-9]{8,40}$/.test(c)) return c;
    var r = '';
    try {
      var buf = new Uint8Array(16);
      if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(buf);
      for (var i = 0; i < buf.length; i++) r += ('0' + buf[i].toString(16)).slice(-2);
    } catch (e) { r = ''; }
    if (!r || /^0+$/.test(r)) r = fnv16(String(Date.now())) + fnv16(String(Math.random()));
    c = 'SC' + r.toUpperCase();
    lsSet(SUP_CODE, c);
    return c;
  }
  /* SHA-256 → hex. 브라우저 암호 기능을 못 쓰는 환경에서는 같은 계산을 직접 합니다. */
  function sha256Hex(str) {
    var s = String(str == null ? '' : str);
    if (window.crypto && crypto.subtle && crypto.subtle.digest && window.TextEncoder) {
      try {
        return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(function (buf) {
          return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
        }).catch(function () { return sha256Fallback(s); });
      } catch (e) {}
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
  /* 내 문의를 다시 볼 열쇠 — 방이 있으면 방+내 열쇠, 없으면 이 기기 문의 코드 */
  function supportLookupHash() {
    var room = String(Sync.room || '');
    /* v6.5 열쇠가 없으면(입장 모드 등) 방 번호만으로 계산되지 않게 — 이 기기 문의 코드로 */
    var k = room ? (App.k || lsGet('ansim:ktoken:' + room) || '') : '';
    if (room && room !== DEMO_ROOM && k) {
      return sha256Hex('ansim-support-v1|' + room + '|' + k);
    }
    return sha256Hex('ansim-support-dev-v1|' + supCode());
  }
  function supportState() {
    /* v6.5 보내기 오류(sendErr)와 목록 오류(listErr)를 나눠, 목록 오류가 보내기 실패처럼 보이지 않게 */
    if (!App.sup) App.sup = { cat: 'screen', title: '', body: '', photos: [], busy: false, list: null, sendErr: '', listErr: '', note: '', compressing: 0 };
    return App.sup;
  }
  function supCollect() {
    var s = supportState();
    var ti = document.getElementById('supTitle');
    var bo = document.getElementById('supBody');
    if (ti) s.title = ti.value;
    if (bo) s.body = bo.value;
  }
  function supSheetVisible() {
    var sh = document.getElementById('sheet');
    return !!(sh && !sh.hidden && sh.querySelector && sh.querySelector('.sup-sheet'));
  }
  /* 사진 축소 — 가로 최대 1000px · JPEG 0.72에서 시작, 40만 자(약 300KB)를 넘으면 한 단계씩 더 줄입니다 */
  function compressSupportPhoto(file, cb) {
    var objUrl = '';
    try { if (window.URL && URL.createObjectURL) objUrl = URL.createObjectURL(file); } catch (e) { objUrl = ''; }
    var done = function (u) { if (objUrl) { try { URL.revokeObjectURL(objUrl); } catch (e) {} } cb(u); };
    var start = function (src) {
      var img = new Image();
      img.onerror = function () { if (objUrl && src === objUrl) read(); else done(null); };
      img.onload = function () {
        try {
          var w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
          if (!w0 || !h0) { done(null); return; }
          var steps = [[1000, 0.72], [900, 0.68], [800, 0.62], [700, 0.56], [600, 0.5], [500, 0.45]];
          var url = '';
          /* v6.5 결과가 진짜 JPEG 인지 확인 — 화면 한계를 넘으면 브라우저가 빈 그림("data:,")을 돌려줍니다 */
          var okUrl = function (u) { return !!u && u.indexOf('data:image/jpeg;base64,') === 0 && u.length > 200 && u.length <= SUP_PHOTO_CHARS; };
          for (var i = 0; i < steps.length; i++) {
            var max = steps[i][0], q = steps[i][1];
            /* v6.5 가로만이 아니라 긴 변(2000px)·면적(400만 화소)에도 상한 — 세로로 긴 캡처도 읽히게 */
            var sc = Math.min(1, max / w0, 2000 / h0, Math.sqrt(4e6 / (w0 * h0)));
            var cw = Math.max(1, Math.round(w0 * sc)), ch = Math.max(1, Math.round(h0 * sc));
            var cv = document.createElement('canvas');
            cv.width = cw; cv.height = ch;
            var ctx = cv.getContext('2d');
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, cw, ch);
            ctx.drawImage(img, 0, 0, cw, ch);
            url = cv.toDataURL('image/jpeg', q);
            if (okUrl(url)) break;
          }
          done(okUrl(url) ? url : null);
        } catch (e) { done(null); }
      };
      img.src = src;
    };
    function read() {
      var reader = new FileReader();
      reader.onerror = function () { done(null); };
      reader.onload = function () { start(reader.result); };
      reader.readAsDataURL(file);
    }
    if (objUrl) start(objUrl); else read();
  }
  function supWhen(ms) {
    var n = Number(ms);
    if (!n || !isFinite(n)) return '';
    var d = new Date(n);
    if (isNaN(d.getTime())) return '';
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function supItemHtml(t) {
    var stt = String(t.status || 'open');
    var lab = stt === 'answered' ? '답변 완료' : (stt === 'closed' ? '종료' : '접수됨');
    var np = Number(t.photos || 0);
    return '<div class="sup-item sup-' + esc(stt) + '">' +
      '<div class="sup-item-top"><span class="sup-tag">' + esc(supCatLabel(t.cat)) + '</span>' +
        (t.no ? '<span class="sup-no">' + esc(t.no) + '</span>' : '') +
        '<span class="sup-date">' + esc(supWhen(t.at)) + '</span>' +
        '<span class="sup-status">' + esc(lab) + '</span></div>' +
      '<div class="sup-item-title">' + esc(t.title || '(제목 없음)') + '</div>' +
      '<div class="sup-item-body">' + esc(t.body || '') + '</div>' +
      (np > 0 ? '<div class="sup-phcount">📷 사진 ' + np + '장 첨부</div>' : '') +
      (t.answer ? '<div class="sup-reply"><b>답변' + (t.ansAt ? ' · ' + esc(supWhen(t.ansAt)) : '') + '</b><span>' + esc(t.answer) + '</span></div>' : '') +
      '</div>';
  }

  function renderSupportSheet() {
    var s = supportState();
    var sheet = document.getElementById('sheet');
    if (!sheet) return;
    /* v6.5 다시 그려도 보던 자리·포커스가 맨 위로 튀지 않게 */
    var prevInner = sheet.querySelector('.sup-sheet');
    var keepY = prevInner ? prevInner.scrollTop : 0;
    var ae = document.activeElement;
    var keepFocus = (prevInner && ae && prevInner.contains(ae)) ? { id: ae.id || '', a: ae.getAttribute('data-a') || '', v: ae.getAttribute('data-v') || '' } : null;
    var tlen = String(s.title || '').length;
    var html = '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner sup-sheet" role="dialog" aria-modal="true" aria-labelledby="supH" tabindex="-1">' +
        '<div class="sheet-head"><h2 id="supH">🛠️ 1:1 오류 문의</h2>' +
          '<button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">불편한 점을 알려 주세요. 화면 사진을 붙이면 더 빨리 고칠 수 있어요.</div>';
    if (s.note) html += '<div class="sup-note" role="status">' + esc(s.note) + '</div>';
    html += '<div class="field"><span class="lab" id="supCatLab">분류</span><div class="sup-cats" role="group" aria-labelledby="supCatLab">' +
      SUP_CATS.map(function (c) {
        return '<button type="button" class="chipbtn' + (s.cat === c.v ? ' on' : '') + '" data-a="sup-cat" data-v="' + c.v + '" aria-pressed="' + (s.cat === c.v ? 'true' : 'false') + '">' + c.t + '</button>';
      }).join('') + '</div></div>' +
      '<label class="field"><span class="lab">제목 (선택) <small class="sup-cnt" id="supTitleCnt">' + tlen + '/80</small></span>' +
        '<input id="supTitle" type="text" maxlength="80" autocomplete="off" placeholder="비우면 분류 이름으로 보내요" value="' + esc(s.title) + '"></label>' +
      '<label class="field"><span class="lab">내용 <small class="sup-cnt" id="supBodyCnt">' + String(s.body || '').length + '/2000</small></span>' +
        '<textarea id="supBody" maxlength="2000" placeholder="어떤 화면에서, 무엇을 눌렀을 때, 어떻게 됐는지 적어 주세요."' + (s.bodyErr ? ' aria-invalid="true" aria-describedby="supBodyErr"' : '') + '>' + esc(s.body) + '</textarea></label>' +
      (s.bodyErr ? '<div class="sup-err sup-err-in" id="supBodyErr">' + esc(s.bodyErr) + '</div>' : '') +
      '<div class="field"><span class="lab">사진 (선택 · 최대 2장)</span><div class="sup-photos">' +
        s.photos.map(function (u, i) {
          return '<div class="sup-ph"><img src="' + esc(u) + '" alt="첨부 사진 ' + (i + 1) + '">' +
            '<button type="button" class="sup-ph-x" data-a="sup-photo-del" data-v="' + i + '" aria-label="사진 ' + (i + 1) + ' 빼기">✕</button></div>';
        }).join('') +
        (s.compressing ? '<div class="sup-add sup-busy" role="status">사진 준비 중…</div>' : '') +
        (s.photos.length + (s.compressing || 0) < 2 ? '<label class="sup-add">📷 사진 추가<input id="supPhoto" class="vh" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif"></label>' : '') +
      '</div></div>' +
      '<button type="button" class="btn-primary" style="width:100%;min-height:52px" data-a="sup-send"' + (s.busy || s.compressing ? ' disabled' : '') + '>' +
        (s.busy ? '보내는 중…' : s.compressing ? '사진 준비 중…' : '문의 보내기') + '</button>' +
      (s.sendErr ? '<div class="sup-err" role="alert">' + esc(s.sendErr) + '</div>' : '') +
      '<ul class="sup-tips"><li>처방전·주민번호는 가리고 찍어 주세요</li><li>30일 뒤 자동 삭제 (앱 버전·기기 정보 함께 저장)</li></ul>';
    html += '<div class="sup-mine"><div class="sup-mine-head"><b>내 문의 · 답변</b>' +
      (Sync.room === DEMO_ROOM && s.list === null ? '' : '<button type="button" class="sup-refresh" data-a="sup-refresh">새로고침</button>') + '</div>';
    if (s.listErr) html += '<div class="sup-err" role="status">' + esc(s.listErr) + '</div>';
    if (s.list === null) html += '<div class="sup-empty">' + (Sync.room === DEMO_ROOM ? '체험 화면에서는 내 문의를 불러오지 않아요. 문의는 실제로 보내져요.' : '불러오는 중…') + '</div>';
    else if (!s.list.length) html += s.listErr ? '' : '<div class="sup-empty">아직 보낸 문의가 없어요.</div>';
    else html += s.list.map(supItemHtml).join('');
    var hasKey = !!(Sync.room && Sync.room !== DEMO_ROOM && (App.k || lsGet('ansim:ktoken:' + Sync.room)));
    html += '<div class="footnote" style="text-align:left">' + (hasKey
      ? '이 링크(역할)로 보낸 문의만 보여요. 링크를 새로 받으면 예전 문의는 안 보일 수 있어요.'
      : '이 기기에서 보낸 문의만 보여요.') + '</div></div>';
    html += '</div>';
    sheet.innerHTML = html;
    sheet.hidden = false;
    var inner = sheet.querySelector('.sup-sheet');
    if (inner && keepY) inner.scrollTop = keepY;
    if (keepFocus) {
      var fe = keepFocus.id ? document.getElementById(keepFocus.id)
        : (keepFocus.a ? sheet.querySelector('[data-a="' + keepFocus.a + '"]' + (keepFocus.v ? '[data-v="' + keepFocus.v + '"]' : '')) : null);
      if (fe && fe.focus) { try { fe.focus({ preventScroll: true }); } catch (eF) {} }
    }
  }

  function openSupportSheet() {
    var s = supportState();
    s.sendErr = ''; s.bodyErr = '';
    /* v6.5 닫으면 연 버튼으로 포커스를 돌려주고, 열면 첫 입력칸으로 */
    if (!supSheetVisible()) App.sheetOpener = document.activeElement;
    renderSupportSheet();
    var sh0 = document.querySelector('#sheet .sup-sheet');
    if (sh0) {
      sh0.scrollTop = 0;
      /* 입력칸에 바로 포커스하면 폰 키보드가 화면을 가려서, 대화상자 자체로 옮깁니다 */
      try { sh0.focus({ preventScroll: true }); } catch (e) {}
    }
    /* v6.5 체험 방은 서버와 주고받지 않는 원칙 — 목록은 [새로고침]을 눌렀을 때만 */
    if (s.list === null && Sync.room !== DEMO_ROOM) supportLoadMine();
  }

  async function supportLoadMine() {
    var s = supportState();
    try {
      var hash = await supportLookupHash();
      var rr = await Sync.callRpc('support_my_list', { p_app: SUP_APP, p_lookup_hash: hash, p_limit: 20 }, 15000);
      if (rr.ok && rr.data && rr.data.ok === true && Array.isArray(rr.data.list)) {
        s.list = rr.data.list;
        s.listErr = '';
      } else if (rr.ok && rr.data && rr.data.ok === false && rr.data.err === 'slow_down') {
        s.list = s.list || [];
        s.listErr = '잠시 뒤 다시 불러와 주세요 (요청이 많았어요).';
      } else {
        s.list = s.list || [];
        s.listErr = rr.timeout ? '응답이 늦어요 — 잠시 뒤 [새로고침]을 눌러 주세요.'
          : rr.status === 404 ? '문의함을 아직 열 수 없어요 — 잠시 뒤 다시 해 주세요.'
          : !rr.status ? '문의함을 불러오지 못했어요 — 인터넷을 확인하고 [새로고침]을 눌러 주세요.'
          : '문의함을 불러오지 못했어요 (' + rr.status + ') — [새로고침]을 눌러 주세요.';
      }
    } catch (e) {
      s.list = s.list || [];
      s.listErr = '문의함을 불러오지 못했어요 — 인터넷을 확인하고 [새로고침]을 눌러 주세요.';
    }
    if (supSheetVisible()) renderSupportSheet();
  }

  async function supportSend() {
    var s = supportState();
    supCollect();
    if (s.busy || s.compressing) return;
    var title = String(s.title || '').trim();
    var body = String(s.body || '').trim();
    /* v6.5 제목은 선택 — 비우면 분류 이름으로 채웁니다 */
    if (title.length < 2) title = supCat(s.cat).t + ' 문의';
    if (body.length < 5) {
      s.bodyErr = '내용을 5자 이상 적어 주세요.';
      renderSupportSheet();
      var be = document.getElementById('supBody');
      if (be) { try { be.focus(); } catch (e) {} }
      return;
    }
    s.bodyErr = '';
    if (!navigator.onLine) { s.sendErr = '인터넷이 끊겼어요. 적은 내용과 사진은 그대로 있으니, 연결되면 [문의 보내기]를 다시 눌러 주세요.'; renderSupportSheet(); return; }
    s.busy = true; s.sendErr = ''; s.note = '';
    renderSupportSheet();
    var meta = {
      ver: BUILD,
      role: String(App.mode || ''),
      cat2: String(s.cat || ''),   /* v6.5 '기록·동기화'는 서버 분류가 '기타'라 화면 분류를 따로 남깁니다 */
      theme: darkOn() ? 'dark' : 'light',
      fs: String(bigLevel()),
      px: (window.innerWidth || 0) + 'x' + (window.innerHeight || 0),
      lang: String(navigator.language || ''),
      ua: String(navigator.userAgent || '').slice(0, 160)
    };
    var rr = { ok: false, status: 0, data: null };
    try {
      var hash = await supportLookupHash();
      rr = await Sync.callRpc('support_submit', {
        p_app: SUP_APP,
        p_room: (Sync.room && Sync.room !== DEMO_ROOM) ? Sync.room : null,
        p_lookup_hash: hash,
        p_category: supCat(s.cat).s,
        p_title: title,
        p_body: body,
        p_photos: s.photos,
        p_meta: meta
      }, 15000);
    } catch (e) { rr = { ok: false, status: 0, data: null }; }
    s.busy = false;
    var vis = supSheetVisible();
    var d = (rr.data && typeof rr.data === 'object') ? rr.data : null;
    if (rr.ok && d && d.ok === true) {
      s.title = ''; s.body = ''; s.photos = []; s.cat = 'screen';
      s.note = '문의를 보냈어요' + (d.no ? ' (접수번호 ' + d.no + ')' : '') + '. 답변이 달리면 [내 문의]에서 볼 수 있어요.';
      toast('문의를 보냈어요' + (d.no ? ' · 접수번호 ' + d.no : ''), 4000);
      s.list = null;
      /* v6.5 시트를 닫았으면 다시 열지 않습니다 (다른 시트를 덮지 않게) */
      if (vis) {
        renderSupportSheet();
        var shN = document.querySelector('#sheet .sup-sheet');
        if (shN) shN.scrollTop = 0;
      }
      if (Sync.room !== DEMO_ROOM) supportLoadMine();
      return;
    }
    var err = String((d && d.err) || '');
    if (rr.timeout) {
      s.sendErr = '응답이 늦어요 — 잠시 뒤 다시 눌러 주세요. 적은 내용은 그대로 있어요.';
    } else if (rr.status === 404 || /function .* does not exist/i.test(String((d && d.message) || ''))) {
      s.sendErr = '아직 서버 준비 중이에요 — 잠시 뒤 다시 보내 주세요.';
    } else if (err === 'slow_down' || /rate limit/i.test(err)) {
      s.sendErr = '조금 많이 보내셨어요. 1시간 뒤에 다시 보내 주세요.';
    } else if (err === 'photos') {
      s.sendErr = '사진이 너무 커요. 사진 하나를 빼고(✕) 다시 보내 주세요.';
    } else if (err === 'title') {
      s.sendErr = '제목은 80자까지 적어 주세요.';
    } else if (err === 'body') {
      s.sendErr = '내용은 5~2000자로 적어 주세요.';
    } else if (err === 'denied' || err === 'bad_app') {
      s.sendErr = '문의를 보낼 수 없어요 — 앱을 새로고침한 뒤 다시 해 주세요.';
    } else if (!rr.status) {
      s.sendErr = '보내지 못했어요 — 인터넷 연결을 확인해 주세요.';
    } else {
      s.sendErr = '보내지 못했어요 (' + rr.status + '). 잠시 뒤 다시 해 주세요.';
    }
    if (vis) renderSupportSheet();
    else toast(s.sendErr, 4200);
  }

  /* v5.1 먹은 약 사진 — 가족·요양보호사 설정 (방 전체 설정, 누르면 바로 저장) */
  function settingsMedPhoto(st) {
    var cfg = App.cfgDraft || st.cfg;
    var on = !!(cfg && cfg.medPhoto);
    return '<div class="card medphoto-card"><h3>📸 먹은 약 사진 찍어두기<span class="side">' + (on ? '켜짐' : '꺼짐') + '</span></h3>' +
      '<div class="row-line"><span class="r-lab">복약 칸에 [📸 약 사진] 버튼 보이기</span>' +
        '<button type="button" class="switch' + (on ? ' on' : '') + '" data-a="medphoto-toggle" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="먹은 약 사진 버튼 ' + (on ? '끄기' : '켜기') + '"></button></div>' +
      '<div class="footnote" style="text-align:left">켜면 복약 칸에 <b>[📸 약 사진]</b> 버튼이 생겨 가족이 확인해요. (자동 압축 · 꺼도 기존 사진 유지)</div>' +
    '</div>';
  }

  /* v5.5 설정 묶음 머리 — 바로가기(set-jump)가 여기로 스크롤합니다 */
  /* v7.2.2 설정 적용 범위 라벨 — 이 기기(dev) vs 가족 방 전체(room)를 묶음마다 분명히 */
  var SCOPE_ROOM_TXT = '가족 방 전체에 적용 · 함께 쓰는 설정입니다.';
  var SCOPE_DEV_TXT = '이 기기에만 적용 · 다른 가족의 화면은 바뀌지 않아요.';
  function scopeTag(scope) {
    if (!scope) return '';
    var dev = scope === 'dev';
    return '<em class="scope-tag ' + (dev ? 'dev' : 'room') + '">' + (dev ? SCOPE_DEV_TXT : SCOPE_ROOM_TXT) + '</em>';
  }
  function setGroup(id, title, sub, scope) {
    return '<div class="set-group" id="set-' + id + '"><b>' + title + '</b>' + (sub ? '<span>' + sub + '</span>' : '') + scopeTag(scope) + '</div>';
  }
  /* v6.5 자녀 2-1·[84]·T27 덜 쓰는 구역은 접어 둡니다 — 바로가기 칩(#set-…)은 그대로, 누르면 펼치고 이동.
     펼친 상태는 App.setOpen 에 기억해 스위치를 눌러 다시 그려도 닫히지 않게 합니다. 닫는 태그는 부르는 쪽에서 '</details>' */
  function setFold(id, title, sub, scope) {
    var open = !!(App.setOpen && App.setOpen[id]);
    return '<details class="set-fold" id="set-' + id + '" data-fold="' + id + '"' + (open ? ' open' : '') + '>' +
      '<summary><span class="sf-t"><b>' + title + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + scopeTag(scope) + '</span></summary>';
  }
  document.addEventListener('toggle', function (e) {
    var d = e.target;
    if (d && d.classList && d.classList.contains('set-fold')) { App.setOpen = App.setOpen || {}; App.setOpen[d.getAttribute('data-fold')] = d.open; }
  }, true);
  /* v5.5 저장하지 않은 변경이 있는지 — 입력칸에 적은 것(App.cfgInputs) 또는 스위치로 바꾼 초안 */
  /* v6.5 자녀 4-13 처방 종료일·가족 한마디·요양보호사 이름도 '저장 안 한 변경'으로 셉니다 */
  var SET_INPUT_IDS = /^(elderName|careName|caution|pouchTotal|pouchStart|pouchMemo|al_[a-z]+|phName|phPhone|phAddr|rxEnd|famMsg)$/;
  function settingsDirty() {
    if (App.cfgInputs && Object.keys(App.cfgInputs).length) return true;
    try { return !!App.cfgDraft && JSON.stringify(App.cfgDraft) !== App.cfgSig; } catch (e) { return false; }
  }
  function updateSaveBar() {
    var bar = document.getElementById('saveBar'), msg = document.getElementById('saveBarMsg');
    if (!bar || !msg) return;
    var d = settingsDirty();
    bar.classList.toggle('dirty', d);
    var bar2 = document.getElementById('saveBar2');   /* v7.0.2 고급 설정 아래 두 번째 저장 띠 */
    if (bar2) bar2.classList.toggle('dirty', d);
    msg.textContent = d ? '변경사항을 저장해야 적용돼요.'
      : (App.cfgSavedFlash && Date.now() - App.cfgSavedFlash < 6000 ? '방 설정이 저장됐어요.' : '방 설정은 [설정 저장]을 누르면 바로 적용돼요.');
  }
  /* v5.5 화면을 다시 그려도(스위치를 누르는 등) 적어 둔 글자가 지워지지 않게 되돌려 놓습니다 */
  function restoreSettingsInputs() {
    if (App.tab !== 'settings' || !App.cfgInputs) return;
    Object.keys(App.cfgInputs).forEach(function (id) {
      var el = document.getElementById(id);
      if (el && el.value !== App.cfgInputs[id]) el.value = App.cfgInputs[id];
    });
    updateSaveBar();
  }

  function settingsTab(st) {
    /* 초안이 '손대지 않은 상태'면 최신 방 설정을 그대로 따라갑니다.
       (데이터가 늦게 도착하거나 다른 기기에서 설정이 바뀌었을 때 옛 값으로 덮어쓰는 것을 막음) */
    var sig = JSON.stringify(st.cfg || {});
    if (!App.cfgDraft) {
      App.cfgDraft = clone(st.cfg);
      App.cfgSig = sig;
    } else if (sig !== App.cfgSig && JSON.stringify(App.cfgDraft) === App.cfgSig) {
      App.cfgDraft = clone(st.cfg);
      App.cfgSig = sig;
    }
    var cfg = App.cfgDraft;
    var ac = alarmCfg({ cfg: cfg });
    var html = '';
    /* v6.5 요양보호사 — 가족이 정할 설정(성함·약·알림 빈도·처방·쉬는 기간)은 읽기만, 이 기기 설정만 바꿉니다.
       (화면에서만 막습니다 — 서버 쪽 제한은 별도) */
    if (roleNow(st) === 'caregiver') return settingsCaregiver(st);
    /* v7.0.3 P2(a) 보기 전용 — 바꿀 수 없는 입력 칸이 12장 이어지던 것을 읽기 요약 한 장으로 */
    if (viewOnly(st)) return settingsViewOnly(st);

    /* v5.5 설정이 8천 px 가 넘어 원하는 칸을 찾기 어려웠습니다 — 묶음별 바로가기 */
    html += '<nav class="set-nav" aria-label="설정 바로가기">' +
      [['med', '💊 어르신·약'], ['noti', '🔔 알림'], ['care', '🛡️ 복약 안전'], ['rec', '🩺 기록 기능'], ['pharm', '🏥 우리 약국'], ['sec', '🔒 링크·보안'], ['dev', '📱 이 기기'], ['data', '📁 백업·정리']].map(function (x) {
        return '<button type="button" class="sn-chip" data-a="set-jump" data-v="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</nav>';

    html += authAccountCard(st);   /* v7.2 로그인·내 계정·연결 해제·로그아웃·회원탈퇴 — 접기 밖 맨 위에 */

    /* v7.0.2 첫 주에 꼭 필요한 3가지(성함 · 약 시간 · 알림 켜기)만 펼쳐 두고, 나머지는 [⚙️ 고급 설정] 하나로 접습니다.
       설정이 화면 12장 넘게 이어져 성함·알림을 찾지 못하던 문제 */
    html += setGroup('med', '✅ 기본 설정', '성함 · 약 시간 · 알림 — 처음엔 이것만 하면 돼요', 'room');

    /* 어르신 — v7.0.2 성함은 적으면 바로 저장 */
    html += '<div class="card"><h3>👤 어르신 성함</h3>' +
      '<label class="field" style="margin-bottom:0"><span class="lab">성함 <small id="elderNameSaved" class="nm-saved" aria-live="polite">' + (cfg.elder ? '✓ 저장돼 있어요' : '적으면 바로 저장돼요') + '</small></span>' +
      '<input id="elderName" type="text" maxlength="12" autocomplete="off" enterkeyhint="done" placeholder="예: 김순자" value="' + esc(cfg.elder || '') + '"></label>' +
      '</div>';

    /* 정규 복약 */
    html += '<div class="card"><h3>⏰ 정규 복약<span class="side">켜면 화면에 나와요</span></h3>';
    SLOT_DEF.forEach(function (s) {
      var c = cfg.slots[s.id] || { on: false, meal: '식후' };
      var sc = slotCycleCfg(cfg, s.id);
      html += '<div class="row-line">' +
        '<span class="r-lab">' + s.ico + ' ' + (s.id === 'fast' ? '아침 공복(식전) 약' : s.label) + '</span>' +
        (s.meal ? '<span class="segsel" data-slot-meal="' + s.id + '">' +
          ['식전', '식후'].map(function (m) {
            return '<button type="button" data-a="meal" data-slot="' + s.id + '" data-v="' + m + '" aria-pressed="' + (c.meal === m ? 'true' : 'false') + '" class="' + (c.meal === m ? 'on' : '') + '">' + m + '</button>';
          }).join('') + '</span>' : '') +
        '<button type="button" class="switch' + (c.on ? ' on' : '') + '" data-a="toggle-slot" data-v="' + s.id + '" aria-pressed="' + (c.on ? 'true' : 'false') + '" aria-label="' + s.label + ' 복약 ' + (c.on ? '끄기' : '켜기') + '"></button>' +
      '</div>';
      if (c.on) {
        html += '<div class="cyc-row" data-slot-cyc="' + s.id + '">' +
          '<span class="cyc-lab">복용 주기</span>' +
          CYCLE_OPTS.map(function (o) {
            return '<button type="button" class="cyc-btn' + (sc.cycle === o.v ? ' on' : '') + '" aria-pressed="' + (sc.cycle === o.v ? 'true' : 'false') + '" data-a="slot-cycle" data-slot="' + s.id + '" data-v="' + o.v + '">' + o.label + '</button>';   /* v6.2 aria-pressed */
          }).join('') +
        '</div>';
        /* v6.5 자녀 4-11 격일은 어느 날부터 세는지 보여 주고, 하루 미룰 수 있게 */
        if (sc.cycle === 'every2') {
          var anc = sc.anchor || dayKey();
          html += '<div class="cyc-note">' + fmtShort(anc) + '부터 하루걸러 · 오늘은 <b>' + (slotApplies(cfg, s.id, dayKey()) ? '먹는 날' : '쉬는 날') + '</b>' +
            '<button type="button" class="cyc-btn" data-a="slot-anchor" data-slot="' + s.id + '">하루 바꾸기</button></div>';
        }
        if (sc.cycle === 'weekly') {
          html += '<div class="dow-row"><span class="cyc-lab">요일</span>' + DOW.map(function (dn, di) {
            return '<button type="button" class="dow-btn' + (sc.dow.indexOf(di) >= 0 ? ' on' : '') + '" aria-pressed="' + (sc.dow.indexOf(di) >= 0 ? 'true' : 'false') + '" data-a="slot-dow" data-slot="' + s.id + '" data-v="' + di + '">' + dn + '</button>';   /* v6.2 aria-pressed */
          }).join('') + '</div>';
        }
      }
    });
    html += '<div class="footnote" style="text-align:left">🌄 <b>공복 약</b>: 갑상선약·골다공증약처럼 아침 식전에 드시는 약. 아침보다 먼저 떠요.' +
      '<br>🗓️ <b>격일·주 1회</b>: 주기를 정하면 그날이 아닌 날은 계산에서 빠져요.</div>';
    html += '</div>';

    /* 약 먹는 알람 */
    html += '<div class="card"><h3>🔔 약 먹는 알람<span class="side">브라우저 알림 ' + Alarm.permText() + '</span></h3>';
    SLOT_DEF.forEach(function (s) {
      var a = ac[s.id] || { on: false, time: '08:00' };
      html += '<div class="row-line">' +
        '<span class="r-lab">' + s.ico + ' ' + (s.id === 'fast' ? '공복(식전)' : s.label) + '</span>' +
        '<input class="timeinp" id="al_' + s.id + '" type="time" value="' + esc(a.time) + '" aria-label="' + s.label + ' 약 알람 시각">' +
        '<button type="button" class="switch' + (a.on ? ' on' : '') + '" data-a="toggle-slot-alarm" data-v="' + s.id + '" aria-pressed="' + (a.on ? 'true' : 'false') + '" aria-label="' + s.label + ' 약 알람 ' + (a.on ? '끄기' : '켜기') + '"></button>' +
      '</div>';
    });
    html += '<div class="btn-row">' +
      (App.ios && !App.standalone
        ? '<button type="button" class="btn-ghost primary" data-a="ics-meds">📅 캘린더에 저장 (아이폰 알림)</button>'
        : '<button type="button" class="btn-ghost" data-a="notif-perm">🔔 브라우저 알림 ' + (Alarm.perm() === 'granted' ? '켜짐' : '켜기') + '</button>' +
          '<button type="button" class="btn-ghost" data-a="ics-meds">📅 캘린더에 저장</button>') +
    '</div>';
    html += '<div class="footnote" style="text-align:left">' +
      (App.ios && !App.standalone
        ? '아이폰은 <b>홈 화면에 추가한 앱</b>에서만 알림이 와요.<br>지금은 [캘린더에 저장]으로 알람을 맞춰 주세요.'
        : '앱을 열어 둔 동안 시각에 맞춰 알려요.<br>폰이 잠겨도 받으려면 [캘린더에 저장]을 눌러 주세요.') +
    '</div>';
    html += '</div>';

    /* v7.0.2 기본 ③ 알림 켜기 — 잠금 화면 푸시 (이 기기) */
    html += '<div id="set-noti">' + settingsPushWeb(st) + '</div>';

    /* v7.0.2 기본 구역의 [설정 저장] — 약 시간 스위치·알람 시각은 여기서 저장 (변경이 있으면 화면 아래에 붙어 따라옵니다) */
    html += '<div class="save-bar' + (settingsDirty() ? ' dirty' : '') + '" id="saveBar">' +
      '<span class="sb-msg" id="saveBarMsg">' + (settingsDirty() ? '저장하지 않은 변경이 있어요' : '위 내용을 바꾼 뒤 눌러 주세요') + '</span>' +
      '<button type="button" class="btn-primary sb-btn" data-a="savecfg">설정 저장</button>' +
    '</div>';

    /* v7.0.2 가족 링크 백업 — 첫 화면에서 내려온 가족 마스터 링크·복구 코드 (접어 두고, 보관 전이면 펼쳐 둠) */
    if (roleNow(st) === 'family' && Sync.room !== DEMO_ROOM && !viewOnly(st)) {
      if (roomNewTip() === '1' && !(App.setOpen && App.setOpen.backup === false)) { App.setOpen = App.setOpen || {}; App.setOpen.backup = true; }
      html += setFold('backup', '🔑 가족 링크 백업', '이 방의 유일한 열쇠 · 요양보호사에게는 보내지 마세요');
      html += famLinkCard(st);
      html += '</details>';
    }

    /* v7.0.2 나머지는 모두 [⚙️ 고급 설정] 안으로 */
    html += setFold('adv', '⚙️ 고급 설정', '약 목록·약포지·약 사진 · 알림 단계 · 복약 안전 · PIN·지문 · 링크 · 백업·CSV');

    html += '<div class="card"><h3>👩‍⚕️ 요양보호사 이름<span class="side">선택</span></h3>' +
      '<label class="field" style="margin:0"><span class="lab">감사 문구에 쓰여요</span>' +
      '<input id="careName" type="text" maxlength="12" autocomplete="off" enterkeyhint="done" placeholder="예: 이정희" value="' + esc(cfg.caregiverName || '') + '"></label>' +
      '</div>';
    /* v6.9 약 목록은 기록·통계 탭에 — 설정에서도 바로 갈 수 있게 */
    html += '<div class="card dg-jump"><span>💊 <b>부모님 약 목록</b> ' + (drugsOf(st).length ? drugsOf(st).length + '개 · 병원별 정리' : '— 약 봉투 보고 적어 두기') + '</span>' +
      '<button type="button" class="btn-ghost" data-a="drug-seen">열기</button></div>';

    /* 약포지 번호 — v3.4: 순번 보정·새 봉투·포장 타입 */
    html += '<div class="card"><h3>🔢 약포지 번호<span class="side">01/' + pouchTrack(st).cfg.total + ' 자동 매칭</span></h3>';
    var pk = Object.assign({}, DEFAULT_CONFIG.pouch, cfg.pouch || {});
    var trS = pouchTrack(st);
    html += '<div class="row-line">' +
      '<span class="r-lab">약포지 번호 표시</span>' +
      '<button type="button" class="switch' + (pk.on ? ' on' : '') + '" data-a="toggle-pouch" aria-pressed="' + (pk.on ? 'true' : 'false') + '" aria-label="약포지 번호 표시 ' + (pk.on ? '끄기' : '켜기') + '"></button>' +
    '</div>';
    if (pk.on) {
      var tot0 = clampInt(pk.total, 1, 999, 60);
      var next0 = !trS.empty ? trS.next : clampInt(pk.start, 1, tot0, 1);
      html += '<div class="ps-now"><span>지금 화면</span><b>' + (trS.empty ? '없음' : pouchNum(trS.next, trS.cfg.total)) + '</b>' +
        '<span class="ps-rem">' + (trS.empty ? '남은 약포지 없음' : '남은 ' + trS.remaining + '포 · 약 ' + trS.daysLeft + '일분') + '</span></div>';
      html += '<div class="ps-fields">' +
        '<label class="field"><span class="lab">총 포수</span>' +
          '<input id="pouchTotal" type="number" inputmode="numeric" min="1" max="999" step="1" value="' + tot0 + '"></label>' +
        '<label class="field"><span class="lab">다음에 드실 번호</span>' +
          '<input id="pouchStart" type="number" inputmode="numeric" min="1" max="999" step="1" value="' + next0 + '"></label>' +
      '</div>';
      html += '<div class="field" style="margin-bottom:10px"><span class="lab">포장 타입</span><div class="ps-packs">' +
        PACK_OPTS.map(function (o) {
          return '<button type="button" class="' + (trS.cfg.pack === o.v ? 'on' : '') + '" data-a="pouch-pack-set" data-v="' + o.v + '" aria-pressed="' + (trS.cfg.pack === o.v ? 'true' : 'false') + '">' + o.label + '</button>';
        }).join('') + '</div></div>';
      html += '<label class="field"><span class="lab">이번 처방 메모 (선택)</span>' +
        '<input id="pouchMemo" type="text" maxlength="40" placeholder="예: 감기약 추가 · 용량 변경" value="' + esc(pk.memo || '') + '"></label>';
      html += '<div class="btn-row"><button type="button" class="btn-ghost" data-a="pouch-fix">🔢 번호 바로 맞추기</button>' +
        '<button type="button" class="btn-ghost" data-a="pouch-new-sheet">🆕 처방 변경 · 새 약봉투</button></div>';
      html += '<div class="footnote" style="text-align:left">한 끼를 건너뛰었거나 처방이 바뀌면 [번호 바로 맞추기]로 다음에 드실 번호를 직접 정해 주세요. 아래 [설정 저장]을 누르면 입력한 번호부터 새로 셉니다.</div>';
    } else {
      html += '<div class="footnote" style="text-align:left">약포지에 <b>01/60</b>처럼 번호가 있으면 켜 주세요.<br>지금 드실 번호가 크게 떠요.</div>';
    }
    html += '</div>';

    /* 약 사진 관리 */
    html += '<div class="card"><h3>📷 약 사진 관리<span class="side">' + st.meds.length + '개</span></h3>';
    if (!st.meds.length) {
      html += '<div class="empty">약봉투·약통을 찍어 두면 어르신이 사진을 보고 약을 찾아요.</div>';
    } else {
      html += '<div class="med-list">';
      st.meds.forEach(function (m) {
        var ms = medStats(st, m.mid);
        html += '<div class="med-row" data-med-row="1" data-name="' + esc((m.label || '') + ' ' + (m.name || '')) + '">' +
          '<button class="med-open" data-a="med-edit" data-v="' + esc(m.mid) + '">' +
            '<img class="med-thumb" src="' + esc(m.photo) + '" alt="' + esc(m.label) + '">' +
            '<span class="med-txt">' +
              '<span class="med-label">' + esc(m.label) + medTag(m) + '</span>' +
              (m.name ? '<span class="med-name">' + esc(m.name) + '</span>' : '') +
              '<span class="med-cnt">이번 달 ' + ms.month + '회 · 지난달 ' + ms.prev + '회</span>' +
            '</span>' +
          '</button>' +
          '<button class="btn-ghost" data-a="med-edit" data-v="' + esc(m.mid) + '">수정</button>' +
        '</div>';
      });
      html += '</div>';
    }
    html += '<button class="btn-ghost med-add" data-a="med-add">+ 약 사진 추가</button>';
    html += '</div>';

    /* 필요시 약 */
    html += '<div class="card"><h3>💧 필요시 약</h3>';
    (cfg.prn || []).forEach(function (p) {
      html += '<div class="row-line">' +
        '<span class="r-lab">' + esc(p.ico || '💊') + ' ' + esc(p.label) + '</span>' +
        '<button type="button" class="btn-danger' + (App.prnDelArm && App.prnDelArm.id === p.id && Date.now() - App.prnDelArm.t < 5000 ? ' armed' : '') + '" data-a="del-prn" data-v="' + esc(p.id) + '" aria-label="' + esc(p.label) + ' 목록에서 지우기">' +
          (App.prnDelArm && App.prnDelArm.id === p.id && Date.now() - App.prnDelArm.t < 5000 ? '한 번 더' : '삭제') + '</button>' +
        '<button type="button" class="switch' + (p.on ? ' on' : '') + '" data-a="toggle-prn" data-v="' + esc(p.id) + '" aria-pressed="' + (p.on ? 'true' : 'false') + '" aria-label="' + esc(p.label) + ' ' + (p.on ? '끄기' : '켜기') + '"></button>' +
      '</div>';
    });
    html += '<div class="row-line" style="border-top:1px solid #edf1f4;padding-top:12px">' +
      '<input id="newPrn" class="memo" style="flex:1;min-height:50px" maxlength="12" enterkeyhint="done" autocomplete="off" aria-label="새 필요시 약 이름" placeholder="새 약 이름 (예: 진통제)">' +
      '<button type="button" class="btn-ghost" data-a="add-prn">추가</button></div>';
    html += '</div>';

    /* 복약 주의사항 — v4.9 자주 쓰는 문구는 칩 한 번으로 */
    html += '<div class="card"><h3>📝 복약 주의사항</h3>' +
      '<div class="chips caution-chips">' + PH_PRESETS.map(function (p) {
        return '<button type="button" class="chipbtn" data-a="caution-preset" data-v="' + esc(p) + '">+ ' + esc(p) + '</button>';
      }).join('') + '</div>' +
      '<textarea id="caution" aria-label="복약 주의사항" class="memo" style="min-height:96px;padding:12px 14px;line-height:1.5" maxlength="160" placeholder="예: 변비약은 물 한 컵 이상과 함께 드세요.">' + esc(cfg.caution || '') + '</textarea>' +
      '<div class="cnt" id="cautionCnt">' + String(cfg.caution || '').length + '/160</div>' +
      '<div class="footnote" style="text-align:left"><b>어르신·요양보호사 화면</b>과 <b>진료 요약서</b>에 그대로 보여요.<br>칩을 누르면 뒤에 붙어요.</div>' +
      '</div>';

    /* v5.0 웹 푸시 (이 기기) — v7.0.2 [켜기]는 기본 구역으로 올리고, 상태·단계는 여기 */
    html += setGroup('noti2', '🔔 알림 상태·단계', '보낸 기록 · 누구에게 몇 분 뒤 알릴지', 'room');
    html += settingsPushState(st);
    html += settingsAlertPlan(st);

    /* v5.9 복약 안전 — 식사 확인 · 리필 · 조용한 시간 · 처방 종료일 */
    html += setFold('care', '🛡️ 복약 안전', '식후 확인 · 리필 · 조용한 시간 · 처방 기간 · 입원·외박', 'room');
    html += settingsCare(st);
    html += settingsRxFam(st);
    html += settingsPause(st);
    html += settingsCareNotes(st);
    html += '</details>';

    html += setFold('rec', '🩺 기록 기능', '혈압·혈당 · 어르신 스스로 관리 · 먹은 약 사진', 'room');
    html += settingsVitals(st);
    html += settingsSelfcare(st);
    html += settingsMedPhoto(st);
    html += '</details>';

    html += setFold('pharm', '🏥 우리 약국', '화면 꼬리말 · 진료 요약서 · 인쇄 키트', 'room');
    html += settingsPharmacy(st);
    html += '</details>';

    /* 고급 설정 안의 입력칸(약포지·주의사항·약국)도 같은 [설정 저장] — 변경이 있으면 화면 아래에 붙어 따라옵니다 */
    html += '<div class="save-bar' + (settingsDirty() ? ' dirty' : '') + '" id="saveBar2">' +
      '<span class="sb-msg">고급 설정에서 적은 내용도 저장</span>' +
      '<button type="button" class="btn-primary sb-btn" data-a="savecfg">설정 저장</button>' +
    '</div>';

    /* 아래는 누르는 즉시 저장되는 항목 */
    html += setGroup('sec', '🔒 링크·보안', '초대 링크 · 받은 사람 명부 · 화면 잠금 PIN · 지문 — 누르면 바로 저장돼요', 'room');
    html += settingsLinks(st);
    html += peopleCard(st);   /* v7.0.2 서버 명부(keys.people)가 있으면 누구 링크인지 */
    html += familyShareCard(st);   /* v7.0.2 형제·자매·보기 전용 링크는 첫 화면에서 여기로 */
    html += settingsInvite(st);
    html += settingsPin(st);
    html += settingsBio(st);

    html += setFold('dev', '📱 이 기기 화면', '큰 글씨 · 다크 · 진동', 'dev');
    html += settingsDisplay();
    html += settingsDeviceHelp();
    html += '</details>';

    html += setGroup('data', '📁 백업·정리', '백업 파일 · CSV · 방 초기화 · 앱 정보');
    html += settingsData(st);
    html += '</details>';   /* 고급 설정 끝 */
    return html;
  }

  /* v7.0.2 성함 바로 저장 — 성함만 담은 설정 기록을 보냅니다(다른 칸의 초안은 그대로 둠) */
  function saveElderNameNow() {
    var el = document.getElementById('elderName');
    var st = App.st;
    if (!el || !st || viewOnly(st) || roleNow(st) !== 'family') return;
    var nm = String(el.value || '').replace(/\s+/g, ' ').trim().slice(0, 12);
    var hint = document.getElementById('elderNameSaved');
    if (!nm) { if (hint) hint.textContent = '비워 두면 저장하지 않아요'; return; }
    if (nm === String(st.cfg.elder || '')) { if (hint) hint.textContent = '✓ 저장돼 있어요'; return; }
    Sync.send({ k: 'config', v: { elder: nm }, by: 'family' });
    if (App.cfgDraft) App.cfgDraft.elder = nm;
    try { var sg = JSON.parse(App.cfgSig || '{}'); sg.elder = nm; App.cfgSig = JSON.stringify(sg); } catch (eS) {}
    if (App.cfgInputs) delete App.cfgInputs.elderName;
    if (hint) hint.textContent = '✓ 저장했어요';
    updateSaveBar();
  }

  /* v6.5 요양보호사 설정 — 내 이름 · 가족이 정한 내용(읽기 전용) · 알림 · 이 기기 · 백업 */
  function settingsCaregiver(st) {
    var cfg = st.cfg;
    var html = '<nav class="set-nav" aria-label="설정 바로가기">' +
      [['med', '📋 가족이 정한 것'], ['noti', '🔔 알림'], ['dev', '📱 이 기기'], ['data', '📁 백업·정리']].map(function (x) {
        return '<button type="button" class="sn-chip" data-a="set-jump" data-v="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</nav>';
    html += authAccountCard(st);   /* v7.2 내 계정 */
    html += '<div class="card"><h3>👩‍⚕️ 요양보호사 이름</h3>' +
      '<label class="field" style="margin-bottom:8px"><span class="lab">이름 (선택 — 감사 문구·근무 일지에 쓰여요)</span>' +
      '<input id="cgName" type="text" maxlength="12" autocomplete="off" enterkeyhint="done" placeholder="예: 이정희" value="' + esc(cfg.caregiverName || '') + '"></label>' +
      (viewOnly(st) ? '' : '<button type="button" class="btn-primary" style="width:100%;min-height:52px" data-a="cg-name-save">이름 저장</button>') +
    '</div>';
    html += setGroup('med', '📋 가족이 정한 것', '보기만 할 수 있어요 — 바꿀 일은 가족에게 알려 주세요');
    var slotsOn = SLOT_DEF.filter(function (s) { return cfg.slots && cfg.slots[s.id] && cfg.slots[s.id].on; });
    var prnOn = (cfg.prn || []).filter(function (p) { return p.on; });
    var pz = pauseOf(cfg);
    var kv = function (k, v) { return '<div class="kv"><span class="k">' + k + '</span><span class="v">' + v + '</span></div>'; };
    html += '<div class="card cg-ro"><h3>📋 방 설정<span class="side">보기 전용</span></h3>' +
      kv('어르신', cfg.elder ? esc(whoOf(st)) : '아직 없음') +
      kv('정규 복약', slotsOn.length ? slotsOn.map(function (s) { return s.ico + ' ' + s.label + ' ' + esc(slotClock(cfg, s.id)) + (cycleLabel(cfg, s.id) ? ' (' + cycleLabel(cfg, s.id) + ')' : ''); }).join('<br>') : '없음') +
      kv('필요시 약', prnOn.length ? prnOn.map(function (p) { return esc(p.label); }).join(', ') : '없음') +
      (cfg.caution ? kv('주의사항', esc(cfg.caution)) : '') +
      (rxStopOf(cfg) ? kv('복약', fmtShort(rxStopOf(cfg)) + '부터 중단') : (rxEndOf(cfg) ? kv('처방 기간', fmtShort(rxEndOf(cfg)) + '까지') : '')) +
      (pz.on ? kv('쉬는 기간', esc(pauseWhyLabel(pz.why)) + ' ' + fmtShort(pz.from) + '~' + fmtShort(pz.to)) : '') +
      '<div class="footnote" style="text-align:left">이 설정은 <b>가족이 정해요</b>.<br>바뀐 게 있으면 가족에게 알려 주세요.</div>' +
    '</div>';
    html += setGroup('noti', '🔔 알림', '이 폰에서 받을 알림', 'dev');
    html += settingsPushWeb(st);
    html += setGroup('dev', '📱 이 기기 화면', '큰 글씨 · 다크 · 진동', 'dev');
    html += settingsDisplay();
    html += settingsDeviceHelp();
    html += setGroup('data', '📁 백업·정리', '저장 대기 · 백업 파일 · 앱 정보');
    html += settingsData(st);
    html += careShareCard(st);   /* v6.7 V2 다른 어르신 댁에도 */
    return html;
  }

  /* v7.0.3 P2(a) 보기 전용 링크의 설정 — 성함 · 약 시간 · 켜진 기능만 읽기로, 이 기기 화면·앱 정보는 그대로 */
  function settingsViewOnly(st) {
    var cfg = st.cfg || {};
    var kv = function (k, v) { return '<div class="kv"><span class="k">' + k + '</span><span class="v">' + v + '</span></div>'; };
    var slotsOn = SLOT_DEF.filter(function (s) { return cfg.slots && cfg.slots[s.id] && cfg.slots[s.id].on; });
    var vit = Object.assign({}, DEFAULT_CONFIG.vitals, cfg.vitals || {});
    var feats = [];
    if (slotsOn.some(function (s) { return cfg.alarm && cfg.alarm[s.id] && cfg.alarm[s.id].on; })) feats.push('복약 알림');
    if (cfg.pouch && cfg.pouch.on) feats.push('약포지 번호');
    if ((cfg.prn || []).some(function (p) { return p.on; })) feats.push('필요시 약');
    if (vit.on) feats.push('혈압·혈당 일지');
    if (pauseOf(cfg).on) feats.push('쉬는 기간');
    var html = authAccountCard(st) + '<div class="card cg-ro view-ro"><h3>📋 방 설정<span class="side">보기 전용</span></h3>' +
      kv('어르신', cfg.elder ? esc(whoOf(st)) : '아직 없음') +
      kv('약 시간', slotsOn.length ? slotsOn.map(function (s) { return s.ico + ' ' + s.label + ' ' + esc(slotClock(cfg, s.id)); }).join('<br>') : '없음') +
      kv('켜진 기능', feats.length ? feats.join(' · ') : '기본 기록만') +
      '<div class="footnote" style="text-align:left">보기 전용 링크라 설정은 <b>볼 수만</b> 있어요.<br>바꿀 일은 가족(방 주인)에게 알려 주세요.</div>' +
    '</div>';
    html += setGroup('dev', '📱 이 기기 화면', '큰 글씨 · 다크 · 진동', 'dev');
    html += settingsDisplay();
    html += setGroup('data', '📁 앱 정보', '빌드 · 문의');
    html += settingsData(st);
    return html;
  }

  function settingsVitals(st) {
    var cfg = App.cfgDraft || st.cfg;
    var v = Object.assign({}, DEFAULT_CONFIG.vitals, cfg.vitals || {});
    var html = '<div class="card"><h3>🩺 혈압·혈당 일지<span class="side">' + (v.on ? '켜짐' : '꺼짐') + '</span></h3>' +
      '<div class="row-line"><span class="r-lab">일지 쓰기</span>' +
      '<button type="button" class="switch' + (v.on ? ' on' : '') + '" data-a="toggle-vitals" aria-pressed="' + (v.on ? 'true' : 'false') + '" aria-label="혈압·혈당 일지 ' + (v.on ? '끄기' : '켜기') + '"></button></div>';
    if (v.on) {
      html += '<div class="footnote" style="text-align:left">기록은 [오늘 체크]의 [혈압 입력]·[혈당 입력] 버튼에서 남깁니다. 어르신 화면에 보이게 하려면 아래 <b>[👴 어르신 화면 — 스스로 관리]</b>에서 혈압·혈당을 각각 켜 주세요.</div>';
    } else {
      html += '<div class="footnote" style="text-align:left">필요할 때만 켜세요.<br>오늘 체크에 입력 버튼, 기록·통계에 그래프가 생겨요.</div>';
    }
    return html + '</div>';
  }

  /* v6.6 새 방 혈압·혈당 — 기본은 꺼 두되(가장 단순한 화면), 만든 지 7일 안에는 한 줄로 물어봅니다.
     설정 깊숙이 있어 고혈압·당뇨 어르신 가족이 켜는 줄 몰랐던 문제(작심·트래블콘솔 공통) */
  function vitalsAskCard(st) {
    if (Sync.room === DEMO_ROOM || viewOnly(st) || roleNow(st) !== 'family') return '';
    var v = Object.assign({}, DEFAULT_CONFIG.vitals, st.cfg.vitals || {});
    if (v.on || lsGet('ansim:vask:' + Sync.room)) return '';
    var born = roomBornAt();
    if (!born || Date.now() - born > 7 * 86400000) return '';
    return '<div class="card vask"><div class="vask-t">🩺 어르신이 <b>혈압약·당뇨약</b>을 드시나요?</div>' +
      '<div class="vask-s">켜면 혈압·혈당을 적어 두고 진료 요약서에 함께 넣어요.</div>' +
      '<div class="vask-b"><button type="button" class="btn-ghost primary" data-a="vask-on">네, 일지 켜기</button>' +
      '<button type="button" class="btn-ghost" data-a="vask-off">아니요</button></div></div>';
  }
  /* v6.6 '👤 혼자 써요' — 요양보호사 없이 쓰는 방 */
  function soloOn(cfg) { return !!(cfg && cfg.solo); }
  function soloCard(cfg) {
    var on = soloOn(cfg);
    /* v6.7.1 혼자 켤 때 예전 요양보호사 링크를 자동으로 끊지 않습니다.
       필요할 때만 아래 버튼으로 끊습니다(사용자 결정 "버튼으로 두는게 좋지않을까?"). */
    return '<div class="card solo-card' + (on ? ' on' : '') + '"><h3>👤 요양보호사 없이 써요<span class="side">' + (on ? '켜짐' : '꺼짐') + '</span></h3>' +
      '<button type="button" class="row-line row-tap" data-a="solo-toggle" aria-pressed="' + (on ? 'true' : 'false') + '">' +
        '<span class="r-lab">어르신이 혼자(또는 가족과만) 관리</span>' +
        '<span class="switch' + (on ? ' on' : '') + '" aria-hidden="true"></span></button>' +
      '<div class="footnote" style="text-align:left">' + (on
        ? '어르신 화면에 혈압·혈당·일정이 켜져 있고, 요양보호사 메뉴는 숨겼어요.<br>약을 놓치면 <b>가족에게 바로</b> 알려요. <b>이미 보낸 요양보호사 링크는 그대로 열려 있으니</b>, 필요하면 아래에서 끊으세요.'
        : '켜면 어르신 화면에서 혈압·혈당·일정을 직접 관리하고 요양보호사 메뉴는 숨겨요.<br>요양보호사가 생기면 다시 끄면 돼요. 이미 보낸 요양보호사 링크는 <b>끊지 않고 그대로</b> 둡니다.') +
      '</div>' +
      (on ? '<div class="btn-row" style="margin-top:4px"><button type="button" class="btn-ghost" data-a="solo-cutcare">🔗 기존 요양보호사 링크 끊기</button></div>' +
        '<div class="footnote" style="text-align:left;margin-top:4px">요양보호사가 그만두었거나 링크를 잘못 보냈을 때만 누르세요. 끊으면 예전 링크로는 열리지 않아요.</div>' : '') +
      '</div>';
  }

  /* v6.7.1 요양보호사 'c' 열쇠를 새로 만들어 예전 링크를 무효화합니다.
     서버 반영을 확인하고, 안 바뀌었으면 예전 열쇠로 되돌립니다(화면만 바뀌는 것을 막음). */
  async function cutCareLink(st) {
    var tkOld = tokensOf(st);
    var tkOldC = tkOld.c;
    var tkNew = { s: tkOld.s || randToken(10), c: randToken(10), f: tkOld.f || randToken(10), v: tkOld.v || randToken(10) };
    var sentC = Sync.send({ k: 'config', v: { tokens: tkNew } });
    if (App.st && App.st.cfg) App.st.cfg.tokens = tkNew;
    if (App.k && App.k === tkOldC) { App.k = tkNew.c; storeToken(tkNew.c); }
    Promise.resolve(sentC).then(async function (pushedC) {
      if (!pushedC || Sync.apiMode !== 'rpc') return;
      var mC = await serverRoleOf(tkNew.c);
      if (mC === null || mC === 'caregiver') return;
      await restoreTokens(tkOld);
      if (App.k === tkNew.c) { App.k = tkOldC; storeToken(tkOldC); }
      render();
      toast('서버에서 링크가 바뀌지 않았어요 — 폰 날짜·시각을 확인하고 다시 눌러 주세요 (예전 링크는 그대로예요)', 6000);
    });
  }

  /* v4.4 어르신 화면 — 스스로 관리 (자녀·요양보호사 설정 탭에서도 같은 항목) */
  function settingsSelfcare(st) {
    var cfg = App.cfgDraft || st.cfg;
    var sc = selfcareCfg(cfg);
    var onN = (sc.bp ? 1 : 0) + (sc.glu ? 1 : 0) + (sc.pouch ? 1 : 0) + (sc.schedule ? 1 : 0) + (cfg.medPhoto ? 1 : 0);
    var html = soloCard(cfg);
    html += '<div class="card"><h3>👴 어르신 화면 — 스스로 관리<span class="side">' + (onN ? onN + '개 켜짐' : '모두 꺼짐') + '</span></h3>' +
      '<div class="footnote" style="text-align:left;margin:0 0 8px">필요한 기능만 어르신 화면에 보여 줍니다. 모두 끄면 가장 단순한 화면이 돼요.</div>';
    SELFCARE_ROWS.forEach(function (r) {
      /* v5.7 먹은 약 사진은 방 전체 설정(cfg.medPhoto)입니다 — selfcare-toggle 로 보내면
         허용 목록(bp·glu·pouch·schedule)에 걸려 아무 일도 일어나지 않았습니다. */
      var on = r.top ? !!cfg.medPhoto : !!sc[r.k];
      html += '<div class="row-line"><span class="r-lab">' + r.ico + ' ' + r.t + '</span>' +
        '<button type="button" class="switch' + (on ? ' on' : '') + '" data-a="' + (r.top ? 'medphoto-toggle' : 'selfcare-toggle') + '" data-v="' + r.k + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + r.t + ' ' + (on ? '끄기' : '켜기') + '"></button></div>';
    });
    html += '<div class="footnote" style="text-align:left">어르신 폰 [⚙️ 설정]에서도 바꿀 수 있어요. 꺼도 기록은 남습니다.</div>';
    return html + '</div>';
  }

  /* ---- v6.9 부모님 약 목록 — 병원별 정리 · 일반약 · 바뀐 약 알림 · 냉장고 시간표 · 진료 때 물어볼 질문 ----
     원칙: 앱은 약을 판단하지 않습니다. 가족이 적은 내용(받은 곳·일반약·분류)으로 '질문'만 골라 드립니다. */
  var DRUG_WHEN = [['am', '🌅 아침'], ['noon', '☀️ 점심'], ['pm', '🌙 저녁'], ['bed', '🛏 자기 전'], ['prn', '🕒 필요할 때']];
  var DRUG_CATS = [['', '고르지 않음'], ['cold', '감기약·콧물약'], ['sleep', '수면제·수면유도제'], ['pain', '진통제·소염제·파스'], ['stomach', '위장약·소화제'], ['supp', '영양제'], ['etc', '그 밖의 약']];
  /* v6.9.1 약사 확인 — 약국에서 산 일반약(영양제·파스·소화제·감기약)은 심평원 조제 내역에 나오지 않습니다 */
  var OTC_NOTE = '약국에서 산 영양제·파스·소화제·감기약 같은 일반약은 심평원 조제 내역에 나오지 않아요';
  var HIRA_URL = 'https://www.hira.or.kr/';
  function drugWhenIds() { return DRUG_WHEN.map(function (w) { return w[0]; }); }
  function drugClean(v) {
    v = v || {};
    var ids = drugWhenIds(), cats = DRUG_CATS.map(function (c) { return c[0]; });
    var when = Array.isArray(v.when) ? v.when.filter(function (w, i, a) { return ids.indexOf(w) >= 0 && a.indexOf(w) === i; }) : [];
    when.sort(function (a, b) { return ids.indexOf(a) - ids.indexOf(b); });
    return {
      name: String(v.name || '').trim().slice(0, 40),
      hosp: String(v.hosp || '').trim().slice(0, 30),
      otc: !!v.otc,
      cat: cats.indexOf(String(v.cat || '')) >= 0 ? String(v.cat || '') : '',
      when: when,
      note: String(v.note || '').trim().slice(0, 60)
    };
  }
  function drugWhenTxt(when) {
    var m = {};
    DRUG_WHEN.forEach(function (w) { m[w[0]] = w[1].replace(/^\S+\s/, ''); });
    return (when || []).map(function (w) { return m[w] || ''; }).filter(Boolean).join('·');
  }
  function drugCatTxt(c) { var t = ''; DRUG_CATS.forEach(function (x) { if (x[0] === c && c) t = x[1]; }); return t; }
  function drugDiff(a, b) {
    var out = [];
    if (a.name !== b.name) out.push('이름 ' + a.name + ' → ' + b.name);
    if (drugWhenTxt(a.when) !== drugWhenTxt(b.when)) out.push('먹는 때 ' + (drugWhenTxt(a.when) || '없음') + ' → ' + (drugWhenTxt(b.when) || '없음'));
    if (a.hosp !== b.hosp) out.push('받은 곳 ' + (a.hosp || '없음') + ' → ' + (b.hosp || '없음'));
    if (a.otc !== b.otc) out.push(b.otc ? '일반약으로 바꿈' : '처방약으로 바꿈');
    if (a.cat !== b.cat) out.push('분류 ' + (drugCatTxt(b.cat) || '없음'));
    if (a.note !== b.note) out.push('메모 ' + (b.note || '지움'));
    return out.join(' · ');
  }
  function myDev() {
    var d = lsGet('ansim:devid');
    if (!d) { d = 'd' + uid(); lsSet('ansim:devid', d); }
    return d;
  }
  function drugsOf(st) { return (st && st.drugs) || []; }
  /* 병원별 묶음 — 처방약은 받은 곳별, 일반약은 따로 맨 아래 */
  function drugGroups(st) {
    var map = {}, order = [], otc = [];
    drugsOf(st).forEach(function (d) {
      if (d.otc) { otc.push(d); return; }
      var h = d.hosp || '';
      if (!map[h]) { map[h] = []; order.push(h); }
      map[h].push(d);
    });
    order.sort(function (a, b) { return a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'ko'); });
    var g = order.map(function (h) { return { key: h, title: h ? '🏥 ' + h : '🏥 받은 곳 미입력', list: map[h], otc: false }; });
    if (otc.length) g.push({ key: '__otc', title: '🛒 약국에서 산 약 (일반약)', list: otc, otc: true });
    return g;
  }
  function drugHosps(st) {
    var seen = {}, out = [];
    drugsOf(st).forEach(function (d) { if (!d.otc && d.hosp && !seen[d.hosp]) { seen[d.hosp] = 1; out.push(d.hosp); } });
    return out;
  }
  /* 꾸준히 먹는 약 수 — '필요할 때'만 체크한 약은 뺍니다 */
  function drugRegularN(st) {
    return drugsOf(st).filter(function (d) { return !(d.when.length === 1 && d.when[0] === 'prn'); }).length;
  }
  /* 진료 때 물어볼 질문 — 판정이 아니라 가족이 적은 사실에 맞춘 질문만 */
  function drugQuestions(st) {
    var q = [], ds = drugsOf(st);
    if (!ds.length) return q;
    var hs = drugHosps(st);
    var otcCold = ds.filter(function (d) { return d.otc && d.cat === 'cold'; });
    var sleep = ds.filter(function (d) { return d.cat === 'sleep'; });
    var otcPain = ds.filter(function (d) { return d.otc && d.cat === 'pain'; });
    var otcAny = ds.filter(function (d) { return d.otc; });
    var n = drugRegularN(st);
    if (hs.length >= 2) q.push({ q: '다른 병원에서 받은 약도 함께 보여 드릴게요. 겹치거나 같이 먹으면 안 되는 약이 있을까요?', why: '처방받은 곳이 ' + hs.length + '곳이에요 (' + hs.slice(0, 3).join(' · ') + (hs.length > 3 ? ' 외' : '') + ')' });
    if (otcCold.length) q.push({ q: '약국에서 산 감기약(' + otcCold.map(function (d) { return d.name; }).slice(0, 2).join(', ') + ')을 지금 약과 같이 드셔도 될까요?', why: OTC_NOTE + ' — 의사가 모를 수 있어요' });
    if (sleep.length) q.push({ q: '자기 전에 드시는 수면제·수면유도제(' + sleep.map(function (d) { return d.name; }).slice(0, 2).join(', ') + ')가 어르신께 맞는지, 넘어질 걱정은 없는지 여쭤봐도 될까요?', why: '수면을 돕는 약은 어르신 낙상과 관련이 있어 의료진과 함께 확인하는 게 좋아요' });
    if (otcPain.length) q.push({ q: '따로 사서 드시는 진통제(' + otcPain.map(function (d) { return d.name; }).slice(0, 2).join(', ') + ')를 하루 몇 번까지 드셔도 될까요?', why: '일반약 진통제도 지금 드시는 약과 함께 확인해 두면 좋아요' });
    if (otcAny.length && !otcCold.length && !otcPain.length) q.push({ q: '약국에서 산 약(' + otcAny.map(function (d) { return d.name; }).slice(0, 2).join(', ') + ')도 같이 드셔도 될까요?', why: OTC_NOTE + ' — 의사가 모를 수 있어요' });
    if (n >= 5) q.push({ q: '지금 드시는 약이 ' + n + '가지예요. 모두 계속 필요한 약인지, 줄여도 되는 약이 있는지 여쭤봐도 될까요?', why: '약 이름 기준 ' + n + '가지 (필요할 때만 먹는 약 제외)' });
    return q;
  }
  function drugCanEdit(st) { return roleNow(st) === 'family' && !viewOnly(st); }
  function drugRowHtml(d, canEdit) {
    var sub = [drugWhenTxt(d.when), drugCatTxt(d.cat), d.note].filter(Boolean).join(' · ');
    var inner = '<span class="dg-n">' + esc(d.name) + '</span>' + (sub ? '<span class="dg-s">' + esc(sub) + '</span>' : '');
    return canEdit
      ? '<button type="button" class="dg-row" data-a="drug-edit" data-v="' + esc(d.did) + '" aria-label="' + esc(d.name) + ' 고치기">' + inner + '<span class="dg-e" aria-hidden="true">✏️</span></button>'
      : '<div class="dg-row ro">' + inner + '</div>';
  }
  function drugLogLine(x) {
    var verb = x.act === 'add' ? '추가' : x.act === 'del' ? '뺌' : '바뀜';
    return esc(x.name) + ' ' + verb + (x.diff ? ' (' + esc(x.diff) + ')' : '');
  }
  function polyCard(st) {
    var n = drugRegularN(st);
    if (n < 10) return '';
    return '<div class="dq poly" role="note"><b>📞 건강보험공단 ‘다제약물 관리사업’ 무료 상담을 알아보세요</b>' +
      '<span>만성질환이 있고 서로 다른 성분의 약을 10가지 넘게 꾸준히(6개월 중 60일 이상) 드시면 약사·의사가 집이나 병원에서 약을 함께 점검해 주는 사업의 대상일 수 있어요.</span>' +
      '<span>대상인지·사는 곳에서 되는지는 <a href="tel:15771000">국민건강보험공단 1577-1000</a>에 물어보세요.</span>' +
      '<small>여기 숫자는 약 이름 기준 ' + n + '가지라 성분 수와 다를 수 있어요.</small></div>';
  }
  /* ---- v6.9.3 심평원 '내가 먹는 약! 한눈에' 엑셀 불러오기 ----
     원칙: 받은 파일은 이 폰 안에서만 읽습니다(서버로 보내지 않음). 고른 약 이름만 방에 저장.
     실제 내려받은 파일을 보지 못했으므로, 헤더 줄을 찾아 열 이름이 조금 달라도
     (제품명/약품명, 조제기관/약국, 1회 투약량/투약량 …) 알아보게 만들었습니다. */
  var HIRA_MAX = 8 * 1024 * 1024;
  var HIRA_COLS = [
    ['name', ['제품명', '약품명', '약이름', '약명', '품목명', '의약품명', '처방약명', '제품', '약품']],
    ['ingredient', ['성분명', '성분', '주성분', '성분명칭']],
    ['clinic', ['처방기관', '처방기관명', '처방병원', '처방의료기관', '병원명', '병원', '의원', '의료기관', '요양기관', '병의원']],
    ['pharm', ['조제기관', '조제기관명', '조제약국', '약국명', '약국']],
    ['hosp', ['받은곳', '받은병원', '기관명', '기관']],
    ['date', ['조제일자', '조제일', '조제날짜', '처방일자', '처방일', '투약일자', '투약일', '일자']],
    ['code', ['약품코드', '보험코드', '약품코드번호', '코드번호', '코드']],
    ['effect', ['약효분류', '약효', '효능군', '효능', '분류']],
    ['unit', ['단위', '투약단위']],
    ['dose', ['1회투약량', '1회투여량', '1회투약', '1회량', '회당투약량', '투약량', '투여량']],
    ['freq', ['1일투여횟수', '1일투약횟수', '1일투여', '1일횟수', '투여횟수', '투약횟수', '횟수']],
    ['days', ['총투약일수', '총투여일수', '투약일수', '투여일수', '총일수', '일수']],
    ['notice', ['안전성서한', '안전성서한속보', '안전성속보', '속보', '주의사항']]
  ];
  var HIRA_LABEL = { name: '제품명', ingredient: '성분명', clinic: '처방기관', pharm: '조제기관', hosp: '받은 곳', date: '조제일자', code: '약품코드', effect: '약효', unit: '단위', dose: '1회 투약량', freq: '1일 투여횟수', days: '총 투약일수', notice: '안전성 서한' };
  function hiraNorm(s) {
    return String(s == null ? '' : s).replace(/\u00A0/g, ' ')
      .replace(/\[[^\]]*\]/g, '')
      .replace(/[\s(){}·.,:;'"“”‘’_\/\\~\-]/g, '')
      .toLowerCase();
  }
  function hiraFieldOf(head) {
    var h = hiraNorm(head);
    if (!h || h.length < 2) return '';
    var best = '', bw = 0;
    for (var i = 0; i < HIRA_COLS.length; i++) {
      var syn = HIRA_COLS[i][1];
      for (var j = 0; j < syn.length; j++) {
        var s = hiraNorm(syn[j]);
        if (!s) continue;
        var w = 0;
        if (h === s) w = 1000 + s.length;
        else if (h.indexOf(s) >= 0) w = s.length;
        if (w > bw) { bw = w; best = HIRA_COLS[i][0]; }
      }
    }
    return best;
  }
  function hiraMapRow(cells) {
    var map = {};
    for (var i = 0; i < (cells || []).length; i++) {
      var f = hiraFieldOf(cells[i]);
      if (f && map[f] == null) map[f] = i;
    }
    return map;
  }
  /* 머리글 줄 찾기 — 제목 줄이 위에 몇 줄 있어도 제품명 열이 있는 줄을 찾습니다 */
  function hiraFindHeader(rows) {
    var best = null, lim = Math.min(rows.length, 25);
    for (var i = 0; i < lim; i++) {
      var cells = rows[i] || [];
      if (cells.length < 2) continue;
      var map = hiraMapRow(cells);
      if (map.name == null) continue;
      var n = Object.keys(map).length;
      if (n < 2) continue;
      if (!best || n > best.n) best = { i: i, map: map, n: n, head: cells };
    }
    return best;
  }
  function hiraClean(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
  function hiraNum(v) {
    var s = hiraClean(v);
    if (!s) return '';
    var m = s.match(/\d+(?:\.\d+)?/);
    if (!m) return '';
    var n = parseFloat(m[0]);
    if (!isFinite(n)) return '';
    return String(Math.round(n * 100) / 100);
  }
  function hiraDate(v) {
    var s = hiraClean(v);
    if (!s) return '';
    var m = s.match(/^(\d{4})[.\-\/년]\s*(\d{1,2})[.\-\/월]\s*(\d{1,2})/);
    if (m) return m[1] + '-' + pad(+m[2]) + '-' + pad(+m[3]);
    if (/^\d{8}$/.test(s)) return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8);
    m = s.match(/^\d{5}(?:\.\d+)?$/);
    if (m) {
      var n = parseInt(s, 10);
      if (n > 20000 && n < 80000) {   /* 엑셀 날짜 일련번호 */
        var d = new Date(Date.UTC(1899, 11, 30) + n * 86400000);
        return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
      }
    }
    return '';
  }
  function hiraDose(r, map) {
    var bits = [];
    var dose = map.dose != null ? hiraNum(r[map.dose]) : '';
    var unit = map.unit != null ? hiraClean(r[map.unit]).slice(0, 4) : '';
    var freq = map.freq != null ? hiraNum(r[map.freq]) : '';
    var days = map.days != null ? hiraNum(r[map.days]) : '';
    if (dose) bits.push('1회 ' + dose + (unit || ''));
    if (freq) bits.push('1일 ' + freq + '회');
    if (days) bits.push(days + '일');
    return bits.join(' · ');
  }
  function hiraRowsToItems(rows, st) {
    var hd = hiraFindHeader(rows);
    if (!hd) return { err: 'head' };
    var map = hd.map, byKey = {}, order = [], rowsRead = 0, have = {};
    drugsOf(st).forEach(function (d) { have[hiraNorm(d.name)] = 1; });
    for (var i = hd.i + 1; i < rows.length && i < 4000; i++) {
      var r = rows[i] || [];
      var name = hiraClean(r[map.name]);
      if (!name || /^\d{1,4}$/.test(name)) continue;
      if (hiraNorm(name) === hiraNorm(hd.head[map.name])) continue;   /* 머리글이 한 번 더 나온 파일 */
      rowsRead++;
      var date = map.date != null ? hiraDate(r[map.date]) : '';
      var key = hiraNorm(name);
      if (byKey[key]) {
        var it0 = byKey[key];
        it0.n++;
        if (date && date > it0.date) {   /* 더 최근 처방이 있으면 그 처방 기준으로 */
          it0.date = date;
          var hz = (map.clinic != null ? hiraClean(r[map.clinic]) : '') || (map.hosp != null ? hiraClean(r[map.hosp]) : '') || (map.pharm != null ? hiraClean(r[map.pharm]) : '');
          if (hz) it0.hosp = hz.slice(0, 30);
          var bz = hiraDose(r, map);
          if (bz) { it0.dose = bz; it0.note = bz.slice(0, 60); }
        }
        continue;
      }
      var clinic = map.clinic != null ? hiraClean(r[map.clinic]) : '';
      var pharm = map.pharm != null ? hiraClean(r[map.pharm]) : '';
      var hosp = clinic || (map.hosp != null ? hiraClean(r[map.hosp]) : '') || pharm;
      var bits = hiraDose(r, map);
      byKey[key] = {
        key: key,
        name: name.slice(0, 40),
        hosp: hosp.slice(0, 30),
        dose: bits,
        note: bits.slice(0, 60),
        date: date,
        n: 1,
        dup: !!have[key],
        sel: !have[key]
      };
      order.push(key);
    }
    var list = order.map(function (k) { return byKey[k]; });
    if (!list.length) return { err: 'empty', rowsRead: rowsRead };
    list.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return a.name.localeCompare(b.name, 'ko');
    });
    return { items: list.slice(0, 200), rowsRead: rowsRead, total: list.length, fields: Object.keys(map) };
  }
  /* --- 파일 읽기: .xlsx(zip+xml) · .csv · 비밀번호 잠김/예전 .xls 안내 --- */
  function hiraKind(u8) {
    if (u8.length > 3 && u8[0] === 0x50 && u8[1] === 0x4B) return 'xlsx';
    if (u8.length > 7 && u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0) return 'ole';
    return 'text';
  }
  function hiraU16(d, o) { return d[o] | (d[o + 1] << 8); }
  function hiraU32(d, o) { return (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0; }
  function hiraZipList(u8) {
    var n = u8.length, eocd = -1, lo = Math.max(0, n - 66000);
    for (var i = n - 22; i >= lo; i--) if (hiraU32(u8, i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return null;
    var cnt = hiraU16(u8, eocd + 10), p = hiraU32(u8, eocd + 16), out = {};
    for (var k = 0; k < cnt; k++) {
      if (p + 46 > n || hiraU32(u8, p) !== 0x02014b50) break;
      var meth = hiraU16(u8, p + 10), csize = hiraU32(u8, p + 20);
      var nl = hiraU16(u8, p + 28), el = hiraU16(u8, p + 30), cl = hiraU16(u8, p + 32);
      var name = new TextDecoder('utf-8').decode(u8.subarray(p + 46, p + 46 + nl));
      out[name] = { meth: meth, csize: csize, lho: hiraU32(u8, p + 42) };
      p += 46 + nl + el + cl;
    }
    return out;
  }
  async function hiraUnzip(u8, ent) {
    var p = ent.lho;
    if (p + 30 > u8.length || hiraU32(u8, p) !== 0x04034b50) throw new Error('zip');
    var s = p + 30 + hiraU16(u8, p + 26) + hiraU16(u8, p + 28);
    var body = u8.subarray(s, s + ent.csize);
    if (ent.meth === 0) return body;
    if (ent.meth !== 8) throw new Error('zip-method');
    if (typeof DecompressionStream !== 'function') throw new Error('no-inflate');
    var st2 = new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(st2).arrayBuffer());
  }
  function hiraXml(u8) { return new DOMParser().parseFromString(new TextDecoder('utf-8').decode(u8), 'application/xml'); }
  function hiraColIdx(ref) {
    var m = String(ref || '').match(/^([A-Z]+)/), n = 0;
    if (!m) return -1;
    for (var i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64);
    return n - 1;
  }
  /* 시트 여러 개인 파일(요약 + 상세 등)도 첫 시트만 보고 포기하지 않도록 모두 읽습니다 */
  async function hiraXlsxBook(u8) {
    var zip = hiraZipList(u8);
    if (!zip) throw new Error('zip');
    var shared = [];
    if (zip['xl/sharedStrings.xml']) {
      var sis = hiraXml(await hiraUnzip(u8, zip['xl/sharedStrings.xml'])).getElementsByTagName('si');
      for (var i = 0; i < sis.length; i++) {
        var ts = sis[i].getElementsByTagName('t'), s = '';
        for (var j = 0; j < ts.length; j++) s += ts[j].textContent || '';
        shared.push(s);
      }
    }
    var paths = [], names = [], relMap = {};
    if (zip['xl/workbook.xml'] && zip['xl/_rels/workbook.xml.rels']) {
      var rl = hiraXml(await hiraUnzip(u8, zip['xl/_rels/workbook.xml.rels'])).getElementsByTagName('Relationship');
      for (var k = 0; k < rl.length; k++) {
        var tgt = String(rl[k].getAttribute('Target') || '');
        if (tgt) relMap[rl[k].getAttribute('Id')] = tgt.charAt(0) === '/' ? tgt.slice(1) : 'xl/' + tgt.replace(/^\.\//, '');
      }
      var shs = hiraXml(await hiraUnzip(u8, zip['xl/workbook.xml'])).getElementsByTagName('sheet');
      for (var si = 0; si < shs.length; si++) {
        var pth = relMap[shs[si].getAttribute('r:id') || shs[si].getAttribute('id') || ''];
        if (pth && zip[pth]) { paths.push(pth); names.push(String(shs[si].getAttribute('name') || '')); }
      }
    }
    if (!paths.length) {
      var cands = Object.keys(zip).filter(function (n) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(n); });
      cands.sort(function (a, b) { return (+a.match(/(\d+)/)[1]) - (+b.match(/(\d+)/)[1]); });
      cands.forEach(function (n) { paths.push(n); names.push(n.replace(/^.*\//, '')); });
    }
    if (!paths.length) throw new Error('sheet');
    var book = [];
    for (var pi = 0; pi < paths.length && pi < 8; pi++) {
      var rowsEl = hiraXml(await hiraUnzip(u8, zip[paths[pi]])).getElementsByTagName('row'), rows = [];
    for (var r = 0; r < rowsEl.length && rows.length < 4000; r++) {
      var cells = rowsEl[r].getElementsByTagName('c'), row = [];
      for (var c = 0; c < cells.length; c++) {
        var ci = hiraColIdx(cells[c].getAttribute('r'));
        if (ci < 0 || ci > 200) ci = row.length;
        var t = cells[c].getAttribute('t'), vEl = cells[c].getElementsByTagName('v')[0], val = vEl ? vEl.textContent : '';
        if (t === 's') val = shared[+val] != null ? shared[+val] : '';
        else if (t === 'inlineStr') {
          var iss = cells[c].getElementsByTagName('t'), sv = '';
          for (var x = 0; x < iss.length; x++) sv += iss[x].textContent || '';
          val = sv;
        } else if (t === 'e') val = '';
        while (row.length < ci) row.push('');
        row[ci] = val;
      }
      rows.push(row);
    }
      book.push({ name: names[pi] || ('시트 ' + (pi + 1)), rows: rows });
      if (rows.length >= 4000) break;
    }
    return book;
  }
  function hiraDecode(u8) {
    var t = '';
    try { t = new TextDecoder('utf-8', { fatal: false }).decode(u8); } catch (e) {}
    if (!t || t.indexOf('\uFFFD') >= 0) {
      try { t = new TextDecoder('euc-kr').decode(u8); } catch (e2) {}
    }
    return String(t || '').replace(/^\uFEFF/, '');
  }
  function hiraCsvRows(text) {
    var head = text.slice(0, 4000);
    var nt = (head.match(/\t/g) || []).length, nc = (head.match(/,/g) || []).length, ns = (head.match(/;/g) || []).length;
    var delim = (nt > nc && nt >= ns) ? '\t' : (ns > nc && ns > nt) ? ';' : ',';
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (q) {
        if (ch === '"') { if (text.charAt(i + 1) === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; if (rows.length > 4000) break; }
      else if (ch !== '\r') cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function hiraErrMsg(code) {
    if (code === 'no-inflate') return '이 브라우저에서는 .xlsx를 열 수 없어요. 엑셀에서 [다른 이름으로 저장 → CSV(쉼표로 분리)]로 저장한 파일을 올려 주세요.';
    if (code === 'zip' || code === 'zip-method' || code === 'sheet') return '엑셀 파일을 읽지 못했어요. 엑셀에서 열어 .xlsx 또는 .csv로 다시 저장한 뒤 올려 주세요.';
    if (code === 'html') return '웹페이지로 저장된 파일 같아요. 심평원에서 받은 엑셀(.xlsx)이나 .csv 파일을 골라 주세요.';
    if (code === 'head') return '심평원 엑셀에서 받은 파일인지 확인해 주세요 — 약 이름 열(제품명)을 찾지 못했어요. 엑셀 첫 줄에 열 이름이 있어야 읽을 수 있어요.';
    if (code === 'empty') return '약 이름이 적힌 줄을 찾지 못했어요. 조회 기간에 조제 내역이 있는지 확인해 주세요.';
    return '파일을 읽지 못했어요. 엑셀에서 열어 .xlsx 또는 .csv로 저장한 뒤 다시 올려 주세요.';
  }
  async function hiraReadFile(file) {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var box = App.hira;
    if (!drugCanEdit(st) || !box) return;
    if (file.size > HIRA_MAX) {
      box.err = '파일이 너무 커요 (8MB까지). 심평원 엑셀은 보통 1MB보다 작아요 — 다른 파일을 골랐는지 확인해 주세요.';
      renderHiraSheet();
      return;
    }
    box.busy = true; box.err = ''; box.items = []; box.file = String(file.name || '');
    renderHiraSheet();
    try {
      var u8 = new Uint8Array(await file.arrayBuffer());
      var kind = hiraKind(u8), res;
      if (kind === 'ole') {
        box.err = '비밀번호가 걸린 엑셀이거나 예전 .xls 파일이에요. 엑셀에서 열어 비밀번호(생년월일 8자리)를 풀고 [다른 이름으로 저장 → .xlsx 또는 .csv]로 저장한 파일을 올려 주세요.';
        return;
      }
      if (kind === 'xlsx') {
        var book = await hiraXlsxBook(u8), firstErr = '';
        res = null;
        for (var bi = 0; bi < book.length; bi++) {
          var r0 = hiraRowsToItems(book[bi].rows, st);
          if (!r0.err) { res = r0; res.sheet = book.length > 1 ? book[bi].name : ''; break; }
          if (!firstErr) firstErr = r0.err;
        }
        if (!res) res = { err: firstErr || 'head' };
      } else {
        var txt = hiraDecode(u8);
        if (/^\s*</.test(txt)) throw new Error('html');
        res = hiraRowsToItems(hiraCsvRows(txt), st);
      }
      if (res.err) { box.err = hiraErrMsg(res.err); return; }
      box.items = res.items; box.rowsRead = res.rowsRead; box.fields = res.fields; box.sheet = res.sheet || '';
    } catch (e) {
      box.err = hiraErrMsg((e && e.message) || '');
    } finally {
      box.busy = false;
      if (App.hira === box) renderHiraSheet();   /* 시트를 닫았거나 새로 열었으면 그리지 않음 */
    }
  }
  function hiraSelN() { return ((App.hira && App.hira.items) || []).filter(function (x) { return x.sel; }).length; }
  function hiraDupN() { return ((App.hira && App.hira.items) || []).filter(function (x) { return x.dup; }).length; }
  function openHiraSheet() {
    App.hira = { items: [], err: '', busy: false, file: '', rowsRead: 0, fields: [] };
    renderHiraSheet();
    document.getElementById('sheet').hidden = false;
  }
  function renderHiraSheet() {
    var h = App.hira || {};
    var items = h.items || [];
    var n = hiraSelN();
    var allFields = (h.fields || []).map(function (f) { return HIRA_LABEL[f] || f; }).filter(Boolean);
    var fields = allFields.slice(0, 6).join(' · ') + (allFields.length > 6 ? ' 외 ' + (allFields.length - 6) + '개' : '');
    var html = '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner">' +
        '<div class="sheet-head"><h2>📥 심평원 엑셀 불러오기</h2>' +
          '<button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">심평원 <b>‘내가 먹는 약! 한눈에’</b>에서 받은 파일을 읽어 약 목록으로 옮겨요. 파일은 <b>이 폰에서만</b> 읽고, 고른 약 이름만 가족 방에 저장해요.</div>' +
        '<ol class="hi-steps">' +
          '<li>PC에서 심평원 → <b>내가 먹는 약! 한눈에</b> 본인인증 → <b>나의 투약이력</b>에서 조제기관을 눌러 상세내역을 연 뒤 <b>[다운로드]</b>(또는 [세부내역 저장])</li>' +
          '<li>파일에 비밀번호(생년월일 8자리)가 걸려 있으면 <b>엑셀에서 열어 비밀번호를 풀고</b> .xlsx 또는 .csv로 저장</li>' +
          '<li>아래 버튼으로 그 파일을 골라 주세요</li>' +
        '</ol>' +
        '<label class="hi-pick">' + (h.busy ? '⏳ 파일을 읽는 중이에요…' : '📄 엑셀·CSV 파일 고르기') +
          '<input id="hiraFile" class="vh" type="file" accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"></label>' +
        '<a class="hi-open" href="' + HIRA_URL + '" target="_blank" rel="noopener">심평원 ‘내가 먹는 약! 한눈에’ 열기</a>' +
        '<div class="footnote" style="text-align:left;margin-top:8px">🛒 ' + OTC_NOTE + ' — 여기에 따로 적어 주세요.</div>';
    if (h.err) html += '<div class="hi-err" role="alert">' + esc(h.err) + '</div>';
    if (items.length) {
      html += '<div class="hi-res"><b>' + esc(h.file || '고른 파일') + '</b>에서 약 <b>' + items.length + '가지</b>를 찾았어요' +
        (h.sheet ? ' <span class="hi-dim">· ' + esc(h.sheet) + ' 시트</span>' : '') +
        (h.rowsRead ? ' <span class="hi-dim">(내역 ' + h.rowsRead + '줄' + (h.rowsRead > items.length * 1.5 ? ' · 같은 약은 가장 최근 처방 하나로 합쳤어요' : '') + ')</span>' : '') +
        (hiraDupN() ? '<br><span class="hi-dim">이미 목록에 있는 약 ' + hiraDupN() + '가지는 빼 두었어요</span>' : '') +
        (fields ? '<br><span class="hi-dim">읽은 열: ' + esc(fields) + '</span>' : '') + '</div>';
      html += '<div class="hi-bar"><button type="button" class="btn-ghost" data-a="hira-all">' +
        (items.some(function (x) { return !x.dup && !x.sel; }) ? '모두 고르기' : '모두 풀기') + '</button>' +
        '<span class="hi-cnt">' + n + '개 고름</span></div>';
      html += '<div class="hi-list">' + items.map(function (x, i) {
        return '<label class="hi-row"><input type="checkbox" class="hi-ck" data-i="' + i + '"' + (x.sel ? ' checked' : '') + '>' +
          '<span class="hi-b"><span class="hi-n">' + esc(x.name) + '</span>' +
          '<span class="hi-s">' + esc([x.hosp, x.dose].filter(Boolean).join(' · ') || '받은 곳·용법 없음') + '</span>' +
          (x.dup ? '<span class="hi-tag">이미 목록에 있어요</span>' : '') +
          (x.n > 1 ? '<span class="hi-tag">' + x.n + '번 처방</span>' : '') +
          '</span></label>';
      }).join('') + '</div>';
      html += '<button id="hiraGo" class="btn-primary" data-a="hira-import"' + (n ? '' : ' disabled') + '>선택한 약 ' + n + '개 목록에 넣기</button>' +
        '<div class="footnote" style="text-align:left">엑셀에는 <b>먹는 때</b>와 <b>약 종류</b>가 없어요. 넣은 뒤 목록에서 ✏️를 눌러 골라 주세요.<br>지금 복용 중인 약인지는 꼭 약 봉투·처방전과 맞춰 확인해 주세요.</div>';
    }
    html += '</div>';
    document.getElementById('sheet').innerHTML = html;
  }
  function hiraImport() {
    var h = App.hira;
    var st = App.st || derive(Array.from(Sync.ops.values()));
    if (!h || !drugCanEdit(st)) return;
    var pick = (h.items || []).filter(function (x) { return x.sel; });
    if (!pick.length) { toast('넣을 약을 골라 주세요'); return; }
    var by = roleNow(st), dv = myDev();
    pick.forEach(function (x) {
      Sync.send({ k: 'drug', did: 'g_' + uid(), v: { name: x.name, hosp: x.hosp, otc: false, cat: '', when: [], note: x.note }, by: by, dv: dv });
    });
    App.hira = null;
    closeSheet();
    render();
    toast(pick.length + '개를 약 목록에 넣었어요 — 먹는 때는 ✏️로 골라 주세요', 4200);
  }
  function drugCard(st) {
    var ds = drugsOf(st), canEdit = drugCanEdit(st);
    var hs = drugHosps(st);
    var html = '<div class="card drug-card" id="drugCard"><h3>💊 부모님 약 목록<span class="side">' + ds.length + '개' + (hs.length ? ' · 병원 ' + hs.length + '곳' : '') + '</span></h3>';
    if (!ds.length) {
      html += '<div class="empty">약 봉투를 보면서 <b>약 이름</b>과 <b>받은 병원</b>을 적어 두세요.<br>진료 요약서에 병원별로 정리되고, 가족 모두 같은 목록을 봐요.<br>약국에서 산 영양제·파스·소화제·감기약도 함께 적어 주세요 (심평원 조제 내역에 나오지 않아요).</div>';
    } else {
      drugGroups(st).forEach(function (g) {
        html += '<div class="dg"><div class="dg-h">' + esc(g.title) + '<span>' + g.list.length + '개</span></div>' +
          g.list.map(function (d) { return drugRowHtml(d, canEdit); }).join('') + '</div>';
      });
    }
    if (canEdit) html += '<button type="button" class="btn-primary" data-a="drug-add">＋ 약 추가</button>' +
      '<button type="button" class="btn-ghost dg-imp" data-a="hira-open">📥 심평원 엑셀 불러오기</button>';
    if (ds.length) {
      html += '<div class="btn-row" style="margin-top:8px">' +
        '<button type="button" class="btn-ghost" data-a="drug-fridge">🧲 냉장고 시간표 인쇄</button>' +
        '<button type="button" class="btn-ghost" data-a="drug-copy">📋 목록 복사</button></div>';
    }
    var log = (st.drugLog || []).slice(-3).reverse();
    if (log.length) {
      html += '<div class="dg-log"><b>최근 바뀐 약</b>' + log.map(function (x) {
        return '<div>' + (x.t ? fmtShort(dayKey(kd(x.t))) + ' ' + fmtHM(x.t) + ' · ' : '') + drugLogLine(x) + (x.by ? ' <small>(' + esc(roleName(x.by)) + ')</small>' : '') + '</div>';
      }).join('') + '</div>';
    }
    var qs = drugQuestions(st);
    if (qs.length) {
      html += '<div class="dq"><b>🩺 다음 진료 때 이렇게 물어보세요</b><ol>' + qs.map(function (x) {
        return '<li>' + esc(x.q) + '<small>' + esc(x.why) + '</small></li>';
      }).join('') + '</ol><small class="dq-f">앱은 약을 판단하지 않아요. 적어 주신 내용에 맞춰 질문만 골라 드려요.</small></div>';
    }
    html += polyCard(st);
    html += '<div class="footnote" style="text-align:left;margin-top:8px">처방받아 조제한 약은 건강보험심사평가원 <b>‘내가 먹는 약! 한눈에’</b>에서 최근 1년 내역을 볼 수 있어요 (본인 인증). ' +
      '<a href="' + HIRA_URL + '" target="_blank" rel="noopener">심평원 열기</a>' +
      '<br>🛒 ' + OTC_NOTE + ' — <b>여기에 따로 적어 두세요.</b></div>';
    return html + '</div>';
  }
  /* 다른 가족 폰에서 약 목록이 바뀌면 오늘 화면 위에 한 줄 */
  function drugChangeBand(st) {
    if (Sync.room === DEMO_ROOM) return '';
    var sk = devKey('drugseen');
    var raw = lsGet(sk);
    if (!raw) { lsSet(sk, String(Date.now())); return ''; }
    var seen = +raw || 0, me = myDev();
    var news = (st.drugLog || []).filter(function (x) { return x.t > seen && x.dv !== me; });
    if (!news.length) return '';
    var last = news[news.length - 1];
    return '<div class="dg-band" role="status"><span>💊 <b>약 목록이 바뀌었어요</b> · ' + drugLogLine(last) + (news.length > 1 ? ' 외 ' + (news.length - 1) + '건' : '') + '</span>' +
      '<button type="button" class="btn-ghost" data-a="drug-seen">확인</button></div>';
  }
  function drugListText(st) {
    var L = ['[안심핑] ' + whoOf(st) + ' 복용 약 목록 (' + fmtShort(dayKey()) + ')'];
    drugGroups(st).forEach(function (g) {
      L.push('');
      L.push(g.title.replace(/^\S+\s/, '■ '));
      g.list.forEach(function (d) {
        var sub = [drugWhenTxt(d.when), d.note].filter(Boolean).join(' · ');
        L.push('· ' + d.name + (sub ? ' — ' + sub : ''));
      });
    });
    var qs = drugQuestions(st);
    if (qs.length) {
      L.push('');
      L.push('■ 진료 때 여쭤볼 것');
      qs.forEach(function (x, i) { L.push((i + 1) + '. ' + x.q); });
    }
    L.push('');
    L.push('※ 가족이 적은 목록이에요. 약 변경은 꼭 의사·약사와 상의해 주세요.');
    return L.join('\n');
  }
  /* 냉장고에 붙이는 시간표 — 먹는 때별로 약 이름을 크게 */
  function fridgeHtml(st) {
    var ds = drugsOf(st);
    var html = '<div class="rep-doc fridge">' +
      '<div class="rep-head"><div class="rep-kicker">안심핑 · 냉장고에 붙여 두세요</div>' +
      '<h1 class="rep-title">' + esc(whoOf(st)) + ' 약 먹는 시간표</h1>' +
      '<div class="rep-made">' + fmtLong(dayKey()) + ' 기준</div></div>' +
      '<table class="rep-table fr-table"><tbody>';
    DRUG_WHEN.forEach(function (w) {
      var list = ds.filter(function (d) { return d.when.indexOf(w[0]) >= 0; });
      if (!list.length) return;
      html += '<tr><th>' + w[1] + '</th><td class="left">' + list.map(function (d) {
        return '<div class="fr-d">☐ <b>' + esc(d.name) + '</b>' + (d.note ? ' <span>' + esc(d.note) + '</span>' : '') + '</div>';
      }).join('') + '</td></tr>';
    });
    var none = ds.filter(function (d) { return !d.when.length; });
    if (none.length) html += '<tr><th>먹는 때 미정</th><td class="left">' + none.map(function (d) { return '<div class="fr-d">' + esc(d.name) + '</div>'; }).join('') + '</td></tr>';
    html += '</tbody></table>' +
      '<div class="rep-foot">약이 바뀌면 안심핑에서 다시 인쇄해 주세요. 약을 끊거나 바꾸는 건 꼭 의사·약사와 상의해 주세요.</div></div>';
    return html;
  }
  function openFridge(st) {
    var el = document.getElementById('report');
    if (!el) return;
    el.innerHTML = '<div class="rep-bar">' +
        '<button type="button" class="rep-x" data-a="report-close" aria-label="닫기">✕</button>' +
        '<div class="rep-bar-t">냉장고 약 시간표</div>' +
        '<button type="button" class="rep-b primary" data-a="report-print" aria-label="인쇄 또는 PDF로 저장">🖨<span> 인쇄·PDF</span></button>' +
      '</div><div class="rep-wrap">' + fridgeHtml(st) + '</div>';
    el.hidden = false;
    el.scrollTop = 0;
    document.body.classList.add('rep-open');
  }
  /* 약 추가·수정 시트 */
  function openDrugSheet(did) {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var d = null;
    drugsOf(st).forEach(function (x) { if (x.did === did) d = x; });
    App.drugForm = d
      ? { did: d.did, name: d.name, hosp: d.hosp, otc: d.otc, cat: d.cat, when: d.when.slice(), note: d.note, isEdit: true }
      : { did: 'g_' + uid(), name: '', hosp: '', otc: false, cat: '', when: [], note: '', isEdit: false };
    renderDrugSheet();
    document.getElementById('sheet').hidden = false;
    setTimeout(function () { var n = document.getElementById('drugName'); if (n && !App.drugForm.isEdit) try { n.focus(); } catch (e) {} }, 60);
  }
  function collectDrugForm() {
    var f = App.drugForm;
    if (!f) return;
    ['name', 'hosp', 'note'].forEach(function (k) {
      var el = document.getElementById('drug' + k.charAt(0).toUpperCase() + k.slice(1));
      if (el) f[k] = el.value;
    });
  }
  function renderDrugSheet() {
    var f = App.drugForm;
    if (!f) return;
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var hs = drugHosps(st);
    var sheet = document.getElementById('sheet');
    sheet.innerHTML = '' +
      '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner">' +
        '<div class="sheet-head"><h2>' + (f.isEdit ? '✏️ 약 고치기' : '💊 약 추가') + '</h2>' +
          '<button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">약 봉투에 적힌 대로 적어 주세요. 가족 모두 같은 목록을 봐요.</div>' +
        '<label class="field"><span class="lab">약 이름 (필수)</span>' +
          '<input id="drugName" type="text" maxlength="40" autocomplete="off" enterkeyhint="next" placeholder="예: 아모디핀정 5mg" value="' + esc(f.name) + '"></label>' +
        '<div class="field"><span class="lab">약 종류</span><div class="ps-packs">' +
          [['0', '🏥 처방약'], ['1', '🛒 일반약 (약국에서 산 약)']].map(function (o) {
            var on = (o[0] === '1') === !!f.otc;
            return '<button type="button" class="' + (on ? 'on' : '') + '" data-a="drug-otc" data-v="' + o[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + o[1] + '</button>';
          }).join('') + '</div></div>' +
        (f.otc ? '<div class="dg-otc-note">🛒 ' + OTC_NOTE + '. 그래서 여기 적어 두면 진료 때 큰 도움이 돼요.</div>' :
          '<label class="field"><span class="lab">받은 병원 (선택)</span>' +
            '<input id="drugHosp" type="text" maxlength="30" autocomplete="off" enterkeyhint="done" placeholder="예: 서울내과" value="' + esc(f.hosp) + '"></label>' +
          (hs.length ? '<div class="chips">' + hs.map(function (h) {
            return '<button type="button" class="chipbtn' + (f.hosp === h ? ' on' : '') + '" data-a="drug-hosp" data-v="' + esc(h) + '" aria-pressed="' + (f.hosp === h ? 'true' : 'false') + '">' + esc(h) + '</button>';
          }).join('') + '</div>' : '')) +
        '<div class="field"><span class="lab">먹는 때 (여러 개 고를 수 있어요)</span><div class="ps-packs dg-when">' +
          DRUG_WHEN.map(function (w) {
            var on = f.when.indexOf(w[0]) >= 0;
            return '<button type="button" class="' + (on ? 'on' : '') + '" data-a="drug-when" data-v="' + w[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + w[1] + '</button>';
          }).join('') + '</div></div>' +
        '<div class="field"><span class="lab">어떤 약인가요? (선택 — 진료 때 물어볼 질문에 써요)</span><div class="chips">' +
          DRUG_CATS.map(function (c) {
            var on = f.cat === c[0];
            return '<button type="button" class="chipbtn' + (on ? ' on' : '') + '" data-a="drug-cat" data-v="' + c[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + c[1] + '</button>';
          }).join('') + '</div></div>' +
        '<label class="field"><span class="lab">메모 (선택)</span>' +
          '<input id="drugNote" type="text" maxlength="60" autocomplete="off" enterkeyhint="done" placeholder="예: 1알 · 식후 30분" value="' + esc(f.note) + '"></label>' +
        '<button class="btn-primary" data-a="drug-save">저장</button>' +
        (f.isEdit ? '<button class="btn-danger" style="width:100%;margin-top:10px;min-height:52px" data-a="drug-del" data-v="' + esc(f.did) + '">목록에서 빼기</button>' : '') +
        '<div class="footnote">저장하면 다른 가족 폰에 ‘약 목록이 바뀌었어요’로 알려요.</div>' +
      '</div>';
  }
  function saveDrug() {
    collectDrugForm();
    var f = App.drugForm;
    if (!f) return;
    var v = drugClean(f);
    if (f.otc) v.hosp = '';
    if (!v.name) { toast('약 이름을 적어 주세요'); var n = document.getElementById('drugName'); if (n) try { n.focus(); } catch (e) {} return; }
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var prev = null;
    drugsOf(st).forEach(function (x) { if (x.did === f.did) prev = x; });
    if (prev && !drugDiff(prev, Object.assign({ did: prev.did }, v))) { App.drugForm = null; closeSheet(); toast('바뀐 내용이 없어요'); return; }
    Sync.send({ k: 'drug', did: f.did, v: v, by: roleNow(st), dv: myDev() });
    App.drugForm = null;
    closeSheet();
    toast(prev ? '약 목록을 고쳤어요' : '약을 목록에 넣었어요');
  }

  /* 진료용 한 달 요약서 진입 카드 */
  function reportCta(st) {
    var rep = buildReport(st);
    return '<div class="card rep-cta">' +
      '<div class="rc-top"><span class="rc-ico">🏥</span><div class="rc-t">' +
        '<b>병원 진료용 한 달 요약서</b>' +
        '<span>복약 순응도 · 누락 횟수 · 혈압/혈당 · 특이사항을 한 장으로</span>' +
      '</div></div>' +
      '<div class="rc-chips">' +
        /* v6.5 자녀 4-10·T13 요약서 칩에도 기간을 적어 '이번 주 순응도'와 헷갈리지 않게 */
        '<span class="rc-chip">' + (rep.limited ? '최근 30일' : '기록 시작부터') + ' 순응도 <b>' + rep.pct + '%</b></span>' +
        '<span class="rc-chip">도래한 ' + rep.expected + '회 중 ' + rep.done + '회 기록' + (rep.future ? ' · 예정 ' + rep.future + '회 미포함' : '') + '</span>' +
        (rep.bp.n ? '<span class="rc-chip">혈압 ' + rep.bp.avgS + '/' + rep.bp.avgD + '</span>' : '') +
        (rep.glu.n ? '<span class="rc-chip">혈당 ' + rep.glu.avg + '</span>' : '') +
      '</div>' +
      '<button type="button" class="btn-primary" data-a="report-open">🏥 한 달 요약서 만들기</button>' +
      '<div class="btn-row" style="margin-top:8px"><button type="button" class="btn-ghost" data-a="save-report-img">🖼 진료 요약서 이미지 저장</button>' +
      '<button type="button" class="btn-ghost" data-a="save-week-img">🖼 이번 주 요약 이미지</button></div>' +
      '<div class="footnote" style="text-align:left;margin-top:8px">인쇄하거나 PDF로 저장해 진료 때 가져가세요. 텍스트로 복사해 의료진에게 보여 드려도 됩니다.</div>' +
    '</div>';
  }

  /* ---- 기록·통계 탭 ---- */
  function statsTab(st) {
    var html = reportCta(st);
    html += drugCard(st);   /* v6.9 부모님 약 목록 */
    html += weekAdherenceCard(st);
    html += roomStatsCard(st);
    html += vtTrendCard(st);
    html += medMonthCard(st);
    html += pouchHistoryCard(st);
    html += vitalLogCard(st);
    html += dayHistoryCard(st);
    return html;
  }

  /* 사진으로 찾는 약 — 이번 달 · 지난달 복용 횟수 */
  function medMonthCard(st) {
    var html = '<div class="card"><h3>📷 사진으로 찾는 약<span class="side">이번 달 · 지난달</span></h3>';
    if (!st.meds.length) {
      html += '<div class="empty">등록한 약이 없어요. [⚙️ 설정]에서 약 사진을 추가해 주세요.</div>';
      return html + '</div>';
    }
    st.meds.forEach(function (m) {
      var s2 = medStats(st, m.mid);
      html += '<div class="msrow">' +
        '<img class="med-thumb sm" src="' + esc(m.photo) + '" alt="">' +
        '<span class="msname">' + esc(m.label) + medTag(m) + '</span>' +
        '<span class="msnum">이번 달 ' + s2.month + '회<span class="vsub">지난달 ' + s2.prev + '회 · 최근 30일 ' + s2.d30 + '회 · 총 ' + s2.total + '회</span></span>' +
      '</div>';
    });
    html += '<div class="kv"><span class="k">정규 복약</span><span class="v">이번 달 ' + slotMonthCount(st) + '회</span></div>';
    return html + '</div>';
  }

  /* v3.6 지난 약봉투 이력 — 처방이 바뀐 기록 */
  function pouchHistoryCard(st) {
    var tr = pouchTrack(st);
    var list = (st.pouchLog || []).slice().sort(function (a, b) { return (b.at || 0) - (a.at || 0); }).slice(0, 8);
    if (!tr.cfg.on && !list.length) return '';
    var html = '<div class="card"><h3>📦 약봉투 이력<span class="side">' + (list.length ? list.length + '개' : '새 약봉투') + '</span></h3>';
    if (tr.cfg.on) {
      html += '<div class="pl-cur"><span class="pl-k">지금 약봉투</span>' +
        '<span class="pl-v">' + (tr.empty ? '모두 드셨어요' : padTo(tr.next, tr.cfg.total) + ' / ' + tr.cfg.total + ' · ' + tr.done + '포 완료') + '</span>' +
        (tr.cfg.memo ? '<span class="pl-m">' + esc(tr.cfg.memo) + '</span>' : '') + '</div>';
    }
    if (!list.length) {
      html += '<div class="empty">처방이 바뀌면 [🆕 처방 변경 · 새 약봉투]로 넘어가고, 지난 약봉투가 여기에 남습니다.</div>';
    } else {
      list.forEach(function (e) {
        var period = (e.from && e.to) ? fmtShort(e.from) + '~' + fmtShort(e.to) : fmtShort(dayKey(kd(e.at || Date.now())));
        html += '<div class="pl-row"><div class="pl-h"><b>' + period + '</b><span>' + e.total + '포 중 ' + (e.done || 0) + '포' + (e.empty ? ' · 다 드심' : '') + '</span></div>' +
          (e.memo ? '<div class="pl-m">' + esc(e.memo) + '</div>' : '') + '</div>';
      });
    }
    return html + '</div>';
  }

  function vitalLogCard(st) {
    var v = Object.assign({}, DEFAULT_CONFIG.vitals, st.cfg.vitals || {});
    var list = vitalsSorted(st);
    if (!v.on && !list.length) return '';
    var html = '<div class="card"><h3>🩺 혈압·혈당 기록<span class="side">' + list.length + '건</span></h3>';
    if (!list.length) html += '<div class="empty">아직 기록이 없어요. [오늘 체크]에서 혈압·혈당을 따로 적어 보세요.</div>';
    else {
      html += '<div class="vitals-tip">기록을 <b>꾹 누르거나 연필(✏️) 버튼</b>을 누르면 고치거나 지울 수 있어요.</div>';
      html += vitalList(st);
    }
    if (v.on && list.length > 8) html += '<div class="footnote" style="text-align:left">최근 8건만 보입니다.</div>';
    return html + '</div>';
  }

  /* 날짜별 기록 내역 — 최근 14일 */
  function dayHistoryCard(st) {
    var map = {};
    st.events.forEach(function (o) {
      if (!o.date) return;
      (map[o.date] = map[o.date] || []).push(o);
    });
    var keys = Object.keys(map).sort().reverse().slice(0, 14);
    var html = '<div class="card"><h3>🗓 날짜별 기록<span class="side">최근 ' + keys.length + '일</span></h3>';
    if (!keys.length) return html + '<div class="empty">아직 기록이 없어요.</div></div>';
    var doseStartK = firstDoseDay(st);   /* v6.5 자녀 1-12·T60 복약을 시작하기 전 날은 '0/4' 대신 */
    keys.forEach(function (k) {
      var day = st.days[k] || emptyDay();
      var slots = activeSlots(st.cfg, k);
      var doneN = slots.filter(function (s) { return day.slots[s.id] && !day.slots[s.id].skip; }).length;   /* v6.2 '못 먹음'은 먹은 수에서 뺌 */
      var evs = map[k].slice().sort(function (a, b) { return (b.t || 0) - (a.t || 0); }).slice(0, 8);
      html += '<div class="daygrp"><div class="dg-h"><b>' + fmtShort(k) + ' (' + DOW[parseDay(k).getDay()] + ')</b>' +
        '<span>' + (k < doseStartK && !doneN ? '복약 기록 전' : '복약 ' + doneN + '/' + slots.length) + ' · 기록 ' + map[k].length + '건</span></div>';
      var phIds = Object.keys(day.photos || {}).filter(function (sid) { return day.photos[sid]; });
      if (phIds.length) {
        html += '<div class="dg-ph">' + phIds.map(function (sid) {
          return '<span class="dg-ph-i">' + phThumbBtn(k, sid, day.photos[sid], 'dg-ph-th') +
            '<small>' + esc(slotLabel(sid)) + '</small></span>';
        }).join('') + '</div>';
      }
      html += '<ul class="timeline">';
      evs.forEach(function (o) {
        html += '<li><span class="tt">' + fmtHM(o.t) + '</span><span class="tx">' + esc(eventLabel(o, st)) + '</span>' +
          (o.k === 'slotphoto' && o.ph ? '<img class="tl-ph" src="' + esc(o.ph) + '" alt="' + esc(slotLabel(o.slot)) + ' 약 사진" data-a="photo-view" data-day="' + esc(o.date) + '" data-slot="' + esc(o.slot) + '" role="button" tabindex="0">' : '') +
          '</li>';
      });
      html += '</ul></div>';
    });
    return html + '</div>';
  }

  /* ---- v4.2 일정 탭: 카드를 꾹 누르거나 연필(✏️) 버튼 → 수정·삭제 시트 ---- */
  function schedTab(st) {
    var today = dayKey();
    var html = medAlarmCard(st);
    /* v5.5 다가올 일정을 위로(가까운 순), 지난 일정은 아래로(최근 순) — 지난 일정이 생겨 새 일정이 밀려 내려가던 문제
       v5.9 반복 일정은 '다음에 오는 날'을 기준으로 정렬합니다 */
    var effOf = function (s) {
      if (schedRepOf(s) === 'none') return s.date;
      if (s.date >= today) return s.date;
      var base = parseDay(s.date).getTime();
      for (var i = 0; i < 400; i++) {
        var k = dayKey(kd(base + i * 864e5));
        if (k >= today && schedOccursOn(s, k)) return k;
      }
      return s.date;
    };
    var keyOf = function (s) { return effOf(s) + ' ' + (s.time || '99:99'); };
    var nowKey = today + ' ' + nowHM();
    var upcoming = st.sched.filter(function (s) { return keyOf(s) >= nowKey || (effOf(s) === today && !s.time); })
      .sort(function (a, b) { return keyOf(a).localeCompare(keyOf(b)); });
    var gone = st.sched.filter(function (s) { return upcoming.indexOf(s) < 0; })
      .sort(function (a, b) { return keyOf(b).localeCompare(keyOf(a)); });
    var list = upcoming.concat(gone);
    var dLabel = function (s) {
      var n = Math.round((parseDay(s.date).getTime() - parseDay(today).getTime()) / 864e5);
      return n === 0 ? '오늘' : n === 1 ? '내일' : n === 2 ? '모레' : n > 0 ? 'D-' + n : '';
    };
    html += '<div class="card"><h3>📅 일정<span class="side">' + list.length + '개</span></h3>' +
      '<div class="sched-tip"><span class="st-ico">💡</span>' +
        '<span>일정을 <b>꾹 누르거나 연필(✏️) 버튼</b>을 누르면 바로 고치거나 지울 수 있어요.</span></div>' +
      '<button type="button" class="sched-add" data-a="sched-new">➕ 일정 추가</button>';
    if (!list.length) html += '<div class="empty">등록된 일정이 없어요.<br>위의 [➕ 일정 추가]로 첫 일정을 넣어 주세요.</div>';
    list.forEach(function (s, ix) {
      var past = gone.indexOf(s) >= 0;
      var dl = past ? '' : dLabel(s);
      if (ix === upcoming.length && gone.length && upcoming.length) html += '<div class="sched-sep">지난 일정</div>';
      var al = schedAlarmOn(s);
      var at = schedAlarmAt(s);
      var d = parseDay(s.date);
      html += '<div class="sched-item' + (past ? ' past' : '') + '" data-sched="' + esc(s.id) + '">' +
        '<div class="si-top">' +
          '<span class="si-ico">' + schedIco(s.type) + '</span>' +
          '<span class="si-name">' + esc(s.title) + '</span>' +
          '<button type="button" class="si-edit" data-a="sched-edit" data-v="' + esc(s.id) + '" aria-label="' + esc(s.title) + ' 일정 수정·삭제">✏️</button>' +
        '</div>' +
        '<div class="si-when">' + (past ? '<span class="si-past">지난 일정</span>' : '') +
          (dl ? '<span class="si-dday' + (dl === '오늘' ? ' today' : '') + '">' + dl + '</span>' : '') +
          (schedRepOf(s) !== 'none' ? '<span class="si-rep">↻ ' + schedRepLabel(s) + (s.repEnd ? ' ~' + fmtShort(s.repEnd) : '') + '</span> ' : '') +
          esc(fmtShort(effOf(s) === s.date ? s.date : effOf(s))) + ' (' + DOW[parseDay(effOf(s)).getDay()] + ')' + (s.time ? ' ' + esc(s.time) : '') + '</div>' +
        '<button type="button" class="alarm-line' + (al ? ' on' : '') + '" data-a="sched-alarm" data-v="' + esc(s.id) + '">' +
          '<span class="al-ico">🔔</span>' +
          '<span class="al-tx">' + (al ? alarmWhen(s.alarm.when).label + ' 알림' : '알람 없음') + '</span>' +
          (at ? '<span class="al-at">' + esc(fmtShort(dayKey(at))) + ' ' + esc(fmtHM(at.getTime())) + '</span>' : '') +
          '<span class="al-go">' + (al ? '바꾸기' : '켜기') + '</span>' +
        '</button>' +
        (s.memo ? '<div class="si-memo">📝 ' + esc(s.memo) + '</div>' : '') +
      '</div>';
    });
    return html + '</div>';
  }

  /* ---- v4.2 일정 수정·삭제 시트 ---- */
  function openSchedSheet(sid) {
    /* v4.5: 어르신 화면에서는 📅 일정·병원 예약을 켰을 때만 열립니다 (기본은 그대로 막혀 있음) */
    var stS = App.st || derive(Array.from(Sync.ops.values()));
    if (App.mode === 'senior' && !selfcareCfg(stS.cfg).schedule) return;
    var st = stS;
    if (sid) {
      var s = st.sched.filter(function (x) { return x.id === sid; })[0];
      if (!s) return;
      App.schedForm = {
        id: s.id, isNew: false, type: s.type || 'etc', title: s.title || '',
        date: s.date || dayKey(), time: s.time || '', memo: s.memo || '',
        rep: schedRepOf(s), repEnd: s.repEnd || '',
        alarmOn: schedAlarmOn(s), alarmWhen: (s.alarm && s.alarm.when) || '1h'
      };
    } else {
      App.schedForm = {
        id: 's_' + uid(), isNew: true, type: 'etc', title: '',
        date: dayKey(), time: '', memo: '', rep: 'none', repEnd: '', alarmOn: false, alarmWhen: '1h'
      };
    }
    App.schedDelConfirm = false;
    renderSchedSheet();
    document.getElementById('sheet').hidden = false;
  }

  /* 시트를 다시 그리기 전에 입력 중인 값을 폼에 담아 둡니다 */
  function collectSchedForm() {
    var f = App.schedForm;
    if (!f) return;
    var t = document.getElementById('seTitle');
    var d = document.getElementById('seDate');
    var tm = document.getElementById('seTime');
    var m = document.getElementById('seMemo');
    if (t) f.title = t.value;
    if (d) f.date = d.value;
    if (tm) f.time = tm.value;
    if (m) f.memo = m.value;
    var re = document.getElementById('seRepEnd');
    if (re) f.repEnd = re.value;
  }

  function renderSchedSheet() {
    var f = App.schedForm;
    if (!f) return;
    var prev = f.alarmOn && f.date
      ? schedAlarmAt({ date: f.date, time: f.time || '', alarm: { on: true, when: f.alarmWhen } })
      : null;
    var sheet = document.getElementById('sheet');
    sheet.innerHTML = '' +
      '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner sched-sheet">' +
        '<div class="sheet-head"><h2>' + (f.isNew ? '➕ 일정 추가' : '✏️ 일정 수정') + '</h2>' +
          '<button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">' + (f.isNew ? '적은 뒤 [일정 추가]를 누르면 바로 반영돼요.' : '고친 뒤 [수정 저장]을 누르면 바로 반영돼요.') + '</div>' +   /* v6.5.3 작심 실사용 7 버튼 이름과 맞춤 */
        '<div class="field"><span class="lab">종류</span>' +
          '<div class="chips sched-types">' +
            SCHED_TYPES.map(function (t) {
              return '<button type="button" class="chipbtn' + (f.type === t.v ? ' on' : '') + '" data-a="sched-type" data-v="' + t.v + '" aria-pressed="' + (f.type === t.v ? 'true' : 'false') + '">' + t.label + '</button>';
            }).join('') +
          '</div></div>' +
        '<label class="field"><span class="lab">일정 이름</span>' +
          '<input id="seTitle" type="text" maxlength="24" placeholder="예: 내과 방문" value="' + esc(f.title) + '"></label>' +
        '<div class="sched-2col">' +
          '<label class="field"><span class="lab">날짜</span><input id="seDate" type="date" value="' + esc(f.date) + '"></label>' +
          '<label class="field"><span class="lab">시간</span><input id="seTime" type="time" value="' + esc(f.time) + '"></label>' +
        '</div>' +
        /* v5.9 일정 반복 — 매주·매월 (병원 정기검진·방문목욕 등) */
        '<div class="field"><span class="lab">반복</span><div class="chips sched-reps">' +
          SCHED_REPS.map(function (o) {
            return '<button type="button" class="chipbtn' + ((f.rep || 'none') === o.v ? ' on' : '') + '" data-a="sched-rep" data-v="' + o.v + '" aria-pressed="' + ((f.rep || 'none') === o.v ? 'true' : 'false') + '">' + o.label + '</button>';
          }).join('') +
        '</div></div>' +
        ((f.rep || 'none') !== 'none'
          ? '<label class="field"><span class="lab">반복 종료일 (선택 — 비우면 계속)</span><input id="seRepEnd" type="date" min="' + esc(f.date) + '" value="' + esc(f.repEnd || '') + '"></label>'
          : '') +
        /* v4.9 어르신 화면에서는 기술적인 알람 설정을 감춥니다 — 일정만 넣고 빼면 됩니다 */
        (App.mode === 'senior' ? '' :
          '<div class="row-line"><span class="r-lab">🔔 알람</span>' +
          '<button type="button" class="switch' + (f.alarmOn ? ' on' : '') + '" data-a="sched-alarm-toggle" aria-pressed="' + (f.alarmOn ? 'true' : 'false') + '" aria-label="알람 ' + (f.alarmOn ? '끄기' : '켜기') + '"></button></div>' +
        '<div class="al-pick' + (f.alarmOn ? '' : ' off') + '">' +
          ALARM_WHEN.map(function (o) {
            return '<button type="button" data-a="sched-alarm-when" data-v="' + o.v + '" class="' + (f.alarmWhen === o.v ? 'on' : '') + '" aria-pressed="' + (f.alarmWhen === o.v ? 'true' : 'false') + '">' + o.label + '</button>';
          }).join('') +
        '</div>' +
        '<div class="al-preview"' + (f.alarmOn ? '' : ' hidden') + '>' + (prev
          ? '🔔 ' + esc(fmtShort(dayKey(prev))) + ' ' + esc(fmtHM(prev.getTime())) + '에 알려 드려요'
          : '날짜·시간을 고르면 알림 시각을 알려 드려요') + '</div>') +
        '<label class="field" style="margin-top:10px"><span class="lab">메모 (선택)</span>' +
          '<input id="seMemo" type="text" maxlength="80" placeholder="예: 방문 후 처방 변경" value="' + esc(f.memo) + '"></label>' +
        '<div class="cnt" id="seMemoCnt">' + String(f.memo || '').length + '/80</div>' +
        '<button class="btn-primary" data-a="sched-save">' + (f.isNew ? '일정 추가' : '수정 저장') + '</button>' +
        (f.isNew ? '' :
          '<button type="button" class="btn-danger sched-del-btn' + (App.schedDelConfirm ? ' confirm' : '') + '" data-a="sched-del" data-v="' + esc(f.id) + '">' +
            (App.schedDelConfirm ? '🗑 정말 삭제할까요? 한 번 더 눌러 주세요' : '🗑 이 일정 삭제') + '</button>' +
          '<div class="footnote"' + (App.schedDelConfirm ? '' : ' hidden') + '>삭제하면 가족·요양보호사 화면에서도 함께 사라져요.</div>') +
      '</div>';
  }

  function saveSchedSheet() {
    collectSchedForm();
    var f = App.schedForm;
    if (!f) return;
    var type = f.type || 'etc';
    var title = String(f.title || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    var date = String(f.date || '');
    var time = String(f.time || '');
    var memo = String(f.memo || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!date) { toast('날짜를 골라 주세요'); return; }
    /* v6.5.3 트래블콘솔 7 — 종류도 이름도 없으면 '📌 일정'만 남아 무엇인지 알 수 없어 이름을 받습니다 */
    if (!title && type === 'etc') {
      toast('일정 이름을 적어 주세요 (예: 내과 방문)');
      try { var seT = document.getElementById('seTitle'); if (seT) seT.focus(); } catch (eF) {}
      return;
    }
    /* 종류를 직접 고르지 않은(기타) 경우에만 이름으로 종류를 맞춥니다 */
    if (type === 'etc' && title) {
      if (/병원|의원|치과|내과|외과|한의원|검진|진료|재입원/.test(title)) type = 'hospital';
      else if (/목욕|이·미용|미용|간호|재활|운동|산책/.test(title)) type = 'bath';
      else if (/생일|생신|돌잔치|환갑|회갑|칠순|팔순|구순|기념일|행사/.test(title)) type = 'birthday';
      else if (/가족|모임|외식|식사|점심|저녁|명절|집들이/.test(title)) type = 'family';
    }
    if (!title) title = schedTypeInfo(type).title;
    var rec = {
      id: f.id, type: type, title: title, date: date, time: time, memo: memo,
      rep: /^(weekly|monthly)$/.test(String(f.rep || '')) ? String(f.rep) : '',
      repEnd: /^\d{4}-\d{2}-\d{2}$/.test(String(f.repEnd || '')) && String(f.repEnd) >= date ? String(f.repEnd) : '',
      alarm: { on: !!f.alarmOn, when: f.alarmWhen || '1h' }
    };
    var st0 = derive(Array.from(Sync.ops.values()));
    var list = st0.sched.slice();
    if (f.isNew) list.push(rec);
    else list = list.map(function (s) { return s.id === f.id ? Object.assign({}, s, rec) : s; });
    Sync.send({ k: 'sched', v: list });
    App.schedForm = null;
    App.schedDelConfirm = false;
    closeSheet();
    toast(f.isNew ? '일정을 추가했어요' : '일정을 수정했어요');
  }

  /* 복약 알람 요약 (일정 탭 상단) */
  function medAlarmCard(st) {
    var ac = alarmCfg(st);
    var onList = SLOT_DEF.filter(function (s) { return ac[s.id].on; });
    var html = '<div class="card"><h3>💊 복약 알람<span class="side">' + (onList.length ? onList.length + '개 켜짐' : '모두 꺼짐') + '</span></h3>';
    if (!onList.length) {
      html += '<div class="empty">[⚙️ 설정]에서 약 먹는 알람 시각을 켜 주세요.</div>';
    } else {
      SLOT_DEF.forEach(function (s) {
        var c = ac[s.id];
        html += '<div class="kv"><span class="k">' + s.ico + ' ' + s.label + '</span><span class="v">' +
          (c.on ? c.time : '<span class="v-off">꺼짐</span>') + '</span></div>';
      });
    }
    html += '<div class="btn-row">' +
      '<button type="button" class="btn-ghost" data-a="tab" data-v="settings">⏰ 시각 바꾸기</button>' +
      '<button type="button" class="btn-ghost" data-a="ics-meds">📅 캘린더 저장</button>' +
    '</div>';
    html += '<div class="footnote" style="text-align:left">브라우저 알림 ' + Alarm.permText() + ' · 앱을 열어 둘 때 시각에 알려 드려요.</div>';
    return html + '</div>';
  }

  /* ---------------- 공유 시트 ---------------- */
  function openSheet() {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    /* v3.6 링크를 보내는 순간, 아직 토큰이 없는 방이면 역할별 전용 토큰을 발급합니다 */
    if (Sync.room !== DEMO_ROOM && !hasTokens(st)) ensureTokens(st);
    if (!App.shareTab) App.shareTab = 'caregiver';
    App.sheetOpener = document.activeElement;   /* v6.2 닫으면 연 버튼으로 포커스를 돌려줌 */
    renderShareSheet();
    document.getElementById('sheet').hidden = false;
  }

  function shareRole(v) {
    return v === 'senior' ? { ico: '👴', name: '어르신 폰', sub: '큰 글씨 · 버튼 1개' }
      : v === 'family' ? { ico: '👨‍👩‍👧', name: '자녀', sub: '확인 · 설정' }
      : { ico: '👩‍⚕️', name: '요양보호사', sub: '약 체크' };
  }

  function renderShareSheet() {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    /* v4.0 역할별 링크 노출 제한 — 자녀(방 주인)만 세 링크를 모두 보고,
       요양보호사는 자기·어르신 링크만 봅니다(방 주인 링크로 권한이 올라가는 것을 막음) */
    var rn = roleNow(st);
    var tabs = rn === 'family' ? ['senior', 'caregiver', 'family']
      : rn === 'senior' ? ['senior']
      : ['senior', 'caregiver'];
    /* v6.6 요양보호사 없이 쓰는 방은 요양보호사 링크 칸을 숨김 */
    if (soloOn(st.cfg) && rn === 'family') tabs = ['senior', 'family'];
    var tab = App.shareTab || (soloOn(st.cfg) ? 'senior' : 'caregiver');
    if (tabs.indexOf(tab) < 0) tab = tabs.indexOf('caregiver') >= 0 ? 'caregiver' : tabs[0];
    var info = shareRole(tab);
    var link = linkFor(tab, st);
    var tk = tokensOf(st);
    var has = !!(tk.s || tk.c || tk.f);
    var isDemo = Sync.room === DEMO_ROOM;
    var sheet = document.getElementById('sheet');
    var html = '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner" role="dialog" aria-modal="true" aria-label="초대 링크 공유">' +   /* v6.2 공유 시트를 대화 상자로 알림 */
        '<div class="sheet-head"><h2>🔗 초대 링크</h2><button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">링크나 QR 하나면 설치 없이 바로 열립니다.</div>' +
        shareFactsHtml() +   /* v7.0.5 알림 조건·링크 보안을 탭·복사보다 먼저 */
        (roomRegistering() ? '<div class="sh-reg" role="status">⏳ 방을 서버에 등록하는 중이에요 — 끝나면 보내 주세요</div>' : '') +
        '<div class="sh-tabs" role="tablist">' +
          tabs.map(function (v) {
            var r = shareRole(v);
            return '<button type="button" role="tab" aria-selected="' + (tab === v ? 'true' : 'false') + '" class="' + (tab === v ? 'on' : '') + '" data-a="sh-tab" data-v="' + v + '">' +
              r.ico + ' ' + r.name + '</button>';
          }).join('') +
        '</div>' +
        '<div class="sh-card">' +
          '<div class="sh-role">' + info.ico + ' ' + info.name + '<span>' + info.sub + '</span></div>' +
          '<div class="sh-qr">' + qrSvg(link, 188) + '</div>' +
          '<div class="sh-qr-cap">휴대폰 카메라로 QR을 찍으면 바로 열려요</div>' +
          '<div class="link-row"><input id="shLink" readonly value="' + esc(link) + '"><button data-a="copy" data-v="' + tab + '">복사</button></div>' +
          '<button type="button" class="btn-primary sh-share" data-a="share-link" data-v="' + tab + '">💬 카톡·문자로 보내기</button>' +
          (tab === 'family' && !isDemo
            ? '<div class="rc-box"><div class="rc-lab">종이에 적어 둘 복구 코드</div><div class="rc-code">' + rcCodeHtml(recoveryCode(st)) + '</div>' +
              '<div class="rc-sub">링크를 잃어도 이 코드면 다시 열 수 있어요. 가족만 보관하세요.</div></div>' : '') +
          /* v6.5 자녀 4-5 가족 폰에서 다른 역할 화면 열기는 경고 + 두 번 눌러 확인(미리 보기) */
          (rn === 'family' && tab !== 'family' && !isDemo && !viewOnly(st)
            ? (App.modeArm && App.modeArm.v === tab && Date.now() - App.modeArm.t < 8000
              ? '<button type="button" class="btn-ghost sh-open sh-open-warn" data-a="mode" data-v="' + tab + '">⚠️ 한 번 더 누르면 이 폰에서 미리 봐요</button>'
              : '<button type="button" class="btn-ghost sh-open" data-a="mode" data-v="' + tab + '">이 폰에서 미리 보기</button>') +
              '<div class="sh-qr-cap" style="margin-top:6px">이 폰의 가족 링크는 바뀌지 않아요. 맨 위 [가족 화면으로 돌아가기]로 돌아와요.</div>'
            : (tab === 'family' && rn === 'family' ? '' : '<button type="button" class="btn-ghost sh-open" data-a="mode" data-v="' + tab + '">이 기기에서 이 화면 열기</button>')) +
          (tab === 'caregiver' && !isDemo && rn === 'family'
            ? '<button type="button" class="sh-reissue" data-a="token-reissue-c">' + (App.cReissueArm && Date.now() - App.cReissueArm < 6000 ? '⚠️ 한 번 더 누르면 지금 링크가 끊겨요' : '🔄 요양보호사 링크 재발급 (기존 링크 끊기)') + '</button>'
            : '') +
          /* v6.5 자녀 4-14 어르신 링크 재발급 (어르신 폰 분실) */
          (tab === 'senior' && !isDemo && rn === 'family' && !viewOnly(st)
            ? '<button type="button" class="sh-reissue" data-a="token-reissue-s">' + (App.sReissueArm && Date.now() - App.sReissueArm < 6000 ? '⚠️ 한 번 더 누르면 지금 어르신 링크가 끊겨요' : '🔄 어르신 링크 재발급 (폰을 잃어버렸을 때)') + '</button>'
            : '') +
          /* v4.6 가족(방 주인) 링크도 새로 — 단톡방 등에 잘못 보냈을 때 */
          (tab === 'family' && !isDemo && rn === 'family'
            ? '<button type="button" class="sh-reissue" data-a="token-reissue-f">' +
                (App.fReissueArm && Date.now() - App.fReissueArm < 6000
                  ? '⚠️ 한 번 더 누르면 가족 링크가 바뀌어요'
                  : '🔄 가족 링크 재발급 (잘못 보냈을 때)') + '</button>' +
              '<div class="sh-qr-cap" style="margin-top:6px">바꾸면 예전 가족 링크로 연 다른 폰은 모두 끊겨요. 이 폰은 새 링크로 자동으로 바뀝니다.</div>'
            : '') +
        '</div>' +
        '<div class="sh-guide">' +
              '<div class="sh-g-h">' + (tab === 'senior' ? '📲 어르신 폰에 앱 아이콘으로 넣기 (10초)' : tab === 'caregiver' ? '📲 요양보호사 폰에 앱 아이콘으로 넣기 (10초)' : '📲 내 폰 홈 화면에 앱 아이콘 넣기 (10초)') + '</div>' +   /* v6.5 자녀 9-18 */
          '<div class="sh-g-row"><b>아이폰 · 사파리</b><span>아래 공유 버튼 → <b>홈 화면에 추가</b> → 추가</span></div>' +
          '<div class="sh-g-row"><b>안드로이드 · 크롬</b><span>오른쪽 위 <b>⋮</b> → <b>홈 화면에 추가</b> → 추가</span></div>' +
          '<div class="sh-g-row"><b>삼성 인터넷</b><span>주소창 오른쪽 <b>설치 아이콘(⬇)</b> → 설치</span></div>' +
          '<div class="sh-g-tip">홈 화면 아이콘을 누르면 주소창 없이 열리고, <b>마지막으로 열었던 방</b>이 그대로 뜹니다. (방을 바꿨다면 그 방을 한 번 열어 두세요)</div>' +
        '</div>' +
        (tab === 'family' && !isDemo
          ? '<div class="sh-sib"><b>👨‍👩‍👧 형제·자매가 여러 명일 때</b><span>같은 <b>가족 링크</b>를 각자 폰에서 한 번 열면 됩니다. 인원 제한은 없고, 누가 체크했는지 함께 보여요.</span>' +
            (inviteExpOf(st) ? '<span class="sh-exp">초대 링크 유효기간 ' + fmtShort(inviteExpOf(st)) + '까지</span>' : '') + '</div>' : '') +
        '<div class="footnote" style="text-align:left">' +
          (has
            ? (rn === 'family'
              ? '역할마다 전용 열쇠가 붙은 링크입니다. 요양보호사가 바뀌면 [링크 재발급]만 누르면 예전 링크는 바로 열리지 않아요.'
              : '역할마다 전용 열쇠가 붙은 링크입니다. 링크 재발급은 방 주인(자녀)만 할 수 있어요.')
            : '방 번호 ' + esc(Sync.room) + ' · 이 방을 아는 사람만 볼 수 있습니다') +
        '</div>' +
      '</div>';
    sheet.innerHTML = html;
  }
  function closeSheet() {
    var sheet = document.getElementById('sheet');
    /* v7.0.5 마법사를 배경·Esc 로 닫아도 고른 것이 사라지지 않게 — '나중에 하기'로 남깁니다 */
    if (App.wiz) { if (wizFlag() === '1') wizSet('later'); App.wiz = null; }
    App.pushSheet = false;
    sheet.hidden = true;
    sheet.innerHTML = '';
    /* v6.2 연 버튼이 화면에 남아 있으면 그쪽으로 포커스 복귀 */
    var op = App.sheetOpener; App.sheetOpener = null;
    if (op && op.focus && document.contains(op)) { try { op.focus({ preventScroll: true }); } catch (eF) {} }
  }
  /* ---------------- v7.0.5 간편 설정 마법사 (새 방 1회) --------------
     방을 만들면 기본 4회(아침·점심·저녁·취침전)가 그대로 남아 실제로 드시는 횟수와 달랐습니다.
     방을 만든 이 폰에서 한 번만 [복약 횟수·시간 → 주 체크 담당 → 공유]를 30초에 정합니다.
     - 표시는 만든 기기에만 (ansim:wiz:<방>) — 기존 방·데모 방·약국 발급 방에는 뜨지 않습니다
     - [건너뛰기]는 다시 묻지 않고, [나중에 하기]·✕·배경·Esc 는 첫 화면에 [이어서] 한 줄을 남깁니다
     - 서버 스키마·새 SQL 없음: 정한 값은 기존 config op(slots·alarm)로 저장합니다 */
  var WIZ_KEY = 'ansim:wiz:';
  var WIZ_SLOTS = [['am', '🌅', '아침', '08:00'], ['lunch', '☀️', '점심', '12:30'],
                   ['dinner', '🌙', '저녁', '19:00'], ['bed', '🛏️', '취침전', '21:00']];
  var WIZ_PRESETS = [
    { n: '1', label: '1회', sub: '아침만' },
    { n: '2', label: '2회', sub: '아침·저녁' },
    { n: '3', label: '3회', sub: '아침·점심·저녁' },
    { n: '4', label: '4회', sub: '아침·점심·저녁·취침전' }
  ];
  var WIZ_WHO = [
    { v: 'caregiver', ico: '👩‍⚕️', name: '요양보호사', sub: '방문할 때 버튼 한 번' },
    { v: 'senior', ico: '👴', name: '어르신이 직접', sub: '큰 글씨 화면에서 직접' },
    { v: 'family', ico: '👨‍👩‍👧', name: '가족이 함께', sub: '형제·자매가 각자 폰에서' }
  ];
  function wizFlag() { return Sync.room ? (lsGet(WIZ_KEY + Sync.room) || '') : ''; }
  function wizSet(v) { if (!Sync.room) return; if (v === 'done') lsDel(WIZ_KEY + Sync.room); else lsSet(WIZ_KEY + Sync.room, v); }
  function wizSlotOn(count, sid) {
    if (count === '1') return sid === 'am';
    if (count === '2') return sid === 'am' || sid === 'dinner';
    if (count === '3') return sid !== 'bed';
    return true;
  }
  /* 지금 설정이 어느 횟수와 같은지 — [나중에 하기]로 다시 열었을 때 고른 값이 그대로 보이게 */
  function wizCountOf(cfg) {
    var on = function (sid) { return !!(cfg && cfg.slots && cfg.slots[sid] && cfg.slots[sid].on); };
    if (on('lunch') && on('bed')) return '4';
    if (on('lunch')) return '3';
    if (on('dinner') && !on('bed')) return '2';
    return '1';
  }
  function wizTimesOf(cfg) {
    var ac = alarmCfg({ cfg: cfg });
    var t = {};
    WIZ_SLOTS.forEach(function (s) { t[s[0]] = (ac[s[0]] && ac[s[0]].time) || s[3]; });
    return t;
  }
  function wizSummary(w) {
    return WIZ_SLOTS.filter(function (s) { return wizSlotOn(w.count, s[0]); })
      .map(function (s) { return s[1] + ' ' + s[2] + ' ' + w.times[s[0]]; }).join(' · ');
  }
  /* 공유 창·마법사가 같이 쓰는 두 줄 — 알림 조건과 링크 보안을 전환·복사 전에 보여 줍니다 */
  function shareFactsHtml() {
    return '<div class="sh-facts" role="note">' +
      '<div class="shf"><b>🔔 알림 조건</b><span>알림을 받으려면 <b>각 기기에서 권한을 켜 주세요</b>. iPhone은 홈 화면에 추가해야 할 수 있어요. 기기·통신 상태에 따라 알림이 늦거나 오지 않을 수 있습니다.</span></div>' +
      '<div class="shf"><b>🔒 링크 보안</b><span>이 링크 안의 <b>비밀 열쇠</b>로만 열려요. 주소를 추측해도 열 수 없어요.</span></div>' +
    '</div>';
  }
  function openWizard() {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    App.sheetOpener = document.activeElement;
    App.wiz = { step: 1, count: wizCountOf(st.cfg), times: wizTimesOf(st.cfg), who: 'caregiver' };
    renderWizard();
  }
  function wizDots(step) {
    return '<div class="wiz-dots" aria-hidden="true">' + [1, 2, 3].map(function (i) {
      return '<i class="' + (i <= step ? 'on' : '') + ' ' + (i === step ? 'cur' : '') + '"></i>';
    }).join('') + '</div>';
  }
  function renderWizard() {
    var w = App.wiz;
    var sheet = document.getElementById('sheet');
    if (!w || !sheet) return;
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var head = '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner wiz-sheet" role="dialog" aria-modal="true" aria-label="간편 설정 ' + w.step + '단계">' +
        '<div class="sheet-head"><h2>🧭 간편 설정 <span class="wiz-pg">' + w.step + '/3</span></h2>' +
        '<button type="button" class="icon-btn" data-a="wiz-later" aria-label="나중에 하기">✕</button></div>' +
        wizDots(w.step);
    var html = '';
    if (w.step === 1) {
      html += '<div class="sheet-sub">새 방이에요. <b>세 가지만</b> 정하면 바로 쓸 수 있어요.</div>' +
        '<div class="wiz-q">💊 하루에 약을 몇 번 드세요?</div>' +
        '<div class="wiz-opts" role="group" aria-label="하루 복약 횟수">' +
          WIZ_PRESETS.map(function (p) {
            var on = w.count === p.n;
            return '<button type="button" class="wiz-opt' + (on ? ' on' : '') + '" data-a="wiz-count" data-v="' + p.n + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
              '<b>' + p.label + '</b><span>' + p.sub + '</span></button>';
          }).join('') + '</div>' +
        '<div class="wiz-times">' +
          WIZ_SLOTS.filter(function (s) { return wizSlotOn(w.count, s[0]); }).map(function (s) {
            return '<div class="row-line wiz-time"><span class="r-lab">' + s[1] + ' ' + s[2] + '약</span>' +
              '<input class="timeinp" id="wizT_' + s[0] + '" type="time" value="' + esc(w.times[s[0]]) + '" aria-label="' + s[2] + ' 약 시각"></div>';
          }).join('') + '</div>' +
        '<div class="wiz-note">🌅 <b>공복 약</b>(갑상선약 등)이나 하루 5번 이상이면 [⚙️ 설정]에서 따로 켤 수 있어요.</div>' +
        '<div class="wiz-foot"><button type="button" class="btn-ghost" data-a="wiz-skip">건너뛰기</button>' +
          '<button type="button" class="btn-primary" data-a="wiz-next">다음</button></div>';
    } else if (w.step === 2) {
      html += '<div class="sheet-sub">고른 분에게 <b>먼저 링크</b>를 보내 드려요. 다른 화면 링크는 [🔗 공유]에서 언제든 보낼 수 있어요.</div>' +
        '<div class="wiz-q">👀 누가 주로 약을 체크하나요?</div>' +
        '<div class="wiz-opts one" role="group" aria-label="주 체크 담당">' +
          WIZ_WHO.map(function (o) {
            var on = w.who === o.v;
            return '<button type="button" class="wiz-who' + (on ? ' on' : '') + '" data-a="wiz-who" data-v="' + o.v + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
              '<span class="ww-ico" aria-hidden="true">' + o.ico + '</span>' +
              '<span class="ww-t"><b>' + o.name + '</b><small>' + o.sub + '</small></span>' +
              '<span class="ww-ck" aria-hidden="true">' + (on ? '✓' : '') + '</span></button>';
          }).join('') + '</div>' +
        '<div class="wiz-foot"><button type="button" class="btn-ghost" data-a="wiz-prev">이전</button>' +
          '<button type="button" class="btn-primary" data-a="wiz-next">다음</button></div>';
    } else {
      var info = shareRole(w.who);
      var link = linkFor(w.who, st);
      html += '<div class="sheet-sub">' + wizSummary(w) + ' <b>' + w.count + '회</b>로 저장했어요.</div>' +
        '<div class="wiz-q">' + info.ico + ' ' + info.name + '에게 링크 보내기</div>' +
        shareFactsHtml() +
        '<div class="sh-card wiz-card">' +
          '<div class="link-row"><input id="shLink" readonly value="' + esc(link) + '"><button type="button" data-a="copy" data-v="' + w.who + '">복사</button></div>' +
          '<button type="button" class="btn-primary sh-share" data-a="share-link" data-v="' + w.who + '">💬 카톡·문자로 보내기</button>' +
          '<button type="button" class="btn-ghost sh-open" data-a="wiz-shareall">🔗 QR · 다른 화면 링크 (공유 창)</button>' +
        '</div>' +
        '<div class="wiz-note">보낸 뒤 <b>받는 분 폰에서 알림 권한을 켜야</b> 울려요. iPhone은 홈 화면에 추가해야 할 수 있어요. 기기·통신 상태에 따라 알림이 늦거나 오지 않을 수 있습니다. 이 폰은 첫 화면 [🔔 알림]에서 켤 수 있어요.</div>' +
        '<div class="wiz-foot"><button type="button" class="btn-ghost" data-a="wiz-prev">이전</button>' +
          '<button type="button" class="btn-primary" data-a="wiz-next">마침</button></div>';
    }
    sheet.innerHTML = head + html + '</div>';
    sheet.hidden = false;
  }
  function wizTimesRead() {
    var w = App.wiz;
    if (!w) return;
    WIZ_SLOTS.forEach(function (s) {
      var el = document.getElementById('wizT_' + s[0]);
      if (el && /^\d{2}:\d{2}$/.test(el.value)) w.times[s[0]] = el.value;
    });
  }
  /* 정한 횟수·시각만 config 로 보냅니다(부분 저장 — 다른 설정은 그대로) */
  function wizSendCfg() {
    var w = App.wiz;
    if (!w) return;
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var slots = {}, alarm = {};
    WIZ_SLOTS.forEach(function (s) {
      var on = wizSlotOn(w.count, s[0]);
      slots[s[0]] = { on: on };
      alarm[s[0]] = { on: on, time: w.times[s[0]] || s[3] };
    });
    Sync.send({ k: 'config', v: { slots: slots, alarm: alarm }, by: roleNow(st) });
  }
  function wizFinish(v) {
    App.wiz = null;
    wizSet(v === 'later' ? 'later' : 'done');
    closeSheet();
    render();
    if (v === 'done') toast('복약 시간을 저장했어요 — 링크를 보내면 받는 분 폰에 바로 떠요', 3200);
  }
  /* 새 방에서 한 번만 자동으로 — 다른 시트·잠금·동의 화면 위에는 띄우지 않습니다 */
  function maybeWizard() {
    if (App.wiz) return;
    var st = App.st;
    if (!st || !App.room || Sync.room === DEMO_ROOM) return;
    if (App.mode !== 'family' || viewOnly(st) || roleNow(st) !== 'family') return;
    if (wizFlag() !== '1') return;
    if (pinNeeded(st)) return;
    var sh = document.getElementById('sheet');
    if (!sh || !sh.hidden) return;
    openWizard();
  }
  /* '나중에 하기'로 닫은 방 — 첫 화면에 이어서 할 수 있는 한 줄 */
  function wizResumeRow(st) {
    if (!st || Sync.room === DEMO_ROOM || App.mode !== 'family') return '';
    if (viewOnly(st) || roleNow(st) !== 'family' || wizFlag() !== 'later') return '';
    return '<button type="button" class="wiz-resume" data-a="wiz-open">' +
      '<span class="wr-ico" aria-hidden="true">🧭</span>' +
      '<span class="wr-t"><b>간편 설정 이어서 하기</b><small>복약 횟수·시간, 누가 체크할지, 링크 보내기</small></span>' +
      '<span class="wr-go" aria-hidden="true">›</span></button>';
  }

  /* ---------------- v7.0.5 알림 설정 시트 (설정 탭을 거치지 않고 한 번에) ---------------- */
  function pushSheetSig() {
    var s = pwState();
    return [!!s.sub, s.perm, s.busy ? 1 : 0, s.msg || '', App.ios ? 1 : 0, App.standalone ? 1 : 0].join('|');
  }
  function openPushSheet() {
    App.sheetOpener = document.activeElement;
    App.pushSheet = true;
    renderPushSheet();
    pwRefresh(true);
  }
  function renderPushSheet() {
    var s = pwState();
    var sup = pwSupported();
    var on = !!s.sub;
    var html = '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner push-sheet" role="dialog" aria-modal="true" aria-label="알림 설정">' +
      '<div class="sheet-head"><h2>🔔 알림 설정</h2><button type="button" class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
      '<div class="sheet-sub">앱을 닫아 두어도 <b>잠금 화면</b>에 알림이 와요. 알림을 받으려면 <b>각 기기에서 권한을 켜 주세요</b>. 알림을 누르면 이 방이 바로 열립니다.</div>';
    if (pwIOSBlocked()) {
      html += '<div class="push-warn">📱 <b>아이폰은 공유(□↑) → 홈 화면에 추가</b>한 뒤 그 아이콘으로 열면 알림을 켤 수 있어요. (iOS 16.4 이상)</div>' +
        '<button type="button" class="btn-ghost pw-wide" data-a="pw-guide">📱 홈 화면 추가 그림 보기</button>';
    } else if (!sup) {
      html += '<div class="push-warn">이 브라우저는 푸시 알림을 지원하지 않아요. 크롬(안드로이드)·사파리(아이폰 홈 화면 추가)에서 열어 주세요.</div>';
    } else if (s.perm === 'denied') {
      html += '<div class="push-warn">알림이 <b>차단</b>되어 있어요. 주소창 옆 자물쇠(사이트 설정) → 알림을 <b>허용</b>으로 바꾼 뒤 다시 눌러 주세요.</div>' +
        '<button type="button" class="btn-ghost pw-wide" data-a="pw-on">🔁 권한 다시 확인</button>';
    } else if (on) {
      html += '<div class="pin-state">✓ 이 기기 알림이 켜져 있어요 — 약 시각이 지나면 잠금 화면에 알려 드려요.</div>' +
        '<div class="btn-row"><button type="button" class="btn-ghost" data-a="pw-test">🧪 내 폰으로 테스트</button>' +
        '<button type="button" class="btn-danger" style="min-height:52px" data-a="pw-off">🔕 끄기</button></div>';
    } else {
      html += '<button type="button" class="btn-primary pw-wide" data-a="pw-on"' + (s.busy ? ' disabled' : '') + '>' +
        (s.busy ? '켜는 중…' : '🔔 이 폰 알림 켜기') + '</button>';
    }
    if (s.msg) html += '<div class="footnote" style="text-align:left;color:#a33;font-weight:700">' + esc(s.msg) + '</div>';
    html += '<div class="wiz-note">알림에는 <b>약 시간</b>만 나와요. 함께 보는 사람은 <b>각자 폰에서</b> 한 번씩 켜 주세요.<br>iPhone은 홈 화면에 추가해야 할 수 있어요. 기기·통신 상태에 따라 알림이 늦거나 오지 않을 수 있습니다.</div>' +
      '<button type="button" class="btn-ghost pw-wide" data-a="push-more">⚙️ 알림 단계·조용한 시간 (설정)</button>' +
      '</div>';
    var sheet = document.getElementById('sheet');
    if (!sheet) return;
    sheet.innerHTML = html;
    sheet.hidden = false;
    App.pushSheetSig = pushSheetSig();
  }
  /* 자녀 첫 화면 — 복약 칸 바로 위 한 줄로 알림 시트를 엽니다(설정 탭에 들어가지 않아도) */
  function hasLateUnchecked(st, day) {
    if (day !== dayKey()) return false;
    var d = st.days[day] || emptyDay();
    return activeSlots(st.cfg, day).some(function (s) {
      return !d.slots[s.id] && slotState(st.cfg, s.id).cls === 'late' && !slotBeforeRoom(st, s.id);
    });
  }
  function pushQuickRow(st, day) {
    if (Sync.room === DEMO_ROOM || App.mode !== 'family') return '';
    if (viewOnly(st) || roleNow(st) !== 'family') return '';
    var on = !!(App.pw && App.pw.sub) || !!lsGet(PW_KEY + Sync.room);   /* 아직 상태 확인 전이면 이 기기 기억으로 */
    /* 「아직 안 드신 약」 카드에 같은 버튼이 있으면 두 번 보이지 않게 그쪽만 */
    if (!on && hasLateUnchecked(st, day)) return '';
    return '<button type="button" class="push-quick' + (on ? ' on' : '') + '" data-a="push-sheet">' +
      '<span class="pq-t"><b>' + (on ? '🔔 알림 설정' : '🔔 알림 켜기') + '</b>' +
        '<small>' + (on ? '이 폰 알림이 켜져 있어요' : '약 시각이 지나면 잠금 화면으로 알려 드려요') + '</small></span>' +
      '<span class="pq-go" aria-hidden="true">›</span></button>';
  }

  /* v6.5 자녀 5-1 모든 시트(#sheet)와 진료 요약서(#report)에 공통 포커스 관리.
     시트를 여는 곳이 15곳이 넘어, 각 함수를 고치는 대신 열림/닫힘·다시 그림을 지켜봅니다. */
  function setupDialogFocus() {
    if (!window.MutationObserver) return;
    var SEL = 'button,a[href],input:not([type="hidden"]),select,textarea,summary,[tabindex]:not([tabindex="-1"])';
    var opener = {}, lastKey = {};
    function isOpen(h) { return h && !h.hidden && h.childElementCount > 0; }
    function inner(h) { return h.id === 'report' ? h : (h.querySelector('.sheet-inner,[role="dialog"]') || h); }
    function focusables(h) {
      return Array.prototype.filter.call(h.querySelectorAll(SEL), function (el) {
        if (el.disabled || el.classList.contains('sheet-back') || el.getAttribute('aria-hidden') === 'true') return false;
        var r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
    }
    function keyOf(el) { return el ? (el.id ? '#' + el.id : (el.getAttribute('data-a') ? el.getAttribute('data-a') + '|' + (el.getAttribute('data-v') || '') : '')) : ''; }
    function findKey(h, k) {
      if (!k) return null;
      if (k.charAt(0) === '#') return h.querySelector(k.replace(/[^#\w-]/g, ''));
      var p = k.split('|');
      return Array.prototype.filter.call(h.querySelectorAll('[data-a]'), function (el) { return el.getAttribute('data-a') === p[0] && (el.getAttribute('data-v') || '') === p[1]; })[0] || null;
    }
    function prep(h) {
      if (h.id === 'report') { h.setAttribute('role', 'dialog'); h.setAttribute('aria-modal', 'true'); h.setAttribute('aria-label', '병원 진료용 요약서'); }
      Array.prototype.forEach.call(h.querySelectorAll('.sheet-back'), function (b) { b.setAttribute('tabindex', '-1'); b.setAttribute('aria-hidden', 'true'); });
    }
    function enter(h) {
      prep(h);
      var ae = document.activeElement;
      if (ae && ae !== document.body && h.contains(ae)) return;   /* 시트 쪽에서 이미 포커스를 정했으면 그대로 */
      var t = findKey(h, lastKey[h.id]) || inner(h);
      if (t === inner(h) && !t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1');
      try { t.focus({ preventScroll: true }); } catch (e) {}
    }
    ['sheet', 'report'].forEach(function (id) {
      var h = document.getElementById(id);
      if (!h) return;
      var was = isOpen(h);
      h.addEventListener('focusin', function (e) { var k = keyOf(e.target); if (k) lastKey[id] = k; });
      new MutationObserver(function () {
        var open = isOpen(h);
        if (open && !was) {
          lastKey[id] = '';
          var ae = document.activeElement;
          opener[id] = (ae && ae !== document.body && !h.contains(ae)) ? ae : (App.sheetOpener || null);
        }
        if (open) enter(h);
        else if (was) {
          var op = opener[id]; opener[id] = null;
          var cur = document.activeElement;
          if (op && document.contains(op) && (!cur || cur === document.body)) { try { op.focus({ preventScroll: true }); } catch (e) {} }
        }
        was = open;
      }).observe(h, { attributes: true, attributeFilter: ['hidden'], childList: true });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var rp = document.getElementById('report'), sh = document.getElementById('sheet');
      var h = isOpen(rp) ? rp : (isOpen(sh) ? sh : null);
      if (!h) return;
      var f = focusables(h);
      if (!f.length) { e.preventDefault(); return; }
      var first = f[0], last = f[f.length - 1], ae = document.activeElement;
      if (!h.contains(ae)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
      if (e.shiftKey && (ae === first || ae === inner(h))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && ae === last) { e.preventDefault(); first.focus(); }
    });
  }

  /* ---- v3.2 일정 알람 설정 시트 ---- */
  function openAlarmSheet(sid) {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var s = st.sched.filter(function (x) { return x.id === sid; })[0];
    if (!s) return;
    App.alarmForm = { sid: sid, on: schedAlarmOn(s), when: (s.alarm && s.alarm.when) || '1h' };
    renderAlarmSheet();
    document.getElementById('sheet').hidden = false;
  }

  function renderAlarmSheet() {
    var f = App.alarmForm;
    if (!f) return;
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var s = st.sched.filter(function (x) { return x.id === f.sid; })[0];
    if (!s) return;
    var at = schedAlarmAt(Object.assign({}, s, { alarm: { on: f.on, when: f.when } }));
    var perm = Alarm.perm();
    var sheet = document.getElementById('sheet');
    sheet.innerHTML = '' +
      '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner">' +
        '<div class="sheet-head"><h2>🔔 알람 설정</h2><button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">' + schedIco(s.type) + ' ' + esc(s.title) + ' · ' + esc(fmtShort(s.date)) + ' ' + esc(s.time || '') + '</div>' +
        '<div class="row-line" style="border-top:0">' +
          '<span class="r-lab">알람</span>' +
          '<button type="button" class="switch' + (f.on ? ' on' : '') + '" data-a="alarm-on" aria-pressed="' + (f.on ? 'true' : 'false') + '" aria-label="알람 ' + (f.on ? '끄기' : '켜기') + '"></button>' +
        '</div>' +
        '<div class="al-pick' + (f.on ? '' : ' off') + '">' +
          ALARM_WHEN.map(function (o) {
            return '<button type="button" data-a="alarm-when" data-v="' + o.v + '" class="' + (f.when === o.v ? 'on' : '') + '" aria-pressed="' + (f.when === o.v ? 'true' : 'false') + '">' + o.label + '</button>';
          }).join('') +
        '</div>' +
        '<div class="al-preview">' + (at ? '🔔 ' + esc(fmtShort(dayKey(at))) + ' ' + esc(fmtHM(at.getTime())) + '에 알려 드려요' : '알람이 꺼져 있어요') + '</div>' +
        (perm !== 'granted'
          ? '<button class="btn-ghost" style="width:100%;margin-top:10px" data-a="notif-perm">🔔 브라우저 알림 켜기 (' + Alarm.permText() + ')</button>'
          : '<div class="footnote" style="text-align:left">브라우저 알림이 켜져 있어요. 앱을 열어 둘 때 알려 드립니다.</div>') +
        '<button class="btn-primary" style="margin-top:12px" data-a="alarm-save">저장</button>' +
        '<button class="btn-ghost" style="width:100%;margin-top:8px" data-a="alarm-ics">📅 폰 캘린더에 저장 (.ics)</button>' +
        '<div class="footnote">폰 알람처럼 확실히 받으려면 캘린더에 저장해 주세요.</div>' +
      '</div>';
  }

  /* ---- 약 사진 등록·수정 ---- */
  function openMedSheet(mid) {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var m = mid ? findMed(st, mid) : null;
    App.medForm = m
      ? { mid: m.mid, label: m.label || '', name: m.name || '', photo: m.photo || '', prn: !!m.prn }
      : { mid: 'm_' + uid(), label: '', name: '', photo: '', prn: false };
    renderMedSheet();
    document.getElementById('sheet').hidden = false;
  }

  function collectMedForm() {
    if (!App.medForm) return;
    var l = document.getElementById('medLabel');
    var n = document.getElementById('medName');
    if (l) App.medForm.label = l.value;
    if (n) App.medForm.name = n.value;
  }

  function renderMedSheet() {
    var f = App.medForm;
    if (!f) return;
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var isEdit = !!findMed(st, f.mid);
    var sheet = document.getElementById('sheet');
    sheet.innerHTML = '' +
      '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner">' +
        '<div class="sheet-head"><h2>' + (isEdit ? '✏️ 약 사진 수정' : '📷 약 사진 등록') + '</h2>' +
          '<button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">약봉투나 약통을 찍고, 어르신이 알아들을 쉬운 이름을 붙여 주세요.</div>' +
        '<div class="mphoto' + (f.photo ? ' has' : '') + '">' +
          (f.photo ? '<img src="' + esc(f.photo) + '" alt="약 사진">' : '<span>아직 사진이 없어요</span>') +
        '</div>' +
        '<div class="mup">' +
          '<label class="btn-ghost mup-btn">📷 사진 찍기<input id="medCam" type="file" accept="image/*" capture="environment" hidden></label>' +
          '<label class="btn-ghost mup-btn">🖼 앨범에서<input id="medPhoto" type="file" accept="image/*" hidden></label>' +
        '</div>' +
        '<div class="field"><span class="lab">쉬운 이름 (어르신 화면에 크게 뜸)</span>' +
          '<input id="medLabel" type="text" maxlength="12" placeholder="예: 변비약" value="' + esc(f.label) + '">' +
        '</div>' +
        '<div class="chips med-chips">' + MED_CHIPS.map(function (c) {
          return '<button type="button" class="chipbtn' + (f.label === c ? ' on' : '') + '" data-a="med-chip" data-v="' + esc(c) + '" aria-pressed="' + (f.label === c ? 'true' : 'false') + '">' + esc(c) + '</button>';
        }).join('') + '</div>' +
        '<div class="field"><span class="lab">실제 약 이름 (선택)</span>' +
          '<input id="medName" type="text" maxlength="24" placeholder="예: 마그밀정 2정" value="' + esc(f.name) + '">' +
        '</div>' +
        '<div class="field"><span class="lab">약 종류 (어르신·자녀 화면에 표시)</span>' +
          '<div class="ps-packs med-kinds">' +
            [['normal', '💊 일반·상비약'], ['prn', '🕒 필요시(PRN) 복용']].map(function (o) {
              var on = (o[0] === 'prn') === !!f.prn;
              return '<button type="button" class="' + (on ? 'on' : '') + '" data-a="med-kind" data-v="' + o[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + o[1] + '</button>';
            }).join('') +
          '</div></div>' +
        '<button class="btn-primary" data-a="med-save">저장</button>' +
        (isEdit ? '<button class="btn-danger" style="width:100%;margin-top:10px;min-height:52px" data-a="med-del" data-v="' + esc(f.mid) + '">이 약 지우기</button>' : '') +
        '<div class="footnote">사진은 폰에서 가로 480px로 줄여 저장합니다 (수십 KB).</div>' +
      '</div>';
  }

  function saveMed() {
    collectMedForm();
    var f = App.medForm;
    if (!f) return;
    var label = (f.label || '').trim();
    if (!label) { toast('쉬운 이름을 적어 주세요 (예: 변비약)'); return; }
    if (!f.photo) { toast('약 사진을 먼저 찍어 주세요'); return; }
    /* 사진을 바꾸지 않았으면 이미지 본문을 다시 보내지 않습니다 (용량·중복 누적 방지) */
    var prevM = App.st ? findMed(App.st, f.mid) : null;
    var payload = { label: label, name: (f.name || '').trim(), prn: !!f.prn };
    if (!prevM || prevM.photo !== f.photo) payload.photo = f.photo;
    Sync.send({ k: 'med', mid: f.mid, v: payload });
    App.medForm = null;
    closeSheet();
    toast('약 사진을 저장했어요');
  }

  /* ---- 혈압·혈당 저장 위치: v4.3부터는 시트(saveVitalSheet)에서만 저장합니다 ---- */

  /* v6.6 작심 실사용 6 — 브라우저 기본 confirm() 대신 앱 안 확인창.
     카톡 인앱 브라우저에서 confirm()이 막히거나 앱과 모양이 달라 헷갈리던 문제.
     askConfirm(문구, 확인 글자, 확인 시 할 일, { danger: true, cancel: '취소' }) */
  function askConfirm(msg, okLabel, onOk, opts) {
    opts = opts || {};
    var old = document.getElementById('askbox');
    if (old) old.remove();
    var prevFocus = document.activeElement;
    var box = document.createElement('div');
    box.id = 'askbox';
    box.className = 'askbox';
    box.innerHTML = '<div class="ask-in" role="alertdialog" aria-modal="true" aria-labelledby="askMsg">' +
      '<div class="ask-msg" id="askMsg">' + esc(msg).replace(/\n/g, '<br>') + '</div>' +
      '<div class="ask-btns">' +
        '<button type="button" class="btn-ghost ask-no">' + esc(opts.cancel || '취소') + '</button>' +
        '<button type="button" class="' + (opts.danger ? 'btn-danger' : 'btn-primary') + ' ask-ok">' + esc(okLabel || '확인') + '</button>' +
      '</div></div>';
    function close() {
      box.remove();
      document.removeEventListener('keydown', onKey, true);
      try { if (prevFocus && prevFocus.focus) prevFocus.focus(); } catch (e) {}
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Tab') {   /* 확인창 안에서만 돌게 */
        var bs = box.querySelectorAll('button');
        if (e.shiftKey && document.activeElement === bs[0]) { e.preventDefault(); bs[bs.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === bs[bs.length - 1]) { e.preventDefault(); bs[0].focus(); }
      }
    }
    box.querySelector('.ask-no').addEventListener('click', function (e) { e.stopPropagation(); close(); });
    box.querySelector('.ask-ok').addEventListener('click', function (e) { e.stopPropagation(); close(); try { onOk(); } catch (err) {} });
    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(box);
    /* 지우는 일은 실수로 확인되지 않게 [취소]에 먼저 초점 */
    try { box.querySelector(opts.danger ? '.ask-no' : '.ask-ok').focus(); } catch (e) {}
  }
  /* v6.5.3 트래블콘솔 4 — 어르신 설정 시트가 열려 있으면 스위치 모양도 바로 다시 그림 */
  function refreshSrSheet() {
    try { if (document.querySelector('#sheet:not([hidden]) .sc-dev')) renderSelfcareSheet(); } catch (e) {}
  }
  function toast(msg, ms) {
    var el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('show'); }, ms || 1800);
  }

  /* v4.8 서버가 이 열쇠를 어떤 역할로 보는지 — RPC 환경이 아니거나 확인 실패면 null(판단 보류) */
  async function serverRoleOf(token) {
    if (Sync.apiMode !== 'rpc') return null;
    try {
      var rr = await Sync.callRpc('ansim_room', { p_room: Sync.room, p_token: token || null });
      if (!rr.ok || !rr.data) return null;
      return String(rr.data.mode || '');
    } catch (e) { return null; }
  }
  /* v4.8 재발급이 서버에 반영되지 않았을 때 — 예전 열쇠를 다시 '최신 설정'으로 올려 모든 기기 화면을 되돌립니다 */
  async function restoreTokens(old) {
    var tk = { s: old.s, c: old.c, f: old.f, v: old.v || '' };
    if (App.st && App.st.cfg) App.st.cfg.tokens = tk;
    try { await Sync.send({ id: 'cfg-restore-' + uid(), t: Date.now() + 5, k: 'config', v: { tokens: tk } }); } catch (e) {}
  }

  /* v4.7 — 되돌리기 버튼이 있는 스낵바 (취소 5초) */
  function snack(msg, btn, cb) {
    var el = document.getElementById('snack');
    if (!el) {
      el = document.createElement('div');
      el.id = 'snack';
      el.className = 'snack';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.innerHTML = '<span>' + esc(msg) + '</span><button type="button">' + esc(btn) + '</button>';
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('show'); el.innerHTML = ''; }, 8000);   /* v6.5 장갑 낀 손도 누를 수 있게 8초 */
    var b = el.querySelector('button');
    if (b) b.onclick = function () {
      clearTimeout(el._t);
      el.classList.remove('show');
      el.innerHTML = '';
      try { cb(); } catch (e) {}
    };
    return el;
  }
  function hideSnack() {
    var el = document.getElementById('snack');
    if (!el) return;
    clearTimeout(el._t);
    el.classList.remove('show');
    el.innerHTML = '';
  }
  /* v7.0.3 P1-2·P1-3 요양보호사·가족 칸 체크의 기록 경로 하나 — 타일 탭·[맞아요, 기록] 스낵이 같은 길로 갑니다.
     보내고 나서 바로 그려 화면(타일 '완료')과 마지막 안내(복용 체크)가 같은 말을 하게 합니다. */
  function recordSlotTake(st, vday, v, byRole, opt) {
    opt = opt || {};
    var vis = vday === dayKey();
    var d = st.days[vday] || emptyDay();
    var pendBefore = vis ? activeSlots(st.cfg, vday).filter(function (s) {
      return s.id !== v && !d.slots[s.id] && slotStartMin(st.cfg, s.id) < slotStartMin(st.cfg, v) && slotStartMin(st.cfg, s.id) <= nowMins() && !slotBeforeRoom(st, s.id);
    }) : [];
    var pc0 = pouchCfg(st);
    var tr0 = pouchTrack(st);
    var pn = (vis && pc0.on && !tr0.empty) ? tr0.next : null;
    var op = { k: 'slot', date: vday, slot: v, v: true, p: pn, pt: pn ? pc0.total : null, t: opStamp(vday, v), bf: !vis, by: byRole };
    if (opt.early) op.early = true;
    Sync.send(op);
    App.slotJustDone = { slot: v, day: vday, t: Date.now() };
    App.slotEarlyArm = null;
    App.slotCancelArm = null;
    hideSnack();
    fx(true);
    render();
    /* v6.5.3 작심 실사용 12 — 앞 칸이 비어 있으면 함께 알려 줌 */
    toast((vis ? '' : fmtShort(vday) + ' ') + slotLabel(v) + ' 복용 체크' + (opt.early ? ' · 이른 복용' : '') + (pn ? ' · ' + pouchShort(pn, pc0.total) : '') + (vis ? '' : ' (보완)') +
      (pendBefore.length ? ' · ' + pendBefore.map(function (s) { return s.label; }).join('·') + '약은 아직 기록이 없어요' : ''), pendBefore.length ? 4500 : undefined);
    /* v3.4 폰 푸시 — 실패해도 체크는 그대로 저장됩니다 */
    if (vis) pushWebNotify(st, 'take', { slot: v, label: slotLabel(v), who: pushWho(st) });
    /* v7.0.6 첫 복약 확인 직후 한 번 — 한 줄 후기 부탁 ('복약 확인이 기록됐어요') */
    rvAskAfterRecord();
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch (e2) { return false; }
    }
  }

  /* ---------------- v7.0.6 한 줄 후기 (공용 표 app_reviews · 공개 뷰 public_app_reviews) --------------
     - 후기 벽: 방이 없는 첫 화면 맨 아래. 승인된 공개 후기만 최대 3장.
     - 후기 모달: 별점 · 한 줄(2~160자) · 역할 · 공개 동의(직접 고르기) · 아쉬운 점(선택·비공개)
     - 성공 순간 1회성 요청: 부모님 복약 체크를 기록한 직후 이 기기에서 한 번만 (닫으면 다시 안 물음)
     - 가짜 후기·가짜 이용자 수는 쓰지 않습니다. 0건이면 정직한 빈 상태만 보여 줍니다. */
  var RV_APP = 'ansim-ping';
  var RV_VIEW = '/rest/v1/public_app_reviews';
  var RV_INSERT = '/rest/v1/app_reviews';
  var RV_ROLES = ['부모님을 챙기는 자녀', '요양보호사·돌봄 담당', '스스로 기록', '기타'];
  var RV_ASK_KEY = 'ansim:review:ask';    /* 이 기기에서 물어본 적 있으면 다시 묻지 않음 */
  var RV_DONE_KEY = 'ansim:review:done';  /* 이 기기에서 남긴 적 있으면 다시 묻지 않음 */
  var RV_MINE_KEY = 'ansim:review:mine';  /* v7.1.1 이 기기에서 방금 남긴 내 후기 (승인 전 미리보기) */
  var RV_EMPTY = '아직 첫 후기를 기다리고 있어요. 써보신 분의 한 줄이 이 자리의 첫 번째가 됩니다.';

  function rvState() {
    if (!App.rv) App.rv = { list: null, err: '', busy: false, stars: 0, text: '', role: '', consent: '', note: '', sendErr: '', done: '' };
    return App.rv;
  }
  function rvHeaders(extra) {
    var h = { apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key };
    if (extra) h['Content-Type'] = 'application/json';
    return h;
  }
  function rvStars(n) {
    var k = Math.max(0, Math.min(5, Number(n) || 0));
    return '★★★★★'.slice(0, k) + '☆☆☆☆☆'.slice(0, 5 - k);
  }
  /* v7.1.1 내가 남긴 후기 — 승인 전에도 이 기기에서만 보여 주려고 localStorage에 둡니다.
     v7.1.2: 공개 동의(consent '1' 공개 · '0' 비공개)를 함께 기억하고, 예전에 저장된 값(필드 없음)은 공개 동의로 봅니다.
     저장 실패가 제출 성공을 깨지 않게 모두 try/catch로 감쌉니다. */
  function rvMineGet() {
    try {
      var m = JSON.parse(lsGet(RV_MINE_KEY) || 'null');
      if (!m || typeof m !== 'object') return null;
      var content = String(m.content || '').trim();
      if (content.length < 2) return null;
      var consent = (m.consent === '0' || m.consent === 0 || m.consent === false || m.publicConsent === false) ? '0' : '1';
      return { stars: Math.max(1, Math.min(5, Number(m.stars) || 0)), content: content, role: String(m.role || ''), at: Number(m.at) || 0, consent: consent };
    } catch (e) { return null; }
  }
  function rvMineSet(o) {
    try { localStorage.setItem(RV_MINE_KEY, JSON.stringify(o)); } catch (e) {}
  }
  function rvMineDrop() {
    try { localStorage.removeItem(RV_MINE_KEY); } catch (e) {}
  }
  /* 공개 목록에 내 저장값과 같은 글이 올라왔는지 (승인 완료 → '확인 중' 카드 중복 제거) */
  function rvMineInList(m, list) {
    if (!m || !list || !list.length) return false;
    return list.some(function (r) {
      return r && String(r.content || '').trim() === m.content && Number(r.stars) === Number(m.stars);
    });
  }
  /* 공개 후기 3장 — 서버가 없거나 실패하면 '못 불러왔어요'만 (가짜로 채우지 않음) */
  async function rvLoad() {
    var s = rvState();
    if (s.busy) return;
    s.busy = true;
    s.err = '';
    if (!s.list) rvWallPaint();
    var ac = (typeof AbortController === 'function') ? new AbortController() : null;
    var tm = ac ? setTimeout(function () { try { ac.abort(); } catch (e0) {} }, 12000) : 0;
    try {
      var url = SUPA.url.replace(/\/$/, '') + RV_VIEW + '?select=id,app_id,stars,content,role,display_month,is_event,created_at' +
        '&app_id=eq.' + encodeURIComponent(RV_APP) + '&limit=3';
      var opt = { method: 'GET', cache: 'no-store', headers: rvHeaders() };
      if (ac) opt.signal = ac.signal;
      var r = await fetch(url, opt);
      var rows = null;
      try { rows = await r.json(); } catch (e) { rows = null; }
      if (r.ok && Array.isArray(rows)) {
        s.list = rows.slice(0, 3);   /* 한 번 더 — 서버가 더 보내도 첫 화면엔 3장까지만 */
        /* v7.1.1 승인되어 공개 목록에 올라왔으면 내 저장값은 지워 '확인 중' 카드가 겹치지 않게 */
        var mineNow = rvMineGet();
        if (mineNow && mineNow.consent === '1' && rvMineInList(mineNow, s.list)) rvMineDrop();   /* v7.1.2: 공개 동의 후기만 승인으로 봅니다 */
      }
      else { s.list = s.list || []; s.err = '후기를 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.'; }
    } catch (e) {
      s.list = s.list || [];
      s.err = '후기를 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.';
    } finally { if (tm) clearTimeout(tm); }
    s.busy = false;
    rvWallPaint();
  }
  function rvCardHtml(r) {
    var stars = Math.max(1, Math.min(5, Number(r && r.stars) || 0));
    return '<article class="rv-card">' +
      '<div class="rv-card-top"><span class="rv-stars" role="img" aria-label="별점 5점 중 ' + stars + '점">' + rvStars(stars) + '</span>' +
        '<span class="rv-month">' + esc(r && r.display_month || '') + '</span></div>' +
      '<p class="rv-text">' + esc((r && r.content) || '') + '</p>' +
      '<div class="rv-meta">' + (r && r.is_event ? '<span class="rv-event">🎁 이벤트 참여 후기</span>' : '') +
        (r && r.role ? '<span class="rv-role">' + esc(r.role) + '</span>' : '') + '</div>' +
    '</article>';
  }
  /* v7.1.1 내가 남긴 후기 카드 — 이 기기에만 보이는 미리보기 (승인 전 '확인 중')
     v7.1.2: 공개 동의('아니요, 참고만 해주세요')로 보낸 후기는 '전달완료' · '후기는 공개되지 않아요' */
  function rvMineCardHtml(m) {
    var stars = Math.max(1, Math.min(5, Number(m && m.stars) || 0));
    var priv = !!(m && m.consent === '0');
    return '<article class="rv-card rv-card-mine" id="rvMineCard">' +
      '<div class="rv-card-top"><span class="rv-stars" role="img" aria-label="별점 5점 중 ' + stars + '점">' + rvStars(stars) + '</span>' +
        '<span class="rv-mine-badge">' + (priv ? '내가 남긴 후기 · 전달완료' : '내가 남긴 후기 · 확인 중') + '</span></div>' +
      '<p class="rv-text">' + esc(m.content) + '</p>' +
      '<div class="rv-meta">' +
        (m.role ? '<span class="rv-role">' + esc(m.role) + '</span>' : '') +
        '<span class="rv-pending">' + (priv ? '후기는 공개되지 않아요' : '확인 후 첫 화면에 올라가요') + '</span></div>' +
    '</article>';
  }
  function rvWallHtml() {
    var s = rvState();
    var mine = rvMineGet();
    if (mine && mine.consent === '1' && rvMineInList(mine, s.list)) mine = null;   /* 공개 목록에 이미 있으면 목록 카드로만 보임(공개 동의 후기만) */
    var body;
    if (s.list === null) body = '<div class="rv-empty">후기를 불러오는 중…</div>';
    else if (!s.list.length) body = '<div class="rv-empty">' + (s.err ? esc(s.err) : RV_EMPTY) + '</div>';
    else body = '<div class="rv-cards">' + s.list.map(rvCardHtml).join('') + '</div>';
    return '<section class="rv-wall" id="review-wall" aria-labelledby="rvWallH">' +
      '<div class="rv-wall-head"><h2 id="rvWallH">💬 써보신 분 후기</h2>' +
        (s.list && s.list.length ? '<span class="rv-who">확인 후 올라온 후기</span>' : '') + '</div>' +
      (mine ? '<div class="rv-cards rv-mine-wrap">' + rvMineCardHtml(mine) + '</div>' : '') +
      body +
      (s.err && s.list && s.list.length ? '' : '') +
      '<button type="button" class="rv-write" data-a="review-open">한 줄 후기 남기기 (30초)</button>' +
      (s.err ? '<button type="button" class="rv-retry" data-a="review-reload">다시 불러오기</button>' : '') +
      '<p class="rv-fine">후기는 남겨 주신 분이 공개에 동의하고 확인을 마친 글만 보여요. 광고·가짜 후기는 올리지 않습니다.</p>' +
    '</section>';
  }
  /* 첫 화면이 매번 다시 그려지므로 자리(#review-wall)만 새로 채웁니다 */
  function rvWallPaint() {
    var el = document.getElementById('review-wall');
    if (!el) return;
    var tmp = document.createElement('div');
    tmp.innerHTML = rvWallHtml();
    var next = tmp.firstChild;
    if (next) el.parentNode.replaceChild(next, el);
  }
  function rvEnsureLoad() {
    var s = rvState();
    if (s.list !== null || s.busy) return;
    rvLoad();
  }

  /* ---- 후기 모달 ---- */
  function rvCollect() {
    var s = rvState();
    var t = document.getElementById('rvText');
    if (t) s.text = t.value;
    var n = document.getElementById('rvNote');
    if (n) s.note = n.value;
  }
  function rvSheetVisible() {
    var sh = document.getElementById('sheet');
    return !!(sh && !sh.hidden && sh.querySelector('.rv-sheet'));
  }
  function rvSheetHtml() {
    var s = rvState();
    var len = String(s.text || '').length;
    var starsPick = [1, 2, 3, 4, 5].map(function (n) {
      return '<button type="button" class="rv-star' + (s.stars >= n ? ' on' : '') + '" data-a="rv-star" data-v="' + n + '" aria-pressed="' + (s.stars === n ? 'true' : 'false') + '" aria-label="별 ' + n + '개">★</button>';
    }).join('');
    var roles = RV_ROLES.map(function (r) {
      return '<button type="button" class="chipbtn' + (s.role === r ? ' on' : '') + '" data-a="rv-role" data-v="' + esc(r) + '" aria-pressed="' + (s.role === r ? 'true' : 'false') + '">' + esc(r) + '</button>';
    }).join('');
    var cons = [['1', '네, 공개해도 돼요'], ['0', '아니요, 참고만 해주세요']].map(function (c) {
      return '<button type="button" class="chipbtn' + (s.consent === c[0] ? ' on' : '') + '" data-a="rv-consent" data-v="' + c[0] + '" aria-pressed="' + (s.consent === c[0] ? 'true' : 'false') + '">' + c[1] + '</button>';
    }).join('');
    return '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner rv-sheet" role="dialog" aria-modal="true" aria-labelledby="rvH" tabindex="-1">' +
        '<div class="sheet-head"><h2 id="rvH">💬 한 줄 후기</h2><button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        (s.done
          ? '<div class="rv-done" role="status"><b>' + esc(s.done) + '</b>' +
              '<button type="button" class="btn-primary" style="width:100%;min-height:50px;margin-top:12px" data-a="rv-done-close">닫기</button></div>'
          : '<div class="sheet-sub">써 보신 그대로 한 줄만 남겨 주세요. 확인한 뒤 첫 화면에 올라가요.</div>' +
            '<div class="field"><span class="lab">별점</span><div class="rv-star-pick" role="group" aria-label="별점">' + starsPick +
              '<span class="rv-star-lab">' + (s.stars ? s.stars + '점' : '눌러서 고르기') + '</span></div></div>' +
            '<label class="field"><span class="lab">한 줄 후기 <small class="rv-cnt" id="rvCnt">' + len + '/160</small></span>' +
              '<textarea id="rvText" maxlength="160" placeholder="예: 아침 약 챙기는 게 훨씬 쉬워졌어요">' + esc(s.text) + '</textarea></label>' +
            '<div class="field"><span class="lab">어떤 입장에서 쓰셨어요?</span><div class="rv-chips" role="group" aria-label="역할">' + roles + '</div></div>' +
            '<div class="field"><span class="lab">첫 화면에 공개해도 될까요?</span><div class="rv-chips" role="group" aria-label="공개 여부">' + cons + '</div></div>' +
            '<label class="field"><span class="lab">아쉬웠던 점 한 줄 (선택 · 비공개)</span>' +
              '<input id="rvNote" type="text" maxlength="200" autocomplete="off" placeholder="고쳐졌으면 하는 점" value="' + esc(s.note) + '"></label>' +
            '<div class="rv-fine" style="text-align:left">아쉬웠던 점은 앱 화면에 보이지 않아요. 만든 사람만 확인합니다.</div>' +
            '<button type="button" class="btn-primary" style="width:100%;min-height:52px;margin-top:8px" data-a="rv-send"' + (s.busy ? ' disabled' : '') + '>' +
              (s.busy ? '보내는 중…' : '후기 보내기') + '</button>' +
            (s.sendErr ? '<div class="sup-err" role="alert">' + esc(s.sendErr) + '</div>' : ''));
  }
  function renderReviewSheet() {
    var sheet = document.getElementById('sheet');
    if (!sheet) return;
    var prev = sheet.querySelector('.rv-sheet');
    var keepY = prev ? prev.scrollTop : 0;
    sheet.innerHTML = rvSheetHtml() + '</div>';
    sheet.hidden = false;
    var inner = sheet.querySelector('.rv-sheet');
    if (inner) { if (keepY) inner.scrollTop = keepY; }
  }
  function openReviewSheet() {
    var s = rvState();
    if (!rvSheetVisible()) App.sheetOpener = document.activeElement;
    s.sendErr = '';
    s.done = '';
    /* 한 번 물어본 것으로 기록 — 성공 순간 안내가 다시 뜨지 않게 */
    lsSet(RV_ASK_KEY, '1');
    App.rvAsk = null;
    renderReviewSheet();
    var sh = document.querySelector('#sheet .rv-sheet');
    if (sh) { try { sh.focus({ preventScroll: true }); } catch (e) {} }
  }
  async function rvSend() {
    var s = rvState();
    rvCollect();
    if (s.busy) return;
    var text = String(s.text || '').trim();
    if (!s.stars) { s.sendErr = '별점을 먼저 골라 주세요.'; renderReviewSheet(); return; }
    if (text.length < 2) { s.sendErr = '한 줄 후기는 2자 이상 적어 주세요.'; renderReviewSheet(); document.getElementById('rvText').focus(); return; }
    if (text.length > 160) { s.sendErr = '한 줄 후기는 160자까지예요.'; renderReviewSheet(); return; }
    if (!s.role) { s.sendErr = '어떤 입장에서 쓰셨는지 골라 주세요.'; renderReviewSheet(); return; }
    if (s.consent !== '1' && s.consent !== '0') { s.sendErr = '첫 화면 공개 여부를 골라 주세요.'; renderReviewSheet(); return; }
    if (!navigator.onLine) { s.sendErr = '인터넷이 끊겼어요. 적은 내용은 그대로 있으니 연결되면 다시 눌러 주세요.'; renderReviewSheet(); return; }
    s.busy = true; s.sendErr = '';
    renderReviewSheet();
    var ok = false;
    try {
      var r = await fetch(SUPA.url.replace(/\/$/, '') + RV_INSERT, {
        method: 'POST',
        cache: 'no-store',
        headers: rvHeaders(true),
        body: JSON.stringify({
          app_id: RV_APP, stars: Number(s.stars), content: text, role: String(s.role),
          consent_public: s.consent === '1', improvement_note: String(s.note || '').trim() || null,
          approved: false, is_event: false
        })
      });
      ok = r.ok;
    } catch (e) { ok = false; }
    s.busy = false;
    if (ok) {
      lsSet(RV_DONE_KEY, '1');
      lsSet(RV_ASK_KEY, '1');
      App.rvAsk = null;
      /* v7.1.1 방금 보낸 후기를 이 기기에 저장 — 승인 전에도 후기 벽에 '확인 중'으로 보입니다
         v7.1.2: 공개 동의('1' 공개 · '0' 비공개)를 함께 저장 — 비공개는 '전달완료'로 보여 줍니다 */
      try { rvMineSet({ stars: Number(s.stars), content: text, role: String(s.role), consent: s.consent === '0' ? '0' : '1', at: Date.now() }); } catch (eM) {}
      s.done = '소중한 한 줄 고맙습니다! 확인 후 첫 화면에 반영돼요.';
      s.stars = 0; s.text = ''; s.role = ''; s.consent = ''; s.note = '';
      /* 시트 안 안내와 겹치지 않게 토스트는 띄우지 않습니다 */
      renderReviewSheet();
      rvWallPaint();
      return;
    }
    s.sendErr = '보내지 못했어요 — 잠시 뒤 다시 눌러 주세요. 적은 내용은 그대로 있어요.';
    renderReviewSheet();
  }

  /* ---- 성공 순간 1회성 요청 ---- */
  function rvAskDue() {
    if (!Sync.room || Sync.room === DEMO_ROOM) return false;
    if (lsGet(RV_ASK_KEY) || lsGet(RV_DONE_KEY)) return false;
    var st = App.st || derive(Array.from(Sync.ops.values()));
    return roleNow(st) !== 'view';
  }
  function rvAskHtml() {
    return '<div class="rv-ask" id="rvAsk" role="region" aria-label="한 줄 후기 부탁">' +
      '<div class="rv-ask-t"><b>' + esc(App.rvAsk || '') + '</b><span>한 줄 후기로 다른 가족에게도 알려 주실래요? (30초)</span></div>' +
      '<div class="rv-ask-b"><button type="button" class="btn-primary" data-a="rv-ask-go">한 줄 남기기</button>' +
        '<button type="button" class="btn-ghost" data-a="rv-ask-close">나중에</button></div>' +
    '</div>';
  }
  function rvAskPaint() {
    try { document.body.classList.toggle('rvask-on', !!App.rvAsk); } catch (eTc) {}
    if (!App.rvAsk) return;
    var app = document.getElementById('app');
    if (!app || document.getElementById('rvAsk')) return;
    app.insertAdjacentHTML('beforeend', rvAskHtml());
  }
  function rvAskAfterRecord() {
    if (App.rvAsk || !rvAskDue()) return;
    App.rvAsk = '복약 확인이 기록됐어요';
    rvAskPaint();
  }

  /* ---------------- 이벤트 ---------------- */
  function today() { return dayKey(); }

  /* ---------------- v4.2 일정 카드 꾹 누르기 (롱프레스) ----------------
     450ms 동안 손가락·마우스를 대고 있으면 수정 시트가 열립니다.
     · 버튼·입력칸 위에서 시작한 누름은 무시합니다(연필·알람 버튼이 먼저 동작)
     · 10px 넘게 움직이면 스크롤로 보고 취소합니다
     · 취소·스크롤·화면 이동에서도 타이머를 반드시 지웁니다 */
  var Press = { timer: null, x: 0, y: 0, id: '', kind: '', el: null };
  function pressClear() {
    if (Press.timer) { clearTimeout(Press.timer); Press.timer = null; }
    if (Press.el) { try { Press.el.classList.remove('press'); } catch (e) {} Press.el = null; }
    Press.id = '';
    Press.kind = '';
  }
  document.addEventListener('pointerdown', function (e) {
    if (e.button != null && e.button !== 0) return;
    if (!e.target || !e.target.closest) return;
    var card = e.target.closest('[data-sched], [data-vital]');
    if (!card) return;
    if (e.target.closest('button, a, input, textarea, select, label')) return;
    if (App.mode === 'senior') {
      /* v4.5: 어르신 화면은 [1달 기록·통계]의 혈압·혈당, 그리고 📅 일정을 켰을 때의 일정만 */
      var scP = selfcareCfg((App.st && App.st.cfg) || {});
      if (card.hasAttribute('data-vital') ? !App.srStats : !scP.schedule) return;
    }
    pressClear();
    Press.x = e.clientX || 0;
    Press.y = e.clientY || 0;
    Press.kind = card.hasAttribute('data-vital') ? 'vital' : 'sched';
    Press.id = (Press.kind === 'vital' ? card.getAttribute('data-vital') : card.getAttribute('data-sched')) || '';
    Press.el = card;
    card.classList.add('press');
    Press.timer = setTimeout(function () {
      Press.timer = null;
      var id = Press.id, kind = Press.kind;
      if (Press.el) { try { Press.el.classList.remove('press'); } catch (err) {} Press.el = null; }
      Press.id = '';
      Press.kind = '';
      try { if (navigator.vibrate) navigator.vibrate(20); } catch (err) {}
      if (kind === 'vital') openVitalSheet('', id);
      else openSchedSheet(id);
    }, 450);
  });
  document.addEventListener('pointermove', function (e) {
    if (!Press.timer) return;
    if (Math.abs((e.clientX || 0) - Press.x) > 10 || Math.abs((e.clientY || 0) - Press.y) > 10) pressClear();
  });
  ['pointerup', 'pointercancel'].forEach(function (ev) {
    document.addEventListener(ev, pressClear, true);
  });
  document.addEventListener('scroll', pressClear, true);
  /* 꾹 누를 때 브라우저의 글자 선택·길게 누르기 메뉴가 뜨지 않게 */
  document.addEventListener('contextmenu', function (e) {
    if (e.target && e.target.closest && e.target.closest('[data-sched], [data-vital]')) e.preventDefault();
  });

  document.addEventListener('click', async function (e) {
    var t = e.target.closest('[data-a]');
    if (!t) return;
    var a = t.dataset.a;
    var v = t.dataset.v;
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var d = st.days[curDay()] || emptyDay();

    /* v6.0 보기 전용 링크 — 화면을 보는 것만 되고, 체크·설정은 한 곳에서 막습니다 */
    if (viewOnly(st) && !VIEW_OK[a]) {
      toast('보기 전용 링크예요 — 체크·설정은 가족 링크에서 해 주세요', 3800);
      return;
    }
    /* v6.5 가족이 정할 설정은 요양보호사 화면에서 바꾸지 않게 (화면 쪽 막음) */
    if (CG_FAMILY_ONLY[a] && roleNow(st) === 'caregiver') {
      toast('이 설정은 가족이 정해요 — 바꿀 일이 있으면 가족에게 알려 주세요', 3800);
      return;
    }
    /* v7.0 요양보호사는 화면을 바로 보고, 기록을 남기는 첫 동작에서만 동의를 받습니다
       v7.0.2 첫 체크를 막지 않습니다 — 시트에서 [나중에]를 누르면 체크가 사라지던 문제(킬러 테스트 P0).
       타일 위 한 줄 안내(체크하면 가족과 함께 보고 서울 서버에 저장)를 보고 누른 첫 기록 동작을 동의로 남기고, 그 동작을 그대로 이어 갑니다. */
    if (roleNow(st) === 'caregiver' && !viewOnly(st) && Sync.room !== DEMO_ROOM && App.room && !consentOk(Sync.room) &&
        !VIEW_OK[a] && !CS_FREE[a]) {
      recordConsent(st, { by: 'self', via: 'tap' });
    }

    if (a === 'failed-retry') {
      var rn = Sync.retryFailed();
      toast(rn ? '보내지 못한 기록 ' + rn + '건을 다시 보내 볼게요' : '다시 보낼 기록이 없어요');
      render();
      return;
    }
    if (a === 'failed-clear') {
      askConfirm('보내지 못한 기록 ' + Sync.failedCount() + '건을 목록에서 지울까요?\n지우면 가족 화면에는 끝내 보이지 않아요.', '목록에서 지우기', function () {
        Sync.dropFailed();
        toast('목록에서 지웠어요 — 기록은 이 폰에 남아 있어요');
        render();
      }, { danger: true });
      return;
    }
    if (a === 'pause-why') {
      collectPauseForm();
      App.pauseWhy = String(v || 'hosp');
      render();
      return;
    }
    if (a === 'pause-save') {
      collectPauseForm();
      var pf = String(App.pauseFrom || '').trim(), pt = String(App.pauseTo || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(pf) || !/^\d{4}-\d{2}-\d{2}$/.test(pt)) { toast('시작일과 끝나는 날을 골라 주세요'); return; }
      if (pt < pf) { toast('끝나는 날이 시작일보다 먼저예요 — 날짜를 다시 골라 주세요'); return; }
      var pwhy = App.pauseWhy || 'hosp';
      Sync.send({ k: 'config', v: { pause: { on: true, from: pf, to: pt, why: pwhy } } });
      App.pauseFrom = null; App.pauseTo = null; App.pauseWhy = '';
      toast(pauseWhyLabel(pwhy) + ' 기간으로 저장했어요 — 그동안은 놓친 약·알림에서 빼 드려요', 4500);
      render();
      return;
    }
    if (a === 'pause-off') {
      Sync.send({ k: 'config', v: { pause: { on: false, from: '', to: '', why: '' } } });
      App.pauseFrom = null; App.pauseTo = null; App.pauseWhy = '';
      toast('쉬는 기간을 끝냈어요 — 오늘부터 다시 기록해 주세요');
      render();
      return;
    }
    if (a === 'newroom') {
      if (!consentOk('')) {
        App.consentFrom = 'new';
        App.consentChk = { a: false, b: false };
        App.consentOpen = true;
        /* v7.0.3 P2(e) 주소에 남겨 새로고침해도 동의 화면 유지 · 뒤로 가기로 닫힘 */
        try { if (new URLSearchParams(location.search).get('start') !== 'new') history.pushState(null, '', location.pathname + '?start=new'); } catch (e) {}
        render();
        return;
      }
      if (!Auth.isLoggedIn()) { authSheetOpen({ next: 'newroom' }); return; }   /* v7.2 새 방 만들기는 보호자 로그인 필수 */
      createRoom();
      return;
    }
    if (a === 'open-last') {
      var lu = lastRoomUrl();
      /* v7.0.8 이 기기에 남지 않은 방(사라졌거나 다른 폰에서만 연 방)으로 보내지 않습니다 */
      if (lu && roomOpenable(roomOfUrl(lu))) { location.href = location.pathname + lu; return; }
      if (lu) {
        lsDel(LAST_ROOM);
        toast('이 기기에 남아 있지 않은 방이에요 — 체험해 보거나 새로 시작해 주세요', 4000);
      }
      render();
      window.scrollTo({ top: 0 });
      return;
    }
    if (a === 'open-room') {
      /* v6.3 방이 2개 이상인 폰에서 방을 바꿀 때는 한 번 확인합니다 */
      if (v !== Sync.room && myRooms().length >= 2) {
        var tgt = myRooms().filter(function (r) { return r.id === v; })[0];
        App.roomAsk = { id: v, elder: (tgt && tgt.elder) || '' };
        renderRoomsSheet();
        return;
      }
      /* v6.3 약국이 만든 방 — 이 기기에 열쇠가 남아 있으면 먼저 지우고, 열쇠 없는 발급 기록으로 안내합니다.
         (v6.2까지 저장해 둔 phissued 에는 열쇠가 들어 있었습니다) */
      var phRec = lsGet('ansim:phissued:' + v);
      var famOpened = !!lsGet('ansim:consent:room:' + v);
      if (phRec && !famOpened) {
        var phOld = null;
        try { phOld = JSON.parse(phRec); } catch (e) {}
        phEraseKeys(v);
        if (phOld) phRemember({ room: v, name: phOld.name, tel: phOld.tel, elder: phOld.elder, at: phOld.at });
      }
      var phIdx = phIndex().filter(function (r) { return r.room === v; })[0];
      if (!famOpened && (phIdx || (App.phDone && App.phDone.room === v))) {
        if (!(App.phDone && App.phDone.room === v)) {
          App.phDone = { room: v, elder: (phIdx && phIdx.elder) || '', name: (phIdx && phIdx.name) || '', tel: (phIdx && phIdx.tel) || '', at: (phIdx && phIdx.at) || 0, keysGone: true };
        }
        App.pharm = true; App.room = '';
        render();
        window.scrollTo({ top: 0 });
        return;
      }
      var rk = lsGet('ansim:ktoken:' + v) || '';
      location.href = location.pathname + '?room=' + encodeURIComponent(v) + (rk ? '#k=' + encodeURIComponent(rk) : '');
      return;
    }
    if (a === 'room-forget') {
      var fwd = myRooms().filter(function (r) { return r.id === v; })[0];
      /* v6.5 아직 못 보낸 기록이 있으면 함께 사라진다고 먼저 알립니다 */
      var unsent = 0;
      ['ansim:queue:' + v, 'ansim:failed:' + v].forEach(function (kq) {
        try { var aq = JSON.parse(lsGet(kq) || '[]'); if (Array.isArray(aq)) unsent += aq.length; } catch (eq) {}
      });
      if (v === Sync.room) unsent = Math.max(unsent, Sync.pendingCount() + Sync.failedCount());
      askConfirm('이 기기 목록에서 "' + (fwd && fwd.elder ? fwd.elder + ' 어르신' : v) + '" 방을 지울까요?\n서버 기록은 남고, 다시 링크로 열 수 있어요.' +
        (unsent ? '\n\n⚠️ 아직 가족에게 보내지 못한 기록 ' + unsent + '건도 함께 사라져요.' : ''), '이 기기에서 지우기', function () { roomForgetDo(v); }, { danger: true });
      return;
    }
    function roomForgetDo(v) {
      ['ansimping:' + v, 'ansim:queue:' + v, 'ansim:failed:' + v, 'ansim:cursor:' + v, 'ansim:ktoken:' + v, 'ansim:bio:' + v, 'ansim:unlocked:' + v, 'ansim:consent:room:' + v, 'ansim:big:' + v, 'ansim:ob:' + v, 'ansim:phissued:' + v, 'ansim:phnote:' + v, 'ansim:viewonly:' + v].forEach(lsDel);   /* v6.1 보기 전용 표시도 함께 지워 다시 열면 새로 시작 */
      var lr = lsGet(LAST_ROOM) || '';
      if (lr.indexOf(v) >= 0) lsDel(LAST_ROOM);
      if (!document.getElementById('sheet').hidden) { renderRoomsSheet(); return; }
      render();
      return;
    }
    if (a === 'phnote-off') { lsSet(devKey('phnote'), '1'); render(); return; }
    if (a === 'rooms') { renderRoomsSheet(); return; }
    if (a === 'switch-cancel') { App.roomAsk = null; renderRoomsSheet(); return; }
    if (a === 'target-ok') { clearSwitchInfo(); render(); return; }
    if (a === 'switch-go') {
      App.roomAsk = null;
      if (!v || v === Sync.room) { renderRoomsSheet(); return; }
      var swTo = myRooms().filter(function (r) { return r.id === v; })[0] || {};
      try { sessionStorage.setItem('ansim:switched:' + v, JSON.stringify({ elder: swTo.elder || '', at: Date.now() })); } catch (e) {}
      var swKey2 = lsGet('ansim:ktoken:' + v) || '';
      location.href = location.pathname + '?room=' + encodeURIComponent(v) + (swKey2 ? '#k=' + encodeURIComponent(swKey2) : '');
      return;
    }
    if (a === 'open-browser') {
      /* v4.9 인앱 브라우저 → 크롬/사파리. 열쇠는 이 기기의 localStorage에 있으므로,
         주소에 열쇠를 붙여 새 브라우저에서도 같은 화면이 열리게 합니다.
         v7.2 카카오톡은 openExternal 스킴으로 바로 바깥 브라우저를 부릅니다. */
      var bUrl = location.origin + location.pathname + (Sync.room ? '?room=' + encodeURIComponent(Sync.room) : '') +
        ((App.k || storedToken()) ? '#k=' + encodeURIComponent(App.k || storedToken()) : '');
      if (/KAKAOTALK/i.test(navigator.userAgent)) {
        try { location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(bUrl); return; } catch (eKt) {}
      }
      if (/Android/i.test(navigator.userAgent)) {
        try {
          location.href = 'intent://' + bUrl.replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=com.android.chrome;end';
          return;
        } catch (e) {}
      }
      copyText(bUrl).then(function (ok) {
        toast(ok ? '주소를 복사했어요 — 크롬/사파리를 열어 주소창에 붙여넣어 주세요' : '크롬·사파리를 열고 이 화면 주소를 붙여넣어 주세요', 6000);
      });
      return;
    }
    if (a === 'share-link') {
      if (regGuard()) return;
      var shRole = v === 'senior' ? 'senior' : v === 'family' ? 'family' : 'caregiver';
      var shLink = linkFor(shRole, st);
      /* v7.0.3 P1-4 — 첫 줄은 '누가 왜' 보냈는지. 가족·요양보호사 링크는 /invite/ 경유(카톡 미리보기 전용 OG),
         어르신 링크는 그대로 둡니다(어르신 링크·마스킹 흐름 유지) */
      var shMsg = shRole === 'senior'
        ? '[안심핑] ' + (st.cfg.elder ? whoOf(st) + ' ' : '') + '약 확인 링크예요.\n' + shLink
        : '[안심핑] 가족이 ' + whoOf(st) + ' 약 확인을 요청했어요\n' + inviteLink(shLink);
      shareText(shMsg, '링크를 복사했어요 — 카톡에 붙여넣어 보내 주세요');
      if (shRole === 'caregiver') lsSet(devKey('obshare'), '1');
      /* v7.0.5 마법사에서 실제로 보냈으면 '첫 할 일' 카드를 닫습니다(같은 안내가 두 번 보이지 않게) */
      if (App.wiz) { App.wiz.shared = true; lsSet(devKey('obshare'), '1'); }
      if (shRole === 'caregiver' || shRole === 'family') { try { render(); } catch (e) {} }
      return;
    }
    if (a === 'rc-open') { openRecovery(t.getAttribute('data-inp') || 'rcCode'); return; }
    if (a === 'big-toggle') {
      var bigOn = !bigText();
      lsSet(devKey('big'), bigOn ? '1' : '0');
      render();
      if (!document.getElementById('sheet').hidden) { try { renderSelfcareSheet(); } catch (e) {} }
      toast(bigOn ? '글씨를 크게 보여 드려요' : '글씨 크기를 원래대로 했어요');
      return;
    }
    if (a === 'fx-toggle') {
      var fxNow = !fxOn();
      lsSet('ansim:fx', fxNow ? '1' : '0');
      fx(true);
      render();
      refreshSrSheet();
      toast(fxNow ? '진동·소리로 알려 드려요' : '진동·소리를 껐어요');
      return;
    }
    if (a === 'ob-off') { obSet('off'); render(); return; }
    /* v7.0.2 첫 할 일 → 설정의 가족 링크 백업으로 (펼쳐서 이동) */
    if (a === 'famtip-go') {
      App.tab = 'settings';
      App.cfgDraft = clone(st.cfg);
      App.cfgSig = JSON.stringify(st.cfg || {});
      App.cfgInputs = {};
      App.setOpen = App.setOpen || {}; App.setOpen.backup = true;
      render();
      var fb = document.getElementById('set-backup');
      if (fb) { try { fb.scrollIntoView({ behavior: 'auto', block: 'start' }); } catch (e) { fb.scrollIntoView(); } }
      return;
    }
    /* v6.8.2 안드로이드가 설치 창을 열 수 있으면 [방법 보기] 대신 바로 설치 창 (아래 a2hs-go로 넘김) */
    if (a === 'ob-home' && App.bip && !App.ios) a = 'a2hs-go';
    if (a === 'ob-home') {
      /* 안내만 열고 '추가했어요'로 체크하지 않습니다 — 체크는 실제 설치(obHomeDone)로만 */
      /* v6.5 자녀 1-2 '내 폰' 안내이므로 자녀 탭으로 열고 홈 화면 추가 안내로 바로 이동 */
      App.shareTab = 'family';
      openSheet();
      try { var shg = document.querySelector('#sheet .sh-guide'); if (shg) shg.scrollIntoView({ block: 'start' }); } catch (eG) {}
      return;
    }
    if (a === 'ph-create') { phCreate(); return; }
    if (a === 'ph-slot') {
      collectPhForm();
      var psid = /^(am|lunch|dinner|bed)$/.test(String(v || '')) ? String(v) : '';
      if (!psid) return;
      App.phForm.slots[psid] = !App.phForm.slots[psid];
      render();
      return;
    }
    if (a === 'ph-total') {
      collectPhForm();
      App.phForm.total = String(clampInt(clampInt(App.phForm.total, 1, 999, 60) + (Number(v) || 0) * 10, 1, 999, 60));
      render();
      return;
    }
    if (a === 'ph-preset') {
      var pcEl = document.getElementById('phgCaution');
      var curC = pcEl ? pcEl.value : '';
      if (curC.indexOf(v) >= 0) { toast('이미 적혀 있어요'); return; }
      var nextC = (curC.trim() ? curC.trim().replace(/[\s,.]+$/, '') + ' · ' : '') + v;
      if (pcEl) pcEl.value = nextC.slice(0, 160);
      if (App.phForm) App.phForm.caution = nextC.slice(0, 160);
      return;
    }
    if (a === 'ph-retry') {
      if (!App.phDone || App.phDone.busy) return;
      App.phDone.busy = true; App.phDone.ok = null;
      render();
      publishRoom(App.phDone.room, App.phDone.ops, App.phDone.tokens).then(function (res) {
        if (!App.phDone) return;
        App.phDone.ok = res.ok; App.phDone.via = res.via; App.phDone.busy = false;
        phEraseKeys(App.phDone.room);
        render();
        toast(res.ok ? '서버에 올렸어요 — 가족 링크가 이제 열립니다' : '아직 올리지 못했어요 — 인터넷 연결을 확인해 주세요', 4000);
      });
      return;
    }
    if (a === 'ph-issued-del') {
      phIndexDel(String(v || ''));
      App.phDone = null;
      toast('발급 기록을 지웠어요');
      render();
      return;
    }
    if (a === 'ph-copy' || a === 'ph-share') {
      if (!App.phDone) return;
      var L2 = phLinks();
      var pick = v === 'care' ? L2.care : L2.fam;
      if (a === 'ph-copy') {
        copyText(pick).then(function (ok) {
          toast(ok ? (v === 'care' ? '요양보호사 링크를 복사했어요' : '가족 링크를 복사했어요') : '복사하지 못했어요');
        });
      } else {
        shareText('[안심핑] ' + (App.phDone.elder || '어르신') + ' 약 확인 링크예요.\n' + pick, '링크를 복사했어요 — 카톡에 붙여넣어 보내 주세요');
      }
      return;
    }
    if (a === 'ph-print' || a === 'ph-print-care') {
      if (!App.phDone) return;
      var L3 = phLinks();
      var pr = a === 'ph-print-care'
        ? 'print-kit.html?room=' + encodeURIComponent(App.phDone.room) + '&role=caregiver' +
          '&name=' + encodeURIComponent(App.phDone.name || '') + '&tel=' + encodeURIComponent(App.phDone.tel || '') + '#k=' + encodeURIComponent(App.phDone.c)
        : L3.print;
      window.open(pr, '_blank', 'noopener');
      /* v6.3 인쇄를 열었으면 이 기기 저장소의 열쇠는 바로 지웁니다 (창 안 메모리로는 계속 다시 열 수 있음) */
      phEraseKeys(App.phDone.room);
      render();
      return;
    }
    if (a === 'ph-new') {
      App.phDone = null; App.phForm = null; App.pharm = true;
      try {
        var pu = new URL(location.href);
        pu.search = '?mode=pharmacy';
        pu.hash = '';
        history.replaceState(null, '', pu.pathname + pu.search);
      } catch (e) {}
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (a === 'retry-now') {
      Sync.probeState = '';
      Sync.tokenMismatch = false;
      /* v6.5 결과를 알려 줍니다 — 끊겨 있으면 바로, 아니면 보내 본 뒤 */
      if (!navigator.onLine) { toast('인터넷이 아직 끊겨 있어요 — 연결되면 자동으로 보내 드려요', 3600); return; }
      Sync.settled = false;
      var qBefore = Sync.pendingCount();
      toast('다시 연결해 볼게요');
      Sync.startCloud().then(function () { Sync.settled = true; Sync.changed(); return Sync.flush(); }).then(function () {
        if (!qBefore) return;
        var qAfter = Sync.pendingCount();
        if (qAfter) toast('아직 서버에 닿지 않아요 — ' + qAfter + '건은 이 폰에 있고, 자동으로 다시 보내 드려요', 4200);
      }).catch(function () {});
      render();
      return;
    }
    if (a === 'sw-refresh') { location.reload(); return; }
    if (a === 'sw-off') { App.swOff = true; render(); return; }
    if (a === 'inapp-off') { App.inAppOff = true; render(); return; }
    if (a === 'a2hs-off') {
      lsSet('ansim:a2hs:off', String(Date.now()));
      toast('닫았어요 — 2주 뒤에 다시 알려 드려요');
      render();
      return;
    }
    if (a === 'a2hs-go') {
      if (App.bip && !App.ios) {
        var bipEv = App.bip;
        App.bip = null;
        try {
          bipEv.prompt();
          var bipRes = await bipEv.userChoice;
          /* v6.8.1 [설치]를 눌러도 폰에서 설치가 실패할 수 있습니다('웹 앱을 설치할 수 없음').
             그래서 '설치 끝'은 appinstalled 신호(실제 설치 완료)로만 기억하고, 여기선 이번에 연 동안만 숨깁니다 */
          if (bipRes && bipRes.outcome === 'accepted') {
            App.a2hsPending = true;
            toast('설치 중이에요 — 홈 화면에 안심핑 아이콘이 생기면 그걸로 열어 주세요', 6000);
          }
        } catch (eBip) {}
        render();
        return;
      }
      if (App.ios) { openPushGuide(); return; }
      /* v6.8.2 실기기(갤럭시·삼성 인터넷) 확인: 주소창 오른쪽 설치 아이콘이 가장 빠르고, 메뉴는 오른쪽 아래 ⋮ */
      toast(/SamsungBrowser/i.test(navigator.userAgent || '')
        ? '주소창 오른쪽 설치 아이콘(⬇)을 누르세요 · 없으면 아래 ⋮ → 현재 페이지 추가 → 홈 화면'
        : '오른쪽 위 ⋮ → 홈 화면에 추가 (또는 앱 설치)', 7000);
      return;
    }
    if (a === 'skew-off') { App.skewOff = true; render(); return; }
    if (a === 'stale-off') { App.staleOff = true; render(); return; }
    if (a === 'keep-alive') {
      /* v4.7 방 정리 예정 — 한 번 저장하면 180일 기한이 새로 시작됩니다 */
      Sync.send({ k: 'config', v: clone(st.cfg), by: roleNow(st) });
      toast('이 방을 계속 보관할게요 — 오늘 날짜로 저장했어요');
      render();
      return;
    }
    if (a === 'demo-role') {
      if (Sync.room !== DEMO_ROOM) return;
      if (v !== 'family' && v !== 'caregiver' && v !== 'senior') return;
      App.mode = v;
      App.tab = 'today';
      App.viewDay = dayKey();
      App.cfgDraft = null;
      App.sr = null;
      App.srStats = null;
      App.k = '';
      App.entryMode = true;
      try {
        var ud = new URL(location.href);
        ud.hash = '';
        ud.searchParams.set('mode', v);
        history.replaceState(null, '', ud.pathname + '?' + ud.searchParams.toString());
      } catch (e) {}
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      toast(v === 'senior' ? '어르신 화면 — 큰 버튼 하나' : v === 'caregiver' ? '요양보호사 화면 — 약 체크 2초' : '자녀 화면 — 확인과 설정');
      return;
    }
    if (a === 'demo-banner-off') { App.demoBannerOff = true; render(); return; }
    if (a === 'copy-family') {
      if (regGuard()) return;
      var okFam = await copyText(linkFor('family', st));
      toast(okFam ? '가족 링크를 복사했어요 — 카톡 나에게 보내기로 보관하세요' : '복사하지 못했어요');
      return;
    }
    if (a === 'rc-copy') {
      var rcTxt = recoveryCode(st);
      if (!rcTxt) { toast('이 방에는 아직 가족 링크가 없어요'); return; }
      copyText(rcTxt).then(function (ok) { toast(ok ? '복구 코드를 복사했어요 — 종이·메모에 보관하세요' : '복사하지 못했어요'); });
      return;
    }
    if (a === 'newroom-tip-off') {
      /* v6.7.1 [닫기] 한 번이면 바로 접힌 한 줄로 — 예전엔 첫 탭이 '보관하셨나요?' 되묻기로만 쓰여
         두 번 눌러야 접혔습니다(안내문·리포트와 어긋남). 되묻기는 접힌 한 줄에서 합니다. */
      App.nrTipArm = 0;
      lsSet('ansim:newroom:' + Sync.room, 'min'); render(); return;
    }
    if (a === 'room-retry') {
      if (App.roomRetrying) return;
      App.roomRetrying = true;
      toast('서버에 등록하는 중이에요…', 2000);
      (async function () {
        try {
          if (Sync.apiMode !== 'rpc' || !Sync.roomExists) await Sync.probeSupa();
          if (Sync.apiMode === 'rpc' && !Sync.roomExists) await Sync.bootstrap();
        } catch (eR) {}
        App.roomRetrying = false;
        /* v6.8.3 등록 전에 쌓인 '저장 대기'도 바로 보냄 (다음 동기화까지 '저장 대기'로 남던 것) */
        if (Sync.roomExists && Sync.queue && Sync.queue.size) { try { await Sync.flush(); } catch (eF) {} }
        if (Sync.roomExists) { if (!Sync.queue.size) Sync.setStatus('live'); toast('✅ 서버에 등록됐어요 — 이제 링크를 보내도 돼요', 3500); }
        else toast(navigator.onLine ? '아직 등록하지 못했어요. 잠시 뒤 다시 눌러 주세요' : '인터넷이 끊겨 있어요. 연결되면 다시 눌러 주세요', 4000);
        render();
      })();
      return;
    }
    if (a === 'newroom-tip-show') { App.nrTipArm = 0; lsSet('ansim:newroom:' + Sync.room, '1'); render(); return; }
    if (a === 'newroom-tip-done') { App.nrTipArm = 0; lsDel('ansim:newroom:' + Sync.room); toast('보관하셨군요. 설정 → 링크·보안에서 언제든 다시 볼 수 있어요'); render(); return; }
    if (a === 'cs-ok') {
      if (!(App.consentChk.a && App.consentChk.b)) return;
      if (!App.room) {
        App.consentOpen = false;
        App.consentFrom = '';
        if (!Auth.isLoggedIn()) { authSheetOpen({ next: 'newroom' }); return; }   /* v7.2 동의 다음은 로그인 → 새 방 */
        createRoom();
        return;
      }
      recordConsent(st, viewOnly(st) ? { by: 'link' } : null);
      App.consentOpen = false;
      App.consentFrom = '';
      render();
      return;
    }
    /* ---------------- v7.2 보호자 로그인·계정 동작 ---------------- */
    if (a === 'auth-open') { authSheetOpen({ next: '' }); return; }
    if (a === 'auth-ext') { openExternalBrowser(location.origin + location.pathname + '?login=1'); return; }
    if (a === 'auth-try-inapp') { App.authTryInApp = true; renderAuthSheet(); return; }
    if (a === 'auth-email-tab') {
      if (!App.authConsent) { authSheetSetMsg('아래 동의에 체크해 주세요.'); return; }
      authSheetCollect();
      if (App.authSheet) { App.authSheet.tab = 'email'; App.authSheet.msg = ''; }
      renderAuthSheet();
      return;
    }
    if (a === 'auth-kakao') {
      if (!App.authConsent) { authSheetSetMsg('아래 동의에 체크해 주세요.'); return; }
      if (App.authSheet && App.authSheet.busy) return;
      var nxk = authNextUrl((App.authSheet && App.authSheet.next) || '', (App.authSheet && App.authSheet.room) || '');
      if (App.authSheet) App.authSheet.busy = true;
      authSheetSetMsg('카카오 로그인 화면으로 이동해요…');
      Auth.startKakao(nxk).then(function (okS) { if (!okS && App.authSheet) { App.authSheet.busy = false; renderAuthSheet(); } });
      return;
    }
    if (a === 'auth-email-go') {
      if (!App.authConsent) { authSheetSetMsg('아래 동의에 체크해 주세요.'); return; }
      if (App.authSheet && App.authSheet.busy) return;
      var ae = document.getElementById('authEmail'), ap = document.getElementById('authPw');
      var em = String((ae && ae.value) || '').trim(), pw = String((ap && ap.value) || '');
      if (App.authSheet) { App.authSheet.busy = true; App.authSheet.email = em; App.authSheet.msg = '확인하는 중…'; }
      renderAuthSheet();
      Auth.signInEmail(em, pw).then(function (r) {
        if (!App.authSheet) return;
        App.authSheet.busy = false;
        if (r && r.ok) { authAfterLogin(); return; }
        App.authSheet.tab = 'email';
        App.authSheet.msg = (r && r.msg) || '로그인하지 못했어요.';
        renderAuthSheet();
      });
      return;
    }
    if (a === 'auth-claim') { doClaimRoom(Sync.room); return; }
    if (a === 'auth-logout') { doLogout(); return; }
    if (a === 'auth-unclaim') {
      askConfirm('이 방에서 내 계정 연결을 해제할까요?\n방과 기록, 가족 링크는 그대로 남아요.', '연결 해제', function () { doUnclaim(Sync.room); });
      return;
    }
    if (a === 'acct-delete') { openDeleteSheet(); return; }
    if (a === 'acct-del-next') {
      if (!App.delSheet) return;
      var rd1 = document.getElementById('acctRoomsDel'), rd2 = document.getElementById('acctRoomsDet');
      App.delSheet.choice = (rd2 && rd2.checked) ? 'detach' : (rd1 && rd1.checked ? 'delete' : App.delSheet.choice);
      App.delSheet.step = 2; App.delSheet.msg = '';
      renderDeleteSheet();
      return;
    }
    if (a === 'acct-del-back') { if (App.delSheet) { App.delSheet.step = 1; App.delSheet.msg = ''; renderDeleteSheet(); } return; }
    if (a === 'acct-del-go') { doAccountDelete(); return; }
    if (a === 'open-acct-room') {
      if (!v) return;
      location.href = location.pathname + '?room=' + encodeURIComponent(v);
      return;
    }
    /* v7.0 보기 전용 — 화면을 막지 않는 아래 띠의 [확인했어요] */
    if (a === 'vbar-ok') {
      recordConsent(st, { by: 'link' });
      toast('확인했어요 — 가족끼리만 봐 주세요');
      render();
      return;
    }
    /* v7.0 요양보호사 — 첫 체크 때 뜨는 동의 시트 */
    if (a === 'cgcs-ok') {
      if (!(App.consentChk.a && App.consentChk.b)) return;
      recordConsent(st, { by: 'self' });
      var pend = App.csPending;
      App.csSheet = false; App.csPending = null;
      render();
      /* 누르려던 그 칸을 바로 이어서 누릅니다 (다시 누를 필요 없게) */
      if (pend) {
        setTimeout(function () {
          var sel = '[data-a="' + pend.a + '"]' + (pend.v != null ? '[data-v="' + String(pend.v).replace(/"/g, '') + '"]' : '');
          var el = document.querySelector('#app ' + sel);
          if (el) el.click();
        }, 30);
      }
      return;
    }
    if (a === 'cgcs-cancel') { App.csSheet = false; App.csPending = null; render(); return; }
    /* v7.0.2 한 줄 안내의 [자세히] — 같은 문구를 시트로 (체크를 막지 않음) */
    if (a === 'cgcs-more') { App.csPending = null; App.csSheet = true; App.consentChk = { a: false, b: false }; render(); return; }
    /* v7.0 어르신 본인 — 큰 글씨 한 문장 동의 */
    if (a === 'srcs-yes') {
      recordConsent(st, { by: 'self', share: true });
      lsDel(devKey('srcsno'));
      say('고맙습니다. 가족과 함께 볼게요.');
      render();
      return;
    }
    if (a === 'srcs-no') {
      /* 간단 버전 — 기록은 지금처럼 가족에게 보이고, 가족 화면에 '다시 여쭤봐 주세요'를 띄웁니다 */
      recordConsent(st, { by: 'self', share: false });
      lsSet(devKey('srcsno'), dayKey());
      say('알겠어요. 가족에게 다시 여쭤봐 달라고 알릴게요.');
      toast('가족에게 "어르신께 다시 여쭤봐 주세요"라고 알렸어요', 4500);
      render();
      return;
    }
    if (a === 'srcs-more') { App.srcsMore = !App.srcsMore; render(); return; }
    if (a === 'srcs-say') { srConsentSay(true); return; }
    if (a === 'cs-more') { App.csMore = !App.csMore; render(); return; }
    if (a === 'cs-cancel') {
      if (App.consentFrom !== 'view') return;
      App.consentOpen = false;
      App.consentFrom = '';
      render();
      return;
    }
    if (a === 'consent-view') {
      App.consentChk = { a: true, b: true };
      App.consentFrom = 'view';
      App.consentOpen = true;
      render();
      return;
    }
    if (a === 'consent-withdraw') {
      /* v4.7 동의 철회 — 기록을 지우고 철회 기록을 남깁니다 */
      var wRole = roleNow(st);
      askConfirm('동의를 철회하고 이 방의 기록을 모두 지울까요?\n되돌릴 수 없어요.', '다음', function () {
        askConfirm('정말 철회합니다.\n먼저 [내 기록 백업]으로 내려받으셨나요?', '철회하고 지우기', function () {
          Sync.purge().then(function () {
            if (Sync.room !== DEMO_ROOM) Sync.send(consentOp(wRole, { withdrawn: true }));
            lsDel(CONSENT_KEY);
            lsDel(CONSENT_ROOM + Sync.room);
            toast('동의를 철회했어요 — 이 방의 기록을 지웠습니다');
            render();
          });
        }, { danger: true });
      }, { danger: true });
      return;
    }
    if (a === 'share') { openSheet(); return; }
    if (a === 'token-issue') {
      var tkI = ensureTokens(st);
      toast(tkI ? '역할별 전용 링크를 만들었어요' : '데모 방은 방 번호 링크를 씁니다');
      render();
      return;
    }
    if (a === 'token-only') {
      var cvT = clone(st.cfg);
      cvT.tokenOnly = !cvT.tokenOnly;
      cvT.tokens = tokensOf(st);
      /* 이 기기가 지금 ?mode= 로 열려 있다면, 켜는 순간 자기가 잠기지 않게 전용 열쇠를 이 기기에 붙입니다 */
      if (cvT.tokenOnly && !App.k) {
        var tkHere = tokenFor(st, App.mode);
        if (tkHere) { App.k = tkHere; App.entryMode = false; storeToken(tkHere); }
      }
      rewriteUrl(false);
      App.cfgDraft = clone(cvT);
      App.cfgSig = JSON.stringify(cvT);
      Sync.send({ k: 'config', v: cvT });
      toast(cvT.tokenOnly ? '이제 전용 링크로만 열려요 — 예전 ?mode= 링크는 끊깁니다' : '예전 ?mode= 링크도 다시 열려요');
      render();
      return;
    }
    if (a === 'close-sheet') { closeSheet(); return; }
    if (a === 'sh-tab') { App.shareTab = v; renderShareSheet(); return; }
    if (a === 'token-reissue-c') {
      /* v3.6 요양보호사 교체 — 새 열쇠를 만들면 예전 요양보호사 링크는 바로 끊깁니다 */
      if (roleNow(st) !== 'family' || viewOnly(st)) { toast('가족(방 주인) 화면에서만 바꿀 수 있어요'); return; }
      /* v6.5 자녀 4-7 가족 링크 재발급처럼 한 번 더 눌러 확인 */
      if (!(App.cReissueArm && Date.now() - App.cReissueArm < 6000)) {
        App.cReissueArm = Date.now();
        if (!document.getElementById('sheet').hidden) { App.shareTab = 'caregiver'; renderShareSheet(); } else render();
        toast('한 번 더 누르면 지금 요양보호사 링크가 끊겨요', 4000);
        return;
      }
      App.cReissueArm = 0;
      /* v6.5 자녀 7-1 오프라인이면 서버 열쇠가 안 바뀌어 예전 링크가 계속 열립니다 — 가족 재발급과 같은 확인 */
      if (Sync.adapter !== 'supabase' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        toast('인터넷에 연결된 뒤 다시 눌러 주세요 — 지금 요양보호사 링크는 그대로 열려요', 4500);
        if (!document.getElementById('sheet').hidden) renderShareSheet(); else render();
        return;
      }
      var tkOld = tokensOf(st);
      var tkOldC = tkOld.c;
      /* v6.5 보기 열쇠(v)를 빼먹으면 보기 링크가 가족 열쇠로 대체되던 문제 — v 를 그대로 둡니다 */
      var tkNew = { s: tkOld.s || randToken(10), c: randToken(10), f: tkOld.f || randToken(10), v: tkOld.v || randToken(10) };
      var sentC = Sync.send({ k: 'config', v: { tokens: tkNew } });
      if (App.st && App.st.cfg) App.st.cfg.tokens = tkNew;
      if (App.k && App.k === tkOldC) {
        App.k = tkNew.c;
        storeToken(tkNew.c);
      }
      /* v6.5 자녀 10-12 새 링크를 바로 보낼 수 있게 공유 시트(요양보호사 탭)를 엽니다 */
      App.shareTab = 'caregiver';
      if (document.getElementById('sheet').hidden) openSheet(); else renderShareSheet();
      toast('요양보호사 링크를 새로 만들었어요 — 새 링크를 보내 주세요. 예전 링크는 열리지 않아요', 4500);
      /* v4.8 서버 열쇠가 실제로 바뀌었는지 새 열쇠로 확인 — 안 바뀌었으면 예전 열쇠로 되돌려
         '화면은 바뀌었는데 서버는 그대로'(예전 링크가 계속 열리고 새 링크는 막힘)를 막습니다 */
      Promise.resolve(sentC).then(async function (pushedC) {
        if (!pushedC || Sync.apiMode !== 'rpc') return;
        var mC = await serverRoleOf(tkNew.c);
        if (mC === null || mC === 'caregiver') return;
        await restoreTokens(tkOld);
        if (App.k === tkNew.c) { App.k = tkOldC; storeToken(tkOldC); }
        renderShareSheet();
        toast('서버에서 링크가 바뀌지 않았어요 — 폰 날짜·시각을 확인하고 다시 눌러 주세요 (예전 링크는 그대로예요)', 6000);
      });
      return;
    }
    if (a === 'token-reissue-v') {
      /* v7.0 보기 링크 회수 — v 열쇠만 새로 (어르신·요양보호사·가족 링크는 그대로). 예전 보기 링크는 서버가 바로 거절합니다 */
      if (roleNow(st) !== 'family' || viewOnly(st)) { toast('가족(방 주인) 화면에서만 바꿀 수 있어요'); return; }
      if (!(App.vReissueArm && Date.now() - App.vReissueArm < 6000)) {
        App.vReissueArm = Date.now();
        render();
        toast('한 번 더 누르면 지금 보기 링크가 끊겨요', 4000);
        return;
      }
      App.vReissueArm = 0;
      if (Sync.adapter !== 'supabase' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        toast('인터넷에 연결된 뒤 다시 눌러 주세요 — 지금 보기 링크는 그대로 열려요', 4500);
        render();
        return;
      }
      var tkOldV = tokensOf(st);
      if (!(tkOldV.s && tkOldV.c && tkOldV.f) || [tkOldV.s, tkOldV.c, tkOldV.f].indexOf('~') >= 0) { toast('가족(방 주인) 화면에서만 바꿀 수 있어요'); return; }
      var tkNewV = { s: tkOldV.s, c: tkOldV.c, f: tkOldV.f, v: randToken(10) };
      var sentV = Sync.send({ k: 'config', v: { tokens: tkNewV } });
      if (App.st && App.st.cfg) App.st.cfg.tokens = tkNewV;
      render();
      toast('보기 링크를 새로 만들었어요 — 예전 보기 링크는 열리지 않아요. 계속 볼 분께는 [보기 전용 링크 보내기]로 다시 보내 주세요', 6000);
      Promise.resolve(sentV).then(async function (pushedV) {
        if (!pushedV || Sync.apiMode !== 'rpc') return;
        var mV = await serverRoleOf(tkNewV.v);
        if (mV === null || mV === 'view') return;
        await restoreTokens(tkOldV);
        render();
        toast('서버에서 보기 링크가 바뀌지 않았어요 — 폰 날짜·시각을 확인하고 다시 눌러 주세요 (예전 링크는 그대로예요)', 6000);
      });
      return;
    }
    if (a === 'token-reissue-s') {
      /* v6.5 자녀 4-14 어르신 폰을 잃어버렸을 때 어르신 링크도 끊을 수 있게 (요양보호사 재발급과 같은 순서) */
      if (roleNow(st) !== 'family' || viewOnly(st)) { toast('가족(방 주인) 화면에서만 바꿀 수 있어요'); return; }
      if (!(App.sReissueArm && Date.now() - App.sReissueArm < 6000)) {
        App.sReissueArm = Date.now();
        App.shareTab = 'senior';
        if (!document.getElementById('sheet').hidden) renderShareSheet(); else openSheet();
        toast('한 번 더 누르면 지금 어르신 링크가 끊겨요', 4000);
        return;
      }
      App.sReissueArm = 0;
      if (Sync.adapter !== 'supabase' || navigator.onLine === false) {
        toast('인터넷에 연결된 뒤 다시 눌러 주세요 — 지금 어르신 링크는 그대로 열려요', 4500);
        renderShareSheet();
        return;
      }
      var tkOldS = tokensOf(st);
      var tkNewS = { s: randToken(10), c: tkOldS.c || randToken(10), f: tkOldS.f || randToken(10), v: tkOldS.v || randToken(10) };
      var sentS = Sync.send({ k: 'config', v: { tokens: tkNewS } });
      if (App.st && App.st.cfg) App.st.cfg.tokens = tkNewS;
      App.shareTab = 'senior';
      if (document.getElementById('sheet').hidden) openSheet(); else renderShareSheet();
      toast('어르신 링크를 새로 만들었어요 — 어르신 폰에서 새 링크를 열어 주세요. 예전 링크는 열리지 않아요', 5000);
      Promise.resolve(sentS).then(async function (pushedS) {
        if (!pushedS || Sync.apiMode !== 'rpc') return;
        var mS = await serverRoleOf(tkNewS.s);
        if (mS === null || mS === 'senior') return;
        await restoreTokens(tkOldS);
        renderShareSheet();
        toast('서버에서 링크가 바뀌지 않았어요 — 폰 날짜·시각을 확인하고 다시 눌러 주세요 (예전 링크는 그대로예요)', 6000);
      });
      return;
    }
    if (a === 'token-reissue-f') {
      /* v4.6 가족(방 주인) 링크 재발급 — 두 번 눌러 확인.
         서버에는 '예전 가족 열쇠'로 먼저 보내야 하므로, 서버가 받은 것을 확인한 뒤에만 이 기기 열쇠를 바꿉니다. */
      if (!(App.fReissueArm && Date.now() - App.fReissueArm < 6000)) {
        App.fReissueArm = Date.now();
        renderShareSheet();
        return;
      }
      App.fReissueArm = 0;
      if (App.fReissueBusy) return;
      var tkF = tokensOf(st);
      if (!(tkF.s && tkF.c && tkF.f) || roleNow(st) !== 'family') { toast('가족(방 주인) 화면에서만 바꿀 수 있어요'); return; }
      if (Sync.adapter !== 'supabase') { toast('인터넷에 연결된 뒤 다시 눌러 주세요 — 가족 링크는 그대로예요'); renderShareSheet(); return; }
      var tkFNew = { s: tkF.s, c: tkF.c, f: randToken(10), v: tkF.v || randToken(10) };
      var opF = { id: 'cfg-f-' + uid(), t: Date.now(), k: 'config', v: { tokens: tkFNew } };
      App.fReissueBusy = true;
      (async function () {
        var okF = false;
        /* SQL 전(테이블 경로)은 기기 기록 전체를 합쳐 올리므로 먼저 넣고, RPC 경로는 그 한 건만 보냅니다 */
        var rpcF = Sync.apiMode === 'rpc';
        if (!rpcF) Sync.add(opF);
        try { okF = await Sync.pushOne(opF); } catch (e) { okF = false; }
        App.fReissueBusy = false;
        if (!okF) {
          if (!rpcF) { Sync.ops.delete(opF.id); Sync.stateSeq = (Sync.stateSeq || 0) + 1; }   /* v6.1 기록을 뺐으니 화면 캐시도 새로 */
          toast('서버에 바꾸지 못했어요 — 연결을 확인하고 다시 눌러 주세요 (가족 링크는 그대로예요)');
          renderShareSheet();
          return;
        }
        /* v4.8 저장은 됐어도 서버 열쇠가 실제로 바뀌었는지 새 열쇠로 확인한 뒤에만 갈아탑니다.
           (예전 SQL + 시계가 미래인 폰이 한 번이라도 있었으면 저장만 되고 열쇠는 안 바뀜 → 방 주인이 잠김) */
        if (rpcF) {
          var mF = await serverRoleOf(tkFNew.f);
          if (mF !== null && mF !== 'family') {
            await restoreTokens(tkF);
            renderShareSheet();
            toast('서버에서 가족 링크가 바뀌지 않았어요 — 지금 링크는 그대로 쓰시면 돼요. 폰 날짜·시각을 확인하고 다시 눌러 주세요', 6000);
            return;
          }
        }
        Sync.add(opF);
        Sync.persist(true);
        if (Sync.bc) { try { Sync.bc.postMessage(opF); } catch (e) {} }
        if (App.st && App.st.cfg) App.st.cfg.tokens = tkFNew;
        App.k = tkFNew.f;
        storeToken(tkFNew.f);
        saveLastRoom(Sync.room, tkFNew.f);
        Sync.changed();
        renderShareSheet();
        toast('가족 링크를 새로 만들었어요 — 함께 쓰는 가족에게 새 링크를 다시 보내 주세요');
      })();
      return;
    }
    if (a === 'mode') {
      /* v6.5 자녀 4-5 — 가족(방 주인) 폰에서 다른 역할 화면을 열면, 한 번 더 눌러 확인하고
         '미리 보기'로만 엽니다. 이 기기에 저장된 가족 열쇠는 그대로 두어 새로고침·[가족 화면으로 돌아가기]로 돌아옵니다. */
      var famKeyM = (roleNow(st) === 'family' && !viewOnly(st) && Sync.room !== DEMO_ROOM) ? (App.k || storedToken() || '') : '';
      if (famKeyM && modeOfToken(st, famKeyM) !== 'family') famKeyM = '';
      if (famKeyM && v !== 'family') {
        if (!(App.modeArm && App.modeArm.v === v && Date.now() - App.modeArm.t < 8000)) {
          App.modeArm = { v: v, t: Date.now() };
          if (!document.getElementById('sheet').hidden) renderShareSheet();
          toast('한 번 더 누르면 이 폰이 ' + (v === 'senior' ? '어르신' : '요양보호사') + ' 화면으로 바뀌어요', 4000);
          return;
        }
        App.modeArm = null;
        App.famPreview = famKeyM;
      } else if (v === 'family' && App.famPreview) {
        App.mode = 'family'; App.tab = 'today'; App.viewDay = dayKey(); App.cfgDraft = null; App.sr = null;
        App.k = App.famPreview; App.famPreview = null; App.entryMode = false; App.kBad = false;
        storeToken(App.k); rewriteUrl(false);
        closeSheet(); render(); toast('가족 화면으로 돌아왔어요');
        return;
      }
      App.mode = v;
      App.tab = 'today';
      App.viewDay = dayKey();
      App.cfgDraft = null;
      App.sr = null;
      var tkGo = tokenFor(st, v);
      App.k = tkGo || '';
      App.entryMode = !tkGo;
      App.kBad = false;
      if (tkGo) { if (!App.famPreview) storeToken(tkGo); rewriteUrl(false); }
      else {
        try {
          var uM = new URL(location.href);
          uM.hash = '';
          uM.searchParams.delete('k');
          uM.searchParams.set('mode', v);
          history.replaceState(null, '', uM.pathname + '?' + uM.searchParams.toString());
        } catch (eM) {}
      }
      closeSheet();
      render();
      return;
    }
    if (a === 'copy') {
      if (regGuard()) return;
      var cInp = document.getElementById('shLink');
      var ok = await copyText(cInp ? cInp.value : linkFor(v, st));
      t.textContent = ok ? '복사됨' : '실패';
      t.classList.add('done');
      setTimeout(function () { t.textContent = '복사'; t.classList.remove('done'); }, 1600);
      if (ok) toast(v === 'caregiver' ? '요양보호사 링크를 복사했어요' : v === 'senior' ? '어르신 폰용 링크를 복사했어요' : '자녀 링크를 복사했어요');
      if (ok && v === 'caregiver') lsSet(devKey('obshare'), '1');
      if (ok && App.wiz) { App.wiz.shared = true; lsSet(devKey('obshare'), '1'); }   /* v7.0.5 */
      return;
    }
    if (a === 'tab') {
      /* v5.5 설정에서 저장하지 않고 다른 탭으로 가면 한 번 묻습니다 */
      var goTab = function () {
        if (App.tab !== v) App.cfgInputs = {};
        App.dutyEdit = false;   /* v7.0.4 탭을 옮기면 '오늘 밤 당번' 적던 칸은 접음 */
        App.tab = v;
        if (v === 'settings') {
          App.cfgDraft = clone(st.cfg);
          App.cfgSig = JSON.stringify(st.cfg || {});
          App.cfgInputs = {};
          pwRefresh(false);
        }
        render();
        window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
      };
      if (App.tab === 'settings' && v !== 'settings' && settingsDirty()) {
        askConfirm('저장하지 않은 설정 변경이 있어요.\n저장하지 않고 이동할까요?', '저장 안 하고 이동', goTab, { cancel: '머물러서 저장' });
        return;
      }
      goTab();
      return;
    }
    if (a === 'vtrend-mode') {
      App.vtrend = v === 'month' ? 'month' : 'day';
      render();
      return;
    }

    /* v3.3 날짜 이동 */
    if (a === 'day-move') {
      var nk = addDays(curDay(), Number(v) || 0);
      if (nk > dayKey()) return;   /* 오늘까지만 */
      App.viewDay = nk;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (a === 'day-go') {
      App.viewDay = (v && v <= dayKey()) ? v : dayKey();
      App.dayPick = false;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (a === 'day-pick') {
      App.dayPick = !App.dayPick; render();
      /* v6.5 자녀 5-5 열면 날짜 칸으로 포커스 */
      if (App.dayPick) { var dpI = document.getElementById('dayPickInp'); if (dpI) { try { dpI.focus({ preventScroll: true }); } catch (eDp) {} } }
      return;
    }
    if (a === 'day-pick-apply') {
      var dpEl = document.getElementById('dayPickInp');
      var dpVal = dpEl ? String(dpEl.value || '') : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dpVal) || dpVal > dayKey()) { toast('오늘까지만 볼 수 있어요'); return; }
      App.viewDay = dpVal;
      App.dayPick = false;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    /* v3.2 일정 알람 · 브라우저 알림 · 캘린더 */
    if (a === 'sched-alarm') { openAlarmSheet(v); return; }
    if (a === 'alarm-on') {
      if (App.alarmForm) { App.alarmForm.on = !App.alarmForm.on; renderAlarmSheet(); }
      return;
    }
    if (a === 'alarm-when') {
      if (App.alarmForm) { App.alarmForm.when = v; App.alarmForm.on = true; renderAlarmSheet(); }
      return;
    }
    if (a === 'alarm-save') {
      var af = App.alarmForm;
      if (!af) return;
      var next = st.sched.map(function (x) {
        return x.id === af.sid ? Object.assign({}, x, { alarm: { on: !!af.on, when: af.when } }) : x;
      });
      Sync.send({ k: 'sched', v: next });
      App.alarmForm = null;
      closeSheet();
      toast(af.on ? '🔔 ' + alarmWhen(af.when).label + ' 알림으로 저장했어요' : '알람을 껴어요');
      return;
    }
    if (a === 'alarm-ics') {
      var af2 = App.alarmForm;
      var as = st.sched.filter(function (x) { return x.id === (af2 && af2.sid); })[0];
      if (as) downloadIcs('ansim-sched-' + as.date + '.ics', [schedEventIcs(st, as, { on: af2.on, when: af2.when })]);
      return;
    }
    if (a === 'ics-meds') { downloadIcs('ansim-med-alarm.ics', icsMedEvents(st, alarmCfg(st))); return; }
    if (a === 'notif-perm') { Alarm.ask(); return; }

    /* v3.4 진료용 한 달 요약서 */
    if (a === 'report-open') { openReport(); return; }
    if (a === 'report-close') { closeReport(); return; }
    if (a === 'report-print') {
      try { window.print(); } catch (e) { toast('이 브라우저에서는 인쇄 창을 열지 못했어요'); }
      return;
    }
    if (a === 'report-copy') {
      var repTxt = reportText(st, App.report || buildReport(st));
      copyText(repTxt).then(function (ok) { toast(ok ? '요약 텍스트를 복사했어요 — 메시지에 붙여넣으세요' : '복사하지 못했어요'); });
      return;
    }

    /* v3.4 약포지 번호 맞추기 */
    if (a === 'pouch-new-sheet') { openPouchNewSheet(); return; }
    if (a === 'pn-total') {
      if (App.pnForm) { App.pnForm.total = clampInt(v, 1, 999, 30); renderPouchNewSheet(); }
      return;
    }
    if (a === 'pouch-rotate') {
      var trP = pouchTrack(st);
      var pP = trP.cfg;
      var tElP = document.getElementById('pnTotal');
      var mElP = document.getElementById('pnMemo');
      var newTotal = clampInt(tElP ? tElP.value : (App.pnForm && App.pnForm.total), 1, 999, 30);
      var newMemo = String(mElP ? mElP.value : '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (pP.on) {
        Sync.send({ k: 'pouchlog', v: {
          id: 'pl_' + uid(), at: Date.now(), total: pP.total, start: pP.start,
          done: trP.done, next: trP.empty ? pP.total : trP.next, empty: trP.empty,
          from: trP.firstDay || '', to: trP.lastDay || '', memo: pP.memo || ''
        } });
      }
      App.pouchForm = null;
      App.pnForm = null;
      var pkN = applyPouch(1, newTotal, pP.pack, newMemo);
      closeSheet();
      toast('새 약봉투로 시작해요 — 01 / ' + pkN.total + (newMemo ? ' · ' + newMemo : ''));
      return;
    }
    if (a === 'pouch-fix') { openPouchSheet(); return; }
    if (a === 'pouch-prev') {
      /* v4.9 어제 남은 약포지 — 화면 번호를 한 칸 앞으로 되돌립니다 */
      var trv = pouchTrack(st);
      if (trv.empty || trv.next <= 1) { toast('이미 첫 번째 약포지예요 — [직접 번호를 맞출게요]로 맞춰 주세요', 3500); return; }
      var pv2 = applyPouch(trv.next - 1, trv.cfg.total, trv.cfg.pack, trv.cfg.memo);
      toast('약포지 번호를 ' + pouchNum(pv2.start, pv2.total) + ' 로 한 칸 앞당겼어요', 3500);
      render();
      return;
    }
    if (a === 'pouch-step') {
      if (!App.pouchForm) return;
      var stepN = App.pouchForm.next + (Number(v) || 0);
      App.pouchForm.next = Math.max(1, Math.min(App.pouchForm.total, stepN));
      renderPouchSheet();
      return;
    }
    if (a === 'pouch-pack') {
      if (!App.pouchForm) return;
      App.pouchForm.pack = v;
      renderPouchSheet();
      return;
    }
    if (a === 'pouch-apply' || a === 'pouch-new') {
      var nEl = document.getElementById('pouchNextFix');
      var tEl = document.getElementById('pouchTotalFix');
      var total = clampInt(tEl ? tEl.value : (App.pouchForm && App.pouchForm.total), 1, 999, 60);
      var next = a === 'pouch-new' ? 1 : clampInt(nEl ? nEl.value : (App.pouchForm && App.pouchForm.next), 1, total, 1);
      var pk2 = applyPouch(next, total, App.pouchForm && App.pouchForm.pack);
      App.pouchForm = null;
      closeSheet();
      toast(a === 'pouch-new' ? '새 약봉투로 시작해요 — ' + pouchNum(1, pk2.total) : '약포지 번호를 ' + pouchNum(pk2.start, pk2.total) + ' 로 맞췄어요');
      return;
    }
    if (a === 'pouch-new-now') {
      var tEl2 = document.getElementById('pouchTotal');
      var cur2 = pouchCfg(st);
      var pk3 = applyPouch(1, clampInt(tEl2 ? tEl2.value : cur2.total, 1, 999, 60), (App.cfgDraft && App.cfgDraft.pouch && App.cfgDraft.pouch.pack) || cur2.pack);
      toast('새 약봉투로 시작해요 — ' + pouchNum(1, pk3.total));
      return;
    }
    if (a === 'pouch-pack-set') {
      if (!App.cfgDraft) App.cfgDraft = clone(st.cfg);
      App.cfgDraft.pouch = Object.assign({}, DEFAULT_CONFIG.pouch, App.cfgDraft.pouch || {});
      App.cfgDraft.pouch.pack = /^(mixed|split|none)$/.test(v) ? v : 'mixed';
      render();
      return;
    }

    /* v3.4 방 잠금 PIN */
    if (a === 'pin-key') {
      if (App.pinLockUntil && Date.now() < App.pinLockUntil) { toast('잠시 뒤에 다시 눌러 주세요'); return; }
      var pc0 = pinCfg(st);
      if (!App.pinBuf) App.pinBuf = '';
      App.pinErr = false;
      if (App.pinBuf.length < 4) App.pinBuf += String(v || '').replace(/\D/g, '').slice(0, 1);
      if (App.pinBuf.length === 4) {
        if (pinHash(App.pinBuf) === pc0.h) {
          pinSetUnlocked(true);
          App.pinBuf = '';
          App.pinErr = false;
          App.pinFail = 0;
          App.pinLockUntil = 0;
          App.bioTip = true;   /* v3.5: 다음부터 지문으로 열기 안내 */
          toast('잠금을 풀었어요');
        } else {
          App.pinBuf = '';
          App.pinErr = true;
          App.pinFail = (App.pinFail || 0) + 1;
          if (App.pinFail >= 5) {
            App.pinLockUntil = Date.now() + 30000;
            App.pinFail = 0;
            toast('5번 틀려서 30초 동안 입력을 막았어요');
          }
        }
      }
      render();
      return;
    }
    if (a === 'pin-del') {
      App.pinBuf = String(App.pinBuf || '').slice(0, -1);
      App.pinErr = false;
      render();
      return;
    }
    if (a === 'pin-forgot') { App.pinRecovery = true; render(); return; }
    if (a === 'pin-recovery-off') { App.pinRecovery = false; render(); return; }
    if (a === 'pin-recover') {
      var rEl = document.getElementById('pkToken');
      var rawTk = String(rEl ? rEl.value : '').trim();
      var tkn = rawTk;
      if (/[?&]k=/.test(rawTk)) {
        try { tkn = new URL(rawTk, location.href).searchParams.get('k') || ''; } catch (e) {}
      }
      tkn = tkn.replace(/[^a-zA-Z0-9]/g, '');
      var pm = tkn ? modeOfToken(st, tkn) : '';
      if (pm !== 'family') {
        toast(hasTokens(st)
          ? '가족 링크가 아니에요 — 방을 만든 기기의 자녀 링크를 붙여넣어 주세요'
          : '이 방에는 아직 가족 링크가 없어요 — 방을 만든 기기에서 [🔗 공유 → 링크 만들기] 후 다시 시도해 주세요');
        return;
      }
      pinSetUnlocked(true);
      App.pinRecovery = false;
      App.pinFail = 0;
      App.pinLockUntil = 0;
      App.bioTip = true;
      toast('이 기기에서만 잠금을 풀었어요 — 설정에서 PIN을 새로 정해 주세요');
      render();
      return;
    }
    if (a === 'pin-set' || a === 'pin-change' || a === 'pin-off') {
      var curEl = document.getElementById('pinCur');
      var nwEl = document.getElementById('pinNew');
      var curPin = String(curEl ? curEl.value : '').trim();
      var newPin = String(nwEl ? nwEl.value : '').trim();
      var nowPin = pinCfg(st);
      var nextPin = clone(st.cfg);
      nextPin.pin = Object.assign({}, DEFAULT_CONFIG.pin, nextPin.pin || {});
      if ((a === 'pin-change' || a === 'pin-off') && pinHash(curPin) !== nowPin.h) {
        toast('지금 PIN이 맞지 않아요');
        return;
      }
      if (a === 'pin-off') {
        nextPin.pin = { on: false, h: '', seniorFree: nowPin.seniorFree };
        App.cfgDraft = clone(nextPin);
        App.cfgSig = JSON.stringify(nextPin);
        Sync.send({ k: 'config', v: nextPin });
        var hadBioOff = !!bioRaw();
        bioClear();            /* v3.5: 잠금을 끄면 이 기기 지문 등록도 무효 */
        App.bioTip = false;
        toast(hadBioOff ? '방 잠금을 해제했어요 — 이 기기 지문 등록도 풀었어요' : '방 잠금을 해제했어요');
        render();
        return;
      }
      if (!/^\d{4}$/.test(newPin)) { toast('PIN은 숫자 4자리로 정해 주세요'); return; }
      nextPin.pin = { on: true, h: pinHash(newPin), seniorFree: nowPin.seniorFree };
      App.cfgDraft = clone(nextPin);
      App.cfgSig = JSON.stringify(nextPin);
      Sync.send({ k: 'config', v: nextPin });
      pinSetUnlocked(true);
      var hadBioChg = !!bioRaw();
      if (a === 'pin-change') bioClear();   /* v3.5: PIN을 바꾸면 지문 등록도 무효(재등록) */
      App.bioTip = true;   /* v3.5: 방금 켠·바꾼 잠금이니 이 기기 지문 등록을 권합니다 */
      toast(a === 'pin-change'
        ? 'PIN을 바꿨어요' + (hadBioChg ? ' — 이 기기 지문은 다시 등록해 주세요' : '')
        : '방 잠금을 켰어요 — 다음에 열 때 PIN을 물어봐요');
      render();
      return;
    }
    if (a === 'pin-senior-free') {
      var pv = clone(st.cfg);
      pv.pin = Object.assign({}, DEFAULT_CONFIG.pin, pv.pin || {});
      pv.pin.seniorFree = !(pv.pin.seniorFree !== false);
      App.cfgDraft = clone(pv);
      App.cfgSig = JSON.stringify(pv);
      Sync.send({ k: 'config', v: pv });
      toast(pv.pin.seniorFree ? '어르신 화면은 PIN 없이 열려요' : '어르신 화면도 PIN을 물어봐요');
      return;
    }

    /* v3.5 이 기기 지문·얼굴인식 */
    if (a === 'bio-reg') { bioRegister(); return; }
    if (a === 'bio-unlock') { bioUnlock(); return; }
    if (a === 'bio-off') {
      var hadReg = !!bioRaw();
      bioClear();
      App.bioMsg = '';
      toast(hadReg ? '이 기기의 지문 등록을 해제했어요' : '등록된 지문이 없어요');
      render();
      return;
    }
    if (a === 'bio-tip-off') { App.bioTip = false; render(); return; }

    /* v4.0 데이터 · 백업 · 방 정리 */
    if (a === 'export-json') { exportJson(st); return; }
    if (a === 'export-csv') { exportCsv(st); return; }
    if (a === 'err-copy') {
      copyText(errorReport(st)).then(function (ok) {
        toast(ok ? '오류 신고 내용을 복사했어요 — 메일로 붙여넣어 보내 주세요' : '복사하지 못했어요');
      });
      return;
    }
    /* v6.4 1:1 오류 문의 */
    if (a === 'support-open') { openSupportSheet(); return; }
    if (a === 'sup-cat') { supCollect(); supportState().cat = v || 'screen'; supportState().note = ''; renderSupportSheet(); return; }
    if (a === 'sup-photo-del') {
      supCollect();
      var spp = supportState();
      var spi = Number(v);
      if (spi >= 0 && spi < spp.photos.length) spp.photos.splice(spi, 1);
      renderSupportSheet();
      return;
    }
    if (a === 'sup-send') { supportSend(); return; }
    if (a === 'sup-refresh') {
      var spr = supportState();
      spr.list = null; spr.listErr = '';
      renderSupportSheet();
      supportLoadMine();
      return;
    }
    /* v7.0.6 한 줄 후기 */
    if (a === 'review-open') { openReviewSheet(); return; }
    if (a === 'review-reload') {
      var rvL = rvState(); rvL.list = null; rvL.err = '';
      rvWallPaint(); rvLoad();
      return;
    }
    if (a === 'rv-star') { rvCollect(); var rvS = rvState(); rvS.stars = Math.max(1, Math.min(5, Number(v) || 0)); rvS.sendErr = ''; renderReviewSheet(); return; }
    if (a === 'rv-role') { rvCollect(); rvState().role = String(v || ''); rvState().sendErr = ''; renderReviewSheet(); return; }
    if (a === 'rv-consent') { rvCollect(); rvState().consent = (v === '1' || v === '0') ? v : ''; rvState().sendErr = ''; renderReviewSheet(); return; }
    if (a === 'rv-send') { rvSend(); return; }
    if (a === 'rv-done-close') { closeSheet(); return; }
    if (a === 'rv-ask-go') {
      App.rvAsk = null;
      lsSet(RV_ASK_KEY, '1');
      var rvAg = document.getElementById('rvAsk'); if (rvAg && rvAg.parentNode) rvAg.parentNode.removeChild(rvAg);
      document.body.classList.remove('rvask-on');
      openReviewSheet();
      return;
    }
    if (a === 'rv-ask-close') {
      lsSet(RV_ASK_KEY, '1');   /* 닫으면 다시 안 묻습니다 */
      App.rvAsk = null;
      var rvAc = document.getElementById('rvAsk'); if (rvAc && rvAc.parentNode) rvAc.parentNode.removeChild(rvAc);
      document.body.classList.remove('rvask-on');
      return;
    }
    if (a === 'room-purge') {
      if (roleNow(st) !== 'family') { toast('방 초기화는 방 주인(자녀) 링크에서만 할 수 있어요'); return; }
      askConfirm('이 방의 복약·건강 기록을 모든 기기 화면에서 지울까요?\n서버에는 초기화 기록만 남고, 되돌릴 수 없어요.', '다음', function () {
        askConfirm('정말 지웁니다.\n먼저 [내 기록 백업]으로 내려받으셨나요?', '모두 지우기', function () {
          Sync.purge().then(function (res) {
            toast(!res
              ? '방 기록을 초기화했어요'
              : res.server ? '모든 기기에서 기록을 지웠어요 — 서버에는 초기화 기록만 남아요'
              : navigator.onLine ? '이 기기에서 초기화했어요 — 서버 반영을 다시 시도할게요'
              : '오프라인이라 이 기기에서만 초기화했어요 — 연결되면 서버에도 보내요');
            render();
          });
        }, { danger: true });
      }, { danger: true });
      return;
    }
    if (a === 'room-leave') {
      /* v6.5 자녀 4-16 가족(방 주인)이면 복구 코드를 보여 주고, 보관했는지 확인한 뒤 나갑니다 */
      var rcLeave = (roleNow(st) === 'family' && Sync.room !== DEMO_ROOM) ? recoveryCode(st) : '';
      var leaveMsg = rcLeave
        ? '이 기기에서 방을 나갈까요?\n\n다시 들어오려면 가족 링크나 아래 복구 코드가 꼭 있어야 해요.\n복구 코드: ' + rcLeave + '\n\n보관하셨으면 [나가기]를 눌러 주세요. (서버 기록은 남습니다)'
        : '이 기기에서 방을 나갈까요?\n서버 기록은 남습니다.';
      askConfirm(leaveMsg, '나가기', function () {
        var rmR = Sync.room;
        ['ansimping:' + rmR, 'ansim:queue:' + rmR, 'ansim:failed:' + rmR, 'ansim:cursor:' + rmR, 'ansim:ktoken:' + rmR,
          'ansim:bio:' + rmR, PIN_SESSION + rmR, CONSENT_ROOM + rmR].forEach(lsDel);
        if (lsGet(LAST_ROOM) && lsGet(LAST_ROOM).indexOf(rmR) >= 0) lsDel(LAST_ROOM);
        location.href = location.pathname;
      }, { danger: true });
      return;
    }

    /* 푸시 설정 — 웹 푸시 카드 한 곳에서 켜고 끕니다 */
    if (a === 'pw-on') { pwEnable(); return; }
    if (a === 'pw-off') { pwDisable(); return; }
    if (a === 'pw-test') { pwTest(); return; }
    /* v5.3 아이폰·안드로이드 설정 그림 가이드 */
    if (a === 'pw-guide') { openPushGuide(); return; }
    if (a === 'pg-tab') { App.guideTab = v === 'ios' ? 'ios' : 'and'; renderPushGuide(); return; }
    if (a === 'push-noname') {
      var curNn = !!(st.cfg.push && st.cfg.push.noname);
      var nextNn = !curNn;
      if (App.cfgDraft) {
        App.cfgDraft.push = Object.assign({}, DEFAULT_CONFIG.push, App.cfgDraft.push || {}, { noname: nextNn });
        try { var sigNn = JSON.parse(App.cfgSig || '{}'); sigNn.push = Object.assign({}, sigNn.push || {}, { noname: nextNn }); App.cfgSig = JSON.stringify(sigNn); } catch (eNn) {}
      }
      Sync.send({ k: 'config', v: { push: { noname: nextNn } }, by: roleNow(st) });
      toast(nextNn ? '알림 문구에 성함을 넣지 않아요' : '알림 문구에 성함을 넣어요');
      render();
      return;
    }

    /* v3.4 자녀 원터치 감사 */
    if (a === 'thanks') {
      Sync.send({ k: 'thanks', v: v, t: Date.now() });
      pushWebNotify(st, 'thanks', { who: pushWho(st) });
      /* v6.5 자녀 7-2 오프라인이면 대기열에만 들어가므로 사실대로 */
      toast((Sync.adapter !== 'supabase' && Sync.room !== DEMO_ROOM) || navigator.onLine === false ? '연결되면 마음을 보내 드려요 ' + v : '마음을 보냈어요 ' + v);
      return;
    }

    /* v3.6 오늘의 인수인계 한 줄 */
    if (a === 'ho-toggle') { App.hoOpen = !App.hoOpen; if (!App.hoOpen) App.hoDraft = null; render(); return; }
    if (a === 'ho-open') {
      App.hoOpen = true;
      render();
      setTimeout(function () {
        var el = document.getElementById('handover');
        if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); try { el.focus(); } catch (e) {} }
      }, 80);
      return;
    }
    if (a === 'handover-save') {
      var hoEl = document.getElementById('handover');
      var hoV = (hoEl ? hoEl.value : '').replace(/\s+/g, ' ').trim().slice(0, 80);
      Sync.send({ k: 'handover', date: curDay(), t: opStamp(curDay()), v: hoV });
      App.hoOpen = false;
      App.hoDraft = null;
      toast(hoV ? '인수인계를 저장했어요 — 자녀 화면에 바로 보여요' : '인수인계 메모를 지웠어요');
      render();
      return;
    }
    if (a === 'ho-chip') {
      /* v6.5 칩은 입력칸에 적던 글 뒤에만 붙입니다 — 저장은 [저장]을 누를 때만 (적던 글이 사라지지 않게) */
      var hoInp = document.getElementById('handover');
      var hoCur = hoInp ? hoInp.value : (App.hoDraft || '');
      if (hoCur.indexOf(v) >= 0) { toast('이미 적혀 있어요'); return; }
      var hoNext = (hoCur.trim() ? hoCur.replace(/[\s,]+$/, '') + ', ' : '') + v;
      if (hoNext.length > 80) { toast('80자까지 적을 수 있어요 — 조금 줄여 주세요', 2600); return; }
      App.hoDraft = hoNext;
      if (hoInp) hoInp.value = hoNext;
      toast('더했어요 — [저장]을 눌러 주세요');
      return;
    }

    /* 사진으로 찾는 약 */
    if (a === 'med-add') { openMedSheet(null); return; }
    if (a === 'med-edit') { openMedSheet(v); return; }
    if (a === 'med-chip') {
      collectMedForm();
      if (App.medForm) App.medForm.label = v;
      renderMedSheet();
      return;
    }
    if (a === 'med-kind') {
      collectMedForm();
      if (App.medForm) App.medForm.prn = v === 'prn';
      renderMedSheet();
      return;
    }
    if (a === 'med-save') { saveMed(); return; }
    /* v6.9 부모님 약 목록 */
    if (a === 'drug-add') { if (drugCanEdit(st)) openDrugSheet(''); return; }
    if (a === 'drug-edit') { if (drugCanEdit(st)) openDrugSheet(v); return; }
    /* v6.9.3 심평원 엑셀 불러오기 */
    if (a === 'hira-open') { if (drugCanEdit(st)) openHiraSheet(); return; }
    if (a === 'hira-import') { hiraImport(); return; }
    if (a === 'hira-all') {
      var hh = App.hira;
      if (!hh || !hh.items.length) return;
      var allOn = hh.items.filter(function (x) { return !x.dup; }).every(function (x) { return x.sel; });
      hh.items.forEach(function (x) { x.sel = !x.dup && !allOn; });
      renderHiraSheet();
      return;
    }
    if (a === 'drug-otc' || a === 'drug-when' || a === 'drug-cat' || a === 'drug-hosp') {
      collectDrugForm();
      var dfm = App.drugForm;
      if (!dfm) return;
      if (a === 'drug-otc') dfm.otc = v === '1';
      if (a === 'drug-cat') dfm.cat = v;
      if (a === 'drug-hosp') dfm.hosp = dfm.hosp === v ? '' : v;
      if (a === 'drug-when') {
        var wi = dfm.when.indexOf(v);
        if (wi >= 0) dfm.when.splice(wi, 1); else dfm.when.push(v);
      }
      renderDrugSheet();
      return;
    }
    if (a === 'drug-save') { saveDrug(); return; }
    if (a === 'drug-del') {
      var ddl = null;
      drugsOf(st).forEach(function (x) { if (x.did === v) ddl = x; });
      if (ddl) askConfirm('"' + ddl.name + '"을(를) 약 목록에서 뺄까요?\n다른 가족 폰에도 ‘뺌’으로 알려요.', '목록에서 빼기', function () {
        Sync.send({ k: 'drug', did: v, v: null, by: roleNow(st), dv: myDev() });
        App.drugForm = null;
        closeSheet();
        toast('약 목록에서 뺐어요');
      }, { danger: true });
      return;
    }
    if (a === 'drug-fridge') { openFridge(st); return; }
    if (a === 'drug-copy') {
      copyText(drugListText(st)).then(function (ok) { toast(ok ? '약 목록을 복사했어요 — 가족 단톡방에 붙여넣으세요' : '복사하지 못했어요'); });
      return;
    }
    if (a === 'drug-seen') {
      if (App.tab === 'settings' && settingsDirty()) { toast('바꾼 설정을 먼저 저장해 주세요'); return; }
      lsSet(devKey('drugseen'), String(Date.now()));
      App.tab = 'stats';
      render();
      setTimeout(function () {
        var dc = document.getElementById('drugCard');
        if (dc) try { dc.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }); } catch (e) { dc.scrollIntoView(); }
      }, 30);
      return;
    }
    if (a === 'med-del') {
      var md = findMed(st, v);
      if (md) askConfirm('"' + md.label + '" 약 사진을 지울까요?\n지금까지의 복용 기록은 남습니다.', '사진 지우기', function () {
        Sync.send({ k: 'med', mid: v, v: null });
        App.medForm = null;
        closeSheet();
        toast('약 사진을 지웠어요');
      }, { danger: true });
      return;
    }
    if (a === 'med-take') {
      var mt = findMed(st, v);
      var mday = curDay();
      /* v6.5 2초 안에 또 닿으면 무시(두 번 기록 방지) + 되돌리기 */
      if (App._mtLast && App._mtLast.mid === v && Date.now() - App._mtLast.t < 2000) return;
      App._mtLast = { mid: v, t: Date.now() };
      Sync.send({ k: 'medtake', date: mday, t: opStamp(mday), bf: mday !== dayKey(), mid: v, delta: 1 });
      snack((mt ? mt.label : '약') + (mday !== dayKey() ? ' ' + fmtShort(mday) : '') + ' 복용을 기록했어요', '되돌리기', function () {
        Sync.send({ k: 'medtake', date: mday, t: opStamp(mday), bf: mday !== dayKey(), mid: v, delta: -1 });
        toast('기록을 되돌렸어요');
      });
      return;
    }

    /* 혈압·혈당 일지 */
    if (a === 'toggle-vitals' || a === 'toggle-senior-vitals') {
      var vkey = a === 'toggle-vitals' ? 'on' : 'seniorBtn';
      var cv = clone(st.cfg);
      cv.vitals = Object.assign({}, DEFAULT_CONFIG.vitals, cv.vitals || {});
      cv.vitals[vkey] = !cv.vitals[vkey];
      if (App.cfgDraft) {
        App.cfgDraft.vitals = Object.assign({}, DEFAULT_CONFIG.vitals, App.cfgDraft.vitals || {});
        App.cfgDraft.vitals[vkey] = cv.vitals[vkey];
        sigPatch('vitals', cv.vitals);   /* v6.7.3 바로 저장되는 스위치 — '저장 안 한 변경'으로 남기지 않음 */
      }
      Sync.send({ k: 'config', v: cv });
      toast(vkey === 'on'
        ? (cv.vitals.on ? '혈압·혈당 일지를 켰어요 — 오늘 체크에 혈압·혈당 입력 버튼이 생겼어요' : '혈압·혈당 일지를 껐어요')
        : (cv.vitals.seniorBtn ? '어르신 화면에 버튼을 보이게 했어요' : '어르신 화면 버튼을 숨췄어요'));
      return;
    }
    /* v4.3 혈압·혈당 — 분리 입력 시트 */
    if (a === 'vital-new') { openVitalSheet(v, ''); return; }
    if (a === 'vital-edit') { openVitalSheet('', v); return; }
    if (a === 'vital-when') {
      collectVitalForm();
      if (App.vf) App.vf.when = v === '식후' ? '식후' : '공복';
      renderVitalSheet();
      return;
    }
    if (a === 'vital-now') {
      collectVitalForm();
      if (App.vf) App.vf.time = nowHM();
      renderVitalSheet();
      toast('지금 시각으로 채웠어요');
      return;
    }
    if (a === 'vital-save-sheet') { saveVitalSheet(); return; }
    if (a === 'vital-force') { saveVitalSheet(true); return; }
    if (a === 'vital-fix') { App.vfWarn = null; renderVitalSheet(); return; }
    if (a === 'vital-swap') {
      collectVitalForm();
      var fs0 = App.vf;
      if (fs0) { var sTmp = fs0.sys; fs0.sys = fs0.dia; fs0.dia = sTmp; }
      App.vfWarn = null;
      renderVitalSheet();
      toast('수축기·이완기를 바꿨어요 — [저장]을 눌러 주세요', 3000);
      return;
    }
    if (a === 'vital-del') {
      if (!App.vfDel) { App.vfDel = true; renderVitalSheet(); return; }
      var vsrc = App.vf;
      var vrec = (st.vitals || []).filter(function (x) { return x.id === v; })[0];
      Sync.send({ k: 'vital', del: true, ref: v, date: vsrc ? vsrc.day : curDay(), t: Math.max(Date.now(), (vrec && vrec.t ? vrec.t : 0) + 1000) });
      App.vf = null;
      App.vfDel = false;
      closeSheet();
      render();
      toast('기록을 삭제했어요');
      return;
    }

    /* 어르신 화면 보조 버튼 */
    if (a === 'sr-other') { App.sr = { v: 'list' }; render(); return; }
    if (a === 'sr-vitals') { App.sr = { v: 'vitals' }; render(); return; }
    /* v4.4 어르신 스스로 관리 — 설정 시트·기능별 켜고 끄기·약포지 번호 */
    if (a === 'sr-settings') { openSelfcareSheet(); return; }
    if (a === 'sr-stats') {
      var scStat = selfcareCfg(st.cfg);
      if (!scStat.bp && !scStat.glu) return;
      App.srStats = { mode: 'day' };
      App.sr = null;
      render();
      return;
    }
    if (a === 'sr-stats-close') { App.srStats = null; render(); return; }
    if (a === 'sr-stats-mode') {
      if (App.srStats) { App.srStats.mode = v === 'month' ? 'month' : 'day'; render(); }
      return;
    }
    if (a === 'sr-pouch') { openPouchSheet(); return; }
    /* v5.1 먹은 약 사진 — 설정·보기·지우기 (설정은 방 전체 cfg.medPhoto, 바로 저장) */
    if (a === 'medphoto-toggle') {
      /* v5.7 — 방 전체 설정이라 바로 저장하되, 설정 화면에서 적어 둔 다른 입력(초안)은 지우지 않습니다 */
      var nextMp = !(st.cfg && st.cfg.medPhoto);
      /* v6.5 어르신 8-13 — 어르신 폰에서 켤 때는 한 번 더 눌러야 */
      if (App.mode === 'senior' && nextMp) {
        var mpA = App.scArm;
        if (!(mpA && mpA.k === 'medPhoto' && Date.now() - mpA.t < 5000)) {
          App.scArm = { k: 'medPhoto', t: Date.now() };
          toast('한 번 더 누르면 켜져요 — 가족 화면도 같이 바뀌어요', 4000);
          return;
        }
        App.scArm = null;
      }
      if (App.cfgDraft) {
        App.cfgDraft.medPhoto = nextMp;
        try { var sigMp = JSON.parse(App.cfgSig || '{}'); sigMp.medPhoto = nextMp; App.cfgSig = JSON.stringify(sigMp); } catch (eMp) {}
      }
      Sync.send({ k: 'config', v: { medPhoto: nextMp }, by: roleNow(st) });
      toast(nextMp ? '약 사진 버튼을 켰어요 — 복약 칸에 📸가 생겼어요' : '약 사진 버튼을 껐어요 — 이미 찍은 사진은 그대로 보여요');
      if (App.mode === 'senior') { render(); try { renderSelfcareSheet(); } catch (e) {} }
      else render();
      return;
    }
    if (a === 'photo-view') {
      var pvDay = /^\d{4}-\d{2}-\d{2}$/.test(String(t.dataset.day || '')) ? t.dataset.day : curDay();
      App.photoView = { day: pvDay, slot: t.dataset.slot || '' };
      App.photoDelArm = false;
      render();
      return;
    }
    /* v5.4 📸 약 사진 — 어느 칸 사진인지 기억해 두고 화면 밖 고정 입력칸을 눌러 카메라/앨범을 엽니다.
       (입력칸이 다시 그리기와 무관하게 살아 있어, 카메라에서 돌아올 때 사진이 끊기지 않습니다) */
    if (a === 'photo-take') {
      var pDay = /^\d{4}-\d{2}-\d{2}$/.test(String(t.dataset.day || '')) ? t.dataset.day : curDay();
      var pSlot = String(t.dataset.slot || '');
      if (!pSlot) return;
      App.pendingSlotPhoto = { day: pDay, slot: pSlot, at: Date.now() };
      var pInp = slotPhotoInput();
      try {
        pInp.value = '';
        pInp.click();
      } catch (err) {
        App.pendingSlotPhoto = null;
        toast('이 브라우저에서는 사진을 고를 수 없어요 — 사진은 앨범에서 고를 수 있어요');
      }
      return;
    }
    if (a === 'photo-close') { App.photoView = null; App.photoDelArm = false; render(); return; }
    if (a === 'photo-del') {
      var pv0 = App.photoView;
      if (!pv0) return;
      if (!App.photoDelArm) { App.photoDelArm = true; render(); return; }
      Sync.send({ k: 'slotphoto', date: pv0.day, slot: pv0.slot, ph: '', t: Date.now(), by: roleNow(st) });
      App.photoView = null;
      App.photoDelArm = false;
      toast('사진을 지웠어요 — 복약 체크 기록은 그대로예요');
      render();
      return;
    }
    if (a === 'vask-off') { lsSet('ansim:vask:' + Sync.room, '1'); toast('알겠어요 — 나중에 [⚙️ 설정 → 🩺 기록 기능]에서 켤 수 있어요'); render(); return; }
    if (a === 'vask-on') {
      lsSet('ansim:vask:' + Sync.room, '1');
      Sync.send({ k: 'config', v: { vitals: { on: true } } });
      if (App.cfgDraft) { App.cfgDraft.vitals = Object.assign({}, DEFAULT_CONFIG.vitals, App.cfgDraft.vitals || {}, { on: true }); sigPatch('vitals', { on: true }); }
      toast('혈압·혈당 일지를 켰어요 — 어르신 화면에도 보이게 하려면 [⚙️ 설정 → 어르신 화면]에서 켜 주세요', 5000);
      render();
      return;
    }
    /* v6.6 '👤 요양보호사 없이 써요' — 가족(방 주인) 설정에서 켜고 끕니다 */
    if (a === 'solo-toggle') {
      if (roleNow(st) === 'caregiver') { toast('이 설정은 자녀(방 주인) 화면에서 바꿀 수 있어요'); return; }
      var soNext = !soloOn(st.cfg);
      var sop = { solo: soNext };
      if (soNext) {
        sop.selfcare = { bp: true, glu: true, pouch: true, schedule: true, at: Date.now() };
        sop.vitals = { on: true };
        sop.pouch = { on: true };
        sop.care = { toCare: false };   /* 미복용 리마인드를 요양보호사 폰으로 보내지 않음 */
      }
      if (App.cfgDraft) {
        App.cfgDraft.solo = soNext;
        ['selfcare', 'vitals', 'pouch', 'care'].forEach(function (kk) {
          if (!sop[kk]) return;
          App.cfgDraft[kk] = Object.assign({}, DEFAULT_CONFIG[kk], App.cfgDraft[kk] || {}, sop[kk]);
          sigPatch(kk, sop[kk]);
        });
        try { var soSg = JSON.parse(App.cfgSig || '{}'); soSg.solo = soNext; App.cfgSig = JSON.stringify(soSg); } catch (e) {}
      }
      Sync.send({ k: 'config', v: sop });
      toast(soNext
        ? '켰어요 — 어르신 화면에 혈압·혈당·일정·약 번호가 생기고, 놓친 약은 가족에게 바로 알려요. 가족 한 분께 [보기 전용 링크]를 보내 두면 더 안심이에요'
        : '껐어요 — 요양보호사 메뉴가 다시 보여요 (어르신 화면 기능은 그대로예요)', 6000);
      render();
      return;
    }
    /* v6.7.1 [기존 요양보호사 링크 끊기] — 확인창을 거친 뒤 'c' 열쇠를 새로 발급 */
    if (a === 'solo-cutcare') {
      if (roleNow(st) !== 'family' || viewOnly(st)) { toast('자녀(방 주인) 화면에서만 바꿀 수 있어요'); return; }
      if (Sync.adapter !== 'supabase' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        toast('인터넷에 연결된 뒤 다시 눌러 주세요 — 지금 요양보호사 링크는 그대로 열려요', 4500);
        return;
      }
      askConfirm('기존 요양보호사 링크를 끊을까요?\n' +
        '지금까지 보낸 요양보호사 링크로는 더 이상 열리지 않아요. 새 요양보호사가 오면 [공유]에서 새 링크를 보내면 돼요.', '링크 끊기', function () {
        cutCareLink(st).then(function () {
          toast('기존 요양보호사 링크를 끊었어요 — 새 요양보호사가 오면 [공유]에서 새 링크를 보내 주세요', 5500);
          render();
        }).catch(function () { toast('끊지 못했어요 — 잠시 뒤 다시 눌러 주세요', 4000); });
      }, { danger: true });
      return;
    }
    if (a === 'selfcare-toggle') {
      var sk = /^(bp|glu|pouch|schedule)$/.test(String(v || '')) ? String(v) : '';
      if (!sk) return;
      var sNow = selfcareCfg(st.cfg);
      var scNext = { bp: sNow.bp, glu: sNow.glu, pouch: sNow.pouch, schedule: sNow.schedule };
      scNext[sk] = !scNext[sk];
      /* v6.5 어르신 8-13 — 어르신 폰에서 방 전체 기능을 켤 때는 한 번 더 눌러야 (가족 화면도 바뀝니다) */
      if (App.mode === 'senior' && scNext[sk]) {
        var scA = App.scArm;
        if (!(scA && scA.k === sk && Date.now() - scA.t < 5000)) {
          App.scArm = { k: sk, t: Date.now() };
          refreshSrSheet();
          toast('한 번 더 누르면 켜져요 — 이 방의 다른 폰에도 같이 적용돼요', 4000);
          return;
        }
        App.scArm = null;
      }
      var svp = { selfcare: Object.assign({ at: Date.now() }, scNext) };
      if (scNext.bp || scNext.glu) svp.vitals = { on: true };   /* 일지를 켜면 기록·통계에도 보이게 */
      if (sk === 'pouch' && scNext.pouch && !(st.cfg.pouch && st.cfg.pouch.on)) svp.pouch = { on: true };
      if (sk === 'bp' || sk === 'glu') App.srStats = null;   /* 둘 다 꺼졌으면 1달 기록·통계도 닫기 */
      if (App.cfgDraft) {
        App.cfgDraft.selfcare = Object.assign({}, DEFAULT_CONFIG.selfcare, App.cfgDraft.selfcare || {}, scNext, { at: Date.now() });
        if (svp.vitals) App.cfgDraft.vitals = Object.assign({}, DEFAULT_CONFIG.vitals, App.cfgDraft.vitals || {}, svp.vitals);
        if (svp.pouch) App.cfgDraft.pouch = Object.assign({}, DEFAULT_CONFIG.pouch, App.cfgDraft.pouch || {}, svp.pouch);
        sigPatch('selfcare', Object.assign({}, scNext, { at: App.cfgDraft.selfcare.at })); if (svp.vitals) sigPatch('vitals', svp.vitals); if (svp.pouch) sigPatch('pouch', svp.pouch);
      }
      Sync.send({ k: 'config', v: svp });
      var scName = sk === 'bp' ? '혈압 일지' : sk === 'glu' ? '혈당 일지'
        : sk === 'schedule' ? '일정·병원 예약' : '약포지 번호 맞추기';
      var scJosa = josaOf(scName, '을', '를');   /* v6.2 받침에 맞게 ('약 번호 입력를' 방지) */
      if (App.mode === 'senior') {
        /* 어르신 화면에서는 시트를 가리지 않게 짧게 — 방 설정 저장 라벨 */
        toast(scName + (scNext[sk] ? ' 켜짐' : ' 꺼짐') + ' — 방 설정이 저장됐어요');
      } else {
        toast(scNext[sk]
          ? scName + scJosa + ' 켰어요' + (sk === 'pouch' ? ' — 어르신이 약포지 번호를 직접 맞출 수 있어요'
              : sk === 'schedule' ? ' — 어르신 화면에 다가오는 일정과 [일정 추가]가 생겼어요'
              : ' — 어르신 화면에 버튼이 생겼어요')
          : scName + scJosa + ' 껐어요 — 어르신 화면에서 숨겼어요');
      }
      if (App.mode === 'senior') renderSelfcareSheet(); else render();
      /* v6.5 어르신 8-12 — 약포지 번호를 처음 켜면 지금 번호부터 맞추게 바로 번호 화면을 엽니다 */
      if (App.mode === 'senior' && svp.pouch) { try { render(); openPouchSheet(); } catch (ePs) {} }
      return;
    }
    if (a === 'sr-close') { App.sr = null; render(); return; }
    if (a === 'sr-list') { App.sr = { v: 'list' }; render(); return; }
    if (a === 'sr-med') { App.sr = { v: 'take', mid: v }; render(); return; }
    if (a === 'sr-med-take') {
      var sm = findMed(st, v);
      if (!sm) return;
      /* v6.5 어르신 4-08 — 손가락이 두 번 닿아도 한 번만 · 진동·소리로 알림 */
      if (App.srMedTap && App.srMedTap.mid === v && Date.now() - App.srMedTap.t < 1200) return;
      App.srMedTap = { mid: v, t: Date.now() };
      Sync.send({ k: 'medtake', date: today(), mid: v, delta: 1, by: 'senior' });
      App.sr = { v: 'done', mid: v, t: Date.now() };
      fx(true);
      say(sm.label + ' 드셨어요.');
      render();
      return;
    }
    if (a === 'sr-med-undo') {
      /* v6.5 어르신 4-08 — 그 밖의 약도 30초 안에는 잘못 누른 기록을 지울 수 있게 */
      var su0 = App.sr;
      if (!su0 || su0.v !== 'done' || su0.mid !== v || Date.now() - (su0.t || 0) > 30000) { App.sr = null; render(); return; }
      Sync.send({ k: 'medtake', date: dayKey(kd(su0.t)), mid: v, delta: -1, by: 'senior' });
      App.sr = null;
      toast('기록을 지웠어요', 3000);
      render();
      return;
    }
    if (a === 'sr-ask-pharm') {
      /* v6.5 어르신 4-10 — 약국 번호를 가족에게 부탁하는 글 */
      shareText('[안심핑] ' + (st.cfg.elder ? whoOf(st) + ' ' : '') + '약이 얼마 안 남았어요. 안심핑 설정에 약국 이름과 전화번호를 넣어 주세요.', '가족에게 보낼 글을 준비했어요');
      return;
    }
    if (a === 'sr-missed') {
      /* v6.5 어르신 4-02 — 놓친 약 상자의 [기록하기] → 한 번 더 묻기 */
      if (!SLOT_DEF.some(function (x) { return x.id === v; })) return;
      App.sr = { v: 'missask', slot: v };
      render();
      return;
    }
    if (a === 'sr-miss-take') {
      var svm = seniorView(st);
      var mObj = null;
      (svm.missedList || []).forEach(function (x) { if (x.id === v) mObj = x; });
      if (!mObj && svm.take && svm.take.id === v) mObj = svm.take;
      if (!mObj) { App.sr = null; render(); return; }
      srRecordTake(st, svm.take ? svm : Object.assign({}, svm, { take: mObj }), mObj);
      return;
    }
    if (a === 'sr-miss-skip') {
      if (!SLOT_DEF.some(function (x) { return x.id === v; })) return;
      App.sr = { v: 'skip', slot: v };
      render();
      return;
    }
    if (a === 'tilehint-ok') { lsSet(devKey('tilehint'), '1'); render(); return; }
    if (a === 'slot') {
      var vday = curDay();
      /* v7.0.3 P1-3 연타 방어 — 방금(1.5초 안) 기록한 같은 칸을 또 누른 것은 아무것도 하지 않습니다
         (조기 확인·취소 준비 모두 들어가지 않음 · 화면이 다시 그려지기 전 옛 상태로 판단하던 문제를 막음) */
      var jd = App.slotJustDone;
      if (jd && jd.slot === v && jd.day === vday && Date.now() - jd.t < 1500) return;
      if (lsGet(devKey('tilehint')) !== '1') lsSet(devKey('tilehint'), '1');   /* v7.0 한 번 눌러 봤으면 안내는 끝 */
      var vis = vday === dayKey();
      try { st = derive(Array.from(Sync.ops.values())); d = st.days[vday] || emptyDay(); } catch (e) {}   /* 화면이 아직 안 그려졌어도 방금 보낸 기록까지 보고 판단 */
      var rec = d.slots[v];
      var byRole = roleNow(st);
      if (rec) {
        /* v4.7 오터치 방지 — 완료된 약은 두 번째 탭에서만 취소, 5초 되돌리기 */
        var arm = App.slotCancelArm;
        if (!(arm && arm.slot === v && arm.day === vday && Date.now() - arm.t < 3000)) {
          App.slotCancelArm = { slot: v, day: vday, t: Date.now() };
          toast((vis ? '' : fmtShort(vday) + ' ') + slotLabel(v) + (rec.skip ? '약은 못 드심으로 적혀 있어요 — 드신 것으로 바꾸려면 한 번 더 눌러 주세요' : '약 체크를 취소하려면 한 번 더 눌러 주세요'), 3000);
          return;
        }
        App.slotCancelArm = null;
        var prev = { t: rec.t, p: rec.p, pt: rec.pt, bf: rec.bf, skip: !!rec.skip, reason: rec.reason || '', by: rec.by || byRole };
        if (rec.skip) {
          /* v6.5 못 드심 → 드심: 두 번째 누름에서 바로 '드심'으로 (예전엔 취소 후 세 번째에 체크) */
          var pcK = pouchCfg(st), trK = pouchTrack(st);
          var pnK = prev.p != null ? prev.p : ((vis && pcK.on && !trK.empty) ? trK.next : null);
          Sync.send({ k: 'slot', date: vday, slot: v, v: true, p: pnK, pt: pnK ? (prev.pt || pcK.total) : null, t: opStamp(vday, v), bf: !vis, by: byRole });
          fx(true);
          snack((vis ? '' : fmtShort(vday) + ' ') + slotLabel(v) + '약을 드신 것으로 바꿨어요', '되돌리기', function () {
            Sync.send({ k: 'slot', date: vday, slot: v, v: 'skip', reason: prev.reason, p: prev.p == null ? null : prev.p, pt: prev.pt == null ? null : prev.pt, t: prev.t || Date.now(), by: prev.by });
            toast('못 드심으로 되돌렸어요');
          });
          return;
        }
        Sync.send({ k: 'slot', date: vday, slot: v, v: false, by: byRole });
        snack((vis ? '' : fmtShort(vday) + ' ') + slotLabel(v) + '약 체크를 취소했어요', '되돌리기', function () {
          /* v6.5 되돌리기는 원래 복용 시각(prev.t)을 그대로 — 순서는 기록한 시각(rt)으로 정렬되므로 취소 op보다 뒤에 적용됩니다 */
          Sync.send({ k: 'slot', date: vday, slot: v, v: true, p: prev.p == null ? null : prev.p, pt: prev.pt == null ? null : prev.pt, t: prev.t || Date.now(), bf: !!prev.bf, by: byRole });
          toast('체크를 되돌렸어요');
        });
        return;
      }
      /* v6.5.3 트래블콘솔 1 — 약 시간 30분 전보다 이른 칸은 한 번 더 확인 (어르신 화면과 같은 30분 기준).
         저녁 칸을 잘못 눌러 점심 약포지 번호가 저녁에 붙던 일을 막습니다 */
      var pendBefore = vis ? activeSlots(st.cfg, vday).filter(function (s) {
        return s.id !== v && !d.slots[s.id] && slotStartMin(st.cfg, s.id) < slotStartMin(st.cfg, v) && slotStartMin(st.cfg, s.id) <= nowMins() && !slotBeforeRoom(st, s.id);
      }) : [];
      var isEarly = vis && slotStartMin(st.cfg, v) - 30 > nowMins();
      if (isEarly) {
        /* v7.0.3 P1-2 조기 복용 — 1탭 뒤 화면이 그대로면 '안 눌렸나' 하고 떠나서, 이름 있는 버튼 [맞아요, 기록] 1탭으로 기록.
           오탭 방지(한 번 더 확인)는 그대로 — 같은 칸을 5초 안에 다시 눌러도 기록됩니다(예전 방식 호환). */
        var ea = App.slotEarlyArm;
        if (!(ea && ea.slot === v && ea.day === vday && Date.now() - ea.t < 5000)) {
          App.slotEarlyArm = { slot: v, day: vday, t: Date.now() };
          var eSlot = v, eDay = vday, eBy = byRole;
          snack('아직 ' + slotLabel(v) + ' 시간(' + slotClock(st.cfg, v) + ') 전이에요' +
            (pendBefore.length ? ' — ' + pendBefore[pendBefore.length - 1].label + '약 아닌가요?' : '') +
            ' · 헷갈리면 추가로 드시기 전에 약사와 상의하세요',
            '맞아요, 기록', function () {
              App.slotEarlyArm = null;
              var stE = derive(Array.from(Sync.ops.values()));
              var dE = stE.days[eDay] || emptyDay();
              if (dE.slots[eSlot]) { toast(slotLabel(eSlot) + '약은 이미 기록돼 있어요'); return; }
              recordSlotTake(stE, eDay, eSlot, eBy, { early: true });
            });
          return;
        }
        App.slotEarlyArm = null;
        hideSnack();
      }
      recordSlotTake(st, vday, v, byRole, { early: isEarly });
      return;
    }
    if (a === 'sr-skip') {
      /* v4.7 어르신 — 지금은 못 먹었어요: 이유를 고르는 화면 */
      var svs = seniorView(st);
      var skSlot = svs.take ? svs.take.id : '';
      if (!skSlot) return;
      App.sr = { v: 'skip', slot: skSlot, day: svs.dk };   /* v6.5 어르신 T6 어제 약이면 어제 날짜로 */
      render();
      return;
    }
    if (a === 'sr-skip-reason') {
      var sks = App.sr;
      if (!sks || sks.v !== 'skip') return;
      var skDay = sks.day || today();
      var pcS = pouchCfg(st), trS2 = pouchTrack(st);
      /* v5.9 약포지 번호를 쓰는 방은 '다음 번호로 넘길지'를 한 번 묻습니다 */
      if (careCfg(st.cfg).skipNext && pcS.on && !trS2.empty) {
        App.sr = { v: 'skipnext', slot: sks.slot, reason: v, day: skDay };
        render();
        return;
      }
      Sync.send({ k: 'slot', date: skDay, slot: sks.slot, v: 'skip', reason: v, by: 'senior' });
      App.srUndo = { slot: sks.slot, t: Date.now(), day: skDay, skip: true };
      App.srFocusBadge = true;
      fx(false);
      say('알려 주셔서 고마워요.');
      toast('가족에게 알렸어요', 3000);
      if (skDay === today()) pushWebNotify(st, 'skip', { slot: sks.slot, label: slotLabel(sks.slot), who: pushWho(st) });
      /* v6.5 어르신 10-05 — '약이 없어요'면 약국 전화로 바로 이어 줍니다 */
      App.sr = (v === '약이 없어요' && srPharmTel(st)) ? { v: 'nomed' } : null;
      render();
      return;
    }
    if (a === 'sr-skip-next' || a === 'sr-skip-keep') {
      var sn = App.sr;
      if (!sn || sn.v !== 'skipnext') return;
      var snDay = sn.day || today();
      var pcs = pouchCfg(st), trs = pouchTrack(st);
      var pnSkip = (a === 'sr-skip-next' && pcs.on && !trs.empty) ? trs.next : null;
      Sync.send({ k: 'slot', date: snDay, slot: sn.slot, v: 'skip', reason: v || sn.reason || '',
        p: pnSkip, pt: pnSkip ? pcs.total : null, by: 'senior' });
      App.sr = null;
      App.srUndo = { slot: sn.slot, t: Date.now(), day: snDay, skip: true };
      App.srFocusBadge = true;
      fx(false);
      say('알려 주셔서 고마워요.');   /* v6.5 어르신 4-15 */
      toast(pnSkip ? '기록했어요 — 다음 약은 ' + pouchShort(pnSkip + 1, pcs.total) + '번이에요' : '기록했어요 — 약포지 번호는 그대로예요', 3500);
      if (snDay === today()) pushWebNotify(st, 'skip', { slot: sn.slot, label: slotLabel(sn.slot), who: pushWho(st) });
      if ((v || sn.reason) === '약이 없어요' && srPharmTel(st)) App.sr = { v: 'nomed' };
      render();
      return;
    }
    if (a === 'sr-take') {
      var sv = seniorView(st);
      if (!sv.take) return;
      /* v6.5 어르신 4-05 — 놓친 포(약포지 방)는 큰 버튼으로 바로 기록하지 않고 한 번 더 묻습니다 (연달아 몰아 기록 방지) */
      if (sv.missed) {
        App.sr = { v: 'missask', slot: sv.take.id };
        render();
        return;
      }
      /* v3.6 연타 방어 — 손가락이 두 번 닿아도 한 번만 기록 (srRecordTake 안에서 검사) */
      /* v5.9 식후약은 "식사하셨어요?"를 한 번만 묻습니다 (끄면 바로 기록) */
      var mealS = st.cfg.slots[sv.take.id] && st.cfg.slots[sv.take.id].meal;
      if (careCfg(st.cfg).mealAsk && mealS === '식후') {
        App.sr = { v: 'mealask', slot: sv.take.id };
        render();
        return;
      }
      srRecordTake(st, sv);
      return;
    }
    if (a === 'sr-take-go' || a === 'sr-take-empty') {
      var svg2 = seniorView(st);
      if (!svg2.take) return;
      App.srEm = a === 'sr-take-empty';   /* v7.0.2 빈속에 먹었으면 기록에 표시(가족 기록 목록에 '빈속에') */
      srRecordTake(st, svg2);
      return;
    }
    if (a === 'sr-take-later') {
      App.sr = null;
      toast('식사 뒤에 눌러 주세요', 4000);   /* v6.5 어르신 2-26 */
      say('식사 뒤에 눌러 주세요.');
      render();
      return;
    }
    if (a === 'sr-cancel') {
      if (!App.srUndo) return;
      var unDay = App.srUndo.day || today();   /* 자정을 넘겨도 체크했던 날짜로 취소 */
      Sync.send({ k: 'slot', date: unDay, slot: App.srUndo.slot, v: false, by: 'senior' });
      App.srUndo = null;
      App.srTap = 0;
      App.srFocusBadge = true;
      toast('기록을 지웠어요', 3000);   /* v6.5 어르신 2-22 */
      render();
      return;
    }
    if (a === 'sr-undo') {
      /* v6.5 어르신 [56]·4-06 — 화면에서 링크는 뺐습니다. 남아 있는 옛 화면에서 눌려도 어르신이 적은 기록만 지웁니다 */
      var unRec = (st.days[App.srDay || today()] || emptyDay()).slots[v];
      if (!unRec || (unRec.by && unRec.by !== 'senior')) { toast('가족·요양보호사가 적은 기록이에요 — 가족에게 말해 주세요', 4000); return; }
      Sync.send({ k: 'slot', date: App.srDay || today(), slot: v, v: false, by: 'senior' });   /* v6.5 어르신 4-16 어르신 화면은 'senior' */
      App.srUndo = null;
      App.srTap = 0;
      toast('기록을 취소했어요');
      render();
      return;
    }
    /* ---- v5.9 새 기능 버튼 ---- */
    if (a === 'ev-more') { App.evAll = !App.evAll; render(); return; }
    if (a === 'fam-preset') {
      var fm = document.getElementById('famMsg');
      var fv = String(v || '').slice(0, 40);
      if (fm) fm.value = fv;
      if (App.cfgDraft) App.cfgDraft.famMsg = fv;
      var sb = document.getElementById('saveBar');
      if (sb) { sb.classList.add('dirty'); var sm = document.getElementById('saveBarMsg'); if (sm) sm.textContent = '저장하지 않은 변경이 있어요'; }
      toast('한마디를 채웠어요 — [설정 저장]을 눌러 주세요');
      return;
    }
    if (a === 'big-set') {
      /* v6.5 어르신 1-14 — 보통·크게·아주 크게를 바로 고르기 */
      var nbs = /^[012]$/.test(String(v)) ? +v : 0;
      lsSet(devKey('big'), String(nbs));
      lsSet(devKey('bigask'), '1');
      render();
      try { renderSelfcareSheet(); } catch (eBs) {}
      toast(nbs === 0 ? '글씨를 보통 크기로 했어요' : nbs === 1 ? '글씨를 크게 했어요' : '글씨를 아주 크게 했어요', 2500);
      return;
    }
    if (a === 'big-cycle') {
      var nb = (bigLevel() + 1) % 3;
      lsSet(devKey('big'), String(nb));
      render();
      toast(nb === 0 ? '글씨를 보통 크기로 했어요' : nb === 1 ? '글씨를 크게 했어요' : '글씨를 아주 크게 했어요 — 손이 편한 크기를 골라 주세요');
      return;
    }
    if (a === 'dark-toggle') {
      lsSet('ansim:dark', darkOn() ? '0' : '1');
      render();
      refreshSrSheet();
      toast(darkOn() ? '🌙 밤에 보기 좋은 어두운 화면으로 바꿨어요' : '밝은 화면으로 돌아갔어요');
      return;
    }
    if (a === 'tts-toggle') {
      lsSet(devKey('tts'), ttsOn() ? '0' : '1');
      render();
      refreshSrSheet();
      if (ttsOn()) {
        if (koVoiceOk() === false) toast('이 폰에는 한국어 음성이 없어 소리 안내가 나오지 않아요 — 폰 설정에서 한국어 음성을 받아 주세요', 5200);
        else say('이제 약을 드시면 소리로도 알려 드릴게요.');
      }
      toast(ttsOn() ? '🗣️ 「약 먹었어요」를 소리로도 알려 드려요' : '음성 안내를 껐어요');
      return;
    }
    if (a === 'wake-toggle') {
      lsSet(devKey('wake'), wakeOn() ? '0' : '1');
      if (!wakeOn()) wakeKeep(false);
      render();
      refreshSrSheet();
      toast(wakeOn() ? '💡 약 시간에 화면이 꺼지지 않아요' : '화면 꺼짐 방지를 껐어요');
      return;
    }
    if (a === 'fx-style-cycle') {
      var order = ['beep', 'click', 'chime'], ni = (order.indexOf(fxStyle()) + 1) % 3;
      lsSet('ansim:fxstyle', order[ni]);
      fx(true);
      render();
      toast('버튼 소리를 ' + (order[ni] === 'click' ? '짧은 클릭' : order[ni] === 'chime' ? '세 음 차임' : '기본 삐 소리') + '로 바꿨어요');
      return;
    }
    if (a === 'care-toggle') {
      var ck = /^(mealAsk|skipNext|refillAlert|quietOn|toCare|doseTimeServer)$/.test(String(v || '')) ? String(v) : '';
      if (!ck) return;
      var curC = careCfg(st.cfg);
      var nextC = {}; nextC[ck] = !curC[ck];
      if (App.cfgDraft) {
        App.cfgDraft.care = Object.assign({}, DEFAULT_CONFIG.care, App.cfgDraft.care || {}, nextC);
        sigPatch('care', nextC);   /* v6.1 저장 안 한 다른 입력은 '바뀜'으로 남김 */
      }
      Sync.send({ k: 'config', v: { care: nextC }, by: roleNow(st) });
      var nmCare = { mealAsk: '식사 확인', skipNext: '놓친 약 번호 확인', refillAlert: '리필 안내', quietOn: '조용한 시간', toCare: '요양보호사 리마인드', doseTimeServer: '복용 시각 기록' }[ck];
      toast(nmCare + josaOf(nmCare, '을', '를') + (nextC[ck] ? ' 켰어요' : ' 껐어요'));
      render();
      return;
    }
    /* ================= v6.0 ================= */
    /* v6.5 요양보호사 이름만 저장 — 방 설정 전체가 아니라 이 칸 하나만 보냅니다 */
    if (a === 'cg-name-save') {
      var cgnEl = document.getElementById('cgName');
      var cgn = String((cgnEl && cgnEl.value) || '').replace(/\s+/g, ' ').trim().slice(0, 12);
      Sync.send({ k: 'config', v: { caregiverName: cgn }, by: roleNow(st) });
      toast(cgn ? '이름을 저장했어요 — ' + cgn + ' 선생님' : '이름을 지웠어요');
      render();
      return;
    }
    /* v6.5 요양보호사 → 가족 확인 부탁 (복약 중단·쉬는 기간) — 문구를 단톡방에 붙여 보냅니다 */
    if (a === 'ask-family-note') {
      var afWho = st.cfg.elder ? whoOf(st) + ' ' : '';
      var afTxt = v === 'pause'
        ? '[안심핑] ' + afWho + '쉬는 기간(' + fmtShort(pauseOf(st.cfg).from) + '~' + fmtShort(pauseOf(st.cfg).to) + ')이 맞는지 확인 부탁드려요. 바뀌었으면 안심핑 설정에서 고쳐 주세요.'
        : '[안심핑] ' + afWho + '복약이 ' + fmtShort(rxStopOf(st.cfg)) + '부터 중단돼 있어요. 계속 쉬는 게 맞는지 확인 부탁드려요. 다시 드려야 하면 안심핑에서 [다시 시작]을 눌러 주세요.';
      shareText(afTxt, '확인 부탁 문구를 복사했어요 — 가족 단톡방에 붙여 보내세요');
      return;
    }
    /* v6.5 요양보호사 '못 드심' 기록 — 거부·구토·주무심 등 사유와 함께 (복약 완료로 세지 않음) */
    if (a === 'cg-skip-open') { App.cgSkip = { day: curDay(), slot: '' }; render(); return; }
    if (a === 'cg-skip-close') { App.cgSkip = null; render(); return; }
    if (a === 'cg-skip-slot') { if (App.cgSkip) App.cgSkip.slot = v; render(); return; }
    if (a === 'cg-skip-reason') {
      var cgs = App.cgSkip;
      if (!cgs) return;
      var cgDay = cgs.day || curDay();
      var cgD = st.days[cgDay] || emptyDay();
      var cgCand = activeSlots(st.cfg, cgDay).filter(function (s) { return !cgD.slots[s.id]; });
      var cgSlot = cgs.slot || (cgCand.length === 1 ? cgCand[0].id : '');
      if (!cgSlot) { toast('어느 약인지 먼저 골라 주세요'); return; }
      if (cgD.slots[cgSlot]) { toast('이미 기록된 약이에요 — 칸을 두 번 눌러 취소한 뒤 다시 해 주세요', 3600); App.cgSkip = null; render(); return; }
      var cgBy = roleNow(st);
      var cgToday = cgDay === dayKey();
      Sync.send({ k: 'slot', date: cgDay, slot: cgSlot, v: 'skip', reason: String(v || '').slice(0, 30), t: opStamp(cgDay, cgSlot), by: cgBy });
      App.cgSkip = null;
      if (cgToday) pushWebNotify(st, 'skip', { slot: cgSlot, label: slotLabel(cgSlot), who: pushWho(st) });
      snack((cgToday ? '' : fmtShort(cgDay) + ' ') + slotLabel(cgSlot) + '약 못 드심으로 기록했어요', '되돌리기', function () {
        Sync.send({ k: 'slot', date: cgDay, slot: cgSlot, v: false, by: cgBy });
        toast('기록을 되돌렸어요');
      });
      render();
      return;
    }
    /* v6.5 오늘 화면의 '전달 안 된 기록' 띠 → 설정의 자세한 목록으로 */
    if (a === 'thanks-hide') {   /* v6.5 C8-12 이 기기에서만 닫기 */
      lsSet('ansim:thxhide:' + Sync.room, String(v || ''));
      render();
      return;
    }
    if (a === 'failed-more') {
      App.tab = 'settings';
      App.cfgDraft = clone(st.cfg);
      App.cfgSig = JSON.stringify(st.cfg || {});
      App.cfgInputs = {};
      render();
      var fcEl = document.querySelector('.fail-card');
      if (fcEl) { try { fcEl.scrollIntoView({ behavior: 'auto', block: 'start' }); } catch (e) { fcEl.scrollIntoView(); } }
      return;
    }
    if (a === 'rx-ask-family') {
      /* v6.5 어르신 — 복약 중단 화면에서도 쓰므로 상황에 맞는 문구로 */
      shareText('[안심핑] ' + (st.cfg.elder ? whoOf(st) + ' ' : '') + (rxStopOf(st.cfg)
          ? '복약이 중단돼 있어요. 다시 드셔야 하는지 확인하고 안심핑에서 [다시 시작]을 눌러 주세요.'
          : '처방 기간(' + fmtShort(rxEndOf(st.cfg)) + '까지)이 지났어요. 계속 드실지 약국에 확인하고 안심핑에서 [계속 먹어요/중단]을 눌러 주세요.'),
        App.mode === 'senior' ? '가족에게 보낼 글을 준비했어요' : '확인 부탁 문구를 복사했어요 — 가족 단톡방에 붙여 보내세요');
      return;
    }
    if ((a === 'rx-continue' || a === 'rx-keep-30' || a === 'rx-stop' || a === 'rx-resume') && App.mode === 'senior') {
      toast('약을 계속 드실지는 가족이 정해요 — 가족에게 물어봐 주세요', 4000);   /* v6.5 어르신 4-12 */
      return;
    }
    if ((a === 'rx-continue' || a === 'rx-keep-30' || a === 'rx-stop' || a === 'rx-resume') && roleNow(st) === 'caregiver') {
      toast('처방 계속·중단은 가족이 정해요 — [가족에게 확인 부탁하기]를 눌러 주세요', 4000);
      return;
    }
    if (a === 'rx-continue' || a === 'rx-keep-30') {
      var addD = a === 'rx-keep-30' ? 30 : 0;
      var endV = addD ? addDays(dayKey(), addD) : '';
      App.rxStopArm = null;
      Sync.send({ k: 'config', v: { rx: { end: endV, stop: '', by: roleNow(st) } }, by: roleNow(st) });
      Sync.send({ k: 'rxnote', date: dayKey(), v: { act: addD ? 'extend' : 'continue', end: endV, at: Date.now(), by: roleNow(st) }, by: roleNow(st) });
      toast(addD ? addD + '일 더 알려 드릴게요' : '계속 드시는 것으로 했어요 — 알림도 그대로예요', 4000);
      render();
      return;
    }
    if (a === 'rx-stop') {
      /* 실수로 약을 끊지 않게 두 번 누르기 */
      if (rxStopOf(st.cfg)) { App.rxStopArm = null; toast('이미 중단으로 되어 있어요'); render(); return; }
      if (!App.rxStopArm || Date.now() - App.rxStopArm < 400) {
        if (App.rxStopArm) return;   /* 손이 떨려 두 번 눌린 것 — 무시 */
        App.rxStopArm = Date.now();
        render();
        toast('한 번 더 누르면 복약 알림이 멈춰요', 4000);
        setTimeout(function () { if (App.rxStopArm) { App.rxStopArm = null; try { render(); } catch (e) {} } }, 8000);
        return;
      }
      App.rxStopArm = null;
      Sync.send({ k: 'config', v: { rx: { stop: dayKey(), by: roleNow(st) } }, by: roleNow(st) });
      Sync.send({ k: 'rxnote', date: dayKey(), v: { act: 'stop', stop: dayKey(), at: Date.now(), by: roleNow(st) }, by: roleNow(st) });
      toast('복약을 중단으로 바꿨어요 — 기록은 그대로 남아요', 4500);
      render();
      return;
    }
    if (a === 'rx-resume') {
      if (!rxStopOf(st.cfg)) { toast('지금 알림이 켜져 있어요'); render(); return; }
      var oldEnd = rxEndOf(st.cfg), rv = { stop: '', by: roleNow(st) };
      if (oldEnd && oldEnd < dayKey()) rv.end = '';   /* 이미 지난 종료일이 남아 있으면 바로 다시 '처방 끝' 안내가 떠서 함께 비움 */
      Sync.send({ k: 'config', v: { rx: rv }, by: roleNow(st) });
      Sync.send({ k: 'rxnote', date: dayKey(), v: { act: 'resume', at: Date.now(), by: roleNow(st) }, by: roleNow(st) });
      toast('다시 알려 드릴게요');
      render();
      return;
    }
    if (a === 'big-ask') {
      lsSet(devKey('big'), /^[012]$/.test(String(v)) ? String(v) : '1');
      lsSet(devKey('bigask'), '1');
      render();
      toast('이 크기로 계속 보여 드릴게요');
      return;
    }
    if (a === 'proud-open') { App.proud = true; render(); return; }
    if (a === 'proud-close') { App.proud = null; render(); return; }
    if (a === 'proud-save') { saveProudImage(st); return; }
    if (a === 'proud-share') {
      var pp = proudStats(st);
      shareText('[' + (st.cfg.elder || '어르신') + '] 오늘 약 ' + pp.done + '/' + pp.total + ' 챙겼어요' +
        (pp.week ? ' · ' + pp.week + '일째 빠짐없이' : '') + ' — 안심핑', '자랑 카드를 복사했어요 — 카톡에 붙여 보내세요');
      return;
    }
    if (a === 'save-quiet-img') { saveQuietImage(st); return; }
    if (a === 'guide-ok') { lsSet(devKey('guideok'), '1'); render(); toast('고맙습니다'); return; }
    if (a === 'care-toggle2') {
      var ck2 = /^(escOn|nudgeOn|quietDigest|hideCareName|followUp)$/.test(String(v || '')) ? String(v) : '';
      if (!ck2) return;
      var curC2 = careCfg(st.cfg);
      var nextC2 = {}; nextC2[ck2] = !curC2[ck2];
      if (App.cfgDraft) {
        App.cfgDraft.care = Object.assign({}, DEFAULT_CONFIG.care, App.cfgDraft.care || {}, nextC2);
        sigPatch('care', nextC2);   /* v6.1 저장 안 한 다른 입력은 '바뀜'으로 남김 */
      }
      Sync.send({ k: 'config', v: { care: nextC2 }, by: roleNow(st) });
      var nm2 = { escOn: '단계 알림', nudgeOn: '안부 확인', quietDigest: '밤사이 요약', hideCareName: '요양보호사 알림 성함 숨기기', followUp: '30분 뒤 한 번 더' }[ck2];
      toast(nm2 + josaOf(nm2, '을', '를') + (nextC2[ck2] ? ' 켰어요' : ' 껐어요'));
      render();
      return;
    }
    if (a === 'care-num') {
      var nk = /^(escCare|escFam|repeat)$/.test(String(t.dataset.k || '')) ? String(t.dataset.k) : '';
      var nv = clampInt(v, 1, 240, 1);
      if (!nk) return;
      var nextN = {}; nextN[nk] = nv;
      if (nk === 'escFam' && nv < careCfg(st.cfg).escCare + 5) { toast('자녀 알림은 요양보호사 알림보다 늦게 두세요'); return; }
      if (nk === 'escCare' && nv > careCfg(st.cfg).escFam - 5) { toast('요양보호사 알림을 자녀보다 늦게 둘 수 없어요'); return; }
      if (App.cfgDraft) {
        App.cfgDraft.care = Object.assign({}, DEFAULT_CONFIG.care, App.cfgDraft.care || {}, nextN);
        sigPatch('care', nextN);   /* v6.1 저장 안 한 다른 입력은 '바뀜'으로 남김 */
      }
      Sync.send({ k: 'config', v: { care: nextN }, by: roleNow(st) });
      toast('알림 단계를 바꿨어요');
      render();
      return;
    }
    if (a === 'famfreq') {
      if (['instant', 'evening', 'streak'].indexOf(String(v)) < 0) return;
      if (App.cfgDraft) {
        App.cfgDraft.care = Object.assign({}, DEFAULT_CONFIG.care, App.cfgDraft.care || {}, { famFreq: String(v) });
        sigPatch('care', { famFreq: String(v) });   /* v6.1 저장 안 한 다른 입력은 '바뀜'으로 남김 */
      }
      Sync.send({ k: 'config', v: { care: { famFreq: String(v) } }, by: roleNow(st) });
      toast('자녀 알림을 ' + famFreqLabel(String(v)) + ' 알려 드려요');
      render();
      return;
    }
    if (a === 'evening-save' || a === 'nudge-save') {
      var eid = a === 'evening-save' ? 'eveningAt' : 'nudgeAt';
      var ekey = a === 'evening-save' ? 'eveningAt' : 'nudgeAt';
      var eEl = document.getElementById(eid);
      var eVal = eEl ? eEl.value : '';
      if (!/^\d{2}:\d{2}$/.test(eVal)) { toast('시각을 골라 주세요'); return; }
      var pv = {}; pv[ekey] = eVal;
      if (App.cfgDraft) {
        App.cfgDraft.care = Object.assign({}, DEFAULT_CONFIG.care, App.cfgDraft.care || {}, pv);
        sigPatch('care', pv);   /* v6.1 저장 안 한 다른 입력은 '바뀜'으로 남김 */
      }
      Sync.send({ k: 'config', v: { care: pv }, by: roleNow(st) });
      toast((a === 'evening-save' ? '저녁 요약' : '안부 확인') + ' 시각을 ' + eVal + '로 저장했어요');
      render();
      return;
    }
    if (a === 'care-note') {
      var cid = String(v || '');
      if (!CARE_NOTES.some(function (n) { return n.id === cid; })) return;
      if (!App.cfgDraft) App.cfgDraft = clone(st.cfg);
      var arr = careNotesOf(App.cfgDraft).slice();
      var at2 = arr.indexOf(cid);
      if (at2 >= 0) arr.splice(at2, 1); else arr.push(cid);
      App.cfgDraft.careNotes = arr;
      /* cfgSig 는 그대로 둡니다 — 여기서 바꾸면 settingsTab 이 초안을 최신 설정으로 되돌려 방금 고른 값이 사라집니다 */
      render();
      toast('아래 [설정 저장]을 누르면 반영돼요', 3500);
      return;
    }
    if (a === 'idle-lock') {
      var cur = idleLockMin();
      var nxt = cur === 0 ? 10 : cur === 10 ? 30 : 0;
      lsSet(devKey('idlelock'), String(nxt));
      render();
      /* v6.1 자동 잠금은 PIN 이 켜져 있어야 동작합니다 — 꺼져 있으면 그렇다고 알려 줍니다 */
      toast(!nxt ? '자동 잠금을 껐어요' : (pinCfg(st).on ? nxt + '분 동안 손대지 않으면 잠겨요' : nxt + '분으로 정했어요 — 먼저 [화면 잠금 PIN]을 켜야 잠겨요'), 4500);
      return;
    }
    if (a === 'enc-go') { encGo(); return; }
    if (a === 'enc-cancel') { App.encSheet = null; closeSheet(); render(); return; }
    if (a === 'enc-download') {
      var es = App.encSheet || {};
      if (!es.plain) return;
      if (downloadFile('ansim-' + Sync.room + '-복원-' + dayKey() + '.json', es.plain, 'application/json;charset=utf-8')) {
        toast('읽을 수 있는 백업 파일로 저장했어요', 4000);
        App.encSheet = null; closeSheet(); render();
      } else toast('저장하지 못했어요');
      return;
    }
    if (a === 'share-hide') {
      lsSet('ansim:sharehide:' + (v === 'c' ? 'c' : 'v'), '1');
      toast('숨겼어요 — 이 기기에서만 안 보여요');
      render();
      return;
    }
    if (a === 'share-app') {
      var su = shareAppUrl(v), stx = '부모님 약 드셨는지 가족이 폰으로 확인하는 무료 앱이에요. 가입 없이 30초면 시작해요.';
      if (navigator.share) {
        navigator.share({ title: '안심핑', text: stx, url: su }).catch(function () {});
      } else {
        copyText(stx + '\n' + su).then(function (ok) { toast(ok ? '소개 문구를 복사했어요 — 카톡에 붙여 넣어 주세요' : '복사하지 못했어요'); });
      }
      return;
    }
    if (a === 'view-off') {
      if (!App.viewSelf) { toast('보기 전용 링크예요 — 체크하려면 가족에게 전용 링크를 받아 주세요', 4000); return; }
      App.viewParam = false;
      lsDel(devKey('viewonly'));
      try {
        var uv = new URL(location.href);
        uv.searchParams.delete('view'); uv.searchParams.delete('v');
        history.replaceState(null, '', uv.pathname + (uv.searchParams.toString() ? '?' + uv.searchParams.toString() : '') + uv.hash);
      } catch (e) {}
      render();
      toast('내 화면으로 돌아왔어요');
      return;
    }
    if (a === 'view-key-make') {
      var ntDto = ensureTokens(st);
      toast(ntDto ? '보기 열쇠를 만들었어요 — 이제 보기 전용 링크가 서버에서도 막혀요' : '열쇠를 만들지 못했어요', 4200);
      render();
      return;
    }
    if (a === 'share-view') {
      var vl = viewLinkFor(st);
      /* v6.5 보기 열쇠가 없던 방(예전 방·재발급 뒤)이면 가족 화면에서 바로 하나 만듭니다 */
      if (!vl && roleNow(st) === 'family' && !viewOnly(st)) { ensureTokens(st); vl = viewLinkFor(App.st || st); }
      if (!vl) { toast('가족 화면에서만 보기 전용 링크를 만들 수 있어요'); return; }
      shareText('[안심핑] ' + (st.cfg.elder ? whoOf(st) + ' ' : '') + '약 기록 보기 전용 링크예요(체크는 못 해요).\n' + vl,
        '보기 전용 링크를 복사했어요 — 형제·자매에게 보내세요');
      return;
    }
    if (a === 'hard-toggle') {
      var hOn = lsGet(devKey('hard')) !== '1';
      lsSet(devKey('hard'), hOn ? '1' : '0');
      render();
      toast(hOn ? '소리를 크게, 진동을 길게 알려 드려요' : '기본 알림으로 돌아왔어요');
      return;
    }
    if (a === 'nfc-check') { nfcScan(st); return; }
    if (a === 'cron-check') { checkCron(st); return; }
    if (a === 'recover-guide') { openRecoverSheet(st); return; }
    if (a === 'pharm-sms') {
      var ph0 = st.cfg.pharmacy || {};
      var tel0 = String(ph0.phone || '').replace(/[^0-9+]/g, '');
      if (!tel0) { toast('먼저 [우리 약국]에 전화번호를 넣어 주세요'); return; }
      var body0 = '[안심핑] ' + (st.cfg.elder ? whoOf(st) + ' ' : '') + '약이 곧 떨어집니다. 리필·재처방 가능한지 여쭤봅니다. (' + fmtShort(dayKey()) + ') ';
      location.href = smsHref(tel0, body0);   /* v6.2 아이폰은 &body= */
      return;
    }
    if (a === 'goto-today') { App.tab = 'today'; App.viewDay = dayKey(); render(); return; }
    if (a === 'print-week') { openWeekPrint(); return; }

    if (a === 'quiet-save') {
      var qf = document.getElementById('quietFrom'), qt = document.getElementById('quietTo');
      var fromV = qf ? qf.value : '', toV = qt ? qt.value : '';
      if (!/^\d{2}:\d{2}$/.test(fromV) || !/^\d{2}:\d{2}$/.test(toV)) { toast('시작·끝 시각을 골라 주세요'); return; }
      if (fromV === toV) { toast('시작과 끝 시각이 같아 저장할 수 없어요'); return; }
      if (App.cfgDraft) {
        App.cfgDraft.care = Object.assign({}, DEFAULT_CONFIG.care, App.cfgDraft.care || {}, { quietFrom: fromV, quietTo: toV });
        sigPatch('care', { quietFrom: fromV, quietTo: toV });   /* v6.1 저장 안 한 다른 입력은 '바뀜'으로 남김 */
      }
      Sync.send({ k: 'config', v: { care: { quietFrom: fromV, quietTo: toV } }, by: roleNow(st) });
      toast('조용한 시간을 ' + fromV + '~' + toV + '로 저장했어요');
      render();
      return;
    }
    if (a === 'invite-exp') {
      var dv = String(v || '');
      var expV = dv ? dayKey(kd(Date.now() + Number(dv) * 864e5)) : '';
      Sync.send({ k: 'config', v: { invite: { exp: expV } }, by: roleNow(st) });
      if (App.cfgDraft) App.cfgDraft.invite = { exp: expV };
      toast(expV ? '초대 링크를 ' + fmtShort(expV) + '까지로 정했어요' : '초대 링크 기한을 없앴어요');
      render();
      return;
    }
    if (a === 'goto-pharm') {
      App.tab = 'settings';
      if (!App.cfgDraft) { App.cfgDraft = clone(st.cfg); App.cfgSig = JSON.stringify(st.cfg || {}); }
      render();
      var gp2 = document.getElementById('set-pharm');
      if (gp2 && gp2.tagName === 'DETAILS') { gp2.open = true; App.setOpen = App.setOpen || {}; App.setOpen.pharm = true; }   /* v6.5 자녀 접힌 구역이면 펼침 */
      if (gp2) { try { gp2.scrollIntoView({ behavior: 'auto', block: 'start' }); } catch (e) {} }
      toast('아래 [우리 약국]에 약국 이름·전화번호를 적고 [설정 저장]을 누르면 여기에 전화 버튼이 생겨요', 5500);
      return;
    }
    if (a === 'share-sib') {
      var sibMsg = '[안심핑] 가족이 ' + whoOf(st) + ' 약 확인을 요청했어요\n형제·자매 각자 폰에서 한 번씩 열면 함께 볼 수 있어요.\n' + inviteLink(linkFor('family', st));
      shareText(sibMsg, '가족 링크를 복사했어요 — 형제·자매에게 보내 주세요');
      return;
    }
    if (a === 'export-enc') { exportEncrypted(st); return; }
    if (a === 'enc-open') { openEncryptedBackup(); return; }
    if (a === 'save-week-img') { saveSummaryImage(st, 'week'); return; }
    if (a === 'save-report-img') { saveSummaryImage(st, 'report'); return; }
    if (a === 'worklog') { App.worklogMode = App.worklogMode || 'week'; openWorklogSheet(); return; }
    if (a === 'worklog-mode') { App.worklogMode = v === 'month' ? 'month' : 'week'; openWorklogSheet(); return; }
    if (a === 'worklog-fmt') { App.wlFmt = v === 'center' ? 'center' : 'simple'; openWorklogSheet(); return; }
    if (a === 'worklog-print') { closeSheet(); worklogPrint(); return; }
    if (a === 'worklog-csv') { worklogCsv(); return; }
    if (a === 'push-state-check') {
      toast('알림 서버에 확인하는 중이에요…');
      fetch(PUSH_FN, { method: 'OPTIONS', cache: 'no-store' }).then(function (r) {
        if (r.ok) { toast('알림 서버가 응답했어요 — 구독이 켜져 있으면 잠금 화면 알림이 옵니다', 5000); pushFailSet(''); App.pushFail = null; render(); }
        else { pushFailSet('서버 응답 ' + r.status); toast('알림 서버가 ' + r.status + '로 응답했어요 — 잠시 뒤 다시 확인해 주세요', 5000); render(); }
      }).catch(function () {
        pushFailSet('서버 연결 실패');
        /* v6.5 자녀 7-13 폰은 온라인인데 서버만 안 닿는 경우를 구분 */
        toast(navigator.onLine === false ? '알림 서버에 연결하지 못했어요 — 인터넷을 확인해 주세요' : '알림 서버가 응답하지 않아요 — 잠시 뒤 다시 확인해 주세요', 5000);
        render();
      });
      return;
    }
    if (a === 'push-hist') {
      fetchPushHistory().then(function (rows) {
        if (rows) { App.pushHist = rows; toast('서버 발송 기록 ' + rows.length + '건을 불러왔어요', 4000); render(); }
        else toast('서버 발송 기록을 불러오지 못했어요 — 지금은 이 폰이 받은 알림만 보여요', 6000);   /* v6.5 자녀 T16·2-2 */
      });
      return;
    }

    if (a === 'prn') {
      var pday = curDay();
      /* v6.5 두 번 닿음 방지(2초) + 기록했다는 확인과 되돌리기 */
      if (App._prnLast && App._prnLast.m === v && Date.now() - App._prnLast.t < 2000) return;
      App._prnLast = { m: v, t: Date.now() };
      var pnm = '필요시 약';
      (st.cfg.prn || []).forEach(function (p) { if (p.id === v) pnm = p.label; });
      var pt0 = opStamp(pday);
      Sync.send({ k: 'prn', date: pday, t: pt0, m: v, delta: 1 });
      snack(pnm + ' 1회 기록 · ' + fmtHM(pt0), '되돌리기', function () {
        Sync.send({ k: 'prn', date: pday, m: v, delta: -1 });
        toast('기록을 되돌렸어요');
      });
      return;
    }
    if (a === 'prnundo') {
      Sync.send({ k: 'prn', date: curDay(), m: v, delta: -1 });
      toast('1회 기록을 취소했어요');
      return;
    }
    if (a === 'mood') {
      Sync.send({ k: 'mood', date: curDay(), t: opStamp(curDay()), v: d.mood && d.mood.v === v ? null : v });
      return;
    }
    if (a === 'chip') {
      var arr = (d.chips || []).slice();
      var i = arr.indexOf(v);
      if (i >= 0) arr.splice(i, 1); else arr.push(v);
      Sync.send({ k: 'chips', date: curDay(), t: opStamp(curDay()), v: arr });
      return;
    }
    if (a === 'task') {
      Sync.send({ k: 'task', date: curDay(), t: opStamp(curDay()), m: v, v: !d.tasks[v] });
      return;
    }

    /* 자녀: 설정 */
    if (!App.cfgDraft) App.cfgDraft = clone(st.cfg);
    var cfg = App.cfgDraft;
    if (a === 'caution-preset') {
      var cEl = document.getElementById('caution');
      var cCur = cEl ? cEl.value : ((App.cfgDraft && App.cfgDraft.caution) || '');
      if (cCur.indexOf(v) >= 0) { toast('이미 적혀 있어요'); return; }
      var cNext = (cCur.trim() ? cCur.trim().replace(/[\s,.]+$/, '') + ' · ' : '') + v;
      if (cEl) cEl.value = cNext.slice(0, 160);
      if (App.cfgDraft) App.cfgDraft.caution = cNext.slice(0, 160);
      return;
    }
    if (a === 'toggle-slot') {
      cfg.slots[v] = cfg.slots[v] || { on: false, meal: '식후' };
      cfg.slots[v].on = !cfg.slots[v].on;
      render();
      return;
    }
    if (a === 'slot-anchor') {   /* v6.5 자녀 4-11 격일 기준일을 하루 옮겨 먹는 날·쉬는 날을 바꿉니다 */
      var sidA = t.dataset.slot;
      if (!sidA || !cfg.slots[sidA]) return;
      var ancA = slotCycleCfg(cfg, sidA).anchor || dayKey();
      cfg.slots[sidA].anchor = addDays(ancA, 1);
      render();
      return;
    }
    if (a === 'slot-cycle' || a === 'slot-dow') {
      var sidC = t.dataset.slot;
      if (!sidC || !cfg.slots[sidC]) return;
      var scC = cfg.slots[sidC];
      if (a === 'slot-cycle') {
        var wasWeekly = scC.cycle === 'weekly';
        scC.cycle = v;
        scC.anchor = dayKey();
        /* v6.5 자녀 4-12 주 1회로 바꾸면 기본 요일을 '오늘'로 — 월요일 기본값 때문에 오늘 칸이 바로 사라지던 문제 */
        if (v === 'weekly' && (!wasWeekly || !scC.dow || !scC.dow.length)) scC.dow = [new Date().getDay()];
      } else {
        var dnC = Number(v);
        var arrC = (scC.dow || []).slice();
        var ixC = arrC.indexOf(dnC);
        if (ixC >= 0) arrC.splice(ixC, 1); else arrC.push(dnC);
        arrC.sort(function (x, y) { return x - y; });
        if (!arrC.length) { toast('요일은 하루 이상 골라 주세요'); return; }
        scC.dow = arrC;
      }
      render();
      return;
    }
    /* v7.0.4 오늘 밤 당번 — 이 폰에만 저장(서버·스키마 변경 없음) */
    if (a === 'duty-next') {
      var dnames = dutyNames(st);
      var dcur = dutyPick(st).n;
      var dix = dnames.indexOf(dcur);
      if (dnames.length < 2) { App.dutyEdit = true; render(); dutyFocus(); return; }
      var dnext = dnames[(dix + 1 + dnames.length) % dnames.length];
      dutySave(dnext);
      App.dutyEdit = false;
      toast('오늘 밤 당번: ' + dnext);
      render();
      return;
    }
    if (a === 'duty-edit') {
      App.dutyEdit = true;
      render();
      dutyFocus();
      return;
    }
    if (a === 'duty-save') {
      var dnEl = document.getElementById('dutyName');
      if (!dutySave(dnEl ? dnEl.value : '')) { toast('이름을 한두 글자 적어 주세요'); if (dnEl) { try { dnEl.focus(); } catch (e) {} } return; }
      App.dutyEdit = false;
      toast('오늘 밤 당번을 저장했어요');
      render();
      return;
    }
    if (a === 'goto-name') {
      App.tab = 'settings';
      App.cfgDraft = clone(st.cfg);
      App.cfgSig = JSON.stringify(st.cfg || {});
      render();
      /* v7.0.2 설정 맨 위가 아니라 성함 칸으로 바로 — 키보드가 올라와도 칸이 가려지지 않게 가운데로 */
      var nnEl = document.getElementById('elderName');
      if (nnEl) {
        try { nnEl.scrollIntoView({ block: 'center' }); } catch (e) {}
        try { nnEl.focus({ preventScroll: true }); } catch (e) { try { nnEl.focus(); } catch (e2) {} }
      }
      return;
    }
    if (a === 'toggle-slot-alarm') {
      var acd = clone(alarmCfg({ cfg: cfg }));
      cfg.alarm = cfg.alarm || {};
      cfg.alarm[v] = Object.assign({}, acd[v]);
      cfg.alarm[v].on = !acd[v].on;
      render();
      return;
    }
    if (a === 'toggle-pouch') {
      cfg.pouch = Object.assign({}, DEFAULT_CONFIG.pouch, cfg.pouch || {});
      cfg.pouch.on = !cfg.pouch.on;
      render();
      return;
    }
    if (a === 'meal') {
      var sid = t.dataset.slot;
      cfg.slots[sid] = cfg.slots[sid] || { on: true, meal: '식후' };
      cfg.slots[sid].meal = v;
      render();
      return;
    }
    if (a === 'toggle-prn') {
      (cfg.prn || []).forEach(function (p) { if (p.id === v) p.on = !p.on; });
      render();
      return;
    }
    if (a === 'del-prn') {
      /* v5.5 스위치 바로 옆이라 잘못 누르기 쉬워 — 두 번 눌러 삭제 */
      if (!(App.prnDelArm && App.prnDelArm.id === v && Date.now() - App.prnDelArm.t < 5000)) {
        App.prnDelArm = { id: v, t: Date.now() };
        render();
        toast('한 번 더 누르면 이 약을 목록에서 지워요');
        return;
      }
      App.prnDelArm = null;
      cfg.prn = (cfg.prn || []).filter(function (p) { return p.id !== v; });
      render();
      toast('목록에서 지웠어요 — [설정 저장]을 누르면 반영돼요', 2600);
      return;
    }
    if (a === 'add-prn') {
      var inp = document.getElementById('newPrn');
      var name = (inp && inp.value || '').trim();
      if (!name) { toast('약 이름을 적어 주세요'); return; }
      cfg.prn = cfg.prn || [];
      /* v5.5 같은 이름을 두 번 넣지 않게 */
      if (cfg.prn.some(function (p) { return String(p.label).replace(/\s/g, '') === name.replace(/\s/g, ''); })) {
        toast('이미 목록에 있는 약이에요'); return;
      }
      cfg.prn.push({ id: 'c_' + uid(), ico: '💊', label: name.slice(0, 12), on: true });
      render();
      toast('「' + name.slice(0, 12) + '」을 추가했어요 — [설정 저장]을 누르면 반영돼요', 2600);
      var np = document.getElementById('newPrn');
      if (np) { try { np.focus(); } catch (e) {} }
      return;
    }
    if (a === 'savecfg') {
      var ca = document.getElementById('caution');
      if (ca) cfg.caution = ca.value;
      var nm = document.getElementById('elderName');
      /* v5.9 성함 검증 — 처음 설정할 때 빈칸이면 화면·요약서에 이름이 없게 되므로 막아 둡니다 */
      if (nm && !String(nm.value || '').trim() && !String(st.cfg.elder || '').trim()) {
        toast('어르신 성함을 먼저 적어 주세요 — 화면·진료 요약서에 이름으로 보여요', 4500);
        try { nm.focus(); } catch (e) {}
        return;
      }
      if (nm && nm.value.trim()) cfg.elder = nm.value.trim();
      var cnEl = document.getElementById('careName');
      if (cnEl) cfg.caregiverName = String(cnEl.value || '').replace(/\s+/g, ' ').trim().slice(0, 12);

      /* 약포지 번호 */
      cfg.pouch = Object.assign({}, DEFAULT_CONFIG.pouch, cfg.pouch || {});
      var ptEl = document.getElementById('pouchTotal');
      var psEl = document.getElementById('pouchStart');
      cfg.pouch.total = clampInt(ptEl ? ptEl.value : cfg.pouch.total, 1, 999, 60);
      cfg.pouch.start = clampInt(psEl ? psEl.value : cfg.pouch.start, 1, cfg.pouch.total, 1);
      var pmEl = document.getElementById('pouchMemo');
      if (pmEl) cfg.pouch.memo = String(pmEl.value).replace(/\s+/g, ' ').trim().slice(0, 40);
      var prevP = pouchCfg(st);
      if (cfg.pouch.on && (!prevP.on || cfg.pouch.start !== prevP.start)) {
        cfg.pouch.at = Date.now();  /* 번호 세기를 새로 시작 */
      }

      /* v3.2 약 먹는 알람 시각 */
      cfg.alarm = cfg.alarm || {};
      SLOT_DEF.forEach(function (s) {
        var el = document.getElementById('al_' + s.id);
        var cur = cfg.alarm[s.id] || {};
        var fallback = DEFAULT_CONFIG.alarm[s.id];
        cfg.alarm[s.id] = {
          on: cur.on == null ? true : !!cur.on,
          time: (el && /^\d{2}:\d{2}$/.test(el.value)) ? el.value : (cur.time || fallback.time)
        };
      });

      /* v4.7 우리 약국 */
      var phN = document.getElementById('phName');
      var phP = document.getElementById('phPhone');
      var phA = document.getElementById('phAddr');
      cfg.pharmacy = {
        name: phN ? String(phN.value).trim().slice(0, 30) : String((cfg.pharmacy && cfg.pharmacy.name) || ''),
        phone: phP ? String(phP.value).trim().slice(0, 20) : String((cfg.pharmacy && cfg.pharmacy.phone) || ''),
        addr: phA ? String(phA.value).trim().slice(0, 60) : String((cfg.pharmacy && cfg.pharmacy.addr) || '')
      };
      /* v6.0 약사 상담 기록 — 진료 요약서 '약사 상담 기록' 칸 */
      var pnEl = document.getElementById('phNote');
      if (pnEl) cfg.pharmNote = String(pnEl.value || '').replace(/\s+/g, ' ').trim().slice(0, 200);

      /* v3.4 PIN·푸시는 각자 버튼으로 바로 저장되므로, 설정 저장 때는 최신 값을 그대로 싣습니다 */
      /* v5.9 처방 종료일 · 가족 한마디 */
      var rxEl = document.getElementById('rxEnd');
      /* v6.1 중단·계속은 다른 폰에서 먼저 바뀌었을 수 있어 초안이 아니라 방의 최신 값에서 시작 (설정 저장이 남의 [중단]을 되돌리지 않게) */
      var rxNow = Object.assign({}, DEFAULT_CONFIG.rx, (st.cfg && st.cfg.rx) || {});
      var rxIn = (rxEl && /^\d{4}-\d{2}-\d{2}$/.test(rxEl.value)) ? rxEl.value : '';
      var rxDraftEnd = (App.cfgDraft && App.cfgDraft.rx && App.cfgDraft.rx.end) || '';
      var rxSigEnd = ''; try { rxSigEnd = ((JSON.parse(App.cfgSig || '{}').rx) || {}).end || ''; } catch (eRx) {}
      var rxPrevEnd = rxNow.end || '';
      cfg.rx = rxNow;
      if (rxIn !== rxSigEnd || rxDraftEnd !== rxSigEnd) cfg.rx.end = rxIn;   /* 이 화면에서 직접 바꾼 경우만 */
      /* v6.0 새 종료일을 앞으로 넣으면 중단 상태는 떨어집니다 */
      if (cfg.rx.end !== rxPrevEnd && cfg.rx.end && cfg.rx.stop && cfg.rx.end >= dayKey()) cfg.rx.stop = '';
      var fmEl = document.getElementById('famMsg');
      if (fmEl) cfg.famMsg = String(fmEl.value).replace(/\s+/g, ' ').trim().slice(0, 40);
      cfg.pin = clone((st.cfg && st.cfg.pin) || DEFAULT_CONFIG.pin);
      cfg.push = clone((st.cfg && st.cfg.push) || DEFAULT_CONFIG.push);
      cfg.medPhoto = !!cfg.medPhoto;   /* v5.7 — 설정 화면에서 바로 저장되는 값이라 초안 값을 그대로 씁니다 */
      cfg.careNotes = careNotesOf(cfg);   /* v6.0 약 종류별 주의 문구 */
      cfg.tokens = clone((st.cfg && st.cfg.tokens) || DEFAULT_CONFIG.tokens);

      App.cfgInputs = {};
      Sync.send({ k: 'config', v: clone(cfg), by: roleNow(st) });
      App.cfgSig = JSON.stringify(cfg);
      App.cfgSavedFlash = Date.now();
      updateSaveBar();
      toast(Sync.room === DEMO_ROOM ? '방 설정이 저장됐어요 — 체험이라 이 폰에서만 바뀌어요' : '방 설정이 저장됐어요 — 가족 방 전체에 바로 반영돼요', 2600);   /* v6.5.3 트래블콘솔 15 · v7.2.2 저장 라벨 */
      return;
    }
    /* ---------------- v7.0.5 간편 설정 마법사 ---------------- */
    if (a === 'wiz-open') { openWizard(); return; }
    if (a === 'wiz-count') { if (!App.wiz) return; wizTimesRead(); App.wiz.count = /^[1-4]$/.test(String(v)) ? String(v) : '4'; renderWizard(); return; }
    if (a === 'wiz-who') { if (!App.wiz) return; App.wiz.who = (v === 'senior' || v === 'family') ? v : 'caregiver'; renderWizard(); return; }
    if (a === 'wiz-prev') { if (!App.wiz) return; wizTimesRead(); App.wiz.step = Math.max(1, App.wiz.step - 1); renderWizard(); return; }
    if (a === 'wiz-next') {
      if (!App.wiz) return;
      if (App.wiz.step === 1) { wizTimesRead(); wizSendCfg(); App.wiz.step = 2; renderWizard(); return; }
      if (App.wiz.step === 2) { App.wiz.step = 3; renderWizard(); return; }
      wizFinish('done');
      return;
    }
    if (a === 'wiz-later') { wizFinish('later'); return; }
    if (a === 'wiz-skip') { wizFinish('skip'); return; }
    if (a === 'wiz-shareall') {
      var wsh = App.wiz ? App.wiz.who : 'caregiver';
      App.wiz = null;   /* 공유 창으로 넘김 — 이어서 하기 줄이 남지 않게 완료로 */
      wizSet('done');
      closeSheet();
      App.shareTab = wsh;
      openSheet();
      return;
    }
    /* ---------------- v7.0.5 알림 설정 시트 ---------------- */
    if (a === 'push-sheet') { openPushSheet(); return; }
    if (a === 'push-more') {
      closeSheet();
      App.tab = 'settings';
      App.cfgDraft = clone(st.cfg);
      App.cfgSig = JSON.stringify(st.cfg || {});
      App.cfgInputs = {};
      pwRefresh(false);
      render();
      var gpm = document.getElementById('set-noti');
      if (gpm) { try { gpm.scrollIntoView({ behavior: 'auto', block: 'start' }); } catch (e) { gpm.scrollIntoView(); } }
      return;
    }
    /* v5.5 '아직 안 드신 약' 카드 → 설정의 알림 묶음으로 바로 이동 */
    if (a === 'goto-push') {
      App.tab = 'settings';
      App.cfgDraft = clone(st.cfg);
      App.cfgSig = JSON.stringify(st.cfg || {});
      App.cfgInputs = {};
      pwRefresh(false);
      render();
      var gp = document.getElementById('set-noti');
      if (gp) { try { gp.scrollIntoView({ behavior: 'auto', block: 'start' }); } catch (e) { gp.scrollIntoView(); } }
      return;
    }
    /* v5.5 오른쪽 위 상태 칩을 누르면 무슨 뜻인지 알려 줍니다 */
    if (a === 'sync-help') {
      var qn = Sync.pendingCount();
      toast(!navigator.onLine ? '📴 인터넷이 끊겼어요 — 누른 기록은 이 폰에 저장돼 있다가 연결되면 자동으로 보내져요'
        : qn ? '◐ 아직 서버로 못 보낸 기록 ' + qn + '건이 있어요 — 연결되면 자동으로 보내요. 앱을 닫아도 지워지지 않아요'
        : Sync.status === 'demo' ? '체험 모드예요 — 누른 기록은 이 폰에만 남고 다른 사람에게 보이지 않아요'
        : Sync.status === 'live' ? '● 실시간 공유 중 — 누른 기록이 가족·요양보호사 화면에 바로 보여요'
        : '● 이 폰에만 저장 중 — 서버와 연결되면 자동으로 함께 보내요', 4500);
      return;
    }
    /* v5.5 설정 바로가기 — 묶음 머리로 부드럽게 이동 */
    if (a === 'set-jump') {
      var sj = document.getElementById('set-' + v);
      if (sj && sj.tagName === 'DETAILS') { sj.open = true; App.setOpen = App.setOpen || {}; App.setOpen[v] = true; }   /* v6.5 자녀 접힌 구역은 펼친 뒤 이동 */
      /* v7.0.2 [고급 설정] 안에 있는 구역이면 바깥 접기도 펼칩니다 */
      for (var sjp = sj && sj.parentElement; sjp; sjp = sjp.parentElement) {
        if (sjp.tagName === 'DETAILS' && sjp.classList.contains('set-fold')) { sjp.open = true; App.setOpen = App.setOpen || {}; App.setOpen[sjp.getAttribute('data-fold')] = true; }
      }
      if (sj) {
        try { sj.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }); } catch (e) { sj.scrollIntoView(); }
      }
      return;
    }

    /* 자녀: 일정 — v4.2는 수정·삭제 시트 하나로 처리합니다 */
    if (a === 'sched-new') { openSchedSheet(''); return; }
    if (a === 'sched-edit') { openSchedSheet(v); return; }
    if (a === 'sched-type') {
      if (!App.schedForm) return;
      collectSchedForm();
      App.schedForm.type = v;
      renderSchedSheet();
      return;
    }
    if (a === 'sched-rep') {
      if (!App.schedForm) return;
      collectSchedForm();
      App.schedForm.rep = /^(weekly|monthly)$/.test(String(v || '')) ? String(v) : 'none';
      renderSchedSheet();
      return;
    }
    if (a === 'sched-alarm-toggle') {
      if (!App.schedForm) return;
      collectSchedForm();
      App.schedForm.alarmOn = !App.schedForm.alarmOn;
      renderSchedSheet();
      return;
    }
    if (a === 'sched-alarm-when') {
      if (!App.schedForm) return;
      collectSchedForm();
      App.schedForm.alarmWhen = v;
      App.schedForm.alarmOn = true;
      renderSchedSheet();
      return;
    }
    if (a === 'sched-save') { saveSchedSheet(); return; }
    if (a === 'sched-del') {
      var sfDel = App.schedForm;
      if (!sfDel || sfDel.isNew) return;
      collectSchedForm();
      if (!App.schedDelConfirm) { App.schedDelConfirm = true; renderSchedSheet(); return; }   /* 한 번 더 눌러야 지움 */
      var delTitle = sfDel.title || '일정';
      Sync.send({ k: 'sched', v: st.sched.filter(function (x) { return x.id !== sfDel.id; }) });
      App.schedForm = null;
      App.schedDelConfirm = false;
      closeSheet();
      toast('“' + delTitle + '” 일정을 삭제했어요');
      return;
    }
  });

  /* v5.4 화면 밖 고정 입력칸이 사진을 받으면 여기서 처리합니다.
     · 어느 칸(날짜·끼니)인지는 [📸 약 사진]을 누를 때 기억해 둔 값으로 정합니다
     · 사진을 다 읽은 뒤에 입력칸을 비웁니다 — 읽는 도중 비우면 사진이 사라지는 기기가 있었습니다 */
  function handleSlotPhoto(el) {
    var file = el && el.files && el.files[0];
    var pend = slotPhotoPending();
    var clearInput = function () { try { el.value = ''; } catch (e) {} };
    if (!file) {
      /* 카메라·앨범만 열었다 닫은 경우 */
      App.pendingSlotPhoto = null;
      App.renderHoldUntil = 0;
      return;
    }
    if (!pend) {
      /* v5.5 조용히 버리지 않고 알려 줍니다 */
      clearInput();
      App.renderHoldUntil = 0;
      toast('어느 약 칸의 사진인지 놓쳤어요 — 그 칸의 [📸 약 사진]을 한 번 더 눌러 주세요', 4500);
      return;
    }
    var phDay = /^\d{4}-\d{2}-\d{2}$/.test(String(pend.day || '')) ? pend.day : curDay();
    var phSlot = String(pend.slot || '');
    if (!phSlot || !isImageFile(file)) {
      clearInput();
      App.pendingSlotPhoto = null;
      App.renderHoldUntil = 0;
      if (phSlot) toast('사진 파일을 골라 주세요');
      render();
      return;
    }
    toast('사진을 줄이는 중…');
    compressPhoto(file, function (url) {
      clearInput();
      App.pendingSlotPhoto = null;
      App.renderHoldUntil = 0;
      if (!url) {
        toast('사진을 읽지 못했어요 — 다른 사진으로 해 주세요');
        render();
        return;
      }
      var stP = App.st || derive(Array.from(Sync.ops.values()));
      Sync.send({ k: 'slotphoto', date: phDay, slot: phSlot, ph: url, t: opStamp(phDay, phSlot), by: roleNow(stP) });
      fx(true);
      toast('📸 ' + slotLabel(phSlot) + ' 약 사진을 저장했어요' +
        (Sync.adapter === 'demo' ? ' (체험 모드라 이 기기에만 저장돼요)' : ' — 가족 화면에서도 볼 수 있어요'), 3000);
      if (App.mode === 'senior') { try { renderSelfcareSheet(); } catch (e) {} }
      render();
    });
  }

  document.addEventListener('change', function (e) {
    var el = e.target;
    if (!el) return;
    /* v5.4 먹은 약 사진 — 화면 밖 고정 입력칸 하나로 받습니다 (다시 그려져도 사라지지 않음) */
    if (el.id === 'globalSlotPhotoInput') { handleSlotPhoto(el); return; }
    /* v6.9.3 심평원 엑셀·CSV — 고른 파일을 이 폰에서 읽어 미리보기를 만듭니다 */
    if (el.id === 'hiraFile') {
      var hf = el.files && el.files[0];
      el.value = '';
      if (hf) hiraReadFile(hf);
      return;
    }
    if (el.classList && el.classList.contains('hi-ck')) {
      var hi = App.hira;
      if (!hi || !hi.items) return;
      var hix = +el.getAttribute('data-i');
      if (hi.items[hix]) hi.items[hix].sel = !!el.checked;
      var hgo = document.getElementById('hiraGo'), hn = hiraSelN();
      if (hgo) { hgo.textContent = '선택한 약 ' + hn + '개 목록에 넣기'; hgo.disabled = !hn; }
      var hcnt = document.querySelector('.hi-cnt');
      if (hcnt) hcnt.textContent = hn + '개 고름';
      return;
    }
    if (!el.id) return;
    if (el.id === 'dayPickInp') {
      /* v4.7 날짜 고르기 — 고르는 즉시 그 날짜로 */
      var dv = String(el.value || '');
      if (/^\d{4}-\d{2}-\d{2}$/.test(dv) && dv <= dayKey()) {
        App.viewDay = dv;
        App.dayPick = false;
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }
    if (el.id === 'csA' || el.id === 'csB' || el.id === 'cgA' || el.id === 'cgB') {
      App.consentChk[(el.id === 'csA' || el.id === 'cgA') ? 'a' : 'b'] = !!el.checked;
      var go = document.querySelector(el.id.indexOf('cg') === 0 ?'[data-a="cgcs-ok"]' : '[data-a="cs-ok"]');
      if (go) go.disabled = !(App.consentChk.a && App.consentChk.b);
      var lab = el.parentNode;
      if (lab && lab.classList) lab.classList.toggle('on', !!el.checked);
      return;
    }
    /* v7.2 로그인 시트 — 계정 정보 수집 동의 체크(로그인 버튼과 분리) */
    if (el.id === 'authConsent') {
      authSheetCollect();
      App.authConsent = !!el.checked;
      renderAuthSheet();
      return;
    }
    /* v7.2 회원탈퇴 시트 — 방 처리 라디오 */
    if (el.id === 'acctRoomsDel' || el.id === 'acctRoomsDet') {
      if (App.delSheet) { App.delSheet.choice = el.id === 'acctRoomsDet' ? 'detach' : 'delete'; renderDeleteSheet(); }
      return;
    }
    /* v6.4 1:1 오류 문의 사진 — 골라 넣으면 바로 줄여서 보관(최대 2장) */
    if (el.id === 'supPhoto') {
      var sfile = el.files && el.files[0];
      el.value = '';
      if (!sfile) return;
      /* v6.5 사진 형식만(JPG·PNG·WEBP·HEIC) · 원본 25MB 이하 · 줄이는 동안은 [보내기]를 잠급니다 */
      if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(sfile.type || '')) { toast('사진 파일(JPG·PNG)을 골라 주세요'); return; }
      if (sfile.size > 25 * 1024 * 1024) { toast('사진이 너무 커요 (25MB 이하로 골라 주세요)', 3200); return; }
      supCollect();
      var ssc = supportState();
      if (ssc.photos.length + (ssc.compressing || 0) >= 2) { toast('사진은 2장까지 붙일 수 있어요'); return; }
      ssc.compressing = (ssc.compressing || 0) + 1;
      if (supSheetVisible()) renderSupportSheet();
      compressSupportPhoto(sfile, function (url) {
        var ss = supportState();
        ss.compressing = Math.max(0, (ss.compressing || 0) - 1);
        if (!url) { toast('사진을 줄이지 못했어요 — 다른 사진으로 해 보세요', 3200); if (supSheetVisible()) renderSupportSheet(); return; }
        if (ss.photos.length < 2) ss.photos.push(url);
        if (supSheetVisible()) { renderSupportSheet(); toast('사진을 넣었어요'); }
      });
      return;
    }
    if (el.id === 'medPhoto' || el.id === 'medCam') {
      var file = el.files && el.files[0];
      el.value = '';
      if (!file) return;
      if (!/^image\//.test(file.type || '')) { toast('사진 파일을 골라 주세요'); return; }
      collectMedForm();
      toast('사진을 줄이는 중…');
      compressImage(file, function (url) {
        if (!App.medForm) return;
        if (!url) { toast('사진을 읽지 못했어요'); return; }
        App.medForm.photo = url;
        renderMedSheet();
        toast('사진을 넣었어요');
      });
      return;
    }
    if (el.id === 'memo') {
      Sync.send({ k: 'memo', date: curDay(), t: opStamp(curDay()), v: el.value.trim() });
      return;
    }
    if (el.id === 'caution' && App.cfgDraft) {
      App.cfgDraft.caution = el.value;
      return;
    }
    if (el.id.indexOf('al_') === 0 && App.cfgDraft) {
      var sid = el.id.slice(3);
      App.cfgDraft.alarm = App.cfgDraft.alarm || {};
      App.cfgDraft.alarm[sid] = Object.assign({}, alarmCfg({ cfg: App.cfgDraft })[sid], { time: el.value });
      return;
    }
  });

  /* v5.5 숫자칸(포수·번호·혈압·혈당)을 누르면 전체 선택 — '60'을 지우고 다시 쓰는 수고를 덜어 줌 */
  document.addEventListener('focusin', function (e) {
    var el = e.target;
    if (el && el.tagName === 'INPUT' && el.type === 'number') {
      setTimeout(function () { try { el.select(); } catch (er) {} }, 0);
    }
  });
  /* v5.5 키보드 [완료/엔터] — 새 필요시 약은 바로 추가, 설정 글자칸은 키보드를 닫음 */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.isComposing) return;
    var el = e.target;
    if (!el || el.tagName !== 'INPUT') return;
    if (el.id === 'newPrn') {
      e.preventDefault();
      var addBtn = document.querySelector('[data-a="add-prn"]');
      if (addBtn) addBtn.click();
      return;
    }
    if (App.tab === 'settings' && SET_INPUT_IDS.test(el.id || '')) { e.preventDefault(); try { el.blur(); } catch (er) {} }
  });

  /* v5.5 긴 안내(토스트)는 눌러서 바로 닫을 수 있게 */
  document.addEventListener('click', function (e) {
    if (e.target && e.target.id === 'toast') { e.target.classList.remove('show'); clearTimeout(e.target._t); }
    /* v6.6 설정 스위치(60×34)가 작아 손가락이 빗나가던 문제 — 스위치 하나만 있는 줄은 줄 전체를 눌러도 켜고 끔 */
    var rl = e.target && e.target.closest && e.target.closest('.row-line');
    if (rl && !e.target.closest('button, input, select, textarea, a, label, [data-a]')) {
      var sws = rl.querySelectorAll('button.switch');
      if (sws.length === 1 && rl.querySelectorAll('button, input, select, textarea').length === 1) sws[0].click();
    }
  });

  document.addEventListener('input', function (e) {
    var el = e.target;
    if (!el || !el.id) return;
    /* v6.5 인수인계 — 다른 기록으로 화면이 다시 그려져도 적던 글이 남게 */
    if (el.id === 'handover') { App.hoDraft = el.value; return; }
    /* v6.4 1:1 오류 문의 — 사진을 넣어 화면이 다시 그려져도 적은 글이 남게 */
    if (el.id === 'supTitle' || el.id === 'supBody') {
      var ss0 = supportState();
      if (el.id === 'supTitle') {
        ss0.title = el.value;
        var tc0 = document.getElementById('supTitleCnt');
        if (tc0) tc0.textContent = String(el.value || '').length + '/80';
      } else {
        ss0.body = el.value;
        var c0 = document.getElementById('supBodyCnt');
        if (c0) c0.textContent = String(el.value || '').length + '/2000';
      }
      return;
    }
    /* v7.0.6 한 줄 후기 — 다시 그려도 적은 글이 남게 + 글자 수 */
    if (el.id === 'rvText' || el.id === 'rvNote') {
      var rv0 = rvState();
      if (el.id === 'rvText') {
        rv0.text = el.value;
        var rc0 = document.getElementById('rvCnt');
        if (rc0) rc0.textContent = String(el.value || '').length + '/160';
      } else { rv0.note = el.value; }
      return;
    }
    if (App.tab === 'settings' && SET_INPUT_IDS.test(el.id)) {
      App.cfgInputs = App.cfgInputs || {};
      App.cfgInputs[el.id] = el.value;
      updateSaveBar();
    }
    /* v7.0.2 성함은 적으면 바로 저장 — [설정 저장]을 못 찾아 이름이 빈칸으로 남던 문제 (0.9초 쉬면 저장) */
    if (el.id === 'elderName') {
      clearTimeout(App.nameSaveT);
      var nmHint = document.getElementById('elderNameSaved');
      if (nmHint) nmHint.textContent = '적는 중…';
      App.nameSaveT = setTimeout(function () { saveElderNameNow(); }, 900);
    }
    if (el.id === 'vfTime' || el.id === 'vfSys' || el.id === 'vfDia' || el.id === 'vfPulse' || el.id === 'vfGlu' || el.id === 'vfMemo') {
      collectVitalForm();
      return;
    }
    if (el.id.indexOf('al_') === 0 && App.cfgDraft) {
      var asid = el.id.slice(3);
      App.cfgDraft.alarm = App.cfgDraft.alarm || {};
      App.cfgDraft.alarm[asid] = Object.assign({}, alarmCfg({ cfg: App.cfgDraft })[asid], { time: el.value });
      return;
    }
    if (el.id === 'caution' && App.cfgDraft) App.cfgDraft.caution = el.value;
    if ((el.id === 'pouchTotal' || el.id === 'pouchStart') && App.cfgDraft) {
      App.cfgDraft.pouch = Object.assign({}, DEFAULT_CONFIG.pouch, App.cfgDraft.pouch || {});
      if (el.id === 'pouchTotal') App.cfgDraft.pouch.total = el.value;
      else App.cfgDraft.pouch.start = el.value;
      var tot = clampInt(App.cfgDraft.pouch.total, 1, 999, 60);
      var stv = clampInt(App.cfgDraft.pouch.start, 1, tot, 1);
      var pv = document.getElementById('pouchPreview');
      if (pv) pv.textContent = pouchNum(stv, tot);
    }
    if (el.id === 'pouchMemo' && App.cfgDraft) {
      App.cfgDraft.pouch = Object.assign({}, DEFAULT_CONFIG.pouch, App.cfgDraft.pouch || {});
      App.cfgDraft.pouch.memo = el.value;
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      closeSheet();
      closeReport();
      if (App.photoView) { App.photoView = null; App.photoDelArm = false; render(); }
      if (App.sr) { App.sr = null; render(); }
      if (App.dayPick) { App.dayPick = false; render(); }
      if (App.proud) { App.proud = null; render(); }   /* v6.1 자랑 카드도 Esc 로 닫기 */
    }
    if (e.key === 'Enter' && e.target && (e.target.id === 'rcCode' || e.target.id === 'rcGate')) {
      openRecovery(e.target.id);
      return;
    }
    if (e.key === 'Enter' && e.target && e.target.id === 'memo') e.target.blur();
    if (e.key === 'Enter' && e.target && e.target.id === 'dutyName') {   /* v7.0.4 오늘 밤 당번 이름 */
      var db = document.querySelector('[data-a="duty-save"]');
      if (db) db.click();
      return;
    }
    if (e.key === 'Enter' && e.target && e.target.id === 'handover') {
      var hb = document.querySelector('[data-a="handover-save"]');
      if (hb) hb.click();
    }
  });

  /* =========================================================
     v6.0 — 오류 박멸 · 처방 확인 · 알림 단계 · 바이럴 · 기기 안내
     (v5.9.1 검토에서 남긴 '다음 버전 후보'를 실제 동작으로 옮겼습니다)
     ========================================================= */

  /* ---- 1) 처방 종료 확인 — 날짜가 지나도 조용히 꺼지지 않습니다 ---- */
  function rxAskBanner(st, where) {
    if (!rxAsk(st.cfg)) return '';
    var e = rxEndOf(st.cfg);
    var arm = !!App.rxStopArm;
    if (where === 'senior') {
      /* v6.1 어르신 화면: '약 먹었어요'보다 눈에 띄지 않게 작게, 약국 전화를 먼저.
         (v6.0 은 '네, 계속 먹을게요'가 복약 버튼만큼 커서 헷갈릴 수 있었고,
          '받은 약을 다 드셨어요'는 사실이 아닐 수 있는 단정이었습니다) */
      var tel = String(((st.cfg.pharmacy || {}).phone) || '').replace(/[^0-9+]/g, '');
      /* v6.5 어르신 4-12·8-05·9-02·2-11·5-12 — 계속·중단은 가족이 정합니다. 어르신 화면은 약국 전화와 가족에게 묻기만 */
      return '<div class="rx-ask sr" role="region" aria-label="처방 기간 확인">' +
        '<div class="ra-h">📅 처방이 끝났어요 (' + fmtShort(e) + '까지)</div>' +
        '<div class="ra-s">약은 평소대로 드시고, 약국이나 가족에게 물어보세요</div>' +
        (tel ? '<a class="ra-tel" href="tel:' + esc(tel) + '">📞 약국에 물어보기</a>' : '') +
        '<div class="ra-row"><button type="button" class="ra-b ra-yes" data-a="rx-ask-family">가족에게 물어볼게요</button></div></div>';
    }
    /* v6.1 요양보호사 화면은 알림만 — 계속·중단 결정은 가족·약사 몫입니다 (v6.0 은 요양보호사도 중단할 수 있었음) */
    if (where === 'care') {
      return '<div class="card rx-ask-card"><h3>📅 처방 기간이 끝났어요<span class="side">' + fmtShort(e) + '까지</span></h3>' +
        '<div class="rac-s">가족이 계속·중단을 정하기 전까지 <b>평소대로 복약을 도와 주세요</b>. 약이 떨어졌거나 이상하면 가족에게 알려 주세요.</div>' +
        '<div class="btn-row"><button type="button" class="btn-ghost" data-a="rx-ask-family">가족에게 확인 부탁하기</button></div></div>';
    }
    return '<div class="card rx-ask-card"><h3>📅 처방 기간이 끝났어요<span class="side">' + fmtShort(e) + '까지</span></h3>' +
      '<div class="rac-s">새 처방을 받았는지 확인해 주세요. <b>답하기 전까지는 복약 알림이 그대로</b> 나가고, 어르신 화면에도 같은 질문이 보여요.</div>' +
      '<div class="btn-row"><button type="button" class="btn-primary" data-a="rx-continue">계속 먹어요</button>' +
      '<button type="button" class="btn-ghost" data-a="rx-keep-30">한 달 더</button></div>' +
      '<div class="btn-row" style="margin-top:8px"><button type="button" class="btn-ghost rx-no-btn" data-a="rx-stop">' +
        (arm ? '한 번 더 누르면 중단돼요' : '복약 중단으로 바꾸기') + '</button></div>' +
      '<div class="footnote" style="text-align:left">중단으로 바꾸면 복약 칸이 비워지고 알림도 멈춰요. 기록은 지워지지 않습니다.</div></div>';
  }
  function rxStoppedScreen(st) {
    var s = rxStopOf(st.cfg);
    return '<div class="sr-main">' +
      '<div class="sr-badge late">⏸ 복약을 중단했어요</div>' +
      /* v6.5 어르신 9-15 '쉬는 기간'과 헷갈리지 않게 · 1-13 큰 '다시 시작' 버튼 대신 가족에게 묻기 · 2-12 안내 줄 삭제 */
      '<div class="sr-done-big">' + (s && /^\d{4}-/.test(s) ? fmtShort(s) + '부터 ' : '') + '약을 멈췄어요</div>' +
      '<div class="sr-next">새 처방을 받으셨으면 가족에게 알려 주세요</div>' +
      '<button type="button" class="sr-other" data-a="rx-ask-family">가족에게 물어볼게요</button></div>' +
      rxEndNote(st);
  }

  /* ---- 2) 알림 단계 · 피로 관리 ---- */
  function famFreqLabel(v) {
    return v === 'evening' ? '저녁에 한 번' : v === 'streak' ? '2번 연속 놓칠 때만' : '바로';
  }
  /* 자녀에게 알릴지 — 알림 피로 설정을 따릅니다 */
  function famShouldNotify(st, slotId, event) {
    var c = careCfg(st.cfg);
    if (c.famFreq === 'instant') return true;
    if (c.famFreq === 'evening') return false;   /* 저녁 요약 때 한 번에 */
    /* v6.1 streak: 복용(좋은 소식)은 보내지 않고, 못 먹음이 앞 칸에 이어질 때만.
       v6.0 은 앞 칸을 놓친 상태에서 '복용'을 눌러도 자녀 폰을 울렸습니다. */
    if (event === 'take') return false;
    /* streak: 오늘 이 칸 앞에서 연속으로 놓친 칸이 있을 때만 */
    var d = st.days[dayKey()] || emptyDay();
    var list = activeSlots(st.cfg, dayKey());
    var idx = -1;
    for (var i = 0; i < list.length; i++) if (list[i].id === slotId) idx = i;
    if (idx < 0) return true;
    /* v6.1 '2번 연속' = 바로 앞 칸 하나만 봄 (예전엔 앞 2칸 중 하나만 비어도 보내 '연속'이 아니었음).
       첫 칸이면 어제 마지막 칸을 봅니다. */
    if (idx > 0) { var rec = d.slots[list[idx - 1].id]; return !rec || !!rec.skip; }
    var yk = addDays(dayKey(), -1), yl = activeSlots(st.cfg, yk), yd = st.days[yk];
    if (!yl.length || !yd) return false;
    var yr = yd.slots[yl[yl.length - 1].id];
    return !yr || !!yr.skip;
  }
  /* 밤사이 놓친 약 — 조용한 시간에 걸려 아침까지 알림이 못 나간 칸 */
  function quietMissed(st, day) {
    var c = careCfg(st.cfg);
    if (!c.quietDigest) return [];
    var d = st.days[day] || emptyDay();
    var a = hmMins(c.quietFrom), b = hmMins(c.quietTo);
    if (a === b) return [];
    /* v6.1 자정을 넘는 조용한 시간(22:00~07:00)에서 '밤 10시 이후' 칸은 어제 것입니다.
       v6.0 은 오늘 밤 23시 칸(아직 안 온 약)까지 아침에 '놓친 약'으로 세었습니다. */
    var out = activeSlots(st.cfg, day).filter(function (s) {
      var m = slotStartMin(st.cfg, s.id);
      var inQ = a < b ? (m >= a && m < b) : (m < b);
      var rec = d.slots[s.id];
      return inQ && !rec;   /* v6.2 서버(v61)와 같은 기준: 기록 없는 칸만 ('못 먹음'은 이미 기록·알림됨) */
    });
    if (a > b) {
      var yk = addDays(day, -1), yd = st.days[yk] || emptyDay();
      activeSlots(st.cfg, yk).forEach(function (s) {
        var m = slotStartMin(st.cfg, s.id);
        var rec = yd.slots[s.id];
        if (m >= a && !rec) out.push(Object.assign({}, s, { yday: true }));
      });
    }
    return out;
  }
  function quietDigestCard(st) {
    var c = careCfg(st.cfg);
    if (!c.quietDigest || !c.quietOn) return '';
    var now = nowMins(), end = hmMins(c.quietTo);
    var since = ((now - end) % 1440 + 1440) % 1440;
    if (since > 180) return '';   /* 조용한 시간이 끝난 지 3시간 안에만 */
    var list = quietMissed(st, dayKey());
    if (!list.length) return '';
    return '<div class="card quiet-digest"><h3>🌙 밤사이 놓친 약 ' + list.length + '건</h3>' +
      '<div class="qd-s">조용한 시간(' + esc(quietText(st.cfg)) + ')에 알림이 쉬어서 아침에 모아 알려 드려요.</div>' +
      '<div class="qd-list">' + list.map(function (s) {
        return '<span class="qd-row">' + s.ico + ' ' + (s.yday ? '어젯밤 ' : '') + esc(s.label) + ' ' + esc(slotClock(st.cfg, s.id)) + '</span>';
      }).join('') + '</div>' +
      '<div class="footnote" style="text-align:left">지금 드셔도 되는지는 약사·가족에게 확인해 주세요. 놓친 약을 다음 약과 한꺼번에 드시면 안 됩니다.</div></div>';
  }
  /* 오늘 아직 소식이 없을 때 (Snug식 안부 확인) */
  function nudgeCard(st) {
    var c = careCfg(st.cfg);
    if (!c.nudgeOn) return '';
    var day = dayKey(), d = st.days[day] || emptyDay();
    var slots = activeSlots(st.cfg, day);
    if (!slots.length) return '';
    var any = slots.some(function (s) { return d.slots[s.id]; }) || d.mood || (d.chips && d.chips.length) || d.memo;
    if (any) return '';
    if (nowMins() < hmMins(c.nudgeAt)) return '';
    /* v6.5.3 작심 실사용 2 — 방을 만든 뒤 아직 약 시간이 한 번도 오지 않았으면 '소식 없음'이 아님 */
    if (roomBornMin() >= 0 && !slots.some(function (s) { return slotStartMin(st.cfg, s.id) <= nowMins() && !slotBeforeRoom(st, s.id); })) return '';   /* 오늘 만든 방에만 적용 */
    return '<div class="card nudge"><h3>🫶 오늘 아직 소식이 없어요</h3>' +
      '<div class="nd-s">' + esc(c.nudgeAt) + '이 지나도록 복약 기록이 하나도 없어요. 안부를 한 번 여쭤봐 주세요.</div>' +
      '<div class="btn-row">' +
        '<button type="button" class="btn-ghost" data-a="share-link" data-v="caregiver">요양보호사에게 링크 보내기</button>' +
        /* v6.1 약국이 아니라 어르신·가족에게 묻는 안부 문자 (받는 사람은 문자 앱에서 고름) */
        '<a class="btn-ghost" style="text-decoration:none;display:flex;align-items:center;justify-content:center" href="' + esc(smsHref('', '오늘 약 드셨어요? 안심핑에 아직 기록이 없어서 여쭤봐요 😊')) + '">안부 문자 쓰기</a>' +   /* v6.2 아이폰 문자 본문 */
      '</div>' +
      '<div class="footnote" style="text-align:left">안부 알림은 잠금 화면 푸시로도 같은 시각에 한 번 나가요.</div></div>';
  }
  /* 저녁 요약 (알림 피로 설정이 [저녁에 한 번]일 때) */
  function eveningDigestCard(st) {
    var c = careCfg(st.cfg);
    if (c.famFreq !== 'evening') return '';
    if (nowMins() < hmMins(c.eveningAt)) return '';
    var day = dayKey(), d = st.days[day] || emptyDay();
    var slots = activeSlots(st.cfg, day);
    if (!slots.length) return '';
    var done = slots.filter(function (s) { return d.slots[s.id] && !d.slots[s.id].skip; }).length;
    var miss = slots.filter(function (s) { return !d.slots[s.id] || d.slots[s.id].skip; }).length;
    return '<div class="card digest"><h3>🌆 오늘 정리<span class="side">' + esc(c.eveningAt) + ' 기준</span></h3>' +
      '<div class="dg-line">복약 <b>' + done + '/' + slots.length + '</b>' + (miss ? ' · 남은 약 <b>' + miss + '</b>칸' : ' · 모두 챙겼어요') + '</div>' +
      (miss ? '<div class="btn-row"><button type="button" class="btn-ghost" data-a="goto-today">남은 약 보기</button></div>' : '') + '</div>';
  }
  /* 알림 0개인 날 — 조용했다는 것을 자랑거리로 */
  function quietStreak(st) {
    var n = 0, empty = 0;
    for (var i = 0; i < 60; i++) {
      var k = addDays(dayKey(), -i);
      var slots = activeSlots(st.cfg, k);
      /* v6.1 격일·주 1회 약의 '쉬는 날'이나 중단 기간은 건너뛰기 (예전엔 거기서 끊겨 0일로 보였음) */
      if (!slots.length || rxStoppedOn(st, k)) { if (++empty > 14) break; continue; }
      empty = 0;   /* v6.2 '연속으로' 빈 날만 셈 — 주 1회 약이 누적 14일에서 잘리던 문제 */
      var d = st.days[k] || emptyDay();
      var allDone = slots.every(function (s) { return d.slots[s.id] && !d.slots[s.id].skip; });
      if (!allDone) {
        if (i === 0) continue;   /* 오늘은 아직 진행 중 */
        break;
      }
      n++;
    }
    return n;
  }
  function quietDayCard(st) {
    if (Sync.room === DEMO_ROOM) return '';
    var n = quietStreak(st);
    if (n < 1) return '';
    /* v6.5 자녀 8-3 오늘 늦은 약이 있으면 '빠짐없이 챙겼어요'와 어긋나므로 숨김 */
    var qdD = st.days[dayKey()] || emptyDay();
    if (activeSlots(st.cfg, dayKey()).some(function (s) { return !qdD.slots[s.id] && slotState(st.cfg, s.id).cls === 'late' && !slotBeforeRoom(st, s.id); })) return '';
    /* v6.1 '알림 0개'는 사실과 달라요(어르신 폰 약 알람은 매일 울림) — '놓친 약 0번'으로 */
    return '<div class="card quiet-day"><div class="qdc-n">' + n + '일째 놓친 약 0번</div>' +
      '<div class="qdc-s">' + esc(st.cfg.elder || '어르신') + ' 약을 빠짐없이 챙긴 날이 이어지고 있어요. 조용한 게 제일 좋은 소식이에요.</div>' +
      '<div class="btn-row"><button type="button" class="btn-ghost" data-a="save-quiet-img">🖼 오늘도 조용했어요 — 이미지 저장</button></div></div>';
  }

  /* ---- 3) 어르신 자랑 카드 (어르신이 자녀에게 보내는) ---- */
  function proudStats(st) {
    var day = dayKey(), d = st.days[day] || emptyDay();
    var slots = activeSlots(st.cfg, day);
    var done = slots.filter(function (s) { return d.slots[s.id] && !d.slots[s.id].skip; }).length;
    return { done: done, total: slots.length, all: slots.length > 0 && done === slots.length, week: quietStreak(st) };
  }
  function proudButton(st) {
    if (viewOnly(st)) return '';
    var p = proudStats(st);
    if (!p.total || !p.done) return '';   /* v6.5 어르신 1-11·[62] 아직 한 번도 안 드셨으면 숨김 */
    /* v6.5 어르신 T69 — 무엇이 가는지 버튼에 그대로 */
    return '<button type="button" class="sr-proud' + (p.all ? ' on' : '') + '" data-a="proud-open">' +
      '<span aria-hidden="true">🎉</span> ' + (p.all ? '오늘 약 다 챙겼어요 — 자녀에게 자랑하기' : '자녀에게 「오늘 ' + p.done + '/' + p.total + ' 챙겼어요」 보내기') + '</button>';
  }
  function proudOverlay(st) {
    if (!App.proud) return '';
    var p = proudStats(st);
    var msg = '[' + (st.cfg.elder || '어르신') + '] 오늘 약 ' + p.done + '/' + p.total + ' 챙겼어요' +
      (p.week ? ' · ' + p.week + '일째 빠짐없이' : '') + ' — 안심핑';
    return '<div class="srm proud" role="dialog" aria-modal="true" aria-label="자녀에게 자랑하기">' +
      '<div class="srm-head"><b>자녀에게 자랑하기</b><button class="srm-x" data-a="proud-close" aria-label="닫기">✕</button></div>' +
      '<div class="pr-card"><div class="pr-big">' + (p.all ? '✓ 오늘 약 다 챙겼어요' : '오늘 ' + p.done + '/' + p.total + ' 챙겼어요') + '</div>' +
        '<div class="pr-who">' + esc(st.cfg.elder || '어르신') + (p.week ? ' · ' + p.week + '일째' : '') + '</div>' +
        '<div class="pr-date">' + fmtKo(dayKey()) + '</div></div>' +
      '<button class="sr-btn" data-a="proud-share">카톡으로 보내기</button>' +
      '<button class="sr-btn sr-skipwhy" data-a="proud-save">그림으로 저장</button>' +
      '<span class="sr-only">보내는 내용: ' + esc(msg) + '</span>' +   /* v6.5 어르신 2-17 카드와 같은 말이라 화면에서는 뺌 */
      '<button class="srm-back" data-a="proud-close">닫기</button></div>';
  }
  /* v6.1 만든 그림을 폰에서는 공유 창(카톡 바로 보내기)으로, 안 되면 파일로 저장 */
  function pngOut(blob, name, okMsg) {
    if (!blob) { toast('그림을 만들지 못했어요'); return; }
    var dl = function () {
      try {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click();
        setTimeout(function () { try { URL.revokeObjectURL(url); a.remove(); } catch (e) {} }, 1500);
        toast(okMsg + ' — 사진첩·다운로드에서 카톡으로 보낼 수 있어요', 4500);
      } catch (e) { toast('저장하지 못했어요'); }
    };
    try {
      var f = typeof File !== 'undefined' ? new File([blob], name, { type: 'image/png' }) : null;
      if (f && navigator.canShare && navigator.canShare({ files: [f] }) && /Android|iPhone|iPad/i.test(navigator.userAgent || '')) {
        navigator.share({ files: [f], title: '안심핑' }).then(function () { toast(okMsg, 3000); })
          .catch(function (e) { if (!e || e.name !== 'AbortError') dl(); });
        return;
      }
    } catch (e) {}
    dl();
  }
  function saveProudImage(st) {
    try {
      var p = proudStats(st);
      var W = 900, H = 900;
      var c = document.createElement('canvas'); c.width = W; c.height = H;
      var g = c.getContext('2d');
      var F = '"Pretendard Variable",Pretendard,-apple-system,"Malgun Gothic",sans-serif';
      g.fillStyle = '#ECFDF5'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#047857'; g.fillRect(0, 0, W, 26);
      g.textAlign = 'center';
      g.fillStyle = '#047857'; g.font = '800 120px ' + F;
      g.fillText('✓', W / 2, 300);
      g.fillStyle = '#0F172A'; g.font = '800 58px ' + F;
      g.fillText(p.all ? '오늘 약 다 챙겼어요' : '오늘 ' + p.done + '/' + p.total + ' 챙겼어요', W / 2, 450);
      g.fillStyle = '#047857'; g.font = '700 40px ' + F;
      g.fillText(String((st.cfg.elder || '어르신') + (p.week ? ' · ' + p.week + '일째' : '')).slice(0, 20), W / 2, 540);
      g.fillStyle = '#55657A'; g.font = '600 30px ' + F;
      g.fillText(fmtKo(dayKey()), W / 2, 610);
      g.fillStyle = '#7C8A99'; g.font = '600 24px ' + F;
      g.fillText('안심핑 · 가족과 함께 보는 복약 기록', W / 2, H - 60);
      c.toBlob(function (blob) { pngOut(blob, 'ansim-proud-' + dayKey() + '.png', '자랑 카드를 만들었어요'); }, 'image/png');
    } catch (e) { toast('그림을 만들지 못했어요'); }
  }

  function saveQuietImage(st) {
    try {
      var n = quietStreak(st);
      var W = 900, H = 900;
      var c = document.createElement('canvas'); c.width = W; c.height = H;
      var g = c.getContext('2d');
      var F = '"Pretendard Variable",Pretendard,-apple-system,"Malgun Gothic",sans-serif';
      g.fillStyle = '#F8FAFC'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#0F172A'; g.fillRect(0, 0, W, 20);
      g.textAlign = 'center';
      g.fillStyle = '#047857'; g.font = '800 140px ' + F;
      g.fillText(String(n), W / 2, 300);
      g.fillStyle = '#0F172A'; g.font = '800 56px ' + F;
      g.fillText('일째 놓친 약 0번', W / 2, 400);
      g.fillStyle = '#55657A'; g.font = '600 32px ' + F;
      g.fillText(('(' + (st.cfg.elder || '어르신') + ')').slice(0, 22), W / 2, 470);
      g.font = '600 28px ' + F;
      g.fillText('조용한 게 제일 좋은 소식이에요', W / 2, 560);
      g.fillStyle = '#7C8A99'; g.font = '600 22px ' + F;
      g.fillText('안심핑 · 가족과 함께 보는 복약 기록 · ' + fmtShort(dayKey()), W / 2, H - 60);
      c.toBlob(function (blob) { pngOut(blob, 'ansim-quiet-' + dayKey() + '.png', '이미지를 만들었어요'); }, 'image/png');
    } catch (e) { toast('이미지를 만들지 못했어요'); }
  }

  /* ---- 4) 글씨 크기 첫 실행 질문 (숨은 설정 대신 한 번 물어봅니다) ---- */
  function bigAskNeeded() {
    if (App.mode !== 'senior' || Sync.room === DEMO_ROOM) return false;
    if (lsGet(devKey('bigask'))) return false;
    return !lsGet(devKey('big'));
  }
  function bigAskCard() {
    if (!bigAskNeeded()) return '';
    /* v6.5 어르신 1-04 고른 것처럼 보이던 강조를 빼고, 버튼 글씨를 그 크기로 그려 미리보기 · 2-08 보조 문장 삭제 */
    return '<div class="card big-ask"><h3>🔍 글씨가 잘 보이시나요?</h3>' +
      '<div class="ba-row">' +
        '<button type="button" class="ba-b ba-0" data-a="big-ask" data-v="0">이 정도가 좋아요</button>' +
        '<button type="button" class="ba-b ba-1" data-a="big-ask" data-v="1">크게 보여 주세요</button>' +
        '<button type="button" class="ba-b ba-2" data-a="big-ask" data-v="2">아주 크게</button>' +
      '</div></div>';
  }

  /* ---- 5) 약 종류별 주의 문구 (약사 감수 문구 세트) ---- */
  var CARE_NOTES = [
    { id: 'dm', t: '당뇨약', s: '식사와 함께 드세요. 드시지 못했을 때 임의로 두 배 드시면 안 돼요.' },
    { id: 'anticoag', t: '항응고제', s: '멍·코피가 잦거나 검은 변이 보이면 바로 약국·병원에 알려 주세요.' },
    { id: 'thyroid', t: '갑상선약', s: '아침 공복에 물과 함께 드시고, 30분 뒤에 식사하세요.' },
    { id: 'bp', t: '혈압약', s: '어지러우실 때는 앉아서 재어 보고, 일어나실 때는 천천히 움직이세요.' },
    { id: 'sleep', t: '수면제', s: '드신 뒤에는 운전·계단을 피하시고, 밤중에 일어나실 때 천천히 움직이세요.' },
    { id: 'pain', t: '진통소염제', s: '빈속에 드시면 속이 쓰릴 수 있어요. 식후에 드세요.' }
  ];
  function careNotesOf(cfg) {
    var a = (cfg && cfg.careNotes) || [];
    return Array.isArray(a) ? a.filter(function (id) { return CARE_NOTES.some(function (n) { return n.id === id; }); }) : [];
  }
  function careNotesCard(st) {
    var ids = careNotesOf(st.cfg);
    if (!ids.length) return '';
    return '<div class="sr-caution care-notes"><div class="src-lab">💊 약 종류별 주의</div>' +
      ids.map(function (id) {
        var n = null; CARE_NOTES.forEach(function (x) { if (x.id === id) n = x; });
        return n ? '<div class="cn-row"><b>' + esc(n.t) + '</b> ' + esc(n.s) + '</div>' : '';
      }).join('') + '</div>';
  }

  /* ---- 6) 기기 안내 (아이폰 홈 화면 · 안드로이드 절전 예외) ---- */
  function deviceGuideBanner(st) {
    if (Sync.room === DEMO_ROOM) return '';
    if (App.guideOff) return '';
    /* v7.0.2 첫 화면 배너 다이어트 — 안내는 한 번에 하나: 카톡 안 브라우저 띠가 떠 있거나, 첫 할 일 카드가 있을 때는 미룹니다.
       오늘 체크 탭에만 (설정 → 이 기기에서 언제든 다시 볼 수 있음) */
    if (App.tab !== 'today') return '';
    if (App.inApp && !App.inAppOff) return '';
    if (firstDoShown(st)) return '';
    /* v6.8 아이폰 '홈 화면에 추가' 안내는 화면 맨 아래 띠(a2hsBar)가 맡습니다 — 같은 말 두 번 안 하게 여기선 뺌 */
    var ios = false;
    var sam = /Samsung|SM-|Galaxy/i.test(navigator.userAgent || '') && !App.ios;
    if (!sam) return '';
    if (lsGet(devKey('guideok'))) return '';
    return '<div class="card dev-guide"><h3>' + (ios ? '📲 아이폰은 홈 화면에 추가해야 알림이 와요' : '🔋 갤럭시는 절전 예외를 켜야 알림이 와요') + '</h3>' +
      '<div class="dg-s">' + (ios
        ? '사파리 아래 <b>공유</b> → <b>홈 화면에 추가</b>를 하면 잠금 화면 알림이 켜집니다. 주소창 없이 앱처럼 열려요.'
        : '설정 → 배터리 → <b>백그라운드 사용 제한</b>에서 이 사이트(크롬)를 <b>제한 없음</b>으로 바꿔 주세요. 절전이 켜지면 알림이 늦거나 사라져요.') + '</div>' +
      '<div class="btn-row"><button type="button" class="btn-ghost" data-a="pw-guide">그림으로 보기</button>' +
      '<button type="button" class="btn-ghost" data-a="guide-ok">확인했어요</button></div></div>';
  }

  /* ---- 7) 자동 잠금 (공용 태블릿·분실 대비) ---- */
  function idleLockMin() { return clampInt(lsGet(devKey('idlelock')), 0, 60, 0); }
  function touchIdle() { App.idleAt = Date.now(); }

  /* ---- 8) 주간 종이 체크표 (냉장고에 붙이는 백업) ---- */
  function openWeekPrint() {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var w = window.open('', '_blank');
    if (!w) { toast('팝업이 막혔어요 — 브라우저 설정에서 허용해 주세요'); return; }
    /* v6.1 머리줄과 칸 수가 맞게 — 이번 주에 한 번이라도 쓰는 칸만 열로, 그날 없는 칸은 '—' */
    var weekDays = [], used = {};
    for (var i = 0; i < 7; i++) {
      var k = addDays(dayKey(), i);
      var on = {};
      activeSlots(st.cfg, k).forEach(function (s) { on[s.id] = 1; used[s.id] = 1; });
      weekDays.push({ k: k, on: on });
    }
    var cols = SLOT_DEF.filter(function (s) { return used[s.id]; });
    if (!cols.length) { try { w.close(); } catch (e) {} toast('이번 주에 켜진 약 칸이 없어요 — [⚙️ 설정 → 💊 약 시간]에서 먼저 켜 주세요', 4000); return; }
    var rows = weekDays.map(function (wd) {
      return '<tr><td>' + fmtShort(wd.k) + ' (' + DOW[parseDay(wd.k).getDay()] + ')</td>' +
        cols.map(function (s) { return '<td class="c">' + (wd.on[s.id] ? '☐ ' + esc(slotClock(st.cfg, s.id)) : '—') + '</td>'; }).join('') +
        '<td></td></tr>';
    }).join('');
    var head = '<tr><th>날짜</th>' + cols.map(function (s) { return '<th class="c">' + s.ico + ' ' + esc(s.label) + '</th>'; }).join('') + '<th>메모</th></tr>';
    var html = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>안심핑 주간 체크표</title>' +
      /* v6.1 어르신이 냉장고에서 읽게 글씨를 키우고, 가로 인쇄·약국 연락처·확인 칸 */
      '<style>@page{size:A4 landscape;margin:12mm}body{font-family:"Malgun Gothic",sans-serif;padding:18px;color:#111}h1{font-size:26px;margin:0 0 6px}' +
        'table{border-collapse:collapse;width:100%;margin-top:10px}th,td{border:1.5px solid #333;padding:14px 8px;font-size:18px}th{background:#F1F5F9}' +
        '.c{text-align:center;white-space:nowrap}.ft{margin-top:12px;font-size:15px;color:#333}@media print{button{display:none}}</style></head><body>' +
      '<h1>' + esc(st.cfg.elder || '어르신') + ' · 주간 복약 체크표</h1>' +
      '<p>' + fmtKo(dayKey()) + ' ~ ' + fmtKo(addDays(dayKey(), 6)) + ' · 폰 기록과 함께 종이에도 남겨 두세요.</p>' +   /* v6.5 어르신 9-13 */
      '<table>' + head + rows + '</table>' +
      ((st.cfg.pharmacy && st.cfg.pharmacy.phone) ? '<p class="ft">💊 ' + esc(st.cfg.pharmacy.name || '약국') + ' ☎ ' + esc(st.cfg.pharmacy.phone) + ' · 약을 놓쳤을 때 두 번 몰아 드시지 말고 먼저 물어보세요</p>' : '<p class="ft">약을 놓쳤을 때 두 번 몰아 드시지 말고 약국에 먼저 물어보세요</p>') +
      '<p style="font-size:13px;color:#555">안심핑 · 이 표는 종이 백업용입니다. 드신 칸에 ✓, 못 드신 칸에 ✕ 를 적어 주세요.</p>' +
      '<button type="button" id="pbtn" style="font-size:18px;padding:12px 22px;margin-top:10px">🖨 인쇄</button></body></html>';
    w.document.write(html);
    w.document.close();
    /* v6.1 새 창은 이 페이지의 CSP(script-src 'self')를 물려받아 onclick 이 막힙니다 — 여기서 연결 */
    try {
      var pb = w.document.getElementById('pbtn');
      if (pb) pb.addEventListener('click', function () { try { w.focus(); w.print(); } catch (e) {} });
    } catch (e) {}
  }

  /* ---- 9) 서버 상태 (크론이 실제로 돌았는지) ---- */
  function cronStatusLine(st) {
    var s = App.cronState;
    if (!s) return '서버 스케줄 10분 단위 · 마지막 확인 전';
    if (!s.ok) return '서버 상태를 읽지 못했어요 · ' + esc(String(s.msg || ''));
    if (!s.last) return '서버 스케줄 연결됨 · 아직 실행 기록 없음';
    /* v6.1 서버는 한국 시각을 시간대 없이 돌려줍니다 — +09:00 을 붙여 해외 폰에서도 맞게 */
    var ls = String(s.last);
    var t = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(ls) ? ls : ls + '+09:00').getTime();
    if (!isFinite(t)) return '서버 스케줄 연결됨 · 실행 시각을 읽지 못했어요';
    var mins = Math.max(0, Math.round((Date.now() - t) / 60000));
    var late = mins > 30;
    return '마지막 실행 ' + (mins < 1 ? '방금' : mins < 60 ? mins + '분 전' : mins < 2880 ? Math.round(mins / 60) + '시간 전' : Math.round(mins / 1440) + '일 전') +
      (s.version ? ' · ' + esc(s.version) : '') + (late ? ' · ⚠ 30분 넘게 안 돌았어요 — 아래 [1:1 오류 문의]로 알려 주세요' : '') +   /* v6.5 자녀 10-1 */
      (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(s.roomLast || '')) ? ' · 이 방 마지막 리마인드 ' + esc(String(s.roomLast).slice(5, 10).replace('-', '/')) + ' ' + esc(String(s.roomLast).slice(11, 16)) : ' · 이 방은 아직 리마인드 발송 기록 없음');
  }

  /* v6.0 체크 뒤 음성 안내 — '다음 약은 저녁 7시'까지 알려 줍니다 */
  function nextDosePhrase(st, doneId) {
    var now = nowMins(), best = null, left = [], dd = (st.days && st.days[dayKey()]) || emptyDay();
    activeSlots(st.cfg, dayKey()).forEach(function (s) {
      if (s.id === doneId) return;   /* v6.5 어르신 — 방금 누른 칸(아직 화면 상태에 안 들어감)도 '다음 약'이 아님 */
      if (dd.slots && dd.slots[s.id]) return;   /* v6.1 이미 기록한 칸(방금 누른 칸 포함)은 '다음 약'이 아님 */
      var m = slotStartMin(st.cfg, s.id);
      if (m > now + 1) { if (!best || m < best.m) best = { s: s, m: m }; }
      else left.push(s.label);   /* v6.5 어르신 4-04 — 시간이 지났는데 기록이 없는 칸 */
    });
    var skipped = Object.keys(dd.slots || {}).some(function (id) { return dd.slots[id] && dd.slots[id].skip; });
    var out = '';
    if (left.length) out += ' 아직 ' + left.join(', ') + '약 기록이 남았어요.';
    /* v6.5 어르신 2-21 — '저녁 19:00' 대신 '저녁 7시' */
    if (best) out += ' 다음 약은 ' + best.s.label + koSep(st.cfg, best.s.id) + koClock(st.cfg, best.s.id) + josaOf(koClock(st.cfg, best.s.id), '이에요', '예요') + '.';
    if (!best && !left.length) out += skipped ? ' 오늘 약 기록을 마쳤어요.' : ' 오늘 약은 다 드셨어요. 수고하셨어요.';
    return out;
  }

  /* ---- 11) 형제·자매 보기 전용 링크 ---- */
  function viewLinkFor(st) {
    /* v6.3 보기 열쇠가 있으면 그것을 씁니다 — 서버가 쓰기를 거절하는 진짜 읽기 전용 */
    var vk = tokenFor(st, 'view');
    if (vk && vk !== '~') return linkFor('view', st);
    /* v6.5 보기 열쇠가 없으면 링크를 만들지 않습니다 — 예전처럼 가족 열쇠에 view=1 만 붙이면
       받은 사람이 view=1 을 지우는 것만으로 가족 권한을 얻습니다 */
    return '';
  }
  function viewOnlyBanner(st) {
    if (!viewOnly(st)) return '';
    /* v6.1 [내 화면으로 돌아가기]는 이 링크를 '미리 본' 가족 본인 기기에만 — 받은 사람이 눌러 풀 수 없게 */
    return '<div class="view-only"><b>👀 보기 전용 링크</b><span>형제·자매에게 보낸 보기 전용 화면이에요. 이 화면에서는 체크·설정을 바꿀 수 없고, 기록은 그대로 보여요.' + (Sync.serverMode === 'view' || App.mode === 'view' ? ' (서버에서도 바꿀 수 없게 막혀 있어요)' : '') + '</span>' +
      (App.viewSelf ? '<button type="button" class="vo-full" data-a="view-off">내 화면으로 돌아가기</button>' : '') + '</div>';
  }
  /* v6.7 공유 장치 — 받은 사람이 '우리 집에도' 쓰게 하는 한 줄 (어르신 화면에는 없음, 숨기기 가능)
     ref=share-v / share-c 는 방에 저장하지 않고, 익명 집계(날짜·사건 이름·건수)로만 셉니다 */
  function shareAppUrl(kind) {
    return location.origin + location.pathname + '?ref=share-' + (kind === 'c' ? 'c' : 'v');
  }
  function shareHidden(kind) { return lsGet('ansim:sharehide:' + kind) === '1'; }
  function viewShareFoot(st) {
    if (!viewOnly(st) || App.viewSelf || Sync.room === DEMO_ROOM || shareHidden('v')) return '';
    return '<div class="share-foot">' +
      '<a href="' + esc(shareAppUrl('v')) + '" target="_blank" rel="noopener">👨‍👩‍👧 우리 부모님 약도 이렇게 보기 <small>30초 · 무료</small></a>' +
      '<button type="button" class="sf-x" data-a="share-hide" data-v="v" aria-label="이 안내 숨기기">✕</button>' +
    '</div>';
  }
  function careShareCard(st) {
    if (viewOnly(st) || Sync.room === DEMO_ROOM || shareHidden('c')) return '';
    return '<div class="card share-card"><h3>🏠 다른 어르신 댁에도 쓰기</h3>' +
      '<p class="sc-txt">돌보는 다른 댁 가족에게 소개해 주세요.<br>무료, 가입 없음.</p>' +
      '<div class="sc-btns">' +
        '<button type="button" class="btn-primary" data-a="share-app" data-v="c">그 댁 가족에게 소개 보내기</button>' +
        '<button type="button" class="btn-ghost" data-a="share-hide" data-v="c">숨기기</button>' +
      '</div></div>';
  }
  /* 첫 화면을 share-* · blog · qr 로 열었으면 7일 안에 만든 방을 익명으로 셉니다 */
  function shareRefKind() {
    var r = String(lsGet('ansim:ref') || '');
    var at = Number(lsGet('ansim:refat') || 0);
    if (!at || Date.now() - at > 7 * 86400000) return '';
    return refKindOf(r);
  }

  /* ---- 10) 인수인계 '지난번 메모' (기억하기) ---- */
  function prevHandovers(st, day, n) {
    var out = [];
    /* v6.1 고른 날보다 '이전' 메모만, 날짜마다 가장 최근 것 하나만 (예전엔 미래 날짜·같은 날 수정 전 메모까지 섞임) */
    (st.events || []).filter(function (o) { return o.k === 'handover' && o.v && String(o.date || '') < String(day || ''); })
      .sort(function (a, b) { return (b.t || 0) - (a.t || 0); }).forEach(function (o) {
        if (out.length >= (n || 2)) return;
        if (out.some(function (x) { return x.v === String(o.v) || x.day === o.date; })) return;
        out.push({ day: o.date, v: String(o.v), t: o.t });
      });
    return out;
  }

  /* ---------------- 시작 ---------------- */
  /* =========================================================
     v5.9 — 돌봄 완성도 업데이트
     복약 안전(몰아 먹기·리필·처방 종료) · 알림(조용한 시간·이력) ·
     접근성(2단계 글씨·음성·화면 켜짐) · 가족/요양보호사 도구
     ========================================================= */
  function careCfg(cfg) {
    var c = Object.assign({}, DEFAULT_CONFIG.care, (cfg && cfg.care) || {});
    var ok = function (t, d) { return /^\d{1,2}:\d{2}$/.test(String(t || '')) ? String(t) : d; };
    c.quietFrom = ok(c.quietFrom, '22:00');
    c.quietTo = ok(c.quietTo, '07:00');
    /* v6.0 — 숫자·선택 값이 깨져도 화면이 멈추지 않게 보정 */
    c.escCare = clampInt(c.escCare, 5, 120, 15);
    c.escFam = clampInt(c.escFam, 15, 240, 60);
    if (c.escFam < c.escCare + 5) c.escFam = c.escCare + 5;
    c.repeat = clampInt(c.repeat, 1, 3, 2);
    c.eveningAt = ok(c.eveningAt, '20:00');
    c.nudgeAt = ok(c.nudgeAt, '12:00');
    if (['instant', 'evening', 'streak'].indexOf(String(c.famFreq)) < 0) c.famFreq = 'instant';
    return c;
  }
  /* v6.0 처방 상태 — 끝났는지, 답을 기다리는지, 중단했는지 */
  /* v6.1 — 바로 저장되는 설정을 바꿀 때 '저장된 값' 서명에도 같은 변경만 반영 (초안의 다른 입력은 지우지 않음) */
  /* v6.2 받침 있으면 a(을·이·은·으로), 없으면 b */
  function josaOf(w, a, b) {
    var t = String(w || '').replace(/[\s\)\]」』'"]+$/, ''), c = t.charCodeAt(t.length - 1);
    if (c >= 0xAC00 && c <= 0xD7A3) return (c - 0xAC00) % 28 ? a : b;
    return /[0-9]$/.test(t) ? ('013678'.indexOf(t.slice(-1)) >= 0 ? a : b) : a;
  }
  function sigPatch(key, patch) {
    try { var sg = JSON.parse(App.cfgSig || '{}'); sg[key] = Object.assign({}, DEFAULT_CONFIG[key] || {}, sg[key] || {}, patch || {}); App.cfgSig = JSON.stringify(sg); } catch (e) {}
  }
  function rxStopOf(cfg) {
    var r = (cfg && cfg.rx) || {};
    return /^\d{4}-\d{2}-\d{2}$/.test(String(r.stop || '')) ? String(r.stop) : '';
  }
  function rxAsk(cfg) {
    var e = rxEndOf(cfg);
    if (!e || rxStopOf(cfg)) return false;
    return dayKey() > e;
  }
  function rxAskish(cfg) { return rxAsk(cfg); }
  /* v6.1 복약 중단 기간 — 지금 중단 중인 날 + 처방 응답 기록(rxnote)의 중단~다시 시작 구간.
     진료 요약·조용한 날 집계에서 이 기간을 '누락'으로 세지 않게 합니다. */
  function rxStopRanges(st) {
    var ev = ((st && st.rxLog) || []).slice().sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
    var out = [], cur = null;
    ev.forEach(function (o) {
      var act = String(o.act || ''), dk = o.at ? dayKey(kd(o.at)) : '';
      if (act === 'stop') { if (!cur) cur = { from: /^\d{4}-\d{2}-\d{2}$/.test(String(o.stop || '')) ? String(o.stop) : dk }; }
      else if (cur && (act === 'resume' || act === 'continue' || act === 'extend')) { cur.to = dk; out.push(cur); cur = null; }
    });
    var s = rxStopOf(st && st.cfg);
    if (s) out.push({ from: s, to: '' });
    return out;
  }
  function rxStoppedOn(st, day) {
    return rxStopRanges(st).some(function (r) { return r.from && day >= r.from && (!r.to || day < r.to); });
  }
  function rxStateText(cfg) {
    if (rxStopOf(cfg)) return '중단함';
    if (rxAsk(cfg)) return '확인 필요';
    var e = rxEndOf(cfg);
    return e ? fmtShort(e) + '까지' : '기한 없음';
  }
  function hmMins(t) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
    return m ? clampInt(m[1], 0, 23, 0) * 60 + clampInt(m[2], 0, 59, 0) : 0;
  }
  /* 조용한 시간(기본 밤 10시~아침 7시) — 이 시간에는 이 기기 알람을 울리지 않습니다 */
  function quietNow(cfg) {
    var c = careCfg(cfg);
    if (!c.quietOn) return false;
    var n = nowMins(), a = hmMins(c.quietFrom), b = hmMins(c.quietTo);
    if (a === b) return false;
    return a < b ? (n >= a && n < b) : (n >= a || n < b);
  }
  function quietText(cfg) { var c = careCfg(cfg); return c.quietFrom + '~' + c.quietTo; }
  /* v5.9 서버 기준 시각 표시 — 폰 시계와 1분 이상 다를 때만 보입니다 */
  function svNote(rec) {
    if (!rec || !rec.sv || !rec.t) return '';
    if (Math.abs(rec.sv - rec.t) < 60000) return '';
    return ' · 서버 기준 ' + fmtHM(rec.sv);
  }
  /* 처방 종료일 — 이 날이 지나면 복약 칸이 화면에서 꺼집니다 (기록은 그대로) */
  function rxEndOf(cfg) {
    var r = (cfg && cfg.rx) || {};
    return /^\d{4}-\d{2}-\d{2}$/.test(String(r.end || '')) ? String(r.end) : '';
  }
  /* 초대 링크 만료일 */
  function inviteExpOf(st) {
    var i = (st && st.cfg && st.cfg.invite) || {};
    return /^\d{4}-\d{2}-\d{2}$/.test(String(i.exp || '')) ? String(i.exp) : '';
  }
  function inviteExpired(st) { var e = inviteExpOf(st); return !!(e && dayKey() > e); }
  /* v6.0 보기 전용 링크 — 같은 가족 링크에 ?view=1 을 붙여 형제·자매가 '보기만' 하게 */
  function viewOnly(st) {
    if (Sync.room === DEMO_ROOM) return false;
    if (App.mode !== 'family' && App.mode !== 'view') return false;
    if (App.mode === 'view' || Sync.serverMode === 'view') return true;
    var v = lsGet(devKey('viewonly'));
    if (v === '1') return true;
    return !!App.viewParam;
  }

  /* ---- v5.9 단색 인라인 SVG 아이콘 (기기마다 모양이 다른 이모지 대신) ---- */
  var SVG_ICON = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>',
    pill: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 20.5a5 5 0 0 1-7-7l6-6a5 5 0 0 1 7 7z"/><path d="M7 10l7 7"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3h3l1.5 4-2 1.5a12 12 0 0 0 6.5 6.5l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.2 2 2 0 0 1 6.5 3z"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 20s-7-4.4-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4.6-7 9-7 9z"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M9.5 12h6M9.5 15.5h6"/></svg>',
    print: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M7 9V4h10v5M7 18H5V9h14v9h-2"/><path d="M7 14h10v6H7z"/></svg>'
  };
  function svgIco(n, cls) {
    return '<span class="ic' + (cls ? ' ' + cls : '') + '" aria-hidden="true">' + (SVG_ICON[n] || '') + '</span>';
  }
  /* ---- v5.9 빈 화면 안내 그림 ---- */
  function emptyArt(kind) {
    var art = kind === 'med'
      ? '<path d="M9 20a4 4 0 0 1-4-4V9a4 4 0 0 1 8 0v7a4 4 0 0 1-4 4z"/><path d="M5 12h8"/>'
      : '<rect x="5" y="4.5" width="14" height="16" rx="3"/><path d="M8.5 9.5h7M8.5 13h7M8.5 16.5h4"/>';
    return '<div class="empty-art" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="#A9B8C6" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + art + '</svg></div>';
  }
  /* ---- v5.9 로딩 뼈대 화면 (처음 여는 동안 빈 화면 대신) ---- */
  function renderSkeleton() {
    return '<div class="skel" aria-busy="true" aria-label="불러오는 중">' +
      '<div class="sk-bar sk-w40"></div><div class="sk-bar sk-w60"></div>' +
      '<div class="sk-card"><div class="sk-bar sk-w30"></div><div class="sk-bar sk-w90"></div><div class="sk-bar sk-w70"></div></div>' +
      '<div class="sk-card"><div class="sk-bar sk-w50"></div><div class="sk-bar sk-w80"></div></div>' +
      '<div class="sk-card tall"></div></div>';
  }
  /* ---- v5.9 어르신 화면: 오늘 약 한 줄 진행 ---- */
  function srProgressLine(st, d, slots) {
    if (!slots || !slots.length) return '';
    /* v6.5 어르신 1-17·[59] 시간이 지났는데 기록이 없으면 '놓침' · 5-06 칸마다 상태를 읽게 · 3-12·[64] 한 줄에 */
    var nowM = nowMins();
    var isToday = !d || d === (st.days[dayKey()] || d);
    var parts = [];
    var html = slots.map(function (s) {
      var r = d.slots[s.id];
      var late = !r && isToday && nowM - slotStartMin(st.cfg, s.id) >= 30;   /* 요양보호사 화면 '지남'과 같은 기준 */
      parts.push(s.label + ' ' + (r ? (r.skip ? '못 드심' : '드심') : late ? '놓침' : '남음'));
      return '<span class="srp' + (r ? (r.skip ? ' skip' : ' done') : late ? ' late' : '') + '" aria-hidden="true">' +
        '<span class="srp-i">' + s.ico + '</span><span class="srp-l">' + s.label + '</span>' +
        (r ? (r.skip ? ' ✕' : ' ' + svgIco('check', 'srp-ck')) : late ? '<span class="srp-l"> 놓침</span>' : '') + '</span>';
    }).join('');
    return '<div class="sr-progress" role="img" aria-label="오늘 약: ' + esc(parts.join(', ')) + '">' + html + '</div>';
  }
  /* ---- v5.9 가족 한마디 (어르신 화면에 크게) ---- */
  function famMsgCard(st) {
    var m = String((st.cfg && st.cfg.famMsg) || '').trim();
    if (!m) return '';
    return '<div class="sr-fammsg"><div class="sfm-ico" aria-hidden="true">💌</div>' +
      '<div class="sfm-t">' + esc(m) + '</div><div class="sfm-s">가족이 남긴 한마디</div></div>';
  }
  /* ---- v5.9 약국 큰 전화 버튼 ---- */
  function pharmCallBig(st) {
    var ph = (st.cfg && st.cfg.pharmacy) || {};
    var nm = String(ph.name || '').trim();
    var tel = String(ph.phone || '').replace(/[^0-9+]/g, '');
    if (!nm || !tel) return '';
    return '<a class="sr-call" href="tel:' + esc(tel) + '">' + svgIco('phone') +
      '<span class="sc-t">약국에 전화<small>' + esc(nm) + ' · ' + esc(ph.phone) + '</small></span></a>';
  }
  /* ---- v5.9 리필 안내 (남은 약 7일 이하) ---- */
  function refillCallout(st) {
    var c = careCfg(st.cfg);
    if (!c.refillAlert) return '';
    var tr = pouchTrack(st);
    if (!tr.cfg.on || tr.empty || tr.daysLeft > 7) return '';
    var ph = (st.cfg.pharmacy || {});
    var tel = String(ph.phone || '').replace(/[^0-9+]/g, '');
    var last = addDays(dayKey(), Math.max(0, tr.daysLeft - 1));
    return '<div class="refill" role="status"><div class="rf-h">' + svgIco('pill') + ' 약이 ' + tr.daysLeft + '일분 남았어요</div>' +
      /* v6.5 어르신 2-14·8-11 — '다 드세요'가 지시로 읽혀 '약이 떨어져요', 하루분이면 오늘이 마지막이라고 */
      '<div class="rf-s">약포지 ' + padTo(tr.next, tr.cfg.total) + '/' + tr.cfg.total + ' · ' +
        (tr.daysLeft <= 1 ? '오늘이 마지막 약이에요. 약국에 바로 연락해 주세요.' : fmtShort(last) + '쯤 약이 떨어져요. 약국에 리필·재처방을 문의해 주세요.') + '</div>' +
      (tel ? '<a class="rf-b" href="tel:' + esc(tel) + '">' + svgIco('phone') + ' ' + esc(ph.name || '약국') + '에 전화</a>'
        /* v6.5 어르신 4-10 — 어르신 화면에는 설정 화면이 없어 가족에게 부탁하는 글로 */
        : App.mode === 'senior' ? '<button type="button" class="rf-b" data-a="sr-ask-pharm">가족에게 약국 번호 부탁하기</button>'
        : '<button type="button" class="rf-b" data-a="goto-pharm">약국 전화번호 넣기</button>') +
      (tel ? '<button type="button" class="rf-sms" data-a="pharm-sms">💬 문자로 리필 요청</button>' : '') + '</div>';
  }
  /* ---- v5.9 처방 종료 안내 ---- */
  function rxEndNote(st) {
    var e = rxEndOf(st.cfg);
    if (!e || !(dayKey() > e)) return '';
    /* v6.1 v6.0부터 종료일로는 알림을 끄지 않습니다(답할 때까지 그대로) — 예전 '꺼 두었어요' 문구 정정 */
    if (rxStopOf(st.cfg)) return '';
    return '<div class="rx-end">📅 처방 종료일(' + fmtShort(e) + ')이 지났어요. 계속 드실지 답해 주시기 전까지 복약 알림은 그대로 나가요. 새 처방을 받으면 [설정 → 처방 종료일]을 새 날짜로 바꿔 주세요.</div>';
  }

  /* ---- v5.9 일정 반복(매주·매월) ---- */
  var SCHED_REPS = [{ v: 'none', label: '반복 없음' }, { v: 'weekly', label: '매주' }, { v: 'monthly', label: '매월' }];
  function schedRepOf(s) { var r = String((s && s.rep) || ''); return /^(weekly|monthly)$/.test(r) ? r : 'none'; }
  function schedRepLabel(s) {
    var r = schedRepOf(s);
    return r === 'weekly' ? '매주 반복' : r === 'monthly' ? '매월 반복' : '';
  }
  function schedOccursOn(s, day) {
    if (!s || !s.date || !day) return false;
    if (s.repEnd && /^\d{4}-\d{2}-\d{2}$/.test(String(s.repEnd)) && day > s.repEnd) return false;   /* v5.9 반복 종료일 */
    if (s.date === day) return true;
    if (s.date > day) return false;
    var rep = schedRepOf(s);
    if (rep === 'none') return false;
    var a = parseDay(s.date), b = parseDay(day);
    var diff = Math.round((b.getTime() - a.getTime()) / 864e5);
    if (rep === 'weekly') return a.getDay() === b.getDay() && diff % 7 === 0;
    /* v6.5 31일처럼 그달에 없는 날이면 그달 말일에 (2월·4월에 사라지지 않게) */
    var lastDom = new Date(b.getFullYear(), b.getMonth() + 1, 0).getDate();
    return Math.min(a.getDate(), lastDom) === b.getDate();
  }
  function schedForDay(st, day) { return (st.sched || []).filter(function (s) { return schedOccursOn(s, day); }); }
  /* 오늘 이후 가장 가까운 일정(반복 포함) — 60일 안에서 찾습니다 */
  function schedNextOcc(st) {
    var base = parseDay(dayKey()), nowM = nowMins();
    for (var i = 0; i < 60; i++) {
      var k = dayKey(kd(base.getTime() + i * 864e5));
      var list = schedForDay(st, k).slice().sort(function (a, b) { return String(a.time || '99:99').localeCompare(String(b.time || '99:99')); });
      for (var j = 0; j < list.length; j++) {
        var s = list[j];
        if (i === 0 && s.time && hmMins(s.time) < nowM) continue;
        return { s: s, date: k };
      }
    }
    return null;
  }

  /* ---- v5.9 방 실사용 통계 ---- */
  function roomStatsCard(st) {
    if (roleNow(st) === 'caregiver') return '';   /* v6.5 운영 통계는 요양보호사에게 쓸모가 없어 숨김 */
    var first = 0;
    Sync.ops.forEach(function (o) { if (o && o.t && (!first || o.t < first)) first = o.t; });
    /* v6.5 자녀 4-8 제목의 '최근 30일'과 맞게 — 30일 안에서 기록이 있는 날만 셉니다 */
    var d30 = addDays(dayKey(), -29), todayK = dayKey();
    var days = Object.keys(st.days).filter(function (k) {
      if (k < d30 || k > todayK) return false;
      var dd = st.days[k] || {};
      return Object.keys(dd.slots || {}).length || Object.keys(dd.prn || {}).length || dd.mood || (dd.chips || []).length || dd.memo;
    }).length;
    var wk = 0, mo = 0;
    var now = kNow();
    var wkStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    wkStart.setDate(wkStart.getDate() - ((wkStart.getDay() + 6) % 7));
    Object.keys(st.days).forEach(function (k) {
      var n = Object.keys(st.days[k].slots || {}).length;
      if (parseDay(k).getTime() >= wkStart.getTime()) wk += n;
      if (k.slice(0, 7) === monthKeyOf(Date.now())) mo += n;
    });
    var last = lastOpAt();
    /* v6.7 '소개한 곳'은 화면에 보이지 않게 뺐습니다 — 유입 경로는 관리자 화면의 익명 집계로만 봅니다 */
    return '<div class="card"><h3>📊 이 방 사용 기록</h3>' +
      '<div class="stat-grid">' +
        '<div class="stat"><b>' + days + '</b><span>기록 있는 날 (최근 30일)</span></div>' +
        '<div class="stat"><b>' + wk + '</b><span>이번 주 복약 체크</span></div>' +
        '<div class="stat"><b>' + mo + '</b><span>이달 복약 체크</span></div>' +
        '<div class="stat"><b>' + st.events.length.toLocaleString('ko-KR') + '</b><span>전체 기록</span></div>' +
      '</div>' +
      '<div class="kv"><span class="k">방을 연 날</span><span class="v">' + (first ? fmtShort(dayKey(kd(first))) : '—') + '</span></div>' +
      '<div class="kv"><span class="k">마지막 기록</span><span class="v">' + (last ? fmtShort(dayKey(kd(last))) + ' ' + fmtHM(last) : '—') + '</span></div>' +
    '</div>';
  }

  /* ---- v5.9 이 방을 누가 언제 열었는지 (최근 5건) ---- */
  function accessLogSend(st) {
    if (!st || Sync.room === DEMO_ROOM) return;
    var key = 'ansim:access:' + Sync.room;
    if (Date.now() - Number(lsGet(key) || 0) < 3600000) return;   /* 한 시간에 한 번 */
    lsSet(key, String(Date.now()));
    var ua = navigator.userAgent || '';
    var dev = /iPhone|iPad/.test(ua) ? '아이폰·아이패드' : /Android/.test(ua) ? '안드로이드' : /Windows/.test(ua) ? '윈도우 PC' : /Mac/.test(ua) ? '맥' : '기타';
    Sync.send({ k: 'access', by: viewOnly(st) ? 'view' : roleNow(st), at: Date.now(), dev: dev });   /* v6.5 자녀 8-2 보기 전용도 구분 */
  }
  function accessList(st) { return (st.access || []).slice().sort(function (a, b) { return (b.at || 0) - (a.at || 0); }).slice(0, 5); }
  function accessCard(st) {
    var list = accessList(st);
    return '<div class="card"><h3>👀 최근 열람<span class="side">누가·언제</span></h3>' +
      (list.length ? list.map(function (a) {
        return '<div class="kv"><span class="k">' + esc(roleName(a.by)) + (a.dev ? ' · ' + esc(a.dev) : '') + '</span><span class="v">' +
          fmtShort(dayKey(kd(a.at))) + ' ' + fmtHM(a.at) + '</span></div>';
      }).join('') : '<div class="empty">아직 기록이 없어요. 다음에 이 방을 열 때부터 쌓입니다.</div>') +
      '<div class="footnote" style="text-align:left">보기만 한 것도 한 시간에 한 번 남습니다. 성함·기록 내용은 남기지 않아요.</div></div>';
  }

  /* ---- v5.9 이 폰이 받은 알림 기록 ---- */
  function pushLogKey() { return 'ansim:pushlog:' + Sync.room; }
  function pushLogGet() { try { var a = JSON.parse(lsGet(pushLogKey()) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function pushLogAdd(title, body) {
    var a = pushLogGet();
    a.unshift({ at: Date.now(), title: String(title || '').slice(0, 60), body: String(body || '').slice(0, 80) });
    lsSet(pushLogKey(), JSON.stringify(a.slice(0, 8)));
    App.pushLogAt = Date.now();
    if (App.st) render();
  }
  /* 서버에 남은 리마인드 발송 기록(v59 SQL의 ansim_push_history) — SQL 실행 전이면 null */
  function fetchPushHistory() {
    if (Sync.adapter !== 'supabase' || Sync.rpcReady !== true || Sync.room === DEMO_ROOM) return Promise.resolve(null);
    if (!Sync.roomExists) return Promise.resolve(null);   /* v6.7.6 없는 방에서 401 을 받지 않음 */
    return Sync.callRpc('ansim_push_history', { p_room: Sync.room, p_token: Sync.tokenNow() || null })
      .then(function (r) { return r.ok && Array.isArray(r.data) ? r.data : null; })
      .catch(function () { return null; });
  }
  function pushFailSet(msg) { App.pushFail = { msg: String(msg || '').slice(0, 120), at: Date.now() }; }

  /* v6.0 서버 스케줄이 실제로 돌았는지 확인 (고정 문구 대신 사실로) */
  function checkCron(st) {
    /* v6.5 자녀 7-3 체험 방과 '실제 방인데 서버가 안 닿음'을 나눠 알립니다 */
    if (Sync.room === DEMO_ROOM) {
      App.cronState = { ok: false, msg: '체험 방에서는 서버 상태를 볼 수 없어요' };
      render();
      toast('체험 방이에요 — 실제 방에서 확인할 수 있어요', 3500);
      return;
    }
    if (Sync.adapter !== 'supabase') {
      App.cronState = { ok: false, msg: '서버에 연결하지 못했어요' };
      render();
      toast('서버에 연결하지 못했어요 — 인터넷이 되면 다시 눌러 주세요', 3500);
      return;
    }
    /* v6.1 여러 번 눌러도 요청은 한 번 */
    if (App.cronBusy) return;
    App.cronBusy = true;
    setTimeout(function () { App.cronBusy = false; }, 4000);
    toast('서버 스케줄을 확인하는 중이에요…');
    Sync.callRpc('ansim_cron_status', { p_room: Sync.room, p_token: Sync.tokenNow() || null })
      .then(function (r) {
        if (r.ok && r.data) {
          var o = Array.isArray(r.data) ? (r.data[0] || {}) : r.data;
          App.cronState = { ok: true, last: o.last || o.last_sent || '', version: o.version || '', roomLast: o.roomLast || '' };
          toast('서버 스케줄 상태를 불러왔어요');
        } else App.cronState = { ok: false, msg: '지금은 서버 상태를 볼 수 없어요' };   /* v6.5 자녀 7-9 */
        render();
      })
      .catch(function () { App.cronState = { ok: false, msg: '연결 실패' }; render(); });
  }

  /* v6.0 NFC 스티커 — 약통에 붙인 스티커를 대면 그 칸을 체크 (안드로이드 크롬) */
  function nfcSupported() { return typeof window !== 'undefined' && 'NDEFReader' in window; }
  function nfcScan(st) {
    if (!nfcSupported()) { toast('이 폰·브라우저는 NFC 태그 읽기를 지원하지 않아요', 4000); return; }
    if (App.nfcBusy) return;
    App.nfcBusy = true;
    try {
      var r = new window.NDEFReader();
      /* v6.1 30초 뒤 스캔을 멈춥니다 — v6.0 은 한 번 켜면 계속 읽기 상태였고, 읽지 못하면 다시 누를 수 없었어요 */
      var ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var stopT = setTimeout(function () {
        try { ac && ac.abort(); } catch (e) {}
        if (App.nfcBusy) { App.nfcBusy = false; toast('스티커를 읽지 못했어요 — 다시 눌러 주세요', 3500); }
      }, 30000);
      r.scan(ac ? { signal: ac.signal } : undefined).then(function () {
        toast('약통 스티커를 폰 뒷면에 대 주세요', 5000);
        r.onreading = function (ev) {
          var txt = '';
          try {
            ev.message.records.forEach(function (rec) {
              if (txt) return;
              /* rec.data 는 DataView — 문자열로 바꿔야 합니다 (v6.0 은 String(DataView) 로 '[object DataView]') */
              try { txt = new TextDecoder(rec.encoding || 'utf-8').decode(rec.data); } catch (e2) { txt = String(rec.data || ''); }
            });
          } catch (e) {}
          clearTimeout(stopT);
          try { ac && ac.abort(); } catch (e) {}
          App.nfcBusy = false;
          var sid = String(txt).replace(/^ansim:/i, '').trim();
          var okSlot = SLOT_DEF.some(function (s) { return s.id === sid; });
          if (!okSlot) { toast('안심핑 약 스티커가 아니에요', 4000); return; }
          var stN = App.st || st;   /* v6.1 스캔 시작 뒤 30초 사이 다른 폰에서 바뀐 기록을 반영 */
          var sv = seniorView(stN);
          try { closeSheet(); } catch (eCs) {}   /* v6.5 어르신 4-14 결과가 시트에 가리지 않게 */
          /* v6.5 어르신 4-13·4-05 — 놓친 약이 있으면 스티커로 바로 기록하지 않고 화면에서 확인 */
          if (sv.take && sv.missed) { App.sr = { v: 'missask', slot: sv.take.id }; render(); toast('먼저 ' + sv.take.label + '약을 확인해 주세요', 4000); return; }
          if (!sv.take || sv.take.id !== sid) { toast('지금은 그 약 시간이 아니에요', 4000); return; }
          var mealN = stN.cfg.slots[sid] && stN.cfg.slots[sid].meal;
          if (careCfg(stN.cfg).mealAsk && mealN === '식후') { App.sr = { v: 'mealask', slot: sid }; render(); return; }   /* 4-14 식사 확인 */
          ToastNfcTake(stN, sv);
        };
      }).catch(function () { clearTimeout(stopT); App.nfcBusy = false; toast('NFC를 켜지 못했어요 — 폰 설정에서 NFC를 켜 주세요', 4500); });
    } catch (e) { App.nfcBusy = false; toast('NFC를 시작하지 못했어요', 3000); }
  }
  function ToastNfcTake(st, sv) {
    srRecordTake(st, sv);
    toast('NFC로 ' + (sv.take ? sv.take.label : '') + '약을 기록했어요', 3500);
  }

  /* v6.0 분실·유출 대응 한 장 안내 */
  function openRecoverSheet(st) {
    var sheet = document.getElementById('sheet');
    if (!sheet) return;
    var has = hasTokens(st);
    sheet.innerHTML = '<div class="sheet-inner recover-sheet">' +
      '<div class="sheet-head"><h2>🚨 폰을 잃어버렸어요</h2><button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
      '<ol class="rec-steps">' +
        '<li><b>먼저 잃어버린 폰의 링크를 끊으세요.</b> ' + (has ? '아래에서 <b>잃어버린 폰이 쓰던 링크</b>를 재발급하면' : '[설정 → 링크·보안]에서 역할별 링크를 새로 만들면') + ' 그 폰으로는 더 이상 열리지 않아요.</li>' +
        '<li><b>새 폰에서는 가족 링크(복구 코드)로 다시 엽니다.</b> 링크를 잃었으면 종이에 적어 둔 복구 코드로 방을 열세요.</li>' +
        '<li><b>알림은 새 기기에서만 받습니다.</b> 링크 재발급 뒤 새 폰에서 [🔔 이 기기 푸시 알림 켜기]를 다시 눌러 주세요.</li>' +   /* v6.5 자녀 9-16 */
        '<li><b>기록은 사라지지 않습니다.</b> 서버에 남아 있어 새 폰에서 그대로 보여요.</li>' +
      '</ol>' +
      /* v6.5 자녀 4-15 잃어버린 폰이 자녀·어르신 폰일 수도 있어 세 가지를 모두 둡니다 */
      (has && roleNow(st) === 'family' && !viewOnly(st)
        ? '<button type="button" class="btn-primary" data-a="token-reissue-c">요양보호사 폰 — 요양보호사 링크 재발급</button>' +
          '<button type="button" class="btn-ghost" style="width:100%;margin-top:8px;min-height:48px" data-a="token-reissue-s">어르신 폰 — 어르신 링크 재발급</button>' +
          '<button type="button" class="btn-ghost" style="width:100%;margin-top:8px;min-height:48px" data-a="sh-tab" data-v="family">자녀 폰 — 가족 링크 재발급 열기</button>'
        : '') +
      '<div class="footnote" style="text-align:left">요양보호사가 그만두었을 때도 같은 방법을 쓰세요. 링크를 끊은 뒤에는 새 요양보호사에게 새 링크를 보내면 돼요.</div>' +
      '<button type="button" class="btn-ghost" data-a="close-sheet">닫기</button></div>';
    sheet.hidden = false;
  }
  function pushFailChip() {
    if (!App.pushFail) return '';
    return '<button type="button" class="chip warn" data-a="goto-push" aria-label="알림 보내기 실패 — 알림 설정으로">🔔 알림 확인</button>';
  }

  /* ---- v5.9 암호화 백업 (Web Crypto AES-GCM + PBKDF2) ---- */
  function bufToB64(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s);
  }
  function b64ToBuf(s) {
    var bin = atob(String(s || '')), b = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b.buffer;
  }
  function backupPayload(st) {
    return JSON.stringify({ app: '안심핑', build: BUILD, room: Sync.room, exported_at: new Date().toISOString(),
      config: stripSecrets(st.cfg), sched: st.sched, days: st.days, meds: st.meds, vitals: st.vitals });
  }
  function backupDeriveKey(pw, salt) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey('raw', enc.encode(pw), { name: 'PBKDF2' }, false, ['deriveKey']).then(function (base) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: 150000, hash: 'SHA-256' }, base,
        { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }
  function exportEncrypted(st) {
    if (!(window.crypto && crypto.subtle)) { toast('이 브라우저에서는 암호화 저장을 쓸 수 없어요 — 위 [백업 파일 저장]을 써 주세요'); return; }
    /* v6.0 prompt 한 번 대신 · 비밀번호 두 번 입력 + 가려진 입력칸 */
    closeSheet();
    App.encSheet = { mode: 'save', pw1: '', pw2: '', err: '' };
    openEncSheet();
  }
  function backupPreview(obj) {
    if (!obj || typeof obj !== 'object') return '';
    var days = obj.days ? Object.keys(obj.days).length : 0;
    var meds = Array.isArray(obj.meds) ? obj.meds.length : 0;
    var sched = Array.isArray(obj.sched) ? obj.sched.length : 0;
    var ops = Array.isArray(obj.ops) ? obj.ops.length : (obj.room ? 1 : 0);
    return '기록 ' + days + '일 · 약 ' + meds + '개 · 일정 ' + sched + '건' + (ops ? ' · 원본 항목 ' + ops + '개' : '');
  }
  function openEncSheet() {
    var s = App.encSheet || { mode: 'save' };
    var sheet = document.getElementById('sheet');
    if (!sheet) return;
    var isOpen = s.mode === 'open';
    var html = '<div class="sheet-inner enc-sheet">' +
      '<div class="sheet-head"><h2>' + (isOpen ? '🔓 암호화 백업 열기' : '🔒 비밀번호로 잠근 백업') + '</h2>' +
        '<button class="icon-btn" data-a="enc-cancel" aria-label="닫기">✕</button></div>';
    if (s.preview) {
      html += '<div class="enc-done"><b>비밀번호가 맞았어요</b><div>' + esc(s.preview) + '</div>' +
        '<div class="enc-warn">이 파일은 원래 백업(읽을 수 있는 JSON)으로 저장됩니다. 다른 사람에게 주지 마세요.</div></div>' +
        '<div class="btn-row"><button type="button" class="btn-primary" data-a="enc-download">파일로 저장</button>' +
        '<button type="button" class="btn-ghost" data-a="enc-cancel">취소</button></div>';
    } else {
      html += '<div class="sheet-sub">' + (isOpen
        ? '이 파일을 만들 때 정한 비밀번호를 적어 주세요. 잃어버리면 열 수 없어요.'
        : '같은 비밀번호를 <b>두 번</b> 적어 주세요(오타 확인). 잊으면 이 파일은 다시 열 수 없어요.') + '</div>' +
        '<label class="field"><span class="lab">비밀번호 (8자 이상)</span>' +
          '<input id="encPw1" type="password" autocomplete="new-password" inputmode="text" maxlength="64" value="' + esc(s.pw1 || '') + '"></label>' +
        (isOpen ? '' : '<label class="field"><span class="lab">비밀번호 한 번 더</span>' +
          '<input id="encPw2" type="password" autocomplete="new-password" inputmode="text" maxlength="64" value="' + esc(s.pw2 || '') + '"></label>') +
        (s.err ? '<div class="enc-err">' + esc(s.err) + '</div>' : '') +
        '<div class="btn-row"><button type="button" class="btn-primary" data-a="enc-go">' + (isOpen ? '열어 보기' : '잠그고 저장') + '</button>' +
        '<button type="button" class="btn-ghost" data-a="enc-cancel">취소</button></div>' +
        '<div class="footnote" style="text-align:left">이 기기 안에서 비밀번호로 암호화해요. 서버에는 아무것도 보내지 않습니다.</div>';   /* v6.2 기술 이름(AES-GCM)은 도움말로 */
    }
    html += '</div>';
    sheet.innerHTML = html;
    sheet.hidden = false;
  }
  function encFinish(plain) {
    var n = '';
    try { n = backupPreview(JSON.parse(plain)); } catch (e) {}
    if (!n) { toast('백업 형식을 읽지 못했어요'); return; }
    App.encSheet = { mode: 'open', preview: n, plain: plain };
    openEncSheet();
  }
  function encGo() {
    var s = App.encSheet || {};
    var p1 = document.getElementById('encPw1');
    var p2 = document.getElementById('encPw2');
    var v1 = p1 ? String(p1.value) : '';
    var v2 = p2 ? String(p2.value) : '';
    if (v1.length < 8) { s.err = '비밀번호는 8자 이상으로 해 주세요'; App.encSheet = s; openEncSheet(); return; }
    if (s.mode === 'save' && v1 !== v2) { s.err = '두 번 적은 비밀번호가 달라요'; App.encSheet = s; openEncSheet(); return; }
    s.err = '';
    App.encSheet = s;
    if (s.mode === 'save') { encryptAndSave(App.st || derive(Array.from(Sync.ops.values())), v1); return; }
    decryptBackupText(String(s.txt || ''), v1).then(function (plain) {
      encFinish(plain);
    }).catch(function () {
      s.err = '열지 못했어요 — 비밀번호를 확인해 주세요 (대소문자 구분)';
      App.encSheet = s; openEncSheet();
    });
  }
  function encryptAndSave(st2, pw) {
    var text = backupPayload(st2);
    var salt = crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var enc = new TextEncoder();
    backupDeriveKey(pw, salt).then(function (key) {
      return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, enc.encode(text)).then(function (ct) {
        return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ct).then(function (pt) {
          if (new TextDecoder().decode(pt) !== text) throw new Error('verify');
          var out = { app: '안심핑', build: BUILD, encrypted: true, alg: 'AES-GCM-256/PBKDF2', iter: 150000,
            room: Sync.room, at: new Date().toISOString(), iv: bufToB64(iv), salt: bufToB64(salt), ct: bufToB64(ct),
            안내: '이 파일은 비밀번호로 잠근 백업입니다. 안심핑 [설정 → 백업]에서 [암호화 백업 열기]로 같은 비밀번호를 넣으면 원래 백업 파일로 풀립니다.' };
          var ok = downloadFile('ansim-' + Sync.room + '-' + dayKey() + '.ansim.txt', JSON.stringify(out, null, 2), 'text/plain;charset=utf-8');
          if (ok) { App.encSheet = null; closeSheet(); }
          toast(ok ? '비밀번호로 잠근 백업을 저장했어요 — 비밀번호를 따로 보관해 주세요' : '저장하지 못했어요');
        });
      });
    }).catch(function () { toast('암호화하지 못했어요 — 다시 시도해 주세요'); });
  }
  function decryptBackupText(txt, pw) {
    var o = JSON.parse(txt);
    if (!o || !o.ct || !o.salt || !o.iv) throw new Error('format');
    return backupDeriveKey(String(pw), new Uint8Array(b64ToBuf(o.salt))).then(function (key) {
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(b64ToBuf(o.iv)) }, key, b64ToBuf(o.ct));
    }).then(function (pt) { return new TextDecoder().decode(pt); });
  }
  function openEncryptedBackup() {
    var el = document.getElementById('encBackupInput');
    if (!el) {
      el = document.createElement('input');
      el.type = 'file'; el.id = 'encBackupInput'; el.accept = '.txt,application/json,text/plain';
      el.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
      (document.body || document.documentElement).appendChild(el);
      el.addEventListener('change', function () {
        var f = el.files && el.files[0];
        el.value = '';
        if (!f) return;
        if (!(window.crypto && crypto.subtle)) { toast('이 브라우저에서는 열 수 없어요'); return; }
        var reader = new FileReader();
        reader.onload = function () {
          var txt = String(reader.result || '');
          try {
            var probe = JSON.parse(txt);
            if (!probe || !probe.ct) { toast('암호화 백업 파일이 아니에요'); return; }
          } catch (e) { toast('백업 파일을 읽지 못했어요'); return; }
          /* v6.0 prompt 대신 가려진 입력칸 */
          App.encSheet = { mode: 'open', txt: txt, pw1: '', err: '' };
          openEncSheet();
        };
        reader.readAsText(f);
      });
    }
    el.click();
  }

  /* ---- v5.9 요약 이미지 저장 (주간 요약 · 진료 요약서) ---- */
  function saveSummaryImage(st, kind) {
    try {
      var W = 1080, H = kind === 'report' ? 1500 : 1350;
      var c = document.createElement('canvas'); c.width = W; c.height = H;
      var g = c.getContext('2d');
      var F = '"Pretendard Variable",Pretendard,-apple-system,"Malgun Gothic",sans-serif';
      g.fillStyle = '#F4F6F9'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#047857'; g.fillRect(0, 0, W, 220);
      g.fillStyle = '#FFFFFF'; g.font = '800 54px ' + F;
      g.fillText(kind === 'report' ? '안심핑 · 병원 진료용 요약' : '안심핑 · 주간 복약 요약', 64, 100);
      g.font = '600 30px ' + F; g.fillStyle = '#D1FAE5';
      var who = whoOf(st);   /* v6.5 whoOf 가 이미 '어르신'을 붙입니다 */
      g.fillText(who + ' · ' + fmtShort(kind === 'report' ? buildReport(st).start : addDays(dayKey(), -6)) + '~' + fmtShort(dayKey()), 64, 152);
      g.font = '600 24px ' + F; g.fillText(BUILD + ' · ' + fmtShort(dayKey()) + ' ' + nowHM() + ' 저장', 64, 190);

      var y = 280;
      var lines = [];
      if (kind === 'report') {
        var rep = buildReport(st);
        lines.push(['복약 순응도', rep.pct + '% (도래한 ' + rep.expected + '회 중 ' + rep.done + '회 기록' + (rep.future ? ' · 예정 ' + rep.future + '회 미포함' : '') + ')']);
        rep.perSlot.forEach(function (o) { lines.push(['  ' + o.label, o.done + '/' + o.expect + ' · 누락 ' + o.miss + (o.skip ? ' · 못 먹음 ' + o.skip : '')]); });
        if (rep.bp.n) lines.push(['혈압 평균', rep.bp.avgS + '/' + rep.bp.avgD + ' mmHg · ' + rep.bp.n + '회']);
        if (rep.glu.n) lines.push(['혈당 평균', rep.glu.avg + ' mg/dL · ' + rep.glu.n + '회']);
        if (rep.caution) lines.push(['복약 주의', rep.caution.slice(0, 60)]);
        if (rep.careNote) lines.push(['약사 상담 기록', rep.careNote.slice(0, 60)]);
        lines.push(['처방 종료일', rxEndOf(st.cfg) ? fmtShort(rxEndOf(st.cfg)) + (rxStopOf(st.cfg) ? ' · 중단' : '') : '—']);
      } else {
        for (var i = 6; i >= 0; i--) {
          var k = addDays(dayKey(), -i);
          var dd = st.days[k] || emptyDay();
          if (rxStoppedOn(st, k) || pausedOn(st.cfg, k)) { lines.push([fmtShort(k) + ' (' + DOW[parseDay(k).getDay()] + ')', '복약 중단·쉬는 기간']); continue; }
          var wc = doseDayCounts(st, k);   /* v7.2.2 통계 카드·근무 일지와 같은 분모 */
          if (wc.before) { lines.push([fmtShort(k) + ' (' + DOW[parseDay(k).getDay()] + ')', '복약 시작 전']); continue; }
          lines.push([fmtShort(k) + ' (' + DOW[parseDay(k).getDay()] + ')', wc.done + '/' + wc.exp + ' 체크' + (wc.future ? ' · 예정 ' + wc.future + '회 미포함' : '') + (wc.skip ? ' · 못 먹음 ' + wc.skip : '') + (dd.memo ? ' · ' + dd.memo.slice(0, 24) : '')]);
        }
        var tr = pouchTrack(st);
        if (tr.cfg.on) lines.push(['약포지', (tr.empty ? '모두 드심' : padTo(tr.next, tr.cfg.total) + '/' + tr.cfg.total + ' · ' + tr.daysLeft + '일분 남음')]);
        lines.push(['감사', careThanksLine(st)]);
      }
      lines.forEach(function (row) {
        if (y > H - 120) return;
        g.fillStyle = '#55657A'; g.font = '700 28px ' + F;
        g.fillText(String(row[0]).slice(0, 24), 64, y);
        g.fillStyle = '#0F172A'; g.font = '700 32px ' + F;
        g.fillText(String(row[1]).slice(0, 40), 380, y);
        y += 58;
      });
      g.fillStyle = '#7C8A99'; g.font = '600 22px ' + F;
      g.fillText('가족·돌봄 인력이 남긴 기록을 정리한 것으로 의학적 진단·처방을 대신하지 않습니다.', 64, H - 70);
      c.toBlob(function (blob) {
        pngOut(blob, 'ansim-' + Sync.room + '-' + (kind === 'report' ? '진료요약' : '주간요약') + '-' + dayKey() + '.png', '요약 이미지를 만들었어요');
      }, 'image/png');
    } catch (e) { toast('이미지를 만들지 못했어요'); }
  }

  /* ---- v5.9 요양보호사 근무 일지 (센터 공유용 · 인쇄/표 저장) — v7.2.2 체크율은 doseDayCounts 공통 기준 ---- */
  function worklogRange(st, mode) {
    var today = dayKey();
    if (mode === 'month') {
      var d = kNow();
      return { from: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-01', to: today, label: (d.getMonth() + 1) + '월' };
    }
    return { from: addDays(today, -6), to: today, label: '최근 7일' };
  }
  function worklogRows(st, r) {
    var out = [];
    var k = r.from;
    /* v6.5 방(복약 설정)이 생기기 전 날은 '—'로 두고 분모에서 뺍니다 */
    var startDay = firstDoseDay(st);
    /* v6.5 요양보호사가 실제로 기록한 첫~마지막 시각 (약 시각 설정값이 아니라) */
    var span = {};
    (st.events || []).forEach(function (o) {
      if (!o || o.by !== 'caregiver' || !o.date || o.bf) return;
      var at = o.rt || o.t;
      if (!at || dayKey(kd(at)) !== o.date) return;
      var sp = span[o.date] || (span[o.date] = { a: at, b: at });
      if (at < sp.a) sp.a = at;
      if (at > sp.b) sp.b = at;
    });
    while (k <= r.to) {
      var d = st.days[k] || emptyDay();
      var c = doseDayCounts(st, k);   /* v7.2.2 가족 통계·진료 요약서와 같은 분모(도래한 예정만) */
      var before = c.before;
      var skips = c.ids.filter(function (sid) { return d.slots[sid] && d.slots[sid].skip; })
        .map(function (sid) { return slotLabel(sid) + (d.slots[sid].reason ? '(' + d.slots[sid].reason + ')' : ''); }).join(' · ');
      var mood = null; MOODS.forEach(function (m) { if (d.mood && m.v === d.mood.v) mood = m; });
      var dayEnd = dayStamp(k, 23, 59), dayStart = dayStamp(k, 0, 0);
      var vit = (st.vitals || []).filter(function (x) { return (x.t || 0) >= dayStart && (x.t || 0) <= dayEnd; })
        .map(function (x) { return (x.kind === 'bp' ? '혈압 ' : '혈당 ') + vitalText(x); });
      var sp = span[k];
      out.push({
        day: k, before: before, done: c.done, total: c.exp, future: c.future, skip: c.skip,
        skipTxt: skips,
        ho: (d.handover && d.handover.v) || '', memo: d.memo || '',
        note: [(d.handover && d.handover.v) || '', d.memo || ''].filter(Boolean).join(' / '),
        chips: (d.chips || []).join(', '), vit: vit.join(', '),
        visit: sp ? fmtHM(sp.a) + (sp.b - sp.a > 60000 ? '~' + fmtHM(sp.b) : '') : '',
        mood: mood ? mood.label : '', prn: Object.keys(d.prn || {}).filter(function (id) { return (d.prn[id] || {}).n; }).length
      });
      k = addDays(k, 1);
    }
    return out;
  }
  /* v6.5 특이사항 — 못 드심·컨디션·칩·혈압·혈당·인수인계·메모를 한 칸에 (평문, 그릴 때 esc) */
  function worklogNote(x) {
    return [x.skipTxt ? '못 드심: ' + x.skipTxt : '', x.mood ? '컨디션 ' + x.mood : '', x.chips || '', x.vit || '', x.note || ''].filter(Boolean).join(' / ');
  }
  function openWorklogSheet() {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var mode = App.worklogMode === 'month' ? 'month' : 'week';
    var r = worklogRange(st, mode);
    var rows = worklogRows(st, r);
    var tot = rows.reduce(function (a, x) { return a + x.done; }, 0);
    var exp = rows.reduce(function (a, x) { return a + x.total; }, 0);
    var fut = rows.reduce(function (a, x) { return a + x.future; }, 0);
    var pct = exp ? Math.round((tot / exp) * 100) : 0;
    var sheet = document.getElementById('sheet');
    if (!sheet) return;
    sheet.innerHTML = '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner worklog-sheet">' +
        '<div class="sheet-head"><h2>🗂 근무 일지</h2><button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">센터 공유용으로 <b>' + esc(whoOf(st)) + '</b> 돌봄 기록을 정리합니다.</div>' +
        '<div class="wl-disc" role="note">가족과 센터의 인수인계용 보조 기록입니다. 공식 급여제공기록이나 의료기록을 대체하지 않습니다.</div>' +
        '<div class="seg2">' +
          '<button type="button" class="' + (mode === 'week' ? 'on' : '') + '" data-a="worklog-mode" data-v="week">최근 7일</button>' +
          '<button type="button" class="' + (mode === 'month' ? 'on' : '') + '" data-a="worklog-mode" data-v="month">이번 달</button>' +
        '</div>' +
        /* v6.0 센터 양식(장기요양 급여제공기록지) 칸 순서 — 공유용 보조 기록 */
        '<div class="seg2">' +
          '<button type="button" class="' + (App.wlFmt !== 'center' ? 'on' : '') + '" data-a="worklog-fmt" data-v="simple">기본</button>' +
          '<button type="button" class="' + (App.wlFmt === 'center' ? 'on' : '') + '" data-a="worklog-fmt" data-v="center">센터 양식</button>' +
        '</div>' +
        '<div class="wl-sum">' + fmtShort(r.from) + '~' + fmtShort(r.to) + ' · 복약 체크율 ' +
          (exp ? '<b>' + pct + '%</b> (도래한 ' + exp + '회 중 ' + tot + '회 기록)' : '기록 없음') +
          (fut ? ' · 아직 예정 ' + fut + '회 · 미포함' : '') + '</div>' +
        '<div class="footnote" style="text-align:left;margin:0 0 8px">선택한 기간에서 아직 시간이 오지 않은 복약 일정과 제외 기간은 분모에 넣지 않습니다.</div>' +
        '<div class="wl-list">' +
          rows.map(function (x) {
            return '<div class="wl-row"><b>' + fmtShort(x.day) + ' (' + DOW[parseDay(x.day).getDay()] + ')</b>' +
              '<span>' + (x.before ? '— 시작 전' : x.done + '/' + x.total + (x.future ? ' · 예정 ' + x.future + '회 미포함' : '') + (x.skip ? ' · 못 드심 ' + x.skip : '') + (x.prn ? ' · 필요시 약 ' + x.prn : '')) + '</span>' +
              ((x.mood || x.chips) ? '<small>' + esc([x.mood ? '컨디션 ' + x.mood : '', x.chips].filter(Boolean).join(' · ')) + '</small>' : '') +
              ((x.note || x.vit) ? '<em>' + esc([x.vit, x.note].filter(Boolean).join(' / ')) + '</em>' : '') + '</div>';
          }).join('') +
        '</div>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn-primary" data-a="worklog-print">' + svgIco('print') + ' 인쇄·PDF</button>' +
          '<button type="button" class="btn-ghost" data-a="worklog-csv">표(CSV)로 저장</button>' +
        '</div>' +
        '<div class="footnote" style="text-align:left">인쇄 화면에서 종이·PDF를 고를 수 있어요. 기록은 가족·요양보호사가 남긴 그대로입니다.<br>인쇄·PDF·CSV에는 위 보조 기록 안내와 같은 기준의 계산 설명이 함께 들어갑니다.</div>' +
      '</div>';
    sheet.hidden = false;
  }
  function worklogPrint() {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var mode = App.worklogMode === 'month' ? 'month' : 'week';
    var r = worklogRange(st, mode);
    var rows = worklogRows(st, r);
    var tot = rows.reduce(function (a, x) { return a + x.done; }, 0);
    var exp = rows.reduce(function (a, x) { return a + x.total; }, 0);
    var fut = rows.reduce(function (a, x) { return a + x.future; }, 0);
    var pct = exp ? Math.round((tot / exp) * 100) : 0;
    var wlDisc = '가족과 센터의 인수인계용 보조 기록입니다. 공식 급여제공기록이나 의료기록을 대체하지 않습니다.';
    var wlHelp = '선택한 기간에서 아직 시간이 오지 않은 복약 일정과 제외 기간은 분모에 넣지 않습니다.';
    var el = document.getElementById('report');
    if (!el) return;
    el.innerHTML = '<div class="rep-bar no-print"><button type="button" class="rep-x" data-a="report-close" aria-label="닫기">✕</button>' +
      '<div class="rep-bar-t">요양보호사 근무 일지</div>' +
      '<button type="button" class="rep-b primary" data-a="report-print">' + svgIco('print') + ' 인쇄·PDF</button></div>' +
      '<div class="rep-wrap"><div class="rep-doc">' +
        '<div class="rep-head"><div class="rep-kicker">안심핑 · 돌봄 기록</div><h1 class="rep-title">근무 일지</h1>' +
          '<div class="rep-who">' + esc(whoOf(st)) + '</div>' +
          '<div class="rep-period">' + fmtLong(r.from) + ' ~ ' + fmtLong(r.to) + '</div>' +
          '<div class="rep-asof">복약 체크율 ' + (exp ? pct + '% (도래한 ' + exp + '회 중 ' + tot + '회 기록)' : '기록 없음') + (fut ? ' · 아직 예정 ' + fut + '회 미포함' : '') + ' · ' + fmtLong(dayKey()) + ' ' + nowHM() + ' 작성</div>' +
          '<div class="rep-note">' + wlDisc + '</div></div>' +
        (App.wlFmt === 'center'
          /* v6.0 센터 양식 — 장기요양 급여제공기록지 칸 순서(일자·시간·제공내용·특이사항·서명) — 공유용 보조 기록 */
          ? '<section class="rep-sec"><h2>급여제공기록(복약 확인)</h2><table class="rep-table"><thead><tr><th>제공일자</th><th>제공시간</th><th>제공내용</th><th>특이사항</th><th>서명</th></tr></thead><tbody>' +
              rows.map(function (x) {
                return '<tr><td>' + fmtShort(x.day) + ' (' + DOW[parseDay(x.day).getDay()] + ')</td><td>' + esc(x.visit || '') + '</td>' +
                  '<td>' + (x.before ? '—' : '복약 확인 ' + x.done + '/' + x.total + (x.future ? ' (예정 ' + x.future + '회 미포함)' : '') + (x.prn ? ' · 필요시 약 ' + x.prn : '')) + '</td>' +
                  '<td class="left">' + esc(worklogNote(x) || '-') + '</td>' +
                  '<td></td></tr>';
              }).join('') + '</tbody></table>' +
              '<div class="footnote" style="font-size:13px;color:#556">제공시간은 요양보호사가 앱에 기록한 첫~마지막 시각이에요(기록이 없으면 빈칸). 센터에서 쓰는 양식과 칸 순서가 다르면, 이 표를 복사해 붙여 넣어 주세요. 기록 내용은 가족·요양보호사가 남긴 그대로입니다.<br>' + wlHelp + '</div></section>'
          : '<section class="rep-sec"><h2>날짜별 기록</h2><table class="rep-table"><thead><tr><th>날짜</th><th>복약</th><th>못 먹음</th><th>컨디션</th><th>인수인계</th></tr></thead><tbody>' +
              rows.map(function (x) {
                return '<tr><td>' + fmtShort(x.day) + ' (' + DOW[parseDay(x.day).getDay()] + ')</td><td>' + (x.before ? '—' : x.done + '/' + x.total + (x.future ? ' <small>(예정 ' + x.future + '회 미포함)</small>' : '')) + '</td><td>' + esc(x.skipTxt || x.skip || '-') + '</td><td>' + esc([x.mood, x.chips].filter(Boolean).join(' · ') || '-') + '</td><td class="left">' + esc([x.vit, x.note].filter(Boolean).join(' / ') || '-') + '</td></tr>';
              }).join('') + '</tbody></table>' +
              '<div class="footnote" style="font-size:13px;color:#556">' + wlHelp + '</div></section>') +
        '<div class="rep-sign"><span>담당 요양보호사' + (careNameOf(st) ? ' ' + esc(careNameOf(st)) : '') + '</span><i></i><span>확인(센터)</span><i></i></div>' +
        '<div class="rep-foot">' + wlDisc + '<br>이 일지는 가족·돌봄 인력이 남긴 복약 기록을 정리한 것으로, 의학적 진단·처방을 대신하지 않습니다.<br>안심핑 — 어르신 복약·돌봄 공유</div>' +
      '</div></div>';
    el.hidden = false;
    setTimeout(function () { try { window.print(); } catch (e) {} }, 250);
  }
  function worklogCsv() {
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var mode = App.worklogMode === 'month' ? 'month' : 'week';
    var r = worklogRange(st, mode);
    var rows = [App.wlFmt === 'center'
      ? ['제공일자', '제공시간', '제공내용', '특이사항']
      : ['날짜', '복약 체크', '복약 전체', '못 먹음', '필요시 약', '컨디션', '인수인계·메모']];
    var wlRows = worklogRows(st, r);
    var tot = wlRows.reduce(function (a, x) { return a + x.done; }, 0);
    var exp = wlRows.reduce(function (a, x) { return a + x.total; }, 0);
    var fut = wlRows.reduce(function (a, x) { return a + x.future; }, 0);
    var pct = exp ? Math.round((tot / exp) * 100) : 0;
    wlRows.forEach(function (x) {
      if (App.wlFmt === 'center') {
        rows.push([x.day, x.visit || '',
          x.before ? '—' : '복약 확인 ' + x.done + '/' + x.total + (x.future ? ' (예정 ' + x.future + '회 미포함)' : '') + (x.prn ? ' · 필요시 약 ' + x.prn : ''),
          worklogNote(x)]);
      } else {
        rows.push([x.day, x.before ? '—' : x.done, x.before ? '—' : x.total, x.skipTxt || x.skip, x.prn, [x.mood, x.chips].filter(Boolean).join(' · '), [x.vit, x.note].filter(Boolean).join(' / ')]);
      }
    });
    /* v7.2.2 CSV 안내 — 보조 기록 고지·계산 기준을 함께 내보내기 */
    rows.push([]);
    rows.push(['안내', '가족과 센터의 인수인계용 보조 기록입니다. 공식 급여제공기록이나 의료기록을 대체하지 않습니다.']);
    rows.push(['안내', '복약 체크율: ' + (exp ? pct + '% (도래한 ' + exp + '회 중 ' + tot + '회 기록)' : '기록 없음') + (fut ? ' · 아직 예정 ' + fut + '회 미포함' : '')]);
    rows.push(['안내', '선택한 기간에서 아직 시간이 오지 않은 복약 일정과 제외 기간은 분모에 넣지 않습니다.']);
    var txt = '\ufeff' + rows.map(function (r2) { return r2.map(csvEsc).join(','); }).join('\r\n');
    var ok = downloadFile('ansim-' + Sync.room + '-근무일지-' + r.from + '_' + r.to + '.csv', txt, 'text/csv;charset=utf-8');
    toast(ok ? '근무 일지를 표로 저장했어요' : '저장하지 못했어요');
  }

  /* ---- v5.9 처방 종료가 가까울 때 ---- */
  function rxSoonCallout(st) {
    var e = rxEndOf(st.cfg);
    if (!e) return '';
    var left = Math.round((parseDay(e).getTime() - parseDay(dayKey()).getTime()) / 864e5);
    if (left < 0 || left > 3) return '';
    var ph = (st.cfg.pharmacy || {});
    var tel = String(ph.phone || '').replace(/[^0-9+]/g, '');
    return '<div class="rx-soon">📅 처방이 ' + (left === 0 ? '오늘' : left + '일 뒤') + ' 끝나요 (' + fmtShort(e) + ') — ' +
      (tel ? '<a href="tel:' + esc(tel) + '">' + esc(ph.name || '약국') + '에 재처방 문의</a>' : '약국에 재처방을 문의하세요') + '</div>';
  }
  /* ---- v5.9 최근 7일 순응도 (자녀·통계) ---- */
  /* v7.2.2 계산은 doseDayCounts 한 곳으로 — 근무 일지·진료 요약서와 같은 분모(도래한 예정만) */
  function weekAdherence(st) {
    var exp = 0, done = 0, future = 0, miss = {}, nDays = 0;
    /* v6.5 자녀 4-9·T13 방(복약 설정)이 생기기 전 날은 분모에서 뺍니다 — 진료 요약서와 같은 기준 */
    var start = firstDoseDay(st);
    for (var i = 6; i >= 0; i--) {
      var k = addDays(dayKey(), -i);
      if (k < start) continue;
      nDays++;
      var c = doseDayCounts(st, k);
      exp += c.exp; done += c.done; future += c.future;
      if (c.miss) {
        var d = st.days[k] || emptyDay();
        c.ids.forEach(function (sid) { if (!d.slots[sid]) { var lb = slotLabel(sid); miss[lb] = (miss[lb] || 0) + 1; } });
      }
    }
    var top = '';
    Object.keys(miss).sort(function (a, b) { return miss[b] - miss[a]; }).forEach(function (k, i) { if (i === 0) top = k; });
    return { pct: exp ? Math.round((done / exp) * 100) : 0, done: done, exp: exp, future: future, top: top, miss: miss, days: nDays };
  }
  function weekAdherenceCard(st) {
    var w = weekAdherence(st);
    if (!w.exp) return '';
    /* v6.5 자녀 4-9·4-10·[77] 기간을 제목에 적고, 첫날(기록 4회 미만)은 '놓친 약'을 말하지 않습니다 */
    var few = w.days < 2 && w.exp < 4;
    /* v6.5.2 작심 체험 11 — '순응도'(의료 용어) 대신 쉬운 말. 의사용 요약서는 그대로 '복약 순응도' */
    return '<div class="card wk-card"><h3>📈 약 챙긴 비율<span class="side">' + (w.days >= 7 ? '최근 7일' : '시작한 지 ' + w.days + '일') + '</span></h3>' +
      '<div class="wk-top"><b>' + w.pct + '<small>%</small></b><span>도래한 ' + w.exp + '회 중 ' + w.done + '회 기록</span></div>' +
      '<div class="wk-bar"><i style="width:' + w.pct + '%"></i></div>' +
      (w.future ? '<div class="wk-note">아직 예정 ' + w.future + '회 · 미포함</div>' : '') +
      (few ? '<div class="wk-note">아직 기록이 적어요 — 며칠 지나면 더 정확해져요</div>'
        : w.top ? '<div class="wk-note">가장 자주 놓친 건 <b>' + esc(w.top) + '약</b>이에요</div>' : '<div class="wk-note">놓친 약 없이 잘 챙겼어요</div>') +
      '<div class="footnote" style="text-align:left;margin-top:6px">선택한 기간에서 아직 시간이 오지 않은 복약 일정과 제외 기간은 분모에 넣지 않습니다.</div>' +
    '</div>';
  }
  /* v6.5 자녀 T42 오늘 만든 방이면, 방을 만들기 전 시각의 약은 '놓침'으로 세지 않습니다 */
  function roomBornAt() {
    if (Sync.room === DEMO_ROOM) return 0;
    var first = 0;
    Sync.ops.forEach(function (o) { if (o && o.k === 'config' && o.v && o.v.slots && o.t && (!first || o.t < first)) first = o.t; });
    return first;
  }
  /* v6.5.3 작심 실사용 1 — 오늘뿐 아니라 '방을 만든 날'이면 언제든 같은 기준(요약서·통계 숫자 일치) */
  function roomBornMinOn(k) {
    var first = roomBornAt();
    if (!first) return -1;
    var d = kd(first);
    return dayKey(d) === k ? d.getHours() * 60 + d.getMinutes() : -1;
  }
  function roomBornMin() { return roomBornMinOn(dayKey()); }
  function slotBeforeRoomOn(st, sid, k) {
    var b = roomBornMinOn(k);
    return b >= 0 && slotStartMin(st.cfg, sid) < b;
  }
  function slotBeforeRoom(st, sid) { return slotBeforeRoomOn(st, sid, dayKey()); }

  /* ---- v5.9 화면 켜짐 유지 (약 시간대에만) ---- */
  var WAKE = { lock: null };
  function wakeKeep(on) {
    try {
      if (!wakeOn() || !on) {
        if (WAKE.lock) { WAKE.lock.release(); WAKE.lock = null; }
        return;
      }
      if (WAKE.lock || !navigator.wakeLock || document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then(function (l) { WAKE.lock = l; l.addEventListener('release', function () { WAKE.lock = null; }); }).catch(function () {});
    } catch (e) {}
  }

  /* ---- v5.9 추천(소개) 링크 — 누가 소개했는지 방에 남깁니다 ---- */
  function refFromUrl() {
    try {
      var q = new URLSearchParams(location.search);
      var r = String(q.get('ref') || q.get('from') || q.get('src') || '').replace(/[^a-zA-Z0-9가-힣._\-]/g, '').slice(0, 24);
      if (r) { lsSet('ansim:ref', r); lsSet('ansim:refat', String(Date.now())); }   /* v6.7 들어온 시각 — 7일 안에 만든 방만 공유 유입으로 셉니다 */
      return r;
    } catch (e) { return ''; }
  }

  function boot() {
    var bootAt = (window.performance && performance.now) ? performance.now() : 0;
    var ui = uaInfo();
    App.inApp = ui.inApp;
    App.ios = ui.ios;
    App.standalone = ui.standalone;
    /* v6.8 안드로이드 크롬·삼성 인터넷이 '설치 가능' 신호를 주면 띠의 [추가] 버튼으로 바로 설치 창을 엽니다 */
    try {
      window.addEventListener('beforeinstallprompt', function (ev) {
        ev.preventDefault();
        App.bip = ev;
        /* 다시 그리지 않고 버튼 글자만 바꿉니다 (입력 중인 글이 지워지지 않게) */
        if (!App.ios) Array.prototype.forEach.call(document.querySelectorAll('.a2hs-b, .a2hs-row .bl-btn'), function (ab) { ab.textContent = '추가'; });
      });
      window.addEventListener('appinstalled', function () {
        lsSet('ansim:a2hs:done', '1');
        App.bip = null;
        render();
      });
    } catch (eA2) {}
    /* v5.9 추천 링크(?ref=) — 누가 소개했는지 저장 */
    refFromUrl();
    /* v5.9 잠금 화면 알림을 받으면 이 폰에 이력으로 남깁니다 (서비스 워커가 보내 준 신호) */
    try {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('message', function (e) {
          var m = e.data || {};
          if (m && m.type === 'ansim:push') pushLogAdd(m.title, m.body);
        });
      }
    } catch (e) {}
    /* v6.5 자녀 5-1·5-2·5-11 시트·진료 요약서 포커스 관리 — 열면 안으로, Tab 은 안에서만, 닫으면 연 버튼으로 */
    try { setupDialogFocus(); } catch (eDf) {}
    /* v5.9 Esc 로 시트·확대 화면 닫기 */
    addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var sh = document.getElementById('sheet');
      if (sh && !sh.hidden) { closeSheet(); return; }
      var rp = document.getElementById('report');
      if (rp && !rp.hidden) { closeReport(); return; }
      if (App.sr) { App.sr = null; render(); return; }
      if (App.photoView) { App.photoView = null; render(); }
    });
    /* v5.9 입력 도우미 — 글자 수 표시(주의사항·일정 메모)와 약 찾기 거르기 */
    document.addEventListener('input', function (e) {
      var t = e.target;
      if (!t || !t.id) return;
      if (t.id === 'caution') {
        var c1 = document.getElementById('cautionCnt');
        if (c1) c1.textContent = String(t.value || '').length + '/160';
      } else if (t.id === 'seMemo') {
        var c2 = document.getElementById('seMemoCnt');
        if (c2) c2.textContent = String(t.value || '').length + '/80';
      } else if (t.id === 'medSearch') {
        var q = String(t.value || '').trim().toLowerCase();
        var rows = document.querySelectorAll('[data-med-row]');
        for (var ri = 0; ri < rows.length; ri++) {
          var nmv = String(rows[ri].getAttribute('data-name') || '').toLowerCase();
          rows[ri].style.display = (!q || nmv.indexOf(q) >= 0) ? '' : 'none';
        }
      }
    });
    /* v5.4 먹은 약 사진 입력칸은 화면(#app) 밖에 한 번만 만들어 둡니다 —
       카메라를 다녀와 화면이 다시 그려져도 입력칸이 살아 있어 사진이 끊기지 않습니다 */
    slotPhotoInput();

    /* v4.9 새 버전이 이 기기에 적용되면 화면에 알려 줍니다.
       처음 설치(controller 없음)일 때는 "새 버전"이 아니므로 알리지 않습니다. */
    try {
      if ('serviceWorker' in navigator) {
        var hadSW = !!navigator.serviceWorker.controller;
        navigator.serviceWorker.addEventListener('controllerchange', function () {
          if (!hadSW) { hadSW = true; return; }
          App.swUpdate = true;
          if (App.st) render();
        });
      }
    } catch (e) {}

    var q = new URLSearchParams(location.search);
    App.room = (q.get('room') || q.get('r') || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 20);
    /* v4.9 약국 발급 도우미 — 로그인·동의 없이 방을 만들어 QR 카드를 건넵니다 */
    App.pharm = !App.room && q.get('mode') === 'pharmacy';
    /* v7.0.3 P2(e) [새로 시작하기] 동의 화면에서 새로고침해도 첫 화면으로 돌아가지 않게 — 주소(?start=new)로 상태 유지 */
    if (!App.room && !App.pharm && q.get('start') === 'new' && !consentOk('')) {
      App.consentFrom = 'new';
      App.consentChk = { a: false, b: false };
      App.consentOpen = true;
    }
    window.addEventListener('popstate', function () {
      /* 뒤로 가기 = 동의 화면 닫기(첫 화면으로) */
      if (App.consentFrom === 'new' && App.consentOpen && !App.room && new URLSearchParams(location.search).get('start') !== 'new') {
        App.consentOpen = false; App.consentFrom = '';
        try { render(); } catch (e) {}
      }
    });
    /* v4.1 역할별 전용 링크 — 열쇠는 #k=(해시), 구형 ?k= 링크도 계속 받습니다 */
    App.k = tokenFromUrl();
    App.entryMode = !!q.get('mode');
    /* v6.0 보기 전용 링크(?view=1) — 형제·자매에게 보기만 하도록 보냅니다 */
    /* v6.1 이미 보낸 v6.0 링크('#k=…&view=1')도 보기 전용으로 받습니다 */
    var qh = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
    App.viewParam = q.get('view') === '1' || q.get('v') === '1' || qh.get('view') === '1';
    /* v6.1 보기 전용으로 처음 연 기기는 기억합니다 — 홈 화면 아이콘(주소에 view 없음)으로
       다시 열어도 보기 전용이 유지되게. (v6.0 은 읽기만 하고 저장하지 않아 다음에 열면 풀렸습니다) */
    if (App.viewParam && App.room) {
      var vkPrev = lsGet('ansim:ktoken:' + App.room);
      App.viewSelf = !!vkPrev;   /* 이미 이 방 열쇠가 있던 기기(가족 본인이 미리보기) */
      if (!vkPrev) lsSet('ansim:viewonly:' + App.room, '1');
    }
    /* 이 기기에 이미 다른 열쇠가 남아 있으면 검증 뒤에 바꿉니다(멀쩡한 링크를 잃지 않게).
       불러오자마자 저장해 두어야, 서버 응답을 기다리는 사이에 새로고침해도 링크를 잃지 않습니다. */
    if (App.k && App.room) {
      var tkKey = 'ansim:ktoken:' + App.room;
      var tkPrev = lsGet(tkKey) || '';
      /* v5.9.1 초대 기한 판정용: 이번에 열기 '전부터' 이 기기에 열쇠가 있었는지 */
      App.tkKnown = !!tkPrev;
      if (!tkPrev || tkPrev === App.k) lsSet(tkKey, App.k);
    }
    /* 주소창에서 즉시 열쇠를 지웁니다 — 카톡 미리보기·방문 기록·Referer에 남지 않게 */
    if (App.k) rewriteUrl(true);
    /* 같은 탭에 이미 방이 열려 있는데 새 링크(#k=)를 붙여 넣으면 화면 이동 없이 해시만 바뀝니다 — 그때도 역할을 바꿔 줍니다 */
    addEventListener('hashchange', function () {
      var hk = tokenFromUrl();
      if (!hk || !App.room) return;
      App.k = hk;
      App.kBad = false;
      var hs = App.st || derive(Array.from(Sync.ops.values()));
      var hm = modeOfToken(hs, hk);
      if (hm && !(inviteExpired(hs) && !App.tkKnown && lsGet('ansim:invok:' + Sync.room) !== '1')) { App.mode = hm; storeToken(hk); }
      /* v6.9.4 이 폰이 모르는 열쇠면 서버에 다시 물어봅니다(요양보호사 → 가족 링크 전환) */
      if (!hm && Sync.adapter === 'supabase' && Sync.serverModeTok !== hk) {
        Sync.probeState = ''; Sync.tokenMismatch = false; Sync.settled = false;
        Sync.startCloud().then(function () { Sync.settled = true; Sync.changed(); }).catch(function () { Sync.settled = true; render(); });
      }
      rewriteUrl(true);
      render();
    });
    App.mode = (q.get('mode') === 'family' || q.get('mode') === 'senior') ? q.get('mode') : 'caregiver';
    var tb = q.get('tab');
    if (tb === 'today' || tb === 'stats' || tb === 'sched' || tb === 'settings') App.tab = tb;

    if (!App.room) {
      if (App.pharm) { render(); track('pharmacy_view', true, true); return; }
      var last = lastRoomUrl();
      /* v7.0.8 홈 화면 아이콘으로 열었어도 이 기기에 없는 방이면 랜딩에 머물게 (오류 방으로 바로 가지 않게)
         v7.1.0 체험(데모) 방은 '마지막 방'으로 기억하지 않습니다 — 홈 아이콘으로 열어도 체험 화면에 갇히지 않게. */
      if (last && (roomOfUrl(last) === DEMO_ROOM || !roomOpenable(roomOfUrl(last)))) { lsDel(LAST_ROOM); last = ''; }
      /* v4.0 홈 화면 아이콘(설치 모드)으로 열었으면 마지막에 연 방을 바로 엽니다 */
      if (last && (App.standalone || q.get('src') === 'pwa')) {
        /* v6.5 [1:1 문의] 링크(?support=1)로 열었으면 방으로 옮겨도 문의 창이 열리게 */
        if (q.get('support') === '1') { var hi = last.indexOf('#'); last = hi >= 0 ? last.slice(0, hi) + '&support=1' + last.slice(hi) : last + '&support=1'; }
        location.replace(location.pathname + last);
        return;
      }
      /* v7.2 로그인 복귀(?authnew=1 · ?authback=1) — 주소에서 파라미터를 지우고 이어서 처리 */
      var backAuth = q.get('authnew') === '1' || q.get('authback') === '1' || q.get('login') === '1';
      if (backAuth) {
        try {
          var uB = new URL(location.href);
          ['authnew', 'authback', 'login'].forEach(function (pk) { uB.searchParams.delete(pk); });
          history.replaceState(null, '', uB.pathname + (uB.search ? uB.search : '') + (uB.hash || ''));
        } catch (eB) {}
      }
      render();
      track('landing_view', true, true);
      if (q.get('src') === 'kit') track('kit_scan', true, true);   /* v4.8 약국 인쇄물 QR로 들어옴 */
      /* v7.2 공유·블로그·QR 로 들어옴 (관리자 화면에서만 보는 익명 건수 — 방 번호·이름 없음) */
      var shq = String(q.get('ref') || q.get('from') || q.get('src') || '');
      var shk0 = refKindOf(shq);
      if (shk0) track(refEventOpen(shk0), true, true);
      /* v6.4 도움말·처리방침의 [1:1 오류 문의] 링크 — 방 없이도 문의 창을 열어 줍니다 */
      if (q.get('support') === '1') setTimeout(function () { openSupportSheet(); }, 400);
      if (Auth.isLoggedIn()) refreshMyRooms();
      if (q.get('authnew') === '1' && Auth.isLoggedIn()) {
        /* 카카오 로그인을 마치고 돌아옴 — 동의가 있으면 바로 새 방, 없으면 동의 화면 */
        if (consentOk('')) createRoom();
        else { App.consentFrom = 'new'; App.consentChk = { a: false, b: false }; App.consentOpen = true; render(); }
        return;
      }
      if (q.get('login') === '1') setTimeout(function () { authSheetOpen({ next: '' }); }, 200);
      return;
    }
    /* v4.8 첫 화면의 [체험해 보기]를 누른 수 — **v4.9**: 데모 화면은 서버와 전혀 주고받지 않도록
       (요청 0건 보장) 이 계측을 뺐습니다. 데모 진입 수는 랜딩 화면에서 따로 세게 됩니다. */

    /* v4.6 첫 화면(랜딩)만 검색에 노출하고, 방 주소는 검색에 올리지 않습니다 */
    try {
      var rb = document.createElement('meta');
      rb.name = 'robots';
      rb.content = 'noindex, nofollow';
      document.head.appendChild(rb);
    } catch (e) {}

    Sync.start(App.room);
    /* v7.2 로그인 관련 주소 파라미터 정리 + 이어서 처리 */
    if (q.get('authclaim') === '1' || q.get('authback') === '1') {
      try {
        var uAr = new URL(location.href);
        uAr.searchParams.delete('authclaim'); uAr.searchParams.delete('authback');
        history.replaceState(null, '', uAr.pathname + (uAr.search ? uAr.search : '') + (uAr.hash || ''));
      } catch (eAr) {}
    }
    if (Auth.isLoggedIn()) refreshMyRooms();
    if (q.get('authclaim') === '1' && Auth.isLoggedIn()) {
      /* 가족 링크로 연 방에서 로그인하고 돌아옴 — 계정 연결을 이어서 */
      var acTries = 0;
      var acTry = function () {
        acTries++;
        if (Sync.settled && App.st && roleNow(App.st) === 'family') { doClaimRoom(Sync.room); return; }
        if (acTries < 20) setTimeout(acTry, 500);
      };
      setTimeout(acTry, 400);
    }
    /* v7.2 다른 탭의 로그인·로그아웃을 따라갑니다 */
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        var bcAuth = new BroadcastChannel('ansim-auth');
        bcAuth.onmessage = function (ev) {
          var ty = ev && ev.data && ev.data.type;
          if (ty === 'login') { refreshMyRooms(); if (Sync.room && Sync.room !== DEMO_ROOM) reprobe(); else render(); }
          else if (ty === 'logout') { App.myRooms = null; if (Sync.room && Sync.room !== DEMO_ROOM) reprobe(); else render(); }
        };
      }
    } catch (eBc) {}
    /* v6.5 방 주소에 ?support=1 이 있으면 — 방 화면이 다 그려진 뒤(동의·잠금 화면이 아닐 때) 문의 창을 엽니다 */
    if (q.get('support') === '1') {
      var supTries = 0;
      var supTry = function () {
        supTries++;
        if (document.querySelector('#app .topbar') && document.getElementById('sheet') && document.getElementById('sheet').hidden) { openSupportSheet(); return; }
        if (supTries < 20) setTimeout(supTry, 600);
      };
      setTimeout(supTry, 600);
    }
    /* v5.9 누가 언제 열었는지 한 시간에 한 번 남깁니다 (서버 확인 뒤) */
    setTimeout(function () { if (App.st) accessLogSend(App.st); }, 5000);
    /* v5.9 서버에 쌓인 리마인드 발송 기록이 있으면 한 번 불러 옵니다 */
    setTimeout(function () { fetchPushHistory().then(function (rows) { if (rows) { App.pushHist = rows; if (App.tab === 'settings') render(); } }); }, 7000);
    /* v4.6 아이폰 Safari 등이 오래 안 쓴 사이트의 저장소를 지우지 않도록 '지속 저장'을 요청합니다.
       (v4.1부터 링크 열쇠가 주소가 아니라 이 기기에 남으므로 더 중요해졌습니다) */
    try {
      if (App.room !== DEMO_ROOM && navigator.storage && navigator.storage.persist) {
        navigator.storage.persisted().then(function (on) { if (!on) return navigator.storage.persist(); }).catch(function () {});
      }
    } catch (e) {}
    /* v3.5 이 기기 플랫폼 생체인증 지원 확인 — 잠금 화면 버튼·설정 카드 표시에 씀 */
    bioCheck().then(function () {
      if (App.st && pinNeeded(App.st)) render();
      else if (App.tab === 'settings' && App.st) render();
    });
    /* 어르신 화면은 시간대가 바뀌면 '지금 드실 약'이 바뀌어야 합니다 */
    /* v6.5 어르신 4-19 — 1분마다 통째로 다시 그리면 화면 읽기·키보드 위치를 잃어, 보여 줄 내용이 바뀔 때만 다시 그립니다 */
    setInterval(function () {
      if (App.mode === 'senior' && document.visibilityState === 'visible' && App.room) {
        var sig = '';
        try { sig = srTimeSig(App.st); } catch (eSig) { sig = String(Date.now()); }
        if (sig !== App.srSig) render();
      }
    }, 60000);
    /* v3.6 어르신 '방금 누른 거 취소' 30초 — 남은 초만 바꿔 그리고, 끝나면 한 번 다시 그립니다 */
    setInterval(function () {
      if (!App.srUndo) return;
      var left = 30000 - (Date.now() - App.srUndo.t);
      if (left <= 0) {
        App.srUndo = null;
        if (App.mode === 'senior') render();
        return;
      }
      var cd = document.getElementById('srUndoCd');
      if (cd) cd.textContent = Math.ceil(left / 1000) + '초 안에 누르면 지워져요';   /* v6.5 어르신 2-03 */
    }, 1000);
    /* v3.2 알람 — 30초마다 복약·일정 알람 시각을 확인합니다 */
    setInterval(function () { if (App.st) Alarm.check(App.st); }, 30000);
    setTimeout(function () { if (App.st) Alarm.check(App.st); }, 6000);

    /* v6.0 자동 잠금 — 공용 태블릿·요양원에서 손대지 않으면 다시 잠급니다 */
    ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
      document.addEventListener(ev, touchIdle, { passive: true });
    });
    touchIdle();
    setInterval(function () {
      var mins = idleLockMin();
      if (!mins || !App.st) return;
      if (Date.now() - (App.idleAt || Date.now()) < mins * 60000) return;
      var pc = pinCfg(App.st);
      if (pc.on && pinUnlocked()) {
        pinSetUnlocked(false);
        render();
        toast('오래 두셔서 화면을 잠갔어요', 3000);
      }
      touchIdle();
    }, 20000);
    /* v4.0 저장 대기 큐 — 15초마다 재전송 시도 */
    setInterval(function () { if (Sync.pendingCount()) Sync.flush(); }, 15000);

    /* v4.0 오프라인 ↔ 온라인 복구 */
    addEventListener('online', function () {
      App.netOff = false;
      updateSyncChip();
      if (Sync.adapter === 'local') Sync.startCloud().then(function () { Sync.flush(); Sync.changed(); });
      else Sync.flush();
      Sync.changed();
    });
    addEventListener('offline', function () {
      Sync.stopPoll();
      Sync.setStatus('offline');
      Sync.changed();
    });
    /* v6.5 폰 다크 모드를 바꾸면 (앱에서 직접 고르지 않았을 때만) 바로 따라갑니다 */
    try {
      var mqDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
      var onMq = function () { var dv = lsGet('ansim:dark'); if (dv !== '1' && dv !== '0') render(); };
      if (mqDark && mqDark.addEventListener) mqDark.addEventListener('change', onMq);
      else if (mqDark && mqDark.addListener) mqDark.addListener(onMq);
    } catch (e) {}

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        /* 가려지면 폴링을 멈춥니다 (배터리·데이터 절약) */
        Sync.stopPoll();
        return;
      }
      /* v5.4 카메라에서 사진을 찍고 돌아온 순간 — 사진이 앱으로 넘어오기 전에 화면을 다시 그리면
         고른 사진을 잃을 수 있어 1.5초만 미룹니다. change 이벤트가 먼저 오면 바로 풀립니다. */
      if (slotPhotoPending()) App.renderHoldUntil = Date.now() + 1500;
      Sync.changed();
      if (!navigator.onLine) { Sync.setStatus('offline'); return; }
      if (Sync.adapter === 'supabase') {
        Sync.pollOnce();
        Sync.schedulePoll(2000);   /* 다시 보이면 즉시 동기화 */
      } else if (Sync.adapter === 'local') {
        Sync.startCloud().then(function () { Sync.flush(); });
      }
      Sync.flush();
      /* v5.9 화면이 다시 보이면 화면 꺼짐 방지를 다시 잡습니다 */
      if (App.mode === 'senior' && App.st) { wakeKeep(true); render(); }
    });

    /* v6.0 첫 화면까지 걸린 시간 — 설정 > 앱 정보에 표시 (저사양 폰 점검용) */
    if (bootAt && window.requestAnimationFrame) {
      requestAnimationFrame(function () {
        try { App.firstPaint = Math.round((window.performance && performance.now ? performance.now() : 0) - bootAt); } catch (e) {}
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  /* v7.1.0 점검용 — 약포지 계산 함수를 밖에서 단위 테스트할 수 있게 함께 내보냅니다 (화면 동작과 무관) */
  window.__ansim = { Sync: Sync, App: App, render: render, Auth: Auth, refKindOf: refKindOf, memberMode: memberMode,
    pouchTrack: pouchTrack, pouchTomorrow: pouchTomorrow, pouchPlanToday: pouchPlanToday, pouchCfg: pouchCfg };
})();
