/* =========================================================
   안심핑 — 어르신 복약·돌봄 실시간 공유
   - 요양보호사: 큰 버튼 한 번으로 복약·컨디션 기록
   - 자녀: 실시간 확인, 약 설정, 일정 관리, 링크 공유
   동기화: Supabase(테이블 준비 시) → ntfy 실시간 → 기기 저장
   ========================================================= */
(function () {
  'use strict';

  /* ---------------- 공통 유틸 ---------------- */
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var DOW = ['일', '월', '화', '수', '목', '금', '토'];
  var uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  function dayKey(d) {
    d = d || new Date();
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
    var d = new Date(ts);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------- 정의 ---------------- */
  var SLOT_DEF = [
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
    elder: '김순자',
    slots: {
      am: { on: true, meal: '식후' },
      lunch: { on: true, meal: '식후' },
      dinner: { on: true, meal: '식후' },
      bed: { on: true, meal: '' }
    },
    prn: [
      { id: 'diarrhea', ico: '💧', label: '지사제', on: true },
      { id: 'gastritis', ico: '🛡️', label: '위염약', on: true },
      { id: 'constipation', ico: '🌿', label: '변비약', on: true }
    ],
    caution: '변비약은 물 한 컵 이상과 함께 드세요.',
    /* 약포지 번호(01/60) 자동 매칭 — at: 이 설정으로 번호 세기를 새로 시작한 시각 */
    pouch: { on: false, total: 60, start: 1, at: 0 }
  };

  var DISCLAIMER = '<b>안내</b> · 본 서비스는 가족과 돌봄 인력 간의 복약·일정 확인 기록용이며, 의학적 진단·처방을 대신하지 않습니다.';

  /* ---------------- 동기화 설정 ---------------- */
  var NTFY = 'https://ntfy.sh';
  var SUPA = {
    url: 'https://dvguhjohruxjlynysams.supabase.co',
    key: 'sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol',
    table: 'ansim_ping_rooms'
  };

  /* ---------------- 상태 계산 ---------------- */
  function emptyDay() {
    return { slots: {}, prn: {}, mood: null, chips: [], memo: '', tasks: {} };
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function derive(opsArr) {
    var st = { cfg: clone(DEFAULT_CONFIG), days: {}, sched: [], events: [] };
    var list = opsArr.slice().sort(function (a, b) {
      return ((a.t || 0) - (b.t || 0)) || (String(a.id) < String(b.id) ? -1 : 1);
    });
    for (var i = 0; i < list.length; i++) {
      var op = list[i];
      try { applyOp(st, op); } catch (e) { /* 손상된 항목은 건너뜀 */ }
      if (op.date && op.k !== 'config' && op.k !== 'sched') st.events.push(op);
    }
    return st;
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
      c.slots = Object.assign({}, clone(DEFAULT_CONFIG.slots), v.slots || {});
      if (Array.isArray(v.prn)) c.prn = clone(v.prn);
      c.pouch = Object.assign({}, DEFAULT_CONFIG.pouch, st.cfg.pouch || {}, v.pouch || {});
      st.cfg = c;
      return;
    }
    if (k === 'sched') {
      st.sched = Array.isArray(op.v) ? clone(op.v) : [];
      return;
    }
    if (k === 'reset') {
      var d0 = op.date;
      if (d0) st.days[d0] = emptyDay();
      return;
    }
    if (!op.date) return;
    var day = dayOf(st, op.date);
    if (k === 'slot') {
      if (op.v) day.slots[op.slot] = { t: op.t, p: (op.p == null ? null : op.p) };
      else delete day.slots[op.slot];
    } else if (k === 'prn') {
      var cur = day.prn[op.id] || { n: 0, t: null };
      cur.n = Math.max(0, cur.n + (op.delta || 0));
      if (op.delta > 0) cur.t = op.t;
      day.prn[op.id] = cur;
    } else if (k === 'mood') {
      day.mood = op.v ? { v: op.v, t: op.t } : null;
    } else if (k === 'chips') {
      day.chips = Array.isArray(op.v) ? op.v.slice() : [];
    } else if (k === 'memo') {
      day.memo = op.v || '';
    } else if (k === 'task') {
      if (op.v) day.tasks[op.id] = op.t;
      else delete day.tasks[op.id];
    }
  }

  function slotLabel(id) {
    for (var i = 0; i < SLOT_DEF.length; i++) if (SLOT_DEF[i].id === id) return SLOT_DEF[i].label;
    return id;
  }

  /* ---------------- 약포지 번호(01/60) ---------------- */
  var SLOT_HOUR = { am: 8, lunch: 12, dinner: 18, bed: 20 };

  function clampInt(v, lo, hi, dflt) {
    var n = parseInt(v, 10);
    if (!isFinite(n)) return dflt;
    return Math.max(lo, Math.min(hi, n));
  }
  function padTo(n, total) {
    var w = String(total).length;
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
    return { on: !!p.on, total: total, start: clampInt(p.start, 1, total, 1), at: p.at || 0 };
  }

  /* 체크된 약포지 번호를 세어 '다음에 드실 번호'를 계산합니다. */
  function pouchTrack(st) {
    var p = pouchCfg(st);
    var max = 0;
    Object.keys(st.days).forEach(function (k) {
      var slots = st.days[k].slots || {};
      Object.keys(slots).forEach(function (sid) {
        var r = slots[sid];
        if (r && r.p && (r.t || 0) >= p.at) max = Math.max(max, r.p);
      });
    });
    var next = max ? max + 1 : p.start;
    var empty = next > p.total;
    var remaining = empty ? 0 : Math.max(0, p.total - next + 1);
    var perDay = SLOT_DEF.filter(function (s) {
      return st.cfg.slots && st.cfg.slots[s.id] && st.cfg.slots[s.id].on;
    }).length || 1;
    return {
      cfg: p, max: max, next: next, empty: empty, remaining: remaining,
      perDay: perDay, daysLeft: Math.ceil(remaining / perDay)
    };
  }

  /* 지금 시간대에 해당하는 복약 칸 */
  function pickWindowSlot(enabled) {
    if (!enabled.length) return null;
    var now = new Date();
    var min = now.getHours() * 60 + now.getMinutes();
    var best = null;
    enabled.forEach(function (s) {
      if (SLOT_HOUR[s.id] * 60 <= min) best = s;
    });
    return best || enabled[0];
  }

  /* 어르신 초간단 화면의 상태 */
  function seniorView(st) {
    var today = dayKey();
    var d = st.days[today] || emptyDay();
    var cfg = st.cfg;
    var enabled = SLOT_DEF.filter(function (s) { return cfg.slots[s.id] && cfg.slots[s.id].on; });
    var tr = pouchTrack(st);
    var win = pickWindowSlot(enabled);
    var pending = enabled.filter(function (s) { return !d.slots[s.id]; });
    var due = pending[0] || null;
    var winTaken = !!(win && d.slots[win.id]);
    var v = { day: d, enabled: enabled, win: win, tr: tr, take: null, missed: false, already: null, next: null, allDone: false };
    var seq = tr.cfg.on && !tr.empty;   /* 약포지 번호를 쓰면 번호 순서대로 */

    if (seq) {
      /* 약포지 번호가 있는 집: 가장 앞선 '아직 안 드신 포' = 다음 번호 */
      if (due && (!win || SLOT_HOUR[due.id] <= SLOT_HOUR[win.id])) {
        v.take = due;
        v.missed = !!(win && SLOT_HOUR[due.id] < SLOT_HOUR[win.id]);
      } else if (due) {
        v.already = win;
        v.next = due;
      } else {
        v.allDone = true;
      }
    } else {
      /* 약포지 번호가 없는 집: 지금 시간대 약을 먼저 */
      if (win && !winTaken) {
        v.take = win;
      } else if (due) {
        v.already = win;
        v.next = due;
      } else {
        v.allDone = true;
      }
    }
    return v;
  }
  function schedIco(t) { return t === 'bath' ? '🛁' : t === 'hospital' ? '🏥' : '📌'; }

  function eventLabel(op, st) {
    if (op.k === 'slot') {
      return slotLabel(op.slot) + ' 약 ' + (op.v ? '복용 완료' + (op.p ? ' (' + pouchShort(op.p, pouchCfg(st).total) + ')' : '') : '체크 취소');
    }
    if (op.k === 'prn') {
      var nm = '필요시 약';
      (st.cfg.prn || []).forEach(function (p) { if (p.id === op.id) nm = p.label; });
      return nm + ' ' + (op.delta > 0 ? '복용 기록' : '기록 취소');
    }
    if (op.k === 'mood') {
      var m = null;
      MOODS.forEach(function (x) { if (x.v === op.v) m = x; });
      return '오늘 컨디션: ' + (m ? m.label : op.v);
    }
    if (op.k === 'chips') return '메모 표시: ' + (op.v || []).join(', ');
    if (op.k === 'memo') return '메모: ' + (op.v || '');
    if (op.k === 'task') {
      var title = '일정';
      (st.sched || []).forEach(function (s) { if (s.id === op.id) title = s.title; });
      return title + ' ' + (op.v ? '완료 체크' : '체크 취소');
    }
    return '기록';
  }

  /* ---------------- Sync ---------------- */
  var Sync = {
    room: '',
    ops: new Map(),
    status: 'init',
    adapter: 'local',
    lastId: null,
    lastRecv: 0,
    _ctrl: null,
    bc: null,
    _renderTimer: null,

    topic: function () { return 'ansimping-' + this.room; },
    storeKey: function () { return 'ansimping:' + this.room; },

    add: function (op) {
      if (!op || !op.id) return false;
      if (this.ops.has(op.id)) return false;
      this.ops.set(op.id, op);
      return true;
    },
    persist: function () {
      try { localStorage.setItem(this.storeKey(), JSON.stringify(Array.from(this.ops.values()))); } catch (e) {}
    },
    load: function () {
      try {
        var raw = localStorage.getItem(this.storeKey());
        if (raw) JSON.parse(raw).forEach(function (o) { Sync.add(o); });
      } catch (e) {}
    },
    changed: function () {
      var self = this;
      if (this._renderTimer) return;
      this._renderTimer = setTimeout(function () { self._renderTimer = null; render(); }, 30);
    },
    setStatus: function (s) { this.status = s; updateSyncChip(); },

    start: function (room) {
      this.room = room;
      this.load();
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          this.bc = new BroadcastChannel('ansimping:' + room);
          this.bc.onmessage = function (e) {
            if (Sync.add(e.data)) { Sync.persist(); Sync.changed(); }
          };
        }
      } catch (e) {}
      render();
      this.startCloud().then(function () { Sync.seedIfEmpty(); });
    },

    startCloud: async function () {
      try {
        if (await this.probeSupa()) {
          this.adapter = 'supabase';
          this.setStatus('live');
          this.pollSupa();
          this.changed();
          return;
        }
      } catch (e) {}
      try {
        var r = await fetch(NTFY + '/' + this.topic() + '/json?poll=1&since=all', { cache: 'no-store' });
        if (!r.ok) throw new Error('ntfy ' + r.status);
        var txt = await r.text();
        this.ingest(txt);
        this.adapter = 'ntfy';
        this.setStatus('live');
        this.changed();
        this.loopNtfy();
      } catch (e) {
        this.setStatus('local');
        console.warn('[안심핑] 실시간 연결 실패 — 이 기기에만 저장합니다.', e && e.message);
      }
    },

    probeSupa: async function () {
      var r = await fetch(SUPA.url + '/rest/v1/' + SUPA.table + '?select=id,ops&id=eq.' + encodeURIComponent(this.room), {
        headers: { apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key }
      });
      if (!r.ok) return false;
      var rows = await r.json();
      if (!Array.isArray(rows)) return false;
      if (rows[0] && Array.isArray(rows[0].ops)) {
        var self = this;
        rows[0].ops.forEach(function (o) { self.add(o); });
        this.persist();
      }
      return true;
    },

    pollSupa: async function () {
      while (true) {
        try {
          var r = await fetch(SUPA.url + '/rest/v1/' + SUPA.table + '?select=ops&id=eq.' + encodeURIComponent(this.room), {
            headers: { apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key }, cache: 'no-store'
          });
          if (r.ok) {
            var rows = await r.json();
            var n = 0;
            if (rows[0] && Array.isArray(rows[0].ops)) {
              rows[0].ops.forEach(function (o) { if (Sync.add(o)) n++; });
              if (n) { this.persist(); this.changed(); }
            }
          }
        } catch (e) {}
        await sleep(4000);
      }
    },

    ingest: function (txt) {
      var n = 0;
      String(txt).split('\n').forEach(function (line) {
        line = line.trim();
        if (!line) return;
        var m;
        try { m = JSON.parse(line); } catch (e) { return; }
        if (!m.message) return;
        if (m.event === 'message' && m.id) Sync.lastId = m.id;
        var op;
        try { op = JSON.parse(m.message); } catch (e) { return; }
        if (Sync.add(op)) n++;
      });
      this.lastRecv = Date.now();
      if (n) { this.persist(); this.changed(); }
    },

    /* ntfy 스트림을 계속 읽습니다 (끊기면 since=마지막id 로 이어받기) */
    loopNtfy: async function () {
      var base = NTFY + '/' + this.topic() + '/json';
      while (true) {
        var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        var killer = null;
        var timedOut = false;
        try {
          var since = this.lastId ? 'since=' + encodeURIComponent(this.lastId) : 'since=all';
          this._ctrl = ctrl;
          var r = await fetch(base + '?' + since, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
          if (r.status === 429) { this.setStatus('local'); await sleep(20000); continue; }
          if (!r.ok) { await sleep(5000); continue; }
          this.setStatus('live');
          this.lastRecv = Date.now();
          if (!r.body || !r.body.getReader) {
            await sleep(3000);
            continue;
          }
          var reader = r.body.getReader();
          var dec = new TextDecoder();
          var buf = '';
          var self = this;
          var arm = function () {
            if (killer) clearTimeout(killer);
            if (ctrl) killer = setTimeout(function () { timedOut = true; try { ctrl.abort(); } catch (e) {} }, 90000);
          };
          arm();
          while (true) {
            var step = await reader.read();
            if (step.done) break;
            arm();
            buf += dec.decode(step.value, { stream: true });
            var i;
            while ((i = buf.indexOf('\n')) >= 0) {
              var line = buf.slice(0, i);
              buf = buf.slice(i + 1);
              if (line.trim()) self.ingest(line + '\n');
            }
          }
          if (killer) clearTimeout(killer);
          await sleep(800);
        } catch (e) {
          if (killer) clearTimeout(killer);
          if (timedOut) { await sleep(500); continue; }
          this.setStatus('local');
          await sleep(6000);
        }
      }
    },

    pushSupa: async function (op) {
      try {
        var url = SUPA.url + '/rest/v1/' + SUPA.table;
        var h = { apikey: SUPA.key, Authorization: 'Bearer ' + SUPA.key, 'Content-Type': 'application/json' };
        var r = await fetch(url + '?select=ops&id=eq.' + encodeURIComponent(this.room), { headers: h, cache: 'no-store' });
        var rows = r.ok ? await r.json() : [];
        var mine = Array.from(this.ops.values());
        if (rows[0]) {
          var serverOps = Array.isArray(rows[0].ops) ? rows[0].ops : [];
          var seen = {};
          serverOps.forEach(function (o) { if (o && o.id) seen[o.id] = 1; });
          mine.forEach(function (o) { if (o && o.id && !seen[o.id]) { serverOps.push(o); seen[o.id] = 1; } });
          await fetch(url + '?id=eq.' + encodeURIComponent(this.room), {
            method: 'PATCH', headers: Object.assign({ Prefer: 'return=minimal' }, h),
            body: JSON.stringify({ ops: serverOps, updated_at: new Date().toISOString() })
          });
        } else {
          await fetch(url, {
            method: 'POST', headers: Object.assign({ Prefer: 'return=minimal' }, h),
            body: JSON.stringify({ id: this.room, ops: mine })
          });
        }
      } catch (e) {}
    },

    send: async function (op) {
      if (!op.id) op.id = uid();
      if (!op.t) op.t = Date.now();
      var fresh = this.add(op);
      this.persist();
      this.changed();
      if (this.bc) { try { this.bc.postMessage(op); } catch (e) {} }
      if (!fresh) return;
      if (this.adapter === 'ntfy') {
        try {
          await fetch(NTFY + '/' + this.topic(), {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify(op)
          });
        } catch (e) {
          this.setStatus('local');
        }
      } else if (this.adapter === 'supabase') {
        this.pushSupa(op);
      }
    },

    seedIfEmpty: function () {
      var self = this;
      setTimeout(function () {
        if (self.ops.size) return;
        var t = Date.now();
        self.send({ id: 'seed-config', t: t, k: 'config', v: DEFAULT_CONFIG });
        var today = new Date();
        var plus3 = new Date(Date.now() + 3 * 864e5);
        self.send({
          id: 'seed-sched', t: t + 1, k: 'sched', v: [
            { id: 's1', type: 'bath', title: '방문목욕', date: dayKey(today), time: '14:00', memo: '' },
            { id: 's2', type: 'hospital', title: '내과 방문', date: dayKey(plus3), time: '10:30', memo: '' }
          ]
        });
      }, 800);
    }
  };

  /* ---------------- 앱 상태 ---------------- */
  var App = {
    room: '',
    mode: 'caregiver',
    tab: 'sum',
    cfgDraft: null,
    editSched: null,
    form: { type: 'bath', title: '', date: '', time: '', memo: '' },
    st: null
  };

  /* ---------------- 렌더 ---------------- */
  function updateSyncChip() {
    var el = document.getElementById('syncChip');
    if (!el) return;
    var s = Sync.status;
    el.className = 'chip ' + (s === 'live' ? '' : 'local');
    el.textContent = s === 'live' ? '● 실시간 공유' : s === 'local' ? '● 이 기기 저장' : '● 연결 중';
  }

  function render() {
    var st = derive(Array.from(Sync.ops.values()));
    App.st = st;
    if (!App.room) {
      $('#app').innerHTML = renderLanding();
      return;
    }
    var active = document.activeElement;
    var keep = active && active.id ? { id: active.id, val: active.value, pos: active.selectionStart } : null;
    $('#app').innerHTML = App.mode === 'senior' ? renderSenior(st)
      : App.mode === 'family' ? renderFamily(st) : renderCaregiver(st);
    updateSyncChip();
    if (keep) {
      var el = document.getElementById(keep.id);
      if (el) {
        try {
          el.value = keep.val;
          if (keep.pos != null) el.setSelectionRange(keep.pos, keep.pos);
        } catch (e) {}
      }
    }
  }

  function topbar(modeLabel) {
    return '' +
      '<div class="topbar">' +
        '<div class="brand">안심핑</div>' +
        '<div class="topbar-actions">' +
          '<span class="chip" id="syncChip">● 연결 중</span>' +
          '<button class="icon-btn" data-a="share" aria-label="공유 링크">🔗</button>' +
        '</div>' +
      '</div>';
  }

  function elderHead(st, suffix) {
    var html = '' +
      '<header class="elder-head">' +
        '<div class="elder-name">' + esc(st.cfg.elder) + '<small>어르신</small></div>' +
        '<div class="elder-date">' + fmtLong(dayKey()) + ' · ' + suffix + '</div>';
    var today = dayKey();
    var badges = [];
    st.sched.filter(function (s) { return s.date === today; }).forEach(function (s) {
      badges.push('<span class="badge today">' + schedIco(s.type) + ' 오늘 ' + esc(s.time || '') + ' ' + esc(s.title) + '</span>');
    });
    st.sched.filter(function (s) { return s.date > today; }).slice(0, 3).forEach(function (s) {
      badges.push('<span class="badge soon">' + schedIco(s.type) + ' ' + fmtShort(s.date) + ' ' + esc(s.time || '') + ' ' + esc(s.title) + '</span>');
    });
    if (badges.length) html += '<div class="badges">' + badges.join('') + '</div>';
    html += '</header>';
    return html;
  }

  /* ---- 시작 화면 ---- */
  function renderLanding() {
    return '' +
      '<div class="landing">' +
        '<div class="logo">💊</div>' +
        '<h1>안심핑</h1>' +
        '<p class="sub">어르신 복약과 돌봄 일정을<br>가족과 한 화면에서 함께 확인합니다.</p>' +
        '<button class="btn-primary" data-a="newroom">새로 시작하기</button>' +
        '<p class="hint">링크 하나만 보내면 요양보호사도<br>설치 없이 바로 씁니다.</p>' +
        '<div class="demo">' +
          '<b>이렇게 씁니다</b>' +
          '<div style="font-size:16px;line-height:1.6">1. 요양보호사에게 <b>요양보호사 링크</b>를 보냅니다.<br>2. 어르신 약을 드시면 큰 버튼을 한 번 누릅니다.<br>3. 자녀는 <b>자녀 링크</b>에서 바로 확인합니다.</div>' +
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
    return '<div class="pouch-hero">' +
      '<div class="ph-lab">지금 드실 약포지</div>' +
      '<div class="ph-num">' + padTo(tr.next, p.total) + '<span class="ph-sl">/ ' + p.total + '</span></div>' +
      '<div class="ph-sub">약포지에 인쇄된 번호와 같은 번호입니다</div>' +
    '</div>';
  }

  function renderCaregiver(st) {
    var today = dayKey();
    var d = st.days[today] || emptyDay();
    var cfg = st.cfg;
    var slots = SLOT_DEF.filter(function (s) { return cfg.slots[s.id] && cfg.slots[s.id].on; });
    var doneN = slots.filter(function (s) { return d.slots[s.id]; }).length;
    var prns = (cfg.prn || []).filter(function (p) { return p.on; });
    var todayTasks = st.sched.filter(function (s) { return s.date === today; });

    var html = topbar() + elderHead(st, '요양보호사 기록');
    var pc = pouchCfg(st);

    /* 복약 */
    html += '<section class="sec">' +
      '<h2 class="sec-title">오늘 약 드셨어요?<span class="count">' + doneN + '/' + slots.length + '</span></h2>';
    if (!slots.length) {
      html += '<div class="card"><div class="empty">자녀 화면의 [약 설정]에서 복약 시간을 켜 주세요.</div></div>';
    } else {
      if (pc.on) html += pouchHero(st);
      html += '<div class="grid2">';
      slots.forEach(function (s) {
        var rec = d.slots[s.id];
        var meal = cfg.slots[s.id].meal;
        html += '<button class="dose' + (rec ? ' done' : '') + '" data-a="slot" data-v="' + s.id + '" aria-pressed="' + (rec ? 'true' : 'false') + '">' +
          '<span class="dose-ico">' + s.ico + '</span>' +
          '<span class="dose-lab">' + s.label + '</span>' +
          (s.meal && meal ? '<span class="meal">' + esc(meal) + '</span>' : '') +
          '<span class="dose-st">' + (rec ? (rec.p ? '<span class="dp">' + pouchShort(rec.p, pc.total) + '</span> · ' + fmtHM(rec.t) : fmtHM(rec.t) + ' 완료') : '체크 전') + '</span>' +
        '</button>';
      });
      html += '</div>';
    }
    html += '</section>';

    /* 약사 주의사항 */
    if (cfg.caution) {
      html += '<div class="caution"><b>💊 약사 주의사항</b><span>' + esc(cfg.caution) + '</span></div>';
    }

    /* 필요시 약 */
    if (prns.length) {
      html += '<section class="sec"><h2 class="sec-title">필요할 때만 드시는 약</h2>';
      prns.forEach(function (p) {
        var rec = d.prn[p.id] || { n: 0, t: null };
        html += '<div class="prn-row">' +
          '<button class="prn' + (rec.n ? ' has' : '') + '" data-a="prn" data-v="' + esc(p.id) + '">' +
            '<span class="prn-lab">' + esc(p.ico || '💊') + ' ' + esc(p.label) + '</span>' +
            '<span class="prn-n">' + (rec.n ? '오늘 ' + rec.n + '회 · ' + fmtHM(rec.t) : '오늘 0회') + '</span>' +
          '</button>' +
          (rec.n ? '<button class="prn-undo" data-a="prnundo" data-v="' + esc(p.id) + '" aria-label="' + esc(p.label) + ' 기록 취소">↺</button>' : '') +
        '</div>';
      });
      html += '</section>';
    }

    /* 컨디션 */
    var moodV = d.mood ? d.mood.v : '';
    html += '<section class="sec">' +
      '<h2 class="sec-title">오늘 컨디션</h2>' +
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
    html += '<input class="memo" id="memo" type="text" maxlength="80" placeholder="한 줄 메모 (선택)" value="' + esc(d.memo || '') + '">';
    html += '</section>';

    /* 오늘 일정 체크 */
    if (todayTasks.length) {
      html += '<section class="sec"><h2 class="sec-title">오늘 일정</h2>';
      todayTasks.forEach(function (s) {
        var done = !!d.tasks[s.id];
        html += '<button class="task' + (done ? ' done' : '') + '" data-a="task" data-v="' + esc(s.id) + '" aria-pressed="' + (done ? 'true' : 'false') + '">' +
          '<span>' + schedIco(s.type) + ' ' + esc(s.title) + ' ' + (done ? '완료' : '완료 체크') + '</span>' +
          '<span class="t-st">' + esc(s.time || '') + (done ? ' 완료' : '') + '</span>' +
        '</button>';
      });
      html += '</section>';
    }

    html += '<div class="disclaimer">' + DISCLAIMER + '</div>';
    html += '<div class="footnote">' + esc(cfg.elder) + ' 어르신 · 방 ' + esc(Sync.room) + '</div>';
    return html;
  }

  /* ---- 어르신 초간단 화면 (mode=senior) ---- */
  function renderSenior(st) {
    var v = seniorView(st);
    var tr = v.tr;
    var p = tr.cfg;
    var d = v.day;

    var html = '<div class="senior">';

    html += '<div class="sr-head">' +
      '<div class="sr-name">' + esc(st.cfg.elder) + '<small>어르신</small></div>' +
      '<div class="sr-date">' + fmtKo(dayKey()) + '</div>' +
    '</div>';

    if (!v.enabled.length) {
      html += '<div class="sr-main"><div class="sr-badge late">약 시간이 아직 설정되지 않았어요</div>' +
        '<div class="sr-empty">가족이 안심핑 [약 설정]에서<br>약 시간을 정해 주세요</div></div>';
      html += '<div class="sr-foot">안심핑 · ' + esc(st.cfg.elder) + ' 어르신</div>';
      return html + '</div>';
    }

    if (v.take) {
      var s = v.take;
      var meal = st.cfg.slots[s.id] && st.cfg.slots[s.id].meal;
      html += '<div class="sr-main">';
      html += '<div class="sr-badge' + (v.missed ? ' late' : '') + '">' + s.ico + ' ' +
        (v.missed ? s.label + '약 아직 안 드셨어요' : '지금 드실 ' + s.label + '약') + '</div>';

      if (p.on) {
        if (tr.empty) {
          html += '<div class="sr-pouch"><div class="sr-pouch-lab">약포지</div>' +
            '<div class="sr-empty">남은 약포지가 없어요<br>약국에 문의해 주세요</div></div>';
        } else {
          html += '<div class="sr-pouch">' +
            '<div class="sr-pouch-lab">약포지 번호' + (meal ? ' · ' + esc(meal) : '') + '</div>' +
            '<div class="sr-pouch-num">' + padTo(tr.next, p.total) + '<span>/ ' + p.total + '</span></div>' +
            '<div class="sr-pouch-hint">약포지에 인쇄된 번호와 같으면 드세요</div>' +
          '</div>';
        }
      } else {
        html += '<div class="sr-ico-big">' + s.ico + '</div>';
      }
      html += '</div>';
      html += '<button class="sr-btn" data-a="sr-take">약 먹었어요</button>';
    } else if (v.already) {
      var w = v.already;
      var rec = d.slots[w.id] || {};
      html += '<div class="sr-main">' +
        '<div class="sr-badge done">✓ 이미 드셨어요</div>' +
        '<div class="sr-done-big">' + w.ico + ' ' + w.label + '약 드셨어요</div>' +
        '<div class="sr-done-time">' + (rec.t ? fmtHM(rec.t) : '') + '</div>';
      if (v.next) {
        html += '<div class="sr-next">다음은 ' + v.next.ico + ' ' + v.next.label + ' ' +
          (p.on && !tr.empty ? '<b>' + pouchNum(tr.next, p.total) + '</b> 번이에요' : '약이에요') + '</div>';
      }
      html += '</div>';
      html += '<button class="sr-undo" data-a="sr-undo" data-v="' + w.id + '">방금 잘못 눌렀어요 · 되돌리기</button>';
    } else {
      html += '<div class="sr-main">' +
        '<div class="sr-badge done">✓ 오늘 약 다 드셨어요</div>' +
        '<div class="sr-done-big">수고하셨어요</div>';
      if (p.on && !tr.empty && v.enabled.length) {
        html += '<div class="sr-next">내일 ' + v.enabled[0].ico + ' ' + v.enabled[0].label + ' <b>' +
          pouchNum(tr.next, p.total) + '</b> 번이에요</div>';
      }
      html += '</div>';
      var lastS = v.enabled.length ? v.enabled[v.enabled.length - 1] : null;
      if (lastS && d.slots[lastS.id]) {
        html += '<button class="sr-undo" data-a="sr-undo" data-v="' + lastS.id + '">방금 잘못 눌렀어요 · 되돌리기</button>';
      }
    }

    html += '<div class="sr-foot">안심핑 · ' + esc(st.cfg.elder) + ' 어르신</div>';
    html += '</div>';
    return html;
  }

  /* ---- 자녀 화면 ---- */
  function renderFamily(st) {
    var html = topbar() + elderHead(st, '자녀 보기');
    var tabs = [
      { v: 'sum', label: '요약' },
      { v: 'med', label: '약 설정' },
      { v: 'sched', label: '일정' }
    ];
    html += '<nav class="tabs">';
    tabs.forEach(function (t) {
      html += '<button class="tab' + (App.tab === t.v ? ' on' : '') + '" data-a="tab" data-v="' + t.v + '">' + t.label + '</button>';
    });
    html += '</nav>';

    if (App.tab === 'med') html += familyMed(st);
    else if (App.tab === 'sched') html += familySched(st);
    else html += familySummary(st);

    html += '<div class="disclaimer">' + DISCLAIMER + '</div>';
    html += '<div class="footnote">' + esc(st.cfg.elder) + ' 어르신 · 방 ' + esc(Sync.room) + '</div>';
    return html;
  }

  function pouchCard(st) {
    var tr = pouchTrack(st);
    var p = tr.cfg;
    if (!p.on) return '';
    if (tr.empty) {
      return '<div class="card pouch-card"><h3>🔢 약포지 번호<span class="side">' + p.total + '포</span></h3>' +
        '<div class="empty">약포지 ' + p.total + '포를 모두 드셨어요. 새 처방이 나오면 [약 설정]에서 시작 번호를 바꿔 주세요.</div></div>';
    }
    return '<div class="card pouch-card"><h3>🔢 약포지 번호<span class="side">' + p.total + '포</span></h3>' +
      '<div class="pc-top"><b>' + padTo(tr.next, p.total) + '</b><span>/ ' + p.total + '</span></div>' +
      '<div class="pc-sub">' + (tr.max ? '지금 드실 차례' : '시작 번호') + ' · 약포지에 인쇄된 번호와 맞춰 드세요</div>' +
      '<div class="kv"><span class="k">남은 약</span><span class="v">' + tr.remaining + '포 · 하루 ' + tr.perDay + '회 기준 약 ' + tr.daysLeft + '일분</span></div>' +
      '<div class="kv"><span class="k">예상 소진일</span><span class="v">' + fmtDay(addDays(dayKey(), Math.max(0, tr.daysLeft - 1))) + '</span></div>' +
    '</div>';
  }

  function familySummary(st) {
    var today = dayKey();
    var d = st.days[today] || emptyDay();
    var cfg = st.cfg;
    var slots = SLOT_DEF.filter(function (s) { return cfg.slots[s.id] && cfg.slots[s.id].on; });
    var doneN = slots.filter(function (s) { return d.slots[s.id]; }).length;
    var prns = (cfg.prn || []).filter(function (p) { return p.on; });

    var html = '';

    /* 진행률 */
    html += '<div class="card">' +
      '<h3>💊 오늘 정규 복약<span class="side">' + fmtDay(today) + '</span></h3>' +
      '<div class="prog-top"><div class="prog-num">' + doneN + '<small>/' + slots.length + '</small></div>' +
      '<div class="prog-lab">' + (slots.length && doneN === slots.length ? '모두 완료했어요' : '완료') + '</div></div>' +
      '<div class="segs">';
    slots.forEach(function (s) {
      html += '<div class="seg' + (d.slots[s.id] ? ' on' : '') + '" title="' + s.label + '"></div>';
    });
    html += '</div>';
    if (!slots.length) html += '<div class="empty">약 설정에서 복약 시간을 켜 주세요.</div>';
    slots.forEach(function (s) {
      var rec = d.slots[s.id];
      var meal = cfg.slots[s.id].meal;
      html += '<div class="slot-line' + (rec ? ' done' : '') + '">' +
        '<span class="s-ico">' + s.ico + '</span>' +
        '<span class="s-name">' + s.label + '</span>' +
        (s.meal && meal ? '<span class="s-badge">' + esc(meal) + '</span>' : '') +
        '<span class="s-time">' + (rec ? (rec.p ? pouchShort(rec.p, pouchCfg(st).total) + ' · ' : '') + fmtHM(rec.t) + ' 완료' : '아직') + '</span>' +
      '</div>';
    });
    html += '</div>';

    html += pouchCard(st);

    /* 필요시 약 */
    if (prns.length) {
      html += '<div class="card"><h3>💧 필요시 약</h3>';
      prns.forEach(function (p) {
        var rec = d.prn[p.id] || { n: 0, t: null };
        html += '<div class="kv"><span class="k">' + esc(p.ico || '💊') + ' ' + esc(p.label) + '</span>' +
          '<span class="v">' + (rec.n ? '오늘 ' + rec.n + '회 · ' + fmtHM(rec.t) : '복용 없음') + '</span></div>';
      });
      html += '</div>';
    }

    /* 컨디션 */
    var mood = null;
    MOODS.forEach(function (m) { if (d.mood && m.v === d.mood.v) mood = m; });
    html += '<div class="card"><h3>🙂 오늘 컨디션</h3>';
    if (mood || (d.chips && d.chips.length) || d.memo) {
      if (mood) html += '<div class="kv"><span class="k">상태</span><span class="v"><span class="mood-pill ' + mood.v + '">' + mood.ico + ' ' + mood.label + '</span> ' + fmtHM(d.mood.t) + '</span></div>';
      if (d.chips && d.chips.length) html += '<div class="kv"><span class="k">메모</span><span class="v">' + d.chips.map(esc).join(' · ') + '</span></div>';
      if (d.memo) html += '<div class="kv"><span class="k">한 줄</span><span class="v">' + esc(d.memo) + '</span></div>';
    } else {
      html += '<div class="empty">아직 오늘 기록이 없어요.</div>';
    }
    html += '</div>';

    /* 타임라인 */
    var ev = st.events.filter(function (o) { return o.date === today; })
      .sort(function (a, b) { return (b.t || 0) - (a.t || 0); }).slice(0, 12);
    html += '<div class="card"><h3>🕒 오늘 기록<span class="side">최근 ' + ev.length + '건</span></h3>';
    if (!ev.length) html += '<div class="empty">아직 기록이 없어요.</div>';
    else {
      html += '<ul class="timeline">';
      ev.forEach(function (o) {
        html += '<li><span class="tt">' + fmtHM(o.t) + '</span><span class="tx">' + esc(eventLabel(o, st)) + '</span></li>';
      });
      html += '</ul>';
    }
    html += '</div>';

    return html;
  }

  function familyMed(st) {
    if (!App.cfgDraft) App.cfgDraft = clone(st.cfg);
    var cfg = App.cfgDraft;
    var html = '<div class="card"><h3>👤 어르신 정보</h3>' +
      '<label class="field" style="margin-bottom:0"><span class="lab">성함</span>' +
      '<input id="elderName" type="text" maxlength="12" placeholder="예: 김순자" value="' + esc(cfg.elder || '') + '"></label>' +
      '</div>';
    html += '<div class="card"><h3>⏰ 정규 복약<span class="side">켜면 요양보호사 화면에 나타나요</span></h3>';
    SLOT_DEF.forEach(function (s) {
      var c = cfg.slots[s.id] || { on: false, meal: '식후' };
      html += '<div class="row-line">' +
        '<span class="r-lab">' + s.ico + ' ' + s.label + '</span>' +
        (s.meal ? '<span class="segsel" data-slot-meal="' + s.id + '">' +
          ['식전', '식후'].map(function (m) {
            return '<button type="button" data-a="meal" data-slot="' + s.id + '" data-v="' + m + '" aria-pressed="' + (c.meal === m ? 'true' : 'false') + '" class="' + (c.meal === m ? 'on' : '') + '">' + m + '</button>';
          }).join('') + '</span>' : '') +
        '<button type="button" class="switch' + (c.on ? ' on' : '') + '" data-a="toggle-slot" data-v="' + s.id + '" aria-pressed="' + (c.on ? 'true' : 'false') + '" aria-label="' + s.label + ' 복약 ' + (c.on ? '끄기' : '켜기') + '"></button>' +
      '</div>';
    });
    html += '</div>';

    html += '<div class="card"><h3>🔢 약포지 번호<span class="side">01/60 자동 매칭</span></h3>';
    var pk = Object.assign({}, DEFAULT_CONFIG.pouch, cfg.pouch || {});
    html += '<div class="row-line">' +
      '<span class="r-lab">약포지 번호 표시</span>' +
      '<button type="button" class="switch' + (pk.on ? ' on' : '') + '" data-a="toggle-pouch" aria-pressed="' + (pk.on ? 'true' : 'false') + '" aria-label="약포지 번호 표시 ' + (pk.on ? '끄기' : '켜기') + '"></button>' +
    '</div>';
    if (pk.on) {
      var tot0 = clampInt(pk.total, 1, 999, 60);
      var st0 = clampInt(pk.start, 1, tot0, 1);
      html += '<label class="field"><span class="lab">총 포수</span>' +
        '<input id="pouchTotal" type="number" inputmode="numeric" min="1" max="999" step="1" value="' + tot0 + '"></label>' +
        '<label class="field"><span class="lab">지금 먹을 번호 (시작 번호)</span>' +
        '<input id="pouchStart" type="number" inputmode="numeric" min="1" max="999" step="1" value="' + st0 + '"></label>' +
        '<div class="pouch-preview">화면에 <b id="pouchPreview">' + pouchNum(st0, tot0) + '</b> 처럼 보입니다</div>' +
        '<div class="footnote" style="text-align:left">저장한 뒤 약을 체크하면 번호가 1씩 올라가고, 체크를 취소하면 되돌아갑니다.</div>';
    } else {
      html += '<div class="footnote" style="text-align:left">약포지에 <b>01/60</b>처럼 번호가 인쇄되어 나오면 켜 주세요. 어르신·요양보호사 화면에 지금 드실 번호가 크게 뜹니다.</div>';
    }
    html += '</div>';

    html += '<div class="card"><h3>💧 필요시 약</h3>';
    (cfg.prn || []).forEach(function (p) {
      html += '<div class="row-line">' +
        '<span class="r-lab">' + esc(p.ico || '💊') + ' ' + esc(p.label) + '</span>' +
        '<button type="button" class="btn-danger" data-a="del-prn" data-v="' + esc(p.id) + '">삭제</button>' +
        '<button type="button" class="switch' + (p.on ? ' on' : '') + '" data-a="toggle-prn" data-v="' + esc(p.id) + '" aria-pressed="' + (p.on ? 'true' : 'false') + '" aria-label="' + esc(p.label) + ' ' + (p.on ? '끄기' : '켜기') + '"></button>' +
      '</div>';
    });
    html += '<div class="row-line" style="border-top:1px solid #edf1f4;padding-top:12px">' +
      '<input id="newPrn" class="memo" style="flex:1;min-height:50px" placeholder="새 약 이름 (예: 진통제)">' +
      '<button type="button" class="btn-ghost" data-a="add-prn">추가</button></div>';
    html += '</div>';

    html += '<div class="card"><h3>📝 약사 주의사항</h3>' +
      '<textarea id="caution" class="memo" style="min-height:96px;padding:12px 14px;line-height:1.5" placeholder="예: 변비약은 물 한 컵 이상과 함께 드세요.">' + esc(cfg.caution || '') + '</textarea>' +
      '<div class="footnote" style="text-align:left">이 내용은 요양보호사 화면에 그대로 보입니다.</div>' +
      '</div>';

    html += '<button class="btn-primary" data-a="savecfg">설정 저장</button>';
    return html;
  }

  function familySched(st) {
    var today = dayKey();
    var html = '<div class="card"><h3>📅 다가오는 일정</h3>';
    var list = st.sched.slice().sort(function (a, b) { return (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')); });
    if (!list.length) html += '<div class="empty">등록된 일정이 없어요.</div>';
    list.forEach(function (s) {
      var past = s.date < today;
      html += '<div class="sched-item">' +
        '<div class="si-top">' + schedIco(s.type) + ' ' + esc(s.title) +
          '<span class="si-when">' + (past ? '지난 ' : '') + esc(fmtShort(s.date)) + ' ' + esc(s.time || '') + '</span>' +
        '</div>' +
        '<div class="si-memo"><input class="memo" style="min-height:46px;font-size:16px" data-a="sched-memo" data-v="' + esc(s.id) + '" placeholder="방문 후 처방 변경 메모" value="' + esc(s.memo || '') + '"></div>' +
        '<div class="si-top" style="margin-top:9px;gap:6px">' +
          '<button type="button" class="btn-ghost" data-a="sched-edit" data-v="' + esc(s.id) + '">수정</button>' +
          '<button type="button" class="btn-danger" data-a="sched-del" data-v="' + esc(s.id) + '">삭제</button>' +
        '</div>' +
      '</div>';
    });
    html += '</div>';

    var f = App.form;
    var editing = App.editSched;
    html += '<div class="card"><h3>' + (editing ? '✏️ 일정 수정' : '➕ 일정 추가') + '</h3>' +
      '<label class="field"><span class="lab">종류</span><select id="sfType">' +
        '<option value="bath"' + (f.type === 'bath' ? ' selected' : '') + '>🛁 방문목욕</option>' +
        '<option value="hospital"' + (f.type === 'hospital' ? ' selected' : '') + '>🏥 병원 방문</option>' +
        '<option value="etc"' + (f.type === 'etc' ? ' selected' : '') + '>📌 기타</option>' +
      '</select></label>' +
      '<label class="field"><span class="lab">이름</span><input id="sfTitle" type="text" placeholder="예: 내과 방문" value="' + esc(f.title) + '"></label>' +
      '<label class="field"><span class="lab">날짜</span><input id="sfDate" type="date" value="' + esc(f.date) + '"></label>' +
      '<label class="field"><span class="lab">시간</span><input id="sfTime" type="time" value="' + esc(f.time) + '"></label>' +
      '<button class="btn-primary" data-a="' + (editing ? 'sched-save' : 'sched-add') + '">' + (editing ? '수정 저장' : '일정 추가') + '</button>' +
      (editing ? '<button type="button" class="btn-ghost" style="width:100%;margin-top:8px" data-a="sched-cancel">취소</button>' : '') +
    '</div>';
    return html;
  }

  /* ---------------- 공유 시트 ---------------- */
  function linkFor(mode) {
    return location.origin + location.pathname + '?room=' + encodeURIComponent(Sync.room) + '&mode=' + mode;
  }

  function openSheet() {
    var sheet = document.getElementById('sheet');
    var other = App.mode === 'family' ? 'caregiver' : 'family';
    sheet.innerHTML = '' +
      '<button class="sheet-back" data-a="close-sheet" aria-label="닫기"></button>' +
      '<div class="sheet-inner">' +
        '<div class="sheet-head"><h2>🔗 링크 보내기</h2><button class="icon-btn" data-a="close-sheet" aria-label="닫기">✕</button></div>' +
        '<div class="sheet-sub">링크 하나면 설치 없이 바로 열립니다. 카톡으로 붙여넣어 보내세요.</div>' +
        '<div class="link-box">' +
          '<div class="lb-lab">👩‍⚕️ 요양보호사 링크 <span style="font-weight:600">(약 체크하는 화면)</span></div>' +
          '<div class="link-row"><input id="linkCare" readonly value="' + esc(linkFor('caregiver')) + '"><button data-a="copy" data-v="caregiver">복사</button></div>' +
        '</div>' +
        '<div class="link-box">' +
          '<div class="lb-lab">👨‍👩‍👧 자녀 링크 <span style="font-weight:600">(확인·설정하는 화면)</span></div>' +
          '<div class="link-row"><input id="linkFam" readonly value="' + esc(linkFor('family')) + '"><button data-a="copy" data-v="family">복사</button></div>' +
        '</div>' +
        '<div class="link-box">' +
          '<div class="lb-lab">👴 어르신 폰용 링크 <span style="font-weight:600">(딱 1개 버튼)</span></div>' +
          '<div class="link-row"><input id="linkSenior" readonly value="' + esc(linkFor('senior')) + '"><button data-a="copy" data-v="senior">복사</button></div>' +
        '</div>' +
        '<div class="sheet-actions three">' +
          '<button class="btn-ghost" data-a="mode" data-v="caregiver">요양보호사</button>' +
          '<button class="btn-ghost" data-a="mode" data-v="family">자녀</button>' +
          '<button class="btn-ghost" data-a="mode" data-v="senior">어르신</button>' +
        '</div>' +
        '<div class="footnote">방 번호 ' + esc(Sync.room) + ' · 이 방을 아는 사람만 볼 수 있습니다</div>' +
      '</div>';
    sheet.hidden = false;
  }
  function closeSheet() {
    var sheet = document.getElementById('sheet');
    sheet.hidden = true;
    sheet.innerHTML = '';
  }

  function toast(msg) {
    var el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('show'); }, 1800);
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

  /* ---------------- 이벤트 ---------------- */
  function today() { return dayKey(); }

  document.addEventListener('click', async function (e) {
    var t = e.target.closest('[data-a]');
    if (!t) return;
    var a = t.dataset.a;
    var v = t.dataset.v;
    var st = App.st || derive(Array.from(Sync.ops.values()));
    var d = st.days[today()] || emptyDay();

    if (a === 'newroom') {
      var id = Math.random().toString(36).slice(2, 8);
      location.href = location.pathname + '?room=' + id + '&mode=caregiver';
      return;
    }
    if (a === 'share') { openSheet(); return; }
    if (a === 'close-sheet') { closeSheet(); return; }
    if (a === 'mode') {
      App.mode = v;
      App.tab = 'sum';
      App.cfgDraft = null;
      history.replaceState(null, '', '?room=' + encodeURIComponent(Sync.room) + '&mode=' + v);
      closeSheet();
      render();
      return;
    }
    if (a === 'copy') {
      var ok = await copyText(linkFor(v));
      t.textContent = ok ? '복사됨' : '실패';
      t.classList.add('done');
      setTimeout(function () { t.textContent = '복사'; t.classList.remove('done'); }, 1600);
      if (ok) toast(v === 'caregiver' ? '요양보호사 링크를 복사했어요' : v === 'senior' ? '어르신 폰용 링크를 복사했어요' : '자녀 링크를 복사했어요');
      return;
    }
    if (a === 'tab') {
      App.tab = v;
      if (v === 'med') App.cfgDraft = clone(st.cfg);
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (a === 'slot') {
      var rec = d.slots[v];
      if (rec) {
        Sync.send({ k: 'slot', date: today(), slot: v, v: false });
        return;
      }
      var pc0 = pouchCfg(st);
      var tr0 = pouchTrack(st);
      var pn = (pc0.on && !tr0.empty) ? tr0.next : null;
      Sync.send({ k: 'slot', date: today(), slot: v, v: true, p: pn });
      toast(slotLabel(v) + ' 복용 체크' + (pn ? ' · ' + pouchShort(pn, pc0.total) : ''));
      return;
    }
    if (a === 'sr-take') {
      var sv = seniorView(st);
      if (!sv.take) return;
      var pn2 = (sv.tr.cfg.on && !sv.tr.empty) ? sv.tr.next : null;
      Sync.send({ k: 'slot', date: today(), slot: sv.take.id, v: true, p: pn2 });
      toast(sv.take.label + '약 복용 확인' + (pn2 ? ' · ' + pouchShort(pn2, sv.tr.cfg.total) : ''));
      return;
    }
    if (a === 'sr-undo') {
      if (!window.confirm('방금 누른 기록을 취소할까요?')) return;
      Sync.send({ k: 'slot', date: today(), slot: v, v: false });
      toast('기록을 취소했어요');
      return;
    }
    if (a === 'prn') {
      Sync.send({ k: 'prn', date: today(), id: v, delta: 1 });
      return;
    }
    if (a === 'prnundo') {
      Sync.send({ k: 'prn', date: today(), id: v, delta: -1 });
      return;
    }
    if (a === 'mood') {
      Sync.send({ k: 'mood', date: today(), v: d.mood && d.mood.v === v ? null : v });
      return;
    }
    if (a === 'chip') {
      var arr = (d.chips || []).slice();
      var i = arr.indexOf(v);
      if (i >= 0) arr.splice(i, 1); else arr.push(v);
      Sync.send({ k: 'chips', date: today(), v: arr });
      return;
    }
    if (a === 'task') {
      Sync.send({ k: 'task', date: today(), id: v, v: !d.tasks[v] });
      return;
    }

    /* 자녀: 설정 */
    if (!App.cfgDraft) App.cfgDraft = clone(st.cfg);
    var cfg = App.cfgDraft;
    if (a === 'toggle-slot') {
      cfg.slots[v] = cfg.slots[v] || { on: false, meal: '식후' };
      cfg.slots[v].on = !cfg.slots[v].on;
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
      cfg.prn = (cfg.prn || []).filter(function (p) { return p.id !== v; });
      render();
      return;
    }
    if (a === 'add-prn') {
      var inp = document.getElementById('newPrn');
      var name = (inp && inp.value || '').trim();
      if (!name) { toast('약 이름을 적어 주세요'); return; }
      cfg.prn = cfg.prn || [];
      cfg.prn.push({ id: 'c_' + uid(), ico: '💊', label: name, on: true });
      render();
      return;
    }
    if (a === 'savecfg') {
      var ca = document.getElementById('caution');
      if (ca) cfg.caution = ca.value;
      var nm = document.getElementById('elderName');
      if (nm && nm.value.trim()) cfg.elder = nm.value.trim();

      /* 약포지 번호 */
      cfg.pouch = Object.assign({}, DEFAULT_CONFIG.pouch, cfg.pouch || {});
      var ptEl = document.getElementById('pouchTotal');
      var psEl = document.getElementById('pouchStart');
      cfg.pouch.total = clampInt(ptEl ? ptEl.value : cfg.pouch.total, 1, 999, 60);
      cfg.pouch.start = clampInt(psEl ? psEl.value : cfg.pouch.start, 1, cfg.pouch.total, 1);
      var prevP = pouchCfg(st);
      if (cfg.pouch.on && (!prevP.on || cfg.pouch.start !== prevP.start)) {
        cfg.pouch.at = Date.now();  /* 번호 세기를 새로 시작 */
      }

      Sync.send({ k: 'config', v: clone(cfg) });
      toast('약 설정을 저장했어요');
      return;
    }

    /* 자녀: 일정 */
    if (a === 'sched-add' || a === 'sched-save') {
      var type = ($('#sfType') || {}).value || 'etc';
      var title = (($('#sfTitle') || {}).value || '').trim();
      var date = ($('#sfDate') || {}).value || '';
      var time = ($('#sfTime') || {}).value || '';
      if (!title) title = type === 'bath' ? '방문목욕' : type === 'hospital' ? '병원 방문' : '일정';
      if (type === 'bath' && /병원|의원|치과|내과|외과|한의원|검진|진료|재입원/.test(title)) type = 'hospital';
      if (type === 'hospital' && /목욕|이·미용|미용|간호|재활|운동|산책/.test(title)) type = 'bath';
      if (!date) { toast('날짜를 골라 주세요'); return; }
      var list = st.sched.slice();
      if (a === 'sched-save' && App.editSched) {
        list = list.map(function (s) {
          return s.id === App.editSched ? Object.assign({}, s, { type: type, title: title, date: date, time: time }) : s;
        });
        App.editSched = null;
      } else {
        list.push({ id: 's_' + uid(), type: type, title: title, date: date, time: time, memo: '' });
      }
      App.form = { type: 'bath', title: '', date: dayKey(), time: '', memo: '' };
      Sync.send({ k: 'sched', v: list });
      toast('일정을 저장했어요');
      return;
    }
    if (a === 'sched-edit') {
      var s0 = st.sched.filter(function (s) { return s.id === v; })[0];
      if (s0) {
        App.editSched = s0.id;
        App.form = { type: s0.type, title: s0.title, date: s0.date, time: s0.time || '', memo: s0.memo || '' };
        render();
      }
      return;
    }
    if (a === 'sched-cancel') {
      App.editSched = null;
      App.form = { type: 'bath', title: '', date: dayKey(), time: '', memo: '' };
      render();
      return;
    }
    if (a === 'sched-del') {
      var del = st.sched.filter(function (s) { return s.id === v; })[0];
      if (del && window.confirm('"' + del.title + ' ' + fmtShort(del.date) + '" 일정을 삭제할까요?')) {
        Sync.send({ k: 'sched', v: st.sched.filter(function (s) { return s.id !== v; }) });
      }
      return;
    }
  });

  document.addEventListener('change', function (e) {
    var el = e.target;
    if (!el || !el.id) return;
    if (el.id === 'memo') {
      Sync.send({ k: 'memo', date: today(), v: el.value.trim() });
      return;
    }
    if (el.id === 'caution' && App.cfgDraft) {
      App.cfgDraft.caution = el.value;
      return;
    }
    if (el.dataset && el.dataset.a === 'sched-memo') {
      var st = App.st;
      var list = st.sched.map(function (s) {
        return s.id === el.dataset.v ? Object.assign({}, s, { memo: el.value }) : s;
      });
      Sync.send({ k: 'sched', v: list });
    }
  });

  document.addEventListener('input', function (e) {
    var el = e.target;
    if (!el || !el.id) return;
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
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeSheet();
    if (e.key === 'Enter' && e.target && e.target.id === 'memo') e.target.blur();
  });

  /* ---------------- 시작 ---------------- */
  function boot() {
    var q = new URLSearchParams(location.search);
    App.room = (q.get('room') || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 20);
    App.mode = (q.get('mode') === 'family' || q.get('mode') === 'senior') ? q.get('mode') : 'caregiver';
    if (App.form.date === '') App.form.date = dayKey();
    if (!App.room) { render(); return; }
    Sync.start(App.room);
    /* 어르신 화면은 시간대가 바뀌면 '지금 드실 약'이 바뀌어야 합니다 */
    setInterval(function () {
      if (App.mode === 'senior' && document.visibilityState === 'visible' && App.room) render();
    }, 60000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - (Sync.lastRecv || 0) > 25000 && Sync._ctrl) {
        try { Sync._ctrl.abort(); } catch (e) {}
      }
      Sync.changed();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.__ansim = { Sync: Sync, App: App, render: render };
})();
