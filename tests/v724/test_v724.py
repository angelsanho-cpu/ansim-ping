"""안심핑 v7.2.4 — 폴드7 최종 감사 P1 안전카피 · P2 다듬기

무엇을 확인하나
  ① 정적: BUILD v7.2.5 · BUILD_AT 2027-01-02 · ?v=136 · CACHE ansim-v725-1
     · 요양보호사 약포지 카드가 시각 전에는 '다음 약포지' + 다음 약 시각(.ph-when)
     · 어르신 '다음 약포지' 대비 수정(.sr-pouch.dim opacity 1) · 체험 역할 버튼 한 줄 CSS
  ② 요양보호사 화면(체험 방 pouchdemo77 · 390px) 시간대별 카피
     - 02:00 · 07:29 (아침 8시 창 전) → '다음 약포지' + '아침 08:00' · 01/60
     - 07:30 · 08:00 (아침 창 안) → '지금 드실 약포지' + 시각 없음 · 01/60
     - 10:00 (아침 기록 뒤) → '다음 약포지' + '점심 12:30' · 08/60
     - 12:00 (점심 창 안) → '지금 드실 약포지' · 08/60
     - 16:00 → '다음 약포지' + '저녁 19:00' · 09/60
     - 18:30 → '지금 드실 약포지' · 09/60
     - 22:30 (네 칸 기록 뒤) → '내일 첫 약포지' · 11/60 (기존 동작 유지)
  ③ 실시간 방(로컬 저장소의 일반 방)에서도 같은 카피 — 새벽 2시 '다음 약포지 아침 08:00'
  ④ 이른 복용 vs 투약 안내 — 새벽 2시 아침 칸을 누르면 '아직 아침 시간(08:00) 전이에요' 확인 뒤
     [맞아요, 기록]으로 '이른 복용' 배지와 함께 기록되고, 8시 창 안(08:05)에서는 확인 없이 바로 기록됨.
     (기록 동작 자체는 그대로 — 카피만 바뀜)
  ⑤ 체험 역할 버튼 '요양보호사' 한 줄 — 360 · 390 · 768 · 1968px (어르신 모드, 라이트·다크)
     버튼 높이 44px(한 줄) · nowrap · 가로 넘침 0
  ⑥ 어르신 화면 첫 약 전 '다음 약포지' 대비 ≥ 4.5:1 (라이트·다크 · 보통/큰 글씨)
  ⑦ 스크린샷 → /workspace/reports/2026-12-31-polish-ansim/

실행: LD_LIBRARY_PATH=/workspace/.cache/apt/root/usr/lib/x86_64-linux-gnu TZ=Asia/Seoul python3 tests/v724/test_v724.py
"""
import http.server, socketserver, threading, json, os, sys
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SHOTDIR = '/workspace/reports/2026-12-31-polish-ansim'
os.makedirs(SHOTDIR, exist_ok=True)
KST = timezone(timedelta(hours=9))
DAY = '2026-12-31'
FAILS = []
CHECKS = [0]
socketserver.TCPServer.allow_reuse_address = True


def at(h, m):
    return datetime(2026, 12, 31, h, m, tzinfo=KST)


def ms(dt):
    return int(dt.timestamp() * 1000)


class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass


srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
srv.daemon_threads = True
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = 'http://127.0.0.1:%d' % PORT


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:500]))
        print('  FAIL', name, '|', str(detail)[:300])


def read(p):
    return open(os.path.join(ROOT, p), encoding='utf-8', errors='replace').read()


HERO_JS = """() => {
  const hero = document.querySelector('#app .pouch-hero');
  if (!hero) return null;
  const lab = hero.querySelector('.ph-lab');
  const when = hero.querySelector('.ph-when');
  const num = hero.querySelector('.ph-num');
  const lr = lab ? lab.getBoundingClientRect() : null;
  const wr = when ? when.getBoundingClientRect() : null;
  return {
    lab: lab ? lab.textContent : '',
    when: when ? when.textContent : '',
    hasWhen: !!when,
    whenInsideLab: !!(when && lab && when.parentElement === lab),
    sameRow: !!(wr && lr && Math.abs((wr.top + wr.bottom) / 2 - (lr.top + lr.bottom) / 2) < 10),
    num: num ? num.textContent.replace(/\\s+/g, '') : '',
    full: hero.innerText.replace(/\\s+/g, ' ').trim(),
    sw: document.documentElement.scrollWidth, iw: window.innerWidth
  };
}"""


