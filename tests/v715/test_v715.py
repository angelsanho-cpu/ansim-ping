"""안심핑 v7.1.5 — 저녁 시간에만 보이던 작은 글씨 수정 (CI 시간 의존 실패)

왜: main CI(20:52 실행)에서 v7.1.3 검사가 '요양보호사 화면 14px 미만 글씨 0'으로 실패했습니다.
   오늘 약을 다 챙긴 뒤에만 나오는 "오늘 약 모두 챙겼어요" 카드의 안내(13px)와
   「한 줄 남기기」 버튼(13.5px)이 원인이었고, 낮에 돈 검사에서는 카드가 안 떠 통과했습니다.
   이 검사는 시계를 고정해(21:30 · 10:00) 몇 시에 돌려도 같은 결과가 나오게 합니다.

- Supabase 는 가로채서 흉내 냅니다(실제 DB에 쓰지 않음).
- 버전은 화면 아래 버전 표시와 sw.js·index.html 로 확인합니다.

실행: python3 tests/v715/test_v715.py
"""
import http.server, socketserver, threading, os, sys, datetime
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FAILS = []
CHECKS = [0]
socketserver.TCPServer.allow_reuse_address = True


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
DEMO = 'pouchdemo77'
KST = datetime.timezone(datetime.timedelta(hours=9))


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:400]))
        print('  FAIL', name, '|', str(detail)[:300])


def read(p):
    return open(os.path.join(ROOT, p), encoding='utf-8', errors='replace').read()


def today_at(h, m):
    n = datetime.datetime.now(KST)
    return n.replace(hour=h, minute=m, second=0, microsecond=0)


def new_ctx(b, at, w=390, h=844, dark=False):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id='Asia/Seoul',
                      color_scheme='dark' if dark else 'light')
    c.clock.set_fixed_time(at)

    def handler(route):
        if 'rest/v1/public_app_reviews' in route.request.url:
            route.fulfill(status=200, content_type='application/json', body='[]')
        else:
            route.abort()
    c.route('**supabase.co/**', handler)
    return c


def errwatch(pg):
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('dialog', lambda d: d.accept())
    return errs


SMALL = """() => { const m = {};
  document.querySelectorAll('body *').forEach(e => {
    if (e.closest('svg')) return;
    const own = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (!own || !e.getClientRects().length) return;
    const f = parseFloat(getComputedStyle(e).fontSize);
    if (f < 14) { const k = (typeof e.className === 'string' && e.className ? e.className : e.tagName) + ' ' + f.toFixed(1);
      if (!m[k]) m[k] = e.textContent.trim().slice(0, 30); } });
  return m; }"""
OPEN_ALL = "() => document.querySelectorAll('details').forEach(d => d.open = true)"
AD_FONTS = """() => { const s = document.querySelector('.all-done .ad-t span'), b = document.querySelector('.all-done .ad-b');
  return s && b ? [parseFloat(getComputedStyle(s).fontSize), parseFloat(getComputedStyle(b).fontSize),
                   b.getBoundingClientRect().height, s.textContent.trim(), b.textContent.trim()] : null; }"""


def scan_mode(b, mode, at, dark=False):
    c = new_ctx(b, at, dark=dark)
    pg = c.new_page(); errs = errwatch(pg)
    pg.goto(BASE + '/index.html?room=%s&mode=%s' % (DEMO, mode), wait_until='load'); pg.wait_for_timeout(1500)
    tabs = [None] + pg.evaluate("() => [...document.querySelectorAll('[data-a=\"tab\"]')].map(e => e.getAttribute('data-v'))")
    bad, seen = {}, None
    for t in tabs:
        if t:
            try:
                pg.click('[data-a="tab"][data-v="%s"]' % t, timeout=3000); pg.wait_for_timeout(400)
            except Exception:
                continue
        pg.evaluate(OPEN_ALL); pg.wait_for_timeout(150)
        if seen is None and pg.is_visible('.all-done'):
            seen = pg.evaluate(AD_FONTS)
        for k, v in pg.evaluate(SMALL).items():
            bad['%s/%s %s' % (mode, t, k)] = v
    c.close()
    return bad, seen, errs


