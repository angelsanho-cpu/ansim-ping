"""안심핑 v7.0.7 — 지금 시각 기준 다음 복용 약 우선 노출 검증

왜: 밤 9시에 화면을 열면 이미 지난 점심약이 맨 위에 있고 지금 드실 밤약이 아래에 있던 불편
    (드림보트 리뷰 @one_fourseasons). 자녀·요양보호사 화면의 복약 목록에서
    아직 안 드신 가장 가까운 시간대를 맨 위로 올립니다.

확인하는 것
  1) 21:10 · 아침·점심·저녁은 기록됨 → 취침전(지금 드실 약)이 맨 위, 기록한 약은 아래
  2) 21:10 · 점심약이 아직 기록되지 않음 → 순서를 바꾸지 않음(그 칸이 먼저 · 붉은 '기록 없음')
  3) 15:00 · 저녁약(다음 복용)이 맨 위, 기록한 아침·점심은 아래
  4) 10:00 · 아무것도 기록 전 → 원래 순서 그대로(아침이 맨 위)
  5) 지난 날짜 보기 → 그 날 시간 순서 그대로
  6) 순서를 바꿔도 체크·취소가 그대로 동작(맨 위 칸을 눌러 기록 → 한 번 더 눌러 취소)
  7) 어르신 화면 큰 카드는 지금 드실 약(취침전)
  8) 360·390px · 글씨 200%에서도 가로 넘침 0

- 시간은 브라우저 시계를 고정해 결과가 실행 시각에 흔들리지 않게 합니다.
- 서버 없이 이 기기 저장(local)으로만 동작합니다(supabase 요청은 끊음).
실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \\
  python3 tests/v707/test_v707.py
"""
import http.server, socketserver, threading, json, os, sys
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KST = timezone(timedelta(hours=9))
NOW = datetime(2026, 12, 15, 21, 10, tzinfo=KST)          # v7.0.7 제보 상황: 밤 9시 10분
MID = datetime(2026, 12, 15, 15, 0, tzinfo=KST)
MORN = datetime(2026, 12, 15, 10, 0, tzinfo=KST)
DAY = '2026-12-15'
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
        print('  FAIL', name, '|', str(detail)[:240])


def new_ctx(b, w=390, h=844, dark=False):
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


def cfg(pouch_off=True, **kw):
    c = {
        'elder': '김정자',
        'slots': {'fast': {'on': False}, 'am': {'on': True, 'meal': '식후'}, 'lunch': {'on': True, 'meal': '식후'},
                  'dinner': {'on': True, 'meal': '식후'}, 'bed': {'on': True, 'meal': ''}},
        'alarm': {'fast': {'on': False, 'time': '06:30'}, 'am': {'on': True, 'time': '08:00'},
                  'lunch': {'on': True, 'time': '12:30'}, 'dinner': {'on': True, 'time': '19:00'},
                  'bed': {'on': True, 'time': '21:00'}},
        'pouch': {'on': False, 'total': 60, 'start': 1},
        'vitals': {'on': False},
        'pharmacy': {'name': '', 'phone': '', 'addr': ''},
    }
    c.update(kw)
    return c


def take(slot, hh, mm, by='caregiver', oid=None):
    return {'id': oid or ('take_' + slot), 't': ms(datetime(2026, 12, 15, hh, mm, tzinfo=KST)),
            'k': 'slot', 'date': DAY, 'slot': slot, 'v': 1, 'by': by}


BORN = ms(NOW) - 2 * 86400000      # 방을 이틀 전에 만든 것으로 — 오늘 약 시각이 '방 만들기 전'으로 빠지지 않게

ROOMS = {
    # 아침·점심·저녁은 드셨고 취침전만 남음 → 취침전이 맨 위로
    'nightok': [{'id': 'c1', 't': BORN, 'k': 'config', 'v': cfg()},
                [take('am', 8, 5), take('lunch', 12, 35, 'family'), take('dinner', 19, 5)]],
    # 점심약이 아직 기록되지 않음 → 순서 그대로(점심이 붉은 '기록 없음'으로 먼저)
    'nightmiss': [{'id': 'c2', 't': BORN, 'k': 'config', 'v': cfg()},
                  [take('am', 8, 5), take('dinner', 19, 5)]],
    # 오후 3시 · 아침·점심 기록 · 저녁(다음 복용)이 맨 위로
    'mid': [{'id': 'c3', 't': BORN, 'k': 'config', 'v': cfg()},
            [take('am', 8, 5), take('lunch', 12, 35, 'family')]],
    # 아침 10시 · 아직 아무것도 기록 전
    'morn': [{'id': 'c4', 't': BORN, 'k': 'config', 'v': cfg()}, []],
}


