"""안심핑 v7.1.3 — 첫 화면 스크롤 줄이기(접기 3개) + 작은 글씨 14px

왜: 첫 화면이 390px 폰에서 약 1800px로 길었습니다. 큰 버튼(체험·새로 시작·마지막 방)과
   어르신 안내 한 줄은 위에 그대로 두고, 보호자 안내 · 복구 코드·약국용 · 한 줄 후기를
   접기(details.land-fold) 3개로 묶었습니다. 남아 있던 14px 미만 글씨도 14px로 올렸습니다.

- Supabase 는 가로채서 흉내 냅니다(실제 DB에 쓰지 않음).
- 버전은 화면 아래 버전 표시와 sw.js·index.html 로 확인합니다.

실행: python3 tests/v713/test_v713.py
"""
import http.server, socketserver, threading, json, os, sys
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
MINE = 'ansim:review:mine'
DEMO = 'pouchdemo77'


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:400]))
        print('  FAIL', name, '|', str(detail)[:300])


def read(p):
    return open(os.path.join(ROOT, p), encoding='utf-8', errors='replace').read()


def new_ctx(b, w=390, h=844, mine=None, dark=False):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id='Asia/Seoul',
                      color_scheme='dark' if dark else 'light')
    if mine is not None:
        c.add_init_script("try { localStorage.setItem(%s, %s); } catch (e) {}" % (json.dumps(MINE), json.dumps(json.dumps(mine))))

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
  ['summary'].forEach(s => document.querySelectorAll('details>summary').forEach(e => {
    if (!e.getClientRects().length) return;
    const a = getComputedStyle(e, '::after'); if (a.content && a.content !== 'none' && parseFloat(a.fontSize) < 14) m['::after ' + a.fontSize] = a.content; }));
  return m; }"""
OPEN_ALL = "() => document.querySelectorAll('details').forEach(d => d.open = true)"


def main():
    # ---------- 정적: 버전 ----------
    sw, idx, pk, rdm = read('sw.js'), read('index.html'), read('print-kit.html'), read('README.md')
    check('sw.js CACHE ansim-v726-1', "var CACHE = 'ansim-v726-1';" in sw)
    check('sw.js 변경 이력에 v7.1.3', '- v7.1.3:' in sw)
    check('index.html v=137 ×3', idx.count('?v=137') == 3 and '?v=126' not in idx)
    check('print-kit.html v=137', 'print-kit.js?v=137' in pk)
    check('sw.js 자원 v=137', all(("'./%s?v=137'" % f) in sw for f in ('app.js', 'style.css', 'boot.js', 'print-kit.js')))
    check('README v=137 · ansim-v726-1 · v7.1.3', '`v=137`' in rdm and 'ansim-v726-1' in rdm and 'v7.1.3' in rdm)
    css = read('style.css')
    check('style.css: land-fold 규칙', 'details.land-fold>summary' in css and 'min-height:56px' in css)

    with sync_playwright() as p:
        b = p.chromium.launch()

        # ---------- 1) 첫 방문 첫 화면 ----------
        c = new_ctx(b)
        pg = c.new_page(); errs = errwatch(pg)
        pg.goto(BASE + '/index.html', wait_until='load'); pg.wait_for_timeout(1200)
        check('화면 아래 버전 v7.2.0', 'v7.2.6' in (pg.text_content('.land-ver') or ''), pg.text_content('.land-ver'))
        folds = pg.evaluate("() => [...document.querySelectorAll('details.land-fold')].map(d => [d.id, d.open])")
        check('접기 3개(보호자 안내·복구 코드·후기)', [f[0] for f in folds] == ['lf-guide', 'lf-rc', 'lf-rv'], folds)
        check('처음엔 셋 다 접혀 있다', all(not f[1] for f in folds), folds)
        check('체험 버튼 보임', pg.is_visible('.land-demo-first'))
        check('새로 시작 버튼 보임', pg.is_visible('[data-a="newroom"]'))
        check('어르신 안내 한 줄 보임', pg.is_visible('.land-senior'))
        check('진단·처방 안내 보임(접지 않음)', pg.is_visible('.land-note'))
        check('안내 링크 보임', pg.is_visible('.land-links'))
        check('접힌 내용은 안 보임: 역할 카드·복구 코드·후기 벽',
              not pg.is_visible('.land-who') and not pg.is_visible('#rcCode') and not pg.is_visible('#review-wall'))
        order = pg.evaluate("""() => { const t = s => document.querySelector(s).getBoundingClientRect().top;
            return [t('.land-demo-first'), t('[data-a="newroom"]'), t('.land-senior'), t('.land-note'), t('#lf-guide'), t('#lf-rc'), t('#lf-rv'), t('.land-links')]; }""")
        check('순서: 큰 버튼 → 어르신 안내 → 면책 안내(v7.2.0) → 접기 3개 → 안내 링크', order == sorted(order), order)
        check('어르신 안내 한 줄은 첫 화면 안(스크롤 없이)', order[2] < 844, order[2])
        hgt = pg.evaluate('document.documentElement.scrollHeight')
        # v7.2.2: 첫 화면에 무료 범위 한 줄·알림 권한 안내(닷뚜기 교정 카피안)가 꼭 보여야 해서 상한을 1300 → 1400px로 조정
        check('첫 화면 길이 1400px 이하 (v7.1.3 이전 약 1800px)', hgt <= 1400, hgt)
        sums = pg.evaluate("() => [...document.querySelectorAll('details.land-fold>summary')].map(s => s.getBoundingClientRect().height)")
        check('접기 제목 높이 48px 이상(누르기 쉬움)', all(h >= 48 for h in sums), sums)
        check('접기 제목에 펼치기 표시', pg.evaluate("() => getComputedStyle(document.querySelector('#lf-guide>summary'), '::after').content") == '"펼치기 ▾"')

        # 펼치기
        pg.click('#lf-guide>summary'); pg.wait_for_timeout(200)
        check('보호자 안내 펼치면 역할 카드 3장·3단계·약사 제작', pg.is_visible('.land-who') and
              pg.evaluate("() => document.querySelectorAll('#lf-guide .lw').length") == 3 and
              pg.is_visible('#lf-guide .demo') and pg.is_visible('#lf-guide .land-trust'))
        check('펼치면 접기 표시', pg.evaluate("() => getComputedStyle(document.querySelector('#lf-guide>summary'), '::after').content") == '"접기 ▴"')
        pg.click('#lf-rc>summary'); pg.wait_for_timeout(200)
        check('복구 코드 펼치면 입력칸·열기 버튼·약국용 링크', pg.is_visible('#rcCode') and pg.is_visible('[data-a="rc-open"]') and pg.is_visible('#lf-rc .land-pharm'))
        check('약국용 링크 주소 그대로', pg.get_attribute('#lf-rc .land-pharm', 'href') == '?mode=pharmacy')
        pg.click('#lf-rv>summary'); pg.wait_for_timeout(300)
        check('후기 펼치면 후기 벽·남기기 버튼', pg.is_visible('#review-wall') and pg.is_visible('[data-a="review-open"]'))
        # 후기 모달을 열었다 닫아도(다시 그려도) 펼친 상태 유지
        pg.click('[data-a="review-open"]'); pg.wait_for_timeout(400)
        check('후기 모달 열림', pg.is_visible('#sheet .rv-sheet'))
        pg.click('#sheet .icon-btn[data-a="close-sheet"]'); pg.wait_for_timeout(400)
        st = pg.evaluate("() => [...document.querySelectorAll('details.land-fold')].map(d => d.open)")
        check('모달 닫은 뒤에도 펼친 접기 유지', st == [True, True, True], st)
        sm = pg.evaluate(SMALL)
        check('첫 화면(모두 펼침) 14px 미만 글씨 0', not sm, sm)
        check('첫 화면 JS 오류 없음', not errs, errs[:3])
        c.close()

        # ---------- 2) 내 후기가 이 기기에 있으면 후기 접기는 펼쳐 둠 ----------
        c = new_ctx(b, mine={'stars': 5, 'content': '이 기기에 남긴 후기', 'role': '부모님을 챙기는 자녀', 'consent': '1', 't': 1766000000000})
        pg = c.new_page(); errs = errwatch(pg)
        pg.goto(BASE + '/index.html', wait_until='load'); pg.wait_for_timeout(1200)
        check('내 후기 있으면 후기 접기 펼침', pg.evaluate("() => document.getElementById('lf-rv').open"))
        check('내 후기 카드 보임', pg.is_visible('#rvMineCard'))
        check('나머지 두 접기는 닫힘', pg.evaluate("() => !document.getElementById('lf-guide').open && !document.getElementById('lf-rc').open"))
        pg.click('#lf-rv>summary'); pg.wait_for_timeout(200)
        check('사람이 접으면 접힘', not pg.evaluate("() => document.getElementById('lf-rv').open"))
        check('JS 오류 없음(내 후기)', not errs, errs[:3])
        c.close()

        # ---------- 3) 마지막 방이 있는 기기 ----------
        c = new_ctx(b)
        pg = c.new_page(); errs = errwatch(pg)
        pg.goto(BASE + '/index.html', wait_until='load'); pg.wait_for_timeout(600)
        pg.evaluate("() => { localStorage.setItem('ansimping:room7test01', JSON.stringify([{k:'config', v:{elder:'박영희'}, t: Date.now()}])); }")
        pg.reload(wait_until='load'); pg.wait_for_timeout(1000)
        check('저장된 방 목록은 접지 않고 보임', pg.is_visible('.myrooms'), pg.text_content('.landing')[:200])
        check('저장된 방 제목 14px 이상', pg.evaluate("() => parseFloat(getComputedStyle(document.querySelector('.myrooms .mr-h')).fontSize)") >= 14)
        check('JS 오류 없음(방 목록)', not errs, errs[:3])
        c.close()

        # ---------- 4) 폭별 가로 넘침 · 다크 ----------
        for w, dark in ((320, False), (360, False), (390, True), (430, False)):
            c = new_ctx(b, w=w, h=740, dark=dark)
            pg = c.new_page(); errs = errwatch(pg)
            pg.goto(BASE + '/index.html', wait_until='load'); pg.wait_for_timeout(900)
            pg.evaluate(OPEN_ALL); pg.wait_for_timeout(200)
            ov = pg.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
            check('%dpx%s 가로 넘침 없음(모두 펼침)' % (w, ' 다크' if dark else ''), ov <= 0, ov)
            if dark:
                col = pg.evaluate("""() => { const s = getComputedStyle(document.querySelector('#lf-guide>summary'));
                    return [s.color, s.backgroundColor]; }""")
                check('다크: 접기 제목 글자색과 배경색이 다름', col[0] != col[1], col)
            check('%dpx JS 오류 없음' % w, not errs, errs[:3])
            c.close()

        # ---------- 5) 체험 화면들 — 14px 미만 글씨 0 (접기·탭 모두 펼침) ----------
        for mode in ('family', 'caregiver', 'senior'):
            c = new_ctx(b)
            pg = c.new_page(); errs = errwatch(pg)
            pg.goto(BASE + '/index.html?room=%s&mode=%s' % (DEMO, mode), wait_until='load'); pg.wait_for_timeout(1500)
            tabs = [None] + pg.evaluate("() => [...document.querySelectorAll('[data-a=\"tab\"]')].map(e => e.getAttribute('data-v'))")
            bad = {}
            for t in tabs:
                if t:
                    try:
                        pg.click('[data-a="tab"][data-v="%s"]' % t, timeout=3000); pg.wait_for_timeout(400)
                    except Exception:
                        continue
                pg.evaluate(OPEN_ALL); pg.wait_for_timeout(150)
                for k, v in pg.evaluate(SMALL).items():
                    bad['%s/%s %s' % (mode, t, k)] = v
            check('%s 화면 14px 미만 글씨 0' % mode, not bad, bad)
            check('%s 화면 JS 오류 없음' % mode, not errs, errs[:3])
            c.close()
        b.close()

    print('\n%d checks · %d fail' % (CHECKS[0], len(FAILS)))
    if FAILS:
        print('FAIL v7.1.3 첫 화면 접기·14px')
        for n, d in FAILS:
            print('  -', n, '|', d[:200])
        sys.exit(1)
    print('PASS v7.1.3 첫 화면 접기·14px')


if __name__ == '__main__':
    main()