def new_ctx(b, w=390, h=844, dark=False, bigtext=None, tz='Asia/Seoul'):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id=tz)
    c.route('**supabase.co/**', lambda route: route.abort())
    init = ''
    if dark:
        init += "try{localStorage.setItem('ansim:dark','1');}catch(e){}"
    if bigtext:
        init += "try{localStorage.setItem('ansim:%s','1');}catch(e){}" % bigtext
    if init:
        c.add_init_script(script=init)
    return c


def open_demo(b, now, mode='caregiver', w=390, h=844, dark=False, bigtext=None, wait=2600):
    c = new_ctx(b, w, h, dark, bigtext)
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.clock.install(time=now)
    pg.goto(BASE + '/index.html?room=pouchdemo77&mode=%s' % mode, wait_until='load')
    pg.wait_for_timeout(wait)
    return c, pg, errs


def live_cfg():
    return {
        'elder': '김정자',
        'slots': {'fast': {'on': False}, 'am': {'on': True, 'meal': '식후'}, 'lunch': {'on': True, 'meal': '식후'},
                  'dinner': {'on': True, 'meal': '식후'}, 'bed': {'on': True, 'meal': ''}},
        'alarm': {'fast': {'on': False, 'time': '06:30'}, 'am': {'on': True, 'time': '08:00'},
                  'lunch': {'on': True, 'time': '12:30'}, 'dinner': {'on': True, 'time': '19:00'},
                  'bed': {'on': True, 'time': '21:00'}},
        'pouch': {'on': True, 'total': 60, 'start': 1},
        'vitals': {'on': False},
        'pharmacy': {'name': '', 'phone': '', 'addr': ''},
    }


def open_live(b, now, room='v724live01', mode='caregiver', ops=None):
    """로컬 저장소로 여는 일반 방(체험 방 아님) — 서버 없이 앱을 그대로 씁니다."""
    c = new_ctx(b, 390, 844)
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.clock.install(time=now)
    if ops is None:
        ops = [{'id': 'c1', 't': ms(now) - 2 * 86400000, 'k': 'config', 'v': live_cfg()}]
    blob = json.dumps(ops, ensure_ascii=False)
    js = "try { localStorage.setItem('ansimping:%s', %s);" % (room, json.dumps(blob, ensure_ascii=False))
    js += " localStorage.setItem('ansim:consent:room:%s', String(%d)); } catch (e) {}" % (room, ms(now))
    pg.add_init_script(script=js)
    pg.goto(BASE + '/index.html?room=%s&mode=%s' % (room, mode), wait_until='load')
    pg.wait_for_timeout(1300)
    return c, pg, errs


