#!/usr/bin/env python3
"""안심핑 v6.9.3 — 라이브 실서버에서 심평원 엑셀 불러오기 종단 확인.

진짜 새 방을 만들어(동의 → 새로 시작하기) 엑셀을 올려 약 6개를 등록하고,
① 서버(Postgres)에 실제로 들어갔는지 ② 새로고침(서버에서 다시 받기)해도 남는지
확인한 뒤 그 방을 서버에서 지웁니다.

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
  python3 tests/v693/live_online.py
"""
import json, os, re, sys, time
from playwright.sync_api import sync_playwright

LIVE = 'https://angelsanho-cpu.github.io/ansim-ping'
SUPA = 'https://dvguhjohruxjlynysams.supabase.co'
KEY = 'sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol'
HERE = os.path.dirname(os.path.abspath(__file__))
SAMPLE = os.path.join(HERE, 'samples', 'hira-sample.xlsx')
ST = '/workspace/work/ansim-qa'
os.makedirs(ST, exist_ok=True)
RES = {'checks': [], 'fails': []}


def check(name, ok, detail=''):
    RES['checks'].append({'name': name, 'ok': bool(ok), 'detail': str(detail)[:300]})
    if not ok:
        RES['fails'].append({'name': name, 'detail': str(detail)[:800]})
    print(('  OK   ' if ok else '  FAIL ') + name + ('' if ok else ' · ' + str(detail)[:300]))


def rpc(ctx, fn, body):
    r = ctx.request.post(SUPA + '/rest/v1/rpc/' + fn,
                         headers={'apikey': KEY, 'Authorization': 'Bearer ' + KEY,
                                  'Content-Type': 'application/json'},
                         data=body)
    try:
        return r.status, r.json()
    except Exception:
        return r.status, None


def body(pg):
    return pg.inner_text('body')


with sync_playwright() as p:
    b = p.chromium.launch()
    c = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block',
                      timezone_id='Asia/Seoul', locale='ko-KR')
    pg = c.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
    pg.goto(LIVE + '/?', wait_until='networkidle')
    pg.wait_for_timeout(800)
    pg.click('[data-a="newroom"]')
    pg.wait_for_timeout(400)
    pg.click('[data-a="cs-a"]')
    pg.click('[data-a="cs-b"]')
    pg.click('[data-a="cs-ok"]')
    pg.wait_for_timeout(3000)
    room = re.search(r'room=([a-z0-9]+)', pg.url).group(1)
    print('ROOM', room)
    tok = None
    for k, v in pg.evaluate("()=>Object.fromEntries(Object.entries(localStorage))").items():
        if k == 'ansimping:' + room:
            for o in json.loads(v):
                if o.get('k') == 'config' and o.get('v', {}).get('tokens'):
                    tok = o['v']['tokens']
    st, data = rpc(c, 'ansim_room', {'p_room': room, 'p_token': (tok or {}).get('f')})
    check('새 방이 서버에 등록됨', st == 200 and data and data.get('exists') is True, {'st': st, 'data': data})
    pg_html = c.request.get(LIVE + '/index.html').text()
    check('빌드 v6.9.3 · 자원 v=109', 'ansim-ping/app.js?v=109' in pg_html or 'app.js?v=109' in pg_html, pg_html[:0])
    pg.click('[data-a="tab"][data-v="stats"]')
    pg.wait_for_timeout(600)
    pg.click('[data-a="hira-open"]')
    pg.wait_for_selector('#hiraFile', state='attached')
    pg.set_input_files('#hiraFile', SAMPLE)
    pg.wait_for_timeout(1500)
    check('라이브: 미리보기 7가지', pg.locator('.hi-row').count() == 7, pg.locator('.hi-row').count())
    pg.click('[data-a="hira-import"]')
    pg.wait_for_timeout(700)
    t = body(pg)
    check('라이브: 등록 뒤 시트 닫힘', pg.locator('#sheet').is_hidden())
    pg.wait_for_timeout(2800)
    check('라이브: 7개 등록(새 방이라 중복 없음)', '7개를 약 목록에 넣었어요' in t, t[:200])
    card = pg.inner_text('.drug-card')
    check('라이브: 약 목록 7개', '7개' in card, card[:160])

    # 서버에 실제로 들어갔는지 (가족 열쇠로 pull)
    st, d = rpc(c, 'ansim_pull', {'p_room': room, 'p_token': (tok or {}).get('f'), 'p_after': 0, 'p_limit': 300})
    ops = (d or {}).get('ops') if isinstance(d, dict) else None
    drugs = [o for o in (ops or []) if o.get('k') == 'drug' and (o.get('v') or {}).get('name')]
    names = [o['v']['name'] for o in drugs]
    check('서버에 약 기록 저장(pull)', st == 200 and len(drugs) >= 7, {'status': st, 'n': len(drugs)})
    for nm in ['메트포르민정500밀리그램(메트포르민염산염)', '에페리손염산염정50밀리그램']:
        check('서버 기록에 %s' % nm, nm in names, names)
    check('서버 기록에 병원(처방기관)', any((o['v'].get('hosp') or '') == '연세정형외과의원' for o in drugs))

    # 새로고침 → 서버에서 다시 받아도 남는지
    pg.reload(wait_until='networkidle')
    pg.wait_for_timeout(2500)
    pg.click('[data-a="tab"][data-v="stats"]')
    pg.wait_for_timeout(800)
    card2 = pg.inner_text('.drug-card')
    check('새로고침 뒤에도 약 목록 7개', '7개' in card2, card2[:200])
    check('새로고침 뒤 약 이름 보임', '에페리손염산염정50밀리그램' in card2)

    # 뒷정리 — 만든 방 삭제
    st, dd = rpc(c, 'ansim_delete_room', {'p_room': room, 'p_token': (tok or {}).get('f')})
    check('시험 방 삭제', st == 200, {'status': st, 'data': dd})
    st2, d2 = rpc(c, 'ansim_room', {'p_room': room, 'p_token': (tok or {}).get('f')})
    check('삭제 확인(방 없음)', st2 == 200 and (d2 or {}).get('exists') is not True, d2)
    check('JS 오류 0', not errs, errs[:3])
    c.close()
    b.close()

fails = RES['fails']
print('\n=== 결과: %d/%d 통과 ===' % (len(RES['checks']) - len(fails), len(RES['checks'])))
json.dump(RES, open(ST + '/v693-live-online.json', 'w'), ensure_ascii=False, indent=1)
for f in fails:
    print('FAIL |', f['name'], '|', f['detail'])
sys.exit(0 if not fails else 1)
