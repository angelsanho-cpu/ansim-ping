"""안심핑 v7.0.8 — 부작용 신고 번호 · 내일 첫 약포지 · 데모 시드 · 첫 방문 동선

왜: PDF 분석표와 코드 대조에서 확인된 실제 결함 3건을 고칩니다.
  ① help/privacy/README 의 부작용 신고 번호가 1644-6222(오타)였습니다.
     한국의약품안전관리원 공식 번호는 1644-6223(또는 14-3330)입니다.
  ② 어르신 화면 '내일 첫 약'과 자녀·요양보호사 약포지 카드가 오늘 남은 포를 건너뛰고
     오늘 포 번호(예: 02번)를 그대로 보여 주던 것 → 오늘 남은 포 다음 번호로.
     데모 방은 날마다 다시 시드하고, 그 시각이 지난 칸만 복용 완료로 넣습니다
     (오후 4시에 저녁·취침전 완료가 찍히는 시각 역전 방지).
  ③ 첫 방문 기기에서 '가입 없이 체험해 보기'가 묻히지 않게 큰 버튼으로,
     사라진 방 주소가 남아 메인 버튼이 오류 화면으로 가던 것을 막고,
     도움말 요금 표를 '무료: 방 1개'로 통일.

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \\
  python3 tests/v708/test_v708.py
"""
import http.server, socketserver, threading, json, os, sys, re
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KST = timezone(timedelta(hours=9))
NOW = datetime(2026, 12, 15, 16, 0, tzinfo=KST)     # 오후 4시 — 저녁(19시)·취침전(21시) 전
MORN = datetime(2026, 12, 15, 9, 0, tzinfo=KST)    # 아침 약만 지난 시각
DAWN = datetime(2026, 12, 15, 7, 0, tzinfo=KST)    # 아직 아무 약도 지나지 않음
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


def ms(dt):
    return int(dt.timestamp() * 1000)


def cfg(pouch=None, **kw):
    c = {
        'elder': '김정자',
        'slots': {'fast': {'on': False}, 'am': {'on': True, 'meal': '식후'}, 'lunch': {'on': True, 'meal': '식후'},
                  'dinner': {'on': True, 'meal': '식후'}, 'bed': {'on': True, 'meal': ''}},
        'alarm': {'fast': {'on': False, 'time': '06:30'}, 'am': {'on': True, 'time': '08:00'},
                  'lunch': {'on': True, 'time': '12:30'}, 'dinner': {'on': True, 'time': '19:00'},
                  'bed': {'on': True, 'time': '21:00'}},
        'pouch': pouch or {'on': True, 'total': 60, 'start': 1},
        'vitals': {'on': False},
        'pharmacy': {'name': '', 'phone': '', 'addr': ''},
    }
    c.update(kw)
    return c


def take(slot, hh, mm, p=None, skip=False, oid=None):
    o = {'id': oid or ('take_' + slot), 't': ms(datetime(2026, 12, 15, hh, mm, tzinfo=KST)),
         'k': 'slot', 'date': DAY, 'slot': slot, 'v': (True if not skip else 'skip'), 'by': 'senior'}
    if skip:
        o['reason'] = '속이 안 좋으심'
    if p:
        o['p'] = p
        o['pt'] = 60
    return o


BORN = ms(NOW) - 2 * 86400000


def ops_of(c, records):
    return [{'id': 'c1', 't': BORN, 'k': 'config', 'v': c}] + records


def new_ctx(b, w=390, h=844, tz='Asia/Seoul'):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id=tz)
    c.route('**supabase.co/**', lambda route: route.abort())
    return c


def errwatch(pg):
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: errs.append('console: ' + m.text)
          if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    pg.on('dialog', lambda d: d.accept())
    return errs


def seed(pg, room, ops, now):
    blob = json.dumps(ops, ensure_ascii=False)
    js = "try { localStorage.setItem('ansimping:%s', %s);" % (room, json.dumps(blob, ensure_ascii=False))
    js += " localStorage.setItem('ansim:consent:room:%s', String(%d)); } catch (e) {}" % (room, ms(now))
    pg.add_init_script(script=js)


