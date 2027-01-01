"""안심핑 v7.2.5 — 500점 평가 P1 안전 문구(늦은 약·중복·처방 변경) · P2 첫 화면 위계

무엇을 확인하나
  ① 정적: BUILD v7.2.5 · BUILD_AT 2027-01-02 · ?v=136 · CACHE ansim-v725-1
     · SAFE_CONSULT 안내 문장 · '지금 드실' 단정 표현 제거(어르신 제목·약포지 카드·가족 안내)
     · CSS(.sr-safe·.srm-safe·.pouch-safe·.land-senior·.land-guard)
  ② 어르신 화면(390·360)
     - 약 시간 창 안(08:05): 제목 '아침약 드실 시간 · 08:00' · '지금 드실' 없음
       · .sr-safe 문장 노출 · 글씨 14px 이상 · 대비 4.5:1 이상(라이트·다크) · 가로 넘침 0
     - 놓친 약(12:00, 아침 미기록 실방): 제목 '아침약 아직 안 드셨어요' · 빨간 상자에 SAFE_CONSULT
     - 식사 확인 창(식후약): 클릭 → .srm-safe 문장 노출 · 글씨 16px 이상 · JS 오류 0
  ③ 요양보호사(체험 방 pouchdemo77 · 390·360)
     - 02:00 다음 약포지 + 아침 08:00 / 07:30·08:00 이번 약포지 + 아침 08:00
       / 12:00 이번 약포지 + 점심 12:30 / 16:00 다음 약포지 + 저녁 19:00 / 22:30 내일 첫 약포지
     - .pouch-safe 문장 노출 · '지금 드실' 없음 · 가로 넘침 0
  ④ 가족 화면: 12:00 '이번 약포지는 08/60 (점심 12:30 …)' / 16:00 '다음 약포지는 09/60 (저녁 19:00 …)'
     · .pouch-safe 문장 노출
  ⑤ 첫 화면(390 라이트·다크 · 360 · 1280): 체험 → 보호자로 새 방 시작 → 어르신 안내 순서
     · .land-senior 안에 어르신 화면 바로 체험 버튼(.ls-go → mode=senior)
     · 보호자 로그인(.land-login)은 면책 안내 아래 '이미 방을 만든 보호자' 칸(.land-guard)으로 분리
     · '30초만 둘러보세요' 없음 · 무료 한 줄 문구 그대로 · 길이 1,400px 이하 · 면책 안내 844px 안
     · 가로 넘침 0 · JS 오류 0 · 어르신 화면 체험 버튼 클릭 → 어르신 체험 화면 열림
  ⑥ 스크린샷 → /workspace/reports/2027-01-02-ansim-v725/

실행: LD_LIBRARY_PATH=/workspace/.cache/apt/root/usr/lib/x86_64-linux-gnu TZ=Asia/Seoul python3 tests/v725/test_v725.py
"""
import http.server, socketserver, threading, json, os, sys
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SHOTDIR = '/workspace/reports/2027-01-02-ansim-v725'
os.makedirs(SHOTDIR, exist_ok=True)
KST = timezone(timedelta(hours=9))
SAFE = '늦었거나 중복·처방 변경이 헷갈리면 추가 복용 전에 의료진·약사와 상담하세요'
NEW_COPY = ('부모님 약 기록·가족 공유·진료용 요약서는 무료예요. '
            '가입 없이 체험하거나 기존 초대 링크를 이용할 수 있어요. '
            '보호자가 새 방을 만들 때는 로그인이 필요합니다.')
FAILS = []
CHECKS = [0]
socketserver.TCPServer.allow_reuse_address = True


def at(h, m, day=31):
    return datetime(2026, 12, day, h, m, tzinfo=KST)


def ms(dt):
    return int(dt.timestamp() * 1000)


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
        FAILS.append((name, str(detail)[:500]))
        print('  FAIL', name, '|', str(detail)[:300])


def read(p):
    return open(os.path.join(ROOT, p), encoding='utf-8', errors='replace').read()


def new_ctx(b, w=390, h=844, dark=False):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id='Asia/Seoul')
    c.route('**supabase.co/**', lambda route: route.abort())
    if dark:
        c.add_init_script("try{localStorage.setItem('ansim:dark','1');}catch(e){}")
    return c


