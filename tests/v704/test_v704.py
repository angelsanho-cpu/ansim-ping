"""안심핑 v7.0.4 — 벤치마크 제안 1 검증 (지난 시간 '기록 없음' · 오늘 밤 당번)

- 시간은 브라우저 시계를 2026-12-14 16:00(KST)로 고정해 결과가 실행 시각에 흔들리지 않게 합니다.
- 서버 없이 이 기기 저장(local)으로만 동작합니다(supabase 요청은 끊음).
실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
  python3 tests/v704/test_v704.py
"""
import http.server, socketserver, threading, functools, json, os, sys, time
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KST = timezone(timedelta(hours=9))
NOW = datetime(2026, 12, 14, 16, 0, tzinfo=KST)          # 앱이 보는 '지금'
DAY = '2026-12-14'
FAILS = []
CHECKS = [0]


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
        print('  FAIL', name, '|', str(detail)[:240])


def new_ctx(b, w=390, h=844, dark=False, big=''):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id='Asia/Seoul')
    c.route('**supabase.co/**', lambda route: route.abort())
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


def cfg(elder='김정자', **kw):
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


def seed(pg, room, ops, extra_ls=None):
    blob = json.dumps(ops, ensure_ascii=False)
    lit = json.dumps(blob, ensure_ascii=False)
    js = "try { localStorage.setItem('ansimping:%s', %s);" % (room, lit)
    js += " localStorage.setItem('ansim:consent:room:%s', String(%d));" % (room, ms(NOW))
    for k, v in (extra_ls or {}).items():
        js += " localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(v))
    js += " } catch (e) {}"
    pg.add_init_script(script=js)


ROWS_JS = """() => Array.from(document.querySelectorAll('#app .slot-line')).map(el => ({
  name: (el.querySelector('.s-name') || {}).textContent || '',
  cls: el.className,
  badges: Array.from(el.querySelectorAll('.s-badge')).map(b => b.textContent.trim()),
  time: (el.querySelector('.s-time') || {}).textContent || ''
}))"""


def rows(pg):
    return pg.evaluate(ROWS_JS)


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


def open_room(b, room, mode='family', w=390, h=844, extra_ls=None, dark=False):
    c = new_ctx(b, w, h)
    pg = c.new_page()
    errs = errwatch(pg)
    pg.clock.install(time=NOW)
    ls = dict(extra_ls or {})
    if not dark:
        ls.setdefault('ansim:dark', '0')
    seed(pg, room, [OPS[room][0]] + OPS[room][1], ls)
    pg.goto(BASE + '/index.html?room=%s&mode=%s' % (room, mode), wait_until='load')
    pg.wait_for_timeout(900)
    return c, pg, errs


# 방별 기록(설정 + 기록 op)
CFG_FULL = cfg(caregiverName='이정희', people=[
    {'n': '지영', 'r': 'family', 't': 'a1'}, {'n': '민수', 'r': 'family', 't': 'a2'},
    {'n': '이정희', 'r': 'caregiver', 't': 'a3'}, {'n': '형', 'r': 'view', 't': 'a4'}])
CFG_BARE = cfg()
CFG_NOW = cfg(alarm={'fast': {'on': False, 'time': '06:30'}, 'am': {'on': True, 'time': '08:00'},
                     'lunch': {'on': True, 'time': '15:50'}, 'dinner': {'on': True, 'time': '19:00'},
                     'bed': {'on': True, 'time': '21:00'}})

