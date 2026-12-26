"""안심핑 v7.0.6 — 한 줄 후기 벽 · 후기 모달 · 성공 순간 1회 부탁 검증

- Supabase 는 가로채서 흉내 냅니다(실제 DB에 쓰지 않음).
    · public_app_reviews (GET)  → 미리 정한 후기 목록
    · app_reviews (POST)        → 201, 보낸 내용을 잡아서 검사
- 가짜 후기·가짜 숫자가 화면에 나오지 않는지(0건이면 정직한 빈 상태)도 함께 봅니다.

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
  python3 tests/v706/test_v706.py
"""
import http.server, socketserver, threading, json, os, sys
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KST = timezone(timedelta(hours=9))
NOW = datetime(2026, 12, 15, 10, 0, tzinfo=KST)
FAIL_DETAILS = []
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

ROW = {
    'id': 'aaaaaaaa-1111-2222-3333-444444444444',
    'app_id': 'ansim-ping',
    'stars': 5,
    'content': '아침 약 챙기는 일이 훨씬 쉬워졌어요',
    'role': '부모님을 챙기는 자녀',
    'display_month': '2026년 12월',
    'is_event': False,
    'created_at': '2026-12-14T01:00:00+00:00'
}
ROWS = [
    ROW,
    dict(ROW, id='bbbbbbbb-1111-2222-3333-444444444444', stars=4, content='요양보호사가 한 번에 기록해서 편해요',
         role='요양보호사·돌봄 담당', display_month='2026년 11월', is_event=True,
         created_at='2026-12-13T01:00:00+00:00'),
    dict(ROW, id='cccccccc-1111-2222-3333-444444444444', stars=3, content='저는 혼자 쓰는데도 어렵지 않았어요',
         role='스스로 기록', display_month='2026년 11월', created_at='2026-12-12T01:00:00+00:00'),
    dict(ROW, id='dddddddd-1111-2222-3333-444444444444', stars=5, content='네 번째 후기 — 화면에는 안 나와야 함',
         created_at='2026-12-11T01:00:00+00:00'),
]


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAIL_DETAILS.append((name, str(detail)[:400]))
        print('  FAIL', name, '|', str(detail)[:240])


def new_ctx(b, reviews=None, posted=None, w=390, h=844):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id='Asia/Seoul')
    # v7.1.3 첫 화면 후기가 접기(#lf-rv) 안으로 — 이 검사는 후기 벽 자체를 보므로 사람이 접기를 연 것처럼 펼쳐 둡니다
    c.add_init_script("""new MutationObserver(function () { var d = document.getElementById('lf-rv');
      if (d && !d.open && !d.getAttribute('data-t')) { d.setAttribute('data-t', '1'); d.open = true; } })
      .observe(document, { childList: true, subtree: true });""")
    rows = [] if reviews is None else reviews

    def handler(route):
        url = route.request.url
        if 'rest/v1/public_app_reviews' in url:
            route.fulfill(status=200, content_type='application/json', body=json.dumps(rows, ensure_ascii=False))
        elif '/rest/v1/app_reviews' in url and route.request.method == 'POST':
            if posted is not None:
                try:
                    posted.append(json.loads(route.request.post_data or '{}'))
                except Exception:
                    posted.append({'__bad__': route.request.post_data})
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


def ms(dt):
    return int(dt.timestamp() * 1000)


def ratio_js(sel):
    return """() => {
      const el = document.querySelector(%s);
      if (!el) return null;
      const parse = c => { const m = (c||'').match(/rgba?\\(([^)]+)\\)/); if (!m) return null;
        const p = m[1].split(',').map(x => parseFloat(x.trim())); return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1}; };
      const lum = c => { const f = v => { v/=255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); };
        return 0.2126*f(c.r) + 0.7152*f(c.g) + 0.0722*f(c.b); };
      let bgEl = el, bg = null;
      while (bgEl && bgEl.nodeType === 1) { const c = parse(getComputedStyle(bgEl).backgroundColor); if (c && c.a > 0.05) { bg = c; break; } bgEl = bgEl.parentElement; }
      bg = bg || {r:255,g:255,b:255,a:1};
      const fg = parse(getComputedStyle(el).color) || {r:0,g:0,b:0,a:1};
      const L1 = lum(fg), L2 = lum(bg);
      return { ratio: Math.round(((Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05))*100)/100,
               fg: getComputedStyle(el).color, bg: 'rgb(' + [bg.r,bg.g,bg.b].join(',') + ')',
               fs: parseFloat(getComputedStyle(el).fontSize) };
    }""" % json.dumps(sel)