def open_demo(b, now, mode='caregiver', w=390, h=844, dark=False, wait=2500):
    c = new_ctx(b, w, h, dark)
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.clock.install(time=now)
    pg.goto(BASE + '/index.html?room=pouchdemo77&mode=%s' % mode, wait_until='load')
    pg.wait_for_timeout(wait)
    return c, pg, errs


def live_cfg(meal='식후', pouch=True):
    cfg = {
        'elder': '김정자',
        'slots': {'fast': {'on': False}, 'am': {'on': True, 'meal': meal}, 'lunch': {'on': True, 'meal': meal},
                  'dinner': {'on': True, 'meal': meal}, 'bed': {'on': True, 'meal': ''}},
        'alarm': {'fast': {'on': False, 'time': '06:30'}, 'am': {'on': True, 'time': '08:00'},
                  'lunch': {'on': True, 'time': '12:30'}, 'dinner': {'on': True, 'time': '19:00'},
                  'bed': {'on': True, 'time': '21:00'}},
        'vitals': {'on': False},
        'pharmacy': {'name': '', 'phone': '', 'addr': ''},
    }
    if pouch:
        cfg['pouch'] = {'on': True, 'total': 60, 'start': 1}
    return cfg


def open_live(b, now, room='v725live1', mode='senior', ops=None, w=390, h=844, dark=False):
    c = new_ctx(b, w, h, dark)
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.clock.install(time=now)
    if ops is None:
        ops = [{'id': 'c1', 't': ms(now) - 2 * 86400000, 'k': 'config', 'v': live_cfg()}]
    blob = json.dumps(ops, ensure_ascii=False)
    js = "try { localStorage.setItem('ansimping:%s', %s);" % (room, json.dumps(blob, ensure_ascii=False))
    js += " localStorage.setItem('ansim:consent:room:%s', String(%d)); } catch (e) {}" % (room, ms(now))
    pg.add_init_script(script=js)
    pg.goto(BASE + '/index.html?room=%s&mode=%s' % (room, mode), wait_until='load')
    pg.wait_for_timeout(1300)
    return c, pg, errs


CONTRAST_JS = """(sel) => {
  const el = document.querySelector(sel); if (!el) return null;
  const p = c => (c.match(/[\\d.]+/g) || []).map(Number);
  const L = ([r, g, b]) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); };
    return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
  let bg = null, n = el; while (n) { const c = p(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c.length < 4 || c[3] > 0.5)) { bg = c; break; } n = n.parentElement; }
  bg = bg || [255, 255, 255]; const fg = p(getComputedStyle(el).color);
  const a = L(fg), b2 = L(bg); return Math.round(((Math.max(a, b2) + .05) / (Math.min(a, b2) + .05)) * 100) / 100; }"""


