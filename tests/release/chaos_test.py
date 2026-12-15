"""불안정한 인터넷 흉내 — 가짜 서버(id로 한 번만 저장) + 무작위 끊김·500·지연·'저장 후 응답만 끊김' + 오프라인 반복.
요양보호사 폰·가족 폰 2대. 실제 DB는 쓰지 않습니다."""
import sys, json, random, time, datetime
from zoneinfo import ZoneInfo
import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'v63'))
import functional_v63 as F
from playwright.sync_api import sync_playwright
SEED = int(sys.argv[1]) if len(sys.argv) > 1 else 1
rnd = random.Random(SEED)
res = []
def chk(n, ok, d=''):
    res.append(ok); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else ' | ' + str(d)[:400]))
SERVER = []          # 저장 순서 = seq
IDS = {}             # id → op (중복 저장 금지)
DUP = [0]
STATS = {'abort':0,'500':0,'delay':0,'lost_reply':0,'ok':0}
CHAOS = [True]
now = datetime.datetime.now(ZoneInfo('Asia/Seoul')).replace(hour=20, minute=40, second=0, microsecond=0)
DK = now.strftime('%Y-%m-%d')
def apply(ops):
    for o in ops:
        if not isinstance(o, dict) or not o.get('id'): continue
        if o['id'] in IDS: DUP[0] += 1; continue
        IDS[o['id']] = o; SERVER.append(o)
def stub(ctx, mode):
    def handle(route):
        fn = route.request.url.split('/rpc/')[-1].split('?')[0]
        try: body = json.loads(route.request.post_data or '{}')
        except Exception: body = {}
        if CHAOS[0] and fn in ('ansim_push', 'ansim_pull'):
            r = rnd.random()
            if r < 0.30: STATS['abort'] += 1; return route.abort()
            if r < 0.45: STATS['500'] += 1; return route.fulfill(status=500, body='{"message":"boom"}', content_type='application/json')
            if r < 0.65: STATS['delay'] += 1; time.sleep(rnd.uniform(0.5, 1.5))
            elif r < 0.80 and fn == 'ansim_push':
                STATS['lost_reply'] += 1; apply(body.get('p_ops') or []); return route.abort()
        STATS['ok'] += 1
        out = {}
        if fn == 'ansim_room': out = {'exists': True, 'mode': mode}
        elif fn == 'ansim_push': apply(body.get('p_ops') or []); out = 1
        elif fn == 'ansim_pull':
            a = int(body.get('p_after') or 0)
            out = {'ops': SERVER[a:a + int(body.get('p_limit') or 300)], 'cursor': min(len(SERVER), a + int(body.get('p_limit') or 300))}
        elif fn == 'ansim_invite_state': out = {'exp': '', 'expired': False}
        elif fn in ('ansim_touch', 'ansim_track'): out = None
        route.fulfill(status=200, content_type='application/json', body=json.dumps(out))
    ctx.route('**/rest/v1/rpc/**', handle)
