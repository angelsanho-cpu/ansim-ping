"""안심핑 v7.2.2 — 닷뚜기 교정 카피안(안심핑 §2) 패치

무엇을 확인하나
  ① 정적: BUILD v7.2.2 · ?v=133 · CACHE ansim-v722-1
     · 보기 전용 링크 문구(help.html FAQ/JSON-LD · privacy.html)가 「서버에서 기록 변경 거절」로 일치
     · 근무 일지 「센터 공유용」 + 보조 기록 고지(미리보기·PDF·CSV), 「센터 제출용」 없음
     · 7일 체크율 공용 계산(doseDayCounts) — 가족 '약 챙긴 비율' · 진료용 요약서 · 근무 일지
     · 알림 기대관리 문구(랜딩·알림 설정·공유 창·마법사·도움말)
     · 첫 화면 무료 범위 한 줄 · 설정 적용 범위 라벨(기기/가족 방) · 저장 완료/미저장 문구
  ② 동작(체험 방 pouchdemo77, 시계 고정): 서울 08/15/20/22시 + UTC 20시(KST) + 뉴욕 15시(KST)
     — 가족 통계·진료 요약서·요양보호사 근무 일지의 체크율(분자/분모/퍼센트)과 '아직 예정 N회 · 미포함'이
       모두 같고, 도래한 예정만 분모에 넣은 값(84/88/89/89%)과 일치한다(시간대와 무관하게 서울 시각 기준).
  ③ 390×844 · 1280×800 스크린샷 → /workspace/reports/2026-12-30-dot-patch-ansim/

실행: TZ=Asia/Seoul python3 tests/v722/test_v722.py
  (브라우저 라이브러리가 기본 경로에 없으면 LD_LIBRARY_PATH=/workspace/.cache/apt/root/usr/lib/x86_64-linux-gnu)
"""
import http.server, socketserver, threading, json, os, sys, re
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SHOTDIR = '/workspace/reports/2026-12-30-dot-patch-ansim'
os.makedirs(SHOTDIR, exist_ok=True)
KST = timezone(timedelta(hours=9))
DAY = '2026-12-30'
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

NOTI_SENT = '알림을 받으려면 각 기기에서 권한을 켜 주세요. iPhone은 홈 화면에 추가해야 할 수 있어요. 기기·통신 상태에 따라 알림이 늦거나 오지 않을 수 있습니다.'
HELP_SENT = '선택한 기간에서 아직 시간이 오지 않은 복약 일정과 제외 기간은 분모에 넣지 않습니다.'
DISC_SENT = '가족과 센터의 인수인계용 보조 기록입니다. 공식 급여제공기록이나 의료기록을 대체하지 않습니다.'
SCOPE_ROOM = '가족 방 전체에 적용 · 함께 쓰는 설정입니다.'
SCOPE_DEV = '이 기기에만 적용 · 다른 가족의 화면은 바뀌지 않아요.'
FREE_SENT = '부모님 약 기록·가족 공유·진료용 요약서는 무료예요. 가입 없이 체험해 보세요.'
# (이름, 폰 시간대, 서울 시각, 분자 done, 분모 exp, 퍼센트, 아직 예정)
# 12/24~12/29 체험 기록: 4/4, 3/4, 4/4, 3/4, 3/4(못드심 1), 4/4 = 21/24
# 오늘(12/30) 아침 08:00 · 점심 12:30 · 저녁 19:00 · 취침전 21:00 (체험 완료 시각 08:10·12:40·19:10·21:05)
CASES = [
    ('서울 08시', 'Asia/Seoul', (8, 0), 21, 25, 84, 3),
    ('서울 15시', 'Asia/Seoul', (15, 0), 23, 26, 88, 2),
    ('서울 20시', 'Asia/Seoul', (20, 0), 24, 27, 89, 1),
    ('서울 22시', 'Asia/Seoul', (22, 0), 25, 28, 89, 0),
    ('UTC 20시(KST)', 'UTC', (20, 0), 24, 27, 89, 1),
    ('뉴욕 15시(KST)', 'America/New_York', (15, 0), 23, 26, 88, 2),
]


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:500]))
        print('  FAIL', name, '|', str(detail)[:300])


def read(p):
    return open(os.path.join(ROOT, p), encoding='utf-8', errors='replace').read()


def click_tab(pg, word):
    pg.evaluate("(w)=>{const b=[...document.querySelectorAll('button.tab')].find(x=>x.innerText.includes(w)); if(b)b.click();}", word)
    pg.wait_for_timeout(420)


