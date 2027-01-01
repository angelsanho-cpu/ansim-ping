"""안심핑 v7.2.6 — 2차 수정 3건: 버전 표기 통일 · 인쇄 키트 빈 전화번호 · 예정 요금 오해 방지

무엇을 확인하나
  ① 정적
     - BUILD v7.2.6 · BUILD_AT 2027-01-02 · ?v=137 · CACHE ansim-v726-1
     - 세 곳 버전 표기 통일: app.js BUILD · privacy.html 머리/푸터 · print-kit.html 헤더 = v7.2.6
       (privacy 시행일 2026-12-26 유지, 바뀐 내용에 문구·표기만 개정이라고 한 줄)
     - print-kit.html 빈 전화번호 자리에 '약국 번호 적기'(10곳), .tel-hint CSS, #telnote 안내
     - print-kit.js: tel 이 비면 안내, nm 등 다른 필드의 빈 밑줄 동작은 그대로
     - 예정 요금: 앱 접힘 제목·바로 위 안내 + help.html 표 바로 위 .box·표 머리에
       '지금은 모두 무료·앱 안에 결제 없음, 아래는 아직 시작하지 않은 예정안' (가격 숫자 그대로)
  ② 인쇄 키트 브라우저(390·360)
     - 빈 전화번호: [data-f=tel] 10곳 모두 '약국 번호 적기', 빈 밑줄 0, 도구 안내 보임, 가로 넘침 0
     - ?name·?tel 있으면 10곳 모두 자동으로 채워지고 안내 숨김, nm 도 채워짐
     - 입력창에 넣으면 즉시 반영, 지우면 다시 안내
  ③ 도움말 요금 표(390·360): .box 안내가 예정 요금 표 바로 위, 표 머리·금액 확인, 가로 넘침 0
  ④ 앱 [설정 → 앱 정보](390·360): 접힘 제목·바로 위 문구·펼친 안쪽 안내 확인, 가로 넘침 0, JS 오류 0
     · 설정 [우리 약국]의 인쇄 키트 링크(?tel=)로 열면 전화번호가 채워짐
  ⑤ 스크린샷 → /workspace/reports/2027-01-02-ansim-2cha/

실행: LD_LIBRARY_PATH=/workspace/.cache/apt/root/usr/lib/x86_64-linux-gnu TZ=Asia/Seoul python3 tests/v726/test_v726.py
"""
import http.server, socketserver, threading, json, os, sys
from datetime import datetime, timezone, timedelta
from urllib.parse import quote, urljoin
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SHOTDIR = '/workspace/reports/2027-01-02-ansim-2cha'
os.makedirs(SHOTDIR, exist_ok=True)
KST = timezone(timedelta(hours=9))
TEL_HINT = '약국 번호 적기'
FREE_NOTE = '지금은 모든 기능이 무료이고 앱 안에 결제하는 곳이 없습니다.'
PRICES = ['월 2,900원 / 연 29,000원', '월 150,000원 (얼리버드 99,000원)', '월 50,000원']
FAILS = []
CHECKS = [0]
socketserver.TCPServer.allow_reuse_address = True


def at(h, m, day=31):
    return datetime(2026, 12, day, h, m, tzinfo=KST)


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


def new_ctx(b, w=390, h=844):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id='Asia/Seoul')
    c.route('**supabase.co/**', lambda route: route.abort())
    return c


def live_cfg(phone='032-123-4567', name='밍기적약국'):
    return {
        'elder': '김정자',
        'slots': {'fast': {'on': False}, 'am': {'on': True, 'meal': '식후'}, 'lunch': {'on': True, 'meal': '식후'},
                  'dinner': {'on': True, 'meal': '식후'}, 'bed': {'on': True, 'meal': ''}},
        'alarm': {'fast': {'on': False, 'time': '06:30'}, 'am': {'on': True, 'time': '08:00'},
                  'lunch': {'on': True, 'time': '12:30'}, 'dinner': {'on': True, 'time': '19:00'},
                  'bed': {'on': True, 'time': '21:00'}},
        'vitals': {'on': False},
        'pharmacy': {'name': name, 'phone': phone, 'addr': ''},
        'pouch': {'on': True, 'total': 60, 'start': 1},
    }