def static_checks():
    app, sw, idx, pk, cb, rdm, css, pv = (read('app.js'), read('sw.js'), read('index.html'), read('print-kit.html'),
                                          read('auth/callback.html'), read('README.md'), read('style.css'), read('privacy.html'))
    check('BUILD v7.2.5 · 2027-01-02', "var BUILD = 'v7.2.5';" in app and "var BUILD_AT = '2027-01-02';" in app)
    check('SW CACHE ansim-v725-1', "var CACHE = 'ansim-v725-1';" in sw)
    assets = sw[sw.index('var ASSETS = ['):sw.index('];', sw.index('var ASSETS = ['))]
    check('SW 자원 v=136 ×4', all(("'./%s?v=136'" % f) in assets for f in ('app.js', 'style.css', 'boot.js', 'print-kit.js'))
          and 'v=135' not in assets)
    check('index ?v=136 ×3', idx.count('?v=136') == 3 and '?v=135' not in idx)
    check('print-kit ?v=136', 'print-kit.js?v=136' in pk)
    check('callback ?v=136', 'callback.js?v=136' in cb)
    check('README v7.2.5 · ansim-v725-1 · v=136', 'v7.2.5' in rdm and 'ansim-v725-1' in rdm and '`v=136`' in rdm)
    check('README v7.2.5 항목', '- v7.2.5 (2027-01-02):' in rdm)
    check('SW 변경 이력 v7.2.5', '- v7.2.5:' in sw and 'ansim-v725-1' in sw)
    check('privacy 변경 이력 v7.2.5', 'v7.2.5 (2027-01-02)' in pv and '시행 2026-12-26 · 안심핑 v7.2.0' in pv)

    # P1 안전 문구 — 공용 문장과 배치
    check('SAFE_CONSULT 문장 정의', ("var SAFE_CONSULT = '" + SAFE + "';") in app)
    check('SAFE_CONSULT 사용처 6곳 이상', app.count('SAFE_CONSULT') >= 8, app.count('SAFE_CONSULT'))
    check('어르신 제목: 예정 시각 안내', "'약 드실 시간 · '" in app and "'지금 드실 <span" not in app)
    check("'지금 드실' 단정 문구 없음", ('지금 드실 약포지' not in app) and ('지금 드실 약포지는' not in app)
          and ('지금 드실 약 하나만' not in app) and ("'지금 드실 '" not in app))
    check('복용 화면 .sr-safe', 'class="sr-safe"' in app)
    check('확인 창 .srm-safe (식사 확인·그 밖의 약)', app.count('class="srm-safe"') >= 2)
    check('요양보호사·가족 .pouch-safe', 'class="pouch-safe"' in app and 'function pouchSafeNote' in app and 'pouchSafeNote()' in app)
    check('놓친 약 빨간 상자에 상담 문장', ("'<div class=\"sr-safety\" role=\"note\">⚠️ <b>두 번 몰아 드시지 마세요</b><br>' + SAFE_CONSULT + '</div>'") in app)
    check('30분 후 재알림 문구에 상담 안내', '이미 드셨거나 헷갈리면 약사에게 먼저 물어보세요' in app and '잊으셨다면 지금 드세요' not in app)
    check('요양보호사 카드: 이번 약포지/다음 약포지', "'이번 약포지'" in app and "'다음 약포지'" in app and "'내일 첫 약포지'" in app)
    check('가족 화면 약포지 안내 시각 기준', "'<br>이번 약포지는 <b>'" in app and "'<br>다음 약포지는 <b>'" in app)
    check('이른 복용 확인 스낵 상담 안내', '헷갈리면 추가로 드시기 전에 약사와 상의하세요' in app)
    check('CSS .sr-safe/.srm-safe/.pouch-safe', all(x in css for x in ('.sr-safe{', '.srm-safe{', '.pouch-safe{'))
          and 'body.bigtext2 .sr-safe{font-size:20px}' in css and 'body.dark .sr-safe{' in css)

    # P2 첫 화면 위계
    check('시작 버튼 라벨에 보호자', '보호자로 새 방 시작하기' in app and '보호자로 내 부모님 방 시작하기' in app and '>새로 시작하기</button>' not in app)
    check('체험 안내에서 30초 문구 제거', '30초만 둘러보세요' not in app and '예시 화면으로 먼저 둘러보기' in app)
    check('어르신 안내 상자 + 바로 체험 버튼', 'class="land-senior"' in app and 'class="btn-ghost ls-go"' in app
          and '어르신 화면 먼저 체험해 보기' in app and ('href="?room=\' + DEMO_ROOM + \'&mode=senior&src=landing"') in app)
    check('보호자 로그인 칸 분리(.land-guard)', 'class="land-guard"' in app and '이미 방을 만든 보호자이신가요?' in app
          and 'data-a="auth-open">🔐 보호자 로그인</button>' in app)
    check('로그인 버튼은 면책 안내 뒤에', app.index('class="land-guard"') > app.index('class="land-note"')
          and 'class="land-guard"><span>이미 방을 만든 보호자이신가요?</span><button type="button" class="btn-ghost land-login" data-a="auth-open">🔐 보호자 로그인</button></div>' in app)
    check('첫 화면 무료 한 줄 문구 그대로', ('부모님 약 기록·가족 공유·진료용 요약서는 <b>무료</b>예요. 가입 없이 체험하거나 기존 초대 링크를 이용할 수 있어요. '
                              '<span>보호자가 새 방을 만들 때는 로그인이 필요합니다.</span>') in app)
    check('어르신·요양보호사 카톡 링크 안내 유지', '어르신·요양보호사는 <b>가입 없이 카톡 링크</b>로 열려요' in app)
    check('CSS 첫 화면 위계 규칙', all(x in css for x in ('.land-senior .ls-go{', '.land-guard{', '.landing .land-guard .land-login{')))