def new_ctx(b, w, h, tz, now, downloads=False):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id=tz, accept_downloads=downloads)
    c.route('**supabase.co/**', lambda route: route.abort())
    return c


def open_demo(b, mode, tz, now, w=390, h=844):
    c = new_ctx(b, w, h, tz, now)
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('dialog', lambda d: d.accept())
    pg.clock.install(time=now)
    pg.goto(BASE + '/index.html?room=pouchdemo77&mode=%s' % mode, wait_until='load')
    pg.wait_for_timeout(3100)
    return c, pg, errs


def static_checks():
    app, sw, idx, pk, cb, rdm = read('app.js'), read('sw.js'), read('index.html'), read('print-kit.html'), read('auth/callback.html'), read('README.md')
    pv, hp = read('privacy.html'), read('help.html')

    # 버전·캐시
    check('BUILD v7.2.2', "var BUILD = 'v7.2.2';" in app and "var BUILD_AT = '2026-12-30';" in app)
    check('SW CACHE ansim-v722-1', "var CACHE = 'ansim-v722-1';" in sw)
    assets = sw[sw.index('var ASSETS = ['):sw.index('];', sw.index('var ASSETS = ['))]
    check('SW 자원 v=133', all(("'./%s?v=133'" % f) in assets for f in ('app.js', 'style.css', 'boot.js', 'print-kit.js')))
    check('index ?v=133 ×3', idx.count('?v=133') == 3 and '?v=132' not in idx)
    check('print-kit ?v=133', 'print-kit.js?v=133' in pk)
    check('callback ?v=133', 'callback.js?v=133' in cb)
    check('README v7.2.2 · ansim-v722-1 · v=133', 'v7.2.2' in rdm and 'ansim-v722-1' in rdm and '`v=133`' in rdm)
    check('SW 변경 이력 v7.2.2', '- v7.2.2:' in sw and 'v=133' in sw)

    # ① 보기 전용 문구 일치
    check('privacy 옛 v6.1 모순 문구 제거', '기록 변경 버튼을 막는 기능이며' not in pv)
    check('privacy v6.1 이력에 v6.3 서버 거절 명시', 'v6.3부터는 서버에서도 기록 추가·수정·삭제가 거절' in pv)
    check('privacy 제3자 제공에 보기 전용 서버 거절', '보기 전용 링크</b>로는 기록을 볼 수만 있고, 추가·수정·삭제는 서버에서 거절됩니다' in pv)
    check('help 옛 「서버에서 막는 권한은 아니다」 제거', '서버에서 막는 권한은 아니니' not in hp and '가족 링크와 같은 열쇠가 들어 있으니' not in hp)
    check('help FAQ·JSON-LD 보기 전용 서버 거절', hp.count('보기 전용 링크로는 기록을 볼 수만 있고') >= 2)
    check('app 공유 카드 보기 전용 서버 거절', '추가·수정·삭제는 서버에서 거절돼요' in app)
    check('app 서버 view 모드 거절(회귀 없음)', "this.serverMode === 'view' || (App && App.mode === 'view')" in app)

    # ② 근무 일지 명칭·고지
    check('메뉴 「근무 일지 · 센터 공유용」', '근무 일지 · 센터 공유용' in app)
    check('「센터 제출용」 제거', '센터 제출용' not in app)
    check('보조 기록 고지 (시트·PDF·CSV 3곳 이상)', app.count(DISC_SENT) >= 3, app.count(DISC_SENT))
    check('근무 일지 시트 서브 「센터 공유용으로」', '센터 공유용으로 <b>' in app)
    check('worklogCsv 보조 기록 안내 행', "rows.push(['안내', '가족과 센터의 인수인계용 보조 기록입니다." in app)
    check('worklogPrint rep-foot 고지', "'<div class=\"rep-foot\">' + wlDisc" in app)

    # ③ 7일 체크율 공통 분모
    check('공용 계산 doseDayCounts', 'function doseDayCounts(st, k)' in app and 'if (rxStoppedOn(st, k) || pausedOn(st.cfg, k)) return out;' in app)
    check('doseDayCounts 미래 시간대·방 만들기 전 제외', 'if (isToday && slotStartMin(st.cfg, s.id) > nm) { out.future++; return; }' in app
          and 'if (slotBeforeRoomOn(st, s.id, k) && !rec) return;' in app)
    check('가족 주간 카드 doseDayCounts 사용', 'var c = doseDayCounts(st, k);' in app[app.index('function weekAdherence(st)'):app.index('function weekAdherenceCard(st)')])
    check('근무 일지 doseDayCounts 사용', 'var c = doseDayCounts(st, k);' in app[app.index('function worklogRows(st, r)'):app.index('function worklogNote(x)')])
    check('진료 요약서 입원·외박 제외 + future', 'if (rxStoppedOn(st, k) || pausedOn(st.cfg, k)) return;' in app and 'future: futureAll' in app)
    check('「아직 예정 N회 · 미포함」 표기', app.count('회 · 미포함') >= 3, app.count('회 · 미포함'))
    check('도움말 문장 (카드·요약서·근무일지)', app.count(HELP_SENT) >= 4, app.count(HELP_SENT))
    check('체크율 표기 (도래한 N회 중 M회 기록)', ('도래한 ' + "' + rep.expected + '" + '회 중 ') in app and ("'<b>' + pct + '%</b> (도래한 ' + exp + '회 중 ' + tot + '회 기록)'" in app))

    # ④ 알림 기대관리
    check('알림 문구 랜딩', 'class="land-noti"' in app and NOTI_SENT in app)
    check('알림 문구 설정(푸시 카드)', '알림을 받으려면 <b>각 기기에서 권한을 켜 주세요</b>' in app and 'iPhone은 홈 화면에 추가해야 할 수 있어요.' in app)
    check('알림 문구 공유 창·마법사', app.count('iPhone은 홈 화면에 추가해야 할 수 있어요.') >= 4)
    check('알림 문구 도움말 FAQ·JSON-LD', hp.count(NOTI_SENT) >= 2, hp.count(NOTI_SENT))

    # ⑤ 무료 범위·설정 적용 범위
    check('첫 화면 무료 범위 한 줄', 'class="land-free"' in app and '부모님 약 기록·가족 공유·진료용 요약서는 <b>무료</b>예요. 가입 없이 체험해 보세요.' in app and '(보호자 로그인은 선택입니다.)' in app)
    check('설정 적용 범위 상수·라벨', SCOPE_ROOM in app and SCOPE_DEV in app and 'function scopeTag(scope)' in app)
    check('scopeTag 호출 — 가족 방 6개 · 기기 3개 이상', app.count("'room')") >= 6, app.count("'room')"))
    check('어르신 설정 시트 라벨 3곳', app.count('<div class="sc-scope ') == 3)
    check('저장 완료/미저장 라벨', '변경사항을 저장해야 적용돼요.' in app and '방 설정이 저장됐어요.' in app and '방 설정이 저장됐어요 — 가족 방 전체에 바로 반영돼요' in app)