def static_checks():
    app, sw, idx, pk, cb, rdm, css = (read('app.js'), read('sw.js'), read('index.html'), read('print-kit.html'),
                                      read('auth/callback.html'), read('README.md'), read('style.css'))
    check('BUILD v7.2.5 · 2027-01-02', "var BUILD = 'v7.2.5';" in app and "var BUILD_AT = '2027-01-02';" in app)
    check('SW CACHE ansim-v725-1', "var CACHE = 'ansim-v725-1';" in sw)
    assets = sw[sw.index('var ASSETS = ['):sw.index('];', sw.index('var ASSETS = ['))]
    check('SW 자원 v=136 ×4', all(("'./%s?v=136'" % f) in assets for f in ('app.js', 'style.css', 'boot.js', 'print-kit.js'))
          and 'v=135' not in assets)
    check('index ?v=136 ×3', idx.count('?v=136') == 3 and '?v=135' not in idx)
    check('print-kit ?v=136', 'print-kit.js?v=136' in pk)
    check('callback ?v=136', 'callback.js?v=136' in cb)
    check('README v7.2.5 · ansim-v725-1 · v=136', 'v7.2.5' in rdm and 'ansim-v725-1' in rdm and '`v=136`' in rdm)
    check('README v7.2.5 항목', '- v7.2.5 (2027-01-02):' in rdm)
    check('SW 변경 이력 v7.2.5', '- v7.2.5:' in sw and 'ansim-v725-1' in sw)

    # 요양보호사 카드 안전카피 — 다음 약포지 + 다음 시각 + 30분 창 기준
    check('pouchHero: 다음/이번 약포지 분기 (v7.2.5: 지금 드실 약포지 없음)', "'다음 약포지'" in app and "'이번 약포지'" in app and '지금 드실 약포지' not in app)
    check('pouchHero: 시각 span(.ph-when)', 'class="ph-when"' in app and 'slotClock(st.cfg, whenS.id)' in app)
    check('pouchHero: 약 드실 창 = 칸 시각 30분 전', 'slotStartMin(st.cfg, s.id) - 30 <= nowMT' in app)
    check('pouchHero: 오늘 다 기록하면 내일 첫 약포지 유지', "tmP ? '내일 첫 약포지'" in app)

    # P2 CSS
    check('CSS .ph-when 흰 글씨·14px·nowrap', '.pouch-hero .ph-lab .ph-when{' in css
          and 'color:#fff' in css.split('.pouch-hero .ph-lab .ph-when{')[1].split('}')[0]
          and 'font-size:14px' in css.split('.pouch-hero .ph-lab .ph-when{')[1].split('}')[0]
          and 'white-space:nowrap' in css.split('.pouch-hero .ph-lab .ph-when{')[1].split('}')[0])
    check('CSS .sr-pouch.dim opacity 1 (대비 수정)', '.sr-pouch.dim{opacity:1}' in css)
    check('CSS 체험 역할 버튼 nowrap', '.demo-bar .db-tabs button{white-space:nowrap' in css
          and '.demo-bar .db-tabs{gap:3px}' in css)

    # 기록 동작(이른 복용 확인) 코드는 그대로
    check('기록 경로 그대로 — recordSlotTake', 'function recordSlotTake' in app)
    check('이른 복용 확인 스낵 그대로', "'맞아요, 기록'" in app and 'slotStartMin(st.cfg, v) - 30 > nowMins()' in app)


def demo_caregiver_sweep(b):
    cases = [
        ('02:00', at(2, 0), '다음 약포지', '아침 08:00', '01/60'),
        ('07:29', at(7, 29), '다음 약포지', '아침 08:00', '01/60'),
        ('07:30', at(7, 30), '이번 약포지', '아침 08:00', '01/60'),
        ('08:00', at(8, 0), '이번 약포지', '아침 08:00', '01/60'),
        ('10:00', at(10, 0), '다음 약포지', '점심 12:30', '08/60'),
        ('12:00', at(12, 0), '이번 약포지', '점심 12:30', '08/60'),
        ('16:00', at(16, 0), '다음 약포지', '저녁 19:00', '09/60'),
        ('18:30', at(18, 30), '이번 약포지', '저녁 19:00', '09/60'),
        ('22:30', at(22, 30), '내일 첫 약포지', '', '11/60'),
    ]
    for label, now, lab, when, num in cases:
        c, pg, errs = open_demo(b, now, 'caregiver')
        h = pg.evaluate(HERO_JS)
        tag = '체험 요양보호사 %s' % label
        check(tag + ': 카드 있음', bool(h))
        if h:
            if when:
                check(tag + ": '%s' + '%s'" % (lab, when),
                      h['lab'] == lab + when and h['when'] == when and h['hasWhen'], (h['lab'], h['when']))
                check(tag + ': 시각이 제목 바로 옆 같은 줄', h['whenInsideLab'] and h['sameRow'], h)
            else:
                check(tag + ": '%s' · 시각 없음" % lab,
                      h['lab'] == lab and not h['hasWhen'], (h['lab'], h['when']))
            check(tag + ': 번호 %s' % num, h['num'] == num, h['num'])
            check(tag + ': 가로 넘침 0', h['sw'] <= h['iw'], (h['sw'], h['iw']))
            if when:
                check(tag + ": '지금 드실' 없음", '지금 드실' not in h['full'], h['full'])
            check(tag + ': 카드 아래 안내 유지', '약포지에 인쇄된 번호와 같은 번호입니다' in h['full'], h['full'])
        check(tag + ': JS 오류 없음', not errs, errs[:2])
        if label == '02:00':
            pg.screenshot(path=os.path.join(SHOTDIR, 'caregiver-next-pouch-390-local.png'), full_page=False)
            # 360px에서도 시각이 제목과 같은 줄에 들어가는지
            c2, pg2, errs2 = open_demo(b, now, 'caregiver', w=360, h=780)
            h2 = pg2.evaluate(HERO_JS)
            check('체험 요양보호사 360px 02:00: 다음 약포지 + 아침 08:00', bool(h2) and h2['lab'] == '다음 약포지아침 08:00'
                  and h2['sameRow'] and h2['sw'] <= h2['iw'], h2)
            check('체험 요양보호사 360px 02:00: JS 오류 없음', not errs2, errs2[:2])
            c2.close()
        c.close()