def seed(pg, room, ops):
    blob = json.dumps(ops, ensure_ascii=False)
    lit = json.dumps(blob, ensure_ascii=False)
    js = "try { localStorage.setItem('ansimping:%s', %s);" % (room, lit)
    js += " localStorage.setItem('ansim:consent:room:%s', String(%d));" % (room, ms(NOW))
    js += " } catch (e) {}"
    pg.add_init_script(script=js)


def open_room(b, room, mode='family', at=None, w=390, h=844, dark=False, extra_ls=None):
    c = new_ctx(b, w, h, dark)
    pg = c.new_page()
    errs = errwatch(pg)
    pg.clock.install(time=at or NOW)
    ls = {'ansim:dark': '1' if dark else '0'}
    ls.update(extra_ls or {})
    seed(pg, room, [ROOMS[room][0]] + ROOMS[room][1])
    js = ''.join("try{localStorage.setItem(%s,%s)}catch(e){}" % (json.dumps(k), json.dumps(v)) for k, v in ls.items())
    pg.add_init_script(script=js)
    pg.goto(BASE + '/index.html?room=%s&mode=%s' % (room, mode), wait_until='load')
    pg.wait_for_timeout(1000)
    return c, pg, errs


FAM_JS = """() => Array.from(document.querySelectorAll('#app .slot-line')).map(el => ({
  name: (el.querySelector('.s-name') || {}).textContent || '',
  cls: el.className,
  badges: Array.from(el.querySelectorAll('.s-badge')).map(b => b.textContent.trim()),
  time: (el.querySelector('.s-time') || {}).textContent || ''
}))"""

CG_JS = """() => Array.from(document.querySelectorAll('#app .dose-cell .dose')).map(el => ({
  name: (el.querySelector('.dose-lab') || {}).textContent || '',
  cls: el.className,
  nx: (el.querySelector('.dose-nx') || {}).textContent || '',
  st: (el.querySelector('.dose-st') || {}).textContent || ''
}))"""


def fam(pg):
    return pg.evaluate(FAM_JS)


def cg(pg):
    return pg.evaluate(CG_JS)


