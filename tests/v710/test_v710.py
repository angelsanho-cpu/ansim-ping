"""안심핑 v7.1.0 — 재평가 분석표 지적 반영 (데모 시각 · 약포지 번호 · 첫 방문 · 정책 문구)

왜: '웹앱 3개 300점 분석표(재평가, 2026-12-15)'의 안심핑 지적 4건을 고쳤습니다.
  ① 데모 방(pouchdemo77)에 예전 브라우저(localStorage)의 기록이 남아
     '아침약 17:10 완료 · 저녁약 04:23 완료 · 취침전 06:21 완료'처럼 시각이 뒤집혀 보였습니다.
     → 저장 표시 키를 ansim:demo-local:v721 으로 올려 v7.1.0을 처음 연 순간 옛 데모 기록을 비우고
       오늘 기준으로 다시 시드합니다. 시드는 아침 08:10 → 점심 12:40 → 저녁 19:10 → 취침전 21:05 순서이고,
       지금보다 뒤 시각 기록은 시드 끝에서 한 번 더 걸러 절대 들어가지 않습니다.
  ② 아침 07/60·점심 08/60 뒤에 저녁·취침전이 비어 보이고, '내일 첫 약포지'가 09/60으로 나왔습니다.
     → pouchPlanToday()로 아직 기록이 없는 오늘 칸에도 예정 번호(09/60·10/60)를 보여 주고,
       내일 첫 약포지(pouchTomorrow)와 같은 번호 규칙을 씁니다(모두 드시면 11/60).
  ③ 첫 방문 화면 첫 버튼이 '마지막으로 열었던 방 열기'(체험 데모)로 바뀌어 있었습니다.
     → 데모 방은 '마지막 방'으로 저장·복원하지 않고, 남아 있던 주소도 지웁니다.
  ④ 처리방침 ⑤의 모호한 문장 '요금 안내에 따른 범위'와 도움말의 '지금은 결제 화면이 없습니다'를 정리했습니다.

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \\
  python3 tests/v710/test_v710.py
"""
import http.server, socketserver, threading, json, os, sys, re
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KST = timezone(timedelta(hours=9))
DAY = '2026-12-15'
NOW = datetime(2026, 12, 15, 16, 0, tzinfo=KST)     # 오후 4시 — 저녁(19:10)·취침전(21:05) 전
MORN = datetime(2026, 12, 15, 9, 0, tzinfo=KST)     # 아침만 지난 시각
DAWN = datetime(2026, 12, 15, 7, 0, tzinfo=KST)     # 아무 약도 지나지 않음
NIGHT = datetime(2026, 12, 15, 22, 30, tzinfo=KST)  # 네 칸 모두 지난 시각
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


def read(p):
    return open(os.path.join(ROOT, p), encoding='utf-8', errors='replace').read()


def ms(dt):
    return int(dt.timestamp() * 1000)


def new_ctx(b, w=390, h=844):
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


def init_ls(pg, data):
    js = ''.join("try{localStorage.setItem(%s,%s)}catch(e){}" % (json.dumps(k), json.dumps(v)) for k, v in data.items())
    pg.add_init_script(script=js)


def open_demo(b, now=NOW, mode='family', ls=None, w=390):
    c = new_ctx(b, w=w)
    pg = c.new_page()
    errs = errwatch(pg)
    pg.clock.install(time=now)
    if ls:
        init_ls(pg, ls)
    pg.goto(BASE + '/index.html?room=pouchdemo77&mode=%s' % mode, wait_until='load')
    pg.wait_for_timeout(3200)
    return c, pg, errs


def open_plain(b, path='/index.html', now=NOW, ls=None, w=390):
    c = new_ctx(b, w=w)
    pg = c.new_page()
    errs = errwatch(pg)
    pg.clock.install(time=now)
    if ls:
        init_ls(pg, ls)
    pg.goto(BASE + path, wait_until='load')
    pg.wait_for_timeout(1400)
    return c, pg, errs


def overflow(pg):
    return pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")