def live_room_checks(b):
    # ③ 실시간(일반) 방 — 새벽 2시 첫 약 전
    c, pg, errs = open_live(b, at(2, 0))
    h = pg.evaluate(HERO_JS)
    check('실방 요양보호사 02:00: 다음 약포지 + 아침 08:00', bool(h) and h['lab'] == '다음 약포지아침 08:00' and h['num'] == '01/60', h)
    check('실방 요양보호사 02:00: 지금 드실 약포지 없음', bool(h) and '지금 드실' not in h['full'], h)
    check('실방 요양보호사 02:00: JS 오류 없음', not errs, errs[:2])

    # ④ 이른 복용 — 02:00 아침 칸 클릭 → 확인 스낵 → [맞아요, 기록]
    check('02:00 아침 칸은 눌러서 기록 가능(비활성 아님)', pg.evaluate(
        "() => { const b = document.querySelector('.dose[data-v=am]'); return !!b && !b.disabled; }"))
    pg.click('.dose[data-v="am"]')
    pg.wait_for_timeout(250)
    sn = pg.evaluate("() => { const s = document.getElementById('snack'); return s ? s.innerText.replace(/\\s+/g, ' ').trim() : ''; }")
    check('02:00 아침 칸: 이른 복용 확인 스낵', '아직 아침 시간(08:00) 전이에요' in sn and '맞아요, 기록' in sn, sn)
    check('02:00 확인 전에는 기록 안 됨', pg.evaluate(
        "() => !document.querySelector('.dose[data-v=am]').classList.contains('done')"))
    pg.click('#snack button')
    pg.wait_for_timeout(400)
    after = pg.evaluate("""() => ({
      done: !!document.querySelector('.dose[data-v="am"]').classList.contains('done'),
      early: !!document.querySelector('.dose[data-v="am"] .dose-cf.early'),
      tile: document.querySelector('.dose[data-v="am"]').innerText.replace(/\\s+/g, ' ').trim()})""")
    h2 = pg.evaluate(HERO_JS)
    check('02:00 이른 기록 완료: done + 이른 복용 배지 + 01/60', after['done'] and after['early'] and '01/60' in after['tile'], after)
    check('이른 기록 뒤 카드는 다음 약포지 + 점심 12:30 · 02/60',
          bool(h2) and h2['lab'] == '다음 약포지점심 12:30' and h2['num'] == '02/60', h2)
    check('이른 기록 흐름 JS 오류 없음', not errs, errs[:2])
    c.close()

    # 08:05 (아침 창 안) — 확인 없이 바로 기록되는지
    c, pg, errs = open_live(b, at(8, 5), room='v724live02')
    h = pg.evaluate(HERO_JS)
    check('실방 요양보호사 08:05: 이번 약포지 + 아침 08:00 · 01/60', bool(h) and h['lab'] == '이번 약포지아침 08:00' and h['num'] == '01/60', h)
    pg.click('.dose[data-v="am"]')
    pg.wait_for_timeout(400)
    sn = pg.evaluate("() => { const s = document.getElementById('snack'); return s ? s.innerText.trim() : ''; }")
    after = pg.evaluate("""() => ({
      done: !!document.querySelector('.dose[data-v="am"]').classList.contains('done'),
      early: !!document.querySelector('.dose[data-v="am"] .dose-cf.early'),
      tile: document.querySelector('.dose[data-v="am"]').innerText.replace(/\\s+/g, ' ').trim()})""")
    h2 = pg.evaluate(HERO_JS)
    check('08:05 아침 칸: 확인 스낵 없이 바로 기록', '전이에요' not in sn, sn)
    check('08:05 아침 기록: done · 이른 복용 아님 · 01/60', after['done'] and not after['early'] and '01/60' in after['tile'], after)
    check('08:05 기록 뒤 카드: 다음 약포지 + 점심 12:30 · 02/60',
          bool(h2) and h2['lab'] == '다음 약포지점심 12:30' and h2['num'] == '02/60', h2)
    check('08:05 기록 흐름 JS 오류 없음', not errs, errs[:2])
    c.close()