def overflow(pg):
    return pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")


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


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()

        # ---------- 1) 밤 9시 10분 · 아침·점심·저녁 기록 · 취침전만 남음 ----------
        c, pg, errs = open_room(b, 'nightok')
        r = fam(pg)
        names = [x['name'] for x in r]
        check('가족 화면 약 칸 4개 유지', len(r) == 4, names)
        check('밤 9시: 지금 드실 취침전이 맨 위', names[:1] == ['취침전'], names)
        check('밤 9시: 기록한 약은 아래로', names[1:] == ['아침', '점심', '저녁'], names)
        check('맨 위 칸에 「다음/지금 약」 표시', 'nx' in r[0]['cls'] if r else False, r[0]['cls'] if r else '')
        check('취침전 칸은 「지금」으로 보임', any('지금' in x for x in [r[0]['time']] + r[0]['badges']), r[0])
        check('맨 위 칸은 기록 전(완료 아님)', 'done' not in r[0]['cls'] and 'miss' not in r[0]['cls'], r[0]['cls'])
        check('아래 칸은 완료 표시 그대로', all('완료' in x['time'] for x in r[1:]), [x['time'] for x in r[1:]])
        check('오늘 진행 3/4 그대로', '3/4' in pg.evaluate("() => document.body.innerText"))
        check('가족 화면 JS 오류 없음', not errs, errs[:3])
        c.close()

        # 요양보호사 화면 — 같은 순서 · 타일에 '지금 약'
        c, pg, errs = open_room(b, 'nightok', mode='caregiver')
        g = cg(pg)
        gnames = [x['name'] for x in g]
        check('요양보호사 약 타일 4개 유지', len(g) == 4, gnames)
        check('요양보호사: 취침전 타일이 맨 위', gnames[:1] == ['취침전'], gnames)
        check('요양보호사: 타일에 「지금 약」 표시', g[0]['nx'] == '지금 약', g[0]['nx'])
        check('요양보호사: 나머지 타일에는 표시 없음', all(not x['nx'] for x in g[1:]), [x['nx'] for x in g[1:]])
        check('요양보호사: 기록한 타일은 완료 표시 그대로',
              all('완료' in x['st'] for x in g[1:]), [x['st'] for x in g[1:]])
        nx_ratio = pg.evaluate(ratio_js('.dose-nx'))
        check('「지금 약」 표시 대비 4.5:1 이상', nx_ratio and nx_ratio['ratio'] >= 4.5, nx_ratio)
        check('「지금 약」 표시 글씨 14px 이상', nx_ratio and nx_ratio['fs'] >= 13.9, nx_ratio)
        check('요양보호사 화면 JS 오류 없음', not errs, errs[:3])
        c.close()

        # ---------- 2) 밤 9시 10분 · 점심약이 아직 기록되지 않음 → 순서 그대로 ----------
        c, pg, errs = open_room(b, 'nightmiss')
        r = fam(pg)
        names = [x['name'] for x in r]
        check('안 드신 지난 약이 있으면 순서 그대로', names == ['아침', '점심', '저녁', '취침전'], names)
        miss = [x for x in r if 'miss' in x['cls']]
        check('그 칸은 붉은 「기록 없음」 그대로', len(miss) == 1 and miss[0]['name'] == '점심'
              and '기록 없음' in miss[0]['badges'], [(x['name'], x['badges']) for x in r])
        check('순서를 바꾸지 않았으니 표시도 없음', pg.evaluate("() => document.querySelectorAll('#app .slot-line.nx').length") == 0)
        c.close()

        # ---------- 3) 오후 3시 · 다음 복용(저녁)이 맨 위 ----------
        c, pg, errs = open_room(b, 'mid', at=MID)
        r = fam(pg)
        names = [x['name'] for x in r]
        check('오후 3시: 다음 복용 저녁이 맨 위', names == ['저녁', '취침전', '아침', '점심'], names)
        check('오후 3시: 맨 위 칸에 「다음 약」', 'nx' in r[0]['cls'], r[0]['cls'])
        check('오후 3시: 다음 약은 아직 예정', '예정' in r[0]['time'] or '예정' in ' '.join(r[0]['badges']), r[0])
        c.close()
        c, pg, errs = open_room(b, 'mid', mode='caregiver', at=MID)
        g = cg(pg)
        check('요양보호사 오후 3시: 저녁 타일 맨 위', [x['name'] for x in g][:1] == ['저녁'], [x['name'] for x in g])
        check('요양보호사 오후 3시: 「다음 약」 표시', g[0]['nx'] == '다음 약', g[0]['nx'])
        c.close()

        # ---------- 4) 아침 10시 · 기록 전 → 원래 순서 ----------
        c, pg, errs = open_room(b, 'morn', at=MORN)
        r = fam(pg)
        names = [x['name'] for x in r]
        check('아침 10시: 원래 순서 그대로', names == ['아침', '점심', '저녁', '취침전'], names)
        check('아침 10시: 표시 없음', pg.evaluate("() => document.querySelectorAll('#app .slot-line.nx').length") == 0)
        check('아침 10시: 지난 아침약은 붉은 기록 없음', 'miss' in r[0]['cls'], r[0])
        c.close()

        # ---------- 5) 지난 날짜 보기 → 그 날 시간 순서 ----------
        c, pg, errs = open_room(b, 'nightok')
        pg.click('[data-a="day-move"][data-v="-1"]')
        pg.wait_for_timeout(600)
        r = fam(pg)
        names = [x['name'] for x in r]
        check('지난 날짜는 시간 순서 그대로', names == ['아침', '점심', '저녁', '취침전'], names)
        check('지난 날짜에는 우선 노출 표시 없음',
              pg.evaluate("() => document.querySelectorAll('#app .slot-line.nx').length") == 0)
        c.close()

        # ---------- 6) 순서를 바꿔도 체크·취소가 그대로 ----------
        c, pg, errs = open_room(b, 'nightok', mode='caregiver')
        pg.click('#app .dose[data-v="bed"]')      # 맨 위에 올려 둔 = 취침전
        pg.wait_for_timeout(800)
        g = cg(pg)
        bed = [x for x in g if x['name'] == '취침전'][0]
        check('맨 위 칸을 누르면 기록됨', 'done' in bed['cls'] and '완료' in bed['st'], bed)
        check('기록 뒤에는 표시가 사라짐', not bed['nx'], bed['nx'])
        check('기록 뒤 오늘 4/4', '4/4' in pg.evaluate("() => document.body.innerText"))
        stored = pg.evaluate("() => localStorage.getItem('ansimping:nightok') || ''")
        check('기록이 이 폰에 남음(취침전)', '"bed"' in stored, stored[-160:])
        pg.wait_for_timeout(1600)                  # 같은 칸 연타 방어(1.5초) 지난 뒤
        pg.click('#app .dose[data-v="bed"]')      # 1) 취소 준비 안내
        pg.wait_for_timeout(400)
        pg.click('#app .dose[data-v="bed"]')      # 2) 취소
        pg.wait_for_timeout(800)
        g = cg(pg)
        bed = [x for x in g if x['name'] == '취침전'][0]
        check('두 번째 누름으로 취소됨', 'done' not in bed['cls'], bed)
        check('취소하면 다시 맨 위로 돌아옴', g[0]['name'] == '취침전' and g[0]['nx'] == '지금 약', [x['name'] for x in g])
        check('아침·점심·저녁 기록은 그대로', all('완료' in x['st'] for x in g[1:]), [x['st'] for x in g[1:]])
        check('체크·취소 JS 오류 없음', not errs, errs[:3])
        c.close()

        # ---------- 7) 어르신 화면 큰 카드는 지금 드실 약 ----------
        c, pg, errs = open_room(b, 'nightok', mode='senior')
        badge = pg.evaluate("() => (document.querySelector('#app .sr-badge')||{}).textContent || ''")
        check('어르신 화면: 지금 드실 약이 취침전', '취침전' in badge, badge)
        check('어르신 화면 JS 오류 없음', not errs, errs[:3])
        c.close()

        # ---------- 8) 좁은 화면·글씨 200%에서 넘치지 않음 ----------
        for w in (360, 390):
            c, pg, errs = open_room(b, 'nightok', mode='caregiver', w=w,
                                    extra_ls={'ansim:big:nightok': '2'})
            check('%dpx·글씨 200%%: 요양보호사 가로 넘침 없음' % w, overflow(pg) <= 0, overflow(pg))
            check('%dpx·글씨 200%%: 「지금 약」 표시 유지' % w,
                  pg.evaluate("() => (document.querySelector('.dose-nx')||{}).textContent || ''") == '지금 약')
            check('%dpx·글씨 200%%: JS 오류 없음' % w, not errs, errs[:3])
            c.close()
        for w in (360, 390):
            c, pg, errs = open_room(b, 'nightok', w=w, extra_ls={'ansim:big:nightok': '2'})
            check('%dpx·글씨 200%%: 가족 가로 넘침 없음' % w, overflow(pg) <= 0, overflow(pg))
            c.close()

        # ---------- 9) 다크 모드 ----------
        c, pg, errs = open_room(b, 'nightok', dark=True)
        dnx = pg.evaluate(ratio_js('.slot-line.nx .s-name'))
        check('다크: 맨 위 칸 이름 대비 4.5:1 이상', dnx and dnx['ratio'] >= 4.5, dnx)
        c.close()
        c, pg, errs = open_room(b, 'nightok', mode='caregiver', dark=True)
        dcg = pg.evaluate(ratio_js('.dose-nx'))
        check('다크: 「지금 약」 표시 대비 4.5:1 이상', dcg and dcg['ratio'] >= 4.5, dcg)
        c.close()

        b.close()

    print()
    if FAILS:
        print('실패 %d / %d' % (len(FAILS), CHECKS[0]))
        for n, d in FAILS:
            print(' -', n, '|', d)
        sys.exit(1)
    print('== v7.0.7 점검: %d개 중 실패 0' % CHECKS[0])


if __name__ == '__main__':
    main()