FAM_JS = """() => Array.from(document.querySelectorAll('#app .slot-line')).map(el => ({
  name: (el.querySelector('.s-name')||{}).textContent || '',
  time: (el.querySelector('.s-time')||{}).textContent || '',
  badges: Array.from(el.querySelectorAll('.s-badge')).map(b => b.textContent.trim())}))"""


def fam(pg):
    return pg.evaluate(FAM_JS)


def rows_by_name(rows):
    return {r['name']: r for r in rows}


STALE = {
    # v7.0.9까지 쓰던 옛 표시 키 + 오늘 날짜로 남아 있던 시각 뒤집힌 데모 기록
    'ansim:demo-local:v47': '1',
    'ansim:demo-seed-day': DAY,
    'ansimping:pouchdemo77': json.dumps([
        {'id': 'old-cfg', 't': ms(NOW) - 7200000, 'k': 'config',
         'v': {'elder': '김순자', 'pouch': {'on': True, 'total': 60, 'start': 1, 'at': 0, 'pack': 'mixed'},
               'slots': {'am': {'on': True}, 'lunch': {'on': True}, 'dinner': {'on': True}, 'bed': {'on': True}}}},
        {'id': 'old-am', 't': ms(datetime(2026, 12, 15, 17, 10, tzinfo=KST)), 'k': 'slot', 'date': DAY, 'slot': 'am', 'v': True, 'p': 7, 'pt': 60, 'by': 'caregiver'},
        {'id': 'old-dn', 't': ms(datetime(2026, 12, 15, 4, 23, tzinfo=KST)), 'k': 'slot', 'date': DAY, 'slot': 'dinner', 'v': True, 'p': 8, 'pt': 60, 'by': 'caregiver'},
        {'id': 'old-bd', 't': ms(datetime(2026, 12, 15, 6, 21, tzinfo=KST)), 'k': 'slot', 'date': DAY, 'slot': 'bed', 'v': True, 'p': 9, 'pt': 60, 'by': 'caregiver'}
    ], ensure_ascii=False),
    'ansim:failed:pouchdemo77': json.dumps([
        {'id': 'old-failed', 't': ms(NOW), 'k': 'slot', 'date': DAY, 'slot': 'am', 'v': True, '_code': '42501'}
    ], ensure_ascii=False),
    'ansim:queue:pouchdemo77': json.dumps([
        {'id': 'old-queued', 't': ms(NOW), 'k': 'slot', 'date': DAY, 'slot': 'lunch', 'v': True, 'p': 8, 'pt': 60}
    ], ensure_ascii=False),
}

RATIO_JS = """(sel) => {
  const el = document.querySelector(sel);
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
           fg: getComputedStyle(el).color, fs: parseFloat(getComputedStyle(el).fontSize) };
}"""

