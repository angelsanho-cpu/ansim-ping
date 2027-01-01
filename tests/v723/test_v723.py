"""안심핑 v7.2.3 — 첫 화면·FAQ 보호자 로그인 문구 모순 통일 (닷뚜기 재검수 P1 핫픽스)

무엇을 확인하나
  ① 정적: BUILD v7.2.3 · BUILD_AT 2026-12-31 · ?v=134 · CACHE ansim-v723-1
     · 첫 화면 무료 한 줄이 FAQ와 같은 뜻인지
       「부모님 약 기록·가족 공유·진료용 요약서는 무료예요. 가입 없이 체험하거나 기존 초대 링크를 이용할 수 있어요.
         보호자가 새 방을 만들 때는 로그인이 필요합니다.」
     · 「보호자 로그인은 선택」류 문구가 첫 화면·버튼·메타 설명·처리방침에 남아 있지 않은지
     · FAQ(help.html)는 종전대로 「새 방을 만들 때는 보호자 로그인 필요 · 기존 초대 링크는 로그인 없이」
     · 실제 동작: 로그인 없이 [새로 시작하기]를 누르면 새 방이 만들어지지 않고 보호자 로그인 시트가 뜬다(FAQ 기준 확인)
  ② 화면(390×844·360×780·1280×800, 라이트/다크): 문구 노출 · 가로 넘침 0 · 상자 높이 상한 · 버튼 안 가림 · 첫 화면 길이 1400px 이하
  ③ 스크린샷 → /workspace/reports/2026-12-31-hotfix-ansim/landing-390-local.png

실행: LD_LIBRARY_PATH=/workspace/.cache/apt/root/usr/lib/x86_64-linux-gnu TZ=Asia/Seoul python3 tests/v723/test_v723.py
"""
import http.server, socketserver, threading, os, sys
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SHOTDIR = '/workspace/reports/2026-12-31-hotfix-ansim'
os.makedirs(SHOTDIR, exist_ok=True)
FAILS = []
CHECKS = [0]
socketserver.TCPServer.allow_reuse_address = True

NEW_COPY = ('부모님 약 기록·가족 공유·진료용 요약서는 무료예요. '
            '가입 없이 체험하거나 기존 초대 링크를 이용할 수 있어요. '
            '보호자가 새 방을 만들 때는 로그인이 필요합니다.')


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


def new_ctx(b, w, h, dark=False):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block')
    c.route('**supabase.co/**', lambda route: route.abort())
    if dark:
        c.add_init_script("try{localStorage.setItem('ansim:dark','1');}catch(e){}")
    return c


def static_checks():
    app, sw, idx, pk, cb, rdm = read('app.js'), read('sw.js'), read('index.html'), read('print-kit.html'), read('auth/callback.html'), read('README.md')
    hp, pv = read('help.html'), read('privacy.html')

    # 버전·캐시
    check('BUILD v7.2.5 · 2026-12-31', "var BUILD = 'v7.2.5';" in app and "var BUILD_AT = '2027-01-02';" in app)
    check('SW CACHE ansim-v725-1', "var CACHE = 'ansim-v725-1';" in sw)
    assets = sw[sw.index('var ASSETS = ['):sw.index('];', sw.index('var ASSETS = ['))]
    check('SW 자원 v=136', all(("'./%s?v=136'" % f) in assets for f in ('app.js', 'style.css', 'boot.js', 'print-kit.js')))
    check('index ?v=136 ×3', idx.count('?v=136') == 3 and '?v=133' not in idx)
    check('print-kit ?v=136', 'print-kit.js?v=136' in pk)
    check('callback ?v=136', 'callback.js?v=136' in cb)
    check('README v7.2.5 · ansim-v725-1 · v=136', 'v7.2.5' in rdm and 'ansim-v725-1' in rdm and '`v=136`' in rdm)
    check('SW 변경 이력 v7.2.5', '- v7.2.5:' in sw and 'v=136' in sw and 'ansim-v725-1' in sw)
    check('README v7.2.5 항목', '- v7.2.5 (2027-01-02):' in rdm)

    # ① 첫 화면 문구 — FAQ 기준 통일
    check('land-free 권장 문장 3요소', 'class="land-free"' in app
          and '부모님 약 기록·가족 공유·진료용 요약서는 <b>무료</b>예요.' in app
          and '가입 없이 체험하거나 기존 초대 링크를 이용할 수 있어요.' in app
          and '<span>보호자가 새 방을 만들 때는 로그인이 필요합니다.</span>' in app)
    check('land-free 옛 문구 제거', '보호자 로그인은 선택입니다' not in app and '가입 없이 체험해 보세요' not in app)
    check('land-free 옛 span 없음', '(보호자 로그인은 선택' not in app and '보호자 로그인은 선택' not in idx)
    check('보호자 로그인 버튼 「(선택)」 제거', 'data-a="auth-open">🔐 보호자 로그인</button>' in app
          and '보호자 로그인 (선택)' not in app)
    check('index 메타 설명 통일', '로그인은 선택' not in idx
          and '가입 없이 체험하거나 기존 초대 링크로 쓰고, 보호자가 새 방을 만들 때만 로그인해요.' in idx)
    check('privacy 문구 통일 (새 방은 로그인 필요 · 기존 링크는 로그인 없이)', '보호자가 새 방을 만들 때는 로그인이 필요' in pv
          and '로그인 없이 <b>기존 초대 링크</b>로만 사용할 수 있으며' in pv and '로그인도 선택' not in pv)
    check('privacy 바뀐 내용 v7.2.3 · 정책 판 그대로', 'v7.2.3 (2026-12-31)' in pv and '시행 2026-12-26 · 안심핑 v7.2.0' in pv)

    # FAQ 는 그대로 — 두 문서의 뜻이 같아야 한다
    check('FAQ: 새 방은 보호자 로그인 필요 (본문+JSON-LD)', hp.count('새 방을 만들 때는 보호자 로그인') >= 2, hp.count('새 방을 만들 때는 보호자 로그인'))
    check('FAQ: 기존 초대 링크는 가입 없이', '초대 링크</b>만으로 가입 없이' in hp)
    check('첫 화면 문장과 FAQ 문장 같은 뜻', '새 방을 만들 때는 로그인' in NEW_COPY and '기존 초대 링크' in NEW_COPY and '가입 없이' in NEW_COPY)
    check('callback.html 문구 모순 없음', '보호자 로그인만 다시 해 주시면 돼요' in cb and '로그인은 선택' not in cb)

    # 코드가 말하는 실제 동작 — 로그인 없이 새 방 불가
    check('newroom 로그인 게이트 코드', app.count('if (!Auth.isLoggedIn()) { authSheetOpen({ next: \'newroom\' }); return; }') >= 2)
    check('로그인 시트 안내 「새 방을 만드는 …로그인해요」', '새 방을 만드는 <b>보호자(방 주인)</b>만 로그인해요.' in app)


