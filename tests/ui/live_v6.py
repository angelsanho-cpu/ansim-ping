"""라이브(https://angelsanho-cpu.github.io/ansim-ping/) v6.0 확인 + 스크린샷.

실행: LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
      python3 tests/ui/live_v6.py
"""
import json, os, time
from playwright.sync_api import sync_playwright

LIVE = 'https://angelsanho-cpu.github.io/ansim-ping'
OUT = '/workspace/reports/ansim-v60'
os.makedirs(OUT, exist_ok=True)
res = {'checks': [], 'shots': []}


def check(name, ok, detail=''):
    res['checks'].append({'name': name, 'ok': bool(ok), 'detail': str(detail)[:200]})


def seed(pg, room, ops):
    js = "try{localStorage.setItem('ansimping:%s', %s);localStorage.setItem('ansim:consent:room:%s', String(%d));}catch(e){}" % (
        room, json.dumps(json.dumps(ops, ensure_ascii=False), ensure_ascii=False), room, int(time.time() * 1000))
    pg.add_init_script(script=js)


def cfg(**kw):
    c = {'elder': '김순자', 'slots': {'fast': {'on': False}, 'am': {'on': True}, 'lunch': {'on': True},
                                       'dinner': {'on': True}, 'bed': {'on': True}},
         'alarm': {'fast': {'on': False, 'time': '06:30'}, 'am': {'on': True, 'time': '08:00'},
                   'lunch': {'on': True, 'time': '12:30'}, 'dinner': {'on': True, 'time': '19:00'},
                   'bed': {'on': True, 'time': '21:00'}},
         'pouch': {'on': True, 'total': 60, 'start': 18, 'at': 0, 'pack': 'mixed'},
         'vitals': {'on': True}, 'careNotes': ['dm', 'bp'],
         'famMsg': '오늘도 잘 챙겨 드세요. 사랑해요',
         'caregiverName': '이정희',
         'pharmacy': {'name': '밍기적약국', 'phone': '032-000-0000', 'addr': '인천 연수구'},
         'care': {'mealAsk': True, 'escOn': True, 'escCare': 15, 'escFam': 60, 'nudgeOn': True, 'nudgeAt': '12:00'}}
    c.update(kw)
    return c


def op(v, i=0):
    return {'id': 'cfg%d' % i, 't': int(time.time() * 1000) + i, 'k': 'config', 'v': v}


def local_only(c):
    # 라이브 파일은 GitHub Pages에서, 서버 동기화는 끊고(시드한 이 기기 기록) 화면을 확인합니다
    c.route('**supabase.co/**', lambda r: r.abort())
    return c


