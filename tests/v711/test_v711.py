"""안심핑 v7.1.1 — 한 줄 후기 '내가 남긴 후기 · 확인 중' (이 기기에만 보이는 승인 전 미리보기)

왜: 후기를 보내면 승인 전까지 후기 벽에 흔적이 없어 '안 남은 것처럼' 보였습니다.
   → 보내기 성공 순간 localStorage `ansim:review:mine`에 {stars, content, role, at}을 저장하고,
     후기 벽 안에 '내가 남긴 후기 · 확인 중' 카드를 보여 줍니다(목록 로딩 중·빈 상태·오류일 때도).
     공개 목록(public_app_reviews)에 같은 글(별점 포함)이 올라오면 저장값을 지워 목록 카드로만 보입니다.

- Supabase 는 가로채서 흉내 냅니다(실제 DB에 쓰지 않음).

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \\
  python3 tests/v711/test_v711.py
"""
import http.server, socketserver, threading, json, os, sys
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KST = timezone(timedelta(hours=9))
NOW = datetime(2026, 12, 20, 10, 0, tzinfo=KST)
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

EMPTY = '아직 첫 후기를 기다리고 있어요. 써보신 분의 한 줄이 이 자리의 첫 번째가 됩니다.'
MINE = 'ansim:review:mine'
ROW = {
    'id': 'aaaaaaaa-1111-2222-3333-444444444444', 'app_id': 'ansim-ping', 'stars': 5,
    'content': '아침 약 챙기기가 쉬워졌어요', 'role': '부모님을 챙기는 자녀', 'display_month': '2026년 12월',
    'is_event': False, 'created_at': '2026-12-20T01:00:00+00:00'
}


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:400]))
        print('  FAIL', name, '|', str(detail)[:240])


def read(p):
    return open(os.path.join(ROOT, p), encoding='utf-8', errors='replace').read()


def new_ctx(b, state, w=390, h=844, mine=None, fail_post=False):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id='Asia/Seoul')
    # v7.1.3 첫 화면 후기가 접기(#lf-rv) 안으로 — 이 검사는 후기 벽 자체를 보므로 사람이 접기를 연 것처럼 펼쳐 둡니다
    c.add_init_script("""new MutationObserver(function () { var d = document.getElementById('lf-rv');
      if (d && !d.open && !d.getAttribute('data-t')) { d.setAttribute('data-t', '1'); d.open = true; } })
      .observe(document, { childList: true, subtree: true });""")
    if mine is not None:
        c.add_init_script("try { localStorage.setItem(%s, %s); } catch (e) {}" % (json.dumps(MINE), json.dumps(json.dumps(mine))))

    def handler(route):
        url = route.request.url
        if 'rest/v1/public_app_reviews' in url:
            if state.get('fail_get'):
                route.abort()
            else:
                route.fulfill(status=200, content_type='application/json', body=json.dumps(state.get('rows', []), ensure_ascii=False))
        elif '/rest/v1/app_reviews' in url and route.request.method == 'POST':
            try:
                state.setdefault('posted', []).append(json.loads(route.request.post_data or '{}'))
            except Exception:
                pass
            if fail_post:
                route.fulfill(status=400, content_type='application/json', body='{"message":"mock fail"}')
            else:
                route.fulfill(status=201, content_type='application/json', body='')
        else:
            route.abort()

    c.route('**supabase.co/**', handler)
    return c


def errwatch(pg):
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: errs.append('console: ' + m.text)
          if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    pg.on('dialog', lambda d: d.accept())
    return errs


def txt(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); return e ? e.innerText.replace(/\\s+/g,' ').trim() : ''; }", sel)


def wall_state(pg):
    return pg.evaluate("""() => {
      const cards = Array.from(document.querySelectorAll('#review-wall .rv-card'));
      const mine = document.getElementById('rvMineCard');
      let stored = null;
      try { stored = localStorage.getItem('ansim:review:mine'); } catch (e) {}
      return {
        n: cards.length,
        mineN: cards.filter(c => c.classList.contains('rv-card-mine')).length,
        mineText: mine ? mine.innerText.replace(/\\s+/g, ' ').trim() : '',
        mineBadge: mine ? ((mine.querySelector('.rv-mine-badge') || {}).textContent || '').trim() : '',
        minePending: mine ? ((mine.querySelector('.rv-pending') || {}).textContent || '').trim() : '',
        mineStars: mine ? ((mine.querySelector('.rv-stars') || {}).textContent || '') : '',
        mineLabel: mine ? ((mine.querySelector('.rv-stars') || {}).getAttribute('aria-label') || null) : null,
        empty: ((document.querySelector('#review-wall .rv-empty') || {}).textContent || '').trim(),
        wall: (document.getElementById('review-wall') || {}).innerText || '',
        stored: stored,
        who: !!document.querySelector('#review-wall .rv-who')
      };
    }""")


