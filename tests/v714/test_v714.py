"""안심핑 v7.1.4 — 출시 전 작은 다듬기 (#일반 메뉴 개편 스레드 확정안)

① 첫 화면 접기 '펼치기 ▾' 표시: 16px 굵게 · 초록 바탕
② 체험 방 상태 칩: '● 체험 모드' — 실제 방의 '● 실시간 공유'가 체험 방에 나오지 않음을 고정
③ 면책 안내: 큰 버튼·어르신 안내 바로 아래, 진한 글씨(15px 이상, 대비 4.5:1 이상)
+ 후기 제목 '써보신 분 후기'

Supabase 는 가로채서 흉내 냅니다(실제 DB에 쓰지 않음). 실행: python3 tests/v714/test_v714.py
"""
import http.server, socketserver, threading, os, sys, re
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FAILS, CHECKS = [], [0]
socketserver.TCPServer.allow_reuse_address = True


class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass


srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = 'http://127.0.0.1:%d' % srv.server_address[1]
DEMO = 'pouchdemo77'


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:400]))
        print('  FAIL', name, '|', str(detail)[:300])


def read(p):
    return open(os.path.join(ROOT, p), encoding='utf-8', errors='replace').read()


def new_ctx(b, w=390, h=844, dark=False):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id='Asia/Seoul',
                      color_scheme='dark' if dark else 'light')
    c.route('**supabase.co/**', lambda r: r.fulfill(status=200, content_type='application/json', body='[]')
            if 'public_app_reviews' in r.request.url else r.abort())
    return c


def errwatch(pg):
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('dialog', lambda d: d.accept())
    return errs


CONTRAST = """(sel) => { const e = document.querySelector(sel); if (!e) return 0;
  const p = c => (c.match(/[\\d.]+/g) || []).map(Number);
  const L = ([r, g, b]) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); };
    return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
  let bg = null, n = e; while (n) { const c = p(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c.length < 4 || c[3] > 0.5)) { bg = c; break; } n = n.parentElement; }
  bg = bg || [255, 255, 255]; const fg = p(getComputedStyle(e).color);
  const a = L(fg), b2 = L(bg); return (Math.max(a, b2) + .05) / (Math.min(a, b2) + .05); }"""


