"""안심핑 v7.1.2 — 한 줄 후기 비공개 '전달완료' 배지 (공개 동의에 따라 내 카드 문구 분리)

왜: '아니요, 참고만 해주세요'(비공개)로 보낸 후기에도 이 기기 미리보기 카드가
   '내가 남긴 후기 · 확인 중' · '확인 후 첫 화면에 올라가요'로 보였습니다.
   → 보내기 성공 순간 localStorage `ansim:review:mine`에 consent('1'/'0')를 함께 저장하고,
     공개 동의 후기는 기존 그대로, 비공개 후기는 '내가 남긴 후기 · 전달완료' · '후기는 공개되지 않아요'로 보여 줍니다.
     consent 필드가 없는 예전 저장값은 공개 동의('1')로 취급합니다.

- Supabase 는 가로채서 흉내 냅니다(실제 DB에 쓰지 않음).

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \\
  python3 tests/v712/test_v712.py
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

EMPTY = '아직 첫 후기를 기다리고 있어요. 써보신 분의 한 줄이 이 자리의 첫 번째가 됩니다.'
MINE = 'ansim:review:mine'
PUB_BADGE = '내가 남긴 후기 · 확인 중'
PUB_PENDING = '확인 후 첫 화면에 올라가요'
PRIV_BADGE = '내가 남긴 후기 · 전달완료'
PRIV_PENDING = '후기는 공개되지 않아요'
ROW_PRIV = {
    'id': 'bbbbbbbb-1111-2222-3333-444444444444', 'app_id': 'ansim-ping', 'stars': 4,
    'content': '비공개로 남긴 후기예요', 'role': '스스로 기록', 'display_month': '2026년 12월',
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
        empty: ((document.querySelector('#review-wall .rv-empty') || {}).textContent || '').trim(),
        stored: stored
      };
    }""")


def send_review(pg, stars, text, role, consent):
    pg.click('[data-a="review-open"]')
    pg.wait_for_timeout(350)
    pg.click('[data-a="rv-star"][data-v="%d"]' % stars)
    pg.wait_for_timeout(150)
    pg.fill('#rvText', text)
    pg.click('[data-a="rv-role"][data-v="%s"]' % role)
    pg.wait_for_timeout(150)
    pg.click('[data-a="rv-consent"][data-v="%s"]' % consent)
    pg.wait_for_timeout(150)
    pg.click('[data-a="rv-send"]')
    pg.wait_for_timeout(600)


def stored_of(pg):
    return pg.evaluate("(k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }", MINE)