def senior_checks(b):
    # ② 어르신 화면 — 약 시간 창 안(08:05)
    for dark in (False, True):
        c, pg, errs = open_demo(b, at(8, 5), 'senior', dark=dark)
        tag = '어르신 08:05 ' + ('다크' if dark else '라이트')
        info = pg.evaluate("""() => {
          const b = document.querySelector('.sr-badge'); const n = document.querySelector('.sr-safe');
          const cs = n ? getComputedStyle(n) : null;
          const body = document.getElementById('app').innerText;
          return {badge: b ? b.innerText.replace(/\\s+/g,' ').trim() : '', safe: n ? n.innerText.replace(/\\s+/g,' ').trim() : '',
                  fs: cs ? parseFloat(cs.fontSize) : 0, has: !!n, jigum: body.includes('지금 드실'),
                  sw: document.documentElement.scrollWidth, iw: innerWidth};
        }""")
        check(tag + ': 제목 = 아침약 드실 시간 · 08:00', info['badge'] == '🌅 아침약 드실 시간 · 08:00', info['badge'])
        check(tag + ': 본문에 지금 드실 없음', not info['jigum'], info['jigum'])
        check(tag + ': .sr-safe 노출 · 문장 일치', info['has'] and info['safe'] == 'ⓘ ' + SAFE, info['safe'])
        check(tag + ': .sr-safe 글씨 16px 이상', info['fs'] >= 16, info['fs'])
        check(tag + ': 가로 넘침 0', info['sw'] <= info['iw'], (info['sw'], info['iw']))
        cr = pg.evaluate(CONTRAST_JS, '.sr-safe')
        check(tag + ': .sr-safe 대비 4.5:1 이상', cr is not None and cr >= 4.5, cr)
        check(tag + ': JS 오류 없음', not errs, errs[:2])
        if not dark:
            pg.screenshot(path=os.path.join(SHOTDIR, 'senior-due-safe-390-local.png'), full_page=False)
        c.close()

    # 360px에서도 넘침 0
    c, pg, errs = open_demo(b, at(8, 5), 'senior', w=360, h=780)
    sw, iw = pg.evaluate("() => [document.documentElement.scrollWidth, innerWidth]")
    check('어르신 360px: 가로 넘침 0', sw <= iw, (sw, iw))
    check('어르신 360px: .sr-safe 있음', pg.locator('.sr-safe').count() == 1)
    check('어르신 360px: JS 오류 없음', not errs, errs[:2])
    c.close()

    # ② 놓친 약 상태(12:00 · 아침 미기록 실방) — 빨간 상자에 상담 문장
    room = 'v725miss1'
    ops = [{'id': 'c1', 't': ms(at(8, 0)) - 2 * 86400000, 'k': 'config', 'v': live_cfg()}]
    c, pg, errs = open_live(b, at(12, 0), room=room, ops=ops)
    info = pg.evaluate("""() => ({badge: (document.querySelector('.sr-badge')||{}).innerText || '',
      safety: (document.querySelector('.sr-safety')||{}).innerText ? document.querySelector('.sr-safety').innerText.replace(/\\s+/g,' ').trim() : '',
      safeCount: document.querySelectorAll('.sr-safe').length, body: document.getElementById('app').innerText})""")
    check('놓친 약 12:00: 제목 아침약 아직 안 드셨어요', '아침약 아직 안 드셨어요' in info['badge'], info['badge'])
    check('놓친 약 12:00: 빨간 상자에 SAFE_CONSULT', SAFE in info['safety'] and '두 번 몰아 드시지 마세요' in info['safety'], info['safety'])
    check('놓친 약 12:00: 지금 드실 없음', '지금 드실' not in info['body'])
    check('놓친 약 12:00: JS 오류 없음', not errs, errs[:2])
    c.close()

    # ② 식사 확인 창 — .srm-safe
    room = 'v725meal1'
    ops = [{'id': 'c1', 't': ms(at(8, 0)) - 2 * 86400000, 'k': 'config', 'v': live_cfg('식후')}]
    c, pg, errs = open_live(b, at(8, 5), room=room, ops=ops)
    pg.click('[data-a="sr-take"]')
    pg.wait_for_timeout(350)
    info = pg.evaluate("""() => { const n = document.querySelector('.srm .srm-safe'); const cs = n ? getComputedStyle(n) : null;
      return {has: !!n, txt: n ? n.innerText.trim() : '', fs: cs ? parseFloat(cs.fontSize) : 0,
              q: (document.querySelector('.srm-q')||{}).innerText || '', sw: document.documentElement.scrollWidth, iw: innerWidth}; }""")
    check('식사 확인 창 열림 · .srm-safe 문장', info['has'] and info['txt'] == SAFE, info['txt'])
    check('식사 확인 창 .srm-safe 글씨 16px 이상', info['fs'] >= 16, info['fs'])
    check('식사 확인 창 가로 넘침 0', info['sw'] <= info['iw'], (info['sw'], info['iw']))
    check('식사 확인 창 JS 오류 없음', not errs, errs[:2])
    pg.screenshot(path=os.path.join(SHOTDIR, 'senior-mealask-safe-390-local.png'), full_page=False)
    c.close()