UNIT_JS = r"""() => {
  const A = window.__ansim;
  const on = { fast: {on: false}, am: {on: true}, lunch: {on: true}, dinner: {on: true}, bed: {on: true} };
  const mk = (pouch, recs, slots) => ({ cfg: { pouch: pouch, slots: slots || on },
                                        days: { '2026-12-15': { slots: recs || {} } } });
  const P = (extra) => Object.assign({ on: true, total: 60, start: 1, at: 0 }, extra || {});
  const D = { '2026-12-15': {} };
  const out = {};
  const r = (recs, pouch, slots) => {
    const st = mk(pouch === undefined ? P() : pouch, recs, slots);
    return { tm: A.pouchTomorrow(st), plan: A.pouchPlanToday(st), next: A.pouchTrack(st).next };
  };
  /* 내일 첫 약포지 — 오늘 남은 포 수(0~4) 경계 */
  out.all4 = r({ am: {p: 1, t: 1}, lunch: {p: 2, t: 1}, dinner: {p: 3, t: 1}, bed: {p: 4, t: 1} });
  out.left1 = r({ am: {p: 1, t: 1}, lunch: {p: 2, t: 1}, dinner: {p: 3, t: 1} });
  out.left2 = r({ am: {p: 1, t: 1}, lunch: {p: 2, t: 1} });
  out.left3 = r({ am: {p: 1, t: 1} });
  out.left4 = r({});
  /* 못 먹음 — 번호를 넘긴 경우(소모) / 번호 그대로(남음) */
  out.skipConsume = r({ am: {p: 1}, lunch: {p: 2, skip: true}, dinner: {p: 3, skip: true}, bed: {p: 4, skip: true} });
  out.skipKeep = r({ am: {p: 1}, lunch: {skip: true, p: null}, dinner: {skip: true, p: null}, bed: {skip: true, p: null} });
  out.skipKeep1 = r({ am: {p: 1}, lunch: {skip: true, p: null} });
  /* 봉투 끝 — 이번 봉투의 마지막 포를 넘으면 번호를 말하지 않음(null) */
  out.endEmpty = r({ am: {p: 58}, lunch: {p: 59}, dinner: {p: 60} }, P({ start: 58 }));
  out.endOver = r({ am: {p: 58}, lunch: {p: 59} }, P({ start: 58 }));
  out.endOneLeft = r({ am: {p: 58}, lunch: {p: 59} }, P({ start: 58 }),
                     { fast: {on: false}, am: {on: true}, lunch: {on: true}, dinner: {on: true}, bed: {on: false} });
  out.endFit = r({ am: {p: 58}, lunch: {p: 59} }, P({ start: 58, total: 62 }));
  /* 예정 번호(아직 기록 없는 오늘 칸) */
  out.planNone = r({});
  out.planTwo = r({ am: {p: 7, t: 1}, lunch: {p: 8, t: 1} });
  out.planAm = r({ am: {p: 7, t: 1} });
  out.planStart = r({}, P({ start: 5 }));
  out.planOff = r({}, P({ on: false }));
  out.planBedOff = r({ am: {p: 7, t: 1}, lunch: {p: 8, t: 1} }, P(),
                     { fast: {on: false}, am: {on: true}, lunch: {on: true}, dinner: {on: true}, bed: {on: false} });
  return out;
}"""


