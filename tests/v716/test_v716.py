"""안심핑 v7.2.0 — 카톡 공유 글에 「안심핑」이 두 번 나오던 것 정리

왜: 실기기(갤럭시 Z 폴드7) 점검에서 카톡 「나와의 채팅」으로 보낸 글 첫 줄이
   「안심핑 — 부모님 약 확인 - [안심핑] 가족이…」로 보였습니다. 카톡이 공유 창 제목(title)과
   본문(text)을 이어 붙이기 때문입니다. 본문에 이미 「안심핑」이 있으면 제목을 빼고 넘깁니다.

- navigator.share 를 흉내 내 실제로 넘기는 값(title·text)을 기록합니다. 실제 공유·발송은 없습니다.
- Supabase 는 가로채서 흉내 냅니다(실제 DB에 쓰지 않음). 체험 방만 씁니다.
- 버전은 화면 아래 버전 표시와 sw.js·index.html 로 확인합니다.

실행: python3 tests/v716/test_v716.py
"""
import http.server, socketserver, threading, os, sys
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

SHARE_MOCK = """
window.__shared = [];
Object.defineProperty(navigator, 'share', { configurable: true, value: function (d) {
  window.__shared.push({ title: d && d.title, text: d && d.text, url: d && d.url, files: !!(d && d.files) });
  return Promise.resolve(); } });
"""
NO_SHARE = """
Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
window.__copied = [];
try { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
  writeText: function (t) { window.__copied.push(String(t)); return Promise.resolve(); } } }); } catch (e) {}
"""


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:400]))
        print('  FAIL', name, '|', str(detail)[:300])


def read(p):
    return open(os.path.join(ROOT, p), encoding='utf-8', errors='replace').read()


def new_ctx(b, init):
    c = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block', timezone_id='Asia/Seoul',
                      user_agent='Mozilla/5.0 (Linux; Android 15; SM-F966N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36')
    c.add_init_script(init)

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


def close_sheets(pg):
    try:
        if pg.is_visible('#sheet .icon-btn[data-a="close-sheet"]'):
            pg.click('#sheet .icon-btn[data-a="close-sheet"]', timeout=2000); pg.wait_for_timeout(200)
    except Exception:
        pass


def click_share_links(pg):
    """모든 탭을 돌며 보이는 [data-a=share-link] 버튼을 역할별로 한 번씩 누릅니다."""
    done = set()
    tabs = [None] + pg.evaluate("() => [...document.querySelectorAll('[data-a=\"tab\"]')].map(e => e.getAttribute('data-v'))")
    for t in tabs:
        if t:
            try:
                pg.click('[data-a="tab"][data-v="%s"]' % t, timeout=3000); pg.wait_for_timeout(400)
            except Exception:
                continue
        pg.evaluate("() => document.querySelectorAll('details').forEach(d => d.open = true)"); pg.wait_for_timeout(150)
        if not pg.evaluate("() => [...document.querySelectorAll('[data-a=\"share\"]')].some(e => e.getClientRects().length)"):
            continue
        try:
            pg.click('[data-a="share"] >> visible=true', timeout=3000); pg.wait_for_timeout(500)
        except Exception:
            continue
        r = pg.evaluate("() => { const e = [...document.querySelectorAll('#sheet [data-a=\"share-link\"]')].find(x => x.getClientRects().length); return e ? e.getAttribute('data-v') : null; }")
        if r and r not in done:
            try:
                pg.click('#sheet [data-a="share-link"] >> visible=true', timeout=3000); pg.wait_for_timeout(500)
                done.add(r)
            except Exception:
                pass
        close_sheets(pg)
        if done:
            break
    return done


def joined(s):
    """카톡처럼 제목과 본문을 이어 붙인 첫 줄"""
    t = s.get('title') or ''
    x = (s.get('text') or '').split('\n')[0]
    return (t + ' - ' + x) if t else x