def main():
    sw, idx, rdm = read('sw.js'), read('index.html'), read('README.md')
    check('sw.js CACHE ansim-v716-1', "var CACHE = 'ansim-v716-1';" in sw)
    check('sw.js 변경 이력 v7.1.4', '- v7.1.4:' in sw)
    check('index.html v=130 ×3', idx.count('?v=130') == 3 and '?v=129' not in idx)
    check('README v=130 · ansim-v716-1 · v7.1.4', '`v=130`' in rdm and 'ansim-v716-1' in rdm and 'v7.1.4' in rdm)

    with sync_playwright() as p:
        b = p.chromium.launch()
        # ---------- 첫 화면 ----------
        c = new_ctx(b); pg = c.new_page(); errs = errwatch(pg)
        pg.goto(BASE + '/index.html', wait_until='load'); pg.wait_for_timeout(1200)
        check('버전 표시 v7.1.6', 'v7.1.6' in (pg.text_content('.land-ver') or ''))
        af = pg.evaluate("""() => { const s = getComputedStyle(document.querySelector('#lf-guide>summary'), '::after');
            return [s.content, parseFloat(s.fontSize), s.fontWeight, s.backgroundColor]; }""")
        check('① 펼치기 표시 16px 이상', af[1] >= 16, af)
        check('① 펼치기 표시 굵게(800+)', int(af[2]) >= 800, af)
        check('① 펼치기 표시에 바탕색', af[3] not in ('rgba(0, 0, 0, 0)', 'transparent'), af)
        check('① 문구는 그대로 "펼치기 ▾"', af[0] == '"펼치기 ▾"', af)
        check('① 접기 3개 모두 같은 표시', pg.evaluate("""() => [...document.querySelectorAll('details.land-fold>summary')]
            .every(s => parseFloat(getComputedStyle(s, '::after').fontSize) >= 16)"""))
        check('③ 면책 안내 보임', pg.is_visible('.land-note'))
        check('③ 면책 문구', '진단·처방을 대신하지 않습니다' in (pg.text_content('.land-note') or ''), pg.text_content('.land-note'))
        pos = pg.evaluate("""() => { const t = s => document.querySelector(s).getBoundingClientRect();
            return [t('.land-senior').top, t('.land-note').top, t('#lf-guide').top, t('.land-note').bottom]; }""")
        check('③ 면책 안내는 어르신 안내 아래 · 접기 위', pos[0] < pos[1] < pos[2], pos)
        check('③ 면책 안내가 첫 화면 안(390×844, 스크롤 없이)', pos[3] <= 844, pos)
        fs = pg.evaluate("() => parseFloat(getComputedStyle(document.querySelector('.land-note')).fontSize)")
        check('③ 면책 안내 15px 이상', fs >= 15, fs)
        cr = pg.evaluate(CONTRAST, '.land-note')
        check('③ 면책 안내 글자 대비 4.5:1 이상', cr >= 4.5, round(cr, 2))
        check('③ 면책 안내는 한 번만', pg.evaluate("document.querySelectorAll('.land-note').length") == 1)
        check('후기 접기 제목 "써보신 분 후기"', '써보신 분 후기' in (pg.text_content('#lf-rv>summary') or ''), pg.text_content('#lf-rv>summary'))
        pg.click('#lf-rv>summary'); pg.wait_for_timeout(300)
        check('후기 벽 제목 "💬 써보신 분 후기"', (pg.text_content('#rvWallH') or '').strip() == '💬 써보신 분 후기', pg.text_content('#rvWallH'))
        check('펼친 뒤 "접기 ▴"', pg.evaluate("() => getComputedStyle(document.querySelector('#lf-rv>summary'), '::after').content") == '"접기 ▴"')
        check('첫 화면 JS 오류 없음', not errs, errs[:3])
        c.close()

        # 다크·좁은 폭
        for w, dark in ((320, False), (360, True), (390, True)):
            c = new_ctx(b, w=w, h=740, dark=dark); pg = c.new_page(); errs = errwatch(pg)
            pg.goto(BASE + '/index.html', wait_until='load'); pg.wait_for_timeout(900)
            pg.evaluate("() => document.querySelectorAll('details').forEach(d => d.open = true)"); pg.wait_for_timeout(150)
            ov = pg.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
            check('%dpx%s 가로 넘침 없음' % (w, ' 다크' if dark else ''), ov <= 0, ov)
            if dark:
                cr = pg.evaluate(CONTRAST, '.land-note')
                check('%dpx 다크: 면책 안내 대비 4.5:1 이상' % w, cr >= 4.5, round(cr, 2))
            check('%dpx JS 오류 없음' % w, not errs, errs[:3])
            c.close()

        # ---------- ② 체험 방: '실시간 공유'가 어디에도 없고 칩은 '체험 모드' ----------
        for mode in ('family', 'caregiver', 'senior'):
            c = new_ctx(b); pg = c.new_page(); errs = errwatch(pg)
            pg.goto(BASE + '/index.html?room=%s&mode=%s&src=landing' % (DEMO, mode), wait_until='load'); pg.wait_for_timeout(1800)
            tabs = [None] + pg.evaluate("() => [...document.querySelectorAll('[data-a=\"tab\"]')].map(e => e.getAttribute('data-v'))")
            bad, chips = [], set()
            for t in tabs:
                if t:
                    try:
                        pg.click('[data-a="tab"][data-v="%s"]' % t, timeout=3000); pg.wait_for_timeout(500)
                    except Exception:
                        continue
                pg.evaluate("() => document.querySelectorAll('details').forEach(d => d.open = true)")
                txt = pg.evaluate('document.body.innerText')
                bad += [m.group(0) for m in re.finditer(r'.{0,20}실시간 공유.{0,20}', txt)]
                ch = pg.evaluate("() => (document.getElementById('syncChip') || {}).textContent || ''")
                if ch:
                    chips.add(ch.strip())
            check('② %s 체험 방 어디에도 "실시간 공유" 없음' % mode, not bad, bad[:3])
            if mode != 'senior':
                check('② %s 체험 방 상태 칩 "● 체험 모드"' % mode, chips == {'● 체험 모드'}, chips)
            if mode != 'senior' and pg.is_visible('#syncChip'):
                pg.click('#syncChip'); pg.wait_for_timeout(300)
                toast = pg.evaluate("() => (document.querySelector('.toast') || {}).textContent || ''")
                check('② %s 칩을 누르면 "이 폰에만 남고" 안내' % mode, '이 폰에만' in toast, toast)
            check('② %s JS 오류 없음' % mode, not errs, errs[:3])
            c.close()
        b.close()

    print('\n%d checks · %d fail' % (CHECKS[0], len(FAILS)))
    if FAILS:
        print('FAIL v7.1.4 출시 전 작은 다듬기')
        sys.exit(1)
    print('PASS v7.1.4 출시 전 작은 다듬기')


if __name__ == '__main__':
    main()