BAR_JS = """() => {
  const bar = document.querySelector('.demo-bar');
  const tabs = document.querySelector('.demo-bar .db-tabs');
  const btns = Array.from(document.querySelectorAll('.db-tabs button'));
  const br = bar.getBoundingClientRect(), tr = tabs.getBoundingClientRect();
  function lines(el) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const ys = [];
    let n;
    while ((n = w.nextNode())) {
      if (!n.textContent.trim()) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const r of rg.getClientRects()) if (r.width > 0) ys.push(r.top + r.height / 2);
    }
    ys.sort((a, b) => a - b);
    let k = 0, last = -1e9;
    for (const y of ys) { if (y - last > 8) { k++; last = y; } }
    return k;
  }
  return {
    bar: {l: br.left, r: br.right, h: br.height},
    tabs: {l: tr.left, r: tr.right},
    sw: document.documentElement.scrollWidth, iw: innerWidth,
    btns: btns.map(b => { const r = b.getBoundingClientRect(); const cs = getComputedStyle(b);
      return {text: b.innerText.replace(/\\s+/g, ' ').trim(), w: r.width, h: r.height, l: r.left, r: r.right,
              lines: lines(b), ws: cs.whiteSpace, fs: parseFloat(cs.fontSize),
              sh: b.scrollHeight, ch: b.clientHeight, sw2: b.scrollWidth, cw: b.clientWidth}; })
  };
}"""


def role_bar_checks(b):
    for w, h in ((360, 780), (390, 844), (768, 1024), (1968, 900)):
        for dark in ((False, True) if w == 390 else (False,)):
            c, pg, errs = open_demo(b, at(2, 0), 'senior', w=w, h=h, dark=dark)
            r = pg.evaluate(BAR_JS)
            tag = '체험 역할 버튼 %dpx %s' % (w, '다크' if dark else '라이트')
            check(tag + ': 버튼 3개', len(r['btns']) == 3, [x['text'] for x in r['btns']])
            for bt in r['btns']:
                nm = tag + ' ' + bt['text'].split(' ')[-1]
                check(nm + ': 한 줄(줄 수 1 · 높이 ≤ 46)', bt['lines'] == 1 and bt['h'] <= 46 and bt['sh'] <= bt['ch'] + 1,
                      (bt['lines'], bt['h'], bt['sh'], bt['ch']))
                check(nm + ': nowrap · 글씨 ≥ 14px', bt['ws'] == 'nowrap' and bt['fs'] >= 14, (bt['ws'], bt['fs']))
                check(nm + ': 버튼이 체험 바 안에', bt['l'] >= r['bar']['l'] - 0.5 and bt['r'] <= r['bar']['r'] + 0.5,
                      (bt['l'], bt['r'], r['bar']))
                check(nm + ': 글자 넘침 없음', bt['sw2'] <= bt['cw'] + 1, (bt['sw2'], bt['cw']))
            check(tag + ': 가로 넘침 0', r['sw'] <= r['iw'], (r['sw'], r['iw']))
            check(tag + ': JS 오류 없음', not errs, errs[:2])
            if not dark:
                name = 'senior-rolebar-%d-local.png' % w
                pg.screenshot(path=os.path.join(SHOTDIR, name), full_page=False)
            c.close()


