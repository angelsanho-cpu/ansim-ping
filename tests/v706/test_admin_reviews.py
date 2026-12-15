"""안심핑 v7.0.6 관리자 화면 — '⭐ 한 줄 후기 승인' 탭 검사

비밀번호는 모르므로 RPC 응답을 흉내 내어 화면·동작만 확인합니다(실제 DB에 쓰지 않음).
  · 로그인(support_admin_login) → 입장권
  · review_admin_list → 미승인 2건 · 승인 1건(이벤트 표시)
  · review_admin_update → 보낸 값(승인/숨김·이벤트)을 잡아서 확인

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
  python3 tests/v706/test_admin_reviews.py
"""
import http.server, socketserver, threading, json, os, sys
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CHECKS = [0]
FAILS = []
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

ROWS = [
    {'id': 'r1', 'app': 'ansim-ping', 'stars': 5, 'content': '아침 약 챙기기가 쉬워졌어요', 'role': '부모님을 챙기는 자녀',
     'month': '2026년 12월', 'consent': True, 'note': '알림 시간을 더 세밀하게', 'isEvent': False, 'approved': False,
     'at': 1765760000000},
    {'id': 'r2', 'app': 'jaksim301', 'stars': 4, 'content': '부모 확인 도장이 좋아요', 'role': '초등 자녀 부모',
     'month': '2026년 12월', 'consent': False, 'note': None, 'isEvent': False, 'approved': False, 'at': 1765750000000},
    {'id': 'r3', 'app': 'travel-console', 'stars': 5, 'content': '여행 콘솔 후기', 'role': '기타',
     'month': '2026년 11월', 'consent': True, 'note': None, 'isEvent': True, 'approved': True, 'at': 1765740000000},
]


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:300]))
        print('  FAIL', name, '|', str(detail)[:200])


def main():
    updates = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 1100, 'height': 900})
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)

        def handler(route):
            url = route.request.url
            if 'rpc/support_admin_login' in url:
                route.fulfill(status=200, content_type='application/json', body=json.dumps({'token': 'a' * 64, 'exp': 0}))
            elif 'rpc/review_admin_list' in url:
                route.fulfill(status=200, content_type='application/json', body=json.dumps(ROWS, ensure_ascii=False))
            elif 'rpc/review_admin_update' in url:
                try:
                    updates.append(json.loads(route.request.post_data or '{}'))
                except Exception:
                    updates.append({'__bad__': route.request.post_data})
                route.fulfill(status=200, content_type='application/json', body='true')
            elif 'rpc/support_admin_list2' in url:
                route.fulfill(status=200, content_type='application/json', body='[]')
            else:
                route.fulfill(status=200, content_type='application/json', body='[]')

        ctx.route('**dvguhjohruxjlynysams.supabase.co/**', handler)

        pg.goto(BASE + '/admin.html', wait_until='load')
        pg.wait_for_timeout(500)
        check('로그인 화면이 먼저 나온다', pg.is_visible('#pw'))
        pg.fill('#pw', 'test-password-123')
        pg.click('#loginBtn')
        pg.wait_for_timeout(800)
        check('로그인하면 관리자 화면', pg.is_visible('[data-view="tickets"]') and pg.is_visible('[data-view="reviews"]'))
        check('탭 두 개: 1:1 문의 · 한 줄 후기 승인',
              '1:1 문의' in pg.inner_text('[data-view="tickets"]') and '한 줄 후기 승인' in pg.inner_text('[data-view="reviews"]'))
        check('처음엔 문의 탭', 'true' == pg.get_attribute('[data-view="tickets"]', 'aria-selected'))

        pg.click('[data-view="reviews"]')
        pg.wait_for_timeout(900)
        check('후기 탭이 열린다', 'true' == pg.get_attribute('[data-view="reviews"]', 'aria-selected'))
        cards = pg.evaluate("() => document.querySelectorAll('.rv-item').length")
        check('미승인 후기 2건만 먼저 보인다', cards == 2, cards)
        body = pg.inner_text('#app')
        check('아쉬웠던 점(비공개)이 관리자에게 보인다', '알림 시간을 더 세밀하게' in body, body[:200])
        check('공개 동의 안 한 후기는 표시된다', '공개 동의 안 함' in body)
        check('앱 이름·별점 표시', '안심핑' in body and '★★★★★' in body)
        check('미승인 건수 배지', '2' in pg.inner_text('[data-view="reviews"]'))

        pg.click('[data-rv-show="r1"]')
        pg.wait_for_timeout(800)
        check('올리기 → review_admin_update 호출', len(updates) == 1, updates)
        if updates:
            u = updates[0]
            check('보낸 값: 승인 true · 이벤트 null', u.get('p_approved') is True and u.get('p_is_event') is None, u)
            check('보낸 값: 대상 id', u.get('p_id') == 'r1', u.get('p_id'))
            check('보낸 값: 입장권 함께', u.get('p_token') == 'a' * 64)

        pg.click('[data-rv-event="r2"]')
        pg.wait_for_timeout(800)
        check('이벤트 표시 → 승인 null · 이벤트 true', len(updates) == 2 and updates[1].get('p_approved') is None
              and updates[1].get('p_is_event') is True, updates[-1:])

        pg.click('[data-rvst="approved"]')
        pg.wait_for_timeout(500)
        cards2 = pg.evaluate("() => document.querySelectorAll('.rv-item').length")
        check('승인됨 필터에서 승인 1건', cards2 == 1, cards2)
        check('승인 카드에는 숨기기 버튼', pg.is_visible('[data-rv-hide="r3"]'))
        check('이벤트 표시 배지', '이벤트 표시' in pg.inner_text('#app'))

        pg.click('[data-rv-hide="r3"]')
        pg.wait_for_timeout(800)
        check('숨기기 → 승인 false', len(updates) == 3 and updates[2].get('p_approved') is False, updates[-1:])

        pg.click('[data-rvapp="jaksim301"]')
        pg.wait_for_timeout(800)
        check('앱 필터(작심삼공일)로 다시 불러온다', pg.is_visible('[data-rvapp="jaksim301"]'))

        pg.click('[data-view="tickets"]')
        pg.wait_for_timeout(400)
        check('1:1 문의 탭으로 돌아간다', 'true' == pg.get_attribute('[data-view="tickets"]', 'aria-selected'))
        check('관리자 화면 JS 오류 없음', not errs, errs[:3])
        b.close()
    print('\n결과: %d개 중 %d개 통과 · %d개 실패' % (CHECKS[0], CHECKS[0] - len(FAILS), len(FAILS)))
    for n, d in FAILS:
        print('  -', n, '|', d)
    return 1 if FAILS else 0


if __name__ == '__main__':
    sys.exit(main())