def main():
    # ---------- 정적: 버전 ----------
    sw, idx, pk, rdm = read('sw.js'), read('index.html'), read('print-kit.html'), read('README.md')
    check('sw.js CACHE ansim-v715-1', "var CACHE = 'ansim-v715-1';" in sw)
    check('sw.js 변경 이력 v7.1.5', '- v7.1.5:' in sw)
    check('index.html v=129 ×3', idx.count('?v=129') == 3 and '?v=128' not in idx)
    check('print-kit.html v=129', 'print-kit.js?v=129' in pk)
    check('sw.js 자원 v=129', all(("'./%s?v=129'" % f) in sw for f in ('app.js', 'style.css', 'boot.js', 'print-kit.js')))
    check('README v=129 · ansim-v715-1 · v7.1.5', '`v=129`' in rdm and 'ansim-v715-1' in rdm and 'v7.1.5' in rdm)
    css = read('style.css')
    check('style.css: 완료 카드 안내 14px', '.all-done .ad-t span{font-size:14px;' in css)
    i = css.find('.all-done .ad-b{')
    check('style.css: 한 줄 남기기 버튼 14px', i >= 0 and 'font-size:14px;' in css[i:css.find('}', i)], css[i:i + 200])

    night, morning = today_at(21, 30), today_at(10, 0)
    with sync_playwright() as p:
        b = p.chromium.launch()

        c = new_ctx(b, morning)
        pg = c.new_page()
        pg.goto(BASE + '/index.html', wait_until='load'); pg.wait_for_timeout(1000)
        check('화면 아래 버전 v7.1.5', 'v7.1.5' in (pg.text_content('.land-ver') or ''), pg.text_content('.land-ver'))
        c.close()

        # ---------- 1) 저녁 21:30 — 완료 카드가 뜨고 글씨는 14px 이상 ----------
        any_seen = False
        for mode in ('caregiver', 'family', 'senior'):
            bad, seen, errs = scan_mode(b, mode, night)
            if seen:
                any_seen = True
                check('%s 21:30: 완료 카드 안내 14px 이상' % mode, seen[0] >= 14, seen)
                check('%s 21:30: 한 줄 남기기 버튼 14px 이상 · 44px 높이' % mode, seen[1] >= 14 and seen[2] >= 44, seen)
            check('%s 21:30 화면 14px 미만 글씨 0' % mode, not bad, bad)
            check('%s 21:30 JS 오류 없음' % mode, not errs, errs[:3])
        check('21:30 체험 방에서 완료 카드가 실제로 뜸(재현 확인)', any_seen)

        # ---------- 2) 다크 21:30 요양보호사 ----------
        bad, seen, errs = scan_mode(b, 'caregiver', night, dark=True)
        check('다크 21:30 요양보호사 14px 미만 글씨 0', not bad, bad)
        check('다크 21:30 JS 오류 없음', not errs, errs[:3])

        # ---------- 3) 오전 10:00 — 같은 검사가 낮에도 통과 ----------
        for mode in ('caregiver', 'family', 'senior'):
            bad, seen, errs = scan_mode(b, mode, morning)
            check('%s 10:00 화면 14px 미만 글씨 0' % mode, not bad, bad)
            check('%s 10:00 JS 오류 없음' % mode, not errs, errs[:3])

        # ---------- 4) 좁은 폭 320px 21:30 — 버튼이 넘치지 않음 ----------
        c = new_ctx(b, night, w=320, h=700)
        pg = c.new_page(); errs = errwatch(pg)
        pg.goto(BASE + '/index.html?room=%s&mode=caregiver' % DEMO, wait_until='load'); pg.wait_for_timeout(1500)
        ov = pg.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
        check('320px 21:30 가로 넘침 없음', ov <= 0, ov)
        if pg.is_visible('.all-done'):
            fit = pg.evaluate("""() => { const c = document.querySelector('.all-done').getBoundingClientRect(),
                b = document.querySelector('.all-done .ad-b').getBoundingClientRect(); return b.right <= c.right + 0.5; }""")
            check('320px: 한 줄 남기기 버튼이 카드 안에', fit)
        check('320px JS 오류 없음', not errs, errs[:3])
        c.close()
        b.close()

    print('\n%d checks · %d fail' % (CHECKS[0], len(FAILS)))
    if FAILS:
        print('FAIL v7.1.5 저녁 완료 카드 14px')
        sys.exit(1)
    print('PASS v7.1.5 저녁 완료 카드 14px')


if __name__ == '__main__':
    main()