def open_live(b, now, room='v726live1', mode='family', extra='', w=390, h=844, phone='032-123-4567', name='밍기적약국'):
    c = new_ctx(b, w, h)
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.clock.install(time=now)
    ops = [{'id': 'c1', 't': ms(now) - 2 * 86400000, 'k': 'config', 'v': live_cfg(phone, name)}]
    blob = json.dumps(ops, ensure_ascii=False)
    js = "try { localStorage.setItem('ansimping:%s', %s);" % (room, json.dumps(blob, ensure_ascii=False))
    js += " localStorage.setItem('ansim:consent:room:%s', String(%d)); } catch (e) {}" % (room, ms(now))
    pg.add_init_script(script=js)
    pg.goto(BASE + '/index.html?room=%s&mode=%s%s' % (room, mode, extra), wait_until='load')
    pg.wait_for_timeout(1600)
    return c, pg, errs


def static_checks():
    app, sw, idx, pk, pkjs, cb, rdm, pv, hl = (read('app.js'), read('sw.js'), read('index.html'), read('print-kit.html'),
                                                read('print-kit.js'), read('auth/callback.html'), read('README.md'),
                                                read('privacy.html'), read('help.html'))
    # ① 버전 표기 통일
    check('BUILD v7.2.6 · BUILD_AT 2027-01-02', "var BUILD = 'v7.2.6';" in app and "var BUILD_AT = '2027-01-02';" in app)
    check('SW CACHE ansim-v726-1', "var CACHE = 'ansim-v726-1';" in sw)
    assets = sw[sw.index('var ASSETS = ['):sw.index('];', sw.index('var ASSETS = ['))]
    check('SW 자원 v=137 ×4', all(("'./%s?v=137'" % f) in assets for f in ('app.js', 'style.css', 'boot.js', 'print-kit.js'))
          and 'v=136' not in assets)
    check('index ?v=137 ×3', idx.count('?v=137') == 3 and '?v=136' not in idx)
    check('print-kit ?v=137', 'print-kit.js?v=137' in pk)
    check('callback ?v=137', 'callback.js?v=137' in cb)
    check('README v7.2.6 · ansim-v726-1 · v=137', 'v7.2.6' in rdm and 'ansim-v726-1' in rdm and '`v=137`' in rdm)
    check('README v7.2.6 항목', '- v7.2.6 (2027-01-02):' in rdm)
    check('SW 변경 이력 v7.2.6', '- v7.2.6:' in sw and 'ansim-v726-1' in sw)
    check('약국 인쇄 키트 헤더 v7.2.6', '💊 안심핑 약국 인쇄 키트 <span style="font-size:14px;color:#047857">v7.2.6</span>' in pk
          and 'v7.0</span>' not in pk)
    check('처리방침 머리 v7.2.6 · 시행 2026-12-26 유지', '시행 2026-12-26 · 안심핑 v7.2.6' in pv)
    check('처리방침 푸터 v7.2.6 · 시행 2026-12-26 유지', '<footer>안심핑 v7.2.6 · 2026-12-26 시행</footer>' in pv)
    check('처리방침 바뀐 내용 v7.2.6 — 문구·표기만 개정 한 줄', '<b>v7.2.6 (2027-01-02)</b>' in pv
          and '화면과 안내 문구·버전 표기만 다듬었습니다' in pv and '방침 조항·시행일 2026-12-26 그대로' in pv)
    check('처리방침 새 시행일을 지어내지 않음', '2027-01-02 시행' not in pv)
    check('처리방침 v7.2.5 이력 유지', '<b>v7.2.5 (2027-01-02)</b>' in pv)
    check('앱·방침·인쇄 키트 표기 v7.2.6 로 일치', "var BUILD = 'v7.2.6'" in app and '안심핑 v7.2.6' in pv
          and 'color:#047857">v7.2.6</span>' in pk)

    # ② 인쇄 키트 빈 전화번호
    check('인쇄 키트 data-f=tel 10곳', pk.count('data-f="tel"') == 10, pk.count('data-f="tel"'))
    check('인쇄 키트 빈 tel 밑줄 없음', '<span data-f="tel"><span class="blank">' not in pk
          and '<i data-f="tel"><span class="blank">' not in pk)
    check('인쇄 키트 tel 기본값 = 약국 번호 적기 ×10', pk.count('<span class="tel-hint">' + TEL_HINT + '</span>') == 10,
          pk.count('<span class="tel-hint">' + TEL_HINT + '</span>'))
    check('인쇄 키트 .tel-hint 스타일', '.tel-hint {' in pk and 'color: #5B6B7E' in pk)
    check('인쇄 키트 도구 화면 입력 안내 #telnote', 'id="telnote"' in pk and '전화번호를 비워 두면 인쇄물에' in pk)
    check('print-kit.js TEL_HINT·tel 분기', ("var TEL_HINT = '" + TEL_HINT + "';") in pkjs
          and "else if (x[0] === 'tel')" in pkjs and 'tel-hint' in pkjs)
    check('print-kit.js nm 빈 밑줄 동작 유지', "else { el.innerHTML = '<span class=\"blank\">&nbsp;</span>'; }" in pkjs
          and "[['nm', nm.value.trim()], ['tel', tel.value.trim()]]" in pkjs)
    check('print-kit.js telnote 토글', "note.hidden = !!tel.value.trim()" in pkjs)
    check('앱 인쇄 링크에 tel 전달 유지', app.count("'&tel=' + encodeURIComponent(") >= 3, app.count("'&tel=' + encodeURIComponent("))

    # ③ 예정 요금 오해 방지 — 앱
    check('앱 접힘 제목에 예정안·무료·결제 없음', '<summary>예정 요금 보기 (예정안 · 지금은 모두 무료, 결제 없음)</summary>' in app)
    check('앱 접힘 바로 위 무료 안내', ('<b>지금은 모든 기능이 무료이고 앱 안에 결제하는 곳이 없어요.</b> '
          '아래 ‘예정 요금’은 아직 시작하지 않은 예정안입니다.') in app)
    check('앱 접힘 안쪽 무료·예정안 안내', '위 금액은 아직 시작하지 않은 예정안이라 지금 내는 돈이 아닙니다.' in app
          and '앱 안에 결제하는 곳이 없어요.' in app)
    check('앱 유료 라벨 = 유료 후보(예정)', '<span class="k">유료 후보(예정)</span>' in app and '유료(예정)</span>' not in app)
    check('앱 예정 요금 3줄 그대로', all(p in app for p in PRICES))
    check('앱 기존 약속 유지 (시작 30일 전 · 계속 무료)', '시작 30일 전' in app and '계속 무료' in app)
    check('앱 접힘 안내가 details 바깥·앞', app.index('아래 ‘예정 요금’은 아직 시작하지 않은 예정안입니다.') < app.index('<summary>예정 요금 보기 (예정안')
          and app.index('유료 후보(예정)') < app.index('아래 ‘예정 요금’은 아직 시작하지 않은 예정안입니다.'))

    # ③ 예정 요금 오해 방지 — 도움말
    check('도움말 표 바로 위 무료·예정안 상자', ('<div class="box"><b>' + FREE_NOTE + '</b><br>아래 <b>예정 요금</b>은 아직 시작하지 않은 '
          '<b>예정안</b>이라 지금 내는 금액이 아닙니다.</div>') in hl)
    check('도움말 예정 요금 표 머리', '<tr><th>예정 요금 (아직 시작하지 않은 예정안)</th><th>금액 (지금은 모두 무료 · 결제 없음)</th></tr>' in hl)
    check('도움말 상자가 예정 요금 표 바로 앞', hl.index(FREE_NOTE) < hl.index('<th>예정 요금 (아직 시작하지 않은 예정안)</th>')
          and hl.index('예정 요금 (아직 시작하지 않은 예정안)') - hl.index(FREE_NOTE) < 400)
    check('도움말 예정 요금 3줄 그대로', all(hl.count(p) == 1 for p in PRICES))
    check('도움말 기존 무료 약속 유지', '지금은 모든 기능이 무료예요' in hl and '돈이 나갈 일이 없습니다' in hl and '시작 30일 전' in hl)
    check('도움말 유료 라벨 통일', '유료 후보(예정)' in hl and '유료(예정)</b>' not in hl.replace('<b>유료 후보(예정):</b>', ''))
    real_a, real_b = '최' + '산호', '감' + '성약국'   # 실제 이름·상호는 검사 파일에 그대로 적지 않습니다(v7.0.9 저장소 전체 점검)
    check('새 실명·약국명 없음', all(real_a not in x and real_b not in x for x in (app, hl, pk, pv)))


