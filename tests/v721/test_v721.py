"""안심핑 v7.2.1 — 체험 방(pouchdemo77) 기록 시각 9시간 밀림 수정

왜: 체험 기록을 '폰 시간대'의 08:10 · 12:40 · 19:10 · 21:05 로 만든 뒤, 화면(fmtHM·kd)에서
    서울 시각으로 한 번 더 옮겼습니다. 시간대가 한국인 폰은 옮길 값이 0이라 문제가 없었지만,
    시간대가 UTC인 폰(에뮬레이터·해외 가족 폰)에서는 아침 17:10 · 점심 21:40 · 저녁 04:10 · 취침전 06:05 로
    9시간 밀려 보였고, 오후 4시에도 아직 안 온 저녁·취침전이 완료로 떴습니다.
    → demoAt·demoMonthAt 이 서울 날짜·시각으로 바로 계산합니다(시간대 반영은 한 번뿐).

검사: 폰 시간대 3가지(서울·UTC·뉴욕) × 서울 시각 3가지(아침 8시·오후 3시·밤 10시)
  ① 저장된 오늘 체험 기록 = 지난 약만, 서울 시각 08:10 · 12:40 · 19:10 · 21:05
  ② 화면: 지난 약은 완료 + 그 시각, 남은 약은 '예정', 9시간 밀린 시각 없음
  ③ 지난 6일 기록·혈압·혈당도 서울 시각 낮(7~22시)이고, 기록의 date 가 서울 날짜와 같음
  ④ 예전에 밀려 저장된 오늘 체험 기록은 v7.2.1 첫 열기에서 비워짐
  (버전은 화면 아래 .land-ver 글씨로 확인합니다)

실행: TZ=Asia/Seoul python3 tests/v721/test_v721.py
"""
import http.server, socketserver, threading, json, os, sys
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KST = timezone(timedelta(hours=9))
DAY = '2026-12-30'
WHENS = (
    ('아침 8시', datetime(2026, 12, 30, 8, 0, tzinfo=KST), []),
    ('오후 3시', datetime(2026, 12, 30, 15, 0, tzinfo=KST), ['아침', '점심']),
    ('밤 10시', datetime(2026, 12, 30, 22, 0, tzinfo=KST), ['아침', '점심', '저녁', '취침전']),
)
SLOT_TIME = {'아침': '08:10', '점심': '12:40', '저녁': '19:10', '취침전': '21:05'}
SLOT_KEY = {'am': '아침', 'lunch': '점심', 'dinner': '저녁', 'bed': '취침전'}
TZS = ('Asia/Seoul', 'UTC', 'America/New_York')
SHIFTED = ('17:10', '21:40', '04:10', '06:05', '04:23', '06:21')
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


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:400]))
        print('  FAIL', name, '|', str(detail)[:300])


def read(p):
    return open(os.path.join(ROOT, p), encoding='utf-8', errors='replace').read()


def ms(dt):
    return int(dt.timestamp() * 1000)


def kst(t):
    return datetime.fromtimestamp(t / 1000, KST)


FAM_JS = """() => Array.from(document.querySelectorAll('#app .slot-line')).map(el => ({
  name: ((el.querySelector('.s-name')||{}).textContent || '').trim(),
  time: (el.querySelector('.s-time')||{}).textContent || ''}))"""


def new_page(b, tz, now, ls=None):
    c = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block', timezone_id=tz)
    c.route('**supabase.co/**', lambda route: route.abort())
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('dialog', lambda d: d.accept())
    pg.clock.install(time=now)
    if ls:
        pg.add_init_script(script=''.join("try{localStorage.setItem(%s,%s)}catch(e){}" % (json.dumps(k), json.dumps(v))
                                          for k, v in ls.items()))
    return c, pg, errs


def open_demo(b, tz, now, mode='family', ls=None):
    c, pg, errs = new_page(b, tz, now, ls)
    pg.goto(BASE + '/index.html?room=pouchdemo77&mode=%s' % mode, wait_until='load')
    pg.wait_for_timeout(3200)
    return c, pg, errs


