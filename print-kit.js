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
      '<path d="' + path + '" fill="#0F172A"/></svg>';
  }
  (function () {
    var q = new URLSearchParams(location.search);
    var hash = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
    var nm = document.getElementById('nm'), tel = document.getElementById('tel');
    nm.value = (q.get('name') || '').slice(0, 30);   /* v6.2 앱(30자)과 맞춤 */
    tel.value = (q.get('tel') || '').slice(0, 20);

    var base = location.origin + location.pathname.replace(/print-kit\.html$/, '');
    var room = (q.get('room') || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 20);
    var role = q.get('role') === 'caregiver' ? 'caregiver' : q.get('role') === 'senior' ? 'senior' : 'family';
    var token = (hash.get('k') || q.get('k') || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 32);
    var roomOk = !!(room && token);
    var link = roomOk ? base + '?room=' + encodeURIComponent(room) + '#k=' + encodeURIComponent(token)
      : base + '?src=kit';

    var TEL_HINT = '약국 번호 적기';   /* v7.2.6 전화번호가 비어 있을 때 빈 밑줄 대신 보여 줄 안내 */
    function fill() {
      [['nm', nm.value.trim()], ['tel', tel.value.trim()]].forEach(function (x) {
        document.querySelectorAll('[data-f="' + x[0] + '"]').forEach(function (el) {
          if (x[1]) { el.textContent = x[1]; }
          else if (x[0] === 'tel') { el.innerHTML = '<span class="tel-hint">' + TEL_HINT + '</span>'; }
          else { el.innerHTML = '<span class="blank">&nbsp;</span>'; }
        });
      });
      var note = document.getElementById('telnote');
      if (note) note.hidden = !!tel.value.trim();
    }
    function qrAll() {
      /* v6.1 방 열쇠가 든 QR은 가족에게 건네는 1쪽 안내문에만 넣습니다.
         약봉투·약통 스티커, 카운터 카드, 복지관 교실 안내는 여러 사람이 보거나 잃어버릴 수 있어
         항상 '안심핑 첫 화면' QR(열쇠 없음)로 인쇄합니다. (v6.0 은 8장 스티커 전부에 가족 열쇠가 들어갔습니다) */
      var svg = qrSvg(link, 200);
      var startSvg = roomOk ? qrSvg(base + '?src=kit', 200) : svg;
      var firstPage = document.querySelector('#pages .page') || document.querySelector('.page');
      document.querySelectorAll('.qr-slot').forEach(function (el) {
        el.innerHTML = (firstPage && firstPage.contains(el)) ? svg : startSvg;
      });
      document.querySelectorAll('.js-room').forEach(function (el) {
        el.textContent = roomOk && firstPage && firstPage.contains(el) ?('방 ' + room.toUpperCase() + ' · ' + (role === 'family' ? '가족 링크' : role === 'caregiver' ? '요양보호사 링크' : '어르신 링크'))
          : '안심핑 시작 QR';
      });
      var bar = document.getElementById('roombar');
      if (roomOk) {
        bar.hidden = false;
        var rname = role === 'family' ? '가족' : role === 'caregiver' ? '요양보호사' : '어르신';
        bar.innerHTML = '🔗 <b>1쪽 안내문</b>의 QR에만 <b>' + rname + ' 링크</b>(방 ' + room + ')가 들어갑니다 — ' +
          (role === 'family' ? '가족에게만 건네 주세요.' : role === 'caregiver' ? '요양보호사에게만 건네 주세요.' : '어르신 폰에서만 쓰세요.') +
          ' 스티커·카운터 카드는 열쇠 없는 시작 QR이라 약봉투에 붙여도 안전해요.';
      } else {
        bar.hidden = false;
        bar.innerHTML = '이 키트는 <b>안심핑 첫 화면</b> QR로 인쇄됩니다. 앱 [설정 → 우리 약국]에서 <b>이 방 QR 카드</b>를 열면 가족 링크가 들어간 카드가 나옵니다.';
      }
    }
    nm.addEventListener('input', fill);
    tel.addEventListener('input', fill);
    document.getElementById('printBtn').addEventListener('click', function () { fill(); window.print(); });

    function fit() {
      var wrap = document.getElementById('pageswrap');
      var pages = document.getElementById('pages');
      var sc = Math.min(1, (window.innerWidth - 16) / 794);
      pages.style.transform = 'scale(' + sc + ')';
      wrap.style.height = (pages.scrollHeight * sc) + 'px';
    }
    addEventListener('resize', fit);
    fit(); fill(); qrAll();
  })();