def behavior_checks(b):
    for name, tz, hk, done, exp, pct, future in CASES:
        # hk 는 서울 시각(시, 분) — 폰 시간대와 무관한 같은 순간
        now = datetime(2026, 12, 30, 0, 0, tzinfo=KST) + timedelta(hours=hk[0], minutes=hk[1])
        # ---- 가족: 약 챙긴 비율 카드 · 진료 요약서 ----
        c, pg, errs = open_demo(b, 'family', tz, now)
        wk = pg.inner_text('.wk-card') if pg.query_selector('.wk-card') else ''
        check('%s 가족 카드 %d%% (%d/%d)' % (name, pct, done, exp), ('%d%%' % pct) in wk and ('도래한 %d회 중 %d회 기록' % (exp, done)) in wk, wk[:200])
        check('%s 가족 카드 아직 예정 표기' % name, (('아직 예정 %d회 · 미포함' % future) in wk) if future else ('아직 예정' not in wk), wk)
        check('%s 가족 카드 도움말' % name, HELP_SENT in wk)
        click_tab(pg, '기록')
        rc = pg.inner_text('.rep-cta') if pg.query_selector('.rep-cta') else ''
        check('%s 요약서 진입칩 %d%% (%d/%d)' % (name, pct, done, exp),
              ('순응도 %d%%' % pct) in rc and ('도래한 %d회 중 %d회 기록' % (exp, done)) in rc, rc[:240])
        rb = pg.query_selector('[data-a="report-open"]')
        if rb:
            rb.click(); pg.wait_for_timeout(500)
            rep = pg.inner_text('#report') if pg.query_selector('#report') else ''
            check('%s 진료 요약서 %d%% (%d/%d)' % (name, pct, done, exp),
                  ('도래한 %d회 중 %d회 기록' % (exp, done)) in rep and (('%d%%' % pct) in rep), rep[:300])
            check('%s 진료 요약서 아직 예정' % name, (('아직 예정 %d회 · 미포함' % future) in rep) if future else ('아직 예정' not in rep), rep[:400])
            check('%s 진료 요약서 도움말' % name, HELP_SENT in rep)
            pg.evaluate("()=>{const e=document.querySelector('[data-a=\"report-close\"]'); if(e)e.click();}")
            pg.wait_for_timeout(250)
        check('%s 가족 JS 오류 없음' % name, not errs, errs[:2])
        c.close()

        # ---- 요양보호사: 근무 일지 ----
        c, pg, errs = open_demo(b, 'caregiver', tz, now)
        btn = pg.query_selector('[data-a="worklog"]')
        check('%s 근무 일지 버튼 「센터 공유용」' % name, bool(btn) and '근무 일지 · 센터 공유용' in btn.inner_text(), btn.inner_text() if btn else '')
        if btn:
            btn.click(); pg.wait_for_timeout(400)
            sh = pg.inner_text('#sheet') if pg.query_selector('#sheet') else ''
            check('%s 근무 일지 체크율 %d%% (도래한 %d회 중 %d회 기록)' % (name, pct, exp, done),
                  ('복약 체크율 %d%% (도래한 %d회 중 %d회 기록)' % (pct, exp, done)) in sh, sh[:300])
            check('%s 근무 일지 아직 예정' % name, (('아직 예정 %d회 · 미포함' % future) in sh) if future else ('아직 예정' not in sh), sh[:300])
            check('%s 근무 일지 보조 기록 고지·도움말' % name, DISC_SENT in sh and HELP_SENT in sh)
            check('%s 근무 일지 「센터 제출용」 없음' % name, '센터 제출용' not in sh)
            # 센터 양식도 같은 숫자
            cb = pg.query_selector('[data-a="worklog-fmt"][data-v="center"]')
            if cb:
                cb.click(); pg.wait_for_timeout(300)
                sh2 = pg.inner_text('#sheet')
                check('%s 센터 양식도 같은 체크율' % name, ('복약 체크율 %d%% (도래한 %d회 중 %d회 기록)' % (pct, exp, done)) in sh2, sh2[:200])
            # 인쇄·PDF 미리보기
            pb = pg.query_selector('[data-a="worklog-print"]')
            if pb:
                pb.click(); pg.wait_for_timeout(500)
                rep = pg.inner_text('#report') if pg.query_selector('#report') else ''
                check('%s 근무 일지 PDF 체크율·고지' % name,
                      ('복약 체크율 %d%% (도래한 %d회 중 %d회 기록)' % (pct, exp, done)) in rep and DISC_SENT in rep and HELP_SENT in rep, rep[:400])
                check('%s 근무 일지 PDF 아직 예정' % name, (('아직 예정 %d회 미포함' % future) in rep) if future else ('아직 예정' not in rep), rep[:300])
                pg.evaluate("()=>{const e=document.querySelector('[data-a=\"report-close\"]'); if(e)e.click();}")
                pg.wait_for_timeout(250)
        check('%s 요양보호사 JS 오류 없음' % name, not errs, errs[:2])
        c.close()


