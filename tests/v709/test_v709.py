"""안심핑 v7.0.9 — 실명·상호 익명화 (밍기적약사 기준)

왜: 배포 화면·문서에 남아 있던 운영자 실명(최산호)과 실제 약국 상호(감성약국)를
    활동명 밍기적약사 기준의 비식별 표기로 바꿉니다. 기능·데이터 구조는 그대로입니다.
  · 약국 이름 입력 예시 2곳(app 약국 발급 도우미 · 설정 '우리 약국') + 인쇄 키트
  · 처리방침 운영자·개인정보 보호책임자 → 밍기적약사 (운영자)
  · 문서·테스트에 남은 표기

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \\
  python3 tests/v709/test_v709.py
"""
import http.server, socketserver, threading, json, os, sys, re
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KST = timezone(timedelta(hours=9))
NOW = datetime(2026, 12, 15, 16, 0, tzinfo=KST)
DAY = '2026-12-15'
FAILS = []
CHECKS = [0]
socketserver.TCPServer.allow_reuse_address = True

# 실명·실제 상호 — 코드·문서·테스트 어디에도 남으면 안 됩니다
BANNED = ['최산호', '감성약국']
# GitHub 핸들·메일 주소는 저장소 주인이라 그대로 둡니다(브리프: 문의 이메일 유지)
KEEP = ['angelsanho-cpu.github.io', 'angelsanho@gmail.com']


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
        FAILS.append((name, str(detail)[:400]))
        print('  FAIL', name, '|', str(detail)[:240])


def read(p):
    return open(os.path.join(ROOT, p), encoding='utf-8', errors='replace').read()


def walk():
    """저장소 안 배포·문서·테스트 파일(바이너리·.git 제외)"""
    skipdir = {'.git', 'fonts', 'node_modules', '__pycache__', 'browser'}
    for base, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in skipdir]
        for f in files:
            if not re.search(r'\.(html|js|css|md|json|webmanifest|xml|txt|py|csv|sql|yml)$', f):
                continue
            p = os.path.join(base, f)
            rel = os.path.relpath(p, ROOT)
            if rel.startswith('tests/v709'):     # 이 테스트 자신(금지어를 정의하므로)
                continue
            yield rel, p


def new_ctx(b, w=390, h=844):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id='Asia/Seoul')
    c.route('**supabase.co/**', lambda route: route.abort())
    return c


def errwatch(pg):
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: errs.append('console: ' + m.text)
          if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    pg.on('dialog', lambda d: d.accept())
    return errs


def cfg(**kw):
    c = {
        'elder': '김정자',
        'slots': {'fast': {'on': False}, 'am': {'on': True, 'meal': '식후'}, 'lunch': {'on': True, 'meal': '식후'},
                  'dinner': {'on': True, 'meal': '식후'}, 'bed': {'on': True, 'meal': ''}},
        'alarm': {'fast': {'on': False, 'time': '06:30'}, 'am': {'on': True, 'time': '08:00'},
                  'lunch': {'on': True, 'time': '12:30'}, 'dinner': {'on': True, 'time': '19:00'},
                  'bed': {'on': True, 'time': '21:00'}},
        'pouch': {'on': False},
        'vitals': {'on': False},
        'pharmacy': {'name': '', 'phone': '', 'addr': ''},
    }
    c.update(kw)
    return c


def ms(dt):
    return int(dt.timestamp() * 1000)


def seed(pg, room, ops, now):
    blob = json.dumps(ops, ensure_ascii=False)
    js = "try { localStorage.setItem('ansimping:%s', %s);" % (room, json.dumps(blob, ensure_ascii=False))
    js += " localStorage.setItem('ansim:consent:room:%s', String(%d)); } catch (e) {}" % (room, ms(now))
    pg.add_init_script(script=js)