HERO_JS = """() => {
  const hero = document.querySelector('#app .pouch-hero'); if (!hero) return null;
  const lab = hero.querySelector('.ph-lab'); const when = hero.querySelector('.ph-when');
  const lr = lab ? lab.getBoundingClientRect() : null; const wr = when ? when.getBoundingClientRect() : null;
  const n = document.querySelector('#app .pouch-safe');
  return {lab: lab ? lab.textContent : '', when: when ? when.textContent : '', hasWhen: !!when,
          whenInsideLab: !!(when && lab && when.parentElement === lab),
          sameRow: !!(wr && lr && Math.abs((wr.top + wr.bottom) / 2 - (lr.top + lr.bottom) / 2) < 10),
          full: hero.innerText.replace(/\\s+/g, ' ').trim(), fullN: hero.innerText.replace(/\\s+/g, ''),
          safe: n ? n.innerText.replace(/\\s+/g, ' ').trim() : '', body: document.getElementById('app').innerText,
          sw: document.documentElement.scrollWidth, iw: innerWidth};
}"""


def caregiver_checks(b):
    cases = [
        ('02:00', at(2, 0), '다음 약포지', '아침 08:00', '01/60'),
        ('07:30', at(7, 30), '이번 약포지', '아침 08:00', '01/60'),
        ('08:00', at(8, 0), '이번 약포지', '아침 08:00', '01/60'),
        ('12:00', at(12, 0), '이번 약포지', '점심 12:30', '08/60'),
        ('16:00', at(16, 0), '다음 약포지', '저녁 19:00', '09/60'),
        ('22:30', at(22, 30), '내일 첫 약포지', '', '11/60'),
    ]
    for label, now, lab, when, num in cases:
        c, pg, errs = open_demo(b, now, 'caregiver')
        h = pg.evaluate(HERO_JS)
        tag = '요양보호사 ' + label
        check(tag + ': 카드 있음', bool(h))
        if h:
            if when:
                check(tag + ': %s + %s' % (lab, when), h['lab'] == lab + when and h['when'] == when
                      and h['whenInsideLab'] and h['sameRow'], (h['lab'], h['when'], h['sameRow']))
            else:
                check(tag + ': %s · 시각 없음' % lab, h['lab'] == lab and not h['hasWhen'], (h['lab'], h['when']))
            check(tag + ': 번호 %s' % num, num in h['fullN'], h['fullN'][:80])
            check(tag + ': 지금 드실 없음', '지금 드실' not in h['body'])
            check(tag + ': .pouch-safe 문장', h['safe'] == 'ⓘ ' + SAFE, h['safe'])
            check(tag + ': 가로 넘침 0', h['sw'] <= h['iw'], (h['sw'], h['iw']))
        check(tag + ': JS 오류 없음', not errs, errs[:2])
        if label == '08:00':
            pg.screenshot(path=os.path.join(SHOTDIR, 'caregiver-this-pouch-390-local.png'), full_page=False)
        c.close()

    # 360px에서도 제목 한 줄
    c, pg, errs = open_demo(b, at(8, 0), 'caregiver', w=360, h=780)
    h = pg.evaluate(HERO_JS)
    check('요양보호사 360px 08:00: 이번 약포지 + 아침 08:00 한 줄', bool(h) and h['lab'] == '이번 약포지아침 08:00'
          and h['sameRow'] and h['sw'] <= h['iw'], h and (h['lab'], h['sameRow'], h['sw'], h['iw']))
    check('요양보호사 360px: JS 오류 없음', not errs, errs[:2])
    c.close()