def send_review(pg, stars, text, role):
    pg.click('[data-a="review-open"]')
    pg.wait_for_timeout(350)
    pg.click('[data-a="rv-star"][data-v="%d"]' % stars)
    pg.wait_for_timeout(150)
    pg.fill('#rvText', text)
    pg.click('[data-a="rv-role"][data-v="%s"]' % role)
    pg.wait_for_timeout(150)
    pg.click('[data-a="rv-consent"][data-v="1"]')
    pg.wait_for_timeout(150)
    pg.click('[data-a="rv-send"]')
    pg.wait_for_timeout(600)


def main():
    # ================= 정적 검사 =================
    app = read('app.js')
    sw = read('sw.js')
    idx = read('index.html')
    pk = read('print-kit.html')
    css = read('style.css')
    rdm = read('README.md')
    check('app.js BUILD v7.2.0', "var BUILD = 'v7.2.0';" in app)
    check('app.js BUILD_AT 2026-12-26', "var BUILD_AT = '2026-12-26';" in app)
    check('sw.js CACHE ansim-v720-1', "var CACHE = 'ansim-v720-1';" in sw)
    check('sw.js 변경 이력에 v7.1.1', '- v7.1.1:' in sw)
    assets = sw[sw.index('var ASSETS = ['):sw.index('];', sw.index('var ASSETS = ['))]
    for f in ('./app.js?v=131', './style.css?v=131', './boot.js?v=131', './print-kit.js?v=131'):
        check('sw.js 자산 목록 ' + f, f in assets)
    check('index.html ?v=131', idx.count('?v=131') == 3 and '?v=124' not in idx, idx[:200])
    check('print-kit.html ?v=131', 'print-kit.js?v=131' in pk)
    check('README: v=131 · ansim-v720-1 · v7.1.2', 'v=131' in rdm and 'ansim-v720-1' in rdm and 'v7.1.2' in rdm)
    check('docs/V711_CHANGES.md 있음', os.path.exists(os.path.join(ROOT, 'docs/V711_CHANGES.md')))
    check('저장 키 ansim:review:mine', "var RV_MINE_KEY = 'ansim:review:mine';" in app)
    check('타임라인: 보내기 성공 자리에서 저장', 'rvMineSet({ stars: Number(s.stars), content: text, role: String(s.role), consent: s.consent === \'0\' ? \'0\' : \'1\', at: Date.now() })' in app)
    check('승인 목록에서 중복 제거', 'rvMineInList(mineNow, s.list)) rvMineDrop();' in app)
    check('CSS 중괄호 균형', css.count('{') == css.count('}'), (css.count('{'), css.count('}')))
    check('CSS: 내 카드 스타일', '.rv-card-mine{' in css and '.rv-mine-badge{' in css)
    check('기존 문구 유지', EMPTY in app)
    check('문법: app.js node --check 대용으로 함수 선언', 'function rvMineCardHtml(m)' in app and 'function rvMineGet()' in app)

    with sync_playwright() as p:
        b = p.chromium.launch()

        # ================= 1) 보내기 성공 → 저장 → 카드 → 새로고침 유지 =================
        state = {'rows': []}
        c = new_ctx(b, state)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        st0 = wall_state(pg)
        check('보내기 전: 빈 상태 문장만', st0['n'] == 0 and st0['empty'] == EMPTY, st0)
        check('보내기 전: 저장값 없음', st0['stored'] is None, st0['stored'])

        send_review(pg, 4, '아침 약 챙기기가 쉬워졌어요', '부모님을 챙기는 자녀')
        check('보내면 1건 저장 요청', len(state.get('posted', [])) == 1, state.get('posted'))
        stored = pg.evaluate("(k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }", MINE)
        check('성공하면 localStorage에 {stars, content, role, consent, at} 저장', isinstance(stored, dict) and stored.get('stars') == 4
              and stored.get('content') == '아침 약 챙기기가 쉬워졌어요' and stored.get('role') == '부모님을 챙기는 자녀'
              and stored.get('consent') == '1' and isinstance(stored.get('at'), (int, float)) and stored.get('at') > 0, stored)
        check('저장값은 다섯 칸(별점·한 줄·역할·공개 동의·시각)', sorted((stored or {}).keys()) == ['at', 'consent', 'content', 'role', 'stars'], stored)
        pg.click('[data-a="rv-done-close"]')
        pg.wait_for_timeout(300)

        st = wall_state(pg)
        check('시트를 닫으면 후기 벽에 내 카드 1장', st['mineN'] == 1 and st['n'] == 1, st)
        check('라벨: 내가 남긴 후기 · 확인 중', st['mineBadge'] == '내가 남긴 후기 · 확인 중', st['mineBadge'])
        check('안내: 확인 후 첫 화면에 올라가요', st['minePending'] == '확인 후 첫 화면에 올라가요', st['minePending'])
        check('별점 표기·낭독기 이름', st['mineStars'] == '★★★★☆' and st['mineLabel'] == '별점 5점 중 4점', st)
        check('한 줄·역할 표시', '아침 약 챙기기가 쉬워졌어요' in st['mineText'] and '부모님을 챙기는 자녀' in st['mineText'], st['mineText'])
        check('목록이 0건이어도 빈 상태 문장 유지', st['empty'] == EMPTY, st['empty'])
        check('내 카드가 빈 상태 문장보다 위', st['wall'].index('내가 남긴 후기') < st['wall'].index(EMPTY), st['wall'][:160])
        check('공개 후기가 없으면 확인 후 올라온 후기 표기 없음', st['who'] is False, st)
        check('JS 오류 없음', not errs, errs[:3])

        pg.reload(wait_until='load')
        pg.wait_for_timeout(1200)
        st_re = wall_state(pg)
        check('새로고침 뒤에도 내 카드·빈 상태 문장', st_re['mineN'] == 1 and '아침 약 챙기기가 쉬워졌어요' in st_re['mineText'] and st_re['empty'] == EMPTY, st_re)
        check('새로고침 뒤 JS 오류 없음', not errs, errs[:3])
        c.close()

        # ================= 2) 승인되어 공개 목록에 오면 저장값 삭제·중복 제거 =================
        state = {'rows': []}
        mine = {'stars': 5, 'content': '아침 약 챙기기가 쉬워졌어요', 'role': '부모님을 챙기는 자녀', 'at': 1766000000000}
        c = new_ctx(b, state, mine=mine)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        st = wall_state(pg)
        check('승인 전: 저장된 내 카드 1장', st['mineN'] == 1 and st['n'] == 1, st)

        state['rows'] = [ROW]   # 관리자가 승인 → 공개 뷰에 내 글
        pg.evaluate("() => { __ansim.App.rv.list = null; __ansim.render(); }")
        pg.wait_for_timeout(900)
        st = wall_state(pg)
        check('공개 목록에 같은 글(별점 포함)이 오면 저장값 삭제', st['stored'] is None, st['stored'])
        check('확인 중 카드 없이 목록 카드 1장만', st['mineN'] == 0 and st['n'] == 1, st)
        check('내용이 목록 카드로 보인다', '아침 약 챙기기가 쉬워졌어요' in st['wall'] and '내가 남긴 후기' not in st['wall'], st['wall'][:200])
        check('후기가 있으면 빈 상태 문장 없음·확인 후 올라온 후기 표기', st['empty'] == '' and st['who'] is True, st)
        check('JS 오류 없음', not errs, errs[:3])
        c.close()

        # ================= 3) 별점이 다르면 승인으로 보지 않는다 =================
        state = {'rows': [ROW]}   # 별점 5
        mine = {'stars': 4, 'content': '아침 약 챙기기가 쉬워졌어요', 'role': '부모님을 챙기는 자녀', 'at': 1766000000000}
        c = new_ctx(b, state, mine=mine)
        pg = c.new_page()
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        st = wall_state(pg)
        check('별점이 다르면 저장값 유지 + 내 카드·목록 카드', st['stored'] is not None and st['mineN'] == 1 and st['n'] == 2, st)
        c.close()

        # ================= 4) 다시 보내면 덮어쓰기·실패하면 저장하지 않음 =================
        state = {'rows': []}
        mine = {'stars': 3, 'content': '예전에 남긴 후기', 'role': '기타', 'at': 1}
        c = new_ctx(b, state, mine=mine)
        pg = c.new_page()
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        send_review(pg, 4, '다시 남긴 새 후기예요', '요양보호사·돌봄 담당')
        stored = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k) || 'null')", MINE)
        check('다시 보내면 새 값으로 덮어쓴다', isinstance(stored, dict) and stored.get('content') == '다시 남긴 새 후기예요'
              and stored.get('stars') == 4 and stored.get('role') == '요양보호사·돌봄 담당', stored)
        check('다시 보낸 값으로 카드도 바뀐다', '다시 남긴 새 후기예요' in pg.evaluate("() => (document.getElementById('rvMineCard') || {}).innerText || ''"))
        c.close()

        state = {'rows': []}
        c = new_ctx(b, state, fail_post=True)
        pg = c.new_page()
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        send_review(pg, 4, '실패하면 저장되면 안 돼요', '기타')
        st = wall_state(pg)
        check('보내기 실패 때는 저장하지 않는다', len(state.get('posted', [])) == 1 and st['stored'] is None and st['mineN'] == 0, st)
        check('실패 안내는 그대로', '보내지 못했어요' in txt(pg, '#sheet .sup-err'), txt(pg, '#sheet .sup-err'))
        c.close()

        # ================= 5) 로딩 중·오류일 때도 내 카드 =================
        state = {'rows': [], 'fail_get': True}
        mine = {'stars': 4, 'content': '저장된 내 후기', 'role': '스스로 기록', 'at': 1766000000000}
        c = new_ctx(b, state, mine=mine)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        st = wall_state(pg)
        check('목록을 못 불러와도 내 카드 1장', st['mineN'] == 1 and '저장된 내 후기' in st['mineText'], st)
        check('오류 안내(빈 상태 자리)는 그대로', '후기를 불러오지 못했어요' in st['empty'], st['empty'])
        check('다시 불러오기 버튼 그대로', pg.is_visible('[data-a="review-reload"]'))
        check('JS 오류 없음(네트워크 실패 제외)', not errs, errs[:3])

        # 로딩 중(list === null)에도 내 카드가 보인다 — 같은 틱에서 확인
        state['fail_get'] = False
        loading_txt = pg.evaluate("""() => {
          __ansim.App.rv.list = null; __ansim.App.rv.err = ''; __ansim.render();
          const w = document.getElementById('review-wall');
          return w ? w.innerText.replace(/\\s+/g, ' ').trim() : '';
        }""")
        check('로딩 중에도 내 카드 + 불러오는 중 문구', '내가 남긴 후기 · 확인 중' in loading_txt and '후기를 불러오는 중' in loading_txt, loading_txt[:200])
        pg.wait_for_timeout(900)
        c.close()

        # ================= 6) 390px 가로 넘침·대비·글씨 크기 =================
        state = {'rows': [ROW]}
        c = new_ctx(b, state, mine=mine)
        pg = c.new_page()
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        r = pg.evaluate("""() => {
          const ov = document.documentElement.scrollWidth - document.documentElement.clientWidth;
          const parse = c => { const m = (c || '').match(/rgba?\\(([^)]+)\\)/); if (!m) return null;
            const p = m[1].split(',').map(x => parseFloat(x.trim())); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
          const lum = o => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
            return 0.2126 * f(o.r) + 0.7152 * f(o.g) + 0.0722 * f(o.b); };
          const effBg = el => {
            const chain = []; let n = el;
            while (n && n !== document.documentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0.05) { chain.push(c); break; } n = n.parentElement; }
            if (!chain.length) chain.push({ r: 255, g: 255, b: 255, a: 1 });
            return chain[0];
          };
          const one = el => { if (!el) return null; const a = lum(parse(getComputedStyle(el).color)), bq = lum(effBg(el));
            return Math.round(((Math.max(a, bq) + 0.05) / (Math.min(a, bq) + 0.05)) * 100) / 100; };
          const mine = document.getElementById('rvMineCard');
          return {
            ov,
            badge: one(mine.querySelector('.rv-mine-badge')), pending: one(mine.querySelector('.rv-pending')),
            text: one(mine.querySelector('.rv-text')), role: one(mine.querySelector('.rv-role')),
            small: Array.from(mine.querySelectorAll('*')).filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 13.9).map(e => e.className)
          };
        }""")
        check('390px 가로 넘침 0', r['ov'] <= 0, r)
        check('내 카드 글씨 대비 4.5:1 이상', all(r[k] is not None and r[k] >= 4.5 for k in ('badge', 'pending', 'text', 'role')), r)
        check('내 카드 보조 글씨 14px 이상', r['small'] == [], r)
        c.close()

        b.close()

    srv.shutdown()
    print('\n결과: %d개 중 %d개 통과 · %d개 실패' % (CHECKS[0], CHECKS[0] - len(FAILS), len(FAILS)))
    for n, d in FAILS:
        print('  -', n, '|', d[:200])
    return 1 if FAILS else 0


if __name__ == '__main__':
    sys.exit(main())
