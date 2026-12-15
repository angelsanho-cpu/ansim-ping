"""안심핑 v6.0 UI/상태 테스트 — 3모드 × 2화면폭 전수 클릭 + 상태 전이.

실행: LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
      python3 tests/ui/test_v6.py
"""
import http.server, socketserver, threading, functools, json, os, re, sys, time
# 앱은 하루를 서울 시간으로 셉니다 — 테스트가 넣는 날짜도 서울 기준으로(컨테이너가 UTC여도 00~09시 KST에 어긋나지 않게)
os.environ['TZ'] = 'Asia/Seoul'; time.tzset()
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
PORT = 0
socketserver.TCPServer.allow_reuse_address = True


class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass


srv = socketserver.TCPServer(('127.0.0.1', PORT), Q)
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{PORT}'

DEMO = 'pouchdemo77'
FAILS = []
CHECKS = [0]


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:300]))
        print('  FAIL', name, '|', str(detail)[:200])


def new_ctx(b, w, h):
    # 테스트는 서버 없이 이 기기 저장(local)으로만 동작하게 합니다 —
    # 서버 동기화는 SQL(PGlite) 테스트와 라이브 확인으로 따로 검증합니다.
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block')
    c.route('**supabase.co/**', lambda route: route.abort())
    return c


def errwatch(pg):
    errs = []

    def onerr(e):
        errs.append('pageerror: ' + str(e))

    def oncon(m):
        # 네트워크 상태(401/403 등)는 앱 로직 오류가 아니므로 제외하고 JS 오류만 모읍니다
        if m.type == 'error' and 'Failed to load resource' not in m.text:
            errs.append('console: ' + m.text)

    pg.on('pageerror', onerr)
    pg.on('console', oncon)
    pg.on('dialog', lambda d: d.accept())
    return errs


def seed_room(pg, room, ops, consent=True):
    blob = json.dumps(ops, ensure_ascii=False)
    blob_lit = json.dumps(blob, ensure_ascii=False)
    js = ("try { localStorage.setItem('ansimping:%s', %s);" % (room, blob_lit))
    if consent:
        js += " localStorage.setItem('ansim:consent:room:%s', String(%d));" % (room, int(time.time() * 1000))
    js += " } catch (e) {}"
    pg.add_init_script(script=js)


def cfg(elder='테스트', **kw):
    c = {
        'elder': elder,
        'slots': {'fast': {'on': False}, 'am': {'on': True}, 'lunch': {'on': True},
                  'dinner': {'on': True}, 'bed': {'on': True}},
        'alarm': {'fast': {'on': False, 'time': '06:30'}, 'am': {'on': True, 'time': '08:00'},
                  'lunch': {'on': True, 'time': '12:30'}, 'dinner': {'on': True, 'time': '19:00'},
                  'bed': {'on': True, 'time': '21:00'}},
        'pouch': {'on': False},
        'vitals': {'on': True},
        'pharmacy': {'name': '밍기적약국', 'phone': '032-000-0000'},
    }
    c.update(kw)
    return c


def op_cfg(v, i=0):
    return {'id': 'cfg%d' % i, 't': int(time.time() * 1000) + i, 'k': 'config', 'v': v}


def clickall(pg, rounds=8):
    total = 0
    for _ in range(rounds):
        n = pg.evaluate("() => document.querySelectorAll('[data-a]').length")
        clicked = 0
        for i in range(n):
            els = pg.query_selector_all('[data-a]')
            if i >= len(els):
                break
            try:
                el = els[i]
                if not el.is_visible() or el.is_disabled():
                    continue
                el.click(timeout=1200, force=True)
                clicked += 1
                total += 1
                pg.wait_for_timeout(35)
            except Exception:
                pass
        pg.wait_for_timeout(150)
        try:
            pg.keyboard.press('Escape')
        except Exception:
            pass
        try:
            if pg.query_selector('#sheet:not([hidden])'):
                pg.click('.sheet-back', timeout=700)
        except Exception:
            pass
        if clicked == 0:
            break
    return total