def overflow(pg):
    return pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")


def small_fonts(pg, sel):
    return pg.evaluate("""(s) => Array.from(document.querySelectorAll(s))
        .filter(el => el.offsetParent).map(el => parseFloat(getComputedStyle(el).fontSize)).filter(f => f < 13.9)""", sel)


def room_of(pg):
    try:
        return pg.evaluate("() => window.__ansim.Sync.room")
    except Exception:
        return ''


def sheet_open(pg):
    return pg.evaluate("() => !document.getElementById('sheet').hidden")


def txt(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); return e ? e.innerText.replace(/\\s+/g,' ').trim() : ''; }", sel)


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()

        # ================= 1) 첫 화면 후기 벽 — 후기 0건(정직한 빈 상태) =================
        c = new_ctx(b, reviews=[])
        pg = c.new_page()
        errs = errwatch(pg)
        pg.clock.install(time=NOW)
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)

        check('후기 벽(#review-wall)이 첫 화면에 있다', pg.is_visible('#review-wall'))
        check('0건이면 정직한 빈 상태 문장', EMPTY in txt(pg, '.rv-empty'), txt(pg, '.rv-empty'))
        check('[한 줄 후기 남기기 (30초)] 버튼', txt(pg, '[data-a="review-open"]') == '한 줄 후기 남기기 (30초)',
              txt(pg, '[data-a="review-open"]'))
        check('빈 상태에 가짜 후기 카드 0장', pg.evaluate("() => document.querySelectorAll('.rv-card').length") == 0)
        body = txt(pg, '#app')
        check('가짜 이용자 수·별점 평균을 쓰지 않는다',
              ('명이 남겼' not in body) and ('평균' not in body) and ('후기 1,' not in body) and ('4.9' not in body), body[:200])
        check('후기 벽은 화면 맨 아래(안내 링크 위)', pg.evaluate("""() => {
            const w = document.querySelector('#review-wall'), n = document.querySelector('.land-links'), v = document.querySelector('.land-ver');
            if (!w || !n || !v) return false;
            return w.getBoundingClientRect().top < n.getBoundingClientRect().top && n.getBoundingClientRect().top < v.getBoundingClientRect().top;
        }"""))
        check('첫 화면 JS 오류 없음', not errs, errs[:3])

        # ================= 2) 후기 모달 — 입력·검증·전송 =================
        posted = []
        pg2_ctx = new_ctx(b, reviews=[], posted=posted)
        pg2 = pg2_ctx.new_page()
        errs2 = errwatch(pg2)
        pg2.clock.install(time=NOW)
        pg2.goto(BASE + '/index.html', wait_until='load')
        pg2.wait_for_timeout(1000)
        pg2.click('[data-a="review-open"]')
        pg2.wait_for_timeout(400)
        check('후기 모달이 열린다', sheet_open(pg2) and pg2.is_visible('#sheet .rv-sheet'))
        check('별점 버튼 5개', pg2.evaluate("() => document.querySelectorAll('[data-a=\"rv-star\"]').length") == 5)
        check('한 줄 후기 입력칸(160자)', pg2.get_attribute('#rvText', 'maxlength') == '160')
        check('역할 4가지(안심핑)', pg2.evaluate("() => Array.from(document.querySelectorAll('[data-a=\"rv-role\"]')).map(b=>b.innerText.trim())")
              == ['부모님을 챙기는 자녀', '요양보호사·돌봄 담당', '스스로 기록', '기타'],
              pg2.evaluate("() => Array.from(document.querySelectorAll('[data-a=\"rv-role\"]')).map(b=>b.innerText.trim())"))
        check('공개 동의 2지선다', pg2.evaluate("() => Array.from(document.querySelectorAll('[data-a=\"rv-consent\"]')).map(b=>b.innerText.trim())")
              == ['네, 공개해도 돼요', '아니요, 참고만 해주세요'])
        check('아쉬운 점(비공개) 칸', pg2.is_visible('#rvNote'))
        check('처음엔 공개 동의가 골라져 있지 않다(직접 고르기)',
              pg2.evaluate("() => document.querySelectorAll('[data-a=\"rv-consent\"].on').length") == 0)

        pg2.click('[data-a="rv-send"]')
        pg2.wait_for_timeout(300)
        check('별점 없이 보내면 막고 안내', '별점' in txt(pg2, '#sheet .sup-err'), txt(pg2, '#sheet .sup-err'))
        check('막혔을 때는 전송 0건', len(posted) == 0, posted)

        pg2.click('[data-a="rv-star"][data-v="4"]')
        pg2.wait_for_timeout(200)
        check('별 4개를 고르면 4개가 켜진다', pg2.evaluate("() => document.querySelectorAll('[data-a=\"rv-star\"].on').length") == 4)
        pg2.fill('#rvText', '아침 약 챙기기가 쉬워졌어요')
        pg2.click('[data-a="rv-role"]', position={'x': 5, 'y': 5}) if False else None
        pg2.click('[data-a="rv-role"][data-v="부모님을 챙기는 자녀"]')
        pg2.wait_for_timeout(200)
        pg2.click('[data-a="rv-send"]')
        pg2.wait_for_timeout(300)
        check('공개 여부를 안 고르면 막고 안내', '공개' in txt(pg2, '#sheet .sup-err'), txt(pg2, '#sheet .sup-err'))
        check('그때도 전송 0건', len(posted) == 0)

        pg2.click('[data-a="rv-consent"][data-v="1"]')
        pg2.wait_for_timeout(200)
        pg2.fill('#rvNote', '알림 시간을 더 세밀하게')
        pg2.click('[data-a="rv-send"]')
        pg2.wait_for_timeout(600)
        check('보내면 1건 저장 요청', len(posted) == 1, posted)
        if posted:
            d = posted[0]
            check('보낸 값: app_id', d.get('app_id') == 'ansim-ping', d.get('app_id'))
            check('보낸 값: 별점 4', d.get('stars') == 4, d.get('stars'))
            check('보낸 값: 한 줄 후기', d.get('content') == '아침 약 챙기기가 쉬워졌어요', d.get('content'))
            check('보낸 값: 역할', d.get('role') == '부모님을 챙기는 자녀', d.get('role'))
            check('보낸 값: 공개 동의 true', d.get('consent_public') is True, d.get('consent_public'))
            check('보낸 값: 아쉬운 점(비공개)', d.get('improvement_note') == '알림 시간을 더 세밀하게', d.get('improvement_note'))
            check('보낸 값: 승인·이벤트는 스스로 켜지 않는다', d.get('approved') is False and d.get('is_event') is False, d)
        check('보낸 뒤 안내 문구', '소중한 한 줄 고맙습니다' in txt(pg2, '#sheet .rv-done'), txt(pg2, '#sheet .rv-done'))
        check('보낸 뒤 이 기기 기억(다시 안 물음)', pg2.evaluate("() => localStorage.getItem('ansim:review:done')") == '1')
        pg2.click('[data-a="rv-done-close"]')
        pg2.wait_for_timeout(300)
        check('안내 뒤 [닫기]로 닫힌다', not sheet_open(pg2))
        mine_card = pg2.evaluate("""() => {
            const cards = Array.from(document.querySelectorAll('.rv-card'));
            return { n: cards.length, mine: cards.filter(c => c.classList.contains('rv-card-mine')).length,
                     text: (document.getElementById('rvMineCard') || {}).innerText || '' };
        }""")
        # v7.1.1: 보낸 뒤에는 공개 목록 카드 대신 이 기기에만 보이는 '확인 중' 미리보기 카드 1장
        check('보낸 뒤 내 기기에만 \'내가 남긴 후기 · 확인 중\' 카드',
              mine_card['n'] == 1 and mine_card['mine'] == 1
              and '내가 남긴 후기 · 확인 중' in mine_card['text'] and '아침 약 챙기기가 쉬워졌어요' in mine_card['text'], mine_card)
        check('후기 화면 JS 오류 없음', not errs2, errs2[:3])

        # ================= 3) 후기 3장 — 카드·이벤트 표기·최대 3장 =================
        c3 = new_ctx(b, reviews=ROWS)
        pg3 = c3.new_page()
        errs3 = errwatch(pg3)
        pg3.clock.install(time=NOW)
        pg3.goto(BASE + '/index.html', wait_until='load')
        pg3.wait_for_timeout(1200)
        check('후기 카드 최대 3장(4건 보내도 3장)', pg3.evaluate("() => document.querySelectorAll('.rv-card').length") == 3,
              pg3.evaluate("() => document.querySelectorAll('.rv-card').length"))
        check('첫 카드 내용', '아침 약 챙기는 일이 훨씬 쉬워졌어요' in txt(pg3, '.rv-card'))
        check('네 번째 후기는 화면에 없다', '네 번째 후기' not in txt(pg3, '#review-wall'))
        check('별점은 채워진 별·빈 별로 보인다', txt(pg3, '.rv-card .rv-stars') == '★★★★★', txt(pg3, '.rv-card .rv-stars'))
        check('별점을 읽을 수 있게 이름표', pg3.get_attribute('.rv-card .rv-stars', 'aria-label') == '별점 5점 중 5점',
              pg3.get_attribute('.rv-card .rv-stars', 'aria-label'))
        check('별 4개 카드 표시', '★★★★☆' in pg3.evaluate("() => Array.from(document.querySelectorAll('.rv-card .rv-stars')).map(e=>e.textContent).join('|')"))
        check('보상이 있으면 [이벤트 참여 후기] 표기', pg3.evaluate("() => document.querySelectorAll('.rv-event').length") == 1,
              pg3.evaluate("() => document.querySelectorAll('.rv-event').length"))
        check('이벤트 표기는 이벤트 카드에만', '이벤트 참여 후기' in txt(pg3, '.rv-event'))
        check('역할·월 표시', '부모님을 챙기는 자녀' in txt(pg3, '#review-wall') and '2026년 12월' in txt(pg3, '#review-wall'))
        check('후기 3장일 때도 남기기 버튼', pg3.is_visible('[data-a="review-open"]'))
        rc = pg3.evaluate(ratio_js('.rv-text'))
        check('후기 글씨 대비 4.5:1 이상', rc and rc['ratio'] >= 4.5, rc)
        check('후기 벽 글씨 14px 이상', not small_fonts(pg3, '#review-wall *'), small_fonts(pg3, '#review-wall *'))

        # ================= 4) 성공 순간 1회 부탁 (첫 복약 기록 직후) =================
        def make_room_ctx(mode='caregiver'):
            cc = new_ctx(b, reviews=[])
            # v7.2 새 방은 보호자 로그인 필수 — 동의·로그인을 미리 둔 기기로 새 방을 만든다
            cc.add_init_script(script="try{localStorage.setItem('ansim:consent:v1',String(Date.now()));"
                              "localStorage.setItem('ansim:auth',JSON.stringify({access_token:'at-qa',refresh_token:'rt-qa',"
                              "expires_at:Math.floor(Date.now()/1000)+7200,user:{id:'u-qa',email:'qa@example.com',provider:'email'}}));}catch(e){}")
            pp = cc.new_page()
            ee = errwatch(pp)
            pp.clock.install(time=NOW)
            pp.goto(BASE + '/index.html', wait_until='load')
            pp.wait_for_timeout(600)
            pp.click('[data-a="newroom"]')
            pp.wait_for_timeout(1800)
            rm = room_of(pp)
            if pp.is_visible('[data-a="wiz-skip"]'):
                pp.click('[data-a="wiz-skip"]')
                pp.wait_for_timeout(400)
            tok = pp.evaluate("() => ((window.__ansim.App.st||{}).cfg||{}).tokens ? window.__ansim.App.st.cfg.tokens.c : ''")
            if mode == 'caregiver' and tok:
                pp.goto(BASE + '/index.html?room=' + rm + '&mode=caregiver&k=' + tok, wait_until='load')
                pp.wait_for_timeout(1500)
            return cc, pp, ee, rm

        c4, pg4, errs4, room = make_room_ctx('caregiver')
        check('시험용 방 + 요양보호사 화면', bool(room) and pg4.evaluate("() => window.__ansim.App.mode") == 'caregiver', room)
        check('기록 전에는 후기 부탁이 없다', pg4.evaluate("() => !document.getElementById('rvAsk')"))
        check('복약 칸 버튼이 보인다', pg4.is_visible('[data-a="slot"][data-v="am"]'))
        pg4.click('[data-a="slot"][data-v="am"]')
        pg4.wait_for_timeout(800)
        check('첫 복약 확인 직후 한 줄 후기 부탁이 뜬다', pg4.is_visible('#rvAsk'))
        check('부탁 문구는 복약 확인이 기록됐어요', '복약 확인이 기록됐어요' in txt(pg4, '#rvAsk'), txt(pg4, '#rvAsk'))
        check('부탁에 [한 줄 남기기]·[나중에] 두 버튼',
              pg4.is_visible('[data-a="rv-ask-go"]') and pg4.is_visible('[data-a="rv-ask-close"]'))
        ra = pg4.evaluate(ratio_js('.rv-ask-t b'))
        check('부탁 문구 대비 4.5:1 이상', ra and ra['ratio'] >= 4.5, ra)
        pg4.click('[data-a="rv-ask-close"]')
        pg4.wait_for_timeout(300)
        check('[나중에]를 누르면 사라진다', pg4.evaluate("() => !document.getElementById('rvAsk')"))
        check('닫으면 이 기기에 기억', pg4.evaluate("() => localStorage.getItem('ansim:review:ask')") == '1')
        pg4.click('[data-a="slot"][data-v="lunch"]')
        pg4.wait_for_timeout(700)
        sn = pg4.evaluate("() => { const b=document.querySelector('.snack button'); if (b) { b.click(); return 'clicked'; } return 'none'; }")
        pg4.wait_for_timeout(600)
        check('닫은 뒤에는 다시 묻지 않는다', pg4.evaluate("() => !document.getElementById('rvAsk')"))
        pg4.reload(wait_until='load')
        pg4.wait_for_timeout(1500)
        check('새로 고쳐도 다시 묻지 않는다', pg4.evaluate("() => !document.getElementById('rvAsk')"))
        check('복약 기록은 그대로', pg4.evaluate("() => document.querySelectorAll('.dose.done').length") >= 1,
              pg4.evaluate("() => document.querySelectorAll('.dose.done').length"))
        check('성공 순간 흐름 JS 오류 없음', not errs4, errs4[:3])

        # 부탁 → [한 줄 남기기] → 후기 모달
        c6, pg6, errs6, room6 = make_room_ctx('caregiver')
        pg6.click('[data-a="slot"][data-v="am"]')
        pg6.wait_for_timeout(800)
        check('두 번째 방에서도 첫 기록에 부탁', pg6.is_visible('#rvAsk'))
        pg6.click('[data-a="rv-ask-go"]')
        pg6.wait_for_timeout(500)
        check('[한 줄 남기기]를 누르면 후기 모달이 열린다', sheet_open(pg6) and pg6.is_visible('#sheet .rv-sheet'))
        check('부탁 띠는 사라지고 다시 안 뜨게 기억',
              pg6.evaluate("() => !document.getElementById('rvAsk')") and pg6.evaluate("() => localStorage.getItem('ansim:review:ask')") == '1')
        check('부탁→모달 흐름 JS 오류 없음', not errs6, errs6[:3])

        # ================= 5) 작은 화면(360) 레이아웃 =================
        c5 = new_ctx(b, reviews=ROWS, w=360, h=780)
        pg5 = c5.new_page()
        errs5 = errwatch(pg5)
        pg5.clock.install(time=NOW)
        pg5.goto(BASE + '/index.html', wait_until='load')
        pg5.wait_for_timeout(1200)
        check('360px 첫 화면 가로 넘침 0', overflow(pg5) == 0, overflow(pg5))
        pg5.click('[data-a="review-open"]')
        pg5.wait_for_timeout(400)
        check('360px 후기 모달 가로 넘침 0', overflow(pg5) == 0, overflow(pg5))
        check('모달에서 누를 것 44px 이상', pg5.evaluate("""() => Array.from(document.querySelectorAll('#sheet .rv-sheet button'))
            .filter(b => b.offsetParent)
            .every(b => b.getBoundingClientRect().height >= 43.5)"""),
              pg5.evaluate("() => Array.from(document.querySelectorAll('#sheet .rv-sheet button')).map(b=>[b.innerText.trim(), Math.round(b.getBoundingClientRect().height)])"))
        check('360px 후기 화면 JS 오류 없음', not errs5, errs5[:3])

        b.close()

    print('\n결과: %d개 중 %d개 통과 · %d개 실패' % (CHECKS[0], CHECKS[0] - len(FAIL_DETAILS), len(FAIL_DETAILS)))
    for n, d in FAIL_DETAILS:
        print('  -', n, '|', d)
    return 1 if FAIL_DETAILS else 0


if __name__ == '__main__':
    sys.exit(main())
