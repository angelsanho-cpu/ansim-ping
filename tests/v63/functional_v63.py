"""안심핑 v6.3 기능 검증 — 새로 고친 4가지 버그 + 입원·외박 + 정렬.

  1) 서버가 거절한 기록 1건이 뒤의 대기열을 막지 않는다 (거절만 분리)
  2) 약국 기기에 방 열쇠가 남지 않는다 (발급 완료·인쇄 뒤 저장소 확인)
  3) 방이 2개 이상일 때 방 전환 확인 단계가 뜨고, 바뀐 뒤 대상이 보인다
  4) 보기 열쇠(view)는 화면에서도, 서버 모드에서도 쓰기가 막힌다
  5) 입원·외박(쉬는 기간)에는 약 칸이 비고 '입원 중' 안내가 보인다
  6) 지난 날짜를 나중에 고치면 나중 기록이 이긴다 (rt 정렬)

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
  python3 tests/v63/functional_v63.py
"""
import http.server, socketserver, threading, json, os, sys, time
# 앱은 하루를 서울 시간으로 셉니다 — 테스트가 넣는 날짜도 서울 기준으로(컨테이너가 UTC여도 00~09시 KST에 어긋나지 않게)
os.environ['TZ'] = 'Asia/Seoul'; time.tzset()
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
socketserver.TCPServer.allow_reuse_address = True


class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass


srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{PORT}'

NOW = int(time.time() * 1000)
TODAY = time.strftime('%Y-%m-%d', time.localtime())
FAILS = []
CHECKS = [0]


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:400]))
        print('  FAIL', name, '|', str(detail)[:300])


def dayago(n):
    return time.strftime('%Y-%m-%d', time.localtime(time.time() - n * 86400))


def cfg(elder='김순자', tokens=None, **kw):
    c = {
        'elder': elder,
        'slots': {'fast': {'on': False}, 'am': {'on': True}, 'lunch': {'on': True}, 'dinner': {'on': True}, 'bed': {'on': True}},
        'alarm': {'fast': {'on': False, 'time': '06:30'}, 'am': {'on': True, 'time': '00:01'},
                  'lunch': {'on': True, 'time': '12:30'}, 'dinner': {'on': True, 'time': '19:00'}, 'bed': {'on': True, 'time': '21:00'}},
        'pouch': {'on': False},
        'pharmacy': {'name': '밍기적약국', 'phone': '032-000-0000'},
        'tokens': tokens or {'s': 'senior0001', 'c': 'caregiver1', 'f': 'family0001', 'v': 'view000001'},
        'tokenOnly': True,
    }
    c.update(kw)
    return c


def op_cfg(v, i=0, t=None):
    return {'id': 'cfg%d' % i, 't': t or (NOW - 5000 + i), 'k': 'config', 'v': v}


def seed(pg, room, ops, consent=True, extra=None):
    blob = json.dumps(ops, ensure_ascii=False)
    js = "try { localStorage.setItem('ansimping:%s', %s);" % (room, json.dumps(blob, ensure_ascii=False))
    if consent:
        js += " localStorage.setItem('ansim:consent:room:%s', String(%d));" % (room, NOW)
    for k, v in (extra or {}).items():
        js += " localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)))
    js += " } catch (e) {}"
    pg.add_init_script(script=js)


def stub_supabase(ctx, mode='caregiver', push=None):
    def handle(route):
        url = route.request.url
        fn = url.split('/rpc/')[-1].split('?')[0]
        body = {}
        try:
            body = json.loads(route.request.post_data or '{}')
        except Exception:
            pass
        out = None
        status = 200
        if fn == 'ansim_room':
            out = {'exists': True, 'mode': mode}
        elif fn == 'ansim_pull':
            out = {'ops': [], 'cursor': 0}
        elif fn == 'ansim_push':
            if push:
                status, out = push(body)
            else:
                out = 1
        elif fn == 'ansim_create_room':
            out = True
        elif fn in ('ansim_touch', 'ansim_track'):
            out = None
        elif fn == 'ansim_invite_state':
            out = {'exp': '', 'expired': False}
        elif fn == 'ansim_cron_status':
            out = {'ok': True, 'version': 'v6.3-test'}
        else:
            out = {}
        route.fulfill(status=status, content_type='application/json', body=json.dumps(out))
    ctx.route('**/rest/v1/rpc/**', handle)