def family_checks(b):
    # 12:00 — 점심 창 안
    c, pg, errs = open_demo(b, at(12, 0), 'family')
    info = pg.evaluate("""() => ({foot: Array.from(document.querySelectorAll('#app .footnote')).map(x => x.textContent).join(' '),
      safe: (document.querySelector('#app .pouch-safe')||{}).innerText || '', body: document.getElementById('app').innerText,
      sw: document.documentElement.scrollWidth, iw: innerWidth})""")
    check('가족 12:00: 이번 약포지는 08/60 (점심 12:30)', '이번 약포지는' in info['foot'] and '08/60' in info['foot']
          and '점심 12:30' in info['foot'], info['foot'][-200:])
    check('가족 12:00: .pouch-safe 문장', info['safe'].strip() == 'ⓘ ' + SAFE, info['safe'])
    check('가족 12:00: 지금 드실 없음', '지금 드실' not in info['body'])
    check('가족 12:00: 가로 넘침 0', info['sw'] <= info['iw'])
    check('가족 12:00: JS 오류 없음', not errs, errs[:2])
    c.close()

    c, pg, errs = open_demo(b, at(16, 0), 'family')
    foot = pg.evaluate("() => Array.from(document.querySelectorAll('#app .footnote')).map(x => x.textContent).join(' ')")
    check('가족 16:00: 다음 약포지는 09/60 (저녁 19:00)', '다음 약포지는' in foot and '09/60' in foot and '저녁 19:00' in foot, foot[-200:])
    check('가족 16:00: JS 오류 없음', not errs, errs[:2])
    c.close()