def main():
    # ---------- 정적: 버전 ----------
    sw, idx, pk, rdm = read('sw.js'), read('index.html'), read('print-kit.html'), read('README.md')
    check('sw.js CACHE ansim-v720-1', "var CACHE = 'ansim-v720-1';" in sw)
    check('sw.js 변경 이력 v7.2.0', '- v7.2.0:' in sw)
    check('index.html v=131 ×3', idx.count('?v=131') == 3 and '?v=129' not in idx)
    check('print-kit.html v=131', 'print-kit.js?v=131' in pk)
    check('sw.js 자원 v=131', all(("'./%s?v=131'" % f) in sw for f in ('app.js', 'style.css', 'boot.js', 'print-kit.js')))
    check('README v=131 · ansim-v720-1 · v7.2.0', '`v=131`' in rdm and 'ansim-v720-1' in rdm and 'v7.2.0' in rdm)

    # ---------- 카톡 미리보기 이미지: 옛 버전 글씨(v7.0.3) 없는 새 파일로 (카톡 캐시 갱신용 새 이름) ----------
    from PIL import Image
    for page, img in (('index.html', 'og-image-2.png'), ('help.html', 'og-image-2.png'), ('invite/index.html', 'og-invite-2.png')):
        h = read(page)
        check('%s: 미리보기 이미지 %s' % (page, img), ('ansim-ping/%s"' % img) in h and 'og-image.png' not in h and 'og-invite.png' not in h)
    for img in ('og-image-2.png', 'og-invite-2.png'):
        im = Image.open(os.path.join(ROOT, img)).convert('RGB')
        check('%s 1200×630' % img, im.size == (1200, 630), im.size)
        # 아래 오른쪽 글씨 자리: 주소만 남아 예전보다 짧음(왼쪽 끝이 오른쪽으로 이동)
        xs = [x for y in range(580, 615) for x in range(600, 1200) if im.getpixel((x, y))[0] < 200]
        check('%s 아래 글씨가 주소만(버전 글씨 없음)' % img, xs and min(xs) > 740 and max(xs) <= 1141, (min(xs), max(xs)) if xs else None)

    with sync_playwright() as p:
        b = p.chromium.launch()

        c = new_ctx(b, SHARE_MOCK)
        pg = c.new_page()
        pg.goto(BASE + '/index.html', wait_until='load'); pg.wait_for_timeout(1000)
        check('화면 아래 버전 v7.2.0', 'v7.2.0' in (pg.text_content('.land-ver') or ''), pg.text_content('.land-ver'))
        c.close()

        # ---------- 1) 공유 창이 있는 폰: 넘기는 값 ----------
        all_shared = []
        for mode in ('family', 'caregiver', 'senior'):
            c = new_ctx(b, SHARE_MOCK)
            pg = c.new_page(); errs = errwatch(pg)
            pg.goto(BASE + '/index.html?room=%s&mode=%s' % (DEMO, mode), wait_until='load'); pg.wait_for_timeout(1500)
            roles = click_share_links(pg)
            sh = pg.evaluate('window.__shared')
            all_shared += sh
            for s in sh:
                line = joined(s)
                check('%s: 카톡 첫 줄에 안심핑 한 번만' % mode, line.count('안심핑') <= 1, line)
                if '안심핑' in (s.get('text') or ''):
                    check('%s: 본문에 안심핑이 있으면 제목 없음' % mode, not s.get('title'), s)
            check('%s 화면 JS 오류 없음' % mode, not errs, errs[:3])
            c.close()
        texts = [s for s in all_shared if not s.get('files') and s.get('text')]
        check('링크 공유를 1번 이상 실제로 눌러 봄', len(texts) >= 1, all_shared)
        check('공유 본문은 그대로 [안심핑]으로 시작(누가 보냈는지)', any((s.get('text') or '').startswith('[안심핑]') for s in texts), texts[:2])

        # ---------- 2) 공유 창이 없는 기기: 복사 글은 그대로 ----------
        c = new_ctx(b, NO_SHARE)
        pg = c.new_page(); errs = errwatch(pg)
        pg.goto(BASE + '/index.html?room=%s&mode=family' % DEMO, wait_until='load'); pg.wait_for_timeout(1500)
        click_share_links(pg)
        cp = pg.evaluate('window.__copied || []')
        check('공유 창이 없으면 복사로 넘어감', len(cp) >= 1, cp)
        check('복사 글은 [안심핑]으로 시작(바뀌지 않음)', any(t.startswith('[안심핑]') for t in cp), cp[:2])
        check('복사 경로 JS 오류 없음', not errs, errs[:3])
        c.close()
        b.close()

    print('\n%d checks · %d fail' % (CHECKS[0], len(FAILS)))
    if FAILS:
        print('FAIL v7.2.0 카톡 공유 글 안심핑 중복')
        sys.exit(1)
    print('PASS v7.2.0 카톡 공유 글 안심핑 중복')


if __name__ == '__main__':
    main()