def small_text(pg):
    return pg.evaluate("""() => {
      const bad = [];
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walk.nextNode())) {
        const t = (n.textContent || '').trim();
        if (!t) continue;
        const el = n.parentElement;
        if (!el || !el.offsetParent) continue;
        const cs = getComputedStyle(el);
        const fs = parseFloat(cs.fontSize);
        if (fs && fs < 12) bad.push(t.slice(0, 20) + ':' + fs);
      }
      return bad.slice(0, 6);
    }""")


def overflow(pg):
    return pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()

        # ---------- 1) 3모드 × 2폭 전수 클릭 ----------
        for w, h in [(390, 844), (360, 800)]:
            for mode in ['senior', 'caregiver', 'family']:
                c = new_ctx(b, w, h)
                pg = c.new_page()
                errs = errwatch(pg)
                pg.goto(f'{BASE}/index.html?room={DEMO}&mode={mode}', wait_until='load')
                pg.wait_for_timeout(900)
                check(f'{w}px {mode}: 첫 화면 오류 없음', not errs, errs[:3])
                n = clickall(pg)
                check(f'{w}px {mode}: 버튼 {n}개 클릭 중 오류 없음', not errs, errs[:4])
                check(f'{w}px {mode}: 가로 넘침 없음', overflow(pg) <= 0, overflow(pg))
                small = small_text(pg)
                check(f'{w}px {mode}: 12px 미만 글씨 없음', not small, small)
                c.close()

        # ---------- 2) 정적 화면(랜딩·도움말·약관·인쇄) ----------
        for path in ['/index.html', '/help.html', '/privacy.html', '/print-kit.html?name=%EA%B0%90%EC%84%B1%EC%95%BD%EA%B5%AD&tel=032-000-0000']:
            c = new_ctx(b, 390, 844)
            pg = c.new_page()
            errs = errwatch(pg)
            pg.goto(BASE + path, wait_until='load')
            pg.wait_for_timeout(700)
            check(f'{path}: 오류 없음', not errs, errs[:3])
            check(f'{path}: 가로 넘침 없음', overflow(pg) <= 0, overflow(pg))
            c.close()

        # ---------- 3) 처방 종료 확인 (가족·어르신) ----------
        past = '2020-01-01'
        room = 'testrx0001'
        ops = [op_cfg(cfg(rx={'end': past}))]
        c = new_ctx(b, 390, 844)
        pg = c.new_page()
        seed_room(pg, room, ops)
        errs = errwatch(pg)
        pg.goto(f'{BASE}/index.html?room={room}&mode=family', wait_until='load')
        pg.wait_for_timeout(900)
        check('처방 종료: 가족 화면에 확인 카드', pg.is_visible('.rx-ask-card'))
        check('처방 종료: 계속/한달/중단 버튼', pg.is_visible('[data-a="rx-continue"]') and pg.is_visible('[data-a="rx-keep-30"]'))
        pg.click('[data-a="rx-keep-30"]')
        pg.wait_for_timeout(600)
        check('처방 종료: [한 달 더] 누르면 카드 사라짐', not pg.is_visible('.rx-ask-card'))
        saved = pg.evaluate("() => JSON.parse(localStorage.getItem('ansimping:%s') || '[]')" % room)
        rx = [o for o in saved if o.get('k') == 'config' and o.get('v', {}).get('rx')]
        check('처방 종료: rx.end 가 한 달 뒤로 저장', bool(rx) and rx[-1]['v']['rx'].get('end', '') > past, rx[-1]['v']['rx'] if rx else None)
        check('처방 종료: 응답 이력(rxnote) 저장', any(o.get('k') == 'rxnote' for o in saved))
        c.close()

        room2 = 'testrx0002'
        c = new_ctx(b, 390, 844)
        pg = c.new_page()
        seed_room(pg, room2, [op_cfg(cfg(rx={'end': past}))])
        errs = errwatch(pg)
        pg.goto(f'{BASE}/index.html?room={room2}&mode=senior', wait_until='load')
        pg.wait_for_timeout(900)
        check('처방 종료: 어르신 화면에 큰 확인 배너', pg.is_visible('.rx-ask.sr'))
        # v6.5 어르신 4-12 — 계속·중단은 가족이 정합니다. 어르신 화면은 [가족에게 물어볼게요]만
        check('처방 종료: 어르신 화면에는 중단 버튼 없음', not pg.is_visible('[data-a="rx-stop"]') and not pg.is_visible('[data-a="rx-continue"]'))
        check('처방 종료: 어르신 화면에 가족에게 묻기', pg.is_visible('.rx-ask.sr [data-a="rx-ask-family"]'))
        check('처방 종료: 어르신 화면에서도 약 버튼은 그대로', pg.is_visible('[data-a="sr-take"]') or pg.is_visible('.sr-badge'))
        c.close()

        # 가족이 중단한 방 — 어르신 화면은 '다시 시작' 대신 가족에게 묻기
        room2b = 'testrx0003'
        c = new_ctx(b, 390, 844)
        pg = c.new_page()
        seed_room(pg, room2b, [op_cfg(cfg(rx={'end': past, 'stop': past}))])
        errs2 = errwatch(pg)
        pg.goto(f'{BASE}/index.html?room={room2b}&mode=senior', wait_until='load')
        pg.wait_for_timeout(900)
        check('중단된 방: 어르신 화면 안내', pg.is_visible('[data-a="rx-ask-family"]') and not pg.is_visible('[data-a="rx-resume"]'))
        check('처방 상태 전이: 오류 없음', not errs and not errs2, (errs + errs2)[:3])
        c.close()

        # ---------- 4) 글씨 크기 첫 질문 ----------
        room3 = 'testbig0001'
        c = new_ctx(b, 390, 844)
        pg = c.new_page()
        seed_room(pg, room3, [op_cfg(cfg())])
        errwatch(pg)
        pg.goto(f'{BASE}/index.html?room={room3}&mode=senior', wait_until='load')
        pg.wait_for_timeout(800)
        check('글씨 크기: 첫 실행에 묻기', pg.is_visible('.big-ask'))
        pg.click('[data-a="big-ask"][data-v="2"]')
        pg.wait_for_timeout(500)
        check('글씨 크기: 고르면 사라지고 아주 크게', not pg.is_visible('.big-ask') and pg.evaluate("() => document.body.classList.contains('bigtext2')"))
        c.close()

        # ---------- 5) 안부 확인 / 밤사이 요약 ----------
        room4 = 'testnudge01'
        c = new_ctx(b, 390, 844)
        pg = c.new_page()
        # v6.5.4 방금 만든 방은 약 시간이 오기 전 '소식 없음'을 띄우지 않음(작심 실기기 2) → 이틀 전에 만든 방으로 확인
        _nc = op_cfg(cfg(care={'nudgeOn': True, 'nudgeAt': '00:00', 'quietOn': True, 'quietFrom': '03:00', 'quietTo': '03:30'}))
        _nc['t'] -= 2 * 86400 * 1000
        seed_room(pg, room4, [_nc])
        errwatch(pg)
        pg.goto(f'{BASE}/index.html?room={room4}&mode=family', wait_until='load')
        pg.wait_for_timeout(900)
        check('안부 확인: 기록 0건이면 카드', pg.is_visible('.card.nudge'))
        c.close()

        # 조용한 시간이 방금 끝난 방 — 밤사이 요약
        now = time.localtime()
        mins = now.tm_hour * 60 + now.tm_min
        qto = '%02d:%02d' % (((mins - 10) % 1440) // 60, (mins - 10) % 60)
        qfrom = '%02d:%02d' % (((mins - 120) % 1440) // 60, (mins - 120) % 60)
        room5 = 'testdigest1'
        c = new_ctx(b, 390, 844)
        pg = c.new_page()
        c5 = cfg(care={'quietOn': True, 'quietFrom': qfrom, 'quietTo': qto, 'quietDigest': True})
        c5['alarm']['am'] = {'on': True, 'time': qfrom}
        c5['alarm']['lunch'] = {'on': True, 'time': qto}
        seed_room(pg, room5, [op_cfg(c5)])
        errwatch(pg)
        pg.goto(f'{BASE}/index.html?room={room5}&mode=family', wait_until='load')
        pg.wait_for_timeout(900)
        check('밤사이 요약: 조용한 시간 직후 카드', pg.is_visible('.quiet-digest') or pg.is_visible('.card.quiet-digest'))
        c.close()

        # ---------- 6) 보기 전용 링크 ----------
        room6 = 'testview01'
        c = new_ctx(b, 390, 844)
        pg = c.new_page()
        seed_room(pg, room6, [op_cfg(cfg())])
        errwatch(pg)
        pg.goto(f'{BASE}/index.html?room={room6}&mode=family&view=1', wait_until='load')
        pg.wait_for_timeout(900)
        check('보기 전용: 안내 배너', pg.is_visible('.view-only'))
        before = pg.evaluate("() => JSON.parse(localStorage.getItem('ansimping:%s') || '[]').length" % room6)
        # 복약 칸(지난 날짜) 눌러 체크 시도 → 막혀야 함
        slot = pg.query_selector('[data-a="slot"]')
        if slot:
            slot.click(force=True)
            pg.wait_for_timeout(400)
        after = pg.evaluate("() => JSON.parse(localStorage.getItem('ansimping:%s') || '[]').length" % room6)
        check('보기 전용: 기록이 늘지 않음', after == before, '%s→%s' % (before, after))
        c.close()

        # ---------- 7) 설정: 알림 단계 · 약 종류 주의 · 기기 도움말 ----------
        room7 = 'testset0001'
        c = new_ctx(b, 390, 844)
        pg = c.new_page()
        seed_room(pg, room7, [op_cfg(cfg())])
        errs = errwatch(pg)
        pg.goto(f'{BASE}/index.html?room={room7}&mode=family', wait_until='load')
        pg.wait_for_timeout(900)
        pg.click('[data-a="tab"][data-v="settings"]')
        pg.wait_for_timeout(600)
        # v7.0.2 알림 단계는 [⚙️ 고급 설정] 안 — 기본은 접혀 있고, 펼쳐서 확인
        check('설정: 고급 설정 기본 접힘', pg.evaluate("!document.querySelector('#set-adv').open"))
        pg.click('#set-adv > summary')
        pg.wait_for_timeout(400)
        check('설정: 알림 단계 카드', pg.is_visible('[data-a="care-toggle2"]'))
        check('설정: 자녀 알림 빈도 선택', pg.is_visible('[data-a="famfreq"]'))
        pg.click('[data-a="famfreq"][data-v="evening"]')
        pg.wait_for_timeout(500)
        saved = pg.evaluate("() => JSON.parse(localStorage.getItem('ansimping:%s') || '[]')" % room7)
        freq = [o for o in saved if o.get('k') == 'config' and o.get('v', {}).get('care', {}).get('famFreq')]
        check('설정: 알림 빈도 저장', bool(freq) and freq[-1]['v']['care']['famFreq'] == 'evening', freq[-1:] if freq else None)
        # v6.5 덜 쓰는 구역(복약 안전·이 기기 등)은 접혀 있어 바로가기 칩으로 펼칩니다
        pg.click('[data-a="set-jump"][data-v="dev"]')
        pg.wait_for_timeout(300)
        check('설정: 기기 도움말 카드', pg.is_visible('[data-a="idle-lock"]'))
        pg.click('[data-a="set-jump"][data-v="care"]')
        pg.wait_for_timeout(300)
        pg.click('[data-a="care-note"][data-v="dm"]')
        pg.wait_for_timeout(300)
        pg.click('[data-a="savecfg"]')
        pg.wait_for_timeout(600)
        draft = pg.evaluate("() => (window.__ansim && window.__ansim.App && window.__ansim.App.st && window.__ansim.App.st.cfg.careNotes) || []")
        check('설정: 약 종류 주의 저장', 'dm' in draft, draft)
        check('설정: 오류 없음', not errs, errs[:3])
        c.close()

        # ---------- 8) 자랑 카드 ----------
        room8 = 'testproud1'
        ops = [op_cfg(cfg())]
        # 오늘 모든 칸을 체크한 상태로
        for sid in ['am', 'lunch', 'dinner', 'bed']:
            ops.append({'id': 'sl' + sid, 't': int(time.time() * 1000) + 10, 'k': 'slot',
                        'date': time.strftime('%Y-%m-%d'), 'slot': sid, 'v': True, 'by': 'caregiver'})
        c = new_ctx(b, 390, 844)
        pg = c.new_page()
        seed_room(pg, room8, ops)
        errwatch(pg)
        pg.goto(f'{BASE}/index.html?room={room8}&mode=senior', wait_until='load')
        pg.wait_for_timeout(900)
        check('자랑 카드: 다 챙긴 날 버튼', pg.is_visible('[data-a="proud-open"]'))
        pg.click('[data-a="proud-open"]')
        pg.wait_for_timeout(400)
        check('자랑 카드: 큰 카드 열림', pg.is_visible('.srm.proud'))
        pg.click('[data-a="proud-close"]')
        c.close()

        # ---------- 9) 암호화 백업: 두 번 입력 ----------
        room9 = 'testenc001'
        c = new_ctx(b, 390, 844)
        pg = c.new_page()
        seed_room(pg, room9, [op_cfg(cfg())])
        errs = errwatch(pg)
        pg.goto(f'{BASE}/index.html?room={room9}&mode=family', wait_until='load')
        pg.wait_for_timeout(900)
        pg.click('[data-a="tab"][data-v="settings"]')
        pg.wait_for_timeout(600)
        # v7.0.2 백업은 [⚙️ 고급 설정] 안 — 바로가기 칩 [데이터]로 펼쳐서 이동
        pg.click('[data-a="set-jump"][data-v="data"]')
        pg.wait_for_timeout(500)
        pg.click('[data-a="export-enc"]')
        pg.wait_for_timeout(500)
        check('백업: 가려진 비밀번호 두 칸', pg.is_visible('#encPw1') and pg.is_visible('#encPw2'))
        pg.fill('#encPw1', 'aaaaaaaa')
        pg.fill('#encPw2', 'bbbbbbbb')
        pg.click('[data-a="enc-go"]')
        pg.wait_for_timeout(400)
        check('백업: 두 번이 다르면 막힘', pg.is_visible('.enc-err'))
        pg.fill('#encPw1', 'password123')
        pg.fill('#encPw2', 'password123')
        with pg.expect_download(timeout=8000) as dl:
            pg.click('[data-a="enc-go"]')
        check('백업: 같은 비밀번호면 파일 저장', bool(dl.value.suggested_filename))
        check('백업: 오류 없음', not errs, errs[:3])
        c.close()

        b.close()

    print('\n=== 결과: %d/%d 통과, 실패 %d ===' % (CHECKS[0] - len(FAILS), CHECKS[0], len(FAILS)))
    for n, d in FAILS:
        print(' -', n, '|', d)
    srv.shutdown()
    return 1 if FAILS else 0


if __name__ == '__main__':
    sys.exit(main())