def shot(pg, name, full=False):
    p = os.path.join(OUT, name)
    pg.screenshot(path=p, full_page=full)
    res['shots'].append(p)
    return p


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='allow')
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if (m.type == 'error' and 'Failed to load' not in m.text) else None)

    # 1) 라이브 기본 확인
    pg.goto(LIVE + '/index.html', wait_until='load')
    pg.wait_for_timeout(1500)
    ver = pg.evaluate("() => window.__ansim && window.__ansim.App ? 1 : 0")
    appjs = pg.evaluate("() => Array.from(document.scripts).map(s=>s.src).join(',')")
    check('라이브 app.js?v=80 로드', 'app.js?v=80' in appjs, appjs)
    check('라이브 boot.js 로드', 'boot.js?v=80' in appjs, appjs)
    check('라이브 앱 초기화', ver == 1)
    check('라이브 CSP 인라인 스크립트 제거 후 오류 없음', not errs, errs[:3])
    shot(pg, '01-landing.png')

    # 2) 데모 3모드
    for mode, nm in [('senior', '02-demo-senior.png'), ('caregiver', '03-demo-caregiver.png'), ('family', '04-demo-family.png')]:
        e2 = []
        pg.on('pageerror', lambda e: e2.append(str(e)))
        pg.goto(LIVE + '/index.html?room=pouchdemo77&mode=' + mode, wait_until='load')
        pg.wait_for_timeout(1400)
        check('데모 %s 오류 없음' % mode, not e2, e2[:2])
        shot(pg, nm)
        pg.remove_listener('pageerror', pg.listeners('pageerror')[-1]) if False else None

    # 3) 어르신: 처방 종료 확인 + 글씨 크기 질문 + 자랑 카드
    c2 = local_only(b.new_context(viewport={'width': 390, 'height': 844}))
    p2 = c2.new_page()
    e3 = []
    p2.on('pageerror', lambda e: e3.append(str(e)))
    ops = [op(cfg(rx={'end': '2026-12-01'}))]
    seed(p2, 'livev6rx01', ops)
    p2.goto(LIVE + '/index.html?room=livev6rx01&mode=senior', wait_until='load')
    p2.wait_for_timeout(1500)
    check('라이브 어르신: 처방 종료 확인 배너', p2.is_visible('.rx-ask.sr'))
    check('라이브 어르신: 글씨 크기 첫 질문', p2.is_visible('.big-ask'))
    shot(p2, '05-senior-rx-ask.png', full=True)

    # 4) 어르신: 오늘 다 챙긴 날 + 자랑 카드
    c3 = local_only(b.new_context(viewport={'width': 390, 'height': 844}))
    p3 = c3.new_page()
    e4 = []
    p3.on('pageerror', lambda e: e4.append(str(e)))
    ops2 = [op(cfg())]
    today = time.strftime('%Y-%m-%d')
    for sid in ['am', 'lunch', 'dinner', 'bed']:
        ops2.append({'id': 'sl' + sid, 't': int(time.time() * 1000) + 5, 'k': 'slot', 'date': today,
                     'slot': sid, 'v': True, 'p': 18, 'pt': 60, 'by': 'caregiver'})
    ops2.append({'id': 'msg1', 't': int(time.time() * 1000) + 6, 'k': 'handover', 'date': today,
                 'v': '점심 식사 절반 드심, 컨디션 좋음'})
    seed(p3, 'livev6pr01', ops2)
    p3.goto(LIVE + '/index.html?room=livev6pr01&mode=senior', wait_until='load')
    p3.wait_for_timeout(1500)
    p3.click('[data-a="big-ask"][data-v="1"]')
    p3.wait_for_timeout(400)
    check('라이브 자랑 버튼', p3.is_visible('[data-a="proud-open"]'))
    p3.click('[data-a="proud-open"]')
    p3.wait_for_timeout(500)
    check('라이브 자랑 카드', p3.is_visible('.srm.proud'))
    shot(p3, '06-senior-proud.png')

    # 5) 자녀: 처방 확인 · 안부 · 0개인 날 · 알림 단계 설정
    c4 = local_only(b.new_context(viewport={'width': 390, 'height': 844}))
    p4 = c4.new_page()
    e5 = []
    p4.on('pageerror', lambda e: e5.append(str(e)))
    seed(p4, 'livev6fm01', [op(cfg(rx={'end': '2026-12-01'}))])
    p4.goto(LIVE + '/index.html?room=livev6fm01&mode=family', wait_until='load')
    p4.wait_for_timeout(1500)
    check('라이브 자녀: 처방 확인 카드', p4.is_visible('.rx-ask-card'))
    check('라이브 자녀: 안부 확인 카드', p4.is_visible('.card.nudge'))
    shot(p4, '07-family-rx-ask-nudge.png', full=True)
    p4.click('[data-a="tab"][data-v="settings"]')
    p4.wait_for_timeout(700)
    check('라이브 설정: 알림 단계', p4.is_visible('[data-a="care-toggle2"]'))
    p4.evaluate("() => { const e=document.querySelector('[data-a=\"care-toggle2\"]'); if(e) e.scrollIntoView({block:'center'}); }")
    p4.wait_for_timeout(300)
    shot(p4, '08-settings-alert-plan.png')
    p4.evaluate("() => { const e=document.querySelector('.settings-link, [data-a=\"share-view\"]'); if(e) e.scrollIntoView({block:'center'}); }")
    p4.wait_for_timeout(300)
    shot(p4, '14-settings-viewlink.png')

    # 6) 자녀: 오늘 다 챙긴 날(0개인 날 카드)
    c5 = local_only(b.new_context(viewport={'width': 390, 'height': 844}))
    p5 = c5.new_page()
    ops3 = [op(cfg())]
    for sid in ['am', 'lunch', 'dinner', 'bed']:
        ops3.append({'id': 'sl' + sid, 't': int(time.time() * 1000) + 5, 'k': 'slot', 'date': today,
                     'slot': sid, 'v': True, 'p': 18, 'pt': 60, 'by': 'caregiver'})
    seed(p5, 'livev6qd01', ops3)
    p5.goto(LIVE + '/index.html?room=livev6qd01&mode=family', wait_until='load')
    p5.wait_for_timeout(1400)
    check('라이브 자녀: 알림 0개인 날 카드', p5.is_visible('.quiet-day'))
    p5.evaluate("() => { const e=document.querySelector('.quiet-day'); if(e) e.scrollIntoView({block:'center'}); }")
    p5.wait_for_timeout(400)
    shot(p5, '09-family-quiet-day.png')
    p5.evaluate("() => window.scrollTo(0,0)")
    p5.wait_for_timeout(200)

    # 7) 요양보호사: 근무 일지 센터 양식
    c6 = local_only(b.new_context(viewport={'width': 390, 'height': 844}))
    p6 = c6.new_page()
    seed(p6, 'livev6cg01', ops3)
    p6.goto(LIVE + '/index.html?room=livev6cg01&mode=caregiver', wait_until='load')
    p6.wait_for_timeout(1400)
    p6.click('[data-a="worklog"]')
    p6.wait_for_timeout(600)
    p6.click('[data-a="worklog-fmt"][data-v="center"]')
    p6.wait_for_timeout(600)
    check('라이브 요양보호사: 근무 일지 센터 양식', p6.is_visible('[data-a="worklog-fmt"]'))
    shot(p6, '10-caregiver-worklog-center.png')

    # 8) 보기 전용
    c7 = local_only(b.new_context(viewport={'width': 390, 'height': 844}))
    p7 = c7.new_page()
    seed(p7, 'livev6vo01', ops3)
    p7.goto(LIVE + '/index.html?room=livev6vo01&mode=family&view=1', wait_until='load')
    p7.wait_for_timeout(1400)
    check('라이브 보기 전용 배너', p7.is_visible('.view-only'))
    shot(p7, '11-family-view-only.png')

    # 9) 기기 안내 카드 (아이폰 UA)
    c8 = local_only(b.new_context(viewport={'width': 390, 'height': 844}, user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'))
    p8 = c8.new_page()
    seed(p8, 'livev6dg01', ops3)
    p8.goto(LIVE + '/index.html?room=livev6dg01&mode=family', wait_until='load')
    p8.wait_for_timeout(1400)
    check('라이브 아이폰: 홈 화면 추가 띠 (v6.8)', p8.is_visible('.a2hs'))
    shot(p8, '12-ios-device-guide.png')

    # 10) 암호화 백업 두 번 입력
    c9 = local_only(b.new_context(viewport={'width': 390, 'height': 844}))
    p9 = c9.new_page()
    seed(p9, 'livev6en01', ops3)
    p9.goto(LIVE + '/index.html?room=livev6en01&mode=family', wait_until='load')
    p9.wait_for_timeout(1400)
    p9.click('[data-a="tab"][data-v="settings"]')
    p9.wait_for_timeout(600)
    p9.click('[data-a="export-enc"]')
    p9.wait_for_timeout(600)
    check('라이브 백업: 두 번 입력', p9.is_visible('#encPw1') and p9.is_visible('#encPw2'))
    shot(p9, '13-backup-two-passwords.png')

    res['errors'] = errs
    b.close()

ok = sum(1 for c in res['checks'] if c['ok'])
print(json.dumps({'ok': ok, 'total': len(res['checks']), 'checks': res['checks'], 'shots': res['shots']}, ensure_ascii=False, indent=1))