TEL_JS = """() => {
  const els = [...document.querySelectorAll('[data-f="tel"]')];
  const nms = [...document.querySelectorAll('[data-f="nm"]')];
  const note = document.getElementById('telnote');
  return {n: els.length, texts: els.map(e => e.innerText.replace(/\\s+/g, ' ').trim()),
          blanks: els.filter(e => e.querySelector('.blank')).length,
          hints: els.filter(e => e.querySelector('.tel-hint')).length,
          nmN: nms.length, nmTexts: nms.map(e => e.innerText.replace(/\\s+/g, ' ').trim()),
          nmBlanks: nms.filter(e => e.querySelector('.blank')).length,
          note: note ? !note.hidden : null, noteText: note ? note.innerText.replace(/\\s+/g, ' ').trim() : '',
          pageText: document.getElementById('pages').innerText.replace(/\\s+/g, ' '),
          sw: document.documentElement.scrollWidth, iw: innerWidth};
}"""


def open_pk(b, query='', w=390, h=844):
    c = new_ctx(b, w, h)
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.goto(BASE + '/print-kit.html' + query, wait_until='load')
    pg.wait_for_timeout(800)
    return c, pg, errs


def printkit_checks(b):
    # 빈 전화번호 — 390
    c, pg, errs = open_pk(b, '', 390, 844)
    t = pg.evaluate(TEL_JS)
    check('빈 전화번호 390: tel 10곳', t['n'] == 10, t['n'])
    check('빈 전화번호 390: 10곳 모두 약국 번호 적기', all(x == TEL_HINT for x in t['texts']), t['texts'][:3])
    check('빈 전화번호 390: 빈 밑줄 0 · 안내 10', t['blanks'] == 0 and t['hints'] == 10, (t['blanks'], t['hints']))
    check('빈 전화번호 390: 약국 이름 빈 밑줄 동작 유지', t['nmN'] == 10 and t['nmBlanks'] == 10, (t['nmN'], t['nmBlanks']))
    check('빈 전화번호 390: 도구 화면 입력 안내 보임', t['note'] is True and TEL_HINT in t['noteText'], (t['note'], t['noteText']))
    check('빈 전화번호 390: 가로 넘침 0', t['sw'] <= t['iw'], (t['sw'], t['iw']))
    check('빈 전화번호 390: JS 오류 없음', not errs, errs[:2])
    pg.screenshot(path=os.path.join(SHOTDIR, 'printkit-empty-390-local.png'), full_page=True)
    c.close()

    # 빈 전화번호 — 360
    c, pg, errs = open_pk(b, '', 360, 780)
    t = pg.evaluate(TEL_JS)
    check('빈 전화번호 360: 10곳 모두 약국 번호 적기 · 빈 밑줄 0', all(x == TEL_HINT for x in t['texts']) and t['blanks'] == 0, t['texts'][:2])
    check('빈 전화번호 360: 가로 넘침 0', t['sw'] <= t['iw'], (t['sw'], t['iw']))
    check('빈 전화번호 360: JS 오류 없음', not errs, errs[:2])
    c.close()

    # ?name·?tel 로 자동 채움
    c, pg, errs = open_pk(b, '?name=' + quote('밍기적약국') + '&tel=' + quote('032-123-4567'), 390, 844)
    t = pg.evaluate(TEL_JS)
    check('전화번호 자동 채움: 10곳 모두 032-123-4567', t['n'] == 10 and all(x == '032-123-4567' for x in t['texts']), t['texts'][:2])
    check('전화번호 자동 채움: 안내 0 · 빈 밑줄 0', t['hints'] == 0 and t['blanks'] == 0, (t['hints'], t['blanks']))
    check('전화번호 자동 채움: 약국 이름도 채워짐', all(x == '밍기적약국' for x in t['nmTexts']) and t['nmBlanks'] == 0, t['nmTexts'][:1])
    check('전화번호 자동 채움: 인쇄물에 적기 안내 없음', TEL_HINT not in t['pageText'], t['pageText'][:80])
    check('전화번호 자동 채움: 도구 입력 안내 숨김', t['note'] is False, t['note'])
    check('전화번호 자동 채움: 가로 넘침 0 · JS 오류 0', t['sw'] <= t['iw'] and not errs, (t['sw'], t['iw'], errs[:1]))
    pg.screenshot(path=os.path.join(SHOTDIR, 'printkit-filled-390-local.png'), full_page=True)
    c.close()

    # 입력창에 넣고 지우기 — 즉시 반영
    c, pg, errs = open_pk(b, '', 390, 844)
    pg.fill('#tel', '010-2222-3333')
    pg.wait_for_timeout(150)
    t = pg.evaluate(TEL_JS)
    check('입력 즉시 채움: 10곳 010-2222-3333 · 안내 숨김', all(x == '010-2222-3333' for x in t['texts']) and t['note'] is False, t['texts'][:2])
    pg.fill('#nm', '테스트약국')
    pg.wait_for_timeout(150)
    t = pg.evaluate(TEL_JS)
    check('입력 즉시 채움: 약국 이름 10곳', all(x == '테스트약국' for x in t['nmTexts']) and t['nmN'] == 10, t['nmTexts'][:1])
    pg.fill('#tel', '')
    pg.wait_for_timeout(150)
    t = pg.evaluate(TEL_JS)
    check('지우면 다시 약국 번호 적기 · 안내 보임', all(x == TEL_HINT for x in t['texts']) and t['hints'] == 10 and t['note'] is True,
          (t['texts'][:2], t['hints'], t['note']))
    check('입력·삭제 JS 오류 없음', not errs, errs[:2])
    c.close()

    # 이름만 있고 전화번호 없음
    c, pg, errs = open_pk(b, '?name=' + quote('밍기적약국'), 390, 844)
    t = pg.evaluate(TEL_JS)
    check('이름만: 이름 채움 · 전화번호는 안내', all(x == '밍기적약국' for x in t['nmTexts']) and all(x == TEL_HINT for x in t['texts']),
          (t['nmTexts'][:1], t['texts'][:1]))
    check('이름만: JS 오류 없음', not errs, errs[:2])
    c.close()