BORN = ms(NOW) - 2 * 86400000   # 방을 이틀 전에 만든 것으로 — 오늘 약 시각이 '방 만들기 전'으로 빠지지 않게
OPS = {
    'dutytest01': [{'id': 'c1', 't': BORN, 'k': 'config', 'v': CFG_FULL}, []],
    'dutytest02': [{'id': 'c2', 't': BORN, 'k': 'config', 'v': CFG_FULL},
                   [{'id': 'take1', 't': ms(datetime(2026, 12, 14, 12, 35, tzinfo=KST)), 'k': 'slot',
                     'date': DAY, 'slot': 'lunch', 'v': 1, 'by': 'family'}]],
    'dutytest03': [{'id': 'c3', 't': BORN, 'k': 'config', 'v': CFG_BARE}, []],
    'dutytest04': [{'id': 'c4', 't': BORN, 'k': 'config', 'v': CFG_NOW}, []],
}


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()

        # ---------- 1) 지난 시간 '기록 없음' ----------
        c, pg, errs = open_room(b, 'dutytest01')
        r = rows(pg)
        names = [x['name'] for x in r]
        check('가족 화면: 약 칸 4개', names == ['아침', '점심', '저녁', '취침전'], names)
        miss = [x for x in r if 'miss' in x['cls']]
        check('지난 두 칸(아침·점심)만 붉은 강조', [x['name'] for x in miss] == ['아침', '점심'],
              [(x['name'], x['cls']) for x in r])
        check('붉은 칸에 「기록 없음」 배지', all('기록 없음' in x['badges'] for x in miss),
              [x['badges'] for x in miss])
        check('붉은 칸 시각에 예정 시각·지남 표시',
              len(miss) == 2 and '08:00' in miss[0]['time'] and '지남' in miss[0]['time'] and '12:30' in miss[1]['time'] and '지남' in miss[1]['time'],
              [x['time'] for x in miss if x])
        fut = [x for x in r if x['name'] in ('저녁', '취침전')]
        check('아직 오지 않은 칸은 예정 그대로', all('miss' not in x['cls'] and '예정' in x['time'] for x in fut),
              [(x['cls'], x['time']) for x in fut])
        check('기록 없음은 글자로도 알 수 있음(색만 아님)',
              pg.evaluate("() => document.body.innerText.includes('기록 없음')"))
        check('가족 화면 JS 오류 없음', not errs, errs[:3])
        miss_badge = pg.evaluate(ratio_js('.s-badge.miss'))
        check('「기록 없음」 배지 대비 4.5:1 이상', miss_badge and miss_badge['ratio'] >= 4.5, miss_badge)
        miss_time = pg.evaluate(ratio_js('.slot-line.miss .s-time'))
        check('지난 칸 시각 대비 4.5:1 이상', miss_time and miss_time['ratio'] >= 4.5, miss_time)
        c.close()

        # 체크가 있으면 붉게 보이지 않음
        c, pg, errs = open_room(b, 'dutytest02')
        r = rows(pg)
        lunch = [x for x in r if x['name'] == '점심'][0]
        check('체크한 칸은 붉지 않음', 'miss' not in lunch['cls'] and '기록 없음' not in lunch['badges'], lunch)
        check('체크한 칸은 완료 표시', '완료' in lunch['time'], lunch['time'])
        c.close()

        # 30분 안쪽(지금)은 붉지 않음
        c, pg, errs = open_room(b, 'dutytest04')
        r = rows(pg)
        lunch = [x for x in r if x['name'] == '점심'][0]
        check('30분 안쪽은 「지금」(붉지 않음)', 'miss' not in lunch['cls'] and '지금' in lunch['badges'], lunch)
        c.close()

        # 지난 날짜에는 붉은 강조 없음
        c, pg, errs = open_room(b, 'dutytest01')
        pg.click('[data-a="day-move"][data-v="-1"]')
        pg.wait_for_timeout(500)
        past_miss = pg.evaluate("() => document.querySelectorAll('#app .slot-line.miss').length")
        check('지난 날짜 보완 화면에는 붉은 강조 없음', past_miss == 0, past_miss)
        c.close()

        # ---------- 2) 오늘 밤 당번 ----------
        c, pg, errs = open_room(b, 'dutytest01')
        check('당번 한 줄이 정확히 하나', pg.evaluate("() => document.querySelectorAll('#app .duty-line').length") == 1)
        check('당번 줄 문구', pg.evaluate("() => (document.querySelector('.duty-line')||{}).innerText || ''")
              .find('오늘 밤 당번') >= 0)
        nm0 = pg.evaluate("() => (document.querySelector('.dl-n')||{}).textContent || ''").strip()
        check('당번 이름은 사람 명부·요양보호사 중 한 명', nm0 in ('지영', '민수', '이정희'), nm0)
        check('보기 전용 명부 사람은 후보에서 빠짐',
              pg.evaluate("() => document.body.innerText.includes('형')") is False or nm0 != '형', nm0)
        check('당번 줄은 지난 약 알림 아래·약 칸 위',
              pg.evaluate("""() => { const d = document.querySelector('.duty-line'); const m = document.querySelector('.miss-callout');
                const s = document.querySelector('.slot-line'); if (!d || !s) return false;
                const dy = d.getBoundingClientRect().top;
                return dy < s.getBoundingClientRect().top && (!m || dy > m.getBoundingClientRect().top); }"""))
        # 바꾸기
        pg.click('[data-a="duty-next"]')
        pg.wait_for_timeout(400)
        nm1 = pg.evaluate("() => (document.querySelector('.dl-n')||{}).textContent || ''").strip()
        check('[바꾸기]로 다른 사람으로 바뀜', nm1 and nm1 != nm0, (nm0, nm1))
        saved = pg.evaluate("() => localStorage.getItem('ansim:duty:dutytest01') || ''")
        check('바꾼 값은 이 폰에만 저장(날짜 포함)', DAY in saved and nm1 in saved, saved)
        pg.reload(wait_until='load')
        pg.wait_for_timeout(800)
        nm2 = pg.evaluate("() => (document.querySelector('.dl-n')||{}).textContent || ''").strip()
        check('새로 고쳐도 오늘 고른 당번 유지', nm2 == nm1, (nm1, nm2))
        sw = pg.evaluate("""() => { const b = document.querySelector('.dl-sw'); if (!b) return null;
            const r = b.getBoundingClientRect(); return {w: r.width, h: r.height, al: b.getAttribute('aria-label') || ''}; }""")
        check('바꾸기 버튼 44px 이상', sw and sw['w'] >= 44 and sw['h'] >= 44, sw)
        check('바꾸기 버튼에 aria-label', sw and '오늘 밤 당번' in sw['al'], sw)
        duty_c = pg.evaluate(ratio_js('.duty-line'))
        check('당번 줄 대비 4.5:1 이상', duty_c and duty_c['ratio'] >= 4.5, duty_c)
        duty_n = pg.evaluate(ratio_js('.dl-n'))
        check('당번 이름 대비 4.5:1 이상', duty_n and duty_n['ratio'] >= 4.5, duty_n)
        btn_c = pg.evaluate(ratio_js('.duty-line .dl-sw'))
        check('바꾸기 버튼 대비 4.5:1 이상', btn_c and btn_c['ratio'] >= 4.5, btn_c)
        small = pg.evaluate("""() => Array.from(document.querySelectorAll('.duty-line, .duty-line *'))
            .filter(el => el.offsetParent).map(el => parseFloat(getComputedStyle(el).fontSize)).filter(f => f < 13.9)""")
        check('당번 줄 글씨 14px 이상', not small, small)
        check('오늘 밤 당번 JS 오류 없음', not errs, errs[:3])
        c.close()

        # 세로 화면·글씨 200%에서도 넘치지 않음
        for w in (360, 390):
            c, pg, errs = open_room(b, 'dutytest01', w=w, extra_ls={'ansim:big:dutytest01': '2'})
            check('%dpx·글씨 200%%: 가로 넘침 없음' % w, overflow(pg) <= 0, overflow(pg))
            check('%dpx·글씨 200%%: 당번 줄 유지' % w, pg.evaluate("() => !!document.querySelector('.duty-line')"))
            check('%dpx·글씨 200%%: JS 오류 없음' % w, not errs, errs[:3])
            c.close()

        # 이름이 없는 방 — [이름 적기]
        c, pg, errs = open_room(b, 'dutytest03')
        check('이름이 없으면 「아직 없음」', pg.evaluate("() => (document.querySelector('.dl-n')||{}).textContent || ''").strip() == '아직 없음')
        check('이름이 없으면 [이름 적기]', pg.is_visible('[data-a="duty-edit"]'))
        pg.click('[data-a="duty-edit"]')
        pg.wait_for_timeout(350)
        check('이름 칸이 열림', pg.is_visible('#dutyName'))
        pg.fill('#dutyName', '수진')
        pg.keyboard.press('Enter')
        pg.wait_for_timeout(450)
        check('Enter로 저장', pg.evaluate("() => (document.querySelector('.dl-n')||{}).textContent || ''").strip() == '수진')
        saved3 = pg.evaluate("() => localStorage.getItem('ansim:duty:dutytest03') || ''")
        check('적은 이름이 저장됨', '수진' in saved3, saved3)
        check('적은 이름 JS 오류 없음', not errs, errs[:3])
        c.close()

        # ---------- 3) 다른 화면은 그대로 ----------
        c, pg, errs = open_room(b, 'dutytest01', mode='senior')
        check('어르신 화면: 당번 줄 없음', pg.evaluate("() => document.querySelectorAll('.duty-line').length") == 0)
        check('어르신 화면: 기록 없음 배지 없음', pg.evaluate("() => document.querySelectorAll('.s-badge.miss').length") == 0)
        c.close()
        c, pg, errs = open_room(b, 'dutytest01', mode='caregiver')
        check('요양보호사 화면: 당번 줄 없음', pg.evaluate("() => document.querySelectorAll('.duty-line').length") == 0)
        check('요양보호사 화면: 기록 없음 배지 없음', pg.evaluate("() => document.querySelectorAll('.s-badge.miss').length") == 0)
        c.close()
        c, pg, errs = open_room(b, 'dutytest01', mode='view')
        check('보기 전용 화면: 당번 줄 없음', pg.evaluate("() => document.querySelectorAll('.duty-line').length") == 0)
        c.close()

        # ---------- 4) 다크 모드 대비 ----------
        c = new_ctx(b)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.clock.install(time=NOW)
        seed(pg, 'dutytest01', [OPS['dutytest01'][0]], {'ansim:dark': '1'})
        pg.goto(BASE + '/index.html?room=dutytest01&mode=family', wait_until='load')
        pg.wait_for_timeout(900)
        d_badge = pg.evaluate(ratio_js('.s-badge.miss'))
        check('다크: 「기록 없음」 배지 대비 4.5:1 이상', d_badge and d_badge['ratio'] >= 4.5, d_badge)
        d_time = pg.evaluate(ratio_js('.slot-line.miss .s-time'))
        check('다크: 지난 칸 시각 대비 4.5:1 이상', d_time and d_time['ratio'] >= 4.5, d_time)
        d_duty = pg.evaluate(ratio_js('.duty-line'))
        check('다크: 당번 줄 대비 4.5:1 이상', d_duty and d_duty['ratio'] >= 4.5, d_duty)
        d_btn = pg.evaluate(ratio_js('.duty-line .dl-sw'))
        check('다크: 바꾸기 버튼 대비 4.5:1 이상', d_btn and d_btn['ratio'] >= 4.5, d_btn)
        check('다크: 오류 없음', not errs, errs[:3])
        c.close()
        b.close()

    print('\n== v7.0.4 점검: %d개 중 실패 %d' % (CHECKS[0], len(FAILS)))
    for n, d in FAILS:
        print('  -', n, '|', d[:300])
    return 1 if FAILS else 0


if __name__ == '__main__':
    sys.exit(main())