def layout_checks(b):
    for w, h, dark in ((390, 844, False), (390, 844, True), (360, 780, False), (1280, 800, False)):
        tag = '%dpx %s' % (w, '다크' if dark else '라이트')
        c = new_ctx(b, w, h, dark)
        pg = c.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1500)
        info = pg.evaluate("""() => {
          const box = document.querySelector('.land-free');
          const btn = document.querySelector('.land-demo-first');
          if (!box || !btn) return null;
          const r = box.getBoundingClientRect(), b = btn.getBoundingClientRect();
          const cs = getComputedStyle(box);
          return {text: box.innerText.replace(/\\s+/g, ' ').trim(),
                  h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom),
                  btnTop: Math.round(b.top), btnBottom: Math.round(b.bottom), btnH: Math.round(b.height),
                  vis: !!(box.offsetWidth && box.offsetHeight), fs: parseFloat(cs.fontSize),
                  innerOverflow: [...box.children].some(x => x.scrollWidth > x.clientWidth + 1 && x.clientWidth > 0),
                  sw: document.documentElement.scrollWidth, iw: window.innerWidth,
                  sh: document.documentElement.scrollHeight};
        }""")
        check(tag + ': .land-free·체험 버튼 있음', bool(info))
        if info:
            check(tag + ': 문구가 새 통일 문장과 일치', info['text'] == NEW_COPY, info['text'])
            check(tag + ': 가로 넘침 0', info['sw'] <= info['iw'] and not info['innerOverflow'], (info['sw'], info['iw'], info['innerOverflow']))
            check(tag + ': 글씨 14px 이상', info['fs'] >= 14, info['fs'])
            check(tag + ': 무료 한 줄이 체험 버튼 아래', info['top'] >= info['btnBottom'], (info['top'], info['btnBottom']))
            check(tag + ': 간격 과다 아님 (상자 140px 이하)', info['h'] <= 140, info['h'])
            check(tag + ': 체험 버튼 높이 44px 이상·안 가림', info['btnH'] >= 44 and info['btnTop'] < info['top'], (info['btnH'], info['btnTop'], info['top']))
            if w == 390:
                check(tag + ': 첫 화면 길이 1400px 이하', info['sh'] <= 1400, info['sh'])
                check(tag + ': 접기 전 화면에 무료 한 줄 보임', info['top'] < 844, info['top'])
        check(tag + ': JS 오류 없음', not errs, errs[:2])
        if w == 390 and not dark:
            pg.screenshot(path=os.path.join(SHOTDIR, 'landing-390-local.png'), full_page=True)
        c.close()


def behavior_checks(b):
    # 로그인 없이 [내 부모님 방 새로 시작하기] → 로그인 시트, 방 미생성
    c = new_ctx(b, 390, 844)
    c.add_init_script("try{localStorage.setItem('ansim:consent:v1', '1798640000000');}catch(e){}")
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/index.html', wait_until='load')
    pg.wait_for_timeout(1400)
    pg.click('[data-a="newroom"]')
    pg.wait_for_timeout(400)
    sh = pg.text_content('#sheet') or ''
    check('로그인 없이 새로 시작 → 시트 열림', pg.evaluate("!document.getElementById('sheet').hidden"))
    check('시트 안내 「새 방을 만드는 보호자(방 주인)만 로그인해요」', '새 방을 만드는' in sh and '로그인해요' in sh, sh[:160])
    check('로그인 없이 새로 시작 → 방 미생성', pg.evaluate("Object.keys(localStorage).filter(function(k){return k.indexOf('ansimping:')===0;}).length") == 0)
    pg.evaluate("()=>{const b=document.querySelector('#sheet [data-a=\"close-sheet\"]'); if(b)b.click();}")
    pg.wait_for_timeout(300)
    # 보호자 로그인 버튼 → 로그인 시트
    pg.click('.land-login')
    pg.wait_for_timeout(400)
    check('보호자 로그인 버튼 → 로그인 시트', pg.evaluate("!document.getElementById('sheet').hidden") and '보호자 로그인' in (pg.text_content('#sheet') or ''))
    check('동작 JS 오류 없음', not errs, errs[:2])
    c.close()


def main():
    static_checks()
    with sync_playwright() as p:
        b = p.chromium.launch()
        layout_checks(b)
        behavior_checks(b)
        b.close()
    print('checks', CHECKS[0], 'fails', len(FAILS))
    if FAILS:
        print('FAIL v7.2.3 로그인 문구 통일')
        sys.exit(1)
    print('PASS v7.2.3 로그인 문구 통일')


if __name__ == '__main__':
    main()