HELP_JS = """() => {
  const sec = document.getElementById('price');
  const box = sec.querySelector('.box');
  const tables = [...sec.querySelectorAll('table')];
  const t2 = tables[1]; const ths = [...t2.querySelectorAll('th')].map(x => x.innerText.replace(/\\s+/g, ' ').trim());
  const r = e => { const b = e.getBoundingClientRect(); return {top: b.top + scrollY, bottom: b.bottom + scrollY}; };
  return {boxText: box ? box.innerText.replace(/\\s+/g, ' ').trim() : '', ths,
          boxBefore: !!(box && t2 && r(box).bottom <= r(t2).top), gap: (box && t2) ? Math.round(r(t2).top - r(box).bottom) : null,
          secText: sec.innerText.replace(/\\s+/g, ' '), sw: document.documentElement.scrollWidth, iw: innerWidth,
          rows: [...t2.querySelectorAll('tr')].map(tr => [...tr.children].map(td => td.innerText.replace(/\\s+/g, ' ').trim()))};
}"""


def help_checks(b):
    for w, h in ((390, 844), (360, 780)):
        c = new_ctx(b, w, h)
        pg = c.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
        pg.goto(BASE + '/help.html', wait_until='load')
        pg.wait_for_timeout(500)
        r = pg.evaluate(HELP_JS)
        tag = '도움말 요금 %dpx' % w
        check(tag + ': 표 바로 위 무료·예정안 상자', FREE_NOTE in r['boxText'] and '아직 시작하지 않은' in r['boxText']
              and '예정안' in r['boxText'] and '지금 내는 금액이 아닙니다' in r['boxText'], r['boxText'][:120])
        check(tag + ': 상자가 예정 요금 표 바로 앞', r['boxBefore'] and r['gap'] is not None and 0 <= r['gap'] <= 30, (r['boxBefore'], r['gap']))
        check(tag + ': 표 머리 = 예정 요금(예정안) · 금액(무료·결제 없음)', '예정 요금' in r['ths'][0] and '예정안' in r['ths'][0]
              and '지금은 모두 무료' in r['ths'][1] and '결제 없음' in r['ths'][1], r['ths'])
        check(tag + ': 3줄 금액 그대로', [r['rows'][1][1], r['rows'][2][1], r['rows'][3][1]] == PRICES, r['rows'])
        check(tag + ': 기존 무료 안내 유지', '지금은 모든 기능이 무료예요' in r['secText'] and '돈이 나갈 일이 없습니다' in r['secText'])
        check(tag + ': 가로 넘침 0 · JS 오류 0', r['sw'] <= r['iw'] and not errs, (r['sw'], r['iw'], errs[:1]))
        pg.evaluate("document.getElementById('price').scrollIntoView()")
        pg.wait_for_timeout(200)
        pg.evaluate("() => { const t = [...document.querySelectorAll('#price table')][1]; if (t) t.scrollIntoView({block: 'center'}); }")
        pg.wait_for_timeout(200)
        pg.screenshot(path=os.path.join(SHOTDIR, 'help-price-%d-local.png' % w), full_page=False)
        c.close()