def csv_check(b):
    """CSV 안내 행(보조 기록 고지·계산 기준) — 서울 20시 한 번만"""
    now = datetime(2026, 12, 30, 20, 0, tzinfo=KST)
    c = new_ctx(b, 390, 844, 'Asia/Seoul', now, downloads=True)
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('dialog', lambda d: d.accept())
    pg.clock.install(time=now)
    pg.goto(BASE + '/index.html?room=pouchdemo77&mode=caregiver', wait_until='load')
    pg.wait_for_timeout(3100)
    btn = pg.query_selector('[data-a="worklog"]')
    if btn:
        btn.click(); pg.wait_for_timeout(400)
        try:
            with pg.expect_download(timeout=5000) as dl:
                pg.click('[data-a="worklog-csv"]')
            path = dl.value.path()
            txt = open(path, encoding='utf-8-sig', errors='replace').read()
            check('CSV 고지 행', DISC_SENT in txt and HELP_SENT in txt, txt[-300:])
            check('CSV 체크율 요약', '복약 체크율: 89% (도래한 27회 중 24회 기록) · 아직 예정 1회 미포함' in txt, txt[-300:])
            check('CSV 오늘 행 예정 미포함', '"2026-12-30","3","3"' in txt, txt[:300])
        except Exception as ex:
            check('CSV 내려받기', False, str(ex))
    check('CSV JS 오류 없음', not errs, errs[:2])
    c.close()