def main():
    # ================= ① 버전·캐시·자산 정합 =================
    app = read('app.js')
    sw = read('sw.js')
    idx = read('index.html')
    pk = read('print-kit.html')
    rdm = read('README.md')
    check('app.js BUILD v7.2.0', "var BUILD = 'v7.2.5';" in app)
    check('app.js BUILD_AT', "var BUILD_AT = '2027-01-02';" in app)
    check('sw.js CACHE ansim-v725-1', "var CACHE = 'ansim-v725-1';" in sw)
    check('sw.js 변경 이력에 v7.1.0', '- v7.1.0:' in sw)
    assets_txt = sw[sw.index('var ASSETS = ['):sw.index('];', sw.index('var ASSETS = ['))]
    for f in ('./app.js?v=136', './style.css?v=136', './boot.js?v=136', './print-kit.js?v=136'):
        check('sw.js 자산 목록 %s' % f, f in assets_txt)
    check('sw.js 자산 목록에 옛 v=121 없음', 'v=121' not in assets_txt, assets_txt[:160])
    for tag, txt in (('index.html', idx), ('print-kit.html', pk), ('sw.js', assets_txt)):
        check('%s: 정적 자원 v=136' % tag, '?v=136' in txt and '?v=124' not in txt, txt[:120])
    # 자산 파일이 실제로 있는지
    for rel in ('app.js', 'style.css', 'boot.js', 'print-kit.js', 'print-kit.html', 'privacy.html',
                'help.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
                'icon-512-maskable.png', 'invite/index.html', 'invite/go.js'):
        check('자산 파일 존재: ' + rel, os.path.exists(os.path.join(ROOT, rel)))
    check('README: v=136 · ansim-v725-1 · v7.1.2',
          'v=136' in rdm and 'ansim-v725-1' in rdm and 'v7.1.2' in rdm)
    check('docs/V710_CHANGES.md 있음', os.path.exists(os.path.join(ROOT, 'docs/V710_CHANGES.md')))
    check('데모 표시 키 v710', "var DEMO_LOCAL_MARK = 'ansim:demo-local:v721';" in app)
    check('pouchPlanToday 정의', 'function pouchPlanToday(st)' in app)
    check('데모 시드는 지금보다 뒤 기록을 거름', 'list = list.filter(function (op) { return !(op && op.t && op.t > nowCut); });' in app)
    check('데모 방은 마지막 방으로 저장하지 않음',
          "if (Sync.room !== DEMO_ROOM) saveLastRoom(" in app)
    css = read('style.css')
    check('CSS 중괄호 균형', css.count('{') == css.count('}'), (css.count('{'), css.count('}')))

    # 정책 문구
    pv = read('privacy.html')
    hl = read('help.html')
    check('모호한 문장 "요금 안내에 따른 범위" 0건',
          '요금 안내에 따른 범위' not in pv and '요금 안내에 따른 범위' not in hl and '요금 안내에 따른 범위' not in app)
    check('처리방침 ⑤: 요금 안내 화면 기준으로 명시', '요금 안내 화면(도움말' in pv and '적힌 범위</b>대로 제공됩니다' in pv)
    check('처리방침 ⑤: 지금은 무료', '지금은 모든 기록 기능을 무료로 쓰고' in pv)
    check('도움말: 결제 기능 없음이 분명함', '지금은 모든 기능이 무료예요' in hl and '돈이 나갈 일이 없습니다' in hl and '시작 30일 전' in hl)
    check('처리방침 판 표기 v7.1.0 (머리)', '시행 2026-12-26 · 안심핑 v7.2.0' in pv)
    check('처리방침 판 표기 v7.1.0 (꼬리)', '<footer>안심핑 v7.2.0 · 2026-12-26 시행</footer>' in pv)
    check('처리방침 바뀐 내용에 v7.1.0', '<b>v7.1.0 (2026-12-15)</b>' in pv)
    check('처리방침 시행일 유지', '2026-12-26' in pv)

    with sync_playwright() as p:
        b = p.chromium.launch()

        # ================= ② 옛 데모 기록 지우고 다시 시드 =================
        c, pg, errs = open_demo(b, NOW, 'family', ls=STALE)
        ops = pg.evaluate("() => JSON.parse(localStorage.getItem('ansimping:pouchdemo77') || '[]')")
        ids = [o.get('id') for o in ops]
        check('옛 데모 기록 비움 (17:10/04:23/06:21)', not any(i in ('old-am', 'old-dn', 'old-bd') for i in ids), ids[:6])
        check('옛 대기 큐도 비움', 'old-queued' not in (pg.evaluate("() => (localStorage.getItem('ansim:queue:pouchdemo77') || '')") or ''))
        check('옛 거절 기록도 비움',
              'old-failed' not in (pg.evaluate("() => (localStorage.getItem('ansim:failed:pouchdemo77') || '')") or ''))
        check('새 표시 키 저장', pg.evaluate("() => localStorage.getItem('ansim:demo-local:v721')") == '1')
        check('시드 날짜 오늘', pg.evaluate("() => localStorage.getItem('ansim:demo-seed-day')") == DAY)
        today = [o for o in ops if o.get('k') == 'slot' and o.get('date') == DAY]
        times = sorted(o['t'] for o in today)
        check('오늘 복약 기록 2건(아침·점심, 16시 기준)', len(today) == 2, [(o.get('slot'), o.get('p')) for o in today])
        check('오늘 복약 기록에 미래 시각 없음', all(t <= ms(NOW) for t in times),
              [(o.get('slot'), datetime.fromtimestamp(o['t'] / 1000, KST).strftime('%H:%M')) for o in today])
        hhmm = [datetime.fromtimestamp(t / 1000, KST).strftime('%H:%M') for t in times]
        check('오늘 복약 시각 = 08:10 · 12:40 순서', hhmm == ['08:10', '12:40'], hhmm)
        check('데모 방은 마지막 방으로 저장되지 않음',
              pg.evaluate("() => localStorage.getItem('ansim:last_room_url')") in (None, ''))
        rows = rows_by_name(fam(pg))
        check('화면: 아침 07/60 · 08:10 완료', '07/60' in rows['아침']['time'] and '08:10' in rows['아침']['time'], rows['아침'])
        check('화면: 점심 08/60 · 12:40 완료', '08/60' in rows['점심']['time'] and '12:40' in rows['점심']['time'], rows['점심'])
        check('화면: 예전 17:10·04:23·06:21 없음',
              not any(x in json.dumps(rows, ensure_ascii=False) for x in ('17:10', '04:23', '06:21')), rows)
        check('데모 초기화 JS 오류 없음', not errs, errs[:2])
        c.close()

        # ================= ③ 데모 시각은 언제 열어도 하루 순서 · 미래 없음 =================
        for when, label, want in ((DAWN, '07시', []), (MORN, '09시', ['08:10']), (NOW, '16시', ['08:10', '12:40']),
                                  (NIGHT, '22:30', ['08:10', '12:40', '19:10', '21:05'])):
            c, pg, errs = open_demo(b, when, 'family')
            ops = pg.evaluate("() => JSON.parse(localStorage.getItem('ansimping:pouchdemo77') || '[]')")
            today = [o for o in ops if o.get('k') == 'slot' and o.get('date') == DAY]
            got = [datetime.fromtimestamp(o['t'] / 1000, KST).strftime('%H:%M') for o in sorted(today, key=lambda o: o['t'])]
            check('데모 %s: 완료 시각 %s' % (label, want), got == want, got)
            check('데모 %s: 미래 시각 기록 0건' % label, all(o['t'] <= ms(when) for o in today),
                  [(o.get('slot'), o['t']) for o in today if o['t'] > ms(when)])
            check('데모 %s: 약포지 번호 07→08→09→10 순서' % label,
                  [o.get('p') for o in sorted(today, key=lambda o: o['t'])] == list(range(7, 7 + len(today))),
                  [o.get('p') for o in sorted(today, key=lambda o: o['t'])])
            check('데모 %s: JS 오류 없음' % label, not errs, errs[:2])
            c.close()

        # ================= ④ 약포지 번호 — 기록 없는 칸에도 보임 =================
        c, pg, errs = open_demo(b, NOW, 'family')
        rows = rows_by_name(fam(pg))
        check('자녀 16시: 저녁 칸에 09/60 배지', '09/60' in rows['저녁']['badges'], rows['저녁'])
        check('자녀 16시: 취침전 칸에 10/60 배지', '10/60' in rows['취침전']['badges'], rows['취침전'])
        check('자녀 16시: 저녁 칸은 아직 예정', '예정' in rows['저녁']['time'], rows['저녁'])
        foot = pg.evaluate("() => Array.from(document.querySelectorAll('#app .footnote')).map(x => x.textContent).join(' ')")
        check('자녀 16시: 다음 약포지는 09/60 · 저녁 19:00 (v7.2.5 예정 시각 안내)', '다음 약포지는' in foot and '09/60' in foot and '저녁 19:00' in foot, foot[-160:])
        check('자녀 16시: 내일 첫 약포지 문구는 아직 없음', '내일 첫 약포지' not in foot, foot[-120:])
        badge_c = pg.evaluate(RATIO_JS, '#app .slot-line .s-badge.ph')
        check('예정 번호 배지 대비 4.5:1 이상', badge_c and badge_c['ratio'] >= 4.5, badge_c)
        check('예정 번호 배지 글씨 14px 이상', badge_c and badge_c['fs'] >= 14, badge_c)
        check('자녀 화면 JS 오류 없음', not errs, errs[:2])
        c.close()

        c, pg, errs = open_demo(b, NOW, 'caregiver')
        tiles = pg.evaluate("""() => Array.from(document.querySelectorAll('#app .dose')).map(el => ({
          lab: (el.querySelector('.dose-lab')||{}).textContent || '',
          st: (el.querySelector('.dose-st')||{}).textContent || ''}))""")
        td = {t['lab']: t['st'] for t in tiles}
        check('요양보호사 16시: 저녁 타일 09/60 · 예정', td.get('저녁', '').startswith('09/60') and '예정' in td.get('저녁', ''), td)
        check('요양보호사 16시: 취침전 타일 10/60 · 예정', td.get('취침전', '').startswith('10/60') and '예정' in td.get('취침전', ''), td)
        hero = pg.evaluate("() => (document.querySelector('#app .pouch-hero .ph-lab')||{}).textContent || ''")
        when = pg.evaluate("() => (document.querySelector('#app .pouch-hero .ph-when')||{}).textContent || ''")
        check('요양보호사 16시(저녁 전): 약포지 카드 다음 약포지 + 저녁 19:00', hero.startswith('다음 약포지') and when == '저녁 19:00', (hero, when))
        check('요양보호사 화면 JS 오류 없음', not errs, errs[:2])
        c.close()

        c, pg, errs = open_demo(b, NIGHT, 'family')
        rows = rows_by_name(fam(pg))
        check('자녀 22:30: 네 칸 07~10 완료', [rows[k]['time'][:2] for k in ('아침', '점심', '저녁', '취침전')] == ['07', '08', '09', '10'],
              {k: rows[k]['time'] for k in rows})
        foot = pg.evaluate("() => Array.from(document.querySelectorAll('#app .footnote')).map(x => x.textContent).join(' ')")
        check('자녀 22:30: 내일 첫 약포지 11/60', '내일 첫 약포지' in foot and '11/60' in foot, foot[-120:])
        c.close()

        c, pg, errs = open_demo(b, NIGHT, 'caregiver')
        lab = pg.evaluate("() => (document.querySelector('#app .pouch-hero .ph-lab')||{}).textContent || ''")
        num = pg.evaluate("() => (document.querySelector('#app .pouch-hero .ph-num')||{}).textContent || ''")
        check('요양보호사 22:30: 카드가 내일 첫 약포지', lab == '내일 첫 약포지', lab)
        check('요양보호사 22:30: 번호 11', num.replace(' ', '').startswith('11'), num)
        c.close()

        # ================= ⑤ 계산 단위 테스트 (pouchTomorrow · pouchPlanToday) =================
        c, pg, errs = open_demo(b, NOW, 'family')
        u = pg.evaluate(UNIT_JS)
        check('단위: 함수 노출', isinstance(u, dict) and 'all4' in u, list(u)[:3])
        if isinstance(u, dict):
            check('단위: 네 칸 모두 기록 → 내일 05', u['all4']['tm'] == 5, u['all4'])
            check('단위: 1포 남음 → 내일 05', u['left1']['tm'] == 5, u['left1'])
            check('단위: 2포 남음 → 내일 05', u['left2']['tm'] == 5, u['left2'])
            check('단위: 3포 남음 → 내일 05', u['left3']['tm'] == 5, u['left3'])
            check('단위: 4포 남음(0건) → 내일 05', u['left4']['tm'] == 5, u['left4'])
            check('단위: 번호를 넘긴 못 먹음 → 내일 05', u['skipConsume']['tm'] == 5, u['skipConsume'])
            check('단위: 번호 그대로 못 먹음 3칸 → 내일 05', u['skipKeep']['tm'] == 5, u['skipKeep'])
            check('단위: 번호 그대로 1칸 → 내일 05', u['skipKeep1']['tm'] == 5, u['skipKeep1'])
            check('단위: 봉투 끝(다 씀) → 번호 없음', u['endEmpty']['tm'] is None, u['endEmpty'])
            check('단위: 봉투 끝(2포 남았는데 넘침) → 번호 없음', u['endOver']['tm'] is None, u['endOver'])
            check('단위: 봉투 끝(1포 남음) → 번호 없음', u['endOneLeft']['tm'] is None, u['endOneLeft'])
            check('단위: 봉투가 넉넉하면 번호 있음(내일 62)', u['endFit']['tm'] == 62, u['endFit'])
            check('단위: 예정 번호 4칸 01~04', u['planNone']['plan'] == {'am': 1, 'lunch': 2, 'dinner': 3, 'bed': 4}, u['planNone']['plan'])
            check('단위: 예정 번호 — 아침07·점심08 뒤 저녁09·취침전10',
                  u['planTwo']['plan'] == {'dinner': 9, 'bed': 10}, u['planTwo']['plan'])
            check('단위: 예정 번호 — 아침07 뒤 08·09·10', u['planAm']['plan'] == {'lunch': 8, 'dinner': 9, 'bed': 10}, u['planAm']['plan'])
            check('단위: 예정 번호는 시작 번호를 따름 (05~08)', u['planStart']['plan'] == {'am': 5, 'lunch': 6, 'dinner': 7, 'bed': 8}, u['planStart']['plan'])
            check('단위: 약포지 꺼짐 → 예정 번호 없음', u['planOff']['plan'] == {}, u['planOff']['plan'])
            check('단위: 취침전 꺼짐 → 예정 번호 3칸', u['planBedOff']['plan'] == {'dinner': 9}, u['planBedOff']['plan'])
            # 예정 번호의 마지막 + 1 == 내일 첫 약포지 (같은 규칙)
            for k in ('planNone', 'planTwo', 'planAm', 'planStart'):
                pl = u[k]['plan']
                check('단위: %s — 예정 번호 마지막+1 = 내일 첫 약포지' % k,
                      (max(pl.values()) + 1 == u[k]['tm']) if pl and u[k]['tm'] else True,
                      (pl, u[k]['tm']))
        c.close()

        # ================= ⑥ 첫 방문자 흐름 =================
        c, pg, errs = open_plain(b, '/index.html')
        info = pg.evaluate("""() => {
          const a = document.querySelector('.landing a.land-demo');
          const last = document.querySelector('.landing button[data-a="open-last"]');
          return { txt: a ? a.textContent.trim() : '', cls: a ? a.className : '',
                   href: a ? a.getAttribute('href') : '', last: !!last,
                   rooms: !!document.querySelector('.landing .myrooms')};
        }""")
        check('첫 방문: 체험 버튼 보임', '체험' in info['txt'], info['txt'])
        check('첫 방문: 체험 버튼이 큰 초록 버튼', 'btn-primary' in info['cls'], info['cls'])
        check('첫 방문: 마지막 방 버튼 없음', info['last'] is False)
        check('첫 방문: 저장된 방 목록 없음', info['rooms'] is False)
        check('첫 방문: 체험 링크가 데모 방', 'pouchdemo77' in (info['href'] or ''), info['href'])
        check('첫 방문: JS 오류 없음', not errs, errs[:2])
        c.close()

        # 체험만 해 보고 처음 화면으로 돌아와도 '마지막 방'이 생기지 않음
        c, pg, errs = open_demo(b, NOW, 'family')
        c.close()
        # 같은 브라우저 상태를 이어 가려면 컨텍스트를 유지해야 하므로 한 번에 확인
        c2 = new_ctx(b)
        p2 = c2.new_page()
        errs2 = errwatch(p2)
        p2.clock.install(time=NOW)
        p2.goto(BASE + '/index.html?room=pouchdemo77&mode=family', wait_until='load')
        p2.wait_for_timeout(3000)
        p2.goto(BASE + '/index.html', wait_until='load')
        p2.wait_for_timeout(1400)
        back = p2.evaluate("""() => ({last: !!document.querySelector('.landing button[data-a="open-last"]'),
          cls: (document.querySelector('.landing a.land-demo')||{}).className || '',
          lastRoom: localStorage.getItem('ansim:last_room_url')})""")
        check('체험 뒤 처음 화면: 마지막 방 버튼 없음', back['last'] is False, back)
        check('체험 뒤 처음 화면: 체험 버튼이 다시 맨 앞', 'land-demo-first' in back['cls'], back)
        check('체험 뒤 처음 화면: 마지막 방 주소도 비움', back['lastRoom'] in (None, ''), back)
        check('체험 뒤 처음 화면: JS 오류 없음', not errs2, errs2[:2])
        c2.close()

        # 옛 버전에서 남은 '?room=pouchdemo77' 이 있어도 마지막 방 버튼이 뜨지 않음
        c, pg, errs = open_plain(b, '/index.html', ls={'ansim:last_room_url': '?room=pouchdemo77#k=demo'})
        st = pg.evaluate("""() => ({last: !!document.querySelector('.landing button[data-a="open-last"]'),
          cls: (document.querySelector('.landing a.land-demo')||{}).className || '',
          lastRoom: localStorage.getItem('ansim:last_room_url')})""")
        check('남은 데모 주소: 마지막 방 버튼 숨김', st['last'] is False, st)
        check('남은 데모 주소: 체험 버튼이 맨 앞', 'land-demo-first' in st['cls'], st)
        check('남은 데모 주소: 정리됨', st['lastRoom'] in (None, ''), st)
        c.close()

        # ================= ⑦ 정책 문서 화면 =================
        c, pg, errs = open_plain(b, '/privacy.html', now=NOW)
        body = pg.inner_text('body')
        check('처리방침 화면: 모호한 문장 없음', '요금 안내에 따른 범위' not in body)
        check('처리방침 화면: 요금 안내 화면 기준 문장', '요금 안내 화면' in body and '적힌 범위' in body)
        check('처리방침 화면: 바뀐 내용 v7.1.0', 'v7.1.0' in body)
        check('처리방침 화면: 390px 넘침 없음', overflow(pg) <= 0, overflow(pg))
        check('처리방침 화면: JS 오류 없음', not errs, errs[:2])
        c.close()

        c, pg, errs = open_plain(b, '/help.html', now=NOW)
        body = pg.inner_text('body')
        check('도움말 화면: 결제 기능 없음 안내', '지금은 모든 기능이 무료예요' in body and '돈이 나갈 일이 없습니다' in body and '시작 30일 전' in body)
        check('도움말 화면: 모호한 문장 없음', '요금 안내에 따른 범위' not in body)
        check('도움말 화면: 390px 넘침 없음', overflow(pg) <= 0, overflow(pg))
        check('도움말 화면: JS 오류 없음', not errs, errs[:2])
        c.close()

        # ================= ⑧ 자체 총점검 — 오류·넘침·200%·다크 =================
        for w in (360, 390):
            for dark in (False, True):
                ls = {'ansim:dark': '1' if dark else '0'}
                tag = '%dpx %s' % (w, '다크' if dark else '라이트')
                c, pg, errs = open_demo(b, NOW, 'family', ls=dict(ls), w=w)
                check(tag + ': 자녀 화면 가로 넘침 0', overflow(pg) <= 0, overflow(pg))
                check(tag + ': 자녀 화면 예정 번호 보임',
                      bool(pg.evaluate("() => !!document.querySelector('#app .slot-line .s-badge.ph')")))
                bd = pg.evaluate(RATIO_JS, '#app .slot-line .s-badge.ph')
                check(tag + ': 예정 번호 배지 대비 4.5:1 이상', bd and bd['ratio'] >= 4.5, bd)
                check(tag + ': JS 오류 없음', not errs, errs[:2])
                c.close()

        # 글씨 아주 크게(200%) — 새 배지가 줄을 깨지 않는지
        for w in (360, 390):
            c, pg, errs = open_demo(b, NOW, 'family', ls={'ansim:big:pouchdemo77': '2'}, w=w)
            check('%dpx 글씨 200%%: 가로 넘침 0' % w, overflow(pg) <= 0, overflow(pg))
            check('%dpx 글씨 200%%: 예정 번호 보임' % w,
                  bool(pg.evaluate("() => !!document.querySelector('#app .slot-line .s-badge.ph')")))
            check('%dpx 글씨 200%%: JS 오류 없음' % w, not errs, errs[:2])
            c.close()

        # 어르신 화면·약국 화면도 오류 0
        for mode, path in (('senior', '/index.html?room=pouchdemo77&mode=senior'),
                           ('pharmacy', '/index.html?mode=pharmacy')):
            c = new_ctx(b)
            pg = c.new_page()
            errs = errwatch(pg)
            pg.clock.install(time=NOW)
            pg.goto(BASE + path, wait_until='load')
            pg.wait_for_timeout(2600)
            check('%s 화면: JS 오류 없음' % mode, not errs, errs[:2])
            check('%s 화면: 가로 넘침 0' % mode, overflow(pg) <= 0, overflow(pg))
            c.close()

        # sw.js · print-kit.js 문법 (CI의 node --check와 같은 목적)
        c = new_ctx(b)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(600)
        pg.evaluate("""() => new Promise(res => {
          let n = 0;
          ['sw.js?v=136', 'print-kit.js?v=136'].forEach(src => {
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

    print('\n%d checks · %d fail' % (CHECKS[0], len(FAILS)))
    if FAILS:
        for n, d in FAILS:
            print(' FAIL', n, '|', d)
        sys.exit(1)
    print('PASS v7.1.0 데모 시각·약포지 번호·첫 방문·정책 문구')


if __name__ == '__main__':
    main()