APP_JS = """() => {
  const cards = [...document.querySelectorAll('#app .card')];
  const info = cards.find(c => ((c.querySelector('h3') || {}).textContent || '').includes('앱 정보'));
  if (!info) return null;
  const det = [...info.querySelectorAll('details.app-more')].find(d => d.querySelector('summary').textContent.includes('예정 요금'));
  const sum = det ? det.querySelector('summary') : null;
  const prev = det ? det.previousElementSibling : null;
  const after = det ? det.nextElementSibling : null;
  const before = sum ? sum.previousElementSibling : null;
  const kv = [...info.querySelectorAll('.kv .k')].map(e => e.textContent.trim());
  const sr = sum ? sum.getBoundingClientRect() : null;
  return {found: !!info, det: !!det, open: det ? det.open : null, sum: sum ? sum.innerText.replace(/\\s+/g, ' ').trim() : '',
          sumH: sr ? Math.round(sr.height) : 0, sumW: sr ? Math.round(sr.width) : 0,
          prevTxt: prev ? prev.innerText.replace(/\\s+/g, ' ').trim() : '', prevVisible: prev ? (prev.offsetParent !== null) : false,
          prevStyle: prev ? prev.className : '', kv,
          inner: det ? det.innerText.replace(/\\s+/g, ' ').trim() : '',
          sw: document.documentElement.scrollWidth, iw: innerWidth};
}"""