cfg_op = F.op_cfg(F.cfg(elder='김정자'), t=int(now.timestamp()*1000) - 86400000)
apply([cfg_op])
with sync_playwright() as p:
    b = p.chromium.launch()
    def dev(mode, tok):
        ctx = b.new_context(viewport={'width':390,'height':844}, service_workers='block', timezone_id='Asia/Seoul')
        stub(ctx, mode); pg = ctx.new_page(); pg.clock.install(time=now.timestamp()); errs = F.errwatch(pg)
        F.seed(pg, 'chaos1', [cfg_op], extra={'ansim:tilehint:chaos1':'1','ansim:cgname:chaos1':'1','ansim:fx':'0'})
        pg.goto(F.BASE + '/index.html?room=chaos1#k=' + tok, wait_until='load'); pg.wait_for_timeout(2000)
        return ctx, pg, errs
    cctx, cg, cerr = dev('caregiver', 'caregiver1')
    fctx, fam, ferr = dev('family', 'family0001')
    tile = lambda s: cg.locator('.dose[data-a="slot"][data-v="%s"]' % s)
    slots = ['am', 'lunch', 'dinner', 'bed']
    acts = []
    for i in range(16):
        if i in (4, 9, 13): cctx.set_offline(True); acts.append('offline')
        if i in (6, 11, 15): cctx.set_offline(False); acts.append('online')
        s = rnd.choice(slots)
        try:
            tile(s).click(timeout=3000); acts.append('tap ' + s)
            cg.wait_for_timeout(rnd.choice([200, 1700, 2500]))
            if rnd.random() < 0.25 and cg.locator('#snack.show button:has-text("되돌리기")').count():
                cg.click('#snack.show button:has-text("되돌리기")', timeout=2000); acts.append('undo')
                cg.wait_for_timeout(400)
        except Exception as e:
            acts.append('tap-fail ' + s)
    cctx.set_offline(False)
    print('동작:', ' / '.join(acts))
    # 네트워크 정상화 → 동기화 수렴 대기 (가짜 시계 진행 포함)
    CHAOS[0] = False
    for k in range(40):
        for pg in (cg, fam):
            pg.clock.run_for(5000); pg.wait_for_timeout(250)
        q = cg.evaluate("()=>{try{return JSON.parse(localStorage.getItem('ansim:queue:chaos1')||'[]').length}catch(e){return -1}}")
        if q == 0 and k > 4: break
    cg.wait_for_timeout(500)
    for k in range(8): fam.clock.run_for(5000); fam.wait_for_timeout(300)
    local = cg.evaluate("()=>JSON.parse(localStorage.getItem('ansimping:chaos1')||'[]').map(o=>o.id)")
    q = cg.evaluate("()=>JSON.parse(localStorage.getItem('ansim:queue:chaos1')||'[]').length")
    fl = cg.evaluate("()=>JSON.parse(localStorage.getItem('ansim:failed:chaos1')||'[]').length")
    print('서버 통계', STATS, '서버 기록', len(SERVER), '중복 시도', DUP[0])
    chk('1 저장 대기 0으로 수렴', q == 0, q)
    chk('2 거절 기록 0', fl == 0, fl)
    missing = [i for i in local if i not in IDS]
    chk('3 빠진 기록 0 (폰에 있는 기록이 모두 서버에)', not missing, missing[:5])
    chk('4 서버 중복 저장 0 (id 기준 한 번만)', len(SERVER) == len(IDS))
    def srv_state(s):
        ops = sorted([o for o in SERVER if o.get('k') == 'slot' and o.get('slot') == s and o.get('date') == DK], key=lambda o: (o.get('rt') or o.get('t'), o.get('id')))
        return bool(ops and ops[-1].get('v'))
    def scr(pg, s, sel):
        el = pg.locator(sel % s)
        return 'done' in (el.first.get_attribute('class') or '') if el.count() else None
    diff_c = [(s, srv_state(s), scr(cg, s, '.dose[data-a="slot"][data-v="%s"]')) for s in slots if srv_state(s) != scr(cg, s, '.dose[data-a="slot"][data-v="%s"]')]
    chk('5 요양보호사 화면 = 서버 최종 상태', not diff_c, diff_c)
    fam_txt = fam.inner_text('#app')
    done_n = sum(1 for s in slots if srv_state(s))
    chk('6 가족 화면 완료 수 = 서버', ('%d/4' % done_n) in fam_txt or ('%d / 4' % done_n) in fam_txt, (done_n, fam_txt[:200]))
    chk('7 JS 오류 0 (요양보호사)', not cerr, cerr[:3])
    chk('8 JS 오류 0 (가족)', not ferr, ferr[:3])
    b.close()
print(f'seed {SEED}: {sum(res)}/{len(res)}')
sys.exit(0 if all(res) else 1)