def main():
    # ================= 정적 검사 =================
    app = read('app.js')
    sw = read('sw.js')
    idx = read('index.html')
    pk = read('print-kit.html')
    css = read('style.css')
    rdm = read('README.md')
    check('app.js BUILD v7.1.3', "var BUILD = 'v7.1.3';" in app)
    check('app.js BUILD_AT 2026-12-21', "var BUILD_AT = '2026-12-21';" in app)
    check('sw.js CACHE ansim-v713-1', "var CACHE = 'ansim-v713-1';" in sw)
    check('sw.js 변경 이력에 v7.1.2', '- v7.1.2:' in sw)
    assets = sw[sw.index('var ASSETS = ['):sw.index('];', sw.index('var ASSETS = ['))]
    for f in ('./app.js?v=127', './style.css?v=127', './boot.js?v=127', './print-kit.js?v=127'):
        check('sw.js 자산 목록 ' + f, f in assets)
    check('index.html ?v=127', idx.count('?v=127') == 3 and '?v=125' not in idx, idx[:200])
    check('print-kit.html ?v=127', 'print-kit.js?v=127' in pk)
    check('README: v=127 · ansim-v713-1 · v7.1.2', 'v=127' in rdm and 'ansim-v713-1' in rdm and 'v7.1.2' in rdm)
    check('docs/V712_CHANGES.md 있음', os.path.exists(os.path.join(ROOT, 'docs/V712_CHANGES.md')))
    check('저장 키 ansim:review:mine', "var RV_MINE_KEY = 'ansim:review:mine';" in app)
    check('보내기 성공 자리에서 공개 동의 함께 저장',
          "rvMineSet({ stars: Number(s.stars), content: text, role: String(s.role), consent: s.consent === '0' ? '0' : '1', at: Date.now() })" in app)
    check('읽을 때 consent 없음 → 공개 동의(하위 호환)',
          "m.consent === '0' || m.consent === 0 || m.consent === false || m.publicConsent === false" in app)
    check('공개 동의 후기만 승인 중복 제거', "mineNow.consent === '1' && rvMineInList(mineNow, s.list)) rvMineDrop();" in app)
    check('rvMineCardHtml: 공개·비공개 문구 분리',
          "내가 남긴 후기 · 전달완료" in app and "후기는 공개되지 않아요" in app
          and "내가 남긴 후기 · 확인 중" in app and "확인 후 첫 화면에 올라가요" in app)
    check('CSS 중괄호 균형', css.count('{') == css.count('}'), (css.count('{'), css.count('}')))
    check('CSS: 내 카드 스타일', '.rv-card-mine{' in css and '.rv-mine-badge{' in css)

    with sync_playwright() as p:
        b = p.chromium.launch()

        # ================= 1) 공개 동의('1') — 기존 그대로 =================
        state = {'rows': []}
        c = new_ctx(b, state)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        send_review(pg, 4, '아침 약 챙기기가 쉬워졌어요', '부모님을 챙기는 자녀', '1')
        posted = state.get('posted', [])
        check('공개: 1건 저장 요청 · consent_public true', len(posted) == 1 and posted[0].get('consent_public') is True, posted)
        stored = stored_of(pg)
        check('공개: 저장값 consent = 1 · 다섯 칸',
              isinstance(stored, dict) and stored.get('consent') == '1'
              and sorted(stored.keys()) == ['at', 'consent', 'content', 'role', 'stars'], stored)
        pg.click('[data-a="rv-done-close"]')
        pg.wait_for_timeout(300)
        st = wall_state(pg)
        check('공개: 배지 · 안내는 기존 그대로', st['mineN'] == 1 and st['mineBadge'] == PUB_BADGE and st['minePending'] == PUB_PENDING, st)
        check('공개: JS 오류 없음', not errs, errs[:3])
        c.close()

        # ================= 2) 비공개('0') — 전달완료 · 공개되지 않아요 =================
        state = {'rows': []}
        c = new_ctx(b, state)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        send_review(pg, 4, '비공개로 남긴 후기예요', '스스로 기록', '0')
        posted = state.get('posted', [])
        check('비공개: 1건 저장 요청 · consent_public false', len(posted) == 1 and posted[0].get('consent_public') is False, posted)
        stored = stored_of(pg)
        check('비공개: 저장값 consent = 0 · 다섯 칸',
              isinstance(stored, dict) and stored.get('consent') == '0'
              and sorted(stored.keys()) == ['at', 'consent', 'content', 'role', 'stars'], stored)
        pg.click('[data-a="rv-done-close"]')
        pg.wait_for_timeout(300)
        st = wall_state(pg)
        check('비공개: 후기 벽에 내 카드 1장', st['mineN'] == 1 and st['n'] == 1, st)
        check('비공개: 배지 = 내가 남긴 후기 · 전달완료', st['mineBadge'] == PRIV_BADGE, st['mineBadge'])
        check('비공개: 안내 = 후기는 공개되지 않아요', st['minePending'] == PRIV_PENDING, st['minePending'])
        check('비공개: 한 줄·역할·별점 표시', '비공개로 남긴 후기예요' in st['mineText'] and '스스로 기록' in st['mineText'] and st['mineStars'] == '★★★★☆', st)
        check('비공개: 목록이 0건이어도 빈 상태 문장 유지', st['empty'] == EMPTY, st['empty'])
        check('비공개: JS 오류 없음', not errs, errs[:3])

        # 새로고침 뒤에도 유지 + 공개 목록에 같은 글이 올라와도 비공개 카드는 지우지 않는다
        state['rows'] = [ROW_PRIV]
        pg.reload(wait_until='load')
        pg.wait_for_timeout(1200)
        st = wall_state(pg)
        check('비공개: 새로고침 뒤에도 저장값 · 전달완료 카드 유지',
              st['stored'] is not None and st['mineN'] == 1 and st['mineBadge'] == PRIV_BADGE and st['minePending'] == PRIV_PENDING, st)
        check('비공개: 공개 목록에 같은 글이 있어도 저장값을 지우지 않는다', stored_of(pg) is not None and stored_of(pg).get('consent') == '0', stored_of(pg))
        check('비공개: 목록 카드와 내 카드가 함께 보인다', st['n'] == 2, st)
        check('비공개: 새로고침 뒤 JS 오류 없음', not errs, errs[:3])

        # 390px 가로 넘침 · 대비 · 글씨 크기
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
        check('내 카드 보조 글씨 14px 이상', r['small'] == [], r['small'])
        c.close()

        # ================= 3) 예전 저장값(consent 없음) → 공개 동의로 취급 =================
        state = {'rows': []}
        mine = {'stars': 5, 'content': '예전에 저장된 내 후기', 'role': '부모님을 챙기는 자녀', 'at': 1766000000000}
        c = new_ctx(b, state, mine=mine)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        st = wall_state(pg)
        check('예전 저장값(필드 없음): 공개 동의로 취급 → 확인 중 문구',
              st['mineN'] == 1 and st['mineBadge'] == PUB_BADGE and st['minePending'] == PUB_PENDING, st)
        check('예전 저장값: JS 오류 없음', not errs, errs[:3])
        c.close()

        # publicConsent: false 형태로 저장된 값도 비공개로 읽는다
        state = {'rows': []}
        mine = {'stars': 4, 'content': '공개 동의 거짓으로 저장된 후기', 'role': '기타', 'at': 1766000000000, 'publicConsent': False}
        c = new_ctx(b, state, mine=mine)
        pg = c.new_page()
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        st = wall_state(pg)
        check('publicConsent:false 저장값도 비공개 → 전달완료 문구',
              st['mineN'] == 1 and st['mineBadge'] == PRIV_BADGE and st['minePending'] == PRIV_PENDING, st)
        c.close()

        # ================= 4) 비공개로 다시 보내면 공개 → 비공개로 덮어쓰기 =================
        state = {'rows': []}
        mine = {'stars': 4, 'content': '아침 약 챙기기가 쉬워졌어요', 'role': '기타', 'at': 1, 'consent': '1'}
        c = new_ctx(b, state, mine=mine)
        pg = c.new_page()
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        check('공개 저장값으로 시작: 확인 중 문구', wall_state(pg)['mineBadge'] == PUB_BADGE, wall_state(pg))
        send_review(pg, 3, '이번엔 참고만 해주세요', '기타', '0')
        stored = stored_of(pg)
        check('다시 보낸 비공개 값으로 덮어쓴다', isinstance(stored, dict) and stored.get('consent') == '0' and stored.get('content') == '이번엔 참고만 해주세요' and stored.get('stars') == 3, stored)
        check('카드도 전달완료 문구로 바뀐다', wall_state(pg)['mineBadge'] == PRIV_BADGE and wall_state(pg)['minePending'] == PRIV_PENDING, wall_state(pg))
        c.close()

        b.close()

    srv.shutdown()
    print('\n결과: %d개 중 %d개 통과 · %d개 실패' % (CHECKS[0], CHECKS[0] - len(FAILS), len(FAILS)))
    for n, d in FAILS:
        print('  -', n, '|', d[:200])
    return 1 if FAILS else 0


if __name__ == '__main__':
    sys.exit(main())