def shots(b):
    now = datetime(2026, 12, 30, 20, 0, tzinfo=KST)
    for w, h in ((390, 844), (1280, 800)):
        tag = str(w)
        # 랜딩(첫 방문)
        c = new_ctx(b, w, h, 'Asia/Seoul', now)
        pg = c.new_page(); pg.clock.install(time=now)
        pg.goto(BASE + '/index.html', wait_until='load'); pg.wait_for_timeout(1300)
        pg.screenshot(path=os.path.join(SHOTDIR, 'landing-%s.png' % tag), full_page=True)
        # 무료 한 줄·알림 안내가 첫 화면에 보이는지
        check('랜딩 %s 무료 한 줄 노출' % tag, pg.is_visible('.land-free') and pg.is_visible('.land-noti'))
        c.close()
        # 가족: 약 챙긴 비율 카드 + 진료 요약서
        c, pg, errs = open_demo(b, 'family', 'Asia/Seoul', now, w, h)
        pg.locator('.wk-card').screenshot(path=os.path.join(SHOTDIR, 'family-week-card-%s.png' % tag))
        pg.screenshot(path=os.path.join(SHOTDIR, 'family-today-%s.png' % tag), full_page=True)
        click_tab(pg, '기록')
        rb = pg.query_selector('[data-a="report-open"]')
        if rb:
            rb.click(); pg.wait_for_timeout(500)
            pg.screenshot(path=os.path.join(SHOTDIR, 'family-report-%s.png' % tag), full_page=True)
            pg.evaluate("()=>{const e=document.querySelector('[data-a=\"report-close\"]'); if(e)e.click();}")
            pg.wait_for_timeout(200)
        # 설정(고급 → 이 기기 화면 펼침): 적용 범위 라벨·푸시 카드
        click_tab(pg, '설정')
        pg.evaluate("()=>{const d=document.querySelector('details[data-fold=adv]'); if(d) d.open=true;}")
        pg.wait_for_timeout(200)
        pg.evaluate("()=>{const d=document.querySelector('details[data-fold=dev]'); if(d) d.open=true;}")
        pg.wait_for_timeout(250)
        pg.screenshot(path=os.path.join(SHOTDIR, 'family-settings-%s.png' % tag), full_page=True)
        pg.evaluate("()=>{const e=document.querySelector('details[data-fold=dev]'); if(e) e.scrollIntoView({block:'start'});}")
        pg.wait_for_timeout(200)
        pg.screenshot(path=os.path.join(SHOTDIR, 'settings-device-scope-%s.png' % tag))
        c.close()
        # 요양보호사: 근무 일지(센터 양식)
        c, pg, errs = open_demo(b, 'caregiver', 'Asia/Seoul', now, w, h)
        wb = pg.query_selector('[data-a="worklog"]')
        if wb:
            wb.click(); pg.wait_for_timeout(400)
            pg.screenshot(path=os.path.join(SHOTDIR, 'caregiver-worklog-%s.png' % tag))
            cb = pg.query_selector('[data-a="worklog-fmt"][data-v="center"]')
            if cb:
                cb.click(); pg.wait_for_timeout(300)
                pg.screenshot(path=os.path.join(SHOTDIR, 'caregiver-worklog-center-%s.png' % tag))
        c.close()
        # 어르신: 설정 시트 적용 범위
        c, pg, errs = open_demo(b, 'senior', 'Asia/Seoul', now, w, h)
        pg.evaluate("()=>{const e=[...document.querySelectorAll('[data-a=\"sr-settings\"]')].find(x=>x.getClientRects().length); if(e) e.click();}")
        pg.wait_for_timeout(400)
        pg.screenshot(path=os.path.join(SHOTDIR, 'senior-settings-%s.png' % tag))
        c.close()


def main():
    static_checks()
    with sync_playwright() as p:
        b = p.chromium.launch()
        behavior_checks(b)
        csv_check(b)
        shots(b)
        b.close()
    print('checks', CHECKS[0], 'fails', len(FAILS))
    if FAILS:
        print('FAIL v7.2.2 교정 카피·체크율')
        sys.exit(1)
    print('PASS v7.2.2 교정 카피·체크율')


if __name__ == '__main__':
    main()