def landing_checks(b):
    for w, h, dark in ((390, 844, False), (390, 844, True), (360, 780, False), (1280, 800, False)):
        tag = '첫 화면 %dpx %s' % (w, '다크' if dark else '라이트')
        c = new_ctx(b, w, h, dark)
        pg = c.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1400)
        info = pg.evaluate("""() => {
          const q = s => document.querySelector(s);
          const r = s => { const e = q(s); if (!e) return null; const b = e.getBoundingClientRect(); return {top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height), w: Math.round(b.width)}; };
          const free = q('.land-free'), demo = q('.land-demo-first'), snr = q('.land-senior'), go = q('.land-senior .ls-go');
          const guard = q('.land-guard'), login = q('.land-login'); const gs = guard ? guard.querySelector('span') : null;
          const small = {}; [snr, snr && snr.querySelector('.ls-txt'), go, gs, login].forEach(e => { if (!e) return;
            const f = parseFloat(getComputedStyle(e).fontSize); if (f < 14) small[(e.className || e.tagName) + ' ' + f] = (e.textContent || '').trim().slice(0, 20); });
          return {demo: r('.land-demo-first'), nw: r('[data-a="newroom"]'), snr: r('.land-senior'), note: r('.land-note'),
                  guard: r('.land-guard'), login: r('.land-login'), guide: r('#lf-guide'),
                  demoCls: demo ? demo.className : '', newText: (q('[data-a="newroom"]') || {}).textContent || '',
                  goHref: go ? go.getAttribute('href') : '', goText: go ? go.textContent.trim() : '',
                  guardTxt: gs ? gs.textContent.trim() : '', loginTxt: login ? login.textContent.trim() : '',
                  freeTxt: free ? free.innerText.replace(/\\s+/g, ' ').trim() : '', freeH: free ? Math.round(free.getBoundingClientRect().height) : 0,
                  body: document.body.innerText, small: small, sh: document.documentElement.scrollHeight,
                  sw: document.documentElement.scrollWidth, iw: innerWidth};
        }""")
        check(tag + ': 체험 버튼(큰 초록) 있음', bool(info['demo']) and 'land-demo-first' in info['demoCls'] and 'btn-primary' in info['demoCls'], info['demoCls'])
        check(tag + ': 시작 버튼 라벨 = 보호자로 내 부모님 방 시작하기', info['newText'] == '보호자로 내 부모님 방 시작하기', info['newText'])
        check(tag + ': 순서 체험 → 시작 → 어르신 안내 → 면책 → 접기', info['demo']['top'] < info['nw']['top'] < info['snr']['top'] < info['note']['top'] < info['guide']['top'],
              (info['demo'], info['nw'], info['snr'], info['note'], info['guide']))
        check(tag + ': 어르신 안내 상자에 바로 체험 버튼(.ls-go)', bool(info['goHref']) and 'mode=senior' in info['goHref'] and 'pouchdemo77' in info['goHref']
              and '어르신 화면 먼저 체험해 보기' in info['goText'], (info['goHref'], info['goText']))
        check(tag + ': 보호자 로그인 칸 분리 · 면책 안내 아래', bool(info['guard']) and info['guardTxt'] == '이미 방을 만든 보호자이신가요?'
              and info['loginTxt'] == '🔐 보호자 로그인' and info['login']['top'] >= info['note']['bottom'], (info['guard'], info['loginTxt'], info['note'], info['login']))
        check(tag + ': 무료 한 줄 문구 그대로 · 높이 140px 이하', info['freeTxt'] == NEW_COPY and info['freeH'] <= 140, (info['freeTxt'], info['freeH']))
        check(tag + ': 30초 문구 없음', '30초만' not in info['body'] and '지금 드실' not in info['body'])
        check(tag + ': 새 요소 글씨 14px 이상', not info['small'], info['small'])
        check(tag + ': 가로 넘침 0', info['sw'] <= info['iw'], (info['sw'], info['iw']))
        check(tag + ': JS 오류 없음', not errs, errs[:2])
        if w == 390 and not dark:
            check('390: 면책 안내가 첫 화면 안(≤844)', info['note']['bottom'] <= 844, info['note'])
            check('390: 첫 화면 길이 1,400px 이하', info['sh'] <= 1400, info['sh'])
            check('390: 어르신 안내 첫 화면 안', info['snr']['top'] < 844, info['snr'])
            pg.screenshot(path=os.path.join(SHOTDIR, 'landing-390-local.png'), full_page=True)
        if w == 360:
            pg.screenshot(path=os.path.join(SHOTDIR, 'landing-360-local.png'), full_page=True)
        c.close()

    # ⑤ 동작: 어르신 화면 바로 체험 버튼 → 어르신 체험 화면
    c = new_ctx(b, 390, 844)
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.goto(BASE + '/index.html', wait_until='load')
    pg.wait_for_timeout(1400)
    pg.click('.land-senior .ls-go')
    pg.wait_for_timeout(2200)
    check('어르신 체험 버튼 → 어르신 체험 화면 열림', 'mode=senior' in pg.url and pg.locator('#app .senior').count() == 1, pg.url)
    check('어르신 체험 화면 JS 오류 없음', not errs, errs[:2])
    c.close()

    # 보호자 로그인 버튼 → 로그인 시트(기존 동선 유지)
    c = new_ctx(b, 390, 844)
    pg = c.new_page()
    pg.goto(BASE + '/index.html', wait_until='load')
    pg.wait_for_timeout(1300)
    pg.click('.land-login')
    pg.wait_for_timeout(400)
    sh = pg.text_content('#sheet') or ''
    check('보호자 로그인 버튼 → 로그인 시트', pg.evaluate("!document.getElementById('sheet').hidden") and '보호자 로그인' in sh)
    c.close()

    # 첫 화면 새 요소 대비(라이트·다크)
    for dark in (False, True):
        c = new_ctx(b, 390, 844, dark)
        pg = c.new_page()
        pg.goto(BASE + '/index.html', wait_until='load')
        pg.wait_for_timeout(1200)
        for sel in ('.land-senior .ls-txt', '.ls-go', '.land-guard > span'):
            cr = pg.evaluate(CONTRAST_JS, sel)
            check('첫 화면 %s %s 대비 4.5:1 이상' % ('다크' if dark else '라이트', sel), cr is not None and cr >= 4.5, cr)
        c.close()


def main():
    static_checks()
    with sync_playwright() as p:
        b = p.chromium.launch()
        senior_checks(b)
        caregiver_checks(b)
        family_checks(b)
        landing_checks(b)
        b.close()
    print('checks', CHECKS[0], 'fails', len(FAILS))
    if FAILS:
        print('FAIL v7.2.5 안전 문구·첫 화면 위계')
        sys.exit(1)
    print('PASS v7.2.5 안전 문구·첫 화면 위계')


if __name__ == '__main__':
    main()