CONTRAST_JS = """() => {
  function rgb(s){ const m = s.match(/\\d+(\\.\\d+)?/g).map(Number); return m.slice(0, 3); }
  function lum(c){ const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); }
  function cr(a, b){ const l1 = lum(a), l2 = lum(b); const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05); }
  const bg = rgb(getComputedStyle(document.body).backgroundColor);
  const out = [];
  document.querySelectorAll('.sr-pouch.dim .sr-pouch-lab, .sr-pouch.dim .sr-pouch-hint, .sr-pouch.dim .sr-pouch-num, .sr-pouch.dim .sr-pouch-num span').forEach(el => {
    const cs = getComputedStyle(el);
    let op = 1, n = el; while (n && n.nodeType === 1) { op *= parseFloat(getComputedStyle(n).opacity); n = n.parentElement; }
    const raw = rgb(cs.color);
    const c = raw.map((v, i) => v * op + bg[i] * (1 - op));
    out.push({cls: el.className || el.tagName, txt: (el.textContent || '').trim().slice(0, 24),
              ratio: Math.round(cr(c, bg) * 100) / 100, fs: parseFloat(cs.fontSize), op: op});
  });
  return {bg: bg, items: out};
}"""


def contrast_checks(b):
    for dark in (False, True):
        for bt in (None, 'bigtext', 'bigtext2'):
            c, pg, errs = open_demo(b, at(2, 0), 'senior', dark=dark, bigtext=bt)
            r = pg.evaluate(CONTRAST_JS)
            tag = '어르신 다음 약포지 %s %s' % ('다크' if dark else '라이트', bt or '보통')
            check(tag + ': .sr-pouch.dim 있음', len(r['items']) == 4, r['items'])
            check(tag + ': 다음 약포지 문구', any(x['txt'] == '다음 약포지' for x in r['items']), r['items'])
            for it in r['items']:
                check(tag + ' ' + str(it['cls']) + ' 대비 ≥ 4.5:1', it['ratio'] >= 4.5, it)
            check(tag + ': JS 오류 없음', not errs, errs[:2])
            if bt is None and not dark:
                pg.screenshot(path=os.path.join(SHOTDIR, 'senior-next-pouch-390-local.png'), full_page=False)
            c.close()

    # 요양보호사 카드 제목 옆 시각 — 흰 글씨(#fff) · 14px, 카드 가장 밝은 초록(#0A7F65) 대비 4.5:1 이상
    c, pg, errs = open_demo(b, at(2, 0), 'caregiver')
    st = pg.evaluate("""() => { const el = document.querySelector('.pouch-hero .ph-when'); if (!el) return null;
      const cs = getComputedStyle(el); return {color: cs.color, fs: parseFloat(cs.fontSize), weight: cs.fontWeight}; }""")
    ok = False
    if st:
        m = st['color'].replace('rgb(', '').replace(')', '').split(','); rgb = [int(x) for x in m[:3]]
        def lum(c):
            f = lambda v: (v / 255) / 12.92 if v / 255 <= 0.03928 else (((v / 255) + 0.055) / 1.055) ** 2.4
            return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])
        L1, L2 = lum(rgb), lum([10, 127, 101])
        ratio = (max(L1, L2) + 0.05) / (min(L1, L2) + 0.05)
        ok = ratio >= 4.5
        check('요양보호사 다음 시각: 흰 글씨 대비 ≥ 4.5:1 · 14px 이상', ok and st['fs'] >= 14, (st, round(ratio, 2)))
    else:
        check('요양보호사 다음 시각(.ph-when) 있음', False)
    check('요양보호사 02:00 JS 오류 없음', not errs, errs[:2])
    c.close()


def main():
    static_checks()
    with sync_playwright() as p:
        b = p.chromium.launch()
        demo_caregiver_sweep(b)
        live_room_checks(b)
        role_bar_checks(b)
        contrast_checks(b)
        b.close()
    print('checks', CHECKS[0], 'fails', len(FAILS))
    if FAILS:
        print('FAIL v7.2.4 약포지 안전카피·다듬기')
        sys.exit(1)
    print('PASS v7.2.4 약포지 안전카피·다듬기')


if __name__ == '__main__':
    main()