def errwatch(pg):
    errs = []

    def onerr(e):
        errs.append('pageerror: ' + str(e))

    def oncon(m):
        if m.type == 'error' and 'Failed to load resource' not in m.text:
            errs.append('console: ' + m.text)
    pg.on('pageerror', onerr)
    pg.on('console', oncon)
    pg.on('dialog', lambda d: d.accept())
    return errs


def new_page(b, w=390, h=844, mode='caregiver', push=None):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block')
    c.add_init_script(script="try{ localStorage.setItem('ansim:fx','0'); }catch(e){}")
    stub_supabase(c, mode=mode, push=push)
    pg = c.new_page()
    return c, pg


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()

        # ---------- 1) 거절 1건이 대기열을 막지 않는다 ----------
        c, pg = new_page(b, push=lambda body: ((400, {'code': '22023', 'message': 'bad'})
                                                if body.get('p_ops', [{}])[0].get('id') == 'bad1' else (200, 1)))
        errs = errwatch(pg)
        room = 'qtest1'
        seed(pg, room, [op_cfg(cfg())], extra={
            'ansim:ktoken:' + room: 'caregiver1',
            'ansim:queue:' + room: json.dumps([
                {'id': 'bad1', 't': NOW - 1000, 'k': 'slot', 'date': TODAY, 'slot': 'am', 'v': True, 'by': 'caregiver'},
                {'id': 'good1', 't': NOW - 900, 'k': 'slot', 'date': TODAY, 'slot': 'lunch', 'v': True, 'by': 'caregiver'},
            ]),
        })
        pg.goto(f'{BASE}/index.html?room={room}#k=caregiver1', wait_until='load')
        pg.wait_for_timeout(2200)
        pg.evaluate("() => window.dispatchEvent(new Event('online'))")
        pg.wait_for_timeout(2500)
        st = pg.evaluate("""() => ({
          q: JSON.parse(localStorage.getItem('ansim:queue:qtest1') || '[]'),
          f: JSON.parse(localStorage.getItem('ansim:failed:qtest1') || '[]')
        })""")
        check('T1 거절 1건은 대기열에서 빠져 실패 목록으로', len([o for o in st['f'] if o['id'] == 'bad1']) == 1, st)
        check('T1 뒤의 정상 기록은 전송되어 대기열이 빈다', len(st['q']) == 0, st['q'])
        pg.click('button.tab:has-text("설정")', force=True)
        pg.wait_for_timeout(400)
        txt = pg.inner_text('#app')
        check('T1 설정에 [보내지 못한 기록] 카드', '보내지 못한 기록' in txt and '다시 보내기' in txt, txt[:200])
        check('T1 JS 오류 없음', not errs, errs[:3])
        c.close()

        # ---------- 2) 약국 발급 뒤 기기에 열쇠가 남지 않는다 ----------
        c, pg = new_page(b)
        errs = errwatch(pg)
        pg.goto(f'{BASE}/index.html?mode=pharmacy', wait_until='load')
        pg.wait_for_timeout(900)
        pg.fill('#phgName', '밍기적약국')
        pg.fill('#phgElder', '김순자')
        pg.click('[data-a="ph-create"]', force=True)
        pg.wait_for_selector('text=방을 만들었어요', timeout=8000)
        pg.wait_for_timeout(1200)
        keys = pg.evaluate("""() => {
          const out = {keys: [], index: null, phissued: [], seed: []};
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            out.keys.push(k);
            if (k === 'ansim:phissued:index') out.index = localStorage.getItem(k);
            if (k.indexOf('ansim:phissued:') === 0 && k !== 'ansim:phissued:index') out.phissued.push(k);
            if (k.indexOf('ansimping:') === 0) out.seed.push(k + '=' + (localStorage.getItem(k) || '').slice(0, 60));
          }
          return out;
        }""")
        room2 = ''
        try:
            room2 = json.loads(keys['index'])[0]['room']
        except Exception:
            pass
        idx_text = keys['index'] or ''
        check('T2 발급 기록(열쇠 없음)이 남는다', bool(room2) and room2 in idx_text and 'caregiver' not in idx_text, idx_text[:200])
        check('T2 기기에 방 상태(seed)를 저장하지 않는다', not any(s.startswith('ansimping:') for s in keys['seed']), keys['seed'])
        check('T2 phissued(열쇠 포함) 기록을 저장하지 않는다', not keys['phissued'], keys['phissued'])
        check('T2 어떤 키에도 열쇠 값이 없다', 'caregiver' not in json.dumps(keys), keys['keys'])
        txt = pg.inner_text('#app')
        check('T2 “이 약국 기기에는 방 열쇠를 보관하지 않아요” 안내', '열쇠' in txt and ('보관하지 않' in txt or '지워' in txt), txt[:200])
        check('T2 JS 오류 없음', not errs, errs[:3])
        c.close()

        # ---------- 3) 방이 2개 이상이면 바꾸기 전에 확인 ----------
        c, pg = new_page(b)
        errs = errwatch(pg)
        ra, rb = 'roomaa01', 'roombb01'
        seed(pg, ra, [op_cfg(cfg(elder='김순자'))], extra={'ansim:ktoken:' + ra: 'caregiver1'})
        pg.add_init_script(script="try{ localStorage.setItem('ansimping:roombb01', %s); localStorage.setItem('ansim:ktoken:roombb01','caregiver22'); localStorage.setItem('ansim:consent:room:roombb01','1'); }catch(e){}"
                           % json.dumps(json.dumps([op_cfg(cfg(elder='박영희', tokens={'s': 'senior0002', 'c': 'caregiver22', 'f': 'family0002', 'v': 'view000002'}))], ensure_ascii=False)))
        pg.goto(f'{BASE}/index.html?room={ra}#k=caregiver1', wait_until='load')
        pg.wait_for_timeout(1000)
        btn = pg.query_selector('[data-a="open-room"][data-v="roombb01"]')
        check('T3 다른 방 바로가기가 보인다', bool(btn), pg.inner_text('#app')[:150])
        if btn:
            btn.click(force=True)
            pg.wait_for_timeout(500)
            sheet = pg.inner_text('#sheet')
            check('T3 “○○○ 어르신 맞나요?” 확인 단계', '맞나요' in sheet and '박영희' in sheet, sheet[:200])
            go = pg.query_selector('[data-a="switch-go"]')
            check('T3 “네, ○○○ 어르신 방으로” 버튼', bool(go), sheet[:120])
            if go:
                go.click(force=True)
                pg.wait_for_url('**roombb01**', timeout=6000)
                pg.wait_for_timeout(1000)
                body = pg.inner_text('#app')
                check('T3 바뀐 뒤 대상이 분명히 보인다', '박영희' in body and '바뀌었어요' in body, body[:200])
        check('T3 JS 오류 없음', not errs, errs[:3])
        c.close()

        # ---------- 4) 보기 열쇠 — 화면·서버 모드 모두 막힘 ----------
        c, pg = new_page(b, mode='view')
        errs = errwatch(pg)
        rv = 'viewroom1'
        seed(pg, rv, [op_cfg(cfg(elder='최말순'))], extra={'ansim:ktoken:' + rv: 'view000001'})
        pg.goto(f'{BASE}/index.html?room={rv}&view=1#k=view000001', wait_until='load')
        pg.wait_for_timeout(1200)
        body = pg.inner_text('#app')
        check('T4 보기 전용 안내가 보인다', '보기 전용' in body, body[:200])
        pg.click('button.tab:has-text("설정")', force=True)
        pg.wait_for_timeout(400)
        before = pg.evaluate("() => localStorage.getItem('ansim:dark')")
        sw = pg.query_selector('[data-a="dark-toggle"]')
        # v6.5: 설정이 접힌 구역(<details>) 안으로 들어갔습니다 — 먼저 펼친 뒤 누릅니다
        pg.evaluate("() => { const e=document.querySelector('[data-a=\"dark-toggle\"]'); let d=e && e.closest('details'); while (d) { d.open = true; d = d.parentElement && d.parentElement.closest('details'); } }")   # v7.0.2 고급 설정 안에 한 겹 더
        if sw:
            sw.click(force=True)
            pg.wait_for_timeout(500)
        after = pg.evaluate("() => localStorage.getItem('ansim:dark')")
        toast = pg.inner_text('#toast')
        # v6.5: 보기 전용 화면은 쓰기 버튼을 아예 숨깁니다(1-6). 숨겼거나, 보여도 눌러서 바뀌지 않으면 통과
        check('T4 보기 전용은 설정을 바꿀 수 없다', before == after and (sw is None or '보기 전용' in toast), f'{before}/{after}/{toast}/btn={sw is not None}')
        c.close()

        c, pg = new_page(b, mode='view')
        errs = errwatch(pg)
        seed(pg, rv, [op_cfg(cfg(elder='최말순'))], extra={'ansim:ktoken:' + rv: 'view000001'})
        pg.goto(f'{BASE}/index.html?room={rv}#k=view000001', wait_until='load')
        pg.wait_for_timeout(1200)
        body = pg.inner_text('#app')
        check('T4 서버가 view라고 하면 ?view 없이도 막힌다', '보기 전용' in body, body[:200])
        c.close()

        # ---------- 5) 입원·외박(쉬는 기간) ----------
        c, pg = new_page(b)
        errs = errwatch(pg)
        rp = 'pauseroom1'
        cf = cfg(elder='이복순')
        cf['pause'] = {'on': True, 'from': dayago(1), 'to': dayago(-1), 'why': 'hosp'}
        seed(pg, rp, [op_cfg(cf)], extra={'ansim:ktoken:' + rp: 'caregiver1'})
        pg.goto(f'{BASE}/index.html?room={rp}#k=caregiver1', wait_until='load')
        pg.wait_for_timeout(1000)
        body = pg.inner_text('#app')
        check('T5 입원 중 안내가 보인다', '입원 중' in body, body[:200])
        check('T5 쉬는 기간에는 약 체크 버튼이 없다', pg.evaluate("() => document.querySelectorAll('[data-a=\"slot\"]').length") == 0,
              pg.evaluate("() => document.querySelectorAll('[data-a=\"slot\"]').length"))
        check('T5 JS 오류 없음', not errs, errs[:3])
        c.close()

        # ---------- 6) 지난 날짜 보완 기록 정렬(rt) ----------
        c, pg = new_page(b)
        errs = errwatch(pg)
        rt_room = 'rttest001'
        d2 = dayago(2)
        stamp = int(time.mktime(time.strptime(d2 + ' 08:00', '%Y-%m-%d %H:%M')) * 1000)
        ops = [op_cfg(cfg(elder='한복순')),
               {'id': 'old-take', 't': stamp, 'rt': NOW - 60000, 'k': 'slot', 'date': d2, 'slot': 'am', 'v': True, 'p': 3, 'pt': 60, 'by': 'caregiver'},
               {'id': 'new-skip', 't': stamp, 'rt': NOW - 1000, 'k': 'slot', 'date': d2, 'slot': 'am', 'v': 'skip', 'reason': '입원', 'by': 'family'}]
        seed(pg, rt_room, ops, extra={'ansim:ktoken:' + rt_room: 'family0001'})
        pg.goto(f'{BASE}/index.html?room={rt_room}#k=family0001', wait_until='load')
        pg.wait_for_timeout(900)
        for _ in range(2):
            pg.click('[data-a="day-move"][data-v="-1"]', force=True)
            pg.wait_for_timeout(350)
        body = pg.inner_text('#app')
        check('T6 나중에 고친 “못 먹음”이 이긴다', '못 먹음' in body, body[:300])
        check('T6 JS 오류 없음', not errs, errs[:3])
        c.close()

        b.close()

    print('\n=== 결과: %d/%d 통과, 실패 %d ===' % (CHECKS[0] - len(FAILS), CHECKS[0], len(FAILS)))
    return 0 if not FAILS else 1


if __name__ == '__main__':
    sys.exit(main())