def open_room(b, room, ops, path=None, extra_ls=None):
    c = new_ctx(b)
    pg = c.new_page()
    errs = errwatch(pg)
    pg.clock.install(time=NOW)
    if ops is not None:
        seed(pg, room, ops, NOW)
    ls = {'ansim:dark': '0'}
    ls.update(extra_ls or {})
    js = ''.join("try{localStorage.setItem(%s,%s)}catch(e){}" % (json.dumps(k), json.dumps(v)) for k, v in ls.items())
    pg.add_init_script(script=js)
    pg.goto(BASE + (path or '/index.html?room=%s' % room), wait_until='load')
    pg.wait_for_timeout(900)
    return c, pg, errs


def main():
    # ================= ① 저장소 전체 — 실명·실제 상호 0건 =================
    hits = {k: [] for k in BANNED}
    nfiles = 0
    for rel, p in walk():
        nfiles += 1
        s = open(p, encoding='utf-8', errors='replace').read()
        for k in BANNED:
            if k in s:
                hits[k].append(rel)
    check('점검 대상 파일 수(배포·문서·테스트)', nfiles > 40, nfiles)
    for k in BANNED:
        check('저장소 전체: "%s" 0건' % k, not hits[k], hits[k][:6])

    # ================= ② 바뀐 자리 — 새 표기가 실제로 들어갔는지 =================
    app = read('app.js')
    check('app.js: 약국 발급 도우미 placeholder', app.count('placeholder="예: 밍기적약국"') == 2,
          app.count('placeholder="예: 밍기적약국"'))
    check('app.js: 약국 주소 예시도 비식별(서울)', 'placeholder="예: 서울 마포구' in app,
          [l for l in app.split('\n') if 'phAddr' in l][:1])
    pk = read('print-kit.html')
    check('print-kit.html: 약국 이름 placeholder', 'placeholder="예: 밍기적약국"' in pk)
    check('print-kit.html: 인쇄 키트 JS v=128', 'print-kit.js?v=128' in pk)

    pv = read('privacy.html')
    check('처리방침: 운영자 = 밍기적약사 (운영자)', '<tr><th>운영자</th><td>밍기적약사 (운영자)</td></tr>' in pv)
    check('처리방침: 개인정보 보호책임자 = 밍기적약사', '밍기적약사 (운영자 겸임)' in pv)
    check('처리방침: 문의 이메일 유지', 'mailto:angelsanho@gmail.com' in pv)
    check('처리방침: 바뀐 내용에 v7.0.9 표기', 'v7.0.9 (2026-12-15)' in pv)
    check('처리방침: 시행일 유지', '2026-12-11 시행' in pv)

    # ================= ③ 버전 정합 =================
    sw = read('sw.js')
    idx = read('index.html')
    check('app.js BUILD v7.1.4', "var BUILD = 'v7.1.4'" in app)
    check('sw.js CACHE ansim-v714-1', "var CACHE = 'ansim-v714-1'" in sw)
    check('sw.js 변경 이력에 v7.0.9', '- v7.0.9:' in sw)
    assets = sw[sw.index('var ASSETS = ['):sw.index('];', sw.index('var ASSETS = ['))]
    for f in ('./app.js?v=128', './style.css?v=128', './boot.js?v=128', './print-kit.js?v=128'):
        check('sw.js 자산 목록 %s' % f, f in assets)
    check('sw.js 자산 목록에 옛 v=120 없음', 'v=120' not in assets, assets[:200])
    check('index.html app.js?v=128', 'app.js?v=128' in idx)
    check('index.html boot.js?v=128', 'boot.js?v=128' in idx)
    check('index.html style.css?v=128', 'style.css?v=128' in idx)
    check('index.html 옛 자산 v=120 없음', 'v=120' not in idx)
    rdm = read('README.md')
    check('README: 캐시 ansim-v714-1 · 빌드 v7.1.4', 'ansim-v714-1' in rdm and 'v7.1.2' in rdm)

    with sync_playwright() as p:
        b = p.chromium.launch()

        # ================= ④ 약국 발급 도우미 화면 =================
        c = new_ctx(b)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.clock.install(time=NOW)
        pg.goto(BASE + '/index.html?mode=pharmacy', wait_until='load')
        pg.wait_for_timeout(900)
        ph = pg.evaluate("() => (document.querySelector('#phgName')||{}).placeholder || ''")
        check('약국 화면: 약국 이름 칸 예시 = 밍기적약국', ph == '예: 밍기적약국', ph)
        body = pg.inner_text('body')
        check('약국 화면: 본문에 옛 상호 없음', not any(k in body for k in BANNED), body[:120])
        check('약국 화면: JS 오류 없음', not errs, errs[:2])
        check('약국 화면: 390px 가로 넘침 없음',
              pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 0)
        c.close()

        # ================= ⑤ 설정 · 우리 약국 (고급 설정 안) =================
        room = 'p709st001'
        ops = [{'id': 'c1', 't': ms(NOW) - 2 * 86400000, 'k': 'config', 'v': cfg()}]
        c, pg, errs = open_room(b, room, ops, path='/index.html?room=%s&mode=family' % room)
        pg.click('button.tab:has-text("설정")', force=True)
        pg.wait_for_timeout(500)
        pg.evaluate("() => document.querySelectorAll('details').forEach(d => d.open = true)")
        pg.wait_for_timeout(200)
        check('설정: 약국 이름 칸 예시 = 밍기적약국',
              pg.evaluate("() => (document.querySelector('#phName')||{}).placeholder || ''") == '예: 밍기적약국',
              pg.evaluate("() => (document.querySelector('#phName')||{}).placeholder || ''"))
        addr_ph = pg.evaluate("() => (document.querySelector('#phAddr')||{}).placeholder || ''")
        check('설정: 약국 주소 예시 비식별', '송도' not in addr_ph and '연수구' not in addr_ph, addr_ph)
        check('설정: JS 오류 없음', not errs, errs[:2])
        c.close()

        # ================= ⑥ 처리방침 화면 =================
        c = new_ctx(b)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.goto(BASE + '/privacy.html', wait_until='load')
        pg.wait_for_timeout(400)
        rows = pg.evaluate("""() => Array.from(document.querySelectorAll('#contact tr')).map(r => [
          (r.querySelector('th')||{}).textContent || '', (r.querySelector('td')||{}).textContent || ''])""")
        d = {k.strip(): v.strip() for k, v in rows}
        check('처리방침 화면: 운영자 행', d.get('운영자') == '밍기적약사 (운영자)', d.get('운영자'))
        check('처리방침 화면: 개인정보 보호책임자 행', d.get('개인정보 보호책임자') == '밍기적약사 (운영자 겸임)', d.get('개인정보 보호책임자'))
        check('처리방침 화면: 이메일 행', d.get('이메일') == 'angelsanho@gmail.com', d.get('이메일'))
        check('처리방침 화면: 빈 표 칸 없음', all(v for v in d.values()), d)
        check('처리방침 화면: 본문에 옛 표기 없음', not any(k in pg.inner_text('body') for k in BANNED))
        check('처리방침 화면: 390px 가로 넘침 없음',
              pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 0)
        check('처리방침 화면: JS 오류 없음', not errs, errs[:2])
        c.close()

        # ================= ⑦ 약국이 만든 방 — 안내 띠는 입력한 이름을 쓴다 =================
        room = 'p709ph001'
        ops = [{'id': 'c1', 't': ms(NOW) - 2 * 86400000, 'k': 'config',
                'v': cfg(pharmacy={'name': '밍기적약국', 'phone': '032-000-0000', 'addr': '', 'from': 'pharmacy'})}]
        c, pg, errs = open_room(b, room, ops, path='/index.html?room=%s&mode=family' % room)
        band = pg.evaluate("() => (document.querySelector('#app .ph-origin')||{}).textContent || ''")
        check('약국 방: 안내 띠에 입력한 약국 이름', '밍기적약국' in band, band)
        check('약국 방: 본문에 옛 상호 없음', not any(k in pg.inner_text('body') for k in BANNED))
        check('약국 방: JS 오류 없음', not errs, errs[:2])
        c.close()

        b.close()

    print('\n%d checks · %d fail' % (CHECKS[0], len(FAILS)))
    if FAILS:
        for n, d in FAILS:
            print(' FAIL', n, '|', d)
        sys.exit(1)
    print('PASS v7.0.9 익명화')


if __name__ == '__main__':
    main()