def main():
    sw = read('sw.js')
    idx = read('index.html')
    # ---------- 정적 ----------
    check('SW CACHE ansim-v723-1', "var CACHE = 'ansim-v723-1';" in sw)
    check('SW 변경 이력 v7.2.1', '- v7.2.1:' in sw)
    check('index ?v=134 ×3', idx.count('?v=134') == 3 and '?v=131' not in idx)

    with sync_playwright() as p:
        b = p.chromium.launch()
        c, pg, errs = new_page(b, 'Asia/Seoul', WHENS[1][1])
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1400)
        ver = pg.text_content('.land-ver') or ''
        check('화면 아래 버전 v7.2.1 · 2026-12-30', 'v7.2.3' in ver and '2026-12-31' in ver, ver)
        c.close()

        for tz in TZS:
            for label, now, done in WHENS:
                tag = '%s · %s' % (tz, label)
                c, pg, errs = open_demo(b, tz, now)
                ops = pg.evaluate("() => JSON.parse(localStorage.getItem('ansimping:pouchdemo77') || '[]')")
                today = sorted([o for o in ops if o.get('k') == 'slot' and o.get('date') == DAY], key=lambda o: o['t'])
                got = [(SLOT_KEY.get(o.get('slot')), kst(o['t']).strftime('%H:%M')) for o in today]
                want = [(s, SLOT_TIME[s]) for s in done]
                check('%s: 오늘 기록 = 지난 약만 · 서울 시각' % tag, got == want, got)
                past = [o for o in ops if o.get('k') in ('slot', 'vital', 'medtake') and o.get('t')]
                # (일정 op 는 열고 1.8초 뒤 '지금' 시각으로 저장되므로 복약·혈압 기록만 봅니다)
                check('%s: 미래 시각 복약·혈압 기록 0건' % tag, all(o['t'] <= ms(now) for o in past),
                      [(o.get('id'), kst(o['t']).strftime('%m-%d %H:%M')) for o in past if o['t'] > ms(now)][:4])
                bad_h = [(o.get('id'), kst(o['t']).strftime('%m-%d %H:%M')) for o in past if not 7 <= kst(o['t']).hour <= 22]
                check('%s: 모든 체험 기록이 서울 시각 낮(7~22시)' % tag, not bad_h, bad_h[:4])
                bad_d = [(o.get('id'), o.get('date')) for o in past if o.get('date') != kst(o['t']).strftime('%Y-%m-%d')]
                check('%s: 기록 날짜 = 서울 날짜' % tag, not bad_d, bad_d[:4])
                rows = {r['name']: r for r in pg.evaluate(FAM_JS)}
                check('%s: 화면에 네 칸' % tag, all(s in rows for s in SLOT_TIME), list(rows))
                for s, hm in SLOT_TIME.items():
                    r = rows.get(s, {'time': ''})
                    if s in done:
                        check('%s: %s 완료 %s' % (tag, s, hm), hm in r['time'] and '예정' not in r['time'], r)
                    else:
                        check('%s: %s 는 예정' % (tag, s), '예정' in r['time'] and hm not in r['time'], r)
                txt = pg.inner_text('#app')
                check('%s: 9시간 밀린 시각 없음' % tag, not any(x in txt for x in SHIFTED),
                      [x for x in SHIFTED if x in txt])
                check('%s: JS 오류 없음' % tag, not errs, errs[:2])
                c.close()

        # ---------- 요양보호사 화면도 같은 시각 ----------
        for tz in ('UTC', 'America/New_York'):
            c, pg, errs = open_demo(b, tz, WHENS[1][1], mode='caregiver')
            txt = pg.inner_text('#app')
            check('요양보호사 %s 오후 3시: 08:10 보임' % tz, '08:10' in txt, txt[:200])
            check('요양보호사 %s 오후 3시: 밀린 시각 없음' % tz, not any(x in txt for x in SHIFTED),
                  [x for x in SHIFTED if x in txt])
            check('요양보호사 %s: JS 오류 없음' % tz, not errs, errs[:2])
            c.close()

        # ---------- 예전에 밀려 저장된 오늘 체험 기록은 비워짐 ----------
        bad = [{'id': 'v47-demo-am-slot', 't': ms(datetime(2026, 12, 30, 7, 10, tzinfo=KST)),
                'k': 'slot', 'date': DAY, 'slot': 'am', 'v': True, 'p': 7, 'pt': 60, 'by': 'caregiver'},
               {'id': 'v710-demo-dinner-slot', 't': ms(datetime(2026, 12, 30, 4, 10, tzinfo=KST)),
                'k': 'slot', 'date': DAY, 'slot': 'dinner', 'v': True, 'p': 9, 'pt': 60, 'by': 'caregiver'}]
        stale = {'ansimping:pouchdemo77': json.dumps(bad), 'ansim:demo-local:v710': '1', 'ansim:demo-seed-day': DAY}
        c, pg, errs = open_demo(b, 'UTC', WHENS[1][1], ls=stale)
        ops = pg.evaluate("() => JSON.parse(localStorage.getItem('ansimping:pouchdemo77') || '[]')")
        today = sorted([o for o in ops if o.get('k') == 'slot' and o.get('date') == DAY], key=lambda o: o['t'])
        got = [(SLOT_KEY.get(o.get('slot')), kst(o['t']).strftime('%H:%M')) for o in today]
        check('옛 밀린 기록 비우고 다시 시드', got == [('아침', '08:10'), ('점심', '12:40')], got)
        check('새 표시 키 저장', pg.evaluate("() => localStorage.getItem('ansim:demo-local:v721')") == '1')
        check('다시 시드 JS 오류 없음', not errs, errs[:2])
        c.close()
        b.close()

    print('checks', CHECKS[0], 'fails', len(FAILS))
    if FAILS:
        print('FAIL v7.2.1 체험 방 시각')
        sys.exit(1)
    print('PASS v7.2.1 체험 방 시각')


if __name__ == '__main__':
    main()