def open_room(b, room, ops, now=NOW, mode='senior', extra_ls=None, path=None):
    c = new_ctx(b)
    pg = c.new_page()
    errs = errwatch(pg)
    pg.clock.install(time=now)
    if ops is not None:
        seed(pg, room, ops, now)
    ls = {'ansim:dark': '0'}
    ls.update(extra_ls or {})
    if ls:
        js = ''.join("try{localStorage.setItem(%s,%s)}catch(e){}" % (json.dumps(k), json.dumps(v)) for k, v in ls.items())
        pg.add_init_script(script=js)
    pg.goto(BASE + (path or '/index.html?room=%s&mode=%s' % (room, mode)), wait_until='load')
    pg.wait_for_timeout(1100)
    return c, pg, errs


FAM_JS = """() => Array.from(document.querySelectorAll('#app .slot-line')).map(el => ({
  name: (el.querySelector('.s-name') || {}).textContent || '',
  time: (el.querySelector('.s-time') || {}).textContent || '',
  badges: Array.from(el.querySelectorAll('.s-badge')).map(b => b.textContent.trim())
}))"""


def fam(pg):
    return pg.evaluate(FAM_JS)


def srtxt(pg):
    return pg.evaluate("() => (document.querySelector('#app .sr-next')||{}).textContent || ''")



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