def tag0(w):
    return '설정 앱 정보 %dpx' % w


def app_checks(b):
    for w, h in ((390, 844), (360, 780)):
        c, pg, errs = open_live(b, at(9, 0), room='v726set%d' % w, mode='family', extra='&tab=settings', w=w, h=h)
        # 앱 정보 카드를 감싼 설정 접힘(details.set-fold)을 먼저 펼칩니다
        fold = pg.evaluate("""() => { const info = [...document.querySelectorAll('#app .card')].find(c => ((c.querySelector('h3') || {}).textContent || '').includes('앱 정보'));
                                              const f = info ? info.closest('details.set-fold') : null; return f ? f.id : ''; }""")
        if fold:
            pg.evaluate("(id) => { const f = document.getElementById(id); if (f) f.scrollIntoView({block: 'start'}); }", fold)
            pg.wait_for_timeout(250)
            pg.click('#' + fold + ' > summary')
            pg.wait_for_timeout(450)
        pg.evaluate("() => { const info = [...document.querySelectorAll('#app .card')].find(c => ((c.querySelector('h3') || {}).textContent || '').includes('앱 정보')); if (info) info.scrollIntoView({block: 'start'}); }")
        pg.wait_for_timeout(300)
        a = pg.evaluate(APP_JS)
        tag = '설정 앱 정보 %dpx' % w
        check(tag + ': 앱 정보 카드 있음 · 예정 요금 접힘 있음', bool(a) and a['found'] and a['det'], a and a['found'])
        if a:
            check(tag + ': 접힘 제목에 예정안·무료·결제 없음', a['sum'] == '예정 요금 보기 (예정안 · 지금은 모두 무료, 결제 없음)', a['sum'])
            check(tag + ': 접힘 바로 위 무료 안내 보임', a['prevVisible'] and '지금은 모든 기능이 무료이고 앱 안에 결제하는 곳이 없어요.' in a['prevTxt']
                  and '아직 시작하지 않은 예정안입니다' in a['prevTxt'], (a['prevVisible'], a['prevTxt']))
            check(tag + ': 유료 후보(예정) 라벨', '유료 후보(예정)' in a['kv'] and '유료(예정)' not in a['kv'], a['kv'])
            check(tag + ': 접힘 제목 높이 2줄 이내', a['sumH'] <= 80, (a['sumH'], a['sumW']))
            check(tag + ': 가로 넘침 0', a['sw'] <= a['iw'], (a['sw'], a['iw']))
            pg.screenshot(path=os.path.join(SHOTDIR, 'settings-price-%d-local.png' % w), full_page=False)
            # 펼쳐서 안쪽 문구·금액 확인
            pg.click('#app details.app-more summary:has-text("예정 요금 보기")')
            pg.wait_for_timeout(250)
            a2 = pg.evaluate(APP_JS)
            check(tag + ': 펼침 — 금액 3줄 그대로', a2['open'] is True and all(p in a2['inner'] for p in PRICES), a2['inner'][:160])
            check(tag + ': 펼침 — 무료·결제 없음·예정안 안내', '지금은 모든 기능이 무료이고 앱 안에 결제하는 곳이 없어요.' in a2['inner']
                  and '지금 내는 돈이 아닙니다' in a2['inner'] and '시작 30일 전' in a2['inner'], a2['inner'][-120:])
            check(tag + ': 펼침 가로 넘침 0', a2['sw'] <= a2['iw'], (a2['sw'], a2['iw']))
            if w == 390:
                pg.screenshot(path=os.path.join(SHOTDIR, 'settings-price-open-390-local.png'), full_page=False)
        check(tag + ': JS 오류 없음', not errs, errs[:2])

        # 설정 [우리 약국] 인쇄 키트 링크에 전화번호가 실려 있고, 그 링크로 열면 채워짐
        if w == 390:
            href = pg.evaluate("""() => { const a = [...document.querySelectorAll('#app a')].find(x => (x.getAttribute('href') || '').startsWith('print-kit.html'));
                                        return a ? a.getAttribute('href') : ''; }""")
            check('설정 인쇄 키트 링크에 이름·전화번호 포함', 'tel=' in href and quote('032-123-4567') in href and 'name=' in href, href)
            if href:
                c2 = new_ctx(b, 390, 844)
                pg2 = c2.new_page()
                errs2 = []
                pg2.on('pageerror', lambda e: errs2.append(str(e)))
                pg2.goto(urljoin(BASE + '/index.html', href), wait_until='load')
                pg2.wait_for_timeout(800)
                t2 = pg2.evaluate(TEL_JS)
                check('설정 링크로 연 인쇄 키트: 전화번호 10곳 자동 채움', all(x == '032-123-4567' for x in t2['texts']) and t2['hints'] == 0, t2['texts'][:2])
                check('설정 링크로 연 인쇄 키트: 약국 이름도 채움', all(x == '밍기적약국' for x in t2['nmTexts']), t2['nmTexts'][:1])
                check('설정 링크로 연 인쇄 키트: JS 오류 없음', not errs2, errs2[:2])
                c2.close()
        c.close()


def main():
    static_checks()
    with sync_playwright() as p:
        b = p.chromium.launch()
        printkit_checks(b)
        help_checks(b)
        app_checks(b)
        b.close()
    print('checks', CHECKS[0], 'fails', len(FAILS))
    if FAILS:
        print('FAIL v7.2.6 2차 수정 3건')
        sys.exit(1)
    print('PASS v7.2.6 2차 수정 3건')


if __name__ == '__main__':
    main()