def body(pg):
    return pg.evaluate("() => document.body.innerText")


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()

        # ================= ① 부작용 신고 번호 =================
        for f in ('help.html', 'privacy.html', 'README.md', 'sw.js'):
            s = open(os.path.join(ROOT, f), encoding='utf-8').read()
            check(f + ': 옛 번호 1644-6222 없음', '1644-6222' not in s, s[s.find('1644') - 40:s.find('1644') + 40] if '1644' in s else '')
            check(f + ': 공식 번호 1644-6223 있음', '1644-6223' in s)
        hp = open(os.path.join(ROOT, 'help.html'), encoding='utf-8').read()
        pv = open(os.path.join(ROOT, 'privacy.html'), encoding='utf-8').read()
        check('도움말: 14-3330 함께 안내', '14-3330' in hp)
        check('처리방침: 14-3330 함께 안내', '14-3330' in pv)
        check('도움말: 1644-6223 앞에 한국의약품안전관리원 표기', '한국의약품안전관리원 <b>1644-6223</b>' in hp,
              hp[hp.find('1644-6223') - 90:hp.find('1644-6223')])

        # ================= ③-3 요금 문구 통일 =================
        check('도움말 요금 표: 무료 방 1개', '무료: 방 1개' in hp)
        check('도움말 요금 표: 기기당 여러 개(모순) 사라짐', '기기당 여러 개' not in hp)
        check('도움말: 방 1개 본문과 표가 같은 기준', hp.count('방 1개') >= 2, hp.count('방 1개'))

        # ================= ② 내일 첫 약포지 번호 =================
        # (1) 오늘 네 칸 모두 복용 01~04 → 내일 05
        ops = ops_of(cfg(), [take('am', 8, 5, 1), take('lunch', 12, 35, 2),
                             take('dinner', 15, 0, 3, oid='t_dn'), take('bed', 15, 10, 4, oid='t_bd')])
        c, pg, errs = open_room(b, 'ptom1a001', ops)
        t = srtxt(pg)
        check('모두 복용: 내일 첫 약은 아침', '내일 첫 약은' in t and '아침' in t, t)
        check('모두 복용: 내일 약포지 05번', '약포지 05번' in t, t)
        check('모두 복용: JS 오류 없음', not errs, errs[:2])
        c.close()

        # (2) 아침 01만 복용 · 나머지 세 칸 '못 먹음 · 번호 그대로' → 내일 05 (예전엔 02)
        ops = ops_of(cfg(), [take('am', 8, 5, 1), take('lunch', 15, 0, skip=True, oid='s_l'),
                             take('dinner', 15, 1, skip=True, oid='s_d'), take('bed', 15, 2, skip=True, oid='s_b')])
        c, pg, errs = open_room(b, 'ptom2a001', ops)
        t = srtxt(pg)
        check('못 먹음 3칸: 내일 첫 약 표시', '내일 첫 약은' in t, t)
        check('못 먹음 3칸: 오늘 남은 포를 세어 05번(예전 02번)', '약포지 05번' in t, t)
        check('못 먹음 3칸: JS 오류 없음', not errs, errs[:2])
        c.close()

        # (3) 번호를 넘겨 못 먹음(p 있음) → 오늘 01~04 모두 씀 → 내일 05
        ops = ops_of(cfg(), [take('am', 8, 5, 1), take('lunch', 12, 35, 2),
                             take('dinner', 15, 0, 3, skip=True, oid='s_d'), take('bed', 15, 1, 4, skip=True, oid='s_b')])
        c, pg, errs = open_room(b, 'ptom3a001', ops)
        check('번호 넘김: 내일 05번', '약포지 05번' in srtxt(pg), srtxt(pg))
        c.close()

        # (4) 약포지 봉투 끝 — 58·59·60 을 다 씀 → 번호를 말하지 않음
        ops = ops_of(cfg(pouch={'on': True, 'total': 60, 'start': 58}),
                     [take('am', 8, 5, 58), take('lunch', 12, 35, 59),
                      take('dinner', 15, 0, 60, oid='t_dn'), take('bed', 15, 10, None, oid='t_bd')])
        c, pg, errs = open_room(b, 'ptom4a001', ops)
        t = srtxt(pg)
        check('봉투 끝: 내일 첫 약 시각은 그대로', '내일 첫 약은' in t, t)
        check('봉투 끝: 없는 번호를 만들지 않음', '약포지' not in t, t)
        c.close()

        # (5) 자녀 화면 요약·안내 — 오늘 다 드셨으면 '내일 약포지'
        ops = ops_of(cfg(), [take('am', 8, 5, 1), take('lunch', 15, 0, skip=True, oid='s_l'),
                             take('dinner', 15, 1, skip=True, oid='s_d'), take('bed', 15, 2, skip=True, oid='s_b')])
        c, pg, errs = open_room(b, 'pfam1a001', ops, mode='family')
        lab = pg.evaluate("() => (document.querySelector('#app .tsum-pouch')||{}).parentElement ? document.querySelector('#app .tsum-pouch').closest('.kv').querySelector('.k').textContent : ''")
        num = pg.evaluate("() => (document.querySelector('#app .tsum-pouch')||{}).textContent || ''")
        foot = pg.evaluate("() => Array.from(document.querySelectorAll('#app .footnote')).map(x=>x.textContent).join(' ')")
        check('자녀 요약: 오늘 다 드심 → 내일 약포지', lab == '내일 약포지', lab)
        check('자녀 요약: 번호 05', num.strip() == '05', num)
        check('자녀 안내: 내일 첫 약포지 05/60', '내일 첫 약포지' in foot and '05/60' in foot, foot[-120:])
        check('자녀 화면 JS 오류 없음', not errs, errs[:2])
        c.close()

        # (6) 자녀 화면 — 오늘 남은 약이 있으면 그대로 오늘 '약포지'
        ops = ops_of(cfg(), [take('am', 8, 5, 1)])
        c, pg, errs = open_room(b, 'pfam2a001', ops, mode='family')
        lab = pg.evaluate("() => document.querySelector('#app .tsum-pouch') ? document.querySelector('#app .tsum-pouch').closest('.kv').querySelector('.k').textContent : ''")
        num = pg.evaluate("() => (document.querySelector('#app .tsum-pouch')||{}).textContent || ''")
        foot = pg.evaluate("() => Array.from(document.querySelectorAll('#app .footnote')).map(x=>x.textContent).join(' ')")
        check('자녀 요약: 오늘 남은 약 → 약포지', lab == '약포지', lab)
        check('자녀 요약: 번호 02', num.strip() == '02', num)
        check('자녀 안내: 이번 약포지는 02/60 (v7.2.6 예정 시각 안내)', '이번 약포지는' in foot and '02/60' in foot and '점심 12:30' in foot, foot[-160:])
        c.close()

        # (7) 요양보호사 화면 — 오늘 다 드셨으면 카드도 내일 기준
        ops = ops_of(cfg(), [take('am', 8, 5, 1), take('lunch', 12, 35, 2),
                             take('dinner', 15, 0, 3, oid='t_dn'), take('bed', 15, 10, 4, oid='t_bd')])
        c, pg, errs = open_room(b, 'pcg1a0001', ops, mode='caregiver')
        lab = pg.evaluate("() => (document.querySelector('#app .pouch-hero .ph-lab')||{}).textContent || ''")
        num = pg.evaluate("() => (document.querySelector('#app .pouch-hero .ph-num')||{}).textContent || ''")
        check('요양보호사 카드: 내일 첫 약포지', lab == '내일 첫 약포지', lab)
        check('요양보호사 카드: 05', num.replace(' ', '').startswith('05'), num)
        check('요양보호사 화면 JS 오류 없음', not errs, errs[:2])
        c.close()

        # ================= ② 데모 방 시드 =================
        # (8) 오후 4시 — 아침·점심만 완료, 저녁·취침전은 '예정'(미래 완료 금지)
        c = new_ctx(b)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.clock.install(time=NOW)
        pg.goto(BASE + '/index.html?room=pouchdemo77&mode=family', wait_until='load')
        pg.wait_for_timeout(3200)
        rows = fam(pg)
        names = [r['name'] for r in rows]
        done = [r['name'] for r in rows if '완료' in r['time']]
        check('데모: 오늘 약 칸 4개', len(rows) == 4, names)
        check('데모 16시: 완료는 아침·점심뿐', done == ['아침', '점심'], done)
        fut = [r['name'] for r in rows if r['name'] in ('저녁', '취침전') and '예정' not in r['time']]
        check('데모 16시: 저녁·취침전은 예정(미래 완료 없음)', fut == [], [(r['name'], r['time']) for r in rows])
        ops = pg.evaluate("() => JSON.parse(localStorage.getItem('ansimping:pouchdemo77') || '[]')")
        late = [o for o in ops if o.get('k') == 'slot' and o.get('date') == DAY and (o.get('t') or 0) > ms(NOW)]
        check('데모: 지금보다 뒤 시각 기록 0건', late == [], late)
        ph = pg.evaluate("() => Array.from(document.querySelectorAll('#app .footnote, #app .tsum-pouch')).map(x=>x.textContent).join(' ')")
        check('데모: 약포지 09(오늘 07·08 사용)', '09' in ph and '09/60' in ph.replace(' ', ''), ph[-160:])
        check('데모: JS 오류 없음', not errs, errs[:2])
        c.close()

        # (9) 오전 9시 — 아침만 완료
        c = new_ctx(b)
        pg = c.new_page()
        pg.clock.install(time=MORN)
        pg.goto(BASE + '/index.html?room=pouchdemo77&mode=family', wait_until='load')
        pg.wait_for_timeout(3200)
        done9 = [r['name'] for r in fam(pg) if '완료' in r['time']]
        check('데모 9시: 완료는 아침뿐', done9 == ['아침'], done9)
        c.close()

        # (10) 새벽 7시 — 아무것도 완료 아님
        c = new_ctx(b)
        pg = c.new_page()
        pg.clock.install(time=DAWN)
        pg.goto(BASE + '/index.html?room=pouchdemo77&mode=family', wait_until='load')
        pg.wait_for_timeout(3200)
        done7 = [r['name'] for r in fam(pg) if '완료' in r['time']]
        check('데모 7시: 완료 0칸', done7 == [], done7)
        c.close()

        # (11) 어제 시드한 데모를 오늘 열면 오늘 기준으로 새로 시드
        c = new_ctx(b)
        pg = c.new_page()
        pg.clock.install(time=NOW)
        old = [{'id': 'old-cfg', 't': ms(NOW) - 86400000, 'k': 'config', 'v': cfg(pouch={'on': True, 'total': 60, 'start': 1, 'pack': 'mixed'}, elder='김순자')},
               {'id': 'old-am', 't': ms(NOW) - 86400000 + 3600000, 'k': 'slot', 'date': '2026-12-14', 'slot': 'am', 'v': True, 'p': 3, 'pt': 60, 'by': 'caregiver'}]
        js = "try{localStorage.setItem('ansimping:pouchdemo77', %s);localStorage.setItem('ansim:demo-local:v47','1');localStorage.setItem('ansim:demo-seed-day','2026-12-14');}catch(e){}" % json.dumps(json.dumps(old, ensure_ascii=False))
        pg.add_init_script(script=js)
        pg.goto(BASE + '/index.html?room=pouchdemo77&mode=family', wait_until='load')
        pg.wait_for_timeout(3400)
        doneN = [r['name'] for r in fam(pg) if '완료' in r['time']]
        day = pg.evaluate("() => localStorage.getItem('ansim:demo-seed-day')")
        check('데모 다음 날: 오늘 기준으로 다시 시드', day == DAY, day)
        check('데모 다음 날: 어제 기록이 오늘로 남지 않음', doneN == ['아침', '점심'], doneN)
        c.close()

        # ================= ③ 첫 방문 동선 =================
        # (12) 처음 온 기기 — 체험이 맨 앞 큰 버튼, 새로 시작하기도 보임
        c = new_ctx(b)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.clock.install(time=NOW)
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        info = pg.evaluate("""() => {
          const a = document.querySelector('.landing a.land-demo');
          const nb = document.querySelector('.landing button[data-a="newroom"]');
          const note = document.querySelector('.landing .land-demo-note');
          const box = el => { if (!el) return null; const r = el.getBoundingClientRect(); return {w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top)}; };
          return {a: box(a), nb: box(nb), note: !!note, cls: a ? a.className : '', txt: a ? a.textContent.trim() : '', href: a ? a.getAttribute('href') : '',
                  last: !!document.querySelector('.landing button[data-a="open-last"]')};
        }""")
        check('첫 방문: 체험 버튼 있음', bool(info['a']) and '체험' in info['txt'], info['txt'])
        check('첫 방문: 체험 버튼이 큰 초록 버튼', 'btn-primary' in info['cls'] and 'land-demo-first' in info['cls'], info['cls'])
        check('첫 방문: 체험 버튼 높이 54px 이상', info['a'] and info['a']['h'] >= 54, info['a'])
        check('첫 방문: 체험 버튼이 새로 시작하기보다 위', info['a'] and info['nb'] and info['a']['top'] < info['nb']['top'], (info['a'], info['nb']))
        check('첫 방문: 체험 안내 한 줄', info['note'] is True)
        check('첫 방문: 마지막 방 버튼 없음', info['last'] is False)
        check('첫 방문: 체험 링크가 데모 방', 'pouchdemo77' in (info['href'] or ''), info['href'])
        check('첫 방문: JS 오류 없음', not errs, errs[:2])
        pg.click('.landing a.land-demo')
        pg.wait_for_timeout(2200)
        check('첫 방문: 체험 누르면 데모 방이 열림', 'pouchdemo77' in pg.url, pg.url)
        c.close()

        # (13) 사라진 방 주소가 저장돼 있어도 메인 버튼이 오류 방으로 가지 않음
        c = new_ctx(b)
        pg = c.new_page()
        pg.clock.install(time=NOW)
        pg.add_init_script(script="try{localStorage.setItem('ansim:last_room_url','?room=gone7788#k=abc');}catch(e){}")
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1300)
        has_last = pg.evaluate("() => !!document.querySelector('.landing button[data-a=\"open-last\"]')")
        cleared = pg.evaluate("() => localStorage.getItem('ansim:last_room_url')")
        demo_primary = pg.evaluate("() => { const a = document.querySelector('.landing a.land-demo'); return a ? a.className : ''; }")
        check('남은 흔적 없는 방: 마지막 방 버튼 숨김', has_last is False)
        check('남은 흔적 없는 방: 저장된 주소 정리', cleared in (None, ''), cleared)
        check('남은 흔적 없는 방: 첫 방문처럼 체험 버튼 노출', 'land-demo-first' in demo_primary, demo_primary)
        c.close()

        # (14) 이 기기에 기록이 있는 방이면 그대로 '마지막으로 열었던 방'
        c = new_ctx(b)
        pg = c.new_page()
        pg.clock.install(time=NOW)
        seed(pg, 'livroom01', ops_of(cfg(), []), NOW)
        pg.add_init_script(script="try{localStorage.setItem('ansim:last_room_url','?room=livroom01');}catch(e){}")
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1300)
        lab = pg.evaluate("() => (document.querySelector('.landing button[data-a=\"open-last\"]')||{}).textContent || ''")
        check('기록 있는 방: 마지막 방 버튼 노출', '마지막으로 열었던 방' in lab, lab)
        check('기록 있는 방: 성함 함께 표시', '김정자' in lab, lab)
        pg.click('.landing button[data-a="open-last"]')
        pg.wait_for_timeout(1800)
        check('기록 있는 방: 눌러서 그 방이 열림', 'room=livroom01' in pg.url, pg.url)
        c.close()

        # (15) 없는 방 링크로 들어와도 막다른 길이 아님 — 처음 화면으로 돌아갈 링크
        #     서버가 '그 방 없다'고 답하는 상황을 흉내 냅니다(함수 호출은 200 + exists:false).
        c = new_ctx(b)
        c.route('**/rest/v1/rpc/ansim_pull', lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
        c.route('**/rest/v1/rpc/ansim_push', lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
        c.route('**/rest/v1/rpc/ansim_room',
                lambda r: r.fulfill(status=200, content_type='application/json', body='{"exists": false, "mode": ""}'))
        c.route('**/rest/v1/**', lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
        pg = c.new_page()
        errs = errwatch(pg)
        pg.clock.install(time=NOW)
        pg.goto(BASE + '/index.html?room=gone9900', wait_until='load')
        pg.wait_for_timeout(2500)
        g = pg.evaluate("""() => {
          const a = document.querySelector('#app a.gate-away');
          return {t: (document.querySelector('#app .gate-t')||{}).textContent || '',
                  away: a ? a.textContent.trim() : '', href: a ? a.getAttribute('href') : ''};
        }""")
        check('없는 방: 방을 찾지 못했어요 안내', '방을 찾지 못했어요' in g['t'], g['t'])
        check('없는 방: 처음 화면으로 가는 링크', '처음 화면으로' in g['away'] and g['href'] == './', g)
        check('없는 방: JS 오류 없음', not errs, errs[:2])
        c.close()


        # (16) 첫 방문 화면 접근성 — 360/390 · 라이트/다크에서 넘침 0 · 대비 4.5:1 · 44px
        for w in (360, 390):
            for dark in (False, True):
                c = new_ctx(b, w=w)
                pg = c.new_page()
                errs = errwatch(pg)
                pg.clock.install(time=NOW)
                pg.add_init_script(script="try{localStorage.setItem('ansim:dark','%d');}catch(e){}" % (1 if dark else 0))
                pg.goto(BASE + '/index.html', wait_until='load')
                pg.wait_for_timeout(1200)
                tag = '%dpx %s' % (w, '다크' if dark else '라이트')
                check(tag + ': 첫 화면 가로 넘침 0', overflow(pg) <= 0, overflow(pg))
                note = pg.evaluate(ratio_js('.landing .land-demo-note'))
                check(tag + ': 체험 안내 글씨 4.5:1 이상', note and note['ratio'] >= 4.5, note)
                check(tag + ': 체험 안내 글씨 14px 이상', note and note['fs'] >= 14, note)
                btn = pg.evaluate("""() => {
                  const el = document.querySelector('.landing .land-demo-first');
                  if (!el) return null;
                  const cs = getComputedStyle(el);
                  const lum = c => { const f = v => { v/=255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); };
                    return 0.2126*f(c[0]) + 0.7152*f(c[1]) + 0.0722*f(c[2]); };
                  const rgs = (cs.backgroundColor.match(/[\d.]+/g) || []);
                  const bgs = (cs.backgroundImage.match(/rgba?\([^)]+\)/g) || []).map(x => x.match(/[\d.]+/g).slice(0,3).map(Number));
                  const fg = (cs.color.match(/[\d.]+/g) || []).slice(0,3).map(Number);
                  const cands = (rgs.length >= 3 ? [rgs.slice(0,3).map(Number)] : []).concat(bgs);
                  if (!cands.length || fg.length < 3) return null;
                  const Lf = lum(fg);
                  const worst = Math.min.apply(null, cands.map(b => { const Lb = lum(b);
                    return Math.round(((Math.max(Lf,Lb)+0.05)/(Math.min(Lf,Lb)+0.05))*100)/100; }));
                  return {ratio: worst, fg: cs.color, bg: cs.backgroundImage.slice(0, 80), fs: parseFloat(cs.fontSize), fw: cs.fontWeight};
                }""")
                check(tag + ': 체험 버튼 글씨가 흰색', btn and btn['fg'] == 'rgb(255, 255, 255)', btn and btn['fg'])
                check(tag + ': 체험 버튼 대비 3:1 이상(큰 글씨 기준)', btn and btn['ratio'] >= 3.0, btn)
                h = pg.evaluate("() => Math.round((document.querySelector('.landing .land-demo-first')||{getBoundingClientRect:()=>({height:0})}).getBoundingClientRect().height)")
                check(tag + ': 체험 버튼 높이 44px 이상', h >= 44, h)
                check(tag + ': JS 오류 없음', not errs, errs[:2])
                c.close()

        # ================= 버전 =================
        app = open(os.path.join(ROOT, 'app.js'), encoding='utf-8').read()
        sw = open(os.path.join(ROOT, 'sw.js'), encoding='utf-8').read()
        idx = open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()
        check('빌드 v7.2.0', "var BUILD = 'v7.2.6';" in app)
        check('서비스 워커 캐시 ansim-v726-1', "var CACHE = 'ansim-v726-1';" in sw)
        check('정적 자원 v=137 (index)', '?v=137' in idx and '?v=119' not in idx)

        # 서비스 워커·인쇄 키트 스크립트 문법 (CI의 node --check와 같은 목적을 브라우저로)
        c = new_ctx(b)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(600)
        pg.evaluate("""() => new Promise(res => {
          let n = 0;
          ['sw.js?v=137', 'print-kit.js?v=137'].forEach(src => {
            const s = document.createElement('script');
            s.src = src;
            s.onload = s.onerror = () => { if (++n === 2) res(true); };
            document.body.appendChild(s);
          });
          setTimeout(() => res(true), 4000);
        })""")
        pg.wait_for_timeout(400)
        check('sw.js·print-kit.js 문법 오류 없음', not [e for e in errs if 'SyntaxError' in e], errs[:3])
        c.close()

        b.close()

    print()
    if FAILS:
        print('실패 %d / %d' % (len(FAILS), CHECKS[0]))
        for n, d in FAILS:
            print(' -', n, '|', d)
        sys.exit(1)
    print('== v7.0.8 점검: %d개 중 실패 0' % CHECKS[0])


if __name__ == '__main__':
    main()
